import { z } from 'zod';
import { requireSession } from '@/server/auth/session';
import { previewSlug } from '@/server/services/post.service';
import { withRoute } from '@/server/http/handler';
import { parseSearchParams } from '@/server/http/validation';
import { successPayload, toResponse } from '@/server/http/response';

/**
 * 编辑器用：标题 → 可用 slug。
 *
 * 只做只读计算，不需要 CSRF；但要登录，否则等于对外开放一个「探测 slug 是否被占用」的接口。
 * 传 excludeId 是为了编辑已有文章时不把自己算成冲突（改标题不该得到标题-2）。
 */
const querySchema = z.object({
  title: z.string().trim().min(1, '标题不能为空').max(120, '标题不能超过 120 个字符'),
  excludeId: z.string().uuid('文章 id 格式不正确').optional(),
});

export const GET = withRoute('/api/admin/posts/slug', async (request) => {
  await requireSession();
  const query = parseSearchParams(request.url, querySchema);
  const slug = await previewSlug(query.title, query.excludeId);
  return toResponse(successPayload({ slug }));
});