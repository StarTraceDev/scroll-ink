import type { ReactNode } from 'react';
import { SiteFooter } from '@/components/site/SiteFooter';
import { SiteHeader } from '@/components/site/SiteHeader';
import { cx } from '@/lib/utils';

/**
 * 前台外壳：跳到正文链接 + 页头 + 主内容 + 页脚。
 *
 * 为什么抽成组件而不是只留在 (site)/layout.tsx 里：
 * 首页要「满屏画面 + 悬浮页头 + 画面之后再接站点内容」，与常规页面的
 * 「版心约束 + 粘性页头」是同一套外壳的两种参数，而不是另一套外壳。
 * 抽出来后首页与 (site) 布局共用同一份 DOM 结构，页头、页脚、跳转链接只有一处定义。
 *
 * flex + min-h-dvh 保证内容不足一屏时页脚仍贴底，不出现「半截白」。
 */
export type SiteShellProps = {
  children: ReactNode;
  /** 页头浮在内容之上（首页全屏画布用），默认占据文档流高度 */
  overlayHeader?: boolean;
  /** 主内容取消版心与页边距（首页水墨舞台需要通栏），默认走全站统一的 max-w-wide */
  bleedMain?: boolean;
};

export function SiteShell({ children, overlayHeader = false, bleedMain = false }: SiteShellProps) {
  return (
    <div className="flex min-h-dvh flex-col">
      {/* 跳转链接：键盘用户第一次 Tab 就能跳过导航直达正文，聚焦后才显形 */}
      <a
        href="#main"
        className="sr-only rounded-md bg-accent px-4 py-3 text-meta text-accent-fg focus:not-sr-only focus:absolute focus:top-3 focus:left-3 focus:z-50"
      >
        跳到正文
      </a>
      <SiteHeader variant={overlayHeader ? 'overlay' : 'default'} />
      <main
        id="main"
        className={cx(
          'flex-1',
          !bleedMain && 'mx-auto w-full max-w-wide px-[var(--gutter)]',
        )}
      >
        {children}
      </main>
      <SiteFooter />
    </div>
  );
}
