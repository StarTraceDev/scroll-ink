import type { ReactNode } from 'react';
import { SiteFooter } from '@/components/site/SiteFooter';
import { SiteHeader } from '@/components/site/SiteHeader';

/**
 * 前台外壳布局：页头 + 主内容 + 页脚。
 *
 * 为什么用 (site) 这样的路由组：后台 (admin) 需要完全不同的外壳，
 * 分组后两组各持布局、互不继承，URL 上也不会出现 /site 前缀。
 */
export default function SiteLayout({ children }: { children: ReactNode }) {
  return (
    <>
      {/* 跳转链接：键盘用户第一次 Tab 就能跳过导航直达正文 */}
      <a
        href="#main"
        className="sr-only rounded-md border border-hairline bg-canvas px-3 py-2 text-sm text-ink focus:not-sr-only focus:absolute focus:top-3 focus:left-3 focus:z-50"
      >
        跳到正文
      </a>
      <SiteHeader />
      <main id="main" className="mx-auto w-full max-w-6xl px-4 sm:px-6 lg:px-8">
        {children}
      </main>
      <SiteFooter />
    </>
  );
}
