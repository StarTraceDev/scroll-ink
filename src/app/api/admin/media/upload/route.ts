import { guardWrite } from '@/server/content/write-guard';
import { withRoute } from '@/server/http/handler';
import { Errors } from '@/server/http/errors';
import { successPayload, toResponse } from '@/server/http/response';
import { MAX_REQUEST_BYTES, MAX_UPLOAD_BYTES } from '@/server/media/image';
import { consumeUploadQuota } from '@/server/media/rate-limit';
import { uploadMedia } from '@/server/media/service';

/**
 * 图片上传（multipart，字段名 file）。
 *
 * 执行顺序：登录 + CSRF（guardWrite）→ 配额（限流）→ 解析表单 → 交给媒体服务做安全校验。
 * 配额放在解析表单之前：解析 multipart 本身就要吃内存与 CPU，先拦住高频调用再谈内容。
 *
 * 体积有两道关：先用 Content-Length 做粗筛，再在服务层用 buffer.byteLength 定论。
 * 不能只靠后一道 —— 请求体过大时 Next 会在 `request.formData()` 里直接抛错，
 * 落到 catch 分支就变成"格式不对"的 400，把"文件太大"这个真实原因盖掉了。
 * 也不能只靠前一道 —— Content-Length 可以缺失或撒谎，真实字节数只有 buffer 说了算。
 */
export const POST = withRoute('/api/admin/media/upload', async (request) => {
  const session = await guardWrite(request);
  await consumeUploadQuota(session.userId);

  const declaredLength = Number(request.headers.get('content-length') ?? '');
  if (Number.isFinite(declaredLength) && declaredLength > MAX_REQUEST_BYTES) {
    throw Errors.payloadTooLarge('上传内容过大', {
      maxBytes: MAX_UPLOAD_BYTES,
      maxRequestBytes: MAX_REQUEST_BYTES,
      receivedBytes: declaredLength,
    });
  }

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    throw Errors.badRequest('请求必须是 multipart/form-data 并且带 file 字段');
  }

  const file = form.get('file');
  if (!(file instanceof File)) {
    throw Errors.validation([{ path: 'file', message: '缺少文件字段 file' }]);
  }

  const buffer = Buffer.from(await file.arrayBuffer());
  const media = await uploadMedia(
    { buffer, filename: file.name, declaredMime: file.type },
    session,
  );

  return toResponse(successPayload(media, { status: 201 }));
});