/**
 * 把服务器上已有的图片压成 WebP（默认只试算，不动文件）
 *
 *   node server/scripts/img-shrink.mjs                 # 试算，打印预估能省多少
 *   node server/scripts/img-shrink.mjs --apply         # 真的压
 *   node server/scripts/img-shrink.mjs --user=2 --apply
 *
 * 依赖：npm i sharp --omit=dev   （可选依赖，没装就只提示不报错）
 *
 * 做法：原图 → 旋正 → 长边缩到 --max-edge（默认 1600）→ WebP --quality（默认 0.82）
 *      体积没明显变小就跳过；成功后写新 sha 文件、更新 images 行、删旧文件。
 * 注意：图片 URL 是 /api/img/<sha>，改 sha 会让旧链接失效；
 *      客户端正文里存的是 mmimg://别名，不是 sha，所以正常同步不受影响。
 */
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { q, pool } from '../src/db.js';
import { env } from '../src/env.js';

const arg = (name, dflt) => {
  const hit = process.argv.find((a) => a.startsWith('--' + name + '=') || a === '--' + name);
  if (!hit) return dflt;
  if (!hit.includes('=')) return true;
  return hit.split('=')[1];
};

const APPLY = arg('apply', false) === true || arg('apply', '0') === '1';
const ONLY_USER = Number(arg('user', 0)) || 0;
const MIN_BYTES = Number(arg('min-kb', 200)) * 1024;
const MAX_EDGE = Number(arg('max-edge', 1600));
const QUALITY = Number(arg('quality', 0.82));
const SHRINK_RATIO = 0.97;

let sharp;
try {
  ({ default: sharp } = await import('sharp'));
} catch {
  console.error('缺少 sharp。先在服务器上装：');
  console.error('  cd /www/wwwroot/<你的后端目录> && npm i sharp --omit=dev');
  process.exit(2);
}

const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');
const mb = (n) => (n / 1048576).toFixed(2) + ' MB';
const IMG_ROOT = path.join(env.dataDir, 'imgs');

function findFile(ownerId, sha) {
  const dir = path.join(IMG_ROOT, String(ownerId), sha.slice(0, 2));
  let list;
  try {
    list = fs.readdirSync(dir);
  } catch {
    return null;
  }
  const hit = list.find((f) => f.split('.')[0] === sha);
  return hit ? path.join(dir, hit) : null;
}

const where = ONLY_USER ? 'WHERE owner_id = ?' : '';
const sql = `SELECT id, owner_id, sha256, mime, bytes FROM images ${where} ORDER BY bytes DESC`;
const rows = ONLY_USER ? await q(sql, [ONLY_USER]) : await q(sql);

console.log(`模式：${APPLY ? '执行' : '试算（加 --apply 才真正改写）'}`);
console.log(`阈值：>${Math.round(MIN_BYTES / 1024)}KB 才处理；长边 ${MAX_EDGE}px；WebP q=${QUALITY}\n`);

let scanned = 0,
  changed = 0,
  saved = 0,
  skipped = 0,
  failed = 0;

for (const row of rows) {
  scanned++;
  const oldBytes = Number(row.bytes);
  if (oldBytes < MIN_BYTES) {
    skipped++;
    continue;
  }
  const file = findFile(row.owner_id, row.sha256);
  if (!file) {
    console.log(`  ! user ${row.owner_id} ${row.sha256.slice(0, 10)} 盘上找不到文件，跳过`);
    skipped++;
    continue;
  }
  let out;
  try {
    const buf = await fsp.readFile(file);
    out = await sharp(buf)
      .rotate()
      .resize({ width: MAX_EDGE, height: MAX_EDGE, fit: 'inside', withoutEnlargement: true })
      .webp({ quality: QUALITY, effort: 4 })
      .toBuffer();
  } catch (err) {
    console.log(`  ! user ${row.owner_id} ${row.sha256.slice(0, 10)} 处理失败：${err.message}`);
    failed++;
    continue;
  }
  if (out.length >= oldBytes * SHRINK_RATIO) {
    skipped++;
    continue;
  }
  const newSha = sha256(out);
  if (newSha === row.sha256) {
    skipped++;
    continue;
  }
  const dup = await q('SELECT id FROM images WHERE owner_id = ? AND sha256 = ? LIMIT 1', [row.owner_id, newSha]);
  if (dup.length) {
    console.log(`  = user ${row.owner_id} ${row.sha256.slice(0, 10)} 压缩后与已存在的图重复，跳过`);
    skipped++;
    continue;
  }
  const save = Math.round(((oldBytes - out.length) / oldBytes) * 100);
  console.log(
    `  ${APPLY ? '✓' : '·'} user ${row.owner_id} ${row.sha256.slice(0, 10)}  ${mb(oldBytes)} → ${mb(out.length)}  -${save}%`,
  );
  changed++;
  saved += oldBytes - out.length;

  if (!APPLY) continue;

  const newPath = path.join(IMG_ROOT, String(row.owner_id), newSha.slice(0, 2), `${newSha}.webp`);
  try {
    await fsp.mkdir(path.dirname(newPath), { recursive: true });
    await fsp.writeFile(newPath, out);
    await q('UPDATE images SET sha256 = ?, mime = ?, bytes = ? WHERE id = ?', [newSha, 'image/webp', out.length, row.id]);
    const still = await q('SELECT COUNT(*) AS n FROM images WHERE owner_id = ? AND sha256 = ?', [row.owner_id, row.sha256]);
    if (!Number(still[0].n)) await fsp.unlink(file).catch(() => {});
  } catch (err) {
    failed++;
    console.log(`  ! 写回失败 ${row.sha256.slice(0, 10)}：${err.message}`);
  }
}

console.log('\n=== 汇总 ===');
console.log(`  扫描 ${scanned} 张，可压缩 ${changed} 张，跳过 ${skipped} 张，失败 ${failed} 张`);
console.log(`  ${APPLY ? '已省' : '预计可省'} ${mb(saved)}`);
if (!APPLY && changed) console.log('\n确认无误后执行：node server/scripts/img-shrink.mjs --apply');

await pool.end();
