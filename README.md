# 墨记 · 个人笔记知识库

用 **Node.js + Supabase + Vercel** 做的个人笔记知识库：Markdown 写作、标签体系、全文搜索、AI 摘要，
数据存在自己的 Supabase 云端数据库里，部署在 Vercel 上，可绑定自己的域名。

> 低代码实践课程综合项目（练习一 ~ 练习四所学内容的整合应用）

---

## 一、功能清单

| 模块 | 能力 |
| --- | --- |
| 账户 | 邮箱 + 密码注册 / 登录 / 退出，会话自动续期 |
| 笔记 | 新建、编辑（1 秒自动保存）、删除、置顶、收藏 |
| 组织 | 多标签（最多 12 个 / 篇）、标签云、按标签筛选 |
| 检索 | 标题 + 正文 + 标签全文搜索，支持组合筛选 |
| 写作 | Markdown 实时预览（marked 渲染 + DOMPurify 防注入） |
| 统计 | 笔记数、总字数、标签数、收藏数 |
| AI（可选） | 一键生成摘要与标签建议，任何 OpenAI 兼容接口均可 |

## 二、技术架构

```
浏览器（原生 JS + Markdown 渲染）
        │  Bearer <access_token>
        ▼
Node.js / Express（Vercel Serverless Function）
        │  @supabase/supabase-js（带用户 JWT）
        ▼
Supabase Postgres + Auth + RLS
```

- **前端**：原生 HTML/CSS/JS，零构建，`public/` 目录直接被 Vercel CDN 托管
- **后端**：Express 4，一套代码本地 `node server.js` 与 Vercel `api/index.js` 通用
- **鉴权**：Supabase Auth 签发 JWT，后端逐次校验，数据库用 RLS 把每条笔记锁在 `auth.uid()` 上
- **密钥**：只放环境变量；前端拿到的 publishable key 本身是公开密钥，真正的边界是 RLS

## 三、目录结构

```
notes-kb/
├── api/index.js            # Vercel Serverless 入口
├── server.js               # 本地启动入口
├── src/
│   ├── app.js              # Express 装配（含 /api/config、/api/health）
│   ├── supabase.js         # Supabase 客户端工厂
│   ├── middleware/auth.js  # JWT 校验中间件
│   └── routes/
│       ├── notes.js        # 笔记增删改查
│       ├── meta.js         # 标签云、统计
│       └── ai.js           # AI 摘要（可选）
├── public/
│   ├── index.html
│   ├── css/style.css
│   ├── js/app.js
│   └── vendor/             # supabase-js / marked / dompurify（本地化，不依赖外网 CDN）
├── sql/schema.sql          # 建表 + 索引 + updated_at 触发器 + RLS 策略
├── vercel.json
├── .env.example
└── package.json
```

## 四、本地运行

```bash
npm install
cp .env.example .env      # 填入 SUPABASE_URL / SUPABASE_ANON_KEY
node server.js            # 打开 http://localhost:3000
```

## 五、数据库

在 Supabase 控制台 → SQL Editor 执行 [`sql/schema.sql`](sql/schema.sql)，会完成：

1. 建 `notes` 表（uuid 主键、`user_id` 默认 `auth.uid()`、`tags text[]`）
2. 建索引（`user_id + updated_at`、`tags` 的 GIN 索引）
3. 建 `updated_at` 自动更新触发器
4. 开启 RLS，并只允许本人读写自己的笔记

## 六、接口一览

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/health` | 健康检查（是否配置了 Supabase / AI）|
| GET | `/api/config` | 前端运行时配置（Supabase URL、公开密钥、AI 开关）|
| GET | `/api/notes?q=&tag=&view=` | 列表 / 搜索 / 筛选 |
| POST | `/api/notes` | 新建笔记 |
| GET | `/api/notes/:id` | 单篇详情 |
| PATCH | `/api/notes/:id` | 更新标题、正文、标签、置顶、收藏 |
| DELETE | `/api/notes/:id` | 删除 |
| GET | `/api/tags` | 标签及各标签笔记数 |
| GET | `/api/stats` | 笔记数 / 字数 / 标签数 / 收藏数 |
| POST | `/api/ai/summary` | AI 摘要 + 标签建议（需配置 `AI_API_KEY`）|

所有 `/api/notes`、`/api/tags`、`/api/stats`、`/api/ai` 接口都需要 `Authorization: Bearer <access_token>`。

## 七、部署到 Vercel

1. 推送到 GitHub（`.env` 已在 `.gitignore` 中，不会上传）
2. Vercel → Add New → Project → 导入仓库
3. Environment Variables 填：

| Name | Value |
| --- | --- |
| `SUPABASE_URL` | `https://xxxx.supabase.co` |
| `SUPABASE_ANON_KEY` | `sb_publishable_...` |
| `AI_BASE_URL`（可选） | `https://api.deepseek.com/v1` |
| `AI_API_KEY`（可选） | 大模型密钥 |
| `AI_MODEL`（可选） | `deepseek-chat` |

4. Deploy，拿到 `xxx.vercel.app`
5. Settings → Domains 绑定域名，按提示到域名解析平台添加 **CNAME** 与 **TXT** 记录

### 本项目线上环境（已部署）

| 项目 | 值 |
| --- | --- |
| GitHub 仓库 | https://github.com/zhaoqianying-hub/notes-kb |
| Vercel 生产域名 | https://notes-kb-nine.vercel.app |
| 自定义域名 | https://zhaoqianying36.rangzijigenghao.online |
| 函数区域 | Singapore `sin1`（与 Supabase 同区，降低延迟） |
| Supabase 项目 | `hvumqnyljcqvssqhdypo`（ap-southeast-1） |

绑定自定义域名时在 `rangzijigenghao.online` 的解析后台添加：

| 类型 | 主机记录 | 记录值 |
| --- | --- | --- |
| CNAME | `zhaoqianying36` | `595ecde11f3576f3.vercel-dns-017.com.` |
| TXT | `_vercel` | `vc-domain-verify=zhaoqianying36.rangzijigenghao.online,22d3fa1f6e5aa72ca1ef` |

## 八、常见问题

| 现象 | 原因 / 处理 |
| --- | --- |
| 打开网页提示「后端还没有配置 Supabase」 | Vercel 环境变量没填或没 Redeploy |
| 登录报 `Invalid login credentials` | 邮箱或密码不对；或没注册过 |
| 注册后不能直接登录 | Supabase 开启了邮箱验证；Auth → Providers → Email 关掉 Confirm email |
| 保存报 `row-level security` | `sql/schema.sql` 里的 RLS 策略没执行 |
| 列表一直空 | 换账号看到的是各自的数据；确认登录的是同一账号 |

## 九、安全说明

- `.env` / `.env.local` 永远不进仓库
- 数据库只开 RLS 策略，不用「允许所有人读写」的教学策略
- 前端 markdown 渲染经过 DOMPurify 清洗，防止笔记里嵌入脚本
- AI 密钥只存在服务端环境变量，浏览器永远拿不到
