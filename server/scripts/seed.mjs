/**
 * 把仓库里 25 个静态章节（docs/public/mindmaps/data/*.js）导入 MySQL，作为 rev=1 的初始云端文档。
 *
 * 用法：
 *   node server/scripts/seed.mjs            # 只补缺失的章节，已存在的一律不覆盖（安全）
 *   node server/scripts/seed.mjs --force    # 用静态原版覆盖云端正文（rev+1，慎用）
 *
 * 需要 .env 里配置 SEED_USER / SEED_PASSWORD（账号不存在会自动创建）。
 */
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { env, REPO_ROOT } from '../src/env.js';
import { pool, q } from '../src/db.js';
import { hashPassword } from '../src/auth.js';

const force = process.argv.includes('--force');
const mmDir = path.join(REPO_ROOT, 'docs', 'public', 'mindmaps');

function evalWindow(file) {
  const code = fs.readFileSync(file, 'utf8');
  const sandbox = { window: {}, console };
  vm.createContext(sandbox);
  vm.runInContext(code, sandbox, { timeout: 10000, filename: file });
  return sandbox.window;
}

const username = process.env.SEED_USER || 'lonemonk';
const password = process.env.SEED_PASSWORD || process.env.BOOTSTRAP_PASSWORD || '';

let users = await q('SELECT id FROM users WHERE username = ? LIMIT 1', [username]);
let userId;
if (users.length) {
  userId = Number(users[0].id);
} else {
  if (!password) {
    console.error('✗ 账号不存在，且没有提供 SEED_PASSWORD / BOOTSTRAP_PASSWORD，无法创建');
    process.exit(1);
  }
  const ins = await q('INSERT INTO users (username, password_hash, display_name, role) VALUES (?, ?, ?, ?)', [
    username,
    hashPassword(password),
    username,
    'admin',
  ]);
  userId = Number(ins.insertId);
  console.log(`✓ 已创建账号：${username}（role=admin）`);
}

const index = evalWindow(path.join(mmDir, 'index.js')).MM_INDEX || [];
if (!index.length) {
  console.error('✗ 读取 MM_INDEX 失败');
  process.exit(1);
}

let inserted = 0;
let skipped = 0;
let updated = 0;

for (const item of index) {
  const file = path.join(mmDir, 'data', `${item.file}.js`);
  if (!fs.existsSync(file)) {
    console.warn(`! 缺少 ${item.file}.js，跳过`);
    continue;
  }
  const data = evalWindow(file).MM_DATA;
  if (!data || !data.nodeData) {
    console.warn(`! ${item.file}.js 没有 MM_DATA，跳过`);
    continue;
  }
  const content = JSON.stringify(data);
  const title = `${item.sheet} · ${item.chapter}`;

  const existing = await q('SELECT id, rev FROM docs WHERE owner_id = ? AND doc_key = ? LIMIT 1', [userId, item.file]);
  if (!existing.length) {
    await q('INSERT INTO docs (owner_id, doc_key, kind, title, content, rev) VALUES (?, ?, ?, ?, ?, 1)', [
      userId,
      item.file,
      'mindmap',
      title,
      content,
    ]);
    inserted += 1;
    continue;
  }
  if (force) {
    await q('UPDATE docs SET content = ?, title = ?, rev = rev + 1, updated_at = NOW() WHERE id = ?', [
      content,
      title,
      existing[0].id,
    ]);
    updated += 1;
  } else {
    skipped += 1;
  }
}

console.log(`✓ 导入完成：新增 ${inserted}，跳过 ${skipped}，覆盖 ${updated}（用户 ${username} / 库 ${env.db.database}）`);
await pool.end();
