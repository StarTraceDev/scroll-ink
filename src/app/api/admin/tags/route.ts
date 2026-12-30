import { requireSession } from '@/server/auth/session';
import { tagCreateSchema } from '@/server/content/schemas';
import { guardWrite } from '@/server/content/write-guard';
import { withRoute } from '@/server/http/handler';
import { successPayload, toResponse } from '@/server/http/response';
import { parseJsonBody } from '@/server/http/validation';
import { createTag, listTags } from '@/server/services/taxonomy.service';

/**
 * 后台标签集合。
 *
 * 与分类不同，标签写操作对 author 开放（docs/05 §4.3）：
 * 写文章时就地新建标签是高频动作，要求 admin 介入会打断写作。
 * 真正有全局影响的是分类树，那部分才限 admin。
 */
export const GET = withRoute('/api/admin/tags', async () => {
  await requireSession();
  const items = await listTags('admin');
  return toResponse(successPayload(items));
});

export const POST = withRoute('/api/admin/tags', async (request) => {
  const session = await guardWrite(request);
  const input = await parseJsonBody(request, tagCreateSchema);
  const created = await createTag(input, session);
  return toResponse(successPayload(created, { status: 201 }));
});