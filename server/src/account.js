/**
 * 阶段3：账号体系（改密 / 资料 / 注销 / 邀请码 / 全量导出）
 * 不依赖具体框架细节，路由注册方式与 index.js 一致。
 */
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { q, tx } from './db.js';
import { env } from './env.js';
import { hashPassword, verifyPassword, parseCookies, clearCookie } from './auth.js';
import { writeZip } from './zip.js';

const MIME_EXT = {
  'image/png': 'png', 'image/jpeg': 'jpg', 'image/jpg': 'jpg', 'image/webp': 'webp',
  'image/gif': 'gif', 'image/bmp': 'bmp', 'image/svg+xml': 'svg',
};
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const safeName = (s) => String(s).replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 120);

function imgDir(ownerId) {
  return path.join(env.dataDir, 'imgs', String(ownerId));
}
function imgPath(ownerId, sha, mime) {
  const ext = MIME_EXT[String(mime || '').toLowerCase()] || 'bin';
  return path.join(imgDir(ownerId), sha.slice(0, 2), `${sha}.${ext}`);
}

/** 邀请码核销：必须在注册事务里调用（FOR UPDATE 行锁） */
export async function consumeInvite(conn, code) {
  const c = String(code || '').trim().toUpperCase();
  if (!c) return { ok: false, reason: 'missing' };
  const [rows] = await conn.query(
    'SELECT id, code, max_uses, used_count, expires_at FROM invite_codes WHERE code = ? FOR UPDATE',
    [c],
  );
  if (!rows.length) return { ok: false, reason: 'not_found' };
  const r = rows[0];
  if (Number(r.used_count) >= Number(r.max_uses)) return { ok: false, reason: 'used_up' };
  if (r.expires_at && new Date(r.expires_at).getTime() < Date.now()) return { ok: false, reason: 'expired' };
  await conn.query('UPDATE invite_codes SET used_count = used_count + 1 WHERE id = ?', [r.id]);
  return { ok: true, code: r.code };
}

const INVITE_MSG = {
  missing: '请填写邀请码',
  not_found: '邀请码不存在',
  used_up: '邀请码已被用完',
  expired: '邀请码已过期',
};
export { INVITE_MSG };

export function registerAccountRoutes(app, { fail, requireUser }) {
  const isAdmin = (user) => user && String(user.role || '') === 'admin';

  /* ---------------- 修改密码 ---------------- */
  app.post('/api/auth/password', async (req, reply) => {
    const user = await requireUser(req, reply);
    if (!user) return;
    const body = req.body || {};
    const oldPwd = String(body.oldPassword || '');
    const newPwd = String(body.newPassword || '');
    if (newPwd.length < 8) return fail(reply, 400, 'weak_password', '新密码至少 8 位');
    const rows = await q('SELECT password_hash FROM users WHERE id = ? LIMIT 1', [user.id]);
    if (!rows.length) return fail(reply, 404, 'not_found', '账号不存在');
    if (!verifyPassword(oldPwd, rows[0].password_hash)) {
      return fail(reply, 403, 'bad_password', '原密码不正确');
    }
    await q('UPDATE users SET password_hash = ?, updated_at = NOW() WHERE id = ?', [hashPassword(newPwd), user.id]);
    /* 改密后踢掉其它设备的会话，只保留当前这条 */
    const jar = parseCookies(req.headers && req.headers.cookie);
    const keep = jar[env.cookieName] || '';
    if (keep) {
      const { sha256 } = await import('./auth.js');
      await q('DELETE FROM sessions WHERE user_id = ? AND token_hash <> ?', [user.id, sha256(keep)]);
    }
    return { ok: true };
  });

  /* ---------------- 修改资料 ---------------- */
  app.post('/api/auth/profile', async (req, reply) => {
    const user = await requireUser(req, reply);
    if (!user) return;
    const body = req.body || {};
    const name = String(body.displayName || '').trim();
    const email = String(body.email || '').trim();
    if (name.length > 64) return fail(reply, 400, 'bad_name', '昵称最多 64 字');
    if (email && !EMAIL_RE.test(email)) return fail(reply, 400, 'bad_email', '邮箱格式不正确');
    await q('UPDATE users SET display_name = ?, email = ?, updated_at = NOW() WHERE id = ?', [
      name || null,
      email || null,
      user.id,
    ]);
    return { ok: true, user: { id: user.id, username: user.username, displayName: name || user.username, email: email || null } };
  });

  /* ---------------- 注销账号（级联清数据） ---------------- */
  app.post('/api/auth/delete', async (req, reply) => {
    const user = await requireUser(req, reply);
    if (!user) return;
    const body = req.body || {};
    const pwd = String(body.password || '');
    const confirm = String(body.confirm || '').trim().toUpperCase();
    if (confirm !== 'DELETE') return fail(reply, 400, 'confirm_required', '请输入 DELETE 确认注销');
    const rows = await q('SELECT password_hash FROM users WHERE id = ? LIMIT 1', [user.id]);
    if (!rows.length) return fail(reply, 404, 'not_found', '账号不存在');
    if (!verifyPassword(pwd, rows[0].password_hash)) return fail(reply, 403, 'bad_password', '密码不正确');

    const counts = await tx(async (conn) => {
      const [d] = await conn.query('DELETE FROM docs WHERE owner_id = ?', [user.id]);
      const [i] = await conn.query('DELETE FROM ink_pages WHERE owner_id = ?', [user.id]);
      const [im] = await conn.query('DELETE FROM images WHERE owner_id = ?', [user.id]);
      const [c] = await conn.query('DELETE FROM changes WHERE owner_id = ?', [user.id]);
      await conn.query('DELETE FROM sessions WHERE user_id = ?', [user.id]);
      await conn.query('DELETE FROM users WHERE id = ?', [user.id]);
      return { docs: d.affectedRows || 0, ink: i.affectedRows || 0, images: im.affectedRows || 0, changes: c.affectedRows || 0 };
    });

    /* 行删完再删磁盘图片目录；失败不影响账号已注销的结果，只记日志 */
    try {
      await fsp.rm(imgDir(user.id), { recursive: true, force: true });
    } catch (e) {
      console.warn('[注销] 删图片目录失败', imgDir(user.id), e && e.message);
    }
    reply.header('Set-Cookie', clearCookie());
    return { ok: true, deleted: counts };
  });

  /* ---------------- 邀请码（管理员） ---------------- */
  app.get('/api/admin/invites', async (req, reply) => {
    const user = await requireUser(req, reply);
    if (!user) return;
    if (!isAdmin(user)) return fail(reply, 403, 'forbidden', '只有管理员能查看邀请码');
    const rows = await q(
      'SELECT code, max_uses, used_count, expires_at, note, created_at FROM invite_codes ORDER BY id DESC LIMIT 200',
    );
    return { ok: true, invites: rows.map((r) => ({ ...r, used_count: Number(r.used_count), max_uses: Number(r.max_uses) })) };
  });

  app.get('/api/admin/users', async (req, reply) => {
    const user = await requireUser(req, reply);
    if (!user) return;
    if (!isAdmin(user)) return fail(reply, 403, 'forbidden', '只有管理员能查看用户');
    const rows = await q(
      `SELECT u.id, u.username, u.display_name, u.email, u.role, u.status, u.created_at, u.last_login_at,
              (SELECT COUNT(*) FROM docs d WHERE d.owner_id = u.id AND d.kind = 'note' AND d.deleted = 0) AS notes,
              (SELECT COUNT(*) FROM ink_pages i WHERE i.owner_id = u.id AND i.deleted = 0) AS inks
         FROM users u ORDER BY u.id LIMIT 200`,
    );
    return { ok: true, users: rows.map((r) => ({ ...r, id: Number(r.id), notes: Number(r.notes), inks: Number(r.inks), status: Number(r.status) })) };
  });

  app.post('/api/admin/invites', async (req, reply) => {
    const user = await requireUser(req, reply);
    if (!user) return;
    if (!isAdmin(user)) return fail(reply, 403, 'forbidden', '只有管理员能生成邀请码');
    const body = req.body || {};
    const count = Math.min(20, Math.max(1, Number(body.count || 1) || 1));
    const maxUses = Math.min(100, Math.max(1, Number(body.maxUses || 1) || 1));
    const days = body.expiresInDays === undefined ? 30 : Number(body.expiresInDays);
    const note = String(body.note || '').slice(0, 200) || null;
    const expiresAt = Number.isFinite(days) && days > 0 ? new Date(Date.now() + days * 86400000) : null;

    const codes = [];
    for (let i = 0; i < count; i++) {
      /* 去掉易混字符 0/O/1/I */
      const code = crypto.randomBytes(8).toString('base64').replace(/[^A-Za-z0-9]/g, '').replace(/[01OI]/g, '').slice(0, 10).toUpperCase();
      try {
        await q('INSERT INTO invite_codes (code, max_uses, expires_at, created_by, note) VALUES (?, ?, ?, ?, ?)', [
          code, maxUses, expiresAt, user.id, note,
        ]);
        codes.push({ code, maxUses, expiresAt });
      } catch (e) {
        if (String(e && e.code) !== 'ER_DUP_ENTRY') throw e; // 撞码就跳过，别整批失败
      }
    }
    return { ok: true, codes };
  });

  app.delete('/api/admin/invites/:code', async (req, reply) => {
    const user = await requireUser(req, reply);
    if (!user) return;
    if (!isAdmin(user)) return fail(reply, 403, 'forbidden', '只有管理员能删除邀请码');
    const code = String(req.params.code || '').toUpperCase();
    await q('DELETE FROM invite_codes WHERE code = ?', [code]);
    return { ok: true };
  });

  /* ---------------- 全量导出 ---------------- */
  async function collect(uid) {
    const notes = await q(
      "SELECT doc_key, title, content, rev, updated_at FROM docs WHERE owner_id = ? AND kind = 'note' AND deleted = 0 ORDER BY doc_key",
      [uid],
    );
    const ink = await q(
      'SELECT note_key, node_id, content, rev, updated_at FROM ink_pages WHERE owner_id = ? AND deleted = 0 ORDER BY note_key, node_id',
      [uid],
    );
    const images = await q('SELECT sha256, mime, bytes, alias FROM images WHERE owner_id = ? ORDER BY sha256', [uid]);
    return { notes, ink, images };
  }

  app.get('/api/export.json', async (req, reply) => {
    const user = await requireUser(req, reply);
    if (!user) return;
    const { notes, ink, images } = await collect(user.id);
    return {
      ok: true,
      exportedAt: new Date().toISOString(),
      user: { id: user.id, username: user.username },
      counts: { notes: notes.length, ink: ink.length, images: images.length },
      notes: notes.map((r) => ({
        id: r.doc_key.startsWith('note:') ? r.doc_key.slice(5) : r.doc_key,
        title: r.title,
        rev: Number(r.rev),
        updatedAt: r.updated_at,
        data: (() => { try { return JSON.parse(r.content); } catch { return null; } })(),
      })),
      ink: ink.map((r) => ({ noteKey: r.note_key, nodeId: r.node_id, rev: Number(r.rev), updatedAt: r.updated_at, content: r.content })),
      images: images.map((r) => ({ sha: r.sha256, mime: r.mime, bytes: Number(r.bytes), alias: r.alias || null, url: `/api/img/${r.sha256}` })),
    };
  });

  app.get('/api/export.zip', async (req, reply) => {
    const user = await requireUser(req, reply);
    if (!user) return;
    const { notes, ink, images } = await collect(user.id);

    const entries = [];
    const manifest = {
      exportedAt: new Date().toISOString(),
      user: { id: user.id, username: user.username },
      counts: { notes: notes.length, ink: ink.length, images: images.length },
      layout: {
        'notes/<id>.json': '单篇笔记正文（与本地 mm_notes:<id> 同结构）',
        'ink/<noteKey>__<nodeId>.json': '该节点的手写笔迹（ink.js 多页结构）',
        'images/<sha>.<ext>': '原始图片文件，sha 与 images 表一致',
      },
    };
    entries.push({ name: 'manifest.json', data: Buffer.from(JSON.stringify(manifest, null, 2), 'utf8') });

    for (const r of notes) {
      const id = r.doc_key.startsWith('note:') ? r.doc_key.slice(5) : r.doc_key;
      entries.push({ name: `notes/${safeName(id)}.json`, data: Buffer.from(r.content || 'null', 'utf8') });
    }
    for (const r of ink) {
      entries.push({
        name: `ink/${safeName(r.note_key)}__${safeName(r.node_id)}.json`,
        data: Buffer.from(r.content || 'null', 'utf8'),
      });
    }
    let imgOk = 0, imgSkip = 0;
    for (const r of images) {
      const p = imgPath(user.id, r.sha256, r.mime);
      try {
        const buf = await fsp.readFile(p);
        /* 图片本身已是压缩格式，store 不二次压缩 */
        entries.push({ name: `images/${r.sha256}.${MIME_EXT[String(r.mime || '').toLowerCase()] || 'bin'}`, data: buf, store: true });
        imgOk++;
      } catch {
        imgSkip++;
      }
    }
    if (imgSkip) manifest.missingImages = imgSkip;

    const tmp = path.join(env.dataDir, `.export-${user.id}-${Date.now()}.zip`);
    await fsp.mkdir(env.dataDir, { recursive: true });
    const out = fs.createWriteStream(tmp);
    try {
      await writeZip(out, entries);
      await new Promise((res, rej) => { out.end((err) => (err ? rej(err) : res())); });
    } catch (e) {
      try { out.destroy(); } catch {}
      try { await fsp.rm(tmp, { force: true }); } catch {}
      return fail(reply, 500, 'export_failed', '导出失败：' + (e && e.message));
    }

    const fname = `mind-export-${user.username}-${new Date().toISOString().slice(0, 10)}.zip`;
    reply.header('Content-Type', 'application/zip');
    reply.header('Content-Disposition', `attachment; filename="${fname}"`);
    const stream = fs.createReadStream(tmp);
    stream.on('close', () => { fsp.rm(tmp, { force: true }).catch(() => {}); });
    return reply.send(stream);
  });
}
