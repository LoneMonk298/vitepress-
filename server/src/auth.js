import crypto from 'node:crypto';
import { q } from './db.js';
import { env } from './env.js';

const SCRYPT = { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };

export function sha256(text) {
  return crypto.createHash('sha256').update(text).digest('hex');
}

export function newToken() {
  return crypto.randomBytes(32).toString('base64url');
}

/** 口令哈希：scrypt$N$r$p$salt$hash（自带参数，将来可平滑升级强度） */
export function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const dk = crypto.scryptSync(String(password), salt, 64, SCRYPT);
  return ['scrypt', SCRYPT.N, SCRYPT.r, SCRYPT.p, salt.toString('base64'), dk.toString('base64')].join('$');
}

export function verifyPassword(password, stored) {
  try {
    const parts = String(stored || '').split('$');
    if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
    const [, N, r, p, saltB64, hashB64] = parts;
    const expect = Buffer.from(hashB64, 'base64');
    const dk = crypto.scryptSync(String(password), Buffer.from(saltB64, 'base64'), expect.length, {
      N: Number(N),
      r: Number(r),
      p: Number(p),
      maxmem: 64 * 1024 * 1024,
    });
    return expect.length === dk.length && crypto.timingSafeEqual(expect, dk);
  } catch {
    return false;
  }
}

export function parseCookies(header) {
  const out = {};
  if (!header) return out;
  for (const seg of String(header).split(';')) {
    const i = seg.indexOf('=');
    if (i < 0) continue;
    const k = seg.slice(0, i).trim();
    const v = seg.slice(i + 1).trim();
    if (k) out[k] = decodeURIComponent(v);
  }
  return out;
}

export async function createSession(userId, req) {
  const token = newToken();
  await q(
    `INSERT INTO sessions (user_id, token_hash, ua, ip, expires_at, last_seen_at)
     VALUES (?, ?, ?, ?, DATE_ADD(NOW(), INTERVAL ? DAY), NOW())`,
    [
      userId,
      sha256(token),
      String(req.headers['user-agent'] || '').slice(0, 255),
      String(req.ip || '').slice(0, 64),
      env.sessionDays,
    ],
  );
  return token;
}

export async function getSessionUser(req) {
  const token = parseCookies(req.headers.cookie)[env.cookieName];
  if (!token) return null;
  const rows = await q(
    `SELECT s.id AS sid, u.id AS uid, u.username, u.display_name, u.role, u.status
       FROM sessions s JOIN users u ON u.id = s.user_id
      WHERE s.token_hash = ? AND s.expires_at > NOW()
      LIMIT 1`,
    [sha256(token)],
  );
  if (!rows.length) return null;
  const row = rows[0];
  if (!Number(row.status)) return null;
  q('UPDATE sessions SET last_seen_at = NOW() WHERE id = ?', [row.sid]).catch(() => {});
  return {
    id: Number(row.uid),
    username: row.username,
    displayName: row.display_name || row.username,
    role: row.role,
    sessionId: Number(row.sid),
  };
}

export async function destroySession(req) {
  const token = parseCookies(req.headers.cookie)[env.cookieName];
  if (!token) return;
  await q('DELETE FROM sessions WHERE token_hash = ?', [sha256(token)]);
}

export function sessionCookie(token) {
  const parts = [
    `${env.cookieName}=${token}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${env.sessionDays * 24 * 3600}`,
  ];
  if (env.cookieSecure) parts.push('Secure');
  return parts.join('; ');
}

export function clearCookie() {
  const parts = [`${env.cookieName}=`, 'Path=/', 'HttpOnly', 'SameSite=Lax', 'Max-Age=0'];
  if (env.cookieSecure) parts.push('Secure');
  return parts.join('; ');
}
