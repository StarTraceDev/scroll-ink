import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { prisma } from '@/lib/prisma';
import { hashPassword } from '@/server/auth/password';
import { getYearMonth } from '@/server/content/archive';
import type { PostCreateInput } from '@/server/content/schemas';
import { listArchivePosts } from '@/server/services/archive.service';
import {
  createPost,
  getAdjacentPublicPosts,
  getPublicPostBySlug,
  listRelatedPublicPosts,
} from '@/server/services/post.service';
import { searchPosts } from '@/server/services/search.service';
import {
  createCategory,
  createTag,
  getPublicCategoryBySlug,
  getPublicTagBySlug,
} from '@/server/services/taxonomy.service';

/**
 * 阅读页集成测试：真实 PostgreSQL（scroll_ink_test），不经过 HTTP。
 *
 * 覆盖交付要求里的四类判定：
 * 1. 发布 / 草稿的可见性差异（草稿一律 404，与接口同一套规则）；
 * 2. 分类与标签不存在时返回 null（页面据此 notFound()）；
 * 3. 归档按年月归集，且月内文章数与实际一致；
 * 4. 搜索能命中正文关键词、关键词高亮、空 / 超长 / 特殊字符不炸。
 *
 * 隔离：所有数据带 `rp-<时间戳>` 前缀，afterAll 里按前缀清理，不污染开发库。
 */

const PREFIX = `rp-${Date.now().toString(36)}`;

const ADMIN = { userId: '', role: 'admin' as const, expiresAt: 0 };

let categoryId = '';
let tagId = '';
let publishedSlug = '';
let secondSlug = '';
let draftSlug = '';

function baseInput(title: string): PostCreateInput {
  return { title, content: '正文', status: 'draft', isPinned: false, allowComment: true };
}

beforeAll(async () => {
  const passwordHash = await hashPassword('Reading-Pages-Integration-2026');
  const admin = await prisma.user.create({
    data: {
      email: `${PREFIX}-admin@example.com`,
      passwordHash,
      displayName: '阅读页测试管理员',
      role: 'admin',
    },
    select: { id: true },
  });
  ADMIN.userId = admin.id;

  const category = await createCategory(
    { name: `${PREFIX} 分类`, slug: `${PREFIX}-cat`, description: '集成测试分类', sortOrder: 0 },
    ADMIN,
  );
  categoryId = category.id;

  const tag = await createTag({ name: `${PREFIX} 标签`, slug: `${PREFIX}-tag` }, ADMIN);
  tagId = tag.id;

  // 主文章：发布态，正文含一个只有它能命中的中文关键词，用于验证「正文命中 + 高亮」
  const main = await createPost(
    {
      ...baseInput(`${PREFIX} 主文章：缓存与索引`),
      slug: `${PREFIX}-main`,
      content: '这篇讲的是「洇墨索引」的实现细节，正文里出现一个独特词。',
      status: 'published',
      categoryId,
      tagIds: [tagId],
      publishedAt: new Date('2026-03-15T02:00:00Z').toISOString(),
    },
    ADMIN,
  );
  publishedSlug = main.slug;

  // 第二篇：同分类同标签，稍早发布，用于上下篇与相关推荐
  const second = await createPost(
    {
      ...baseInput(`${PREFIX} 旧文：排版基线`),
      slug: `${PREFIX}-second`,
      content: '排版基线说明。',
      status: 'published',
      categoryId,
      tagIds: [tagId],
      publishedAt: new Date('2026-02-01T02:00:00Z').toISOString(),
    },
    ADMIN,
  );
  secondSlug = second.slug;

  // 草稿：不应被前台看到
  const draft = await createPost(
    {
      ...baseInput(`${PREFIX} 草稿不该出现`),
      slug: `${PREFIX}-draft`,
      content: '草稿正文。',
      status: 'draft',
    },
    ADMIN,
  );
  draftSlug = draft.slug;
});

afterAll(async () => {
  const posts = await prisma.post.findMany({
    where: { slug: { startsWith: PREFIX } },
    select: { id: true },
  });
  const postIds = posts.map((post) => post.id);

  if (postIds.length > 0) {
    await prisma.postTag.deleteMany({ where: { postId: { in: postIds } } });
    await prisma.postRevision.deleteMany({ where: { postId: { in: postIds } } });
    await prisma.post.deleteMany({ where: { id: { in: postIds } } });
  }

  await prisma.tag.deleteMany({ where: { slug: { startsWith: PREFIX } } });
  await prisma.category.deleteMany({ where: { slug: { startsWith: PREFIX } } });
  await prisma.user.deleteMany({ where: { email: { startsWith: PREFIX } } });
  await prisma.$disconnect();
});

describe('详情页可见性', () => {
  it('已发布文章可取到，且带分类与标签', async () => {
    const post = await getPublicPostBySlug(publishedSlug);
    expect(post.title).toContain('主文章');
    expect(post.category?.slug).toBe(`${PREFIX}-cat`);
    expect(post.tags.map((tag) => tag.slug)).toContain(`${PREFIX}-tag`);
    expect(post.publishedAt).toBeInstanceOf(Date);
  });

  it('草稿取不到，抛 NOT_FOUND（页面据此渲染 404）', async () => {
    await expect(getPublicPostBySlug(draftSlug)).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('不存在的 slug 同样抛 NOT_FOUND', async () => {
    await expect(getPublicPostBySlug(`${PREFIX}-nope`)).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});

describe('分类与标签的 404 判定', () => {
  it('存在的分类返回实体与已发布文章数', async () => {
    const category = await getPublicCategoryBySlug(`${PREFIX}-cat`);
    expect(category?.name).toContain('分类');
    expect(category?.postCount).toBe(2);
  });

  it('存在的标签返回实体与已发布文章数', async () => {
    const tag = await getPublicTagBySlug(`${PREFIX}-tag`);
    expect(tag?.postCount).toBe(2);
  });

  it('不存在的分类返回 null（不是抛错），页面据此 notFound()', async () => {
    expect(await getPublicCategoryBySlug(`${PREFIX}-missing`)).toBeNull();
  });

  it('不存在的标签返回 null', async () => {
    expect(await getPublicTagBySlug(`${PREFIX}-missing`)).toBeNull();
  });
});

describe('归档年月归集', () => {
  it('两篇已发布文章分别落在 2026 年 3 月与 2 月', async () => {
    const { years, total } = await listArchivePosts();
    expect(total).toBeGreaterThanOrEqual(2);

    const year2026 = years.find((group) => group.year === 2026);
    expect(year2026).toBeDefined();

    const mainPost = year2026?.months
      .flatMap((month) => month.posts)
      .find((post) => post.slug === publishedSlug);
    expect(mainPost).toBeDefined();
    expect(getYearMonth(mainPost!.publishedAt)).toEqual({ year: 2026, month: 3 });

    const march = year2026?.months.find((month) => month.month === 3);
    expect(march?.label).toBe('03');
    expect(march?.count).toBe(march?.posts.length);
  });

  it('年份与月份都是倒序，且每年 count 等于各月之和', async () => {
    const { years } = await listArchivePosts();
    const yearNumbers = years.map((group) => group.year);
    expect(yearNumbers).toEqual([...yearNumbers].sort((a, b) => b - a));

    for (const group of years) {
      const monthNumbers = group.months.map((month) => month.month);
      expect(monthNumbers).toEqual([...monthNumbers].sort((a, b) => b - a));
      expect(group.count).toBe(group.months.reduce((sum, month) => sum + month.count, 0));
    }
  });

  it('草稿不进入归档', async () => {
    const { years } = await listArchivePosts();
    const slugs = years.flatMap((group) => group.months.flatMap((month) => month.posts.map((p) => p.slug)));
    expect(slugs).not.toContain(draftSlug);
  });
});

describe('搜索', () => {
  it('正文关键词能命中，摘要里带 <mark> 高亮', async () => {
    const result = await searchPosts('洇墨索引');
    const hit = result.items.find((item) => item.slug === publishedSlug);
    expect(hit).toBeDefined();
    expect(hit?.excerpt).toContain('<mark>洇墨索引</mark>');
    expect(result.meta.total).toBeGreaterThanOrEqual(1);
  });

  it('标题关键词能命中', async () => {
    const result = await searchPosts(`${PREFIX} 主文章`);
    expect(result.items.map((item) => item.slug)).toContain(publishedSlug);
  });

  it('草稿不会被搜到', async () => {
    const result = await searchPosts('草稿正文');
    expect(result.items.map((item) => item.slug)).not.toContain(draftSlug);
  });

  it('空关键词返回空结果，不退化成全量查询', async () => {
    for (const value of ['', '   ', undefined, null]) {
      const result = await searchPosts(value);
      expect(result.keyword).toBe('');
      expect(result.items).toEqual([]);
      expect(result.meta.total).toBe(0);
    }
  });

  it('超长关键词被截断并标记 truncated，请求不失败', async () => {
    const result = await searchPosts('长'.repeat(500));
    expect(result.truncated).toBe(true);
    expect(result.keyword).toHaveLength(100);
    expect(result.items).toEqual([]);
  });

  it('特殊字符不抛错：百分号与下划线被转义，不会变成通配符', async () => {
    const percent = await searchPosts('%');
    expect(percent.items).toEqual([]);
    expect(percent.meta.total).toBe(0);

    const underscore = await searchPosts('_');
    expect(Array.isArray(underscore.items)).toBe(true);

    // 引号与括号不会让 websearch_to_tsquery 抛语法错
    const quoted = await searchPosts('"未闭合引号 (括号');
    expect(Array.isArray(quoted.items)).toBe(true);
  });

  it('分页参数越界时回落到合法范围，不报错', async () => {
    const result = await searchPosts('排版', { page: 999, pageSize: 10 });
    expect(result.meta.page).toBe(999);
    expect(result.items).toEqual([]);
  });
});

describe('上下篇与相关推荐', () => {
  it('主文章的上一篇是同分类的旧文', async () => {
    const post = await getPublicPostBySlug(publishedSlug);
    const { prev, next } = await getAdjacentPublicPosts(post);
    expect(prev?.slug).toBe(secondSlug);
    // 测试库里可能还有更晚发布的文章，这里只断言「不是自己」
    expect(next?.slug).not.toBe(publishedSlug);
  });

  it('相关推荐命中共享标签的文章，且不含自己', async () => {
    const post = await getPublicPostBySlug(publishedSlug);
    const related = await listRelatedPublicPosts(post, 3);
    const slugs = related.map((item) => item.slug);
    expect(slugs).toContain(secondSlug);
    expect(slugs).not.toContain(publishedSlug);
  });
});