/**
 * 分页组件的页码窗口计算（配合 `components/site/Pagination.tsx`）。
 *
 * 为什么抽成纯函数：页码窗口是「看似简单、边界最多」的一段逻辑 ——
 * 第一页、最后一页、总页数不足一屏、当前页贴边时省略号该出现在哪一侧，
 * 组合起来有十几种情况。写成纯函数后可以逐条断言，组件本身只做渲染。
 *
 * 输出里 `'gap-left'` / `'gap-right'` 是不带链接的省略号占位（不可点，也不参与键盘 Tab）。
 */

export type PageToken = number | 'gap-left' | 'gap-right';

/** 当前页两侧各展开多少页 */
export const PAGE_WINDOW_SPAN = 1;
/** 首尾固定保留的页数（用于让「1 …」「… N」始终可见） */
export const PAGE_EDGE_COUNT = 1;

/**
 * 计算页码序列。
 *
 * 规则：
 * - 总页数 ≤ 7 时全部列出，不出现省略号；
 * - 否则保留首页与末页，中间是一个以当前页为中心、跨度 2*span+1 的窗口；
 * - 窗口与首/末页之间的空缺用省略号占位；
 * - 边界安全：current 超出范围会被夹到 [1, totalPages]；totalPages ≤ 0 返回空数组，
 *   调用方据此不渲染分页条（空列表不该出现「第 1 / 0 页」）。
 */
export function buildPageWindow(
  current: number,
  totalPages: number,
  span: number = PAGE_WINDOW_SPAN,
): PageToken[] {
  if (!Number.isFinite(totalPages) || totalPages <= 0) return [];

  const total = Math.floor(totalPages);
  const safeSpan = Math.max(0, Math.floor(span));
  const active = Math.min(Math.max(Math.floor(current) || 1, 1), total);

  /** 页数不多时全量展示，避免「1 … 3 … 5」这种反直觉输出 */
  const allVisible = 2 * safeSpan + 2 * PAGE_EDGE_COUNT + 3;
  if (total <= allVisible) {
    return Array.from({ length: total }, (_, index) => index + 1);
  }

  const pages = new Set<number>();
  for (let page = 1; page <= PAGE_EDGE_COUNT; page += 1) pages.add(page);
  for (let page = total - PAGE_EDGE_COUNT + 1; page <= total; page += 1) pages.add(page);
  for (let page = active - safeSpan; page <= active + safeSpan; page += 1) {
    if (page >= 1 && page <= total) pages.add(page);
  }

  const sorted = Array.from(pages).sort((a, b) => a - b);
  const tokens: PageToken[] = [];
  let previous = 0;
  for (const page of sorted) {
    if (previous > 0) {
      if (page - previous === 2) {
        // 只隔了一页时直接把那一页补上，比省略号更清楚（「4 5」比「4 … 5」好读）
        tokens.push(previous + 1);
      } else if (page - previous > 2) {
        // 缺口在当前页之前记 gap-left，之后记 gap-right，便于样式与无障碍标签区分
        tokens.push(previous < active ? 'gap-left' : 'gap-right');
      }
    }
    tokens.push(page);
    previous = page;
  }

  return tokens;
}

/**
 * 规范化页码参数。
 *
 * 页面上的 `?page=` 是用户可改的字符串：非数字、负数、超出总页数都常见。
 * 这里统一夹到合法范围，避免「page=999 返回空列表 + 一个坏掉的分页条」。
 * `totalPages` 为 0（空列表）时返回 1，让页面仍能正常渲染。
 */
export function normalizePage(raw: string | number | undefined | null, totalPages: number): number {
  const parsed = typeof raw === 'number' ? raw : Number.parseInt(String(raw ?? ''), 10);
  const total = Math.max(0, Math.floor(totalPages));
  if (!Number.isFinite(parsed) || parsed < 1) return total === 0 ? 1 : 1;
  return total === 0 ? 1 : Math.min(Math.floor(parsed), total);
}