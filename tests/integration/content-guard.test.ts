import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { prisma } from '@/lib/prisma';
import { hashPassword } from '@/server/auth/password';
import { ACCESS_COOKIE, CSRF_COOKIE } from '@/server/auth/cookies';
import { assertCsrf } from '@/server/auth/csrf';
import { getSessionFromCookieHeader, type Session } from '@/server/auth/session';
import { signAccessToken } from '@/server/auth/tokens';
import { createCategory, createTag } from '@/server/services/taxonomy.service';

/**
 * 后台写接口的准入校验（HTTP 层之下）。
 *
 * 为什么这一层测：Next 的 cookies() 依赖请求作用域，在 vitest 里直接调用
 * Route Handler 会抛异常（拿不到 AsyncLocalStorage 上下文）。因此这里测的是
 * Route Handler 实际调用的两个纯函数守卫 —— getSessionFromCookieHeader + assertCsrf，
 * 覆盖「未登录被拒」「缺 CSRF 被拒」「跨站被拒」三条真实分支；
 * 端到端的 HTTP 401 断言由真实接口验证（curl）承担。
 */
const ADMIN: Session = { userId: '', role: 'admin', expiresAt: 0 };
const SITE = process.env.NEXT_PUBLIC_SITE_URL ?? 'http://localhost:3000';

function makePost(headers: Record<string, string> = {}): Request {
  return new Request('http://localhost:3000/api/admin/posts', {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify({ title: '守卫测试', content: '正文' }),
  });
}

beforeAll(async () => {
  const passwordHash = await hashPassword('Guard-Integration-2026');
  const admin = await prisma.user.create({
    data: {
      email: 'guard-it@example.com',
      passwordHash,
      displayName: '守卫测试管理员',
      role: 'admin',
    },
    select: { id: true },
  });
  ADMIN.userId = admin.id;
});

afterAll(async () => {
  await prisma.category.deleteMany({ where: { name: { startsWith: 'guard-it-' } } });
  await prisma.tag.deleteMany({ where: { name: { startsWith: 'guard-it-' } } });
  await prisma.auditLog.deleteMany({ where: { userId: ADMIN.userId } });
  await prisma.user.deleteMany({ where: { id: ADMIN.userId } });
  await prisma.$disconnect();
});

describe('未登录调用写接口被拒', () => {
  it('没有 Cookie 头时解析不出会话', async () => {
    expect(await getSessionFromCookieHeader(null)).toBeNull();
    expect(await getSessionFromCookieHeader('')).toBeNull();
  });

  it('只带无关 Cookie 时解析不出会话', async () => {
    expect(await getSessionFromCookieHeader('foo=bar; baz=qux')).toBeNull();
  });

  it('伪造/损坏的 access token 解析不出会话', async () => {
    expect(await getSessionFromCookieHeader(`${ACCESS_COOKIE}=not-a-jwt`)).toBeNull();
    expect(
      await getSessionFromCookieHeader(`${ACCESS_COOKIE}=eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ4In0.bad`),
    ).toBeNull();
  });

  it('有效 access token 能解析出会话（说明拒绝不是「一律拒绝」）', async () => {
    const token = await signAccessToken({ userId: ADMIN.userId, role: 'admin' });
    const session = await getSessionFromCookieHeader(`${ACCESS_COOKIE}=${token}`);
    expect(session).toMatchObject({ userId: ADMIN.userId, role: 'admin' });
  });
});

describe('CSRF 守卫', () => {
  it('缺少 csrf 双提交时报 403', () => {
    expect(() => assertCsrf(makePost())).toThrowError(
      expect.objectContaining({ code: 'FORBIDDEN', status: 403 }),
    );
  });

  it('Cookie 与 Header 不一致时报 403', () => {
    expect(() =>
      assertCsrf(
        makePost({
          cookie: `${CSRF_COOKIE}=aaa`,
          'x-csrf-token': 'bbb',
          origin: SITE,
        }),
      ),
    ).toThrowError(expect.objectContaining({ code: 'FORBIDDEN' }));
  });

  it('跨站 Origin 时报「请求来源不合法」', () => {
    expect(() =>
      assertCsrf(
        makePost({
          cookie: `${CSRF_COOKIE}=same`,
          'x-csrf-token': 'same',
          origin: 'https://evil.example.com',
        }),
      ),
    ).toThrowError(expect.objectContaining({ message: '请求来源不合法' }));
  });

  it('同源 + 双提交一致时放行', () => {
    expect(() =>
      assertCsrf(
        makePost({
          cookie: `${CSRF_COOKIE}=same`,
          'x-csrf-token': 'same',
          origin: SITE,
        }),
      ),
    ).not.toThrow();
  });
});

describe('写操作的角色收窄', () => {
  it('分类创建只允许 admin（服务层再次断言，不依赖前端）', async () => {
    const author: Session = { userId: ADMIN.userId, role: 'author', expiresAt: 0 };
    await expect(createCategory({ name: 'guard-it-越权分类', sortOrder: 0 }, author)).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });
    await expect(createTag({ name: 'guard-it-作者可建标签' }, author)).resolves.toMatchObject({
      name: 'guard-it-作者可建标签',
    });
  });
});