import { requireSession } from '@/server/auth/session';
import { guardWrite } from '@/server/content/write-guard';
import { adminDrawingListQuerySchema, drawingCreateSchema } from '@/server/drawing/schemas';
import { withRoute } from '@/server/http/handler';
import { successPayload, toResponse } from '@/server/http/response';
import { parseJsonBody, parseSearchParams } from '@/server/http/validation';
import { createDrawing, listAdminDrawings } from '@/server/services/drawing.service';

/**
 * 后台绘图集合接口。
 *
 * GET：列表（不带场景 JSON），author 角色只看到自己的绘图 —— 过滤在 service 层做，
 * 不靠前端隐藏。
 * POST：新建。写操作走 guardWrite（先验登录再验 CSRF）；
 * 请求体经 Zod 校验，其中场景体积上限 2MB、元素数量上限 3000 会在这里被挡住。
 */
export const GET = withRoute('/api/admin/drawings', async (request) => {
  const session = await requireSession();
  const query = parseSearchParams(request.url, adminDrawingListQuerySchema);
  const items = await listAdminDrawings(query, session);
  return toResponse(successPayload(items));
});

export const POST = withRoute('/api/admin/drawings', async (request) => {
  const session = await guardWrite(request);
  const input = await parseJsonBody(request, drawingCreateSchema);
  const created = await createDrawing(input, session);
  return toResponse(successPayload(created, { status: 201 }));
});
