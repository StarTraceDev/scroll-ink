/**
 * 站内搜索服务（docs/07 §4）。
 *
 * 为什么不用 Prisma 的 `contains` 一把梭：
 * `contains` 只能做全表 ILIKE，既用不上 `posts.search_vector` 的 GIN 索引，
 * 也无法给出「标题命中 > 摘要命中 > 正文命中」的排序。这里的实现把三条通道
 * 组合起来，各取所长：
 *
 * 1. `search_vector`（生成列，权重 A=标题 / B=摘要 / C=正文）——
 *    处理英文与整词命中，走 `idx_posts_search` GIN 索引；查询用
 *    `websearch_to_tsquery` 而不是 `to_tsquery`：前者对用户输入永不抛语法错，
 *    引号、括号、`&` 之类特殊字符不会把接口打成 500。
 * 2. `similarity(title, keyword)`（pg_trgm，走 `idx_posts_title_trgm`）——
 *    处理「打错一两个字」的近似命中。
 * 3. `ILIKE '%关键词%'`（标题 / 摘要 / 正文）—— 中文兜底。
 *    PostgreSQL 内置的 `simple` 分词器会把连续中文当成一个大 token
 *    （`'的缓存不再猜谜'` 是一个词），所以「缓存」这种片段只能靠子串匹配命中，
 *    这是 docs/07 §4.1 里明确写过的取舍，不是遗漏。
 *
 * 排序是三项的加权和，标题命中权重最高，正文命中权重最低。
 */

import { prisma } from '@/lib/prisma';
import { buildPaginationMeta, PAGE_SIZE_DEFAULT } from '@/server/content/pagination';
import {
  buildLikePattern,
  makeHighlightedExcerpt,
  normalizeSearchKeyword,
} from '@/server/content/search-keyword';
import type { PaginationMeta } from '@/server/http/response';

export type SearchResultItem = {
  id: string;
  title: string;
  slug: string;
  /** 已转义并包裹 <mark> 的摘要片段，可直接注入 */
  excerpt: string;
  publishedAt: Date | null;
  readingTime: number;
  category: { name: string; slug: string } | null;
  tags: { name: string; slug: string }[];
};

export type SearchResult = {
  /** 清洗后的关键词；空串表示没给关键词，页面应展示引导而不是结果 */
  keyword: string;
  /** 关键词被截断时的提示标记 */
  truncated: boolean;
  items: SearchResultItem[];
  meta: PaginationMeta;
};

/** 空结果：空关键词时统一返回，避免下游到处判断 */
function emptyResult(keyword: string, truncated: boolean, page: number, pageSize: number): SearchResult {
  return {
    keyword,
    truncated,
    items: [],
    meta: buildPaginationMeta({ page, pageSize }, 0),
  };
}

/**
 * 搜索文章。
 *
 * 参数容错：page / pageSize 由调用方先夹到合法范围（页面用的是
 * `publicPostListQuerySchema`，接口层同款），这里只做下限保护。
 * 空关键词与超长关键词都在 `normalizeSearchKeyword` 里处理完，
 * 因此不存在「关键词为空 → LIKE '%%' → 返回全站文章」这条路径。
 */
export async function searchPosts(
  rawKeyword: string | null | undefined,
  options: { page?: number; pageSize?: number } = {},
): Promise<SearchResult> {
  const { keyword, truncated } = normalizeSearchKeyword(rawKeyword);
  const page = Math.max(1, Math.floor(options.page ?? 1));
  const pageSize = Math.min(
    Math.max(1, Math.floor(options.pageSize ?? PAGE_SIZE_DEFAULT)),
    50,
  );

  if (!keyword) return emptyResult(keyword, truncated, page, pageSize);

  const offset = (page - 1) * pageSize;
  // ILIKE 模式必须转义 % 与 _，否则用户搜 "100%" 会把全站文章都搜出来
  const pattern = buildLikePattern(keyword);

  const rows = await prisma.$queryRaw<{ id: string; score: number }[]>`
    WITH matched AS (
      SELECT
        p.id,
        p.published_at,
        COALESCE(ts_rank(p.search_vector, websearch_to_tsquery('simple', ${keyword})), 0)::float8
          AS fts_rank,
        similarity(p.title, ${keyword})::float8 AS title_trgm,
        (p.title ILIKE ${pattern}) AS title_hit,
        (COALESCE(p.summary, '') ILIKE ${pattern}) AS summary_hit,
        (p.content ILIKE ${pattern}) AS content_hit
      FROM posts p
      WHERE p.status = 'published'
        AND p.deleted_at IS NULL
        AND p.published_at IS NOT NULL
        AND p.published_at <= now()
        AND (
          p.search_vector @@ websearch_to_tsquery('simple', ${keyword})
          OR p.title ILIKE ${pattern}
          OR COALESCE(p.summary, '') ILIKE ${pattern}
          OR p.content ILIKE ${pattern}
        )
    )
    SELECT
      id,
      (
        fts_rank * 4.0
        + title_trgm * 2.0
        + CASE WHEN title_hit THEN 2.0 ELSE 0 END
        + CASE WHEN summary_hit THEN 0.6 ELSE 0 END
        + CASE WHEN content_hit THEN 0.2 ELSE 0 END
      )::float8 AS score
    FROM matched
    ORDER BY score DESC, published_at DESC, id DESC
    LIMIT ${pageSize} OFFSET ${offset}
  `;

  const counted = await prisma.$queryRaw<{ count: number }[]>`
    SELECT COUNT(*)::int AS count
    FROM posts p
    WHERE p.status = 'published'
      AND p.deleted_at IS NULL
      AND p.published_at IS NOT NULL
      AND p.published_at <= now()
      AND (
        p.search_vector @@ websearch_to_tsquery('simple', ${keyword})
        OR p.title ILIKE ${pattern}
        OR COALESCE(p.summary, '') ILIKE ${pattern}
        OR p.content ILIKE ${pattern}
      )
  `;

  const total = counted[0]?.count ?? 0;
  const meta = buildPaginationMeta({ page, pageSize }, total);
  if (rows.length === 0) return { keyword, truncated, items: [], meta };

  const ids = rows.map((row) => row.id);
  const posts = await prisma.post.findMany({
    where: { id: { in: ids } },
    select: {
      id: true,
      title: true,
      slug: true,
      summary: true,
      content: true,
      readingTime: true,
      publishedAt: true,
      category: { select: { name: true, slug: true } },
      tags: { select: { tag: { select: { name: true, slug: true } } } },
    },
  });

  const byId = new Map(posts.map((post) => [post.id, post]));

  // 按分数顺序还原：$queryRaw 的顺序在二次查询后会丢，必须显式重排
  const items: SearchResultItem[] = [];
  for (const row of rows) {
    const post = byId.get(row.id);
    if (!post) continue;
    items.push({
      id: post.id,
      title: post.title,
      slug: post.slug,
      // 摘要优先，没写摘要时用正文窗口 —— 命中正文关键词时用户才能看出「为什么命中」
      excerpt: makeHighlightedExcerpt(post.summary ?? post.content, keyword),
      publishedAt: post.publishedAt,
      readingTime: post.readingTime,
      category: post.category,
      tags: post.tags.map((item) => item.tag),
    });
  }

  return { keyword, truncated, items, meta };
}