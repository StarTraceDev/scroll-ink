import { SignJWT } from 'jose';
import { describe, expect, it } from 'vitest';
import {
  ACCESS_TTL_SECONDS,
  REFRESH_TTL_SECONDS,
  createRefreshToken,
  generateRandomToken,
  sha256Hex,
  signAccessToken,
  verifyAccessToken,
} from '@/server/auth/tokens';

/**
 * 令牌签发与验证测试。
 *
 * 失败路径是重点：过期、签名被篡改、换密钥签发、内容乱码都必须返回 null。
 * 验证层一旦「宽容」，等于所有鉴权形同虚设。
 */
describe('Access Token（JWT）', () => {
  it('有效期常量与 docs/05 一致：15 分钟 / 7 天', () => {
    expect(ACCESS_TTL_SECONDS).toBe(900);
    expect(REFRESH_TTL_SECONDS).toBe(604800);
  });

  it('签发后可验签，声明完整', async () => {
    const token = await signAccessToken({ userId: 'user-1', role: 'admin' });
    const payload = await verifyAccessToken(token);
    expect(payload).not.toBeNull();
    expect(payload?.sub).toBe('user-1');
    expect(payload?.role).toBe('admin');
    expect(payload?.exp).toBeGreaterThan(payload?.iat ?? 0);
    expect((payload?.exp ?? 0) - (payload?.iat ?? 0)).toBe(ACCESS_TTL_SECONDS);
  });

  it('过期令牌验签失败', async () => {
    const issuedAt = Math.floor(Date.now() / 1000) - ACCESS_TTL_SECONDS - 60;
    const token = await signAccessToken({ userId: 'user-1', role: 'author' }, { issuedAt });
    expect(await verifyAccessToken(token)).toBeNull();
  });

  it('篡改令牌内容后验签失败', async () => {
    const token = await signAccessToken({ userId: 'user-1', role: 'author' });
    const parts = token.split('.');
    const header = parts[0];
    const payload = parts[1];
    const signature = parts[2] ?? '';
    const forged = `${header}.${payload}.${signature.slice(0, -2)}xx`;
    expect(await verifyAccessToken(forged)).toBeNull();
    expect(await verifyAccessToken(`${header}.${payload}`)).toBeNull();
    expect(await verifyAccessToken('not-a-jwt')).toBeNull();
    expect(await verifyAccessToken('')).toBeNull();
  });

  it('用其他密钥签发的令牌不被接受', async () => {
    const foreign = await new SignJWT({ role: 'admin' })
      .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
      .setSubject('attacker')
      .setIssuedAt()
      .setExpirationTime('15m')
      .sign(new TextEncoder().encode('another-secret-value-with-enough-length-32'));

    expect(await verifyAccessToken(foreign)).toBeNull();
  });
});

describe('sha256 与随机令牌', () => {
  it('sha256Hex 输出 64 位十六进制且稳定', async () => {
    const digest = await sha256Hex('abc');
    expect(digest).toHaveLength(64);
    expect(digest).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
    expect(await sha256Hex('abc')).toBe(digest);
    expect(await sha256Hex('abd')).not.toBe(digest);
  });

  it('随机令牌每次不同且不含 URL 不安全字符', () => {
    const tokens = new Set(Array.from({ length: 50 }, () => generateRandomToken()));
    expect(tokens.size).toBe(50);
    for (const token of tokens) {
      expect(token).toMatch(/^[A-Za-z0-9_-]+$/);
      // 32 字节 base64url 长度固定 43
      expect(token).toHaveLength(43);
    }
  });

  it('createRefreshToken 只回原文，哈希与原文可互相验证', async () => {
    const now = Date.now();
    const created = await createRefreshToken(now);

    expect(created.token).toHaveLength(43);
    expect(created.tokenHash).toBe(await sha256Hex(created.token));
    expect(created.tokenHash).toHaveLength(64);
    expect(created.expiresAt.getTime()).toBe(now + REFRESH_TTL_SECONDS * 1000);
    // 原文不出现在哈希里（不可逆）
    expect(created.tokenHash).not.toContain(created.token);
  });
});