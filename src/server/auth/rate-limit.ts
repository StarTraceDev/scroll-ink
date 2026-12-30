import { createLogger } from '@/lib/logger';
import { getRedis } from '@/lib/redis';

/**
 * 登录失败限流。
 *
 * 两个维度同时计数（docs/09 §6）：
 * - 账号维度：同一邮箱连续失败 5 次 → 锁 10 分钟。挡住针对单一账号的密码猜测。
 * - IP 维度：同一 IP 连续失败 20 次 → 锁 30 分钟。挡住拿字典库横扫多个账号的撞库。
 *
 * 为什么两个都要：只按账号限流，攻击者换账号即可绕过；只按 IP 限流，分布式代理
 * 每个 IP 少打几次也能慢速磨穿单个账号。两者叠加才有实际约束力。
 *
 * 计数落 Redis（INCR + 过期），存储层做成可注入接口：单测用内存实现，不依赖 Redis 进程。
 * Redis 不可用时降级为进程内计数 —— 限流强度下降（多实例不共享计数），但登录不该因此
 * 整体不可用；降级会打 warn，运维能看见。
 */

const log = createLogger({ route: 'auth/rate-limit' });

/** 限流维度 */
export type LimitScope = 'account' | 'ip';

export type LimitRule = {
  scope: LimitScope;
  /** 窗口内允许的最大失败次数 */
  max: number;
  /** 计数窗口（秒），也是锁定最长时长 */
  windowSeconds: number;
};

/** 规则取自 docs/09 §6；改这里等于改安全策略，需同步文档 */
export const LOGIN_LIMITS: Record<LimitScope, LimitRule> = {
  account: { scope: 'account', max: 5, windowSeconds: 600 },
  ip: { scope: 'ip', max: 20, windowSeconds: 1800 },
};

/** 计数存储抽象。只暴露四个操作，实现简单到不可能出错 */
export type RateLimitStore = {
  /** 自增并返回当前计数；首次创建时设置过期 */
  increment(key: string, windowSeconds: number): Promise<number>;
  /** 只读当前计数，键不存在返回 0 */
  count(key: string): Promise<number>;
  /** 剩余存活秒数，<=0 表示已过期或不存在 */
  ttl(key: string): Promise<number>;
  /** 删除计数（登录成功后清账号维度） */
  reset(key: string): Promise<void>;
};

/** Redis 实现。用 Lua 保证 INCR 与 EXPIRE 原子，否则进程崩在中途会留下永不过期的计数键 */
export const redisStore: RateLimitStore = {
  async increment(key, windowSeconds) {
    const client = getRedis();
    if (!client) throw new Error('redis 不可用');
    const count = await client.eval(
      "local c = redis.call('INCR', KEYS[1]) if c == 1 then redis.call('EXPIRE', KEYS[1], ARGV[1]) end return c",
      1,
      key,
      windowSeconds,
    );
    return Number(count);
  },
  async count(key) {
    const client = getRedis();
    if (!client) throw new Error('redis 不可用');
    const value = await client.get(key);
    return value ? Number(value) : 0;
  },
  async ttl(key) {
    const client = getRedis();
    if (!client) throw new Error('redis 不可用');
    return client.ttl(key);
  },
  async reset(key) {
    const client = getRedis();
    if (!client) throw new Error('redis 不可用');
    await client.del(key);
  },
};

/**
 * 进程内实现：Redis 缺失时的降级，也是单测默认 store。
 * `now` 可注入，测过期不必真的 sleep。
 */
export function createMemoryStore(now: () => number = Date.now): RateLimitStore {
  const buckets = new Map<string, { count: number; expiresAt: number }>();

  const live = (key: string): { count: number; expiresAt: number } | undefined => {
    const bucket = buckets.get(key);
    if (!bucket) return undefined;
    if (bucket.expiresAt <= now()) {
      buckets.delete(key);
      return undefined;
    }
    return bucket;
  };

  return {
    async increment(key, windowSeconds) {
      const current = live(key);
      if (!current) {
        buckets.set(key, { count: 1, expiresAt: now() + windowSeconds * 1000 });
        return 1;
      }
      current.count += 1;
      return current.count;
    },
    async count(key) {
      return live(key)?.count ?? 0;
    },
    async ttl(key) {
      const current = live(key);
      if (!current) return -1;
      return Math.max(1, Math.ceil((current.expiresAt - now()) / 1000));
    },
    async reset(key) {
      buckets.delete(key);
    },
  };
}

/** 进程内单例：Redis 缺失时所有请求共用它 */
const fallbackStore = createMemoryStore();

/** 默认 store：有 Redis 用 Redis，没有就内存兜底 */
export function defaultStore(): RateLimitStore {
  return getRedis() ? redisStore : fallbackStore;
}

/** 限流键用摘要而非明文邮箱，避免 Redis 里散落可读账号 */
export function loginLimitKey(scope: LimitScope, identityHash: string): string {
  const prefix = scope === 'account' ? 'auth:login:fail:acct' : 'auth:login:fail:ip';
  return `${prefix}:${identityHash}`;
}

export type LimitVerdict =
  | { blocked: false }
  | { blocked: true; scope: LimitScope; retryAfterSeconds: number; max: number };

/** 账号维度的身份摘要 */
export type LoginIdentities = { accountHash: string; ipHash: string };

function identityOf(scope: LimitScope, identities: LoginIdentities): string {
  return scope === 'account' ? identities.accountHash : identities.ipHash;
}

/** 检查顺序固定为 account → ip，账号维度更贴近用户实际处境，优先报出 */
const CHECK_ORDER: LimitScope[] = ['account', 'ip'];

/**
 * 只读检查是否已被锁定（不增加计数）。
 * 登录请求进来时先调它：锁定状态下直接返回 429，连 argon2 都不算，省 CPU 也避免被拖慢。
 * 存储层异常按放行处理：限流是保护措施，不应成为可用性单点。
 */
export async function checkLoginAllowed(
  identities: LoginIdentities,
  store: RateLimitStore = defaultStore(),
): Promise<LimitVerdict> {
  for (const scope of CHECK_ORDER) {
    const rule = LOGIN_LIMITS[scope];
    const key = loginLimitKey(scope, identityOf(scope, identities));
    try {
      const count = await store.count(key);
      if (count >= rule.max) {
        const ttl = await store.ttl(key);
        return {
          blocked: true,
          scope,
          retryAfterSeconds: ttl > 0 ? ttl : rule.windowSeconds,
          max: rule.max,
        };
      }
    } catch (error) {
      log.warn('限流检查失败，本次按放行处理', {
        scope,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }
  return { blocked: false };
}

/**
 * 记录一次失败并返回判定。
 * 计数已到上限时不再自增：否则攻击者持续请求会让窗口不断续期，反而把用户越锁越久。
 */
export async function recordLoginFailure(
  identities: LoginIdentities,
  store: RateLimitStore = defaultStore(),
): Promise<LimitVerdict> {
  let verdict: LimitVerdict = { blocked: false };

  for (const scope of CHECK_ORDER) {
    const rule = LOGIN_LIMITS[scope];
    const key = loginLimitKey(scope, identityOf(scope, identities));
    try {
      const current = await store.count(key);
      const count = current >= rule.max ? current : await store.increment(key, rule.windowSeconds);
      log.debug('登录失败计数', { scope, count, max: rule.max });

      if (count >= rule.max) {
        const ttl = await store.ttl(key);
        const retryAfterSeconds = ttl > 0 ? ttl : rule.windowSeconds;
        // 账号维度优先覆盖 ip 维度的结论
        if (!verdict.blocked || scope === 'account') {
          verdict = { blocked: true, scope, retryAfterSeconds, max: rule.max };
        }
      }
    } catch (error) {
      log.warn('记录登录失败计数失败', {
        scope,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  return verdict;
}

/** 登录成功后清掉账号维度；IP 维度不清，否则攻击者用正确账号就能洗白自己的 IP */
export async function clearAccountFailures(
  accountHash: string,
  store: RateLimitStore = defaultStore(),
): Promise<void> {
  try {
    await store.reset(loginLimitKey('account', accountHash));
  } catch (error) {
    log.warn('清除账号失败计数失败', {
      error: error instanceof Error ? error.message : String(error),
    });
  }
}