import fs from 'node:fs';
import path from 'node:path';

// 复习资料已出库：文件托管在 mind 服务器（https://mind.lonemonk.xyz/review/），
// 仓库里只保留清单 review-files.json（由 scripts/gen-review-manifest.mjs 生成），
// 构建时读清单、拼绝对地址，不再扫描本地目录，也不再把 PDF 拷进 dist。
const REVIEW_BASE = 'https://mind.lonemonk.xyz';
const MANIFEST = path.resolve(process.cwd(), 'review-files.json');

function toUrl(folder, name) {
  const rel = folder ? folder + '/' + name : name;
  return REVIEW_BASE + '/review/' + rel.split('/').map(encodeURIComponent).join('/');
}

export default {
  watch: ['./review-files.json'],
  load() {
    let list = [];
    try {
      list = JSON.parse(fs.readFileSync(MANIFEST, 'utf8'));
    } catch {
      return [];
    }
    if (!Array.isArray(list)) return [];
    return list.map((f) => ({
      name: f.name,
      folder: f.folder || '',
      ext: f.ext || '',
      size: f.size || 0,
      mtime: f.mtime || '',
      url: toUrl(f.folder || '', f.name),
    }));
  },
};
