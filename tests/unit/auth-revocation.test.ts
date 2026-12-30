import { afterEach, describe, expect, it } from 'vitest';
import {
  createMemoryRevocationStore,
  isAccessTokenRevoked,
  revokeAccessToken,
  setRevocationStore,
} from '@/server/auth/revocation';
import { signAccessToken } from '@/server/auth/tokens';
import { getSessionFromCookieHeader } from '@/server/auth/session';

/**
 * Access Token 吊销测试。
 *
 * 这条能力补的是「无状态 JWT 无法表达登出」的洞，所以重点在失败路径：
 * 未吊销 → 放行；已吊销 → 拒绝；吊销记录过期 → 自动恢复放行；
 * 存储异常 → 按未吊销处理（可用性优先），但必须是因为异常而不是因为逻辑漏判。
 */
afterEach(() => {
  setRevocationStore(null);
});

describe('内存吊销表', () => {
  it('mark 之后 isMarked 为真，且按 jti 精确匹配', async () => {
    const store = createMemoryRevocationStore();
    await store.mark('jti-a', 60);
    expect(await store.isMarked('jti-a')).toBe(true);
    expect(await store.isMarked('jti-b')).toBe(false);
  });

  it('TTL 到期后自动失效', async () => {
    let clock = 1_700_000_000_000;
    const store = createMemoryRevocationStore(() => clock);
    await store.mark('jti-a', 30);
    clock += 29_000;
    expect(await store.isMarked('jti-a')).toBe(true);
    clock += 2_000;
    expect(await store.isMarked('jti-a')).toBe(false);
  });
});

describe('revokeAccessToken', () => {
  it('ttl 非正数时不写入（令牌已过期，无需吊销）', async () => {
    const store = createMemoryRevocationStore();
    setRevocationStore(store);
    await revokeAccessToken('jti-x', 0);
    await revokeAccessToken('jti-y', -5);
    expect(await store.isMarked('jti-x')).toBe(false);
    expect(await store.isMarked('jti-y')).toBe(false);
  });

  it('空 jti 不写入也不报错', async () => {
    const store = createMemoryRevocationStore();
    setRevocationStore(store);
    await expect(revokeAccessToken('', 60)).resolves.toBeUndefined();
    expect(await store.isMarked('')).toBe(false);
  });

  it('存储异常时只记日志、不抛错（登出不能因此失败）', async () => {
    setRevocationStore({
      async mark() {
        throw new Error('redis down');
      },
      async isMarked() {
        throw new Error('redis down');
      },
    });
    await expect(revokeAccessToken('jti-z', 60)).resolves.toBeUndefined();
    // 查询异常按未吊销处理：宁可放行也不能因 Redis 抖动把所有人踢下线
    await expect(isAccessTokenRevoked('jti-z')).resolves.toBe(false);
  });
});

describe('吊销与会话判定联动', () => {
  it('未吊销的令牌可正常解析出会话', async () => {
    const store = createMemoryRevocationStore();
    setRevocationStore(store);

    const token = await signAccessToken({ userId: 'user-1', role: 'admin' });
    const session = await getSessionFromCookieHeader(`at=${token}`);
    expect(session?.userId).toBe('user-1');
    expect(session?.role).toBe('admin');
  });

  it('吊销对应 jti 后，同一枚令牌立刻无法解析（登出即时生效）', async () => {
    const store = createMemoryRevocationStore();
    setRevocationStore(store);

    const token = await signAccessToken({ userId: 'user-1', role: 'admin' });
    const before = await getSessionFromCookieHeader(`at=${token}`);
    expect(before).not.toBeNull();

    // 从令牌里取出 jti 再吊销（与登出流程一致）
    const payloadPart = token.split('.')[1] ?? '';
    const json = JSON.parse(
      Buffer.from(payloadPart.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8'),
    ) as { jti?: string };
    expect(typeof json.jti).toBe('string');
    await revokeAccessToken(json.jti as string, 900);

    expect(await getSessionFromCookieHeader(`at=${token}`)).toBeNull();
  });

  it('只吊销一枚令牌，不影响同一用户的其他令牌（多设备语义）', async () => {
    const store = createMemoryRevocationStore();
    setRevocationStore(store);

    const desktop = await signAccessToken({ userId: 'user-1', role: 'admin' });
    const mobile = await signAccessToken({ userId: 'user-1', role: 'admin' });
    expect(desktop).not.toBe(mobile);

    const desktopJti = JSON.parse(
      Buffer.from((desktop.split('.')[1] ?? '').replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8'),
    ).jti as string;
    await revokeAccessToken(desktopJti, 900);

    expect(await getSessionFromCookieHeader(`at=${desktop}`)).toBeNull();
    expect(await getSessionFromCookieHeader(`at=${mobile}`)).not.toBeNull();
  });

  it('缺失或非法 Cookie 返回 null', async () => {
    expect(await getSessionFromCookieHeader(null)).toBeNull();
    expect(await getSessionFromCookieHeader('at=not-a-jwt')).toBeNull();
    expect(await getSessionFromCookieHeader('other=value')).toBeNull();
  });
});