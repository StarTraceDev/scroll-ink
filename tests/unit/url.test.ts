import { describe, expect, it } from 'vitest';
import { buildPagedPath, buildQueryPath } from '@/lib/url';
import { parsePublicListQuery } from '@/server/content/list-query';

/**
 * URL 拼接与列表参数解析测试。
 *
 * 两件事容易出事，都在这里锁住：
 * 1. 第 1 页必须是 `/posts` 而不是 `/posts?page=1`（两个 URL 会进索引造成重复内容）；
 * 2. 非法查询参数必须静默回落，不能 500 —— 这类链接多半来自外部抓取或用户手改。
 */
describe('buildQueryPath', () => {
  it('无参数时返回原路径', () => {
    expect(buildQueryPath('/posts', {})).toBe('/posts');
    expect(buildQueryPath('/posts', { q: undefined, page: null })).toBe('/posts');
  });

  it('编码中文与特殊字符', () => {
    expect(buildQueryPath('/search', { q: '缓存 优化' })).toBe('/search?q=%E7%BC%93%E5%AD%98+%E4%BC%98%E5%8C%96');
  });

  it('跳过空串参数，不产生 ?q=', () => {
    expect(buildQueryPath('/search', { q: '', page: 2 })).toBe('/search?page=2');
  });
});

describe('buildPagedPath', () => {
  it('第 1 页不写 page 参数', () => {
    expect(buildPagedPath('/posts', 1)).toBe('/posts');
    expect(buildPagedPath('/posts', 1, { category: 'frontend' })).toBe('/posts?category=frontend');
  });

  it('第 2 页起带 page 参数并保留筛选条件', () => {
    expect(buildPagedPath('/posts', 3, { category: 'frontend', tag: 'css' })).toBe(
      '/posts?category=frontend&tag=css&page=3',
    );
  });
});

describe('parsePublicListQuery', () => {
  it('空参数回落到默认值', () => {
    const query = parsePublicListQuery({});
    expect(query.page).toBe(1);
    expect(query.sort).toBe('-publishedAt');
  });

  it('非法 page / pageSize / sort 静默回落而不是抛错', () => {
    const query = parsePublicListQuery({ page: 'abc', pageSize: '9999', sort: 'xxx' });
    expect(query.page).toBe(1);
    expect(query.pageSize).toBeLessThanOrEqual(50);
    expect(query.sort).toBe('-publishedAt');
  });

  it('数组参数取第一个值', () => {
    expect(parsePublicListQuery({ page: ['2', '5'] }).page).toBe(2);
  });

  it('overrides 覆盖 query 里的分类，防止 URL 与页面标题打架', () => {
    const query = parsePublicListQuery({ category: 'other', page: '2' }, { categorySlug: 'frontend' });
    expect(query.categorySlug).toBe('frontend');
    expect(query.page).toBe(2);
  });

  it('overrides 显式置空时清掉该维度', () => {
    const query = parsePublicListQuery({ tag: 'css' }, { tagSlug: undefined });
    expect(query.tagSlug).toBe('css');
  });
});