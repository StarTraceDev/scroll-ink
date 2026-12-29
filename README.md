# scroll-ink

个人技术博客。以水墨为视觉线索，前端工程为内容主线。

当前状态：**P1 工程骨架**（Next.js 15 App Router + TypeScript 严格模式 + Tailwind CSS 4），尚未接入内容与数据库。

## 开始之前

开发前请先读 [`docs/开发规范.md`](docs/开发规范.md)，其中定义了提交信息格式、分支与发布、注释、命名、类型严格度、样式与主题、环境变量、数据安全、本地测试清单。

## 环境要求

- Node.js >= 22（开发环境使用 22.17.1）
- npm >= 10

## 本地运行

```bash
npm install
cp .env.example .env.local
npm run dev          # http://localhost:3000
```

## 常用命令

| 命令                | 说明                                      |
| ------------------- | ----------------------------------------- |
| `npm run dev`       | 启动开发服务器                            |
| `npm run build`     | 生产构建                                  |
| `npm run start`     | 运行生产构建产物                          |
| `npm run lint`      | ESLint 检查                               |
| `npm run typecheck` | TypeScript 类型检查（`tsc --noEmit`）     |
| `npm run format`    | Prettier 格式化                           |
| `npm run check`     | lint + typecheck + build 串联，提交前必跑 |

## 目录速览

```
src/app/          路由层：(site) 前台、(admin) 后台、api 接口
src/components/   组件：site 前台、admin 后台、ui 通用、theme 主题
src/server/       服务端：services 用例、repositories 数据、auth 鉴权
src/lib/          纯工具：env 环境变量、theme 主题、utils 通用
src/schemas/      zod 校验与类型推导
src/types/        跨模块公共类型
src/config/       站点级静态配置
tests/            unit 单元测试、e2e 端到端测试
docs/             开发规范与技术说明
```

## 约定要点

- 样式引擎只用 Tailwind CSS 4，颜色只走语义 token（`bg-canvas` / `text-ink` / `border-hairline` / `text-accent`）；
- 明暗主题为 class 策略，首屏防闪由根布局内联脚本完成，切换带回退式动画；
- 提交信息必须是 `emoji + 类型 + 冒号 + 中文描述`，详见开发规范第 1 节；
- 依赖方向 `app → services → repositories → lib`，单向不可逆。

## 接口

- `GET /api/health` —— 健康检查占位，返回服务状态与各依赖接入状态（当前数据库、缓存为 `skipped`）。
