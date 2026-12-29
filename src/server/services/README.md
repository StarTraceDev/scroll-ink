# server/services

业务用例层：编排仓库与外部能力，输出前端可直接消费的数据结构。

- 依赖方向：`app → services → repositories → lib`，不允许反向引用；
- 只有这一层可以组合多个仓库、做事务与权限判断；
- 函数必须标注返回类型，禁止把 Prisma 模型直接透传给页面。
