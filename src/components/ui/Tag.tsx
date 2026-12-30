import type { ComponentProps } from 'react';
import { cx } from '@/lib/utils';

type TagProps = ComponentProps<'span'> & {
  /** 高亮标签用 accent 描边，普通标签用中性描边 */
  tone?: 'neutral' | 'accent';
};

/**
 * 标签（分类 / 标签 / 状态）。
 * 约定：只做展示，不带交互；需要点击时用 <Link> 包一层或改用链接变体，
 * 避免「看起来像按钮其实是 span」造成的可达性缺失。
 */
export function Tag({ tone = 'neutral', className, ...rest }: TagProps) {
  return (
    <span
      className={cx(
        'inline-flex min-h-7 items-center rounded-pill border px-2.5 text-caption',
        tone === 'accent'
          ? 'border-accent/35 bg-accent/10 text-accent'
          : 'border-hairline bg-sunken/60 text-ink-muted',
        className,
      )}
      {...rest}
    />
  );
}