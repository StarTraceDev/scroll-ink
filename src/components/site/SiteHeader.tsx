import Link from 'next/link';
import { MobileMenu } from '@/components/site/MobileMenu';
import { SiteNav } from '@/components/site/SiteNav';
import { ThemeToggle } from '@/components/theme/ThemeToggle';
import { siteConfig } from '@/config/site.config';

/**
 * 前台页头。
 * 结构：站点标识 / 横向导航（≥768px）/ 主题切换 / 移动端菜单按钮（<768px）。
 * 约定：粘性定位 + 毛玻璃，滚动收起等花活留给首页视觉模块，这里先保证可达性正确。
 */
export function SiteHeader() {
  return (
    <header className="sticky top-0 z-40 border-b border-hairline/70 bg-canvas/85 backdrop-blur-md">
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
          <ThemeToggle />
          <MobileMenu />
        </div>
      </div>
    </header>
  );
}