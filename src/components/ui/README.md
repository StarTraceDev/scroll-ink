# components/ui

无业务含义的通用组件层：按钮、输入、对话框、分页、骨架屏等。

- 只接收 props，不读取全局状态、不发请求、不感知路由；
- 样式只使用语义 token（`bg-canvas` / `text-ink` / `border-hairline` / `text-accent`）；
- 必须支持键盘操作与可见焦点环，禁止 `outline: none` 而无替代样式。
