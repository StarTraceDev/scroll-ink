/**
 * URL 拼接工具。
 *
 * 为什么单独放：列表页、分页、搜索、分类页都要「保留筛选条件只改一两个参数」，
 * 手写模板字符串最容易漏掉 `encodeURIComponent`（中文 slug 直接拼进 href 会二次编码）
 * 或残留上一个页面的 `page=`。统一走 `URLSearchParams` 就没有这些坑。
 */

export type QueryValue = string | number | null | undefined;

/**
 * 把参数拼到路径后面。
 *
 * - 值为 undefined / null / 空串时跳过（清空筛选就传 undefined，不产生 `?q=` 空参数）；
 * - 键的顺序按传入顺序，保证同一页面的链接稳定，便于缓存与比对；
 * - 不调用 `encodeURIComponent`：`URLSearchParams.toString()` 已经做了百分号编码。
 */
export function buildQueryPath(basePath: string, params: Record<string, QueryValue>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null || value === '') continue;
    search.set(key, String(value));
  }
  const query = search.toString();
  return query ? `${basePath}?${query}` : basePath;
}

/**
 * 分页链接：第 1 页不写 `page=1`。
 * 原因是不带参数的 `/posts` 与 `/posts?page=1` 是同一个页面，两个 URL 都会进索引，
 * 造成重复内容；只保留一份规范地址（docs/07 §6 第 8 条）。
 */
export function buildPagedPath(
  basePath: string,
  page: number,
  params: Record<string, QueryValue> = {},
): string {
  return buildQueryPath(basePath, { ...params, page: page > 1 ? page : undefined });
}