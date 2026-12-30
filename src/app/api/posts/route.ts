import { publicPostListQuerySchema } from '@/server/content/schemas';
import { withRoute } from '@/server/http/handler';
import { successPayload, toResponse } from '@/server/http/response';
import { parseSearchParams } from '@/server/http/validation';
import { listPublicPosts } from '@/server/services/post.service';

/**
 * 前台文章列表（无需登录）。
 *
 * 只返回「已发布 + 已到发布时间 + 未删除」的文章，过滤发生在 SQL 里，
 * 不依赖前端隐藏；草稿与归档文章不会出现在这个接口的任何一页里。
 *
 * 缓存 60 秒：博客列表对实时性要求不高，但每次访问都打库不划算。
 */
const CACHE_HEADER = { 'Cache-Control': 'public, max-age=60, stale-while-revalidate=300' };

export const GET = withRoute('/api/posts', async (request) => {
  const query = parseSearchParams(request.url, publicPostListQuerySchema);
  const result = await listPublicPosts(query);
  return toResponse(successPayload(result.items, { meta: result.meta, headers: CACHE_HEADER }));
});