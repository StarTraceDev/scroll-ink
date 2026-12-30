import { requireSession } from '@/server/auth/session';
import { adminPostListQuerySchema, postCreateSchema } from '@/server/content/schemas';
import { guardWrite } from '@/server/content/write-guard';
import { withRoute } from '@/server/http/handler';
import { successPayload, toResponse } from '@/server/http/response';
import { parseJsonBody, parseSearchParams } from '@/server/http/validation';
import { createPost, listAdminPosts } from '@/server/services/post.service';

/**
 * 后台文章集合接口。
 *
 * GET：全状态列表（含草稿与归档），author 角色只能看到自己的文章 —— 过滤在 service 层
 * 通过 authorId 完成，不靠前端筛选。
 * POST：新建。写操作走 guardWrite（先登录再 CSRF），请求体全部过 Zod 校验。
 */
export const GET = withRoute('/api/admin/posts', async (request) => {
  const session = await requireSession();
  const query = parseSearchParams(request.url, adminPostListQuerySchema);
  const result = await listAdminPosts(query, session);
  return toResponse(successPayload(result.items, { meta: result.meta }));
});

export const POST = withRoute('/api/admin/posts', async (request) => {
  const session = await guardWrite(request);
  const input = await parseJsonBody(request, postCreateSchema);
  const created = await createPost(input, session);
  return toResponse(successPayload(created, { status: 201 }));
});