import { idParamSchema, postStatusSchemaInput } from '@/server/content/schemas';
import { guardWrite } from '@/server/content/write-guard';
import { withRoute } from '@/server/http/handler';
import { successPayload, toResponse } from '@/server/http/response';
import { parseJsonBody, parseWith } from '@/server/http/validation';
import { changePostStatus } from '@/server/services/post.service';

/**
 * 文章状态流转（发布 / 下架 / 归档 / 定时）。
 *
 * 单独一个接口而不是塞进 PUT：状态变化是独立业务动作（有自己的状态机与审计事件），
 * 混在字段更新里容易出现「保存正文时顺手把 status 改了」的意外。
 * 非法流转返回 409 INVALID_TRANSITION，details 里带 from / to / allowed。
 */
type Params = { params: Promise<{ id: string }> };

export const PATCH = withRoute<Params>('/api/admin/posts/[id]/status', async (request, { params }) => {
  const session = await guardWrite(request);
  const id = parseWith(idParamSchema, (await params).id);
  const input = await parseJsonBody(request, postStatusSchemaInput);
  const updated = await changePostStatus(id, input, session);
  return toResponse(successPayload(updated));
});