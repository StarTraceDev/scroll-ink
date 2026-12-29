import Link from 'next/link';
import { siteConfig } from '@/config/site.config';
import { ThemeToggle } from '@/components/theme/ThemeToggle';

/**
 * 前台页头。
 * 当前为骨架版本：品牌 + 导航占位 + 主题切换。
 * 约定：粘性定位与滚动收起效果在首页视觉模块实现，此处只保证结构与无障碍可用。
 */
export function SiteHeader() {
  return (
    <header className="sticky top-0 z-40 border-b border-hairline/70 bg-canvas/80 backdrop-blur-md">
      <div className="mx-auto flex h-16 w-full max-w-6xl items-center justify-between gap-4 px-4 sm:px-6 lg:px-8">
        <Link
          href="/"
          className="flex items-baseline gap-2 rounded focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-accent"
        >
          <span className="font-serif text-[17px] font-semibold tracking-tight">
            {siteConfig.name}
          </span>
          <span className="hidden font-mono text-[10px] tracking-[0.18em] text-ink-muted sm:inline">
            {siteConfig.nameEn}
          </span>
        </Link>

        <nav aria-label="主导航" className="hidden md:block">
          <ul className="flex items-center gap-6 text-sm text-ink-muted">
            {siteConfig.nav.map((item) => (
              <li key={item.href}>
                <Link
                  href={item.href}
                  className="rounded transition-colors hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-accent"
                >
                  {item.label}
                </Link>
              </li>
            ))}
          </ul>
        </nav>

        <ThemeToggle />
      </div>
    </header>
  );
}
