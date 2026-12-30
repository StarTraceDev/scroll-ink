import { describe, expect, it } from 'vitest';
import {
  buildPaginationMeta,
  PAGE_SIZE_ADMIN_MAX,
  PAGE_SIZE_PUBLIC_MAX,
  paginationSchema,
  toPrismaPagination,
} from '@/server/content/pagination';
import { adminPostListQuerySchema, parsePostSort, publicPostListQuerySchema } from '@/server/content/schemas';
import { parseWith } from '@/server/http/validation';

const publicSchema = paginationSchema(PAGE_SIZE_PUBLIC_MAX);
const adminSchema = paginationSchema(PAGE_SIZE_ADMIN_MAX);

/** 校验失败一律是 VALIDATION_ERROR（422），不是 500 */
function expectValidationError(input: Record<string, unknown>, schema = publicSchema) {
  try {
    parseWith(schema, input);
    throw new Error('应当校验失败');
  } catch (error) {
    expect(error).toMatchObject({ code: 'VALIDATION_ERROR', status: 422 });
  }
}

describe('分页参数边界', () => {
  it('缺省时使用默认值 1 / 10', () => {
    expect(parseWith(publicSchema, {})).toEqual({ page: 1, pageSize: 10 });
  });

  it('接受字符串数字（查询串里的值天然是字符串）', () => {
    expect(parseWith(publicSchema, { page: '3', pageSize: '20' })).toEqual({ page: 3, pageSize: 20 });
  });

  it('pageSize=0 被拒', () => expectValidationError({ pageSize: '0' }));
  it('pageSize 为负数被拒', () => expectValidationError({ pageSize: '-5' }));
  it('公开接口 pageSize=51 超上限被拒', () => expectValidationError({ pageSize: '51' }));
  it('公开接口 pageSize=50 正好通过', () => {
    expect(parseWith(publicSchema, { pageSize: '50' }).pageSize).toBe(50);
  });
  it('后台接口 pageSize=100 通过、101 被拒', () => {
    expect(parseWith(adminSchema, { pageSize: '100' }).pageSize).toBe(100);
    expectValidationError({ pageSize: '101' }, adminSchema);
  });
  it('pageSize=100000 这种拖库请求被拒', () => expectValidationError({ pageSize: '100000' }));
  it('page=0 被拒', () => expectValidationError({ page: '0' }));
  it('page 超过 1000 被拒（深翻页没有意义且会拖慢查询）', () => expectValidationError({ page: '1001' }));
  it('非数字被拒', () => expectValidationError({ page: 'abc' }));
  it('小数被拒', () => expectValidationError({ pageSize: '10.5' }));
});

describe('分页元信息', () => {
  it('总数 0 时 totalPages 记 0', () => {
    expect(buildPaginationMeta({ page: 1, pageSize: 10 }, 0)).toEqual({
      page: 1,
      pageSize: 10,
      total: 0,
      totalPages: 0,
    });
  });

  it('21 条 / 每页 10 → 3 页', () => {
    expect(buildPaginationMeta({ page: 2, pageSize: 10 }, 21)).toMatchObject({
      total: 21,
      totalPages: 3,
    });
  });

  it('skip / take 与页码一致', () => {
    expect(toPrismaPagination({ page: 1, pageSize: 10 })).toEqual({ skip: 0, take: 10 });
    expect(toPrismaPagination({ page: 4, pageSize: 25 })).toEqual({ skip: 75, take: 25 });
  });
});

describe('排序白名单', () => {
  const fallback = { field: 'updatedAt' as const, direction: 'desc' as const };

  it('前缀 - 表示倒序', () => {
    expect(parsePostSort('-publishedAt', fallback)).toEqual({ field: 'publishedAt', direction: 'desc' });
    expect(parsePostSort('publishedAt', fallback)).toEqual({ field: 'publishedAt', direction: 'asc' });
  });

  it('未知字段回落到 fallback，不把原字符串拼进查询', () => {
    expect(parsePostSort('content; drop table posts', fallback)).toEqual(fallback);
    expect(parsePostSort('-passwordHash', fallback)).toEqual(fallback);
  });

  it('查询 schema 只接受白名单内的排序值', () => {
    expect(() => parseWith(publicPostListQuerySchema, { sort: 'passwordHash' })).toThrow();
    expect(parseWith(publicPostListQuerySchema, {}).sort).toBe('-publishedAt');
  });

  it('后台列表默认按更新时间倒序', () => {
    expect(parseWith(adminPostListQuerySchema, {}).sort).toBe('-updatedAt');
  });
});

describe('筛选参数边界', () => {
  it('关键词超 100 字符被拒', () => expectValidationError({ q: 'x'.repeat(101) }, publicPostListQuerySchema));
  it('关键词 100 字符通过', () => {
    expect(parseWith(publicPostListQuerySchema, { q: 'x'.repeat(100) }).q).toHaveLength(100);
  });
  it('后台 status=all 合法，非法状态被拒', () => {
    expect(parseWith(adminPostListQuerySchema, { status: 'all' }).status).toBe('all');
    expect(() => parseWith(adminPostListQuerySchema, { status: 'deleted' })).toThrow();
  });
});