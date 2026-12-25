/**
 * 图片体检：谁占了磁盘、库和盘对不对得上、哪里有大图
 *
 *   node server/scripts/img-report.mjs
 *   node server/scripts/img-report.mjs --top=30
 *
 * 只读，不改任何数据。需要能连上 MySQL（读 server/.env）。
 */
import fs from 'node:fs';
import path from 'node:path';
import { q, pool } from '../src/db.js';
import { env } from '../src/env.js';

const arg = (name, dflt) => {
  const hit = process.argv.find((a) => a.startsWith('--' + name + '='));
  return hit ? hit.split('=')[1] : dflt;
};
const TOP = Number(arg('top', 15));

const mb = (n) => (n / 1048576).toFixed(1) + ' MB';
const pct = (a, b) => (b ? ((a / b) * 100).toFixed(1) + '%' : '0%');

function walk(dir, out = []) {
  let list;
  try {
    list = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const e of list) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) walk(full, out);
    else if (e.isFile()) out.push(full);
  }
  return out;
}

const imgRoot = path.join(env.dataDir, 'imgs');

console.log('数据目录：' + imgRoot + (fs.existsSync(imgRoot) ? '' : '  （目录不存在）'));
console.log('单图上限：' + Math.round(env.imgMaxBytes / 1048576) + ' MB   每账号配额：' + Math.round(env.imgQuotaBytes / 1048576) + ' MB\n');

const perUser = await q(
  `SELECT owner_id, COUNT(*) AS n, COALESCE(SUM(bytes),0) AS total
     FROM images GROUP BY owner_id ORDER BY total DESC`,
);
const totalRow = await q('SELECT COUNT(*) AS n, COALESCE(SUM(bytes),0) AS total FROM images');
const total = Number(totalRow[0].total) || 0;

console.log('=== 每账号占用（数据库记账）===');
if (!perUser.length) console.log('  images 表还是空的');
for (const r of perUser) {
  console.log(
    `  user ${String(r.owner_id).padStart(3)}  ${String(r.n).padStart(5)} 张  ${mb(Number(r.total)).padStart(11)}  ${pct(Number(r.total), total)}`,
  );
}
console.log(`  合计 ${totalRow[0].n} 张  ${mb(total)}\n`);

console.log(`=== 最大的 ${TOP} 张 ===`);
const big = await q(
  `SELECT owner_id, sha256, mime, bytes FROM images ORDER BY bytes DESC LIMIT ${TOP}`,
);
for (const r of big) {
  console.log(`  ${mb(Number(r.bytes)).padStart(10)}  user ${r.owner_id}  ${r.mime}  ${r.sha256.slice(0, 12)}`);
}
console.log('');

/* 盘 vs 库 */
const files = walk(imgRoot);
let diskBytes = 0;
const diskShas = new Map(); // sha -> filePath
for (const f of files) {
  const st = fs.statSync(f);
  diskBytes += st.size;
  const base = path.basename(f);
  const sha = base.split('.')[0];
  if (/^[0-9a-f]{64}$/.test(sha)) diskShas.set(sha, f);
}
const rows = await q('SELECT owner_id, sha256 FROM images');
const dbShas = new Set(rows.map((r) => r.sha256));
const orphanFiles = [...diskShas.keys()].filter((s) => !dbShas.has(s));
const missingFiles = [...dbShas].filter((s) => !diskShas.has(s));

console.log('=== 盘与库对账 ===');
console.log(`  磁盘：${files.length} 个文件，${mb(diskBytes)}`);
console.log(`  数据库：${rows.length} 条记录，${mb(total)}`);
console.log(`  盘上有、库里没有（可清理）：${orphanFiles.length} 个`);
console.log(`  库里有、盘上缺文件（记录坏了）：${missingFiles.length} 条`);
if (missingFiles.length) console.log('    例：' + missingFiles.slice(0, 5).join(', '));
console.log('');

const warn = Math.round(env.imgQuotaBytes * 0.8);
const heavy = perUser.filter((r) => Number(r.total) > warn);
if (heavy.length) {
  console.log('=== 接近配额（>80%）===');
  for (const r of heavy) console.log(`  user ${r.owner_id}：${mb(Number(r.total))} / ${mb(env.imgQuotaBytes)}`);
  console.log('  建议：node server/scripts/img-shrink.mjs            （先看试算）');
  console.log('        node server/scripts/img-shrink.mjs --apply    （确认后真压）\n');
} else if (total) {
  console.log('没有账号接近配额。压不压缩都不急。\n');
}

await pool.end();
