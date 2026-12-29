import { Redis } from 'ioredis';
import { serverEnv } from './env';
import { logger } from './logger';
import { withTimeout } from './timeout';

/**
 * Redis 客户端单例与连通性探测。
 *
 * 降级策略（关键设计）：
 * - REDIS_URL 缺失：视为「未启用缓存」，返回 null，健康检查标 skipped，不影响站点；
 * - 连不上：只记录 warn 并让调用方拿到失败结果，绝不抛出未捕获异常把进程带崩。
 *   因此必须监听 'error' 事件 —— ioredis 在没有 error 监听器时会抛未捕获异常。
 *
 * 单例原因同 Prisma：开发环境热重载会重复执行模块，重复建连接会打满 Redis 连接数。
 */
const globalForRedis = globalThis as unknown as { redisClient?: Redis | null };

/** 连接超时与单命令超时：健康检查要求几百毫秒内给结论 */
const CONNECT_TIMEOUT_MS = 800;
const PING_TIMEOUT_MS = 800;
/** 最多重连 3 次，之后停手，避免后台无限重试拖慢关闭流程 */
const MAX_RETRY_TIMES = 3;

export function getRedis(): Redis | null {
  if (globalForRedis.redisClient !== undefined) return globalForRedis.redisClient;

  const url = serverEnv().REDIS_URL;
  if (!url) {
    logger.warn('未配置 REDIS_URL，缓存、限流与浏览量去重将降级', { route: 'lib/redis' });
    globalForRedis.redisClient = null;
    return null;
  }

  const client = new Redis(url, {
    // 延迟连接：进程启动时不占用连接，首个命令触发
    lazyConnect: true,
    connectTimeout: CONNECT_TIMEOUT_MS,
    // 单条命令只在 1 次重试后失败，避免请求线程被 Redis 卡住
    maxRetriesPerRequest: 1,
    retryStrategy: (times) => (times > MAX_RETRY_TIMES ? null : Math.min(times * 200, 1000)),
  });

  client.on('error', (error: Error) => {
    logger.warn('Redis 连接异常，相关功能已降级', { error: error.message, route: 'lib/redis' });
  });

  globalForRedis.redisClient = client;
  return client;
}

/** Ping 结果：skipped 表示未配置（预期状态），down 表示配置了但连不上（故障） */
export type RedisPingResult = 'ok' | 'skipped' | 'down';

/** 用 PING 验证 Redis 连通性，超时或异常一律判为 down，不向外抛错 */
export async function pingRedis(timeoutMs = PING_TIMEOUT_MS): Promise<RedisPingResult> {
  const client = getRedis();
  if (!client) return 'skipped';

  try {
    const reply = await withTimeout(client.ping(), timeoutMs);
    return reply === 'PONG' ? 'ok' : 'down';
  } catch (error) {
    logger.warn('Redis ping 失败', {
      error: error instanceof Error ? error.message : String(error),
      route: 'lib/redis',
    });
    return 'down';
  }
}

/** 关闭连接：仅用于测试与进程优雅退出 */
export async function closeRedis(): Promise<void> {
  const client = globalForRedis.redisClient;
  if (!client) return;
  try {
    await client.quit();
  } catch {
    client.disconnect();
  } finally {
    globalForRedis.redisClient = undefined;
  }
}
