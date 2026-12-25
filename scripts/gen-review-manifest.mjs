/**
 * 生成复习资料清单 review-files.json
 *
 * 复习资料 PDF 已出库（不再进 Git，避免仓库被上百 MB 撑爆），
 * 文件实际托管在 mind 服务器：https://mind.lonemonk.xyz/review/
 * 仓库里只保留这份清单，构建时由 review-files.data.js 读取。
 *
 * 用法：
 *   node scripts/gen-review-manifest.mjs                # 默认扫 ../_static/review
 *   node scripts/gen-review-manifest.mjs D:\some\dir    # 指定目录
 *
 * 上传完新资料后跑一次、提交 review-files.json 即可。
 */
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const SRC = path.resolve(ROOT, process.argv[2] || '../_static/review');
const OUT = path.join(ROOT, 'review-files.json');
const SKIP = new Set(['README.md', '.DS_Store']);

function walk(dir, folder) {
  const out = [];
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const entry of entries) {
    if (entry.name.startsWith('.') || SKIP.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...walk(full, folder ? folder + '/' + entry.name : entry.name));
    } else if (entry.isFile()) {
      const stat = fs.statSync(full);
      out.push({
        name: entry.name,
        folder: folder || '',
        ext: path.extname(entry.name).slice(1).toLowerCase(),
        size: stat.size,
        mtime: stat.mtime.toISOString().slice(0, 10),
      });
    }
  }
  return out;
}

const files = walk(SRC, '').sort((a, b) => a.name.localeCompare(b.name, 'zh'));
fs.writeFileSync(OUT, JSON.stringify(files, null, 2) + '\n', 'utf8');
console.log(`扫描 ${SRC}\n写入 ${OUT}：${files.length} 个文件，共 ${(files.reduce((s, f) => s + f.size, 0) / 1048576).toFixed(1)} MB`);
