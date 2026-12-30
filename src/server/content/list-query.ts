/**
 * 前台列表查询参数的统一解析（列表页 / 分类页 / 标签页共用）。
 *
 * 三处页面的 `?page=` 语义完全一致，唯一差别是「分类页的 categorySlug 来自路径而不是 query」。
 * 把解析集中在这里，可以保证：
 * - 非法值一律静默回落到默认（`page=abc`、`pageSize=9999`、`sort=xxx` 不产生 500）；
 * - 页面上「当前页/总页数」与接口 `GET /api/posts` 用的是同一份 schema，口径不会漂移。
 */

import { publicPostListQuerySchema, type PublicPostListQuery } from './schemas';

/** Next 15 的 searchParams：同一个键可能出现多次，所以是 string | string[] */
export type RawSearchParams = Record<string, string | string[] | undefined>;

/** 同名参数取第一个值 */
export function firstParam(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

/**
 * 解析前台列表参数。
 *
 * `overrides` 用于「路径已经限定了分类/标签」的页面：分类页不接受从 query 改 category，
 * 否则 `?category=other` 就能绕过路径约束，让页面标题与内容不一致。
 */
export function parsePublicListQuery(
  raw: RawSearchParams,
  overrides: Partial<PublicPostListQuery> = {},
): PublicPostListQuery {
  const candidates: Record<string, string | undefined> = {
    page: firstParam(raw.page),
    pageSize: firstParam(raw.pageSize),
    categorySlug: overrides.categorySlug ?? firstParam(raw.category),
    tagSlug: overrides.tagSlug ?? firstParam(raw.tag),
    q: firstParam(raw.q),
    sort: firstParam(raw.sort) ?? overrides.sort,
  };

  if (overrides.page !== undefined) candidates.page = String(overrides.page);

  const cleaned = Object.fromEntries(
    Object.entries(candidates).filter(([, value]) => value !== undefined && value !== ''),
  );

  const parsed = publicPostListQuerySchema.safeParse(cleaned);
  return parsed.success ? parsed.data : publicPostListQuerySchema.parse({});
}