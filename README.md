# scroll-ink

个人技术博客。以水墨为视觉线索，前端工程为内容主线。

当前状态：**P1 第二模块 · 数据层与后端基础设施**（Next.js 15 App Router + TypeScript 严格模式 + Tailwind CSS 4 + Prisma 6 + PostgreSQL 16 + Redis 7）。内容模块与首页视觉尚未接入。

## 开始之前

开发前请先读 [`docs/开发规范.md`](docs/开发规范.md)，其中定义了提交信息格式、分支与发布、注释、命名、类型严格度、样式与主题、环境变量、数据安全、本地测试清单。

## 环境要求

| 依赖       | 版本                    | 本地地址                                                |
| ---------- | ----------------------- | ------------------------------------------------------- |
| Node.js    | >= 22（开发用 22.17.1） | —                                                       |
| npm        | >= 10                   | —                                                       |
| PostgreSQL | 16                      | `localhost:5433`，库 `scroll_ink_dev`，trust 认证无密码 |
| Redis      | 7                       | `localhost:6379`                                        |

> 5432 端口上另有一个独立的 PostgreSQL 18 实例，与本项目无关，**不要连接、不要改动它的配置**。

## 本地运行

```bash
npm install
cp .env.example .env       # Prisma CLI 与 Next.js 都会读取 .env
npm run db:migrate:deploy  # 应用已入库的迁移，建出全部表、索引与生成列
npm run db:seed            # 写入演示数据（幂等，可重复执行）
npm run dev                # http://localhost:3000
```

`.env.local` 仅用于个人覆盖（Next 读取优先级高于 `.env`），默认留空即可；两者都已 gitignore。

## 常用命令

| 命令                        | 说明                                       |
| --------------------------- | ------------------------------------------ |
| `npm run dev`               | 启动开发服务器                             |
| `npm run build`             | 生产构建                                   |
| `npm run start`             | 运行生产构建产物                           |
| `npm run lint`              | ESLint 检查                                |
| `npm run typecheck`         | TypeScript 类型检查（`tsc --noEmit`）      |
| `npm test`                  | 单元测试（vitest，`tests/unit`）           |
| `npm run test:watch`        | 单元测试监听模式                           |
| `npm run format`            | Prettier 格式化                            |
| `npm run check`             | lint + typecheck + build 串联，提交前必跑  |
| `npm run db:migrate`        | `prisma migrate dev`，生成并应用迁移       |
| `npm run db:migrate:deploy` | `prisma migrate deploy`，只应用不改 schema |
| `npm run db:seed`           | 写入初始数据（幂等）                       |
| `npm run db:studio`         | Prisma Studio，本地查看数据                |

## 目录速览

```
prisma/           schema.prisma、migrations、seed.ts
src/app/          路由层：(site) 前台、(admin) 后台、api 接口
src/components/   组件：site 前台、admin 后台、ui 通用、theme 主题
src/server/       服务端：services 用例、repositories 数据、auth 鉴权、
                  http 响应与错误、health 健康检查
src/lib/          基础设施：env、prisma、redis、logger、timeout、theme、utils
src/schemas/      zod 校验与类型推导
src/types/        跨模块公共类型
src/config/       站点级静态配置
tests/            unit 单元测试、e2e 端到端测试
docs/             开发规范与技术说明
```

## 数据层

- Schema 在 `prisma/schema.prisma`，对应 `docs/04-数据库设计.md`：用户、分类、标签、文章、文章标签、修订版本、媒体、评论、浏览量日聚合、站点日汇总、来源分布、刷新令牌、设置、订阅、跳转、审计共 17 张业务表。
- 迁移文件入库在 `prisma/migrations`。`posts.search_vector` 生成列、带 `WHERE` 的部分索引、GIN / `pg_trgm` 索引由手写 SQL 维护，**新增迁移必须 `--create-only` 后人工审阅**，详见开发规范 8.1。
- Prisma Client 单例在 `src/lib/prisma.ts`（开发热重载复用同一连接池），仅允许 `src/server/repositories` 使用。
- Seed 在 `prisma/seed.ts`，全部用 `upsert`，可重复执行；演示账号 `admin@example.com` / `ChangeMe123!`（argon2id），**上线前必须修改**。

## 后端基础设施

| 能力             | 位置                            | 说明                                                  |
| ---------------- | ------------------------------- | ----------------------------------------------------- |
| 统一响应体       | `src/server/http/response.ts`   | `{ ok, data, meta }` / `{ ok, error:{code,message} }` |
| 错误类型与错误码 | `src/server/http/errors.ts`     | 8 个错误码，状态码与默认文案单一来源                  |
| zod 校验封装     | `src/server/http/validation.ts` | 校验失败统一转 422，非法 JSON 转 400                  |
| 路由包装         | `src/server/http/handler.ts`    | 注入 `x-request-id`、兜底异常、记录耗时               |
| 结构化日志       | `src/lib/logger.ts`             | JSON 行，邮箱/密码/Token 自动脱敏                     |
| Redis 客户端     | `src/lib/redis.ts`              | 单例 + 连接失败降级，未配置时为 `skipped`             |

## 接口

- `GET /api/health` —— 真实探活：数据库执行 `SELECT 1`、Redis 执行 `PING`，单项超时 800ms；`skipped` 表示依赖未配置，任一依赖 `down` 时整体返回 503。

## 约定要点

- 样式引擎只用 Tailwind CSS 4，颜色只走语义 token（`bg-canvas` / `text-ink` / `border-hairline` / `text-accent`）；
- 明暗主题为 class 策略，首屏防闪由根布局内联脚本完成，切换带回退式动画；
- 提交信息必须是 `emoji + 类型 + 冒号 + 中文描述`，详见开发规范第 1 节；
- 依赖方向 `app → services → repositories → lib`，单向不可逆。
