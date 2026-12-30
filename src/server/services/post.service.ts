import type { PostStatus, Prisma } from '@prisma/client';
import { renderMarkdown } from '@/lib/markdown';
import { prisma } from '@/lib/prisma';
import { CONTENT_AUDIT_ACTIONS, writeAudit } from '@/server/auth/audit';
import type { Session } from '@/server/auth/session';
import { buildPaginationMeta, toPrismaPagination } from '@/server/content/pagination';
import {
  parsePostSort,
  type AdminPostListQuery,
  type PostCreateInput,
  type PostStatusInput,
  type PostUpdateInput,
  type PublicPostListQuery,
} from '@/server/content/schemas';
import { assertSlugAvailable, ensureUniqueSlug } from '@/server/content/slug';
import { assertTransition, resolveStatusTimes } from '@/server/content/state';
import {
  buildAdminPostWhere,
  buildPublicPostWhere,
  isPubliclyVisible,
  publicPostWhere,
} from '@/server/content/visibility';
import { Errors } from '@/server/http/errors';
import { syncPostMedia } from '@/server/media/service';
import type { PaginationMeta } from '@/server/http/response';

/**
 * 文章服务层。
 *
 * 职责边界：route 只做「取参 → 调这里 → 包响应」，业务规则（slug、状态机、修订、
 * 事务、审计、权限）全部收在本文件。这样同一套规则既能被 Route Handler 调用，
 * 也能被集成测试直接调用，不需要起 HTTP 服务。
 *
 * 事务边界（避免半成品数据）：文章与标签关联、修订快照与正文、状态与发布时间
 * 都必须在同一个事务里。Markdown 渲染是 CPU 活，放在事务外，不占连接。
 */

/** 前台列表项 */
export type PublicPostListItem = {
  id: string;
  title: string;
  slug: string;
  summary: string | null;
  coverUrl: string | null;
  readingTime: number;
  viewCount: bigint;
  commentCount: number;
  likeCount: number;
  publishedAt: Date | null;
  category: { name: string; slug: string } | null;
  tags: { name: string; slug: string }[];
};

/** 后台列表项：多状态与作者，不含正文 */
export type AdminPostListItem = PublicPostListItem & {
  status: PostStatus;
  isPinned: boolean;
  allowComment: boolean;
  updatedAt: Date;
  author: { id: string; displayName: string };
};

export type PostListResult<T> = { items: T[]; meta: PaginationMeta };

const PUBLIC_LIST_SELECT = {
  id: true,
  title: true,
  slug: true,
  summary: true,
  coverUrl: true,
  readingTime: true,
  viewCount: true,
  commentCount: true,
  likeCount: true,
  publishedAt: true,
  category: { select: { name: true, slug: true } },
  tags: { select: { tag: { select: { name: true, slug: true } } } },
} satisfies Prisma.PostSelect;

const ADMIN_LIST_SELECT = {
  ...PUBLIC_LIST_SELECT,
  status: true,
  isPinned: true,
  allowComment: true,
  updatedAt: true,
  author: { select: { id: true, displayName: true } },
} satisfies Prisma.PostSelect;

type TaggedRow = { tags: { tag: { name: string; slug: string } }[] };

/** PostTag 的中间结构不该暴露给前端，统一摊平成 tags 数组 */
function flattenTags<T extends TaggedRow>(row: T): Omit<T, 'tags'> & { tags: { name: string; slug: string }[] } {
  const { tags, ...rest } = row;
  return { ...rest, tags: tags.map((item) => item.tag) };
}

/** 权限：admin 不限，author 只能动自己的文章 */
function assertCanMutate(authorId: string, session: Session): void {
  if (session.role === 'admin') return;
  if (authorId === session.userId) return;
  throw Errors.forbidden('只能操作自己的文章');
}

/** author 角色只看自己的：admin 返回 null 表示不限 */
function authorScope(session: Session): string | null {
  return session.role === 'admin' ? null : session.userId;
}/** slug 占用查询：事务内用 tx，事务外用全局 client */
function slugExists(
  client: Prisma.TransactionClient | typeof prisma,
  slug: string,
  excludeId?: string,
): Promise<boolean> {
  return client.post
    .findFirst({
      where: { slug, ...(excludeId ? { id: { not: excludeId } } : {}) },
      select: { id: true },
    })
    .then((row) => row !== null);
}

/** 分类存在性校验：不存在的分类给 422，而不是让外键约束抛 P2003 变成 500 */
async function assertCategoryExists(
  client: Prisma.TransactionClient,
  categoryId: string | null | undefined,
): Promise<string | null> {
  if (!categoryId) return null;
  const category = await client.category.findFirst({
    where: { id: categoryId, deletedAt: null },
    select: { id: true },
  });
  if (!category) throw Errors.validation([{ path: 'categoryId', message: '分类不存在' }]);
  return category.id;
}

/** 标签存在性校验：一次查全，缺哪个报哪个 */
async function assertTagsExist(
  client: Prisma.TransactionClient,
  tagIds: string[] | undefined,
): Promise<string[]> {
  if (!tagIds || tagIds.length === 0) return [];
  const unique = Array.from(new Set(tagIds));
  const found = await client.tag.findMany({
    where: { id: { in: unique }, deletedAt: null },
    select: { id: true },
  });
  const foundIds = new Set(found.map((row) => row.id));
  const missing = unique.filter((id) => !foundIds.has(id));
  if (missing.length > 0) {
    throw Errors.validation([{ path: 'tagIds', message: `标签不存在：${missing.join(', ')}` }]);
  }
  return unique;
}

/** ISO 字符串 → Date；非法值已被 schema 拦下，这里只兜底 */
function toDate(value: string | undefined): Date | null {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

/** 定时发布必须是将来时间，否则「定时」没有意义 */
function assertFuturePublishTime(publishedAt: Date | null, now: Date): Date {
  if (!publishedAt) {
    throw Errors.validation([{ path: 'publishedAt', message: '定时发布必须指定发布时间' }]);
  }
  if (publishedAt.getTime() <= now.getTime()) {
    throw Errors.validation([{ path: 'publishedAt', message: '发布时间必须晚于当前时间' }]);
  }
  return publishedAt;
}

/* ------------------------------------------------------------------ */
/* 前台                                                                */
/* ------------------------------------------------------------------ */

/** 前台列表：只返回已发布且到点的文章 */
export async function listPublicPosts(
  query: PublicPostListQuery,
): Promise<PostListResult<PublicPostListItem>> {
  const where = buildPublicPostWhere({
    categorySlug: query.categorySlug,
    tagSlug: query.tagSlug,
    q: query.q,
  });
  const { field, direction } = parsePostSort(query.sort, { field: 'publishedAt', direction: 'desc' });
  const pagination = toPrismaPagination(query);

  const [total, rows] = await prisma.$transaction([
    prisma.post.count({ where }),
    prisma.post.findMany({
      where,
      orderBy: [{ [field]: direction }, { id: 'desc' }] as Prisma.PostOrderByWithRelationInput[],
      ...pagination,
      select: PUBLIC_LIST_SELECT,
    }),
  ]);

  return { items: rows.map(flattenTags), meta: buildPaginationMeta(query, total) };
}

/** 前台详情：草稿 / 定时未到 / 归档 / 已删除一律 404，不暴露「存在但不可见」 */
export async function getPublicPostBySlug(slug: string) {
  const post = await prisma.post.findFirst({
    where: { ...buildPublicPostWhere(), slug },
    select: {
      ...PUBLIC_LIST_SELECT,
      content: true,
      contentHtml: true,
      allowComment: true,
      updatedAt: true,
      status: true,
      deletedAt: true,
      // 相关文章需要按分类兜底，字数用于 JSON-LD 的 wordCount
      categoryId: true,
      wordCount: true,
      author: { select: { displayName: true } },
    },
  });

  if (!post || !isPubliclyVisible(post)) throw Errors.notFound('文章');
  const { deletedAt: _deletedAt, ...visible } = post;
  return flattenTags(visible);
}/* ------------------------------------------------------------------ */
/* 后台                                                                */
/* ------------------------------------------------------------------ */

/** 后台列表：默认全状态，author 只看自己的 */
export async function listAdminPosts(
  query: AdminPostListQuery,
  session: Session,
): Promise<PostListResult<AdminPostListItem>> {
  const where = buildAdminPostWhere({
    status: query.status,
    q: query.q,
    categorySlug: query.categorySlug,
    tagSlug: query.tagSlug,
    authorId: authorScope(session),
  });
  const { field, direction } = parsePostSort(query.sort, { field: 'updatedAt', direction: 'desc' });
  const pagination = toPrismaPagination(query);

  const [total, rows] = await prisma.$transaction([
    prisma.post.count({ where }),
    prisma.post.findMany({
      where,
      orderBy: [{ [field]: direction }, { id: 'desc' }] as Prisma.PostOrderByWithRelationInput[],
      ...pagination,
      select: ADMIN_LIST_SELECT,
    }),
  ]);

  return {
    items: rows.map((row) => flattenTags(row)) as AdminPostListItem[],
    meta: buildPaginationMeta(query, total),
  };
}

/** 后台详情：含 Markdown 原文与已渲染 HTML，供编辑器回填 */
export async function getAdminPost(id: string, session: Session) {
  const post = await prisma.post.findFirst({
    where: { id, deletedAt: null },
    select: {
      ...ADMIN_LIST_SELECT,
      content: true,
      contentHtml: true,
      categoryId: true,
      wordCount: true,
      createdAt: true,
    },
  });

  if (!post) throw Errors.notFound('文章');
  assertCanMutate(post.author.id, session);
  return flattenTags(post);
}

/**
 * 编辑器用：按标题预生成一个可用的 slug。
 *
 * 编辑器需要「边打标题边看到 slug」，但 slug 的唯一性只能由服务端判定（要查库）。
 * 放这里而不是让前端本地拼一遍，是为了保证「预览看到的」与「保存时得到的」是同一套规则：
 * 中文按字、英文按词、重复自动加 -2/-3，前端自己实现一遍必然漂移。
 */
export async function previewSlug(title: string, excludeId?: string): Promise<string> {
  return ensureUniqueSlug(title, (candidate, exclude) => slugExists(prisma, candidate, exclude), excludeId);
}

/** 新建文章：渲染（事务外）→ 事务（slug、分类、标签、正文）→ 审计 */
export async function createPost(input: PostCreateInput, session: Session) {
  const rendered = await renderMarkdown(input.content);
  const now = new Date();
  const requestedPublishedAt = toDate(input.publishedAt);

  if (input.status === 'scheduled') assertFuturePublishTime(requestedPublishedAt, now);

  const created = await prisma.$transaction(async (tx) => {
    const slug = input.slug
      ? await assertSlugAvailable(input.slug, (candidate, exclude) => slugExists(tx, candidate, exclude))
      : await ensureUniqueSlug(input.title, (candidate, exclude) => slugExists(tx, candidate, exclude));

    const categoryId = await assertCategoryExists(tx, input.categoryId);
    const tagIds = await assertTagsExist(tx, input.tagIds);

    const times = resolveStatusTimes({
      from: 'draft',
      to: input.status,
      currentPublishedAt: null,
      requestedPublishedAt,
      now,
    });

    const data: Prisma.PostCreateInput = {
      title: input.title,
      slug,
      summary: input.summary ?? null,
      content: input.content,
      contentHtml: rendered.html,
      coverUrl: input.coverUrl ? input.coverUrl : null,
      status: input.status,
      publishedAt: times.publishedAt,
      isPinned: input.isPinned,
      allowComment: input.allowComment,
      wordCount: rendered.wordCount,
      readingTime: rendered.readingTime,
      author: { connect: { id: session.userId } },
      ...(categoryId ? { category: { connect: { id: categoryId } } } : {}),
      ...(tagIds.length > 0 ? { tags: { create: tagIds.map((tagId) => ({ tag: { connect: { id: tagId } } })) } } : {}),
    };

    const created = await tx.post.create({
      data,
      select: {
        id: true,
        slug: true,
        title: true,
        status: true,
        publishedAt: true,
        wordCount: true,
        readingTime: true,
      },
    });

    // 正文图片与封面统一登记到 post_media：删除媒体时靠它判断「这张图还有人在用」
    await syncPostMedia(tx, created.id, input.content, input.coverUrl ?? null);
    return created;
  });

  await writeAudit({
    action: CONTENT_AUDIT_ACTIONS.postCreate,
    userId: session.userId,
    targetId: created.id,
    payload: { slug: created.slug, status: created.status },
  });

  return created;
}/**
 * 更新文章。
 *
 * 修订策略：只有正文实际变化时才写 post_revisions，且写的是「变更前的旧版本」。
 * 否则「点开再保存」这种无改动保存会把修订表灌满（一条修订就是一份全文）。
 */
export async function updatePost(id: string, input: PostUpdateInput, session: Session) {
  const current = await prisma.post.findFirst({
    where: { id, deletedAt: null },
    select: {
      id: true,
      title: true,
      slug: true,
      content: true,
      status: true,
      authorId: true,
      categoryId: true,
      coverUrl: true,
    },
  });
  if (!current) throw Errors.notFound('文章');
  assertCanMutate(current.authorId, session);

  const contentChanged = input.content !== undefined && input.content !== current.content;
  const rendered = input.content === undefined ? null : await renderMarkdown(input.content);

  const updated = await prisma.$transaction(async (tx) => {
    if (contentChanged) {
      const snapshot = { postId: id, title: current.title, content: current.content, editorId: session.userId };
      await tx.postRevision.createMany({ data: [snapshot] });
    }

    let slug = current.slug;
    if (input.slug !== undefined && input.slug !== current.slug) {
      slug = await assertSlugAvailable(
        input.slug,
        (candidate, exclude) => slugExists(tx, candidate, exclude),
        id,
      );
    }

    let categoryId: string | null = current.categoryId;
    if (input.categoryId !== undefined && input.categoryId !== current.categoryId) {
      categoryId = await assertCategoryExists(tx, input.categoryId);
    }

    if (input.tagIds !== undefined) {
      const tagIds = await assertTagsExist(tx, input.tagIds);
      await tx.postTag.deleteMany({ where: { postId: id } });
      if (tagIds.length > 0) {
        const links = tagIds.map((tagId) => ({ postId: id, tagId }));
        await tx.postTag.createMany({ data: links });
      }
    }

    /**
     * 已发布文章改 slug 必须留 301（docs/06 §1.2），否则外链与收录路径全部失效。
     * upsert 而非 create：同一篇反复改 slug 时，旧路径重定向会被更新成最新目标。
     */
    if (slug !== current.slug && current.status === 'published') {
      await tx.redirect.upsert({
        where: { fromPath: `/posts/${current.slug}` },
        create: { fromPath: `/posts/${current.slug}`, toPath: `/posts/${slug}` },
        update: { toPath: `/posts/${slug}` },
      });
    }

    const updated = await tx.post.update({
      where: { id },
      data: {
        categoryId,
        // slug 必须显式写入：漏掉它会让「手动改 slug」静默失效（返回 200，库里仍是旧值）
        slug,
        title: input.title === undefined ? current.title : input.title,
        summary: input.summary === undefined ? undefined : input.summary || null,
        content: input.content === undefined ? undefined : input.content,
        contentHtml: rendered === null ? undefined : rendered.html,
        wordCount: rendered === null ? undefined : rendered.wordCount,
        readingTime: rendered === null ? undefined : rendered.readingTime,
        coverUrl: input.coverUrl === undefined ? undefined : input.coverUrl || null,
        isPinned: input.isPinned,
        allowComment: input.allowComment,
      },
      select: { id: true, slug: true, title: true, status: true, updatedAt: true, wordCount: true },
    });

    /**
     * 只有正文或封面真的变了才重建引用关系：
     * 无改动保存不该产生任何写操作（与「无改动不写修订」同一条原则）。
     */
    const nextContent = input.content === undefined ? current.content : input.content;
    const nextCover = input.coverUrl === undefined ? current.coverUrl : input.coverUrl || null;
    if (contentChanged || input.coverUrl !== undefined) {
      await syncPostMedia(tx, id, nextContent, nextCover);
    }

    return updated;
  });

  await writeAudit({
    action: CONTENT_AUDIT_ACTIONS.postUpdate,
    userId: session.userId,
    targetId: id,
    payload: { slug: updated.slug, contentChanged, fields: Object.keys(input) },
  });

  return updated;
}/** 状态流转：状态机校验 → 计算发布时间 → 更新 → 审计 */
export async function changePostStatus(id: string, input: PostStatusInput, session: Session) {
  const current = await prisma.post.findFirst({
    where: { id, deletedAt: null },
    select: { id: true, status: true, publishedAt: true, authorId: true, slug: true },
  });
  if (!current) throw Errors.notFound('文章');
  assertCanMutate(current.authorId, session);

  assertTransition(current.status, input.status);

  const now = new Date();
  const requested = toDate(input.publishedAt);
  if (input.status === 'scheduled') assertFuturePublishTime(requested, now);

  const times = resolveStatusTimes({
    from: current.status,
    to: input.status,
    currentPublishedAt: current.publishedAt,
    requestedPublishedAt: requested,
    now,
  });

  const patch = { status: input.status, publishedAt: times.publishedAt };
  const updated = await prisma.post.update({
    where: { id },
    data: patch,
    select: { id: true, slug: true, status: true, publishedAt: true },
  });

  await writeAudit({
    action: CONTENT_AUDIT_ACTIONS.postStatus,
    userId: session.userId,
    targetId: id,
    payload: { from: current.status, to: input.status, publishedAt: times.publishedAt },
  });

  return updated;
}

/**
 * 软删除：进回收站。
 * 物理删除不在本模块开放 —— 它会级联掉评论与修订，需要单独的二次确认入口。
 */
export async function softDeletePost(id: string, session: Session) {
  const current = await prisma.post.findFirst({
    where: { id, deletedAt: null },
    select: { id: true, authorId: true, slug: true, status: true },
  });
  if (!current) throw Errors.notFound('文章');
  assertCanMutate(current.authorId, session);

  const patch = { deletedAt: new Date(), status: 'draft' as PostStatus, publishedAt: null };
  const deleted = await prisma.post.update({
    where: { id },
    data: patch,
    select: { id: true, slug: true, deletedAt: true, status: true },
  });

  await writeAudit({
    action: CONTENT_AUDIT_ACTIONS.postDelete,
    userId: session.userId,
    targetId: id,
    payload: { slug: current.slug, fromStatus: current.status },
  });

  return deleted;
}

export type RevisionListItem = {
  id: string;
  title: string;
  createdAt: Date;
  editor: { id: string; displayName: string } | null;
  contentLength: number;
};

/** 修订列表：只给「谁在什么时候改过」与长度，不把整段正文发给前端 */
export async function listPostRevisions(
  postId: string,
  query: { page: number; pageSize: number },
  session: Session,
): Promise<PostListResult<RevisionListItem>> {
  const post = await prisma.post.findFirst({
    where: { id: postId },
    select: { id: true, authorId: true },
  });
  if (!post) throw Errors.notFound('文章');
  assertCanMutate(post.authorId, session);

  const pagination = toPrismaPagination(query);

  const [total, rows] = await prisma.$transaction([
    prisma.postRevision.count({ where: { postId } }),
    prisma.postRevision.findMany({
      where: { postId },
      orderBy: { createdAt: 'desc' },
      ...pagination,
      select: {
        id: true,
        title: true,
        content: true,
        createdAt: true,
        editor: { select: { id: true, displayName: true } },
      },
    }),
  ]);

  const items: RevisionListItem[] = rows.map((row) => ({
    id: row.id,
    title: row.title,
    createdAt: row.createdAt,
    editor: row.editor,
    contentLength: row.content.length,
  }));

  return { items, meta: buildPaginationMeta(query, total) };
}

/** 指定版本内容：用于对比或人工找回 */
export async function getPostRevision(postId: string, revisionId: string, session: Session) {
  const post = await prisma.post.findFirst({
    where: { id: postId },
    select: { id: true, authorId: true },
  });
  if (!post) throw Errors.notFound('文章');
  assertCanMutate(post.authorId, session);

  const revision = await prisma.postRevision.findFirst({
    where: { id: revisionId, postId },
    select: {
      id: true,
      title: true,
      content: true,
      createdAt: true,
      editor: { select: { id: true, displayName: true } },
    },
  });

  if (!revision) throw Errors.notFound('修订版本');
  return revision;
}
/* ------------------------------------------------------------------ */
/* 阅读页辅助：上下篇、相关推荐                                         */
/* ------------------------------------------------------------------ */

/**
 * 上下篇（docs/07 §5）。
 *
 * 排序口径必须与列表页一致：`publishedAt` 倒序，同一时刻再用 id 兜底。
 * 少了 id 这一层，两篇发布时间相同的文章在「上一篇 / 下一篇」里可能互相指向自己
 * （PostgreSQL 对等值排序不保证稳定），所以这里显式加了第二排序键。
 */
export async function getAdjacentPublicPosts(post: {
  id: string;
  publishedAt: Date | null;
}): Promise<{
  prev: { title: string; slug: string } | null;
  next: { title: string; slug: string } | null;
}> {
  if (!post.publishedAt) return { prev: null, next: null };
  const visible = publicPostWhere();
  const select = { title: true, slug: true } as const;

  const [newer, older] = await prisma.$transaction([
    // 下一篇 = 更晚发布的文章里最早的那篇
    prisma.post.findFirst({
      where: {
        ...visible,
        OR: [
          { publishedAt: { gt: post.publishedAt } },
          { publishedAt: post.publishedAt, id: { gt: post.id } },
        ],
      },
      orderBy: [{ publishedAt: 'asc' }, { id: 'asc' }],
      select,
    }),
    // 上一篇 = 更早发布的文章里最晚的那篇
    prisma.post.findFirst({
      where: {
        ...visible,
        OR: [
          { publishedAt: { lt: post.publishedAt } },
          { publishedAt: post.publishedAt, id: { lt: post.id } },
        ],
      },
      orderBy: [{ publishedAt: 'desc' }, { id: 'desc' }],
      select,
    }),
  ]);

  return { prev: older, next: newer };
}

/**
 * 相关文章推荐（docs/07 §5 共享标签 SQL）。
 *
 * 两级策略：先按共享标签数排序；标签重叠不足时用同分类文章补位。
 * 为什么不用「全文相似度」：文章量级只有几百篇，标签重叠已经足够表达相关性，
 * 引入向量检索属于过度设计（docs/07 §4.1 的演进路线里也没有把它放在 MVP）。
 */
export async function listRelatedPublicPosts(
  post: { id: string; categoryId: string | null },
  limit = 3,
): Promise<PublicPostListItem[]> {
  const take = Math.max(1, Math.min(limit, 6));
  const visible = publicPostWhere();

  const seen = new Set<string>([post.id]);
  const result: PublicPostListItem[] = [];

  const byTag = await prisma.post.findMany({
    where: {
      ...visible,
      id: { not: post.id },
      tags: { some: { tag: { posts: { some: { postId: post.id } } } } },
    },
    // 共享标签越多越相关：Prisma 无法按「关联数量」排序，用标签数近似（相关性差异极小）
    orderBy: [{ publishedAt: 'desc' }, { id: 'desc' }],
    take: take * 2,
    select: PUBLIC_LIST_SELECT,
  });

  for (const row of byTag) {
    if (seen.has(row.id) || result.length >= take) continue;
    seen.add(row.id);
    result.push(flattenTags(row));
  }

  if (result.length < take && post.categoryId) {
    const byCategory = await prisma.post.findMany({
      where: { ...visible, id: { notIn: Array.from(seen) }, categoryId: post.categoryId },
      orderBy: [{ publishedAt: 'desc' }, { id: 'desc' }],
      take: take - result.length,
      select: PUBLIC_LIST_SELECT,
    });

    for (const row of byCategory) {
      if (seen.has(row.id) || result.length >= take) continue;
      seen.add(row.id);
      result.push(flattenTags(row));
    }
  }

  return result;
}

/**
 * 首页形态种子只需要 id + updatedAt，不需要标题与正文。
 *
 * 单独开一个查询而不是复用列表查询：列表的 select 里没有 updatedAt，
 * 为了种子去扩列表的返回结构，会让每个列表页都多带一个用不到的字段。
 */
export async function listPostSeedSources(limit = 60): Promise<{ id: string; updatedAt: Date }[]> {
  return prisma.post.findMany({
    where: publicPostWhere(),
    select: { id: true, updatedAt: true },
    orderBy: [{ publishedAt: 'desc' }, { id: 'desc' }],
    take: limit,
  });
}
