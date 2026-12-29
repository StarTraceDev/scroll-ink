import { logger } from '@/lib/logger';
import { prisma } from '@/lib/prisma';
import { pingRedis } from '@/lib/redis';
import { withTimeout } from '@/lib/timeout';
import { PROBE_TIMEOUT_MS, type CheckResult } from './status';

/**
 * 依赖探测：数据库与缓存。
 *
 * 两条硬约束（docs/开发规范.md 第 11 节）：
 * - 只做轻量只读探测，禁止在探针里写入、迁移或聚合；
 * - 探测失败不得抛错：探针本身不能成为故障源，一律转成 down 结果返回。
 */

/** 数据库：一次 SELECT 1 同时验证网络、认证与库是否存在 */
export async function checkDatabase(timeoutMs = PROBE_TIMEOUT_MS): Promise<CheckResult> {
  const startedAt = Date.now();
  try {
    await withTimeout(prisma.$queryRaw`SELECT 1`, timeoutMs);
    return { status: 'ok', latencyMs: Date.now() - startedAt };
  } catch (error) {
    logger.error('数据库健康检查失败', {
      route: '/api/health',
      error: error instanceof Error ? error.message : String(error),
    });
    return {
      status: 'down',
      latencyMs: Date.now() - startedAt,
      note: 'SELECT 1 执行失败或超时',
    };
  }
}

/** 缓存：PING 即可；未配置 REDIS_URL 时是 skipped（预期），不是 down（故障） */
export async function checkCache(timeoutMs = PROBE_TIMEOUT_MS): Promise<CheckResult> {
  const startedAt = Date.now();
  const result = await pingRedis(timeoutMs);

  if (result === 'skipped') {
    return { status: 'skipped', note: '未配置 REDIS_URL' };
  }
  if (result === 'down') {
    return { status: 'down', latencyMs: Date.now() - startedAt, note: 'PING 失败或超时' };
  }
  return { status: 'ok', latencyMs: Date.now() - startedAt };
}
