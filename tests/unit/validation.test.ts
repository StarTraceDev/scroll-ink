import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { ApiError } from '@/server/http/errors';
import {
  formatIssues,
  parseJsonBody,
  parseSearchParams,
  parseWith,
} from '@/server/http/validation';

/**
 * 校验封装测试。
 * 关键约束：任何校验失败都必须变成 VALIDATION_ERROR(422)，
 * 而不是让 ZodError 冒泡成 500 —— 这是最容易踩的坑。
 */
const schema = z.object({
  title: z.string().min(1, '标题必填').max(10, '标题过长'),
  page: z.coerce.number().int().min(1).default(1),
});

/** 断言抛出的是 ApiError 并返回它，便于继续断言 code / details */
function catchApiError(fn: () => unknown): ApiError {
  try {
    fn();
  } catch (error) {
    if (error instanceof ApiError) return error;
    throw error;
  }
  throw new Error('预期抛出 ApiError，但没有抛出');
}

describe('parseWith', () => {
  it('校验通过时返回值与类型转换结果', () => {
    const result = parseWith(schema, { title: '水墨', page: '2' });
    expect(result).toEqual({ title: '水墨', page: 2 });
  });

  it('缺省字段走 schema 默认值', () => {
    expect(parseWith(schema, { title: '水墨' }).page).toBe(1);
  });

  it('校验失败抛 422，details 为字段级问题数组', () => {
    const error = catchApiError(() => parseWith(schema, { title: '' }));
    expect(error.code).toBe('VALIDATION_ERROR');
    expect(error.status).toBe(422);
    expect(error.details).toEqual([{ path: 'title', message: '标题必填' }]);
  });

  it('多个字段同时失败时逐条列出', () => {
    const error = catchApiError(() => parseWith(schema, { title: '', page: '0' }));
    const details = error.details as Array<{ path: string; message: string }>;
    expect(details.map((item) => item.path).sort()).toEqual(['page', 'title']);
    expect(details).toHaveLength(2);
  });
});

describe('parseJsonBody', () => {
  it('合法 JSON 且字段合规时返回解析结果', async () => {
    const request = new Request('http://localhost/api/posts', {
      method: 'POST',
      body: JSON.stringify({ title: '水墨', page: 3 }),
    });
    await expect(parseJsonBody(request, schema)).resolves.toEqual({ title: '水墨', page: 3 });
  });

  it('请求体不是 JSON 时按 BAD_REQUEST 处理', async () => {
    const request = new Request('http://localhost/api/posts', {
      method: 'POST',
      body: 'not-json',
    });
    await expect(parseJsonBody(request, schema)).rejects.toMatchObject({
      code: 'BAD_REQUEST',
      status: 400,
    });
  });

  it('JSON 合法但字段不合规时是 VALIDATION_ERROR', async () => {
    const request = new Request('http://localhost/api/posts', {
      method: 'POST',
      body: JSON.stringify({ title: '' }),
    });
    await expect(parseJsonBody(request, schema)).rejects.toMatchObject({
      code: 'VALIDATION_ERROR',
      status: 422,
    });
  });
});

describe('parseSearchParams', () => {
  it('从 URL 读取查询串并做数字转换', () => {
    const result = parseSearchParams('http://localhost/api/posts?title=水墨&page=5', schema);
    expect(result).toEqual({ title: '水墨', page: 5 });
  });

  it('支持直接传 URLSearchParams', () => {
    const params = new URLSearchParams({ title: '归档' });
    expect(parseSearchParams(params, schema).page).toBe(1);
  });

  it('不合规的查询串同样是 422', () => {
    const error = catchApiError(() =>
      parseSearchParams('http://localhost/api/posts?title=%E6%B0%B4%E5%A2%A8&page=0', schema),
    );
    expect(error.status).toBe(422);
  });
});

describe('formatIssues', () => {
  it('根级错误用 (root) 占位，避免空字符串路径', () => {
    const result = z.string().safeParse(123);
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(formatIssues(result.error)).toEqual([{ path: '(root)', message: expect.any(String) }]);
    }
  });
});
