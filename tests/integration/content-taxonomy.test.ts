import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { prisma } from '@/lib/prisma';
import { hashPassword } from '@/server/auth/password';
import type { Session } from '@/server/auth/session';
import type { PostCreateInput } from '@/server/content/schemas';
import { createPost, getPublicPostBySlug, softDeletePost, updatePost } from '@/server/services/post.service';
import {
  createCategory,
  createTag,
  deleteCategory,
  deleteTag,
  listCategories,
  updateCategory,
} from '@/server/services/taxonomy.service';

/**
 * 分类与标签集成测试：真实 PostgreSQL（scroll_ink_test）。
 *
 * 重点覆盖三件事：
 * 1. 文章与标签的多对多关联维护（含关联替换）；
 * 2. 被引用时删除返回 409 且带引用数量（不是静默软删除）；
 * 3. 角色隔离：author 改不了别人的文章。
 */
const PREFIX = `ctx-${Date.now().toString(36)}`;

const ADMIN: Session = { userId: '', role: 'admin', expiresAt: 0 };
const AUTHOR: Session = { userId: '', role: 'author', expiresAt: 0 };

function baseInput(title: string): PostCreateInput {
  return { title, content: '正文内容', status: 'draft', isPinned: false, allowComment: true };
}

beforeAll(async () => {
  const passwordHash = await hashPassword('Taxonomy-Integration-2026');
  const admin = await prisma.user.create({
    data: { email: 'taxonomy-admin-it@example.com', passwordHash, displayName: '分类测试管理员', role: 'admin' },
    select: { id: true },
  });
  const author = await prisma.user.create({
    data: { email: 'taxonomy-author-it@example.com', passwordHash, displayName: '分类测试作者', role: 'author' },
    select: { id: true },
  });
  ADMIN.userId = admin.id;
  AUTHOR.userId = author.id;
});

afterAll(async () => {
  const posts = await prisma.post.findMany({
    where: { authorId: { in: [ADMIN.userId, AUTHOR.userId] } },
    select: { id: true },
  });
  const postIds = posts.map((post) => post.id);

  if (postIds.length > 0) {
    await prisma.postTag.deleteMany({ where: { postId: { in: postIds } } });
    await prisma.postRevision.deleteMany({ where: { postId: { in: postIds } } });
    await prisma.post.deleteMany({ where: { id: { in: postIds } } });
  }

  await prisma.tag.deleteMany({ where: { name: { startsWith: PREFIX } } });
  await prisma.category.deleteMany({ where: { name: { startsWith: PREFIX } } });
  await prisma.auditLog.deleteMany({ where: { userId: { in: [ADMIN.userId, AUTHOR.userId] } } });
  await prisma.user.deleteMany({ where: { id: { in: [ADMIN.userId, AUTHOR.userId] } } });
  await prisma.$disconnect();
});

describe('分类与标签 CRUD', () => {
  it('创建分类：name 唯一，slug 自动生成', async () => {
    const category = await createCategory({ name: `${PREFIX} 技术`, sortOrder: 1 }, ADMIN);
    expect(category.slug).toContain('技术');

    await expect(createCategory({ name: `${PREFIX} 技术`, sortOrder: 0 }, ADMIN)).rejects.toMatchObject({
      code: 'CONFLICT',
    });
  });

  it('创建标签：name 唯一', async () => {
    await createTag({ name: `${PREFIX}标签A` }, ADMIN);
    await expect(createTag({ name: `${PREFIX}标签A` }, ADMIN)).rejects.toMatchObject({ code: 'CONFLICT' });
  });

  it('更新分类名后 slug 保持稳定（除非显式指定）', async () => {
    const category = await createCategory({ name: `${PREFIX} 待改名`, sortOrder: 2 }, ADMIN);
    const renamed = await updateCategory(category.id, { name: `${PREFIX} 已改名` }, ADMIN);
    expect(renamed.name).toBe(`${PREFIX} 已改名`);
    expect(renamed.slug).toBe(category.slug);
  });

  it('手工指定 slug 生效，与已有 slug 重复时报 409', async () => {
    const category = await createCategory({ name: `${PREFIX} 手填`, sortOrder: 3 }, ADMIN);
    const custom = await updateCategory(category.id, { slug: `${PREFIX}-custom` }, ADMIN);
    expect(custom.slug).toBe(`${PREFIX}-custom`);

    const other = await createCategory({ name: `${PREFIX} 另一个`, sortOrder: 4 }, ADMIN);
    await expect(updateCategory(other.id, { slug: `${PREFIX}-custom` }, ADMIN)).rejects.toMatchObject({
      code: 'CONFLICT',
    });
  });

  it('分类列表带文章计数（后台统计全部未删除文章）', async () => {
    const list = await listCategories('admin');
    const target = list.find((item) => item.name === `${PREFIX} 技术`);
    expect(target).toBeDefined();
    expect(target?.postCount).toBeGreaterThanOrEqual(0);
  });
});

describe('文章与标签的多对多关联', () => {
  let postId = '';
  let tagA = '';
  let tagB = '';
  let categoryId = '';

  beforeAll(async () => {
    const tagARow = await createTag({ name: `${PREFIX}标签B` }, ADMIN);
    const tagBRow = await createTag({ name: `${PREFIX}标签C` }, ADMIN);
    tagA = tagARow.id;
    tagB = tagBRow.id;

    const list = await listCategories('admin');
    categoryId = list.find((item) => item.name === `${PREFIX} 技术`)?.id ?? '';
  });

  it('创建文章时同时挂分类与两个标签', async () => {
    const created = await createPost(
      { ...baseInput(`${PREFIX} 关联文章`), tagIds: [tagA, tagB], categoryId },
      ADMIN,
    );
    postId = created.id;

    const links = await prisma.postTag.count({ where: { postId } });
    expect(links).toBe(2);

    const post = await prisma.post.findUniqueOrThrow({ where: { id: postId }, select: { categoryId: true } });
    expect(post.categoryId).toBe(categoryId);
  });

  it('更新 tagIds 会整体替换关联（先清后建）', async () => {
    await updatePost(postId, { tagIds: [tagB] }, ADMIN);
    const links = await prisma.postTag.findMany({ where: { postId }, select: { tagId: true } });
    expect(links).toHaveLength(1);
    expect(links[0]?.tagId).toBe(tagB);
  });

  it('前台列表能读出标签与分类（摊平结构，不是中间表对象）', async () => {
    await prisma.post.update({
      where: { id: postId },
      data: { status: 'published', publishedAt: new Date(Date.now() - 60_000) },
    });

    const detail = await getPublicPostBySlug(
      (await prisma.post.findUniqueOrThrow({ where: { id: postId }, select: { slug: true } })).slug,
    );
    expect(detail.tags.map((tag) => tag.name)).toContain(`${PREFIX}标签C`);
    expect(detail.category?.name).toBe(`${PREFIX} 技术`);
  });

  it('标签被文章引用时删除返回 409 并带引用数量', async () => {
    await expect(deleteTag(tagB, ADMIN)).rejects.toMatchObject({
      code: 'CONFLICT',
      details: { postCount: 1 },
    });
  });

  it('分类下有文章时删除返回 409', async () => {
    await expect(deleteCategory(categoryId, ADMIN)).rejects.toMatchObject({
      code: 'CONFLICT',
    });
  });

  it('解除引用后可以真正删除标签', async () => {
    await updatePost(postId, { tagIds: [] }, ADMIN);
    await expect(deleteTag(tagB, ADMIN)).resolves.toMatchObject({ id: tagB });
    expect(await prisma.tag.count({ where: { id: tagB } })).toBe(0);
  });

  it('软删除文章后再删分类成功（引用已清）', async () => {
    await softDeletePost(postId, ADMIN);
    await expect(deleteCategory(categoryId, ADMIN)).resolves.toMatchObject({ id: categoryId });
  });
});

describe('角色隔离', () => {
  let adminPostId = '';

  beforeAll(async () => {
    const created = await createPost(baseInput(`${PREFIX} 管理员的文章`), ADMIN);
    adminPostId = created.id;
  });

  it('author 不能修改别人的文章（403）', async () => {
    await expect(updatePost(adminPostId, { title: `${PREFIX} 越权改名` }, AUTHOR)).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });
  });

  it('author 不能删除别人的文章（403）', async () => {
    await expect(softDeletePost(adminPostId, AUTHOR)).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });

  it('admin 可以改任意文章', async () => {
    await expect(
      updatePost(adminPostId, { title: `${PREFIX} 管理员改标题` }, ADMIN),
    ).resolves.toMatchObject({ id: adminPostId });
  });
});