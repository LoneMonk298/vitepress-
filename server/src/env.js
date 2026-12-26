import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.resolve(here, '..'); // server/
export const REPO_ROOT = path.resolve(ROOT, '..'); // 仓库根

/** 极简 .env 加载：不引入 dotenv，避免额外依赖 */
function loadDotEnv() {
  const file = path.join(ROOT, '.env');
  if (!fs.existsSync(file)) return;
  const text = fs.readFileSync(file, 'utf8');
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq < 0) continue;
    const key = line.slice(0, eq).trim();
    let val = line.slice(eq + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    if (process.env[key] === undefined) process.env[key] = val;
  }
}
loadDotEnv();

const bool = (v, dflt = false) => (v === undefined || v === '' ? dflt : String(v) === '1' || String(v) === 'true');

export const env = {
  port: Number(process.env.PORT || 8787),
  host: process.env.HOST || '127.0.0.1',
  db: {
    host: process.env.DB_HOST || '127.0.0.1',
    port: Number(process.env.DB_PORT || 3306),
    user: process.env.DB_USER || 'root',
    password: process.env.DB_PASSWORD || '',
    database: process.env.DB_NAME || 'lonemonk',
  },
  /** 图片等二进制文件落盘目录；宝塔部署时指到站点数据目录，别放在 dist 里 */
  dataDir: path.resolve(ROOT, process.env.DATA_DIR || 'data'),
  /** 单张图片上传上限 */
  imgMaxBytes: Number(process.env.IMG_MAX_MB || 12) * 1024 * 1024,
  /** 每个账号的图片总配额（MB），超了拒绝上传；0 表示不限制 */
  imgQuotaBytes: Number(process.env.IMG_QUOTA_MB || 2048) * 1024 * 1024,
  /** 关闭时 /auth/register 返回 403；将来开放注册改成 1 即可 */
  allowRegister: bool(process.env.ALLOW_REGISTER, false),
  /** 开放注册时是否必须带邀请码（REQUIRE_INVITE=1） */
  requireInvite: bool(process.env.REQUIRE_INVITE, false),
  cookieName: process.env.COOKIE_NAME || 'nk_sid',
  cookieSecure: bool(process.env.COOKIE_SECURE, false),
  sessionDays: Number(process.env.SESSION_DAYS || 30),
  /** 同源部署留空；跨域部署（如 api.blog.lonemonk.xyz）填完整来源，逗号分隔 */
  corsOrigins: (process.env.CORS_ORIGINS || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean),
};
