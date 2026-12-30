import { categoryUpdateSchema, idParamSchema } from '@/server/content/schemas';
import { guardWrite } from '@/server/content/write-guard';
import { withRoute } from '@/server/http/handler';
import { successPayload, toResponse } from '@/server/http/response';
import { parseJsonBody, parseWith } from '@/server/http/validation';
import { deleteCategory, updateCategory } from '@/server/services/taxonomy.service';

/**
 * 后台单个分类（仅 admin）。
 *
 * DELETE 的语义：有文章引用时返回 409 + postCount，要求先迁移；
 * 无引用才真的删除。不做静默软删除 —— 让「分类还在但文章挂不上」的半截状态无从发生。
 */
type Params = { params: Promise<{ id: string }> };

export const PUT = withRoute<Params>('/api/admin/categories/[id]', async (request, { params }) => {
  const session = await guardWrite(request, ['admin']);
  const id = parseWith(idParamSchema, (await params).id);
  const input = await parseJsonBody(request, categoryUpdateSchema);
  const updated = await updateCategory(id, input, session);
  return toResponse(successPayload(updated));
});

export const DELETE = withRoute<Params>('/api/admin/categories/[id]', async (request, { params }) => {
  const session = await guardWrite(request, ['admin']);
  const id = parseWith(idParamSchema, (await params).id);
  const deleted = await deleteCategory(id, session);
  return toResponse(successPayload(deleted));
});