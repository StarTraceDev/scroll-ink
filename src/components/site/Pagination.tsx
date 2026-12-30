import Link from 'next/link';
import { buildPageWindow } from '@/lib/pagination-ui';
import { cx } from '@/lib/utils';

/**
 * 分页条（服务端组件）。
 *
 * 设计要点：
 * - 链接由 `hrefFor` 生成，页面自己决定带哪些查询参数（列表页带 category/tag，搜索页带 q），
 *   组件不猜 URL 结构；
 * - 边界状态用 `<span aria-disabled>` 而不是「可点的死链接」：上一页在首页、
 *   下一页在末页时，链接点不动会比点一下报错体验好，且屏幕阅读器能读到禁用语义；
 * - 当前页用 `aria-current="page"` + 实心样式双重标注，不依赖颜色区分；
 * - 每个页码都是 44px 高的触控目标（移动端规范见 docs/08 §2.3）。
 *
 * 页码范围由 `buildPageWindow` 计算（纯函数，单测覆盖边界）。
 */

export type PaginationProps = {
  page: number;
  totalPages: number;
  /** 生成某页的链接；返回 null 表示该页不可链接（用于极端兜底） */
  hrefFor: (page: number) => string;
  /** 无障碍标签，默认「分页」；同一页面出现两个分页条时需区分 */
  ariaLabel?: string;
  className?: string;
};

/** 不可点状态的统一样式：灰、无 hover、保留占位高度保证对齐 */
const disabledClass =
  'inline-flex min-h-11 min-w-11 items-center justify-center rounded-md px-3 text-meta text-ink-faint';

const linkClass =
  'motion-fast inline-flex min-h-11 min-w-11 items-center justify-center rounded-md border border-hairline px-3 text-meta text-ink-muted hover:border-accent hover:text-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent';

export function Pagination({
  page,
  totalPages,
  hrefFor,
  ariaLabel = '分页',
  className,
}: PaginationProps) {
  // 只有一页时不渲染分页条：一个「1」孤零零杵在页面底部反而让人以为还有内容
  if (totalPages <= 1) return null;

  const tokens = buildPageWindow(page, totalPages);
  const hasPrev = page > 1;
  const hasNext = page < totalPages;

  return (
    <nav aria-label={ariaLabel} className={cx('flex flex-wrap items-center gap-2', className)}>
      {hasPrev ? (
        <Link href={hrefFor(page - 1)} rel="prev" className={linkClass}>
          <span aria-hidden="true">←</span>
          <span className="ml-1">上一页</span>
        </Link>
      ) : (
        <span className={disabledClass} aria-disabled="true">
          <span aria-hidden="true">←</span>
          <span className="ml-1">上一页</span>
        </span>
      )}

      <ol className="flex flex-wrap items-center gap-1">
        {tokens.map((token, index) => {
          if (typeof token !== 'number') {
            return (
              <li key={`gap-${index}`} aria-hidden="true" className="px-1 text-meta text-ink-faint">
                …
              </li>
            );
          }

          const isCurrent = token === page;
          return (
            <li key={token}>
              {isCurrent ? (
                <span
                  aria-current="page"
                  className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-md bg-accent px-3 text-meta text-accent-fg"
                >
                  {token}
                </span>
              ) : (
                <Link
                  href={hrefFor(token)}
                  className={cx(linkClass, 'border-transparent')}
                  aria-label={`第 ${token} 页`}
                >
                  {token}
                </Link>
              )}
            </li>
          );
        })}
      </ol>

      {hasNext ? (
        <Link href={hrefFor(page + 1)} rel="next" className={linkClass}>
          <span className="mr-1">下一页</span>
          <span aria-hidden="true">→</span>
        </Link>
      ) : (
        <span className={disabledClass} aria-disabled="true">
          <span className="mr-1">下一页</span>
          <span aria-hidden="true">→</span>
        </span>
      )}
    </nav>
  );
}