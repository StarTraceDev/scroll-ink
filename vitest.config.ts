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
    include: ['tests/unit/**/*.test.ts'],
    environment: 'node',
    env: {
      NODE_ENV: 'test',
      // 占位连接串：单测只测纯逻辑，不应建立真实连接
      DATABASE_URL: 'postgresql://test@localhost:5433/scroll_ink_test',
      LOG_LEVEL: 'error',
    },
  },
});
