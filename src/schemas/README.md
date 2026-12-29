# schemas

zod 校验定义：请求体、查询参数、表单、环境变量共用同一份 schema。

- 校验与类型推导同源（`z.infer`），不手写重复的 interface；
- 服务端入口必须校验入参，不得信任前端传来的任何字段；
- 命名以 `xxxSchema` 结尾，导出对应的 `XxxInput` 类型。
