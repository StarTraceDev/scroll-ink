import { createLogger } from '@/lib/logger';
import { getRedis } from '@/lib/redis';

/**
 * Access Token 的即时吊销（登出用）。
 *
 * 为什么需要它：Access Token 是无状态 JWT，服务端不查库就能验签，代价是「签发后在有效期内
 * 一直有效」。用户点登出时，refresh 立刻失效，但那枚 access 还能撑到 15 分钟后。
 * 为了满足「登出后令牌立即不可用」，这里维护一个按 jti 的吊销表：
 * 登出时把当前令牌的 jti 记为已吊销，剩余有效期内任何校验都会失败。
 *
 * 为什么不吊销整个用户：那会误杀用户在其他设备上的会话。
 * 按 jti 吊销只作用于「这一枚令牌」，语义与「只登出这台设备」一致；全部登出另走 refresh 家族删除。
 *
 * 存储用 Redis：键带 TTL（= 令牌剩余有效期），到期自动消失，不会无限增长。
 * Redis 不可用时限流降级逻辑不同 —— 这里的降级意味着「吊销不生效」，
 * 属于安全能力下降，必须打 warn 让运维看到，而不是静默通过。
 */

const log = createLogger({ route: 'auth/revocation' });

export type RevocationStore = {
  mark(jti: string, ttlSeconds: number): Promise<void>;
  isMarked(jti: string): Promise<boolean>;
};

const KEY_PREFIX = 'auth:revoked:jti:';

function keyOf(jti: string): string {
  return `${KEY_PREFIX}${jti}`;
}

/** Redis 实现 */
export const redisRevocationStore: RevocationStore = {
  async mark(jti, ttlSeconds) {
    const client = getRedis();
    if (!client) throw new Error('redis 不可用');
    await client.set(keyOf(jti), '1', 'EX', Math.max(1, ttlSeconds));
  },
  async isMarked(jti) {
    const client = getRedis();
    if (!client) throw new Error('redis 不可用');
    return (await client.get(keyOf(jti))) !== null;
  },
};

/** 内存实现：Redis 缺失时的兜底，也是单测默认 store */
export function createMemoryRevocationStore(now: () => number = Date.now): RevocationStore {
  const entries = new Map<string, number>();

  return {
    async mark(jti, ttlSeconds) {
      entries.set(jti, now() + ttlSeconds * 1000);
    },
    async isMarked(jti) {
      const expiresAt = entries.get(jti);
      if (expiresAt === undefined) return false;
      if (expiresAt <= now()) {
        entries.delete(jti);
        return false;
      }
      return true;
    },
  };
}

const fallbackStore = createMemoryRevocationStore();

/** 当前使用的 store。测试可用 setRevocationStore 替换 */
let activeStore: RevocationStore | null = null;

export function setRevocationStore(store: RevocationStore | null): void {
  activeStore = store;
}

function currentStore(): RevocationStore {
  if (activeStore) return activeStore;
  return getRedis() ? redisRevocationStore : fallbackStore;
}

/** 标记一枚 access 令牌已失效。ttl 传剩余有效秒数，过期后自动清理 */
export async function revokeAccessToken(jti: string, ttlSeconds: number): Promise<void> {
  if (!jti || ttlSeconds <= 0) return;
  try {
    await currentStore().mark(jti, ttlSeconds);
  } catch (error) {
    log.warn('标记 access 令牌吊销失败，该令牌将在到期前继续有效', {
      error: error instanceof Error ? error.message : String(error),
    });
  }
}

/**
 * 判断令牌是否已被吊销。
 * 存储异常时返回 false（按未吊销处理）：拿不到吊销表时若一律拒绝，
 * Redis 一抖动就会把所有人踢下线，代价大于收益。这里选择可用性优先，并打 warn。
 */
export async function isAccessTokenRevoked(jti: string): Promise<boolean> {
  if (!jti) return false;
  try {
    return await currentStore().isMarked(jti);
  } catch (error) {
    log.warn('查询令牌吊销状态失败，本次按未吊销处理', {
      error: error instanceof Error ? error.message : String(error),
    });
    return false;
  }
}