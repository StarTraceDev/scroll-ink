import { cx } from '@/lib/utils';

/**
 * 印章（L2 静态点缀层，docs/12 §2.2）。
 *
 * 为什么手写 SVG 而不是构建期跑 Paper.js 生成：印章是**版式元素**，
 * 它的形状、位置、尺寸要与标题行对齐，属于"画在页面上的东西"，
 * 不是"由文章数据长出来的东西"。放进运行时数据流反而每次都要重算。
 * 这里保持纯静态，构建期零脚本、运行时零成本，也不进 bundle 体积。
 */
export function InkSeal({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 64 64"
      aria-hidden="true"
      focusable="false"
      className={cx('ink-seal shrink-0', className)}
    >
      <rect x="1.4" y="1.4" width="61.2" height="61.2" rx="7" fill="none" stroke="currentColor" strokeWidth="2.6" />
      <rect x="6.2" y="6.2" width="51.6" height="51.6" rx="3.4" fill="none" stroke="currentColor" strokeWidth="0.9" opacity="0.55" />
      <text
        x="32"
        y="44.5"
        textAnchor="middle"
        fontSize="31"
        letterSpacing="1"
        fill="currentColor"
        style={{ fontFamily: 'var(--font-serif), serif' }}
      >
        墨
      </text>
    </svg>
  );
}
