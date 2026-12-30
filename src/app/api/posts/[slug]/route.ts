import { withRoute } from '@/server/http/handler';
import { decodeRouteSegment } from '@/server/content/slug';
import { successPayload, toResponse } from '@/server/http/response';
import { getPublicPostBySlug } from '@/server/services/post.service';

/**
 * 前台文章详情（无需登录）。
 *
 * 不可见的文章（草稿 / 定时未到 / 归档 / 回收站）统一返回 404 而不是 403：
 * 403 等于告诉外部「这里有一篇你看不到的文章」，属于信息泄露。
 *
 * 路径里的 slug 由 Next 解码，中文 slug（如 /api/posts/未名集）可以直接命中。
 * 返回里带 contentHtml（已消毒的渲染结果），前端不需要、也不允许自己再解析 Markdown。
 */
const CACHE_HEADER = { 'Cache-Control': 'public, max-age=60, stale-while-revalidate=300' };

export const GET = withRoute<{ params: Promise<{ slug: string }> }>(
  '/api/posts/[slug]',
  async (_request, { params }) => {
    const { slug } = await params;
    const post = await getPublicPostBySlug(decodeRouteSegment(slug));
    return toResponse(successPayload(post, { headers: CACHE_HEADER }));
  },
);