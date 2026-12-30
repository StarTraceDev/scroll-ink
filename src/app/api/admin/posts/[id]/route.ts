import { requireSession } from '@/server/auth/session';
import { idParamSchema, postUpdateSchema } from '@/server/content/schemas';
import { guardWrite } from '@/server/content/write-guard';
import { withRoute } from '@/server/http/handler';
import { successPayload, toResponse } from '@/server/http/response';
import { parseJsonBody, parseWith } from '@/server/http/validation';
import { getAdminPost, softDeletePost, updatePost } from '@/server/services/post.service';

/**
 * 后台单篇文章。
 *
 * GET：详情（含 Markdown 原文），供编辑器回填。
 * PUT：更新。正文变化时才生成修订快照，修订与正文更新在同一事务内。
 * DELETE：软删除进回收站（不物理删除，避免级联掉评论与修订）。
 */
type Params = { params: Promise<{ id: string }> };

export const GET = withRoute<Params>('/api/admin/posts/[id]', async (_request, { params }) => {
  const session = await requireSession();
  const id = parseWith(idParamSchema, (await params).id);
  const post = await getAdminPost(id, session);
  return toResponse(successPayload(post));
});

export const PUT = withRoute<Params>('/api/admin/posts/[id]', async (request, { params }) => {
  const session = await guardWrite(request);
  const id = parseWith(idParamSchema, (await params).id);
  const input = await parseJsonBody(request, postUpdateSchema);
  const updated = await updatePost(id, input, session);
  return toResponse(successPayload(updated));
});

export const DELETE = withRoute<Params>('/api/admin/posts/[id]', async (request, { params }) => {
  const session = await guardWrite(request);
  const id = parseWith(idParamSchema, (await params).id);
  const deleted = await softDeletePost(id, session);
  return toResponse(successPayload(deleted));
});