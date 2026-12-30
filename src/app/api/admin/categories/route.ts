import { requireSession } from '@/server/auth/session';
import { categoryCreateSchema } from '@/server/content/schemas';
import { guardWrite } from '@/server/content/write-guard';
import { withRoute } from '@/server/http/handler';
import { successPayload, toResponse } from '@/server/http/response';
import { parseJsonBody } from '@/server/http/validation';
import { createCategory, listCategories } from '@/server/services/taxonomy.service';

/**
 * 后台分类集合。
 *
 * 权限按 docs/05 §4.3：读登录即可，写限 admin。
 * 分类的增删改会影响全站导航结构，属于站点级配置，author 不该有这个能力。
 */
export const GET = withRoute('/api/admin/categories', async () => {
  await requireSession();
  const items = await listCategories('admin');
  return toResponse(successPayload(items));
});

export const POST = withRoute('/api/admin/categories', async (request) => {
  const session = await guardWrite(request, ['admin']);
  const input = await parseJsonBody(request, categoryCreateSchema);
  const created = await createCategory(input, session);
  return toResponse(successPayload(created, { status: 201 }));
});