import { requireSession } from '@/server/auth/session';
import { idParamSchema, revisionListQuerySchema } from '@/server/content/schemas';
import { withRoute } from '@/server/http/handler';
import { successPayload, toResponse } from '@/server/http/response';
import { parseSearchParams, parseWith } from '@/server/http/validation';
import { listPostRevisions } from '@/server/services/post.service';

/**
 * 文章修订列表。
 *
 * 只返回版本元信息（标题、时间、编辑人、正文字符数），不返回正文全文：
 * 一篇文章可能有几十个版本，把全文都塞进列表响应既慢又没必要。
 * 要看某一版正文，走 revisions/[revisionId]。
 */
type Params = { params: Promise<{ id: string }> };

export const GET = withRoute<Params>('/api/admin/posts/[id]/revisions', async (request, { params }) => {
  const session = await requireSession();
  const id = parseWith(idParamSchema, (await params).id);
  const query = parseSearchParams(request.url, revisionListQuerySchema);
  const result = await listPostRevisions(id, query, session);
  return toResponse(successPayload(result.items, { meta: result.meta }));
});