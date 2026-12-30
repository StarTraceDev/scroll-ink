import { prisma } from '@/lib/prisma';
import { CONTENT_AUDIT_ACTIONS, writeAudit } from '@/server/auth/audit';
import type { Session } from '@/server/auth/session';
import type {
  CategoryCreateInput,
  CategoryUpdateInput,
  TagCreateInput,
  TagUpdateInput,
} from '@/server/content/schemas';
import { assertSlugAvailable, ensureUniqueSlug } from '@/server/content/slug';
import { Errors } from '@/server/http/errors';

/**
 * 分类与标签服务。
 *
 * 删除策略（有意为之，不是偷懒）：
 * - 被文章引用时 → 409 + 引用数量，要求先迁移。静默软删除会让「分类还在列表里、
 *   但文章已经挂不上」这种半截状态更难排查；
 * - 无引用时 → 物理删除。categories / tags 上的 deletedAt 字段保留给后续回收站功能，
 *   本模块不用它，因为 name 与 slug 都是唯一索引，软删除会让同名重建直接冲突
 *   （必须给旧记录改名才能腾出唯一键，代价远大于收益）。
 *
 * 计数口径：前台只统计「已发布 + 未删除」的文章，后台统计全部未删除文章。
 * Prisma 的关系计数不支持带条件的 count，所以这里取出关联再数长度；
 * 分类与标签的量级是个位数到几十个，不构成 N+1 风险。
 */

/**
 * 分类写的角色断言。
 *
 * Route 层已经用 guardWrite(['admin']) 拦过一次，这里刻意再断言一遍：
 * 服务层还会被 Server Action、脚本和未来新增的接口直接调用，
 * 把安全边界只押在路由层，等于任何一个漏加守卫的新入口都成了后门。
 */
function assertAdmin(session: Session): void {
  if (session.role !== 'admin') {
    throw Errors.forbidden('分类维护仅限管理员');
  }
}

export type TaxonomyItem = {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  sortOrder: number;
  postCount: number;
};

/** Category.posts 是 Post[] 关系，过滤条件直接用 PostWhereInput */
const PUBLIC_POST_WHERE = { deletedAt: null, status: 'published' as const };
const ANY_POST_WHERE = { deletedAt: null };
/** Tag.posts 是 PostTag[] 中间表，得通过 post 关系再过滤 */
const PUBLIC_LINK_WHERE = { post: { deletedAt: null, status: 'published' as const } };
const ANY_LINK_WHERE = { post: { deletedAt: null } };

/** 分类列表：前台只算已发布文章 */
export async function listCategories(scope: 'public' | 'admin'): Promise<TaxonomyItem[]> {
  const rows = await prisma.category.findMany({
    where: { deletedAt: null },
    orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
    select: {
      id: true,
      name: true,
      slug: true,
      description: true,
      sortOrder: true,
      posts: { where: scope === 'public' ? PUBLIC_POST_WHERE : ANY_POST_WHERE, select: { id: true } },
    },
  });

  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    slug: row.slug,
    description: row.description,
    sortOrder: row.sortOrder,
    postCount: row.posts.length,
  }));
}

/** 标签列表：按引用数量倒序（热门标签排前面） */
export async function listTags(scope: 'public' | 'admin'): Promise<Omit<TaxonomyItem, 'description' | 'sortOrder'>[]> {
  const rows = await prisma.tag.findMany({
    where: { deletedAt: null },
    orderBy: { name: 'asc' },
    select: {
      id: true,
      name: true,
      slug: true,
      posts: { where: scope === 'public' ? PUBLIC_LINK_WHERE : ANY_LINK_WHERE, select: { postId: true } },
    },
  });

  return rows
    .map((row) => ({ id: row.id, name: row.name, slug: row.slug, postCount: row.posts.length }))
    .sort((a, b) => b.postCount - a.postCount || a.name.localeCompare(b.name, 'zh-CN'));
}

/** 分类 slug 占用检查 */
function categorySlugExists(slug: string, excludeId?: string): Promise<boolean> {
  return prisma.category
    .findFirst({
      where: { slug, ...(excludeId ? { id: { not: excludeId } } : {}) },
      select: { id: true },
    })
    .then((row) => row !== null);
}

/** 标签 slug 占用检查 */
function tagSlugExists(slug: string, excludeId?: string): Promise<boolean> {
  return prisma.tag
    .findFirst({
      where: { slug, ...(excludeId ? { id: { not: excludeId } } : {}) },
      select: { id: true },
    })
    .then((row) => row !== null);
}

export async function createCategory(input: CategoryCreateInput, session: Session) {
  assertAdmin(session);
  const duplicated = await prisma.category.findFirst({
    where: { name: input.name, deletedAt: null },
    select: { id: true },
  });
  if (duplicated) throw Errors.conflict('分类名已存在');

  const slug = input.slug
    ? await assertSlugAvailable(input.slug, categorySlugExists)
    : await ensureUniqueSlug(input.name, categorySlugExists);

  const created = await prisma.category.create({
      data: {
      name: input.name,
      slug,
      description: input.description ?? null,
      sortOrder: input.sortOrder,
    },
    select: { id: true, name: true, slug: true, description: true, sortOrder: true },
  });

  await writeAudit({
    action: CONTENT_AUDIT_ACTIONS.categoryCreate,
    userId: session.userId,
    targetId: created.id,
    payload: { name: created.name, slug: created.slug },
  });

  return created;
}

export async function updateCategory(id: string, input: CategoryUpdateInput, session: Session) {
  assertAdmin(session);
  const current = await prisma.category.findFirst({
    where: { id, deletedAt: null },
    select: { id: true, name: true, slug: true },
  });
  if (!current) throw Errors.notFound('分类');

  if (input.name && input.name !== current.name) {
    const duplicated = await prisma.category.findFirst({
      where: { name: input.name, deletedAt: null, id: { not: id } },
      select: { id: true },
    });
    if (duplicated) throw Errors.conflict('分类名已存在');
  }

  let slug = current.slug;
  if (input.slug && input.slug !== current.slug) {
    slug = await assertSlugAvailable(input.slug, categorySlugExists, id);
  }

  const updated = await prisma.category.update({
    where: { id },
    data: {
      name: input.name === undefined ? current.name : input.name,
      // 手工指定 slug 时以校验后的值为准；未指定则沿用原值（改名不改 URL，避免历史链接失效）
      slug,
      description: input.description === undefined ? undefined : input.description || null,
      sortOrder: input.sortOrder,
    },
    select: { id: true, name: true, slug: true, description: true, sortOrder: true },
  });

  await writeAudit({
    action: CONTENT_AUDIT_ACTIONS.categoryUpdate,
    userId: session.userId,
    targetId: id,
    payload: { slug: updated.slug, fields: Object.keys(input) },
  });

  return updated;
}

export async function deleteCategory(id: string, session: Session) {
  assertAdmin(session);
  const current = await prisma.category.findFirst({
    where: { id, deletedAt: null },
    select: { id: true, name: true, slug: true },
  });
  if (!current) throw Errors.notFound('分类');

  const postCount = await prisma.post.count({ where: { categoryId: id, deletedAt: null } });
  if (postCount > 0) {
    throw Errors.conflict(`该分类下还有 ${postCount} 篇文章，请先迁移或改为「未分类」`, {
      postCount,
    });
  }

  await prisma.category.delete({ where: { id } });

  await writeAudit({
    action: CONTENT_AUDIT_ACTIONS.categoryDelete,
    userId: session.userId,
    targetId: id,
    payload: { name: current.name, slug: current.slug },
  });

  return { id, name: current.name };
}

export async function createTag(input: TagCreateInput, session: Session) {
  const duplicated = await prisma.tag.findFirst({
    where: { name: input.name, deletedAt: null },
    select: { id: true },
  });
  if (duplicated) throw Errors.conflict('标签名已存在');

  const slug = input.slug
    ? await assertSlugAvailable(input.slug, tagSlugExists)
    : await ensureUniqueSlug(input.name, tagSlugExists);

  const created = await prisma.tag.create({
    data: { name: input.name, slug },
    
    select: { id: true, name: true, slug: true },
  });

  await writeAudit({
    action: CONTENT_AUDIT_ACTIONS.tagCreate,
    userId: session.userId,
    targetId: created.id,
    payload: { name: created.name, slug: created.slug },
  });

  return created;
}

export async function updateTag(id: string, input: TagUpdateInput, session: Session) {
  const current = await prisma.tag.findFirst({
    where: { id, deletedAt: null },
    select: { id: true, name: true, slug: true },
  });
  if (!current) throw Errors.notFound('标签');

  if (input.name && input.name !== current.name) {
    const duplicated = await prisma.tag.findFirst({
      where: { name: input.name, deletedAt: null, id: { not: id } },
      select: { id: true },
    });
    if (duplicated) throw Errors.conflict('标签名已存在');
  }

  let slug = current.slug;
  if (input.slug && input.slug !== current.slug) {
    slug = await assertSlugAvailable(input.slug, tagSlugExists, id);
  }

  const updated = await prisma.tag.update({
    where: { id },
    data: {
      // 同上：slug 只在显式指定时才变，避免改名把已收录的标签页 URL 打散
      name: input.name === undefined ? current.name : input.name,
      slug,
    },
    select: { id: true, name: true, slug: true },
  });

  await writeAudit({
    action: CONTENT_AUDIT_ACTIONS.tagUpdate,
    userId: session.userId,
    targetId: id,
    payload: { slug: updated.slug, fields: Object.keys(input) },
  });

  return updated;
}

export async function deleteTag(id: string, session: Session) {
  const current = await prisma.tag.findFirst({
    where: { id, deletedAt: null },
    select: { id: true, name: true, slug: true },
  });
  if (!current) throw Errors.notFound('标签');

  const postCount = await prisma.postTag.count({
    where: { tagId: id, post: { deletedAt: null } },
  });
  if (postCount > 0) {
    throw Errors.conflict(`该标签还被 ${postCount} 篇文章引用，请先解除关联`, { postCount });
  }

  await prisma.tag.delete({ where: { id } });

  await writeAudit({
    action: CONTENT_AUDIT_ACTIONS.tagDelete,
    userId: session.userId,
    targetId: id,
    payload: { name: current.name, slug: current.slug },
  });

  return { id, name: current.name };
}
/**
 * 按 slug 取单个分类（前台分类页用）。
 *
 * 返回 null 而不是抛错，是刻意的：页面层要 `notFound()`，接口层要 404，
 * 两者对「不存在」的响应不同，让调用方各自决定比在这里固定一种更好。
 * 计数口径与 listCategories('public') 一致：只数已发布文章，避免页面上
 * 显示「12 篇」却只列得出 8 篇。
 */
export async function getPublicCategoryBySlug(slug: string): Promise<TaxonomyItem | null> {
  const row = await prisma.category.findFirst({
    where: { slug, deletedAt: null },
    select: {
      id: true,
      name: true,
      slug: true,
      description: true,
      sortOrder: true,
      posts: { where: PUBLIC_POST_WHERE, select: { id: true } },
    },
  });

  if (!row) return null;
  return {
    id: row.id,
    name: row.name,
    slug: row.slug,
    description: row.description,
    sortOrder: row.sortOrder,
    postCount: row.posts.length,
  };
}

/** 按 slug 取单个标签（前台标签页用），口径同 listTags('public') */
export async function getPublicTagBySlug(
  slug: string,
): Promise<Omit<TaxonomyItem, 'description' | 'sortOrder'> | null> {
  const row = await prisma.tag.findFirst({
    where: { slug, deletedAt: null },
    select: {
      id: true,
      name: true,
      slug: true,
      posts: { where: PUBLIC_LINK_WHERE, select: { postId: true } },
    },
  });

  if (!row) return null;
  return { id: row.id, name: row.name, slug: row.slug, postCount: row.posts.length };
}
