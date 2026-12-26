import Fastify from 'fastify';
import { env, REPO_ROOT } from './env.js';
import { q, tx, pool } from './db.js';
import { registerObjectRoutes, logChange } from './objects.js';
import { registerAccountRoutes, consumeInvite, INVITE_MSG } from './account.js';
import {
  hashPassword,
  verifyPassword,
  createSession,
  getSessionUser,
  destroySession,
  sessionCookie,
  clearCookie,
} from './auth.js';

const VERSION = '1.0.0';

const app = Fastify({
  logger: { level: process.env.LOG_LEVEL || 'info' },
  bodyLimit: 16 * 1024 * 1024, // 正文/图片 base64 上限；单篇正文另有 7MB 校验
  trustProxy: true,
});

/* ---------------- 通用 ---------------- */

// 允许空 body 的 JSON 请求（浏览器 fetch DELETE 不带 body，部分客户端会带上 application/json）
app.addContentTypeParser('application/json', { parseAs: 'string' }, (req, body, done) => {
  const text = typeof body === 'string' ? body.trim() : '';
  if (!text) return done(null, {});
  try {
    done(null, JSON.parse(text));
  } catch (err) {
    err.statusCode = 400;
    done(err, undefined);
  }
});

app.addHook('onRequest', async (req, reply) => {
  const origin = req.headers.origin;
  if (origin && env.corsOrigins.includes(origin)) {
    reply.header('Access-Control-Allow-Origin', origin);
    reply.header('Access-Control-Allow-Credentials', 'true');
    reply.header('Vary', 'Origin');
    reply.header('Access-Control-Allow-Headers', 'Content-Type');
    reply.header('Access-Control-Allow-Methods', 'GET,POST,PUT,DELETE,OPTIONS');
  }
  if (req.method === 'OPTIONS') reply.code(204).send();
});

function fail(reply, code, error, message, extra) {
  return reply.code(code).send({ error, message, ...(extra || {}) });
}

async function requireUser(req, reply) {
  const user = await getSessionUser(req);
  if (!user) {
    fail(reply, 401, 'unauthorized', '请先登录');
    return null;
  }
  return user;
}

/* 登录失败限速：同一 IP + 账号 5 分钟内最多 10 次 */
const attempts = new Map();
function tooManyAttempts(key) {
  const now = Date.now();
  const rec = attempts.get(key);
  if (!rec || now - rec.first > 5 * 60 * 1000) {
    attempts.set(key, { first: now, count: 1 });
    return false;
  }
  rec.count += 1;
  return rec.count > 10;
}

/* ---------------- 健康检查 ---------------- */

app.get('/api/health', async () => {
  let db = false;
  try {
    await q('SELECT 1');
    db = true;
  } catch {}
  return { ok: true, service: 'lonemonk-api', version: VERSION, db, time: new Date().toISOString() };
});

app.get('/api/meta', async () => ({ ok: true, version: VERSION, allowRegister: env.allowRegister, requireInvite: env.requireInvite }));

/* ---------------- 账号 ---------------- */

app.post('/api/auth/register', async (req, reply) => {
  if (!env.allowRegister) {
    return fail(reply, 403, 'register_disabled', '当前未开放注册，请先使用管理员账号');
  }
  const body = req.body || {};
  const username = String(body.username || '').trim();
  const password = String(body.password || '');
  if (!/^[A-Za-z0-9_-]{3,32}$/.test(username)) {
    return fail(reply, 400, 'bad_username', '账号需 3-32 位，仅限字母、数字、下划线、连字符');
  }
  if (password.length < 8) {
    return fail(reply, 400, 'weak_password', '密码至少 8 位');
  }
  /* 阶段3：邀请码 + 可选邮箱 */
  const email = String(body.email || '').trim();
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) {
    return fail(reply, 400, 'bad_email', '邮箱格式不正确');
  }
  const invite = String(body.invite || '').trim();
  if (env.requireInvite && !invite) return fail(reply, 403, 'invite_required', INVITE_MSG.missing);

  const exists = await q('SELECT id FROM users WHERE username = ? LIMIT 1', [username]);
  if (exists.length) return fail(reply, 409, 'username_taken', '该账号已存在');

  const created = await tx(async (conn) => {
    let inviteCode = null;
    if (invite) {
      const r = await consumeInvite(conn, invite);
      if (!r.ok) return { error: r.reason };
      inviteCode = r.code;
    }
    const [rows] = await conn.query(
      'INSERT INTO users (username, password_hash, display_name, role, email, invite_code, last_login_at, last_login_ip) VALUES (?, ?, ?, ?, ?, ?, NOW(), ?)',
      [username, hashPassword(password), username, 'user', email || null, inviteCode, String(req.ip || '').slice(0, 64)],
    );
    return { id: rows.insertId };
  });
  if (created.error) {
    return fail(reply, 403, 'invite_' + created.error, INVITE_MSG[created.error] || '邀请码不可用');
  }
  const token = await createSession(created.id, req);
  reply.header('Set-Cookie', sessionCookie(token));
  return { ok: true, user: { id: created.id, username, displayName: username, role: 'user' } };
});

app.post('/api/auth/login', async (req, reply) => {
  const body = req.body || {};
  const username = String(body.username || '').trim();
  const password = String(body.password || '');
  if (!username || !password) return fail(reply, 400, 'bad_request', '请填写账号和密码');

  const key = `${req.ip}|${username}`;
  if (tooManyAttempts(key)) return fail(reply, 429, 'too_many_attempts', '尝试次数过多，请 5 分钟后再试');

  const rows = await q(
    'SELECT id, username, password_hash, display_name, role, status FROM users WHERE username = ? LIMIT 1',
    [username],
  );
  if (!rows.length || !verifyPassword(password, rows[0].password_hash)) {
    return fail(reply, 401, 'bad_credentials', '账号或密码不正确');
  }
  const user = rows[0];
  if (!Number(user.status)) return fail(reply, 403, 'user_disabled', '该账号已被禁用');

  attempts.delete(key);
  // 记录最近登录（阶段3：便于以后看谁在用）
  try { await q('UPDATE users SET last_login_at = NOW(), last_login_ip = ? WHERE id = ?', [String(req.ip || '').slice(0, 64), user.id]); } catch {}
  // 顺手清理该账号的过期会话
  await q('DELETE FROM sessions WHERE user_id = ? AND expires_at < NOW()', [user.id]);

  const token = await createSession(user.id, req);
  reply.header('Set-Cookie', sessionCookie(token));
  return {
    ok: true,
    user: { id: Number(user.id), username: user.username, displayName: user.display_name || user.username, role: user.role },
  };
});

app.post('/api/auth/logout', async (req, reply) => {
  await destroySession(req);
  reply.header('Set-Cookie', clearCookie());
  return { ok: true };
});

app.get('/api/auth/me', async (req, reply) => {
  const user = await getSessionUser(req);
  if (!user) return fail(reply, 401, 'unauthorized', '未登录');
  return { ok: true, user: { id: user.id, username: user.username, displayName: user.displayName, role: user.role } };
});

/* ---------------- 文档同步 ---------------- */

app.get('/api/docs', async (req, reply) => {
  const user = await requireUser(req, reply);
  if (!user) return;
  const kind = req.query && req.query.kind ? String(req.query.kind) : '';
  const rows = await q(
    `SELECT doc_key, kind, title, rev, updated_at
       FROM docs
      WHERE owner_id = ? AND deleted = 0 ${kind ? 'AND kind = ?' : ''}
      ORDER BY kind, doc_key`,
    kind ? [user.id, kind] : [user.id],
  );
  return {
    ok: true,
    docs: rows.map((r) => ({
      key: r.doc_key,
      kind: r.kind,
      title: r.title,
      rev: Number(r.rev),
      updatedAt: r.updated_at,
    })),
  };
});

app.get('/api/docs/:key', async (req, reply) => {
  const user = await requireUser(req, reply);
  if (!user) return;
  const rows = await q(
    'SELECT doc_key, kind, title, content, rev, updated_at FROM docs WHERE owner_id = ? AND doc_key = ? AND deleted = 0 LIMIT 1',
    [user.id, String(req.params.key)],
  );
  if (!rows.length) return fail(reply, 404, 'not_found', '云端没有这篇文档');
  const r = rows[0];
  return {
    ok: true,
    doc: { key: r.doc_key, kind: r.kind, title: r.title, rev: Number(r.rev), updatedAt: r.updated_at, content: r.content },
  };
});

app.put('/api/docs/:key', async (req, reply) => {
  const user = await requireUser(req, reply);
  if (!user) return;

  const key = String(req.params.key || '');
  if (!/^[A-Za-z0-9._:-]{1,64}$/.test(key)) return fail(reply, 400, 'bad_key', '文档标识不合法');

  const body = req.body || {};
  if (body.content === undefined || body.content === null) return fail(reply, 400, 'content_required', '缺少 content');

  let content = body.content;
  if (typeof content !== 'string') content = JSON.stringify(content);
  if (content.length > 7 * 1024 * 1024) return fail(reply, 413, 'content_too_large', '单篇正文超过 7MB');

  const kind = String(body.kind || 'mindmap').slice(0, 32);
  const title = String(body.title || '').slice(0, 200);
  const force = body.force === true || String(req.query.force || '') === '1';
  const baseRev = Number.isFinite(Number(body.baseRev)) ? Number(body.baseRev) : 0;

  const result = await tx(async (conn) => {
    const [rows] = await conn.query(
      'SELECT id, rev, updated_at, deleted FROM docs WHERE owner_id = ? AND doc_key = ? FOR UPDATE',
      [user.id, key],
    );

    if (!rows.length) {
      if (baseRev > 0 && !force) return { conflict: true, serverRev: 0, serverUpdatedAt: null };
      await conn.query(
        'INSERT INTO docs (owner_id, doc_key, kind, title, content, rev, deleted) VALUES (?, ?, ?, ?, ?, 1, 0)',
        [user.id, key, kind, title, content],
      );
      await logChange(conn, user.id, 'doc', key, 'put', 1);
      return { rev: 1, created: true };
    }

    const row = rows[0];
    if (!force && baseRev !== Number(row.rev)) {
      return { conflict: true, serverRev: Number(row.rev), serverUpdatedAt: row.updated_at };
    }
    await conn.query(
      'UPDATE docs SET content = ?, title = IF(? = \'\', title, ?), kind = ?, rev = rev + 1, deleted = 0, updated_at = NOW() WHERE id = ?',
      [content, title, title, kind, row.id],
    );
    const nextRev = Number(row.rev) + 1;
    await logChange(conn, user.id, 'doc', key, 'put', nextRev);
    return { rev: nextRev, created: false };
  });

  if (result.conflict) {
    return reply.code(409).send({
      error: 'conflict',
      message: '云端已有更新，请先决定用哪一份',
      serverRev: result.serverRev,
      serverUpdatedAt: result.serverUpdatedAt,
    });
  }
  return { ok: true, rev: result.rev, created: !!result.created };
});

app.delete('/api/docs/:key', async (req, reply) => {
  const user = await requireUser(req, reply);
  if (!user) return;
  const key = String(req.params.key || '');
  if (!/^[A-Za-z0-9._:-]{1,64}$/.test(key)) return fail(reply, 400, 'bad_key', '文档标识不合法');
  const rev = await tx(async (conn) => {
    const [rows] = await conn.query('SELECT id, rev FROM docs WHERE owner_id = ? AND doc_key = ? FOR UPDATE', [
      user.id,
      key,
    ]);
    if (!rows.length) return 0;
    const nextRev = Number(rows[0].rev) + 1;
    await conn.query('UPDATE docs SET deleted = 1, rev = ?, updated_at = NOW() WHERE id = ?', [nextRev, rows[0].id]);
    await logChange(conn, user.id, 'doc', key, 'del', nextRev);
    return nextRev;
  });
  return { ok: true, rev };
});

/* ---------------- 阶段1：笔迹 / 图片 / 增量同步 / 旧版笔记同步 ---------------- */
registerObjectRoutes(app, { fail, requireUser });

/* ---------------- 阶段3：账号体系 / 邀请码 / 导出 ---------------- */
registerAccountRoutes(app, { fail, requireUser });

/* ---------------- 启动 ---------------- */

async function bootstrapAdmin() {
  const rows = await q('SELECT COUNT(*) AS n FROM users');
  if (Number(rows[0].n) > 0) return;
  const username = process.env.BOOTSTRAP_USER;
  const password = process.env.BOOTSTRAP_PASSWORD;
  if (!username || !password) {
    app.log.warn('users 表为空：请设置 BOOTSTRAP_USER / BOOTSTRAP_PASSWORD 或运行 npm run db:seed');
    return;
  }
  await q('INSERT INTO users (username, password_hash, display_name, role) VALUES (?, ?, ?, ?)', [
    username,
    hashPassword(password),
    username,
    'admin',
  ]);
  app.log.info(`已创建初始账号：${username}`);
}

app.listen({ port: env.port, host: env.host })
  .then(async () => {
    try {
      await bootstrapAdmin();
    } catch (err) {
      app.log.error(
        `数据库连不上（${env.db.host}:${env.db.port}/${env.db.database}）：${err.code || err.message}。` +
          ' 先启动 MySQL（pnpm db:start，或管理员执行 net start MySQL），就绪后保存任意文件即可自动重启。',
      );
    }
    app.log.info(`lonemonk-api ready  http://${env.host}:${env.port}/api/health  (repo: ${REPO_ROOT})`);
  })
  .catch((err) => {
    app.log.error(err);
    process.exit(1);
  });

for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, async () => {
    await app.close();
    await pool.end().catch(() => {});
    process.exit(0);
  });
}
