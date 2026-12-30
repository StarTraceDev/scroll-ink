import { requireSession } from '@/server/auth/session';
import { idParamSchema } from '@/server/content/schemas';
import { withRoute } from '@/server/http/handler';
import { successPayload, toResponse } from '@/server/http/response';
import { parseWith } from '@/server/http/validation';
import { getPostRevision } from '@/server/services/post.service';

/**
 * 某一版修订的正文。用于「回滚前先看看当时写了什么」。
 *
 * 本模块只提供查看，不提供回滚写入：回滚等于一次全量正文覆盖，
 * 需要单独的二次确认交互与审计，留到编辑器模块一起做（如实记录在模块说明里）。
 */
type Params = { params: Promise<{ id: string; revisionId: string }> };

export const GET = withRoute<Params>(
  '/api/admin/posts/[id]/revisions/[revisionId]',
  async (_request, { params }) => {
    const session = await requireSession();
    const resolved = await params;
    const postId = parseWith(idParamSchema, resolved.id);
    const revisionId = parseWith(idParamSchema, resolved.revisionId);
    const revision = await getPostRevision(postId, revisionId, session);
    return toResponse(successPayload(revision));
  },
);