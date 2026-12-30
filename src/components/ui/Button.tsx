import type { ComponentProps } from 'react';
import { cx } from '@/lib/utils';

type ButtonVariant = 'primary' | 'secondary' | 'ghost';
type ButtonSize = 'md' | 'lg';

type ButtonProps = ComponentProps<'button'> & {
  /** primary：页面主操作；secondary：并列操作；ghost：列表内轻量操作 */
  variant?: ButtonVariant;
  size?: ButtonSize;
};

/**
 * 基础按钮。
 * 约定：
 * - 三种变体都使用语义 token，不出现写死色值；
 * - 默认 type="button"，避免被包进表单时意外提交；
 * - 最小高度 44px（触控目标下限），焦点环由全局 :focus-visible 提供，这里不重复声明。
 */
const VARIANT_CLASS: Record<ButtonVariant, string> = {
  primary: 'bg-accent text-accent-fg hover:bg-accent-hover',
  secondary: 'border border-hairline-strong text-ink hover:bg-sunken/70',
  ghost: 'text-ink-muted hover:bg-sunken/70 hover:text-ink',
};

const SIZE_CLASS: Record<ButtonSize, string> = {
  md: 'min-h-11 px-4 text-meta',
  lg: 'min-h-13 px-6 text-body',
};

export function Button({
  variant = 'primary',
  size = 'md',
  className,
  type = 'button',
  ...rest
}: ButtonProps) {
  return (
    <button
      type={type}
      className={cx(
        'motion-fast inline-flex items-center justify-center gap-2 rounded-md font-medium',
        'disabled:pointer-events-none disabled:opacity-45',
        VARIANT_CLASS[variant],
        SIZE_CLASS[size],
        className,
      )}
      {...rest}
    />
  );
}