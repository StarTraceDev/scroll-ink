import { idParamSchema, tagUpdateSchema } from '@/server/content/schemas';
import { guardWrite } from '@/server/content/write-guard';
import { withRoute } from '@/server/http/handler';
import { successPayload, toResponse } from '@/server/http/response';
import { parseJsonBody, parseWith } from '@/server/http/validation';
import { deleteTag, updateTag } from '@/server/services/taxonomy.service';

/**
 * 后台单个标签。
 *
 * DELETE：仍被文章引用时返回 409 + postCount（要求先解除关联），无引用才物理删除。
 */
type Params = { params: Promise<{ id: string }> };

export const PUT = withRoute<Params>('/api/admin/tags/[id]', async (request, { params }) => {
  const session = await guardWrite(request);
  const id = parseWith(idParamSchema, (await params).id);
  const input = await parseJsonBody(request, tagUpdateSchema);
  const updated = await updateTag(id, input, session);
  return toResponse(successPayload(updated));
});

export const DELETE = withRoute<Params>('/api/admin/tags/[id]', async (request, { params }) => {
  const session = await guardWrite(request);
  const id = parseWith(idParamSchema, (await params).id);
  const deleted = await deleteTag(id, session);
  return toResponse(successPayload(deleted));
});