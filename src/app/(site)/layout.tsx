import type { ReactNode } from 'react';
import { SiteFooter } from '@/components/site/SiteFooter';
import { SiteHeader } from '@/components/site/SiteHeader';

/**
 * 前台外壳布局：页头 + 主内容 + 页脚。
 *
 * 为什么用 (site) 这样的路由组：后台 (admin) 需要完全不同的外壳，
 * 分组后两组各持布局、互不继承，URL 上也不会出现 /site 前缀。
 * flex + min-h-dvh 的组合保证内容不足一屏时页脚仍贴底，不出现「半截白」。
 */
export default function SiteLayout({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-dvh flex-col">
      {/* 跳转链接：键盘用户第一次 Tab 就能跳过导航直达正文，聚焦后才显形 */}
      <a
        href="#main"
        className="sr-only rounded-md bg-accent px-4 py-3 text-meta text-accent-fg focus:not-sr-only focus:absolute focus:top-3 focus:left-3 focus:z-50"
      >
        跳到正文
      </a>
      <SiteHeader />
      <main id="main" className="mx-auto w-full max-w-wide flex-1 px-[var(--gutter)]">
        {children}
      </main>
      <SiteFooter />
    </div>
  );
}