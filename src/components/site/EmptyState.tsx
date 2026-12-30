import Link from 'next/link';
import type { ReactNode } from 'react';

/**
 * 空状态。
 *
 * 规则来自 docs/08 §5.5：每个列表都必须有空态文案与行动引导，不留白屏。
 * 这里刻意不用插画 —— 站点视觉是水墨风格，一张彩色空态图会破坏版式；
 * 用一条短横线 + 两句文案，与全站的排版语言一致。
 */
export type EmptyStateProps = {
  /** 标题，如「这个分类下还没有文章」 */
  title: string;
  /** 一句解释，说明为什么是空的、接下来可以做什么 */
  description?: string;
  /** 行动入口，通常是返回列表或去搜索 */
  action?: { href: string; label: string };
  children?: ReactNode;
};

export function EmptyState({ title, description, action, children }: EmptyStateProps) {
  return (
    <div className="mt-14 rounded-card border border-dashed border-hairline px-[var(--gutter)] py-12 text-center">
      <span aria-hidden="true" className="mx-auto block h-px w-10 bg-hairline-strong" />
      <p className="mt-6 font-serif text-h3 text-ink-strong">{title}</p>
      {description ? <p className="mx-auto mt-3 max-w-prose text-body text-ink-muted">{description}</p> : null}
      {action ? (
        <Link
          href={action.href}
          className="motion-fast mt-6 inline-flex min-h-11 items-center rounded-full border border-hairline px-5 text-meta text-ink hover:border-accent hover:text-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
        >
          {action.label}
        </Link>
      ) : null}
      {children}
    </div>
  );
}