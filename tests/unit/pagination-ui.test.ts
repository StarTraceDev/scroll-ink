import { describe, expect, it } from 'vitest';
import { buildPageWindow, normalizePage } from '@/lib/pagination-ui';

/**
 * 分页窗口与页码规范化测试。
 *
 * 这组断言的目的是锁住「边界不可点、当前页必现、省略号位置正确」三条行为：
 * 分页是典型的「看起来只是渲染数字」的组件，真正出错的地方全在边界。
 */
describe('buildPageWindow', () => {
  it('页数少时全量列出，不出现省略号', () => {
    expect(buildPageWindow(1, 1)).toEqual([1]);
    expect(buildPageWindow(3, 5)).toEqual([1, 2, 3, 4, 5]);
    expect(buildPageWindow(1, 7)).toEqual([1, 2, 3, 4, 5, 6, 7]);
  });

  it('当前页在开头时只在末尾出现一个省略号', () => {
    const tokens = buildPageWindow(1, 20);
    expect(tokens[0]).toBe(1);
    expect(tokens).toContain('gap-right');
    expect(tokens).not.toContain('gap-left');
    expect(tokens).toContain(20);
  });

  it('当前页在末尾时只在开头出现一个省略号', () => {
    const tokens = buildPageWindow(20, 20);
    expect(tokens).not.toContain('gap-right');
    expect(tokens).toContain('gap-left');
    expect(tokens).toContain(20);
  });

  it('当前页在中间时两侧都可能有省略号，且当前页一定在窗口里', () => {
    const tokens = buildPageWindow(10, 20);
    expect(tokens).toContain(10);
    expect(tokens).toContain(1);
    expect(tokens).toContain(20);
    expect(tokens).toContain('gap-left');
    expect(tokens).toContain('gap-right');
  });

  it('只隔一页时补上序号而不是省略号（4 5 比 4 … 5 更好读）', () => {
    // 总页数 9、当前页 3、跨度 1：窗口 2~4，末页 9 → 4 与 9 之间缺口用省略号
    expect(buildPageWindow(3, 9)).toEqual([1, 2, 3, 4, 'gap-right', 9]);
  });

  it('当前页超出范围时被夹到合法区间，不产生越界链接', () => {
    expect(buildPageWindow(999, 5)).toEqual([1, 2, 3, 4, 5]);
    expect(buildPageWindow(0, 5)).toEqual([1, 2, 3, 4, 5]);
    expect(buildPageWindow(-3, 5)).toEqual([1, 2, 3, 4, 5]);
  });

  it('总页数为 0 或非法时返回空数组（空列表不渲染分页条）', () => {
    expect(buildPageWindow(1, 0)).toEqual([]);
    expect(buildPageWindow(1, -1)).toEqual([]);
    expect(buildPageWindow(1, Number.NaN)).toEqual([]);
  });

  it('页码序列严格递增且不含重复项', () => {
    const tokens = buildPageWindow(7, 30, 2).filter((token): token is number => typeof token === 'number');
    const sorted = [...tokens].sort((a, b) => a - b);
    expect(tokens).toEqual(sorted);
    expect(new Set(tokens).size).toBe(tokens.length);
  });
});

describe('normalizePage', () => {
  it('非法输入回落到第 1 页', () => {
    expect(normalizePage('abc', 10)).toBe(1);
    expect(normalizePage(undefined, 10)).toBe(1);
    expect(normalizePage(null, 10)).toBe(1);
    expect(normalizePage('0', 10)).toBe(1);
    expect(normalizePage('-5', 10)).toBe(1);
  });

  it('超出总页数时夹到最后一页', () => {
    expect(normalizePage('999', 4)).toBe(4);
    expect(normalizePage(4, 4)).toBe(4);
  });

  it('空列表也返回 1，页面照常渲染', () => {
    expect(normalizePage('3', 0)).toBe(1);
    expect(normalizePage(undefined, 0)).toBe(1);
  });

  it('合法页码原样返回', () => {
    expect(normalizePage('2', 5)).toBe(2);
    expect(normalizePage(3, 5)).toBe(3);
  });
});