import { z } from 'zod';

/**
 * 环境变量读取与校验。
 *
 * 为什么集中在一处：
 * - 避免 process.env.XXX 散落在代码里，缺失时只能运行时才发现；
 * - 让「哪些变量是浏览器可见的」在代码层面显式可查（只有 client schema 里的才可下发给前端）。
 *
 * 约定：当前骨架只校验本轮真正使用的变量；后续模块启用的变量在对应 schema 中追加，
 * 并同步更新 .env.example。
 */

/** 浏览器可见变量：只有 NEXT_PUBLIC_ 前缀的才有值 */
const clientSchema = z.object({
  NEXT_PUBLIC_SITE_URL: z.string().url().default('http://localhost:3000'),
});

/** 服务端变量：密钥只允许出现在这里 */
const serverSchema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
});

/**
 * 解析结果缓存：Next 的模块可能被多次加载，重复解析会重复输出告警。
 * 解析失败时抛出异常而不是静默降级 —— 配置错误必须在启动阶段暴露。
 */
let cachedClient: z.infer<typeof clientSchema> | null = null;
let cachedServer: z.infer<typeof serverSchema> | null = null;

/** 读取浏览器可见的公开配置，可在服务端与客户端通用 */
export function publicEnv(): z.infer<typeof clientSchema> {
  if (cachedClient) return cachedClient;
  const parsed = clientSchema.safeParse({
    NEXT_PUBLIC_SITE_URL: process.env.NEXT_PUBLIC_SITE_URL,
  });
  if (!parsed.success) {
    throw new Error(
      `公开环境变量校验失败：${parsed.error.issues.map((i) => i.path.join('.')).join(', ')}`,
    );
  }
  cachedClient = parsed.data;
  return cachedClient;
}

/** 读取服务端配置。只允许在 Server Component、Route Handler 或服务端工具中调用 */
export function serverEnv(): z.infer<typeof serverSchema> {
  if (cachedServer) return cachedServer;
  const parsed = serverSchema.safeParse({ NODE_ENV: process.env.NODE_ENV });
  if (!parsed.success) {
    throw new Error(
      `服务端环境变量校验失败：${parsed.error.issues.map((i) => i.path.join('.')).join(', ')}`,
    );
  }
  cachedServer = parsed.data;
  return cachedServer;
}

/** 是否为生产环境，用于日志级别与调试开关 */
export function isProduction(): boolean {
  return serverEnv().NODE_ENV === 'production';
}
