# server/repositories

数据访问层：唯一允许写查询语句的地方（Prisma / SQL）。

- 只做「取数/写数」，不含业务判断、不含缓存策略；
- 所有查询必须显式 `select`，禁止整表 `findMany()` 无字段限制；
- 数据层接入后，健康检查通过本层做 `SELECT 1` 探活。
