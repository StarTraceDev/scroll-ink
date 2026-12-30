import { guardWrite } from '@/server/content/write-guard';
import { withRoute } from '@/server/http/handler';
import { successPayload, toResponse } from '@/server/http/response';
import { deleteMedia } from '@/server/media/service';

/**
 * 删除媒体（软删除）。
 *
 * 被文章引用时返回 409 并附上文章清单（details.posts），
 * 让用户先去改文章，而不是把正文里的图静默抽走。
 */
export const DELETE = withRoute<{ params: Promise<{ id: string }> }>(
  '/api/admin/media/[id]',
  async (request, { params }) => {
    const session = await guardWrite(request);
    const { id } = await params;
    const result = await deleteMedia(id, session);
    return toResponse(successPayload(result));
  },
);