import { requireSession } from '@/server/auth/session';
import { paginationSchema } from '@/server/content/pagination';
import { withRoute } from '@/server/http/handler';
import { parseSearchParams } from '@/server/http/validation';
import { successPayload, toResponse } from '@/server/http/response';
import { listMedia } from '@/server/media/service';
import { z } from 'zod';

/**
 * 媒体列表（后台）。只返回未删除的记录，按上传时间倒序。
 * `q` 按文件名模糊匹配（数据库上是 trigram 索引），分页上限 100 与后台其他列表一致。
 */
const querySchema = paginationSchema(100).extend({
  q: z.string().trim().min(1).max(100, '关键词不能超过 100 个字符').optional(),
});

export const GET = withRoute('/api/admin/media', async (request) => {
  await requireSession();
  const query = parseSearchParams(request.url, querySchema);
  const result = await listMedia(query);
  return toResponse(successPayload(result.items, { meta: result.meta }));
});