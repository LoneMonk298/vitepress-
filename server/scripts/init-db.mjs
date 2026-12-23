import fs from 'node:fs';
import path from 'node:path';
import mysql from 'mysql2/promise';
import { env, ROOT } from '../src/env.js';

const sqlFile = path.join(ROOT, 'sql', 'schema.sql');
const sql = fs.readFileSync(sqlFile, 'utf8');

const conn = await mysql.createConnection({
  host: env.db.host,
  port: env.db.port,
  user: env.db.user,
  password: env.db.password,
  multipleStatements: true,
  charset: 'utf8mb4',
});

try {
  await conn.query(sql);
  const [rows] = await conn.query(
    `SELECT TABLE_NAME AS t FROM information_schema.tables WHERE table_schema = ? ORDER BY TABLE_NAME`,
    [env.db.database],
  );
  console.log(`✓ 建库完成：${env.db.database}`);
  console.log('  表：' + rows.map((r) => r.t).join(', '));
} finally {
  await conn.end();
}
