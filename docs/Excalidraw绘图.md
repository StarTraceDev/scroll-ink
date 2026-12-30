# Excalidraw 绘图接入

后台画图、前台只读。本文记录实现边界、数据与接口约定、安全处理，以及接入前后的打包体积对比。

## 1. 目标与边界

| 能力 | 位置 | 约束 |
| --- | --- | --- |
| 绘图创作与编辑 | 后台 `/admin/drawings` | 只有登录用户可用，编辑器按需动态加载 |
| 文章内嵌绘图 | 前台文章正文 | 只出静态 SVG 图片，不加载 Excalidraw 运行时 |
| 独立展示页 | 前台 `/drawings/{slug}` | 同样只出静态图，未发布一律 404 |

前台**只有一张 `<img>`**：不内联 SVG、不挂客户端组件、不出现任何编辑控件，图片不可拖拽、不可选中、不可点击编辑。

## 2. 数据模型

`prisma/schema.prisma` 新增：

```prisma
enum DrawingStatus {
  draft
  published
}

model Drawing {
  id            String        @id @default(dbgenerated("gen_random_uuid()")) @db.Uuid
  title         String        @db.VarChar(120)
  slug          String        @unique @db.VarChar(80)
  scene         Json          // Excalidraw 场景（可再编辑的源）
  svgPath       String?       @map("svg_path") @db.VarChar(255)
  thumbnailPath String?       @map("thumbnail_path") @db.VarChar(255)
  status        DrawingStatus @default(draft)
  authorId      String        @map("author_id") @db.Uuid
  createdAt     DateTime      @default(now())
  updatedAt     DateTime      @updatedAt
  deletedAt     DateTime?
  @@index([status, updatedAt])
  @@map("drawings")
}
```

迁移：`prisma/migrations/20261230140003_add_drawings`。开发库 `scroll_ink_dev` 与测试库 `scroll_ink_test`（端口 5433）均已应用；本机 5432 上的 PostgreSQL 18 未被触碰。

删除是软删除（写 `deleted_at`），前台与列表都按 `deletedAt: null` 过滤。

## 3. 后台创作链路

```
/admin/drawings/new 或 /admin/drawings/[id]
  └─ DrawingEditor.tsx（标题 / 状态 / 保存，轻量，立即渲染）
       └─ dynamic(() => import('./DrawingCanvas'), { ssr: false })
            └─ DrawingCanvas.tsx  ← 唯一 import @excalidraw/excalidraw 的文件
```

保存一次提交三样东西，全部由浏览器端导出：

1. `scene`：`{ type, version, source, elements, appState, files }`，入库为 `Json`，刷新后可继续编辑；
2. `svg`：`exportToSvg` 导出的展示物，服务端清洗后落盘 `public/uploads/drawings/{id}.svg`；
3. `thumbnailBase64`：`exportToBlob` 导出的 PNG（最长边收敛到 640px），落盘 `{id}.png`，供后台列表用。

失败一律显式提示：空标题、空画布、导出失败、接口字段错误都会写到按钮下方的错误区；未登录访问后台绘图页会被重定向到 `/login?next=...`。

## 4. 接口与校验

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/admin/drawings` | 列表（不含 scene），支持 `status` 与 `q` |
| POST | `/api/admin/drawings` | 新建，201 |
| GET | `/api/admin/drawings/{id}` | 详情（含 scene） |
| PATCH | `/api/admin/drawings/{id}` | 更新标题 / 状态 / 场景 |
| DELETE | `/api/admin/drawings/{id}` | 软删除 |

- 鉴权：读接口 `requireSession()`，写接口 `guardWrite()`（先登录再 CSRF 双提交校验）；未登录返回 401，作者只能操作自己的绘图，越权 403。
- 校验：`zod` schema 集中在 `src/server/drawing/schemas.ts`，`.strict()` 拒绝多余字段；更新接口刻意不带默认值，避免「只改状态」把已发布打回草稿。
- 体积上限：场景 2MB、SVG 1MB、缩略图 2MB、元素 3000 个，超限直接拒绝并给出中文提示（`画布数据 2.0MB 超过上限 2MB，请删掉部分元素或内嵌图片后重试`）。

## 5. 前台只读展示

### 文章内嵌

`src/server/content/remark-drawing.ts` 是 remark 插件，在 mdast 阶段把 `excalidraw` 代码块换成静态 figure，渲染链其余部分（`rehypeRaw` + `rehypeSanitize`）保持不变：

````markdown
```excalidraw
system-arch
整体架构：请求从网关进来
```
````

第一行是绘图 slug，第二行起是 alt 文案兼图注。输出：

```html
<figure>
  <img src="/drawings/system-arch/svg" alt="整体架构：请求从网关进来" loading="lazy" decoding="async">
  <figcaption>整体架构：请求从网关进来</figcaption>
</figure>
```

slug 不合法（含 `..`、超长、非法字符）时保留原始代码块，不生成图片，避免拼出越权路径。

### 出图路由

`/drawings/[slug]/svg` 服务端出图：

1. 只查 `status = published AND deletedAt IS NULL`，否则 404；
2. 读盘后再跑一次 `sanitizeSvg`（落盘时已清洗过，这里防磁盘内容被替换）；
3. 响应头：`Content-Type: image/svg+xml; charset=utf-8`、`Cache-Control: public, max-age=300`、`X-Content-Type-Options: nosniff`、`Content-Security-Policy: default-src 'none'; style-src 'unsafe-inline'; img-src data:`。

出图不直接暴露 `public/uploads/drawings/*.svg`，否则绕过发布状态与清洗。

## 6. 安全处理

`src/server/drawing/svg-sanitize.ts` 采用**白名单重建**（不是正则过滤，也不走 HTML 解析器以免破坏 SVG 语义）：

- 元素白名单：`path/g/rect/circle/ellipse/line/polyline/polygon/text/tspan/defs/filter/gradient/image/use` 等 Excalidraw 实际用到的标签；
- 丢弃 `script`、`style`、`foreignObject`、`iframe`、动画元素等；
- 属性白名单 + 禁止一切 `on*` 事件属性 + 危险值正则（`javascript:`、`vbscript:`、`data:text/html`、`expression(`、`@import`）；
- `href` 只允许 `#id` 或 `;base64,`；`style` 里 `url()` 只允许 `url(#id)`；
- 非白名单元素用栈配对丢弃，避免嵌套不一致时吞掉后面的正常图形（有回归单测锁住）。

## 7. 打包体积对比

基线取干净提交 `7c5a3ad`（接入前），用 `git worktree` 单独构建，与接入后同机同版本对比。

### Next 构建报告（First Load JS）

| 路由 | 接入前 | 接入后 | 说明 |
| --- | --- | --- | --- |
| `/`（首屏） | 107 kB | 109 kB | 首页组件本身 1.06 kB 未变 |
| `/posts/[slug]`（文章页） | 112 kB | 115 kB | 页面自身 6.33 → 6.34 kB |
| `/drawings/[slug]`（新） | — | 108 kB | 新增只读页，页面自身 172 B |
| `/admin/drawings`（新） | — | 110 kB | 后台列表 |
| `/admin/drawings/new`（新） | — | 112 kB | 编辑器壳（画布不在首屏） |
| shared by all | 102 kB | 105 kB | other shared chunks 2.11 → 4.33 kB |

### 逐 chunk gzip 实测（app-build-manifest 全量 chunk）

| 页面 | 接入前 | 接入后 | 差值 |
| --- | --- | --- | --- |
| `/page` | 104.5 kB | 106.8 kB | +2.3 kB |
| `/(site)/posts/[slug]/page` | 109.6 kB | 111.9 kB | +2.3 kB |
| `/(site)/posts/page` | 103.6 kB | 105.9 kB | +2.3 kB |
| `/(site)/drawings/[slug]/page`（新） | — | 105.9 kB | 与前台其它页同一底噪 |

### 差值归因

- +2.3 kB 全部来自 `webpack-*.js`：新增 5 个页面路由（3 个后台页 + 只读页 + 出图路由）与 2 个 API 路由（5 个方法），让 webpack 的模块映射表从 3.6 kB 涨到 7.7 kB（raw）。这是路由数量的固有开销，与 Excalidraw 无关。
- 依赖层面零回归：`package-lock.json` 里既有包版本变化 **0** 处（只新增 393 个包，全部挂在 `@excalidraw/excalidraw` 依赖树上），框架 chunk 仅随模块编号抖动 ±0.5 kB。
- 前台页面引用的 chunk 内**搜不到** `excalidraw-container` / `ExcalidrawApp` / `@excalidraw/excalidraw` 任一特征串。
- Excalidraw 运行时被拆成 60 个按需 chunk，raw 2.3 MB / gzip 0.8 MB，只有进入后台编辑器时才下载；前台首屏与文章页不含其中任何一个。

> 结论：前台首屏与文章页没有引入 Excalidraw 运行时体积；+2.3 kB 是新增路由带来的框架映射表开销，与绘图功能无关。

## 8. 验收记录（真实浏览器，生产构建）

用 Playwright 驱动本机 Chrome，对 `next start` 的生产构建跑完整链路，45 项断言全部通过：

- 后台：登录 → 新建画布 → 真实鼠标画矩形 / 椭圆 / 箭头 / 自由笔四笔 → 空标题保存被拦下并提示 → 填标题选「已发布」保存 → 跳转编辑页 → 刷新后画布重绘（像素非空）→ 切换工具再画一比并保存，元素数 4 → 5；
- 前台文章页：`figure > img` 指向 `/drawings/{slug}/svg`（HTML 里 URL 为百分号编码）；DOM 中无 `.excalidraw` 容器、无 `canvas/button/[contenteditable]`、无内联 `svg`、无 excalidraw 脚本；点击与拖拽后 figure 的 HTML 完全不变，图片 `draggable` 未设置；
- 独立只读页：同样只有一张静态图；
- 出图接口：200、`image/svg+xml`、带 CSP、内容无 `script`/`on*`；
- 草稿：只读页 404、出图接口 404；
- 鉴权：未登录 GET 401、POST 401、后台页重定向登录；
- 体积上限：2MB+ 场景被拒绝并返回中文提示；
- 控制台无 Excalidraw 相关报错。

## 9. 测试

新增 31 个用例（既有 507 条全绿，合计 538）：

| 文件 | 覆盖 |
| --- | --- |
| `tests/unit/drawing-svg-sanitize.test.ts` | 白名单重建、事件属性、外链、`javascript:`、`foreignObject`、嵌套丢弃回归 |
| `tests/unit/drawing-markdown.test.ts` | 代码块转静态 figure、中文 slug、非法 slug 原样保留、页面提示「无容器、无按钮、无内联 svg」 |
| `tests/unit/drawing-schemas.test.ts` | 体积上限、元素上限、更新不带默认值、空对象拒绝、多余字段拒绝 |
| `tests/integration/drawing-flow.test.ts` | 真实数据库下：清洗后落盘、草稿前台 404、发布后可读、author 越权 403、软删除后 404、再次编辑保留 slug |

门禁：`npm run lint`、`npm run typecheck`、`npm test`、`npm run build` 全部通过。

## 10. 使用与维护

1. 后台「绘图」新建，画完点保存，状态选「已发布」；
2. 在文章正文里插入 `excalidraw` 代码块，第一行写绘图 slug（后台编辑页顶部会显示 `slug: ...`）；
3. 前台刷新即可看到静态图；
4. 想撤下某张图，把状态改回「草稿」即可，文章里的图片会立刻 404（不会留下可访问的旧 SVG）。
