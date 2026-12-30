import { withRoute } from '@/server/http/handler';
import { successPayload, toResponse } from '@/server/http/response';
import { listCategories } from '@/server/services/taxonomy.service';

/** 前台分类列表：postCount 只统计已发布文章，草稿不会把分类数字撑大 */
const CACHE_HEADER = { 'Cache-Control': 'public, max-age=60, stale-while-revalidate=300' };

export const GET = withRoute('/api/categories', async () => {
  const items = await listCategories('public');
  return toResponse(successPayload(items, { headers: CACHE_HEADER }));
});