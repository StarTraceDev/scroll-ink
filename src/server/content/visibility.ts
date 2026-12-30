/**
 * 文章可见性（docs/04 §6 软删除、docs/06 §1.3 状态机）。
 *
 * 这一层存在的唯一目的：把「谁能看到哪篇文章」变成可复用的查询条件与纯判定，
 * 而不是散落在各个 route 里的 if。
 *
 * 硬规则（接口层强制，不依赖前端隐藏）：
 * - 前台（无需登录）：只有「已发布 + 发布时间已到 + 未软删除」的文章可见；
 *   草稿、定时未到点、归档、回收站里的文章一律 404（不是 403，避免泄露「存在但不可见」）；
 * - 后台：可见全部未软删除文章；`author` 角色只能看/改自己的文章，`admin` 不限。
 */

import type { PostStatus, Prisma } from '@prisma/client';

/** 前台可见的查询条件（未删除 + 已发布 + 已到发布时间） */
export function publicPostWhere(now: Date = new Date()): Prisma.PostWhereInput {
  return {
    deletedAt: null,
    status: 'published',
    publishedAt: { not: null, lte: now },
  };
}

/** 单篇文章是否对前台可见。列表用 where 过滤，详情用它做断言，两边口径必须一致 */
export function isPubliclyVisible(
  post: { status: PostStatus; publishedAt: Date | null; deletedAt: Date | null },
  now: Date = new Date(),
): boolean {
  if (post.deletedAt !== null) return false;
  if (post.status !== 'published') return false;
  if (post.publishedAt === null) return false;
  return post.publishedAt.getTime() <= now.getTime();
}

export type PublicPostFilter = {
  categorySlug?: string;
  tagSlug?: string;
  q?: string;
  now?: Date;
};

/** 关键词条件：标题 / 摘要命中优先，正文也搜（与 trgm 索引配合） */
function keywordWhere(q: string): Prisma.PostWhereInput {
  return {
    OR: [
      { title: { contains: q, mode: 'insensitive' } },
      { summary: { contains: q, mode: 'insensitive' } },
      { content: { contains: q, mode: 'insensitive' } },
    ],
  };
}

/** 组装前台列表的 where：可见性 + 分类 / 标签 / 关键词 */
export function buildPublicPostWhere(filter: PublicPostFilter = {}): Prisma.PostWhereInput {
  const where: Prisma.PostWhereInput = publicPostWhere(filter.now);

  if (filter.categorySlug) {
    // 分类被软删除时不参与前台筛选，历史文章仍然保留在库里
    where.category = { is: { slug: filter.categorySlug, deletedAt: null } };
  }

  if (filter.tagSlug) {
    where.tags = { some: { tag: { slug: filter.tagSlug, deletedAt: null } } };
  }

  if (filter.q) {
    const keyword = keywordWhere(filter.q);
    where.AND = [keyword];
  }

  return where;
}

export type AdminPostFilter = {
  status?: PostStatus | 'all';
  q?: string;
  categorySlug?: string;
  tagSlug?: string;
  /** author 角色只能看自己的：传 userId；admin 传 null 表示不限 */
  authorId?: string | null;
  /** 是否包含回收站（软删除）内容，默认不包含 */
  includeDeleted?: boolean;
};

/** 组装后台列表的 where */
export function buildAdminPostWhere(filter: AdminPostFilter = {}): Prisma.PostWhereInput {
  const where: Prisma.PostWhereInput = {};

  if (!filter.includeDeleted) where.deletedAt = null;
  if (filter.status && filter.status !== 'all') where.status = filter.status;
  if (filter.authorId) where.authorId = filter.authorId;
  if (filter.categorySlug) where.category = { is: { slug: filter.categorySlug } };
  if (filter.tagSlug) where.tags = { some: { tag: { slug: filter.tagSlug } } };
  if (filter.q) where.AND = [keywordWhere(filter.q)];

  return where;
}