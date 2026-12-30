import { z } from 'zod';

/**
 * 环境变量读取与校验。
 *
 * 为什么集中在一处：
 * - 避免 process.env.XXX 散落在代码里，缺失时只能运行时才发现；
 * - 让「哪些变量是浏览器可见的」在代码层面显式可查（只有 client schema 里的才可下发给前端）；
 * - 校验只在首次调用时执行一次，失败直接抛错，属于启动阶段失败，不允许带着空值跑起来。
 *
 * 约定：新增变量必须同步更新 .env.example 与本文件，见 docs/开发规范.md 第 7 节。
 */

/** 浏览器可见变量：只有 NEXT_PUBLIC_ 前缀的才有值 */
const clientSchema = z.object({
  NEXT_PUBLIC_SITE_URL: z.string().url().default('http://localhost:3000'),
});

/**
 * 服务端变量。
 * - DATABASE_URL 必填：数据层是核心依赖，缺失时宁可启动失败，也不要跑出一个查不到数据的站点；
 * - REDIS_URL 可选：缓存、限流、浏览量去重都依赖它，但缺失时按「降级」处理而不是崩溃，
 *   健康检查会把 cache 标为 skipped 而不是 down。
 */
const serverSchema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  DATABASE_URL: z
    .string()
    .min(1, 'DATABASE_URL 不能为空')
    .refine((v) => v.startsWith('postgresql://') || v.startsWith('postgres://'), {
      message: 'DATABASE_URL 必须是 postgresql:// 连接串',
    }),
  REDIS_URL: z.string().min(1).optional(),
  LOG_LEVEL: z.enum(['debug', 'info', 'warn', 'error']).default('info'),
  /**
   * Access Token 的 HS256 签名密钥。
   * 必填且长度下限 32 字节：短密钥可被离线暴力破解，等于没有签名。
   * 生产环境应由部署侧注入，不能写进仓库。
   */
  JWT_ACCESS_SECRET: z.string().min(32, 'JWT_ACCESS_SECRET 至少 32 个字符'),
});

export type ServerEnv = z.infer<typeof serverSchema>;
export type ClientEnv = z.infer<typeof clientSchema>;

/**
 * 解析结果缓存：Next 的模块可能被多次加载，重复解析会重复输出告警。
 * 用 let 而非 const，是为了开发环境热重载后能重新读取（进程重启时模块会重新求值）。
 */
let cachedClient: ClientEnv | null = null;
let cachedServer: ServerEnv | null = null;

/** 读取浏览器可见的公开配置，可在服务端与客户端通用 */
export function publicEnv(): ClientEnv {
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
export function serverEnv(): ServerEnv {
  if (cachedServer) return cachedServer;
  const parsed = serverSchema.safeParse({
    NODE_ENV: process.env.NODE_ENV,
    DATABASE_URL: process.env.DATABASE_URL,
    REDIS_URL: process.env.REDIS_URL,
    LOG_LEVEL: process.env.LOG_LEVEL,
    JWT_ACCESS_SECRET: process.env.JWT_ACCESS_SECRET,
  });
  if (!parsed.success) {
    const detail = parsed.error.issues
      .map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`)
      .join('；');
    throw new Error(`服务端环境变量校验失败：${detail}`);
  }
  cachedServer = parsed.data;
  return cachedServer;
}

/** 是否为生产环境，用于日志级别与调试开关 */
export function isProduction(): boolean {
  return serverEnv().NODE_ENV === 'production';
}

/** 测试环境标记：单测里可据此跳过需要真实数据库的分支 */
export function isTest(): boolean {
  return serverEnv().NODE_ENV === 'test';
}
