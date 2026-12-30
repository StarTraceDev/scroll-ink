import { describe, expect, it } from 'vitest';
import { evaluateCsrf } from '@/server/auth/csrf';

/**
 * CSRF 判定测试。
 *
 * 覆盖四条失败路径：非安全方法缺 token、token 不一致、跨源来源、Origin 非法。
 * 外加两类边界：安全方法直接跳过、同源但 Origin 带尾斜杠仍应放行（否则正常用户会被误伤）。
 */
const APP_ORIGIN = 'http://localhost:3000';

function base(overrides: Partial<Parameters<typeof evaluateCsrf>[0]> = {}) {
  return {
    method: 'POST',
    cookieToken: 'token-abc',
    headerToken: 'token-abc',
    origin: APP_ORIGIN,
    appOrigin: APP_ORIGIN,
    ...overrides,
  };
}

describe('evaluateCsrf', () => {
  it('GET / HEAD / OPTIONS 跳过校验', () => {
    expect(evaluateCsrf(base({ method: 'GET' }))).toBe('skipped');
    expect(evaluateCsrf(base({ method: 'head' }))).toBe('skipped');
    expect(evaluateCsrf(base({ method: 'OPTIONS' }))).toBe('skipped');
  });

  it('同源 + 双提交一致 → ok', () => {
    expect(evaluateCsrf(base())).toBe('ok');
  });

  it('缺少 Cookie 或 Header 的 token → missing', () => {
    expect(evaluateCsrf(base({ cookieToken: undefined }))).toBe('missing');
    expect(evaluateCsrf(base({ headerToken: null }))).toBe('missing');
    expect(evaluateCsrf(base({ cookieToken: '', headerToken: '' }))).toBe('missing');
  });

  it('Cookie 与 Header 不一致 → mismatch', () => {
    expect(evaluateCsrf(base({ headerToken: 'token-xyz' }))).toBe('mismatch');
  });

  it('跨源请求即使 token 一致也拒绝（Origin 优先判定）', () => {
    expect(evaluateCsrf(base({ origin: 'https://evil.example.com' }))).toBe('cross-origin');
    // 端口不同也算跨源
    expect(evaluateCsrf(base({ origin: 'http://localhost:3001' }))).toBe('cross-origin');
    // 协议不同也算跨源
    expect(evaluateCsrf(base({ origin: 'https://localhost:3000' }))).toBe('cross-origin');
  });

  it('Origin 尾斜杠 / 路径差异不影响同源判定', () => {
    expect(evaluateCsrf(base({ origin: 'http://localhost:3000/' }))).toBe('ok');
  });

  it('Origin 非法字符串 → cross-origin，不因解析失败而放行', () => {
    expect(evaluateCsrf(base({ origin: 'null' }))).toBe('cross-origin');
    expect(evaluateCsrf(base({ origin: '///' }))).toBe('cross-origin');
  });

  it('没有 Origin 头时仍要求双提交（同站 fetch 场景）', () => {
    expect(evaluateCsrf(base({ origin: null }))).toBe('ok');
    expect(evaluateCsrf(base({ origin: null, headerToken: null }))).toBe('missing');
  });

  it('appOrigin 配置异常时一律拒绝，避免误判为同源', () => {
    expect(evaluateCsrf(base({ appOrigin: 'not-a-url' }))).toBe('cross-origin');
  });
});