/**
 * 内容模块的请求参数 schema（Zod）。
 *
 * 约定：
 * - 所有外部输入（body / query / 路由参数）都必须先过这里，禁止在 route 里裸用；
 * - 写操作一律 `.strict()`：多余字段直接 422，避免「前端多传了 status 就悄悄改了状态」；
 * - 长度上限对齐数据库列宽（title 120、summary 300、slug 80），
 *   让校验层先拦住，而不是让 PostgreSQL 抛 22001 变成 500。
 */

import { z } from 'zod';
import { paginationSchema, PAGE_SIZE_ADMIN_MAX, PAGE_SIZE_PUBLIC_MAX } from './pagination';
import { isValidSlug, SLUG_MAX_LENGTH } from './slug';

/** 正文上限 200k 字符：足够长文，又能挡住「随手 POST 一个 10MB 字符串」 */
const CONTENT_MAX_LENGTH = 200_000;

/** 手工指定的 slug：格式在这里先拦一次，service 层还会做唯一性检查 */
const manualSlug = z
  .string()
  .trim()
  .min(1, 'slug 不能为空')
  .max(SLUG_MAX_LENGTH, `slug 不能超过 ${SLUG_MAX_LENGTH} 个字符`)
  .refine(isValidSlug, 'slug 只能包含中文、小写字母、数字与单个短横线，且不能与站内路由冲突');

/** 可空 UUID：允许前端用空字符串表示「清空关联」 */
const nullableUuid = z.preprocess(
  (value) => (value === '' || value === null ? null : value),
  z.string().uuid('必须是合法的 ID').nullable(),
);

/** 文章状态（可写入的三个，archived 只能通过状态接口进入） */
export const writablePostStatusSchema = z.enum(['draft', 'scheduled', 'published']);
export const postStatusSchema = z.enum(['draft', 'scheduled', 'published', 'archived']);

/** 排序白名单（docs/05 §1.4：sort 必须白名单校验） */
export const ADMIN_POST_SORTS = [
  '-updatedAt',
  'updatedAt',
  '-publishedAt',
  'publishedAt',
  '-createdAt',
  'createdAt',
  '-viewCount',
] as const;

export const PUBLIC_POST_SORTS = ['-publishedAt', 'publishedAt', '-createdAt', '-viewCount'] as const;

export type AdminPostSort = (typeof ADMIN_POST_SORTS)[number];
export type PublicPostSort = (typeof PUBLIC_POST_SORTS)[number];

/** 排序字段 → Prisma orderBy 字段名 */
const SORT_FIELD: Record<string, 'updatedAt' | 'publishedAt' | 'createdAt' | 'viewCount'> = {
  updatedAt: 'updatedAt',
  publishedAt: 'publishedAt',
  createdAt: 'createdAt',
  viewCount: 'viewCount',
};

/**
 * 解析排序字符串。
 * 前缀 `-` 表示倒序；字段不在 SORT_FIELD 里时回落到 fallback，绝不把原字符串拼进 SQL。
 */
export function parsePostSort<T extends string>(
  sort: T,
  fallback: { field: 'updatedAt' | 'publishedAt' | 'createdAt' | 'viewCount'; direction: 'asc' | 'desc' },
): { field: 'updatedAt' | 'publishedAt' | 'createdAt' | 'viewCount'; direction: 'asc' | 'desc' } {
  const desc = sort.startsWith('-');
  const raw = desc ? sort.slice(1) : sort;
  const field = SORT_FIELD[raw];
  if (!field) return fallback;
  return { field, direction: desc ? 'desc' : 'asc' };
}

/** 后台列表查询：多一个 status=all 用来「不过滤状态」 */
export const adminPostListQuerySchema = paginationSchema(PAGE_SIZE_ADMIN_MAX).extend({
  status: z.enum(['draft', 'scheduled', 'published', 'archived', 'all']).optional(),
  categorySlug: z.string().trim().min(1).max(SLUG_MAX_LENGTH).optional(),
  tagSlug: z.string().trim().min(1).max(SLUG_MAX_LENGTH).optional(),
  q: z.string().trim().min(1).max(100, '关键词不能超过 100 个字符').optional(),
  sort: z.enum(ADMIN_POST_SORTS).default('-updatedAt'),
});

/** 前台列表查询：页码上限 50，排序只开放与阅读相关的几项 */
export const publicPostListQuerySchema = paginationSchema(PAGE_SIZE_PUBLIC_MAX).extend({
  categorySlug: z.string().trim().min(1).max(SLUG_MAX_LENGTH).optional(),
  tagSlug: z.string().trim().min(1).max(SLUG_MAX_LENGTH).optional(),
  q: z.string().trim().min(1).max(100, '关键词不能超过 100 个字符').optional(),
  sort: z.enum(PUBLIC_POST_SORTS).default('-publishedAt'),
});

/**
 * 封面地址。
 *
 * 两种形态都合法：http(s) 绝对地址（CDN / 外链）与站内相对路径 /uploads/...（本地存储）。
 * 后者必须放过 —— 开发环境和单机部署时图片就落在 public/uploads 下，URL 天然是相对路径；
 * 如果只认 url()，封面永远存不进去，且报错文案会误导成「URL 不合法」。
 */
const coverUrlSchema = z.union([
  z.literal(''),
  z.string().url('封面地址必须是合法 URL').max(500),
  z.string().regex(/^\/uploads\/[A-Za-z0-9._/-]+$/, '封面地址格式不正确').max(500),
]);

/** 新建文章 */
export const postCreateSchema = z
  .object({
    title: z.string().trim().min(1, '标题不能为空').max(120, '标题不能超过 120 个字符'),
    slug: manualSlug.optional(),
    summary: z.string().trim().max(300, '摘要不能超过 300 个字符').optional(),
    content: z.string().min(1, '正文不能为空').max(CONTENT_MAX_LENGTH, '正文超出长度上限'),
    coverUrl: coverUrlSchema.optional(),
    categoryId: nullableUuid.optional(),
    tagIds: z.array(z.string().uuid('标签 ID 不合法')).max(10, '一篇文章最多 10 个标签').optional(),
    status: writablePostStatusSchema.default('draft'),
    publishedAt: z.string().datetime({ offset: true, message: '发布时间必须是 ISO 8601 时间' }).optional(),
    isPinned: z.boolean().default(false),
    allowComment: z.boolean().default(true),
  })
  .strict();

/**
 * 更新文章：所有字段可选，但至少给一个。
 * 不带 default 是刻意的 —— 一旦有默认值，PATCH 语义下「没传」就会被写成默认值，
 * 导致只改标题的请求把 allowComment 之类重置掉。
 */
export const postUpdateSchema = z
  .object({
    title: z.string().trim().min(1, '标题不能为空').max(120, '标题不能超过 120 个字符').optional(),
    slug: manualSlug.optional(),
    summary: z.string().trim().max(300, '摘要不能超过 300 个字符').optional(),
    content: z.string().min(1, '正文不能为空').max(CONTENT_MAX_LENGTH, '正文超出长度上限').optional(),
    coverUrl: coverUrlSchema.optional(),
    categoryId: nullableUuid.optional(),
    tagIds: z.array(z.string().uuid('标签 ID 不合法')).max(10, '一篇文章最多 10 个标签').optional(),
    isPinned: z.boolean().optional(),
    allowComment: z.boolean().optional(),
  })
  .strict()
  .refine((value) => Object.keys(value).length > 0, { message: '至少需要提供一个字段' });

/** 状态流转请求 */
export const postStatusSchemaInput = z
  .object({
    status: postStatusSchema,
    /** 定时发布必填，必须是将来时间 */
    publishedAt: z.string().datetime({ offset: true, message: '发布时间必须是 ISO 8601 时间' }).optional(),
  })
  .strict();

/** 分类：name 唯一（数据库层也有唯一索引，这里先给 422 文案） */
export const categoryCreateSchema = z
  .object({
    name: z.string().trim().min(1, '分类名不能为空').max(40, '分类名不能超过 40 个字符'),
    slug: manualSlug.optional(),
    description: z.string().trim().max(200, '描述不能超过 200 个字符').optional(),
    sortOrder: z.coerce.number().int().min(0).max(999).default(0),
  })
  .strict();

export const categoryUpdateSchema = z
  .object({
    name: z.string().trim().min(1, '分类名不能为空').max(40, '分类名不能超过 40 个字符').optional(),
    slug: manualSlug.optional(),
    description: z.string().trim().max(200, '描述不能超过 200 个字符').optional(),
    sortOrder: z.coerce.number().int().min(0).max(999).optional(),
  })
  .strict()
  .refine((value) => Object.keys(value).length > 0, { message: '至少需要提供一个字段' });

/** 标签 */
export const tagCreateSchema = z
  .object({
    name: z.string().trim().min(1, '标签名不能为空').max(30, '标签名不能超过 30 个字符'),
    slug: manualSlug.optional(),
  })
  .strict();

export const tagUpdateSchema = z
  .object({
    name: z.string().trim().min(1, '标签名不能为空').max(30, '标签名不能超过 30 个字符').optional(),
    slug: manualSlug.optional(),
  })
  .strict()
  .refine((value) => Object.keys(value).length > 0, { message: '至少需要提供一个字段' });

/** 路径参数里的 UUID：路由层先校验，避免把非法字符串直接塞进查询 */
export const idParamSchema = z.string().uuid('ID 不合法');

/** 修订列表分页 */
export const revisionListQuerySchema = paginationSchema(PAGE_SIZE_ADMIN_MAX);

export type PostCreateInput = z.infer<typeof postCreateSchema>;
export type PostUpdateInput = z.infer<typeof postUpdateSchema>;
export type PostStatusInput = z.infer<typeof postStatusSchemaInput>;
export type AdminPostListQuery = z.infer<typeof adminPostListQuerySchema>;
export type PublicPostListQuery = z.infer<typeof publicPostListQuerySchema>;
export type CategoryCreateInput = z.infer<typeof categoryCreateSchema>;
export type CategoryUpdateInput = z.infer<typeof categoryUpdateSchema>;
export type TagCreateInput = z.infer<typeof tagCreateSchema>;
export type TagUpdateInput = z.infer<typeof tagUpdateSchema>;