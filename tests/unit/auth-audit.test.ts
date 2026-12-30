import { describe, expect, it } from 'vitest';
import { AUDIT_ACTIONS, clientIpFrom, sanitizeAuditPayload, truncatedUserAgent } from '@/server/auth/audit';

/**
 * 审计脱敏测试。
 *
 * 安全条款要求：日志里不能出现明文密码、令牌、完整 Cookie、邮箱明文、IP 明文。
 * 这里逐条验证脱敏函数真的会盖掉敏感键，而不是「约定上不写」。
 */
describe('sanitizeAuditPayload', () => {
  it('敏感键一律替换为 [redacted]', () => {
    const result = sanitizeAuditPayload({
      password: 'S3cret!',
      passwordHash: '$argon2id$v=19$...',
      accessToken: 'aaa.bbb.ccc',
      refreshToken: 'xyz',
      csrfToken: 'csrf-value',
      cookie: 'at=...; rt=...',
      authorization: 'Bearer abc',
      secret: 'shhh',
      email: 'admin@example.com',
    }) as Record<string, unknown>;

    for (const key of Object.keys(result)) {
      expect(result[key]).toBe('[redacted]');
    }
  });

  it('普通字段原样保留', () => {
    const result = sanitizeAuditPayload({ role: 'admin', locked: true, scope: 'account' });
    expect(result).toEqual({ role: 'admin', locked: true, scope: 'account' });
  });

  it('超长字符串截断，避免整段请求体入库', () => {
    const long = 'a'.repeat(500);
    const result = sanitizeAuditPayload({ note: long }) as Record<string, unknown>;
    expect(typeof result.note).toBe('string');
    expect((result.note as string).length).toBeLessThan(long.length);
    expect(result.note as string).toContain('…');
  });

  it('嵌套超过两层的对象被标记截断', () => {
    const result = sanitizeAuditPayload({ a: { b: { c: { d: 1 } } } }) as Record<string, unknown>;
    const level2 = result.a as Record<string, unknown>;
    expect(level2.b).toBe('[truncated]');
  });

  it('数组最多保留 10 项', () => {
    const result = sanitizeAuditPayload({ ids: Array.from({ length: 30 }, (_, i) => i) });
    expect((result as { ids: number[] }).ids).toHaveLength(10);
  });

  it('null / undefined / 基本类型安全通过', () => {
    expect(sanitizeAuditPayload(null)).toBeNull();
    expect(sanitizeAuditPayload(undefined)).toBeUndefined();
    expect(sanitizeAuditPayload(42)).toBe(42);
    expect(sanitizeAuditPayload(false)).toBe(false);
  });
});

describe('审计动作常量', () => {
  it('覆盖登录成功/失败、登出、刷新复用', () => {
    expect(AUDIT_ACTIONS.loginSuccess).toBe('auth.login.success');
    expect(AUDIT_ACTIONS.loginFailure).toBe('auth.login.failure');
    expect(AUDIT_ACTIONS.logout).toBe('auth.logout');
    expect(AUDIT_ACTIONS.refreshReuse).toBe('auth.refresh.reuse');
  });

  it('全部动作名不超过 audit_logs.action 的 40 字符上限', () => {
    for (const action of Object.values(AUDIT_ACTIONS)) {
      expect(action.length).toBeLessThanOrEqual(40);
    }
  });
});

describe('请求上下文提取', () => {
  it('IP 取 x-forwarded-for 的第一个地址', () => {
    const request = new Request('http://localhost/api/auth/login', {
      headers: { 'x-forwarded-for': '203.0.113.7, 70.41.3.18' },
    });
    expect(clientIpFrom(request)).toBe('203.0.113.7');
  });

  it('无代理头时回落到 x-real-ip，再回落到 null', () => {
    const withRealIp = new Request('http://localhost/', { headers: { 'x-real-ip': '198.51.100.9' } });
    expect(clientIpFrom(withRealIp)).toBe('198.51.100.9');
    expect(clientIpFrom(new Request('http://localhost/'))).toBeNull();
  });

  it('User-Agent 截断到 255 字符以内', () => {
    const long = 'Mozilla/5.0 '.repeat(40);
    const request = new Request('http://localhost/', { headers: { 'user-agent': long } });
    const ua = truncatedUserAgent(request);
    expect(ua).not.toBeNull();
    expect((ua as string).length).toBe(255);
    expect(truncatedUserAgent(new Request('http://localhost/'))).toBeNull();
  });
});