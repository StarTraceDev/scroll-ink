import Link from 'next/link';
import { AccountNav } from '@/components/site/AccountNav';
import { MobileMenu } from '@/components/site/MobileMenu';
import { SiteNav } from '@/components/site/SiteNav';
import { ThemeToggle } from '@/components/theme/ThemeToggle';
import { siteConfig } from '@/config/site.config';
import { cx } from '@/lib/utils';

/**
 * 前台页头。
 * 结构：站点标识 / 横向导航（≥768px）/ 身份入口 / 主题切换 / 移动端菜单按钮（<768px）。
 * 约定：粘性定位 + 毛玻璃，滚动收起等花活留给首页视觉模块，这里先保证可达性正确。
 *
 * 两种排布（内容完全一致，只差定位方式）：
 * - default：常规页面的粘性页头，占据文档流高度；
 * - overlay：首页水墨舞台满屏，页头脱离文档流浮在画布之上，滚到任何位置都还在。
 */
export function SiteHeader({ variant = 'default' }: { variant?: 'default' | 'overlay' }) {
  const overlay = variant === 'overlay';

  return (
    <header
      className={cx(
        'z-40',
        overlay
          ? // 悬浮层：底色留到 80%，配合模糊与下边线，在宣纸画面上也能读出边界与文字；
            // 下面的 canvas 是 pointer-events:none，指针事件不会被画面吃掉
            'fixed inset-x-0 top-0 border-b border-hairline/50 bg-canvas/80 backdrop-blur-md'
          : 'sticky top-0 border-b border-hairline/70 bg-canvas/85 backdrop-blur-md',
      )}
    >
      <div className="mx-auto flex h-16 w-full max-w-wide items-center justify-between gap-2 sm:gap-3 px-[var(--gutter)]">
        <Link
          href="/"
          aria-label={`${siteConfig.name} 首页`}
          className="motion-fast flex min-h-11 items-baseline gap-2 rounded-sm hover:opacity-80"
        >
          <span className="font-serif text-h4 font-semibold tracking-tight text-ink-strong">
            {siteConfig.name}
          </span>
          <span className="hidden font-mono text-caption tracking-[0.18em] text-ink-faint sm:inline">
            {siteConfig.nameEn}
          </span>
        </Link>

        <nav aria-label="主导航" className="hidden md:block">
          <SiteNav />
        </nav>

        <div className="flex items-center gap-1.5">
          {/* <768px 收进移动菜单：窄屏再塞两个胶囊会把站名挤出屏幕 */}
          <div className="hidden md:block">
            <AccountNav />
          </div>
          <ThemeToggle />
          <MobileMenu />
        </div>
      </div>
    </header>
  );
}