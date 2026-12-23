# lonemonk-api · 自建同步服务

导图（`docs/public/mindmaps/`）与「408 考点学习管理表」共用的账号 + 增量同步后端。
技术栈：Node 20+ / Fastify 5 / MySQL 8。没有 ORM、没有 JWT、没有 Redis，两个依赖搞定。

```
server/
├─ src/index.js        路由（6 个业务接口 + 2 个辅助）
├─ src/db.js           mysql2 连接池 + 事务封装
├─ src/auth.js         scrypt 口令哈希、不透明会话 token、Cookie
├─ src/env.js          读 server/.env
├─ sql/schema.sql      三张表（users / sessions / docs）
├─ scripts/init-db.mjs 建库建表
├─ scripts/seed.mjs    把 25 章静态导图导入 MySQL
└─ .env.example        配置模板
```

## 1. 本地跑起来

```bash
# 0) 确保 MySQL 在跑（没装管理员服务也能用，会自动拉起 mysqld）
cd ..
pnpm db:start

# 1) 后端依赖
cd server && npm install

# 2) 配置
cp .env.example .env      # Windows: copy .env.example .env
#   填 DB_PASSWORD、BOOTSTRAP_PASSWORD、SEED_PASSWORD

# 3) 建库 + 导入 25 章
npm run db:init
npm run db:seed

# 4) 起服务（http://127.0.0.1:8787）
npm start
```

前端：

```bash
pnpm install
pnpm dev        # 5173，/api 已由 config.ts 的 vite proxy 转发到 8787
```

打开 `http://localhost:5173/mindmaps/` → 右上「云同步」→ 用 `.env` 里的 `SEED_USER / SEED_PASSWORD` 登录。
`http://localhost:5173/考研408考点学习管理表.html` 用同一个账号，数据存在 `doc_key=study-table`。

> `/mindmaps/` 和 `/notes/` 这类静态目录，dev 下曾经会落到 VitePress 的 404 页。
> `config.ts` 里加了 `servePublicDirIndex` 插件，现在 `/mindmaps/`、`/notes/` 直接可用；如果还 404，用 `/mindmaps/index.html`。

## 2. 接口

所有接口前缀 `/api`，鉴权靠 httpOnly Cookie（`nk_sid`，默认 30 天，可滑窗续期）。

| 方法 | 路径 | 说明 |
|---|---|---|
| POST | `/auth/login` | `{username,password}` → 下发 Cookie |
| POST | `/auth/register` | `ALLOW_REGISTER=0` 时返回 403 |
| POST | `/auth/logout` | 删会话 + 清 Cookie |
| GET | `/auth/me` | 当前用户 |
| GET | `/meta` | `{allowRegister}`，前端据此显示注册按钮 |
| GET | `/docs?kind=` | 只回 `key/kind/title/rev/updatedAt`，不含正文 |
| GET | `/docs/:key` | 单篇全文 |
| PUT | `/docs/:key` | `{content,baseRev,title?,kind?,force?}`；`baseRev` 不等于库里 `rev` → **409** 带 `serverRev` |
| DELETE | `/docs/:key` | 软删除（`deleted=1`，`rev+1`） |
| GET | `/health` | 探活 |

约定：
- `content` 是**字符串**（导图就是 `MindElixir.getData()` 的 JSON 文本），单篇上限 7MB。
- `doc_key` 就是章节号 `0-1`、`3-8`，学习表是 `study-table`。
- 409 之后客户端要么拉云端、要么带 `force:true` 覆盖——由用户点按钮决定，服务端不猜。

## 3. 数据模型

| 表 | 作用 | 关键点 |
|---|---|---|
| `users` | 账号 | `password_hash` 是 `scrypt$N$r$p$salt$hash`，自带参数便于日后升级强度 |
| `sessions` | 会话 | 只存 token 的 SHA-256；可按行吊销；`expires_at` 到期失效 |
| `docs` | 文档 | `UNIQUE(owner_id,doc_key)`；`rev` 乐观锁；`deleted` 墓碑；正文 `LONGTEXT` |

图片不进库：现有 33 张在 `docs/public/mindmaps/assets/` 由静态托管；将来要上传新图再加 `assets` 表和 `/api/assets`（sha256 命名去重）。

## 4. 宝塔部署

目标形态：同一个域名下 `/` 是静态站点、`/api/` 反代到 Node。同源 → 不用 CORS、Cookie 直接可用。

1. **装环境**：宝塔「软件商店」装 `Node.js 版本管理器`（Node 20/22）、`MySQL 8.0`、`Nginx`。
2. **放代码**：把仓库传到 `/www/wwwroot/blog`（只放 `server/` 也行，但要保证 `docs/public/mindmaps/data/*.js` 还在，否则 seed 导不进去）。
3. **建库**：宝塔 → 数据库 → 添加数据库 `lonemonk`（utf8mb4），记下账号密码。
4. **装依赖**：终端 `cd /www/wwwroot/blog/server && npm install --omit=dev`。
5. **写 .env**：`HOST=127.0.0.1`、`PORT=8787`、数据库四项、`BOOTSTRAP_PASSWORD`、`SEED_PASSWORD`、`COOKIE_SECURE=1`（上了 HTTPS 之后）。
6. **建表导入**：`npm run db:init && npm run db:seed`。
7. **托管进程**：宝塔 → Node 项目 → 添加，启动文件 `server/src/index.js`，端口 `8787`，运行方式 `PM2`，开机自启。
8. **反代**：站点设置 → 配置文件，在 `server {}` 里加
   ```nginx
   location /api/ {
       proxy_pass http://127.0.0.1:8787;
       proxy_http_version 1.1;
       proxy_set_header Host $host;
       proxy_set_header X-Real-IP $remote_addr;
       proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
       proxy_set_header X-Forwarded-Proto $scheme;
       client_max_body_size 10m;   # 学习表整包可能几百 KB，留余量
   }
   ```
9. **静态站点**：`docs/.vitepress/dist` 作为站点根目录（或继续用 GitHub Pages，但那样要跨域，把 `CORS_ORIGINS` 填成 `https://blog.lonemonk.xyz` 且 `COOKIE_SECURE=1`）。
10. **HTTPS**：站点开 SSL 后，`.env` 改 `COOKIE_SECURE=1` 并重启 Node 项目。
11. **备份**：宝塔 → 计划任务 → 备份数据库 `lonemonk`，每天一次，保留 7 天。

### 上线检查清单
- [ ] `docs/public/key.txt` 已删除（里面是 jsonbin 的 bin id + access key，且在公开目录）
- [ ] `docs/public/_backup/` 已删除或移出 public（旧版 HTML 也带 jsonbin 代码）
- [ ] `.env` 不在仓库里（`server/.gitignore` 已忽略）
- [ ] `BOOTSTRAP_PASSWORD` 改成强密码，建完账号后可留空
- [ ] `COOKIE_SECURE=1`（HTTPS 站点）
- [ ] jsonbin 那边把旧 Key 吊销（Bin 里可能还有历史数据，留 1 个月只读兜底）

## 5. 将来开放注册

只想给自己用：保持 `ALLOW_REGISTER=0`（默认），前端注册按钮自动隐藏。

要开放注册：`.env` 改 `ALLOW_REGISTER=1` → 重启 → 前端按钮自动出现（页面会调 `/meta` 判断）。
表结构不用动：`docs.owner_id` 已经隔离，每个用户只能读写自己的行。

开放前建议补三件事（代码留了位置）：
1. 邮箱验证 / 邀请码：在 `/auth/register` 里加一步校验；
2. 按 IP 的注册频率限制（登录已有 5 分钟 10 次的上限，注册还没做）；
3. 每用户文档数 / 单篇体积的配额。

## 6. 老数据怎么上来

导图页的编辑历史上存在浏览器 `localStorage['mm408:<章节>']`，没有 rev。
本地已存在的编辑会被视为「未同步改动」：登录后打开「云同步 → 推送本机」即可一次性上传（`baseRev=0` 新建）。
学习表同理：`localStorage['kaoyan_408_data']` 点「推送到云端」写入 `study-table`。

## 7. 排错

| 现象 | 原因 | 处理 |
|---|---|---|
| 接口 401 | Cookie 没带上 | 前端 `credentials:'include'`；跨域时 `CORS_ORIGINS` + `COOKIE_SECURE` |
| 接口 409 | 两端都改过 | 正常行为，点「用本机覆盖」即 `force` |
| 502 | Node 进程没起 | 宝塔 Node 项目日志 / `pm2 logs` |
| 表不存在 | 没跑 `db:init` 或库名不对 | 核对 `.env` 的 `DB_NAME` |
| 图片 404 | 页面路径变了导致 `./assets/` 解析错 | 章节数据里的图片是相对路径，`/mindmaps/` 必须保持原路径 |
| 启动就报 `ECONNREFUSED 127.0.0.1:3306` 然后 `Failed running` | MySQL 没启动（服务是「手动/已停止」） | `pnpm db:start`；想一劳永逸用管理员执行 `sc config MySQL start= auto` + `net start MySQL` |
| 页面 404 `PAGE NOT FOUND` | 访问 `/notes/`、`/mindmaps/` 这类静态目录，dev 下没有目录索引 | 已由 `servePublicDirIndex` 插件修好；仍不行就用 `/notes/index.html` |
| `listen EADDRINUSE 127.0.0.1:8787` | 已经有一个 API 实例在跑（旧的 `--watch` 或手动启动的） | 关掉多余的那个窗口，或用 `Get-NetTCPConnection -LocalPort 8787` 找到 pid 结束掉 |
| 修改代码后 API 没反应 | `node --watch` 只跟踪被 import 的文件 | 保存一次 `server/src/index.js` 触发重启 |
