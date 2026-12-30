import { withRoute } from '@/server/http/handler';
import { successPayload, toResponse } from '@/server/http/response';
import { listTags } from '@/server/services/taxonomy.service';

/** 前台标签列表：按引用数量倒序，热门标签排前面 */
const CACHE_HEADER = { 'Cache-Control': 'public, max-age=60, stale-while-revalidate=300' };

export const GET = withRoute('/api/tags', async () => {
  const items = await listTags('public');
  return toResponse(successPayload(items, { headers: CACHE_HEADER }));
});