import { describe, expect, it } from 'vitest';
import { Errors } from '@/server/http/errors';
import { failurePayload, successPayload, toResponse } from '@/server/http/response';

/**
 * 统一响应体测试。
 * 断言对象结构而不是字符串，避免文案微调就把测试打挂。
 */
describe('successPayload', () => {
  it('默认 200，body 为 { ok, data }，并禁用缓存', () => {
    const payload = successPayload({ id: 'p1' });
    expect(payload.status).toBe(200);
    expect(payload.body).toEqual({ ok: true, data: { id: 'p1' } });
    expect(payload.headers['Cache-Control']).toBe('no-store');
    expect(payload.headers['Content-Type']).toContain('application/json');
  });

  it('列表接口带 meta', () => {
    const meta = { page: 1, pageSize: 10, total: 23, totalPages: 3 };
    const payload = successPayload([{ id: 'p1' }], { meta });
    expect(payload.body).toEqual({ ok: true, data: [{ id: 'p1' }], meta });
  });

  it('可自定义状态码（创建资源用 201）', () => {
    expect(successPayload({ id: 'p1' }, { status: 201 }).status).toBe(201);
  });
});

describe('failurePayload', () => {
  it('结构为 { ok: false, error: { code, message } }', () => {
    const payload = failurePayload(Errors.notFound('文章'));
    expect(payload.status).toBe(404);
    expect(payload.body).toEqual({
      ok: false,
      error: { code: 'NOT_FOUND', message: '文章不存在' },
    });
  });

  it('details 存在时才出现在响应体里', () => {
    const payload = failurePayload(Errors.validation([{ path: 'title', message: '必填' }]));
    expect(payload.status).toBe(422);
    const body = payload.body as { error: { details?: unknown } };
    expect(body.error.details).toEqual([{ path: 'title', message: '必填' }]);

    const noDetails = failurePayload(Errors.unauthorized());
    expect('details' in (noDetails.body as { error: Record<string, unknown> }).error).toBe(false);
  });

  it('未知异常转 500，且响应体不含堆栈', () => {
    const payload = failurePayload(new Error('SELECT * FROM users 失败'));
    expect(payload.status).toBe(500);
    const text = JSON.stringify(payload.body);
    expect(text).not.toContain('SELECT');
    expect(text).toContain('INTERNAL_ERROR');
  });
});

describe('toResponse', () => {
  it('输出标准 Response，状态码与请求头透传', async () => {
    const response = toResponse(successPayload({ ok: 1 }));
    expect(response.status).toBe(200);
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    await expect(response.json()).resolves.toEqual({ ok: true, data: { ok: 1 } });
  });

  it('BigInt 字段序列化为字符串而不是抛错', async () => {
    const response = toResponse(successPayload({ viewCount: 12n }));
    const body = (await response.json()) as { data: { viewCount: string } };
    expect(body.data.viewCount).toBe('12');
  });
});
