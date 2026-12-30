import { z } from 'zod';
import { guardWrite } from '@/server/content/write-guard';
import { renderMarkdown } from '@/lib/markdown';
import { withRoute } from '@/server/http/handler';
import { successPayload, toResponse } from '@/server/http/response';
import { parseJsonBody } from '@/server/http/validation';

/**
 * 编辑器预览（后台）。
 *
 * 存在的唯一目的：让预览与正式渲染走**同一条**管线。前端绝不能自己引一套 Markdown 解析，
 * 否则「预览好好的，发布后样式/锚点/消毒结果不一样」是必然结果，而且极难复现。
 *
 * 走 POST 而不是 GET：正文可能很长，塞进 query 会撞 URL 长度上限；同时也顺带要求 CSRF
 * （虽然是只读渲染，但它是消耗 CPU 的渲染，和写接口一样需要防跨站触发）。
 */
const previewSchema = z.object({
  content: z.string().max(200_000, '正文过长').default(''),
});

export const POST = withRoute('/api/admin/preview', async (request) => {
  await guardWrite(request);
  const { content } = await parseJsonBody(request, previewSchema);
  const rendered = await renderMarkdown(content);

  return toResponse(
    successPayload({
      html: rendered.html,
      toc: rendered.toc,
      wordCount: rendered.wordCount,
      readingTime: rendered.readingTime,
    }),
  );
});