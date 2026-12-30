import { describe, expect, it } from 'vitest';
import {
  LOGIN_LIMITS,
  checkLoginAllowed,
  clearAccountFailures,
  createMemoryStore,
  loginLimitKey,
  recordLoginFailure,
} from '@/server/auth/rate-limit';

/**
 * 登录限流测试（内存 store + 可注入时钟，不依赖 Redis）。
 *
 * 覆盖点：
 * - 账号维度 5 次锁定；
 * - IP 维度 20 次锁定（换账号也拦得住）；
 * - 窗口过期后自动解除；
 * - 到达上限后计数不再增长（否则窗口被不断续期，用户会被越锁越久）；
 * - 登录成功后账号维度清零，但 IP 维度保留。
 */
const ACCOUNT = 'a'.repeat(64);
const OTHER_ACCOUNT = 'c'.repeat(64);
const IP = 'b'.repeat(64);

function setup() {
  let clock = 1_700_000_000_000;
  const store = createMemoryStore(() => clock);
  return {
    store,
    advance(ms: number) {
      clock += ms;
    },
  };
}

describe('限流规则常量', () => {
  it('与 docs/09 一致：账号 5 次 / 10 分钟，IP 20 次 / 30 分钟', () => {
    expect(LOGIN_LIMITS.account.max).toBe(5);
    expect(LOGIN_LIMITS.account.windowSeconds).toBe(600);
    expect(LOGIN_LIMITS.ip.max).toBe(20);
    expect(LOGIN_LIMITS.ip.windowSeconds).toBe(1800);
  });
});

describe('账号维度限流', () => {
  it('未失败时放行', async () => {
    const { store } = setup();
    await expect(checkLoginAllowed({ accountHash: ACCOUNT, ipHash: IP }, store)).resolves.toEqual({
      blocked: false,
    });
  });

  it('连续 4 次失败仍放行，第 5 次失败后锁定', async () => {
    const { store } = setup();

    for (let attempt = 1; attempt <= 4; attempt += 1) {
      const verdict = await recordLoginFailure({ accountHash: ACCOUNT, ipHash: IP }, store);
      expect(verdict.blocked).toBe(false);
    }

    const fifth = await recordLoginFailure({ accountHash: ACCOUNT, ipHash: IP }, store);
    expect(fifth.blocked).toBe(true);
    if (fifth.blocked) {
      expect(fifth.scope).toBe('account');
      expect(fifth.retryAfterSeconds).toBeGreaterThan(0);
      expect(fifth.retryAfterSeconds).toBeLessThanOrEqual(600);
    }

    const precheck = await checkLoginAllowed({ accountHash: ACCOUNT, ipHash: IP }, store);
    expect(precheck.blocked).toBe(true);
    if (precheck.blocked) expect(precheck.scope).toBe('account');
  });

  it('锁定窗口过期后自动解除', async () => {
    const { store, advance } = setup();
    for (let attempt = 1; attempt <= 5; attempt += 1) {
      await recordLoginFailure({ accountHash: ACCOUNT, ipHash: IP }, store);
    }
    expect((await checkLoginAllowed({ accountHash: ACCOUNT, ipHash: IP }, store)).blocked).toBe(
      true,
    );

    advance(601_000);
    expect((await checkLoginAllowed({ accountHash: ACCOUNT, ipHash: IP }, store)).blocked).toBe(
      false,
    );
  });

  it('到达上限后计数不再增长，剩余等待时间不会越锁越久', async () => {
    const { store, advance } = setup();
    for (let attempt = 1; attempt <= 5; attempt += 1) {
      await recordLoginFailure({ accountHash: ACCOUNT, ipHash: IP }, store);
    }
    const before = await checkLoginAllowed({ accountHash: ACCOUNT, ipHash: IP }, store);

    advance(60_000);
    await recordLoginFailure({ accountHash: ACCOUNT, ipHash: IP }, store);
    const after = await checkLoginAllowed({ accountHash: ACCOUNT, ipHash: IP }, store);

    expect(before.blocked && after.blocked).toBe(true);
    if (before.blocked && after.blocked) {
      expect(after.retryAfterSeconds).toBeLessThanOrEqual(before.retryAfterSeconds);
    }
  });

  it('登录成功后账号维度清零', async () => {
    const { store } = setup();
    for (let attempt = 1; attempt <= 4; attempt += 1) {
      await recordLoginFailure({ accountHash: ACCOUNT, ipHash: IP }, store);
    }
    // 再错一次就锁，此时清掉
    await clearAccountFailures(ACCOUNT, store);

    const verdict = await checkLoginAllowed({ accountHash: ACCOUNT, ipHash: IP }, store);
    expect(verdict.blocked).toBe(false);

    // 清空后重新累计，仍需要 5 次才锁
    for (let attempt = 1; attempt <= 4; attempt += 1) {
      expect((await recordLoginFailure({ accountHash: ACCOUNT, ipHash: IP }, store)).blocked).toBe(
        false,
      );
    }
  });
});

describe('IP 维度限流', () => {
  it('同一 IP 换不同账号连错 20 次后锁定，且 scope 为 ip', async () => {
    const { store } = setup();

    for (let attempt = 1; attempt <= 19; attempt += 1) {
      const verdict = await recordLoginFailure(
        { accountHash: `${attempt}`.padEnd(64, '0'), ipHash: IP },
        store,
      );
      expect(verdict.blocked).toBe(false);
    }

    const twentieth = await recordLoginFailure({ accountHash: OTHER_ACCOUNT, ipHash: IP }, store);
    expect(twentieth.blocked).toBe(true);
    if (twentieth.blocked) {
      expect(twentieth.scope).toBe('ip');
      expect(twentieth.retryAfterSeconds).toBeGreaterThan(0);
      expect(twentieth.retryAfterSeconds).toBeLessThanOrEqual(1800);
    }

    // 换成从没失败过的账号，也会被 IP 维度拦住
    const precheck = await checkLoginAllowed({ accountHash: 'z'.repeat(64), ipHash: IP }, store);
    expect(precheck.blocked).toBe(true);
    if (precheck.blocked) expect(precheck.scope).toBe('ip');
  });

  it('账号维度先命中时优先报告账号维度', async () => {
    const { store } = setup();
    for (let attempt = 1; attempt <= 5; attempt += 1) {
      await recordLoginFailure({ accountHash: ACCOUNT, ipHash: IP }, store);
    }
    const verdict = await checkLoginAllowed({ accountHash: ACCOUNT, ipHash: IP }, store);
    expect(verdict.blocked).toBe(true);
    if (verdict.blocked) expect(verdict.scope).toBe('account');
  });
});

describe('限流键', () => {
  it('键名带维度前缀，且不含明文身份', () => {
    const email = 'admin@example.com';
    const key = loginLimitKey('account', ACCOUNT);
    expect(key.startsWith('auth:login:fail:acct:')).toBe(true);
    expect(key).not.toContain(email);
    expect(loginLimitKey('ip', IP).startsWith('auth:login:fail:ip:')).toBe(true);
  });

  it('不同维度的键不会互相覆盖', async () => {
    const { store } = setup();
    // 同一个哈希值同时作为账号与 IP：两个维度应各自计数
    const same = 'x'.repeat(64);
    for (let attempt = 1; attempt <= 5; attempt += 1) {
      await recordLoginFailure({ accountHash: same, ipHash: same }, store);
    }
    const accountCount = await store.count(loginLimitKey('account', same));
    const ipCount = await store.count(loginLimitKey('ip', same));
    expect(accountCount).toBe(5);
    expect(ipCount).toBe(5);
  });
});