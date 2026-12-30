import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

/**
 * 单元测试配置。
 *
 * 为什么选 vitest：需要 tsconfig 的 `@/` 别名与 TS 直跑，Node 内置 test runner
 * 需要额外挂载 loader 才能解析别名，反而更绕。
 *
 * 运行方式：`npm test`（单次）/ `npm run test:watch`（监听）。
 * 单测不连真实数据库：env 里给一份占位 DATABASE_URL，避免误连开发库。
 */
export default defineConfig({
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  test: {
    include: ['tests/unit/**/*.test.ts', 'tests/integration/**/*.test.ts'],
    environment: 'node',
    env: {
      NODE_ENV: 'test',
      // 单元测试不建立连接；集成测试会连到 scroll_ink_test（独立测试库，与开发库隔离）
      DATABASE_URL: 'postgresql://gaomingxin@localhost:5433/scroll_ink_test',
      LOG_LEVEL: 'error',
      // 32 字符以上的固定测试密钥：不读 .env，避免测试结果受本地配置影响
      JWT_ACCESS_SECRET: 'test-only-secret-do-not-use-in-production-0001',
    },
  },
});
