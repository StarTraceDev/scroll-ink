import { describe, expect, it } from 'vitest';
import {
  ApiError,
  ERROR_CODES,
  ERROR_DEFAULT_MESSAGE,
  ERROR_STATUS,
  Errors,
  codeFromStatus,
  toApiError,
} from '@/server/http/errors';

/**
 * 错误码体系测试。
 * 重点保证：错误码、状态码、默认文案三者一一对应且没有遗漏，
 * 否则会出现「前端拿不到 code」或「500 被当成 400」这类线上问题。
 */
describe('错误码表', () => {
  it('每个错误码都有对应的状态码与默认文案', () => {
    for (const code of ERROR_CODES) {
      expect(ERROR_STATUS[code]).toBeTypeOf('number');
      expect(ERROR_DEFAULT_MESSAGE[code]).toBeTypeOf('string');
      expect(ERROR_DEFAULT_MESSAGE[code].length).toBeGreaterThan(0);
    }
  });

  it('状态码与 05 文档约定一致', () => {
    expect(ERROR_STATUS.BAD_REQUEST).toBe(400);
    expect(ERROR_STATUS.UNAUTHORIZED).toBe(401);
    expect(ERROR_STATUS.FORBIDDEN).toBe(403);
    expect(ERROR_STATUS.NOT_FOUND).toBe(404);
    expect(ERROR_STATUS.CONFLICT).toBe(409);
    expect(ERROR_STATUS.VALIDATION_ERROR).toBe(422);
    expect(ERROR_STATUS.RATE_LIMITED).toBe(429);
    expect(ERROR_STATUS.INTERNAL_ERROR).toBe(500);
  });
});

describe('ApiError', () => {
  it('不传 message 时使用错误码默认文案', () => {
    const error = new ApiError('NOT_FOUND');
    expect(error.message).toBe(ERROR_DEFAULT_MESSAGE.NOT_FOUND);
    expect(error.status).toBe(404);
    expect(error.code).toBe('NOT_FOUND');
  });

  it('自定义 message 与 details 原样保留', () => {
    const error = new ApiError('VALIDATION_ERROR', {
      message: '标题不能为空',
      details: [{ path: 'title', message: '必填' }],
    });
    expect(error.message).toBe('标题不能为空');
    expect(error.details).toEqual([{ path: 'title', message: '必填' }]);
  });

  it('Errors 快捷构造器拼接出可读文案', () => {
    expect(Errors.notFound('文章').message).toBe('文章不存在');
    expect(Errors.notFound().message).toBe('资源不存在');
    expect(Errors.validation([{ path: 'slug', message: '格式不符' }]).code).toBe(
      'VALIDATION_ERROR',
    );
  });
});

describe('toApiError', () => {
  it('ApiError 原样返回（保留 code 与 details）', () => {
    const original = Errors.conflict('slug 已存在');
    expect(toApiError(original)).toBe(original);
  });

  it('普通异常统一归为 INTERNAL_ERROR，且不泄露原始信息', () => {
    const apiError = toApiError(new Error('connect ECONNREFUSED 127.0.0.1:5433'));
    expect(apiError.code).toBe('INTERNAL_ERROR');
    expect(apiError.status).toBe(500);
    expect(apiError.message).toBe(ERROR_DEFAULT_MESSAGE.INTERNAL_ERROR);
    expect(apiError.message).not.toContain('ECONNREFUSED');
  });

  it('非 Error 的抛出物也能归一化', () => {
    expect(toApiError('字符串异常').code).toBe('INTERNAL_ERROR');
    expect(toApiError(undefined).status).toBe(500);
  });
});

describe('codeFromStatus', () => {
  it('已映射状态码反查正确', () => {
    expect(codeFromStatus(400)).toBe('BAD_REQUEST');
    expect(codeFromStatus(404)).toBe('NOT_FOUND');
    expect(codeFromStatus(422)).toBe('VALIDATION_ERROR');
    expect(codeFromStatus(429)).toBe('RATE_LIMITED');
  });

  it('未映射的 4xx 归为 BAD_REQUEST，5xx 归为 INTERNAL_ERROR', () => {
    expect(codeFromStatus(418)).toBe('BAD_REQUEST');
    expect(codeFromStatus(405)).toBe('BAD_REQUEST');
    expect(codeFromStatus(503)).toBe('INTERNAL_ERROR');
  });
});
