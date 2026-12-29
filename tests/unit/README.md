# tests/unit

单元测试：工具函数、schema 校验、纯函数组件逻辑。

- 只测纯逻辑，不启动浏览器、不连数据库；
- 命名 `*.test.ts`，与被测文件同名同层级语义；
- 后续接入 Vitest 时，`npm run test` 应能在此目录直接跑通。
