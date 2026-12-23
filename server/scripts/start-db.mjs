/**
 * 本地开发用：确保 MySQL 在跑。
 * 优先用 Windows 服务（需要管理员权限），没权限就自己拉起 mysqld 进程。
 *
 * 用法：pnpm db:start
 */
import net from 'node:net';
import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { env } from '../src/env.js';

const HOST = env.db.host === 'localhost' ? '127.0.0.1' : env.db.host;
const PORT = env.db.port;

function probe(host, port, timeout = 1000) {
  return new Promise((resolve) => {
    const sock = net.connect({ host, port });
    const done = (ok) => {
      sock.destroy();
      resolve(ok);
    };
    sock.setTimeout(timeout);
    sock.once('connect', () => done(true));
    sock.once('timeout', () => done(false));
    sock.once('error', () => done(false));
  });
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitUp(totalMs) {
  const t0 = Date.now();
  while (Date.now() - t0 < totalMs) {
    if (await probe(HOST, PORT)) return true;
    await sleep(800);
  }
  return false;
}

if (await probe(HOST, PORT)) {
  console.log(`✓ MySQL 已在 ${HOST}:${PORT} 运行`);
  process.exit(0);
}

// 1) 先试 Windows 服务（需要管理员）
if (process.platform === 'win32') {
  const svc = spawnSync('sc.exe', ['query', 'MySQL'], { encoding: 'utf8' });
  const exists = (svc.stdout || '').includes('SERVICE_NAME');
  if (exists) {
    console.log('… 尝试启动服务 MySQL（需要管理员权限）');
    const r = spawnSync('net.exe', ['start', 'MySQL'], { encoding: 'utf8' });
    if (r.status === 0 && (await waitUp(15000))) {
      console.log('✓ 服务已启动');
      process.exit(0);
    }
    console.log('  服务启动失败（通常是没管理员权限），改为直接拉起 mysqld');
  }
}

// 2) 直接拉起 mysqld（普通权限即可）
const candidates = [
  process.env.MYSQL_HOME,
  'D:\\Project\\mysql-8.4.4-winx64',
  'C:\\Program Files\\MySQL\\MySQL Server 8.0',
  'C:\\Program Files\\MySQL\\MySQL Server 8.4',
].filter(Boolean);

const home = candidates.find((p) => fs.existsSync(path.join(p, 'bin', process.platform === 'win32' ? 'mysqld.exe' : 'mysqld')));
if (!home) {
  console.error('✗ 找不到 MySQL 安装目录，请设置环境变量 MYSQL_HOME 指向安装根目录');
  process.exit(1);
}

const exe = path.join(home, 'bin', process.platform === 'win32' ? 'mysqld.exe' : 'mysqld');
const ini = path.join(home, 'my.ini');
const args = fs.existsSync(ini) ? [`--defaults-file=${ini}`, '--console'] : ['--console'];
const logFile = path.join(process.env.TEMP || '/tmp', 'mysqld.dev.log');

console.log(`… 启动 ${exe}`);
const child = spawn(exe, args, {
  detached: true,
  stdio: 'ignore',
  windowsHide: true,
});
child.unref();

if (await waitUp(30000)) {
  console.log(`✓ MySQL 已就绪：${HOST}:${PORT}（日志 ${logFile}）`);
  console.log('  提示：这是临时进程，重启电脑后需要再执行一次 pnpm db:start');
  console.log('  想一劳永逸：用管理员 PowerShell 执行  sc config MySQL start= auto   然后  net start MySQL');
  process.exit(0);
}

console.error('✗ mysqld 30 秒内没起来。检查端口占用或查看日志：' + logFile);
process.exit(1);
