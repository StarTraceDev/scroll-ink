import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '@/lib/prisma';
import { hashPassword } from '@/server/auth/password';
import { createMemoryStore } from '@/server/auth/rate-limit';
import {
  countActiveSessions,
  createSession,
  revokeAllSessions,
  rotateSession,
} from '@/server/auth/refresh-store';
import { login, logout } from '@/server/auth/service';
import { sha256Hex } from '@/server/auth/tokens';
import { assertCsrf } from '@/server/auth/csrf';
import { createMemoryRevocationStore, setRevocationStore } from '@/server/auth/revocation';
import { getSessionFromCookieHeader } from '@/server/auth/session';
import { ApiError } from '@/server/http/errors';

/**
 * 认证集成测试：真实 PostgreSQL（scroll_ink_test）+ 内存限流 store。
 *
 * 为什么不连真实 Redis：限流逻辑本身已在单测覆盖，这里要验的是「登录/轮换/复用检测
 * 与数据库状态的配合」。把 Redis 摘掉后测试可重复、无需清库，失败时也不会留下脏键。
 *
 * 隔离方式：只用专用测试账号（auth-it@example.com），结束前删掉它和相关审计记录。
 * 审计断言按「测试开始后新增的 id」筛选，不会误读开发过程中积累的历史数据。
 */

const TEST_EMAIL = 'auth-it@example.com';
const TEST_PASSWORD = 'Integration-Pass-2026';

let testUserId = '';
/** 每次 it 之前的最大审计 id，用于只看本次产生的记录 */
let auditCursor = 0n;

function loginRequest(ip = '203.0.113.7'): Request {
  return new Request('http://localhost:3000/api/auth/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-forwarded-for': ip, 'user-agent': 'vitest-integration' },
  });
}

/** 取出本次 it 产生的审计动作名 */
async function recentActions(): Promise<string[]> {
  const rows = await prisma.auditLog.findMany({
    where: { id: { gt: auditCursor } },
    orderBy: { id: 'asc' },
    select: { action: true },
  });
  return rows.map((row) => row.action);
}

beforeAll(async () => {
  const passwordHash = await hashPassword(TEST_PASSWORD);
  const user = await prisma.user.upsert({
    where: { email: TEST_EMAIL },
    update: { passwordHash, isActive: true, role: 'admin' },
    create: {
      email: TEST_EMAIL,
      passwordHash,
      displayName: '集成测试账号',
      role: 'admin',
    },
    select: { id: true },
  });
  testUserId = user.id;
});

beforeEach(async () => {
  // 每个用例从干净状态开始：清掉该用户的令牌，避免上一个用例的家族干扰
  await prisma.refreshToken.deleteMany({ where: { userId: testUserId } });
  const last = await prisma.auditLog.findFirst({ orderBy: { id: 'desc' }, select: { id: true } });
  auditCursor = last?.id ?? 0n;
});

afterAll(async () => {
  await prisma.refreshToken.deleteMany({ where: { userId: testUserId } });
  await prisma.auditLog.deleteMany({ where: { userId: testUserId } });
  await prisma.user.deleteMany({ where: { email: TEST_EMAIL } });
  await prisma.$disconnect();
});

describe('登录（真实数据库）', () => {
  it('正确密码登录成功：下发两枚令牌、落库一条会话、更新最后登录时间、写成功审计', async () => {
    const result = await login({ email: TEST_EMAIL, password: TEST_PASSWORD, request: loginRequest() });

    expect(result.accessToken.split('.')).toHaveLength(3);
    expect(result.refreshToken).toHaveLength(43);
    expect(result.user.email).toBe(TEST_EMAIL);
    expect(result.user.role).toBe('admin');
    // 绝不返回密码哈希
    expect(JSON.stringify(result.user)).not.toContain('argon2');
    expect(result.expiresIn).toBe(900);
    expect(result.refreshExpiresIn).toBeGreaterThan(600000);

    const stored = await prisma.refreshToken.findMany({
      where: { userId: testUserId },
      select: { tokenHash: true, revokedAt: true, expiresAt: true, userAgent: true },
    });
    expect(stored).toHaveLength(1);
    const storedRow = stored[0];
    expect(storedRow).toBeDefined();
    expect(storedRow?.revokedAt).toBeNull();
    // 库里只存哈希，不存原文
    expect(storedRow?.tokenHash).toBe(await sha256Hex(result.refreshToken));
    expect(storedRow?.tokenHash).not.toBe(result.refreshToken);
    expect(storedRow?.userAgent).toBe('vitest-integration');

    const user = await prisma.user.findUnique({ where: { id: testUserId }, select: { lastLoginAt: true } });
    expect(user?.lastLoginAt).not.toBeNull();

    expect(await recentActions()).toContain('auth.login.success');
  });

  it('密码错误：返回 401 且文案固定，写失败审计，不落会话', async () => {
    const error = await login({
      email: TEST_EMAIL,
      password: 'wrong-password',
      request: loginRequest(),
    }).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).code).toBe('UNAUTHORIZED');
    expect((error as ApiError).status).toBe(401);
    expect((error as ApiError).message).toBe('邮箱或密码错误');

    expect(await prisma.refreshToken.count({ where: { userId: testUserId } })).toBe(0);

    const rows = await prisma.auditLog.findMany({
      where: { id: { gt: auditCursor } },
      select: { action: true, payload: true },
    });
    const failure = rows.find((row) => row.action === 'auth.login.failure');
    expect(failure).toBeDefined();
    expect(JSON.stringify(failure?.payload)).toContain('bad_password');
    // 审计里不得出现密码原文
    expect(JSON.stringify(rows)).not.toContain('wrong-password');
  });

  it('账号不存在时的响应与密码错误完全一致（不泄露账号是否存在）', async () => {
    const unknown = await login({
      email: 'nobody-here@example.com',
      password: 'whatever-123',
      request: loginRequest(),
    }).catch((caught: unknown) => caught);

    expect((unknown as ApiError).code).toBe('UNAUTHORIZED');
    expect((unknown as ApiError).message).toBe('邮箱或密码错误');

    const rows = await prisma.auditLog.findMany({
      where: { id: { gt: auditCursor } },
      select: { payload: true },
    });
    expect(JSON.stringify(rows)).toContain('unknown_account');
    // 审计里不留明文邮箱
    expect(JSON.stringify(rows)).not.toContain('nobody-here@example.com');
  });

  it('同一账号连续失败 5 次后返回 429，并给出剩余等待时间', async () => {
    const store = createMemoryStore();

    for (let attempt = 1; attempt <= 4; attempt += 1) {
      const error = await login(
        { email: TEST_EMAIL, password: `bad-${attempt}`, request: loginRequest() },
        store,
      ).catch((caught: unknown) => caught);
      expect((error as ApiError).status).toBe(401);
    }

    const fifth = await login(
      { email: TEST_EMAIL, password: 'bad-5', request: loginRequest() },
      store,
    ).catch((caught: unknown) => caught);

    expect(fifth).toBeInstanceOf(ApiError);
    expect((fifth as ApiError).code).toBe('RATE_LIMITED');
    expect((fifth as ApiError).status).toBe(429);
    const details = (fifth as ApiError).details as { retryAfterSeconds: number; limitScope: string };
    expect(details.limitScope).toBe('account');
    expect(details.retryAfterSeconds).toBeGreaterThan(0);
    expect(details.retryAfterSeconds).toBeLessThanOrEqual(600);

    // 锁定后即使密码正确也进不去（否则限流形同虚设）
    const correct = await login(
      { email: TEST_EMAIL, password: TEST_PASSWORD, request: loginRequest() },
      store,
    ).catch((caught: unknown) => caught);
    expect((correct as ApiError).status).toBe(429);
  });
});

describe('Refresh Token 轮换与复用检测', () => {
  it('轮换成功：旧令牌被吊销，新令牌属于同一家族', async () => {
    const session = await createSession(testUserId, { userAgent: 'vitest-integration' });

    const outcome = await rotateSession(session.token);
    expect(outcome.status).toBe('rotated');
    if (outcome.status !== 'rotated') return;

    expect(outcome.token).not.toBe(session.token);
    expect(outcome.familyId).toBe(session.familyId);

    const rows = await prisma.refreshToken.findMany({
      where: { userId: testUserId },
      select: { tokenHash: true, revokedAt: true },
    });
    expect(rows).toHaveLength(2);
    const oldHash = await sha256Hex(session.token);
    const oldRow = rows.find((row) => row.tokenHash === oldHash);
    expect(oldRow?.revokedAt).not.toBeNull();

    // 新令牌可用
    expect(await countActiveSessions(testUserId)).toBe(1);
  });

  it('旧 refresh 再用一次：判定为复用，并吊销整个家族', async () => {
    const session = await createSession(testUserId);
    const rotated = await rotateSession(session.token);
    expect(rotated.status).toBe('rotated');

    // 攻击者拿着旧令牌重放
    const replay = await rotateSession(session.token);
    expect(replay.status).toBe('reused');
    if (replay.status === 'reused') {
      expect(replay.familyId).toBe(session.familyId);
      expect(replay.userId).toBe(testUserId);
    }

    // 全家族被吊销：刚签发的新令牌也失效
    expect(await countActiveSessions(testUserId)).toBe(0);
    const newTokenReuse = await rotateSession(
      rotated.status === 'rotated' ? rotated.token : '',
    );
    expect(newTokenReuse.status).toBe('reused');
  });

  it('过期令牌返回 expired 且被标记吊销', async () => {
    const session = await createSession(testUserId);
    // 直接把过期时间改到过去，模拟自然过期
    await prisma.refreshToken.updateMany({
      where: { userId: testUserId },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });

    const outcome = await rotateSession(session.token);
    expect(outcome.status).toBe('expired');

    const row = await prisma.refreshToken.findFirst({
      where: { userId: testUserId },
      select: { revokedAt: true },
    });
    expect(row?.revokedAt).not.toBeNull();
  });

  it('不存在的令牌返回 invalid', async () => {
    const outcome = await rotateSession('this-token-does-not-exist');
    expect(outcome.status).toBe('invalid');
  });

  it('登出后该家族的令牌不可再用', async () => {
    const result = await login({ email: TEST_EMAIL, password: TEST_PASSWORD, request: loginRequest() });
    await logout({ token: result.refreshToken, request: loginRequest() });

    const afterLogout = await rotateSession(result.refreshToken);
    // 登出删除家族记录后，同一枚令牌再出现属于普通无效令牌（invalid）
    expect(afterLogout.status).toBe('invalid');
    expect(await countActiveSessions(testUserId)).toBe(0);
  });

  it('全部登出会吊销该用户所有家族', async () => {
    await createSession(testUserId);
    await createSession(testUserId);
    await createSession(testUserId);
    expect(await countActiveSessions(testUserId)).toBe(3);

    const revoked = await revokeAllSessions(testUserId);
    expect(revoked).toBe(3);
    expect(await countActiveSessions(testUserId)).toBe(0);
  });

  it('多设备登录互不影响：一个家族被吊销，另一个仍可用', async () => {
    const desktop = await createSession(testUserId);
    const mobile = await createSession(testUserId);

    const desktopRotated = await rotateSession(desktop.token);
    expect(desktopRotated.status).toBe('rotated');
    // 重放 desktop 的旧令牌，只会连带吊销 desktop 家族
    await rotateSession(desktop.token);

    const mobileOutcome = await rotateSession(mobile.token);
    expect(mobileOutcome.status).toBe('rotated');
    expect(await countActiveSessions(testUserId)).toBe(1);
  });
});

describe('CSRF 校验（真实 Request）', () => {
  const APP_ORIGIN = 'http://localhost:3000';

  it('缺少 X-CSRF-Token 的写请求被拒绝（403）', () => {
    const request = new Request('http://localhost:3000/api/auth/logout', {
      method: 'POST',
      headers: { origin: APP_ORIGIN, cookie: 'csrf=abc123' },
    });
    expect(() => assertCsrf(request)).toThrowError(/CSRF/);
    try {
      assertCsrf(request);
    } catch (error) {
      expect((error as ApiError).code).toBe('FORBIDDEN');
      expect((error as ApiError).status).toBe(403);
    }
  });

  it('Cookie 与 Header 一致时通过', () => {
    const request = new Request('http://localhost:3000/api/auth/logout', {
      method: 'POST',
      headers: { origin: APP_ORIGIN, cookie: 'csrf=abc123', 'x-csrf-token': 'abc123' },
    });
    expect(() => assertCsrf(request)).not.toThrow();
  });

  it('跨站来源即使带了匹配的 token 也被拒绝', () => {
    const request = new Request('http://localhost:3000/api/auth/logout', {
      method: 'POST',
      headers: { origin: 'https://evil.example.com', cookie: 'csrf=abc123', 'x-csrf-token': 'abc123' },
    });
    expect(() => assertCsrf(request)).toThrowError(/来源不合法/);
  });

  it('GET 请求跳过校验（读操作无需 CSRF）', () => {
    const request = new Request('http://localhost:3000/api/auth/me', { method: 'GET' });
    expect(() => assertCsrf(request)).not.toThrow();
  });
});

describe('登出后的令牌状态', () => {
  it('登出吊销当前 access 令牌：同一枚 at 立即无法解析出会话', async () => {
    const store = createMemoryRevocationStore();
    setRevocationStore(store);
    try {
      const result = await login({
        email: TEST_EMAIL,
        password: TEST_PASSWORD,
        request: loginRequest(),
      });
      expect(await getSessionFromCookieHeader(`at=${result.accessToken}`)).not.toBeNull();

      await logout({
        token: result.refreshToken,
        accessToken: result.accessToken,
        request: loginRequest(),
      });

      expect(await getSessionFromCookieHeader(`at=${result.accessToken}`)).toBeNull();
      expect(await countActiveSessions(testUserId)).toBe(0);
    } finally {
      setRevocationStore(null);
    }
  });
});
