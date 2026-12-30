import { requireSession } from '@/server/auth/session';
import { idParamSchema } from '@/server/content/schemas';
import { guardWrite } from '@/server/content/write-guard';
import { drawingUpdateSchema } from '@/server/drawing/schemas';
import { withRoute } from '@/server/http/handler';
import { successPayload, toResponse } from '@/server/http/response';
import { parseJsonBody, parseWith } from '@/server/http/validation';
import { deleteDrawing, getAdminDrawing, updateDrawing } from '@/server/services/drawing.service';

/**
 * 后台单张绘图。
 *
 * GET：详情（含完整场景），供编辑器回填画布。
 * PATCH：更新。字段全部可选——列表上的「发布 / 撤回」只传 status，
 *        不改画布；带 svg 时才重写磁盘上的导出物。
 * DELETE：软删除（前台立即 404，库内可追溯），与文章的回收站口径一致。
 */
type Params = { params: Promise<{ id: string }> };

export const GET = withRoute<Params>('/api/admin/drawings/[id]', async (_request, { params }) => {
  const session = await requireSession();
  const id = parseWith(idParamSchema, (await params).id);
  const drawing = await getAdminDrawing(id, session);
  return toResponse(successPayload(drawing));
});

export const PATCH = withRoute<Params>('/api/admin/drawings/[id]', async (request, { params }) => {
  const session = await guardWrite(request);
  const id = parseWith(idParamSchema, (await params).id);
  const input = await parseJsonBody(request, drawingUpdateSchema);
  const updated = await updateDrawing(id, input, session);
  return toResponse(successPayload(updated));
});

export const DELETE = withRoute<Params>('/api/admin/drawings/[id]', async (request, { params }) => {
  const session = await guardWrite(request);
  const id = parseWith(idParamSchema, (await params).id);
  await deleteDrawing(id, session);
  return toResponse(successPayload({ id, deleted: true }));
});
