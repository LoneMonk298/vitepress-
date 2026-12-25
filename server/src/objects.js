/**
 * 阶段1：手写笔迹 / 图片 / 增量同步，以及旧版笔记同步的兼容层。
 *
 * 设计要点：
 *  - 笔迹按「节点一行」存，content 是本地 ink.js 的多页结构 JSON，rev 做乐观锁。
 *  - 图片只存元数据，正文落磁盘 DATA_DIR/imgs/<owner>/<sha前2位>/<sha>.<ext>；
 *    同一个人重复上传同一张图按 sha256 去重。
 *  - 每次写入都在同一事务里往 changes 追加一条，客户端靠 GET /api/sync?since=<seq> 增量拉。
 *  - /api/notes/* 是给现在这版前端用的兼容层（它按整篇 payload + 单张图上传），
 *    数据结构仍然是 docs / images，将来前端换成结构化端点不用迁移数据。
 */
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { q, tx } from './db.js';
import { env } from './env.js';

const KEY_RE = /^[A-Za-z0-9._:~-]{1,64}$/;
const SHA_RE = /^[a-f0-9]{64}$/;

const MIME_EXT = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'image/bmp': 'bmp',
  'image/svg+xml': 'svg',
};

/** 变更日志：必须和业务写入在同一个事务里，否则游标会漏 */
export async function logChange(conn, ownerId, objType, objKey, op, rev) {
  await conn.query(
    'INSERT INTO changes (owner_id, obj_type, obj_key, op, rev) VALUES (?, ?, ?, ?, ?)',
    [ownerId, objType, String(objKey).slice(0, 160), op, Number(rev) || 0],
  );
}

function sha256Buf(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function imgFilePath(ownerId, sha, ext) {
  return path.join(env.dataDir, 'imgs', String(ownerId), sha.slice(0, 2), `${sha}.${ext}`);
}

/** 把 base64 / data URL 解成 Buffer，返回 { buf, mime } */
function decodeImage(body) {
  let raw = body.dataUrl || body.data || body.base64 || '';
  let mime = String(body.mime || '').trim();
  if (typeof raw !== 'string' || !raw) return { error: '缺少图片内容' };
  const m = /^data:([^;,]+)(;base64)?,([\s\S]*)$/.exec(raw);
  if (m) {
    mime = mime || m[1];
    raw = m[3];
  }
  raw = raw.replace(/\s+/g, '');
  if (!/^[A-Za-z0-9+/=_-]+$/.test(raw)) return { error: '图片内容不是合法的 base64' };
  let buf;
  try {
    buf = Buffer.from(raw, 'base64');
  } catch {
    return { error: '图片内容不是合法的 base64' };
  }
  if (!buf.length) return { error: '图片内容为空' };
  if (buf.length > env.imgMaxBytes) return { error: `图片超过 ${Math.round(env.imgMaxBytes / 1024 / 1024)}MB` };
  mime = (mime || 'image/png').toLowerCase();
  if (!MIME_EXT[mime]) mime = 'image/png';
  return { buf, mime };
}

/** 落盘（同目录临时文件 + rename，避免写一半被读到），返回 { sha, ext } */
async function saveImageFile(ownerId, buf, mime) {
  const sha = sha256Buf(buf);
  const ext = MIME_EXT[mime] || 'png';
  const file = imgFilePath(ownerId, sha, ext);
  try {
    const st = await fsp.stat(file);
    if (st.size === buf.length) return { sha, ext, file };
  } catch {}
  await fsp.mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp-${process.pid}-${Date.now()}`;
  await fsp.writeFile(tmp, buf);
  await fsp.rename(tmp, file);
  return { sha, ext, file };
}

async function upsertImageMeta(ownerId, sha, mime, bytes, alias) {
  await q(
    `INSERT INTO images (owner_id, sha256, mime, bytes, alias) VALUES (?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE mime = VALUES(mime), bytes = VALUES(bytes),
       alias = IF(VALUES(alias) IS NULL, alias, VALUES(alias))`,
    [ownerId, sha, mime, bytes, alias || null],
  );
}

/** 配额检查：同一张图（同 sha）已存在时按去重处理，不占新空间 */
async function overQuota(ownerId, sha, addBytes) {
  if (!env.imgQuotaBytes) return false;
  const dup = await q('SELECT id FROM images WHERE owner_id = ? AND sha256 = ? LIMIT 1', [ownerId, sha]);
  if (dup.length) return false;
  const rows = await q('SELECT COALESCE(SUM(bytes), 0) AS used FROM images WHERE owner_id = ?', [ownerId]);
  return Number(rows[0].used) + addBytes > env.imgQuotaBytes;
}

function quotaText() {
  return Math.round(env.imgQuotaBytes / 1048576) + 'MB';
}

export function registerObjectRoutes(app, { fail, requireUser }) {
  /* ---------------- 图片 ---------------- */

  // 上传：body 支持 {dataUrl} / {base64} + mime
  app.post('/api/img', async (req, reply) => {
    const user = await requireUser(req, reply);
    if (!user) return;
    const dec = decodeImage(req.body || {});
    if (dec.error) return fail(reply, 400, 'bad_image', dec.error);
    if (await overQuota(user.id, sha256Buf(dec.buf), dec.buf.length)) {
      return fail(reply, 413, 'img_quota_exceeded', `图片空间已满（每账号上限 ${quotaText()}）`);
    }
    const { sha, ext, file } = await saveImageFile(user.id, dec.buf, dec.mime);
    await upsertImageMeta(user.id, sha, dec.mime, dec.buf.length, null);
    await tx(async (conn) => {
      await logChange(conn, user.id, 'img', sha, 'put', 0);
    });
    return { ok: true, sha, ext, bytes: dec.buf.length, url: `/api/img/${sha}` };
  });

  app.get('/api/img/:sha', async (req, reply) => {
    const user = await requireUser(req, reply);
    if (!user) return;
    const sha = String(req.params.sha || '').toLowerCase();
    if (!SHA_RE.test(sha)) return fail(reply, 400, 'bad_sha', '图片标识不合法');
    const rows = await q('SELECT mime, sha256 FROM images WHERE owner_id = ? AND sha256 = ? LIMIT 1', [user.id, sha]);
    if (!rows.length) return fail(reply, 404, 'not_found', '图片不存在');
    const ext = MIME_EXT[rows[0].mime] || 'png';
    const file = imgFilePath(user.id, sha, ext);
    if (!fs.existsSync(file)) return fail(reply, 404, 'file_missing', '图片记录存在但文件丢失');
    reply.header('Cache-Control', 'private, max-age=31536000, immutable');
    return reply.type(rows[0].mime).send(fs.createReadStream(file));
  });

  /* ---------------- 笔迹 ---------------- */

  app.put('/api/ink/:noteKey/:nodeId', async (req, reply) => {
    const user = await requireUser(req, reply);
    if (!user) return;
    const noteKey = String(req.params.noteKey || '');
    const nodeId = String(req.params.nodeId || '');
    if (!KEY_RE.test(noteKey) || !KEY_RE.test(nodeId)) return fail(reply, 400, 'bad_key', '笔迹标识不合法');

    const body = req.body || {};
    if (body.content === undefined || body.content === null) return fail(reply, 400, 'content_required', '缺少 content');
    let content = body.content;
    if (typeof content !== 'string') content = JSON.stringify(content);
    if (content.length > 6 * 1024 * 1024) return fail(reply, 413, 'content_too_large', '单节点笔迹超过 6MB');
    const baseRev = Number.isFinite(Number(body.baseRev)) ? Number(body.baseRev) : 0;
    const force = body.force === true || String(req.query.force || '') === '1';

    const result = await tx(async (conn) => {
      const [rows] = await conn.query(
        'SELECT id, rev, updated_at FROM ink_pages WHERE owner_id = ? AND note_key = ? AND node_id = ? FOR UPDATE',
        [user.id, noteKey, nodeId],
      );
      if (!rows.length) {
        if (baseRev > 0 && !force) return { conflict: true, serverRev: 0, serverUpdatedAt: null };
        await conn.query(
          'INSERT INTO ink_pages (owner_id, note_key, node_id, content, rev, deleted) VALUES (?, ?, ?, ?, 1, 0)',
          [user.id, noteKey, nodeId, content],
        );
        await logChange(conn, user.id, 'ink', `${noteKey}::${nodeId}`, 'put', 1);
        return { rev: 1, created: true };
      }
      const row = rows[0];
      if (!force && baseRev !== Number(row.rev)) {
        return { conflict: true, serverRev: Number(row.rev), serverUpdatedAt: row.updated_at };
      }
      const nextRev = Number(row.rev) + 1;
      await conn.query('UPDATE ink_pages SET content = ?, rev = ?, deleted = 0, updated_at = NOW() WHERE id = ?', [
        content,
        nextRev,
        row.id,
      ]);
      await logChange(conn, user.id, 'ink', `${noteKey}::${nodeId}`, 'put', nextRev);
      return { rev: nextRev, created: false };
    });

    if (result.conflict) {
      return reply.code(409).send({
        error: 'conflict',
        message: '这个节点的笔迹云端更新过，先决定用哪一份',
        serverRev: result.serverRev,
        serverUpdatedAt: result.serverUpdatedAt,
      });
    }
    return { ok: true, rev: result.rev, created: !!result.created };
  });

  app.get('/api/ink/:noteKey/:nodeId', async (req, reply) => {
    const user = await requireUser(req, reply);
    if (!user) return;
    const rows = await q(
      'SELECT content, rev, deleted, updated_at FROM ink_pages WHERE owner_id = ? AND note_key = ? AND node_id = ? LIMIT 1',
      [user.id, String(req.params.noteKey), String(req.params.nodeId)],
    );
    if (!rows.length || Number(rows[0].deleted)) return fail(reply, 404, 'not_found', '没有这份笔迹');
    return { ok: true, content: rows[0].content, rev: Number(rows[0].rev), updatedAt: rows[0].updated_at };
  });

  // 一篇导图下的所有笔迹元数据（不含正文，用来判断哪些节点需要拉）
  app.get('/api/ink', async (req, reply) => {
    const user = await requireUser(req, reply);
    if (!user) return;
    const noteKey = String(req.query.noteKey || '');
    if (!KEY_RE.test(noteKey)) return fail(reply, 400, 'bad_key', '导图标识不合法');
    const rows = await q(
      'SELECT node_id, rev, deleted, CHAR_LENGTH(content) AS size, updated_at FROM ink_pages WHERE owner_id = ? AND note_key = ? ORDER BY node_id',
      [user.id, noteKey],
    );
    return {
      ok: true,
      items: rows.map((r) => ({
        nodeId: r.node_id,
        rev: Number(r.rev),
        deleted: Number(r.deleted),
        size: Number(r.size),
        updatedAt: r.updated_at,
      })),
    };
  });

  app.delete('/api/ink/:noteKey/:nodeId', async (req, reply) => {
    const user = await requireUser(req, reply);
    if (!user) return;
    const noteKey = String(req.params.noteKey || '');
    const nodeId = String(req.params.nodeId || '');
    if (!KEY_RE.test(noteKey) || !KEY_RE.test(nodeId)) return fail(reply, 400, 'bad_key', '笔迹标识不合法');
    const rev = await tx(async (conn) => {
      const [rows] = await conn.query(
        'SELECT id, rev FROM ink_pages WHERE owner_id = ? AND note_key = ? AND node_id = ? FOR UPDATE',
        [user.id, noteKey, nodeId],
      );
      if (!rows.length) return 0;
      const nextRev = Number(rows[0].rev) + 1;
      await conn.query('UPDATE ink_pages SET deleted = 1, rev = ?, updated_at = NOW() WHERE id = ?', [nextRev, rows[0].id]);
      await logChange(conn, user.id, 'ink', `${noteKey}::${nodeId}`, 'del', nextRev);
      return nextRev;
    });
    return { ok: true, rev };
  });

  /* ---------------- 增量同步 ---------------- */

  app.get('/api/sync', async (req, reply) => {
    const user = await requireUser(req, reply);
    if (!user) return;
    const since = Math.max(0, Number(req.query.since || 0) || 0);
    const limit = Math.min(500, Math.max(1, Number(req.query.limit || 200) || 200));

    const changes = await q(
      'SELECT seq, obj_type, obj_key, op, rev FROM changes WHERE owner_id = ? AND seq > ? ORDER BY seq LIMIT ?',
      [user.id, since, limit],
    );
    const out = { ok: true, since, seq: since, more: changes.length >= limit, docs: [], ink: [], imgs: [] };
    if (!changes.length) return out;

    const docKeys = [];
    const inkKeys = [];
    const shas = [];
    for (const c of changes) {
      if (c.obj_type === 'doc') docKeys.push(c.obj_key);
      else if (c.obj_type === 'ink') inkKeys.push(c.obj_key);
      else if (c.obj_type === 'img') shas.push(c.obj_key);
      out.seq = Number(c.seq);
    }

    if (docKeys.length) {
      const rows = await q(
        'SELECT doc_key, kind, title, content, rev, deleted, updated_at FROM docs WHERE owner_id = ? AND doc_key IN (?)',
        [user.id, [...new Set(docKeys)]],
      );
      out.docs = rows.map((r) => ({
        key: r.doc_key,
        kind: r.kind,
        title: r.title,
        content: r.content,
        rev: Number(r.rev),
        deleted: Number(r.deleted),
        updatedAt: r.updated_at,
      }));
    }
    if (inkKeys.length) {
      const rows = await q(
        `SELECT note_key, node_id, content, rev, deleted, updated_at FROM ink_pages
          WHERE owner_id = ? AND CONCAT(note_key, '::', node_id) IN (?)`,
        [user.id, [...new Set(inkKeys)]],
      );
      out.ink = rows.map((r) => ({
        noteKey: r.note_key,
        nodeId: r.node_id,
        content: r.content,
        rev: Number(r.rev),
        deleted: Number(r.deleted),
        updatedAt: r.updated_at,
      }));
    }
    if (shas.length) {
      const rows = await q(
        'SELECT sha256, mime, bytes, alias FROM images WHERE owner_id = ? AND sha256 IN (?)',
        [user.id, [...new Set(shas)]],
      );
      out.imgs = rows.map((r) => ({
        sha: r.sha256,
        mime: r.mime,
        bytes: Number(r.bytes),
        alias: r.alias || null,
        url: `/api/img/${r.sha256}`,
      }));
    }
    return out;
  });

  /* ---------------- 旧版笔记同步兼容层 ----------------
     现在这版前端按「整篇 payload + 单张图」工作：GET 一次拿全部笔记正文，
     POST 逐篇上传，图片单独 POST /notes/img/<id>。这里把同样的语义映射到
     docs(kind='note', doc_key='note:<id>') 和 images(alias=<id>) 上。 */

  app.get('/api/notes/sync', async (req, reply) => {
    const user = await requireUser(req, reply);
    if (!user) return;
    const rows = await q(
      "SELECT doc_key, content FROM docs WHERE owner_id = ? AND kind = 'note' AND deleted = 0 ORDER BY doc_key",
      [user.id],
    );
    const imgs = await q(
      'SELECT alias FROM images WHERE owner_id = ? AND alias IS NOT NULL',
      [user.id],
    );
    /* 键顺序有讲究：前端读到 "imgs" 就断开连接，先正文后图片 */
    const payload = {};
    for (const r of rows) {
      const id = r.doc_key.startsWith('note:') ? r.doc_key.slice(5) : r.doc_key;
      try {
        payload[id] = JSON.parse(r.content);
      } catch {
        /* 坏数据跳过，不要整包 500 */
      }
    }
    /* 每篇当前 rev：前端存下来，推送时当 baseRev 做乐观锁 */
    const revRows = await q(
      "SELECT doc_key, rev FROM docs WHERE owner_id = ? AND kind = 'note' AND deleted = 0",
      [user.id],
    );
    const revs = {};
    for (const r of revRows) revs[r.doc_key.startsWith('note:') ? r.doc_key.slice(5) : r.doc_key] = Number(r.rev);
    const imgMap = {};
    for (const r of imgs) imgMap[r.alias] = { t: 1 };
    return { payload, revs, imgs: imgMap };
  });

  app.post('/api/notes/sync', async (req, reply) => {
    const user = await requireUser(req, reply);
    if (!user) return;
    const body = req.body || {};
    const id = String(body.id || '');
    if (!KEY_RE.test(id)) return fail(reply, 400, 'bad_id', '笔记标识不合法');
    if (body.data === undefined || body.data === null) return fail(reply, 400, 'data_required', '缺少 data');
    const content = typeof body.data === 'string' ? body.data : JSON.stringify(body.data);
    if (content.length > 7 * 1024 * 1024) return fail(reply, 413, 'content_too_large', '单篇笔记超过 7MB');
    const docKey = `note:${id}`;
    const title = String((body.data && body.data.name) || '').slice(0, 200);
    /* 乐观锁：前端带上「上次拉到的 rev」，与库里不一致说明别的设备已经改过，
       直接 409 让前端先拉取合并，绝不静默覆盖别人的改动。没带 baseRev 时维持旧行为。 */
    const hasBase = body.baseRev !== undefined && body.baseRev !== null && body.baseRev !== '';
    const baseRev = hasBase ? Number(body.baseRev) : null;
    if (hasBase && (!Number.isFinite(baseRev) || baseRev < 0)) {
      return fail(reply, 400, 'bad_base_rev', 'baseRev 不合法');
    }

    const result = await tx(async (conn) => {
      const [rows] = await conn.query(
        'SELECT id, rev, content FROM docs WHERE owner_id = ? AND doc_key = ? FOR UPDATE',
        [user.id, docKey],
      );
      if (!rows.length) {
        /* 云端没有这篇，但前端带着 rev 来：说明它以为存在（多半被别的设备删了） */
        if (hasBase && baseRev > 0) return { conflict: true, rev: 0, content: null };
        await conn.query(
          "INSERT INTO docs (owner_id, doc_key, kind, title, content, rev, deleted) VALUES (?, ?, 'note', ?, ?, 1, 0)",
          [user.id, docKey, title, content],
        );
        await logChange(conn, user.id, 'doc', docKey, 'put', 1);
        return { rev: 1 };
      }
      const curRev = Number(rows[0].rev);
      if (hasBase && curRev !== baseRev) {
        return { conflict: true, rev: curRev, content: rows[0].content };
      }
      const nextRev = curRev + 1;
      await conn.query(
        'UPDATE docs SET content = ?, title = IF(? = \'\', title, ?), kind = \'note\', rev = ?, deleted = 0, updated_at = NOW() WHERE id = ?',
        [content, title, title, nextRev, rows[0].id],
      );
      await logChange(conn, user.id, 'doc', docKey, 'put', nextRev);
      return { rev: nextRev };
    });

    if (result.conflict) {
      let serverData = null;
      try { serverData = result.content ? JSON.parse(result.content) : null; } catch { serverData = null; }
      reply.code(409);
      return { ok: false, error: 'rev_conflict', id, rev: result.rev, data: serverData };
    }
    return { ok: true, rev: result.rev };
  });

  // 清理云端孤儿笔记：本地已不存在的笔记在云端标墓碑
  app.post('/api/notes/sync/delete', async (req, reply) => {
    const user = await requireUser(req, reply);
    if (!user) return;
    const body = req.body || {};
    const keep = Array.isArray(body.keep) ? body.keep.filter((s) => typeof s === 'string' && KEY_RE.test(s)) : [];
    const keepKeys = new Set(keep.map((s) => `note:${s}`));
    /* 篇数闸门：前端把「上次拉取时看到的云端篇数」带上来，对不上说明这台设备的清单已过期
       （没拉过、或别的设备刚加了笔记），直接拒绝，避免把别人的笔记清掉。 */
    const hasExpect = body.expect !== undefined && body.expect !== null && body.expect !== '';
    const expectCount = hasExpect ? Number(body.expect) : null;
    if (hasExpect && (!Number.isFinite(expectCount) || expectCount < 0)) {
      return fail(reply, 400, 'bad_expect', 'expect 不合法');
    }

    const result = await tx(async (conn) => {
      const [rows] = await conn.query(
        "SELECT doc_key FROM docs WHERE owner_id = ? AND kind = 'note' AND deleted = 0 FOR UPDATE",
        [user.id],
      );
      if (hasExpect && rows.length !== expectCount) return { mismatch: true, count: rows.length };
      const gone = rows.map((r) => r.doc_key).filter((k) => !keepKeys.has(k));
      if (!gone.length) return { removed: 0 };
      await conn.query(
        'UPDATE docs SET deleted = 1, rev = rev + 1, updated_at = NOW() WHERE owner_id = ? AND doc_key IN (?)',
        [user.id, gone],
      );
      for (const k of gone) await logChange(conn, user.id, 'doc', k, 'del', 1);
      return { removed: gone.length };
    });

    if (result.mismatch) {
      reply.code(409);
      return { ok: false, error: 'count_mismatch', count: result.count };
    }
    return { ok: true, removed: result.removed };
  });

  // 单张图片上传（旧前端：{ base64 }）
  app.post('/api/notes/img/:id', async (req, reply) => {
    const user = await requireUser(req, reply);
    if (!user) return;
    const id = String(req.params.id || '');
    if (!KEY_RE.test(id)) return fail(reply, 400, 'bad_id', '图片标识不合法');
    const body = req.body || {};
    const dec = decodeImage({ base64: body.base64, dataUrl: body.dataUrl, mime: body.mime });
    if (dec.error) return fail(reply, 400, 'bad_image', dec.error);
    if (await overQuota(user.id, sha256Buf(dec.buf), dec.buf.length)) {
      return fail(reply, 413, 'img_quota_exceeded', `图片空间已满（每账号上限 ${quotaText()}）`);
    }
    const { sha } = await saveImageFile(user.id, dec.buf, dec.mime);
    await upsertImageMeta(user.id, sha, dec.mime, dec.buf.length, id);
    await tx(async (conn) => {
      await logChange(conn, user.id, 'img', sha, 'put', 0);
    });
    return { ok: true, id, sha, bytes: dec.buf.length };
  });

  // 单张图片下载
  app.get('/api/notes/img/:id', async (req, reply) => {
    const user = await requireUser(req, reply);
    if (!user) return;
    const id = String(req.params.id || '');
    if (!KEY_RE.test(id)) return fail(reply, 400, 'bad_id', '图片标识不合法');
    const rows = await q('SELECT sha256, mime FROM images WHERE owner_id = ? AND alias = ? LIMIT 1', [user.id, id]);
    if (!rows.length) return fail(reply, 404, 'not_found', '图片不存在');
    const ext = MIME_EXT[rows[0].mime] || 'png';
    const file = imgFilePath(user.id, rows[0].sha256, ext);
    if (!fs.existsSync(file)) return fail(reply, 404, 'file_missing', '图片记录存在但文件丢失');
    // 旧前端按 JSON 取图（{base64}）；新代码可用 ?raw=1 直接拿二进制
    if (String(req.query.raw || '') !== '1') {
      const buf = await fsp.readFile(file);
      return { ok: true, id, mime: rows[0].mime, base64: buf.toString('base64') };
    }
    reply.header('Cache-Control', 'private, max-age=31536000, immutable');
    return reply.type(rows[0].mime).send(fs.createReadStream(file));
  });
}
