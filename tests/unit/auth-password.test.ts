import { describe, expect, it } from 'vitest';
import {
  ARGON2_OPTIONS,
  hashPassword,
  isArgon2idHash,
  verifyPassword,
} from '@/server/auth/password';

/**
 * 密码哈希单元测试。
 *
 * 除了「正确密码能验过」，更重要的是失败路径：
 * 错误密码、损坏哈希、空哈希都必须返回 false 而不是抛异常 ——
 * 一旦抛异常，接口可能把 500 与堆栈泄露给攻击者。
 */
describe('argon2id 密码哈希', () => {
  it('参数与 docs/09 安全文档一致', () => {
    expect(ARGON2_OPTIONS.memoryCost).toBe(19456);
    expect(ARGON2_OPTIONS.timeCost).toBe(2);
    expect(ARGON2_OPTIONS.parallelism).toBe(1);
  });

  it('生成的哈希是 argon2id 且包含参数串', async () => {
    const hash = await hashPassword('correct horse battery staple');
    expect(hash.startsWith('$argon2id$')).toBe(true);
    expect(hash).toContain('m=19456,t=2,p=1');
    expect(isArgon2idHash(hash)).toBe(true);
  });

  it('同一密码两次哈希结果不同（随机盐）', async () => {
    const first = await hashPassword('same-password');
    const second = await hashPassword('same-password');
    expect(first).not.toBe(second);
    // 但两者都能验过
    expect(await verifyPassword(first, 'same-password')).toBe(true);
    expect(await verifyPassword(second, 'same-password')).toBe(true);
  });

  it('密码正确时校验通过', async () => {
    const hash = await hashPassword('S3cret-密码-123');
    expect(await verifyPassword(hash, 'S3cret-密码-123')).toBe(true);
  });

  it('密码错误时返回 false', async () => {
    const hash = await hashPassword('S3cret-密码-123');
    expect(await verifyPassword(hash, 's3cret-密码-123')).toBe(false);
    expect(await verifyPassword(hash, '')).toBe(false);
    expect(await verifyPassword(hash, 'S3cret-密码-123 ')).toBe(false);
  });

  it('损坏或空的哈希返回 false 而不是抛错', async () => {
    await expect(verifyPassword('not-a-hash', 'x')).resolves.toBe(false);
    await expect(verifyPassword('', 'x')).resolves.toBe(false);
    await expect(verifyPassword('$argon2id$v=19$broken', 'x')).resolves.toBe(false);
  });

  it('bcrypt 哈希不被认作 argon2id（防止降级混用）', () => {
    expect(isArgon2idHash('$2b$10$abcdefghijklmnopqrstuv')).toBe(false);
    expect(isArgon2idHash('plaintext')).toBe(false);
  });
});