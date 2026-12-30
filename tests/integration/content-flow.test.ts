import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { prisma } from '@/lib/prisma';
import { hashPassword } from '@/server/auth/password';
import type { Session } from '@/server/auth/session';
import type { PostCreateInput } from '@/server/content/schemas';
import {
  changePostStatus,
  createPost,
  getPublicPostBySlug,
  listAdminPosts,
  listPostRevisions,
  listPublicPosts,
  softDeletePost,
  updatePost,
} from '@/server/services/post.service';

/**
 * 文章内容体系集成测试：真实 PostgreSQL（scroll_ink_test）。
 *
 * 覆盖「创建 → 发布 → 前台可见 → 更新产生修订 → 下架 → 软删除」整条链路，
 * 以及状态机非法流转、slug 变更留重定向这两条容易回归的规则。
 *
 * 隔离方式：专用测试账号 + 唯一 slug 前缀，结束前把自己造的数据删干净
 * （审计日志按 userId 删，不会误动开发库里已有的记录）。
 */
const TEST_EMAIL = 'content-it@example.com';
const TEST_PASSWORD = 'Content-Integration-2026';
const PREFIX = `ci-${Date.now().toString(36)}`;

const SESSION: Session = { userId: '', role: 'admin', expiresAt: 0 };

/** 基础入参：只写必填字段，其余交给 service 的默认行为 */
function baseInput(title: string, content: string): PostCreateInput {
  return { title, content, status: 'draft', isPinned: false, allowComment: true };
}

beforeAll(async () => {
  const passwordHash = await hashPassword(TEST_PASSWORD);
  const user = await prisma.user.create({
    data: { email: TEST_EMAIL, passwordHash, displayName: '内容集成测试', role: 'admin' },
    select: { id: true },
  });
  SESSION.userId = user.id;
});

afterAll(async () => {
  const posts = await prisma.post.findMany({
    where: { authorId: SESSION.userId },
    select: { id: true },
  });
  const postIds = posts.map((post) => post.id);

  if (postIds.length > 0) {
    await prisma.postTag.deleteMany({ where: { postId: { in: postIds } } });
    await prisma.postRevision.deleteMany({ where: { postId: { in: postIds } } });
    await prisma.post.deleteMany({ where: { id: { in: postIds } } });
  }

  await prisma.redirect.deleteMany({ where: { fromPath: { startsWith: `/posts/${PREFIX}` } } });
  await prisma.auditLog.deleteMany({ where: { userId: SESSION.userId } });
  await prisma.user.deleteMany({ where: { id: SESSION.userId } });
  await prisma.$disconnect();
});

describe('文章生命周期', () => {
  let postId = '';

  it('创建为草稿，草稿在前台不可见', async () => {
    const created = await createPost(baseInput(`${PREFIX} 草稿文章`, '# 草稿\n\n还没发布的内容'), SESSION);
    postId = created.id;

    expect(created.status).toBe('draft');
    expect(created.slug).toContain('草稿文章');

    await expect(getPublicPostBySlug(created.slug)).rejects.toMatchObject({ code: 'NOT_FOUND' });

    const publicList = await listPublicPosts({ page: 1, pageSize: 50, sort: '-publishedAt' });
    expect(publicList.items.some((item) => item.id === postId)).toBe(false);
  });

  it('草稿出现在后台列表里（后台不做可见性过滤）', async () => {
    const result = await listAdminPosts({ page: 1, pageSize: 100, sort: '-updatedAt' }, SESSION);
    const found = result.items.find((item) => item.id === postId);
    expect(found).toBeDefined();
    expect(found?.status).toBe('draft');
  });

  it('发布后前台可见，publishedAt 被写入', async () => {
    const published = await changePostStatus(postId, { status: 'published' }, SESSION);
    expect(published.status).toBe('published');
    expect(published.publishedAt).not.toBeNull();

    const detail = await getPublicPostBySlug(published.slug);
    expect(detail.id).toBe(postId);
    expect(detail.contentHtml).toContain('<h1');
  });

  it('更新正文写入一条修订，且修订内容是被覆盖前的旧版本', async () => {
    const before = await prisma.postRevision.count({ where: { postId } });
    const updated = await updatePost(postId, { content: '# 草稿\n\n已经改过的内容' }, SESSION);
    expect(updated.id).toBe(postId);

    const after = await prisma.postRevision.count({ where: { postId } });
    expect(after).toBe(before + 1);

    const revisions = await listPostRevisions(postId, { page: 1, pageSize: 10 }, SESSION);
    const latest = revisions.items[0];
    expect(latest).toBeDefined();
    expect(latest?.editor?.id).toBe(SESSION.userId);

    const snapshot = await prisma.postRevision.findFirst({
      where: { id: latest?.id },
      select: { content: true },
    });
    expect(snapshot?.content).toContain('还没发布的内容');
  });

  it('只改标题不产生新修订（避免无改动保存灌满修订表）', async () => {
    const before = await prisma.postRevision.count({ where: { postId } });
    await updatePost(postId, { title: `${PREFIX} 改过标题的文章` }, SESSION);
    const after = await prisma.postRevision.count({ where: { postId } });
    expect(after).toBe(before);
  });

  it('正文内容与库里一致时也不产生修订', async () => {
    const current = await prisma.post.findUniqueOrThrow({ where: { id: postId }, select: { content: true } });
    const before = await prisma.postRevision.count({ where: { postId } });
    await updatePost(postId, { content: current.content }, SESSION);
    expect(await prisma.postRevision.count({ where: { postId } })).toBe(before);
  });

  it('归档后前台再次不可见', async () => {
    const archived = await changePostStatus(postId, { status: 'archived' }, SESSION);
    expect(archived.status).toBe('archived');
    expect(archived.publishedAt).toBeNull();
    await expect(getPublicPostBySlug(archived.slug)).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('软删除后后台列表也不再出现', async () => {
    const deleted = await softDeletePost(postId, SESSION);
    expect(deleted.deletedAt).not.toBeNull();

    const result = await listAdminPosts({ page: 1, pageSize: 100, sort: '-updatedAt' }, SESSION);
    expect(result.items.some((item) => item.id === postId)).toBe(false);
  });
});

describe('状态机非法流转', () => {
  let postId = '';

  beforeAll(async () => {
    const created = await createPost(baseInput(`${PREFIX} 状态机文章`, '正文'), SESSION);
    postId = created.id;
  });

  it('草稿不能直接归档（409 INVALID_TRANSITION）', async () => {
    await expect(changePostStatus(postId, { status: 'archived' }, SESSION)).rejects.toMatchObject({
      code: 'INVALID_TRANSITION',
      status: 409,
    });
  });

  it('定时发布必须给未来时间', async () => {
    await expect(changePostStatus(postId, { status: 'scheduled' }, SESSION)).rejects.toMatchObject({
      code: 'VALIDATION_ERROR',
    });
    await expect(
      changePostStatus(postId, { status: 'scheduled', publishedAt: '2020-01-01T00:00:00.000Z' }, SESSION),
    ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
  });

  it('定时发布给未来时间可以成功', async () => {
    const future = new Date(Date.now() + 86400_000).toISOString();
    const scheduled = await changePostStatus(postId, { status: 'scheduled', publishedAt: future }, SESSION);
    expect(scheduled.status).toBe('scheduled');
  });

  it('归档后不能直接发布，必须先回草稿', async () => {
    await changePostStatus(postId, { status: 'draft' }, SESSION);
    await changePostStatus(postId, { status: 'published' }, SESSION);
    await changePostStatus(postId, { status: 'archived' }, SESSION);

    await expect(changePostStatus(postId, { status: 'published' }, SESSION)).rejects.toMatchObject({
      code: 'INVALID_TRANSITION',
    });
    await expect(changePostStatus(postId, { status: 'draft' }, SESSION)).resolves.toMatchObject({
      status: 'draft',
    });
  });
});

describe('slug 与重定向', () => {
  it('已发布文章改 slug 会写入 301 重定向', async () => {
    const created = await createPost(baseInput(`${PREFIX} 重定向文章`, '正文'), SESSION);
    await changePostStatus(created.id, { status: 'published' }, SESSION);

    const newSlug = `${PREFIX}-redirect-new`;
    await updatePost(created.id, { slug: newSlug }, SESSION);

    const redirect = await prisma.redirect.findUnique({
      where: { fromPath: `/posts/${created.slug}` },
      select: { toPath: true, status: true },
    });
    expect(redirect?.toPath).toBe(`/posts/${newSlug}`);
    expect(redirect?.status).toBe(301);

    // 断言 slug 真的落库，而不是只写了重定向表（漏写 update 的 data.slug 时这里会失败）
    const row = await prisma.post.findUnique({ where: { id: created.id }, select: { slug: true } });
    expect(row?.slug).toBe(newSlug);
  });

  it('草稿手动改 slug 直接生效，且不产生重定向', async () => {
    const created = await createPost(baseInput(`${PREFIX} 草稿改 slug`, '正文'), SESSION);
    const manual = `${PREFIX}-draft-manual`;

    const updated = await updatePost(created.id, { slug: manual }, SESSION);
    expect(updated.slug).toBe(manual);

    const row = await prisma.post.findUnique({ where: { id: created.id }, select: { slug: true } });
    expect(row?.slug).toBe(manual);

    const redirect = await prisma.redirect.findUnique({ where: { fromPath: `/posts/${created.slug}` } });
    expect(redirect).toBeNull();
  });

  it('中文标题生成可读 slug，重复时自动加后缀', async () => {
    const first = await createPost(baseInput(`${PREFIX} 中文标题去重`, '正文'), SESSION);
    const second = await createPost(baseInput(`${PREFIX} 中文标题去重`, '正文'), SESSION);
    expect(first.slug).not.toBe(second.slug);
    expect(second.slug.endsWith('-2')).toBe(true);
  });

  it('手工指定的重复 slug 报 409，不静默改写', async () => {
    const created = await createPost(baseInput(`${PREFIX} 手工 slug 源`, '正文'), SESSION);
    await expect(
      createPost({ ...baseInput(`${PREFIX} 手工 slug 目标`, '正文'), slug: created.slug }, SESSION),
    ).rejects.toMatchObject({ code: 'CONFLICT' });
  });

  it('非法 slug 格式报 422', async () => {
    await expect(
      createPost({ ...baseInput(`${PREFIX} 非法 slug`, '正文'), slug: 'Bad Slug' }, SESSION),
    ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
  });
});

describe('分页在真实数据上的行为', () => {
  it('pageSize 生效且 meta 与总数一致', async () => {
    const first = await listPublicPosts({ page: 1, pageSize: 1, sort: '-publishedAt' });
    expect(first.items.length).toBeLessThanOrEqual(1);
    expect(first.meta.pageSize).toBe(1);
    expect(first.meta.total).toBeGreaterThanOrEqual(first.items.length);

    if (first.meta.total > 1) {
      const second = await listPublicPosts({ page: 2, pageSize: 1, sort: '-publishedAt' });
      expect(second.items[0]?.id).not.toBe(first.items[0]?.id);
    }
  });

  it('关键词筛选能命中标题', async () => {
    const result = await listPublicPosts({ page: 1, pageSize: 10, sort: '-publishedAt', q: '重定向文章' });
    expect(result.items.every((item) => item.title.includes('重定向文章'))).toBe(true);
  });
});