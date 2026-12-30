import Link from 'next/link';
import { siteConfig } from '@/config/site.config';

/**
 * 前台页脚。
 * 三段式：站点标识与定位 / 站点地图（占位路由）/ 版权与构建信息。
 * 约定：只放真实存在的路由；RSS、社交账号等后续模块接入后再补链接，不留死链。
 */
export function SiteFooter() {
  return (
    <footer className="mt-[var(--section-gap)] border-t border-hairline">
      <div className="mx-auto grid w-full max-w-wide gap-8 px-[var(--gutter)] py-12 sm:grid-cols-2 lg:grid-cols-[1.4fr_1fr_1fr_1fr]">
        <div className="flex flex-col gap-2">
          <p className="font-serif text-h4 text-ink-strong">{siteConfig.name}</p>
          <p className="max-w-xs text-meta text-ink-muted">{siteConfig.description}</p>
          <p className="font-mono text-caption tracking-[0.16em] text-ink-faint">
            {siteConfig.nameEn}
          </p>
        </div>

        <nav aria-label="页脚导航">
          <h2 className="mb-1 text-caption tracking-[0.18em] text-ink-faint">导航</h2>
          <ul className="flex flex-col">
            {siteConfig.nav.map((item) => (
              <li key={item.href}>
                <Link
                  href={item.href}
                  className="motion-fast flex min-h-11 items-center text-meta text-ink-muted hover:text-accent"
                >
                  {item.label}
                </Link>
              </li>
            ))}
          </ul>
        </nav>

        <nav aria-label="页脚浏览">
          <h2 className="mb-1 text-caption tracking-[0.18em] text-ink-faint">浏览</h2>
          <ul className="flex flex-col">
            {siteConfig.browse.map((item) => (
              <li key={item.href}>
                <Link
                  href={item.href}
                  className="motion-fast flex min-h-11 items-center text-meta text-ink-muted hover:text-accent"
                >
                  {item.label}
                </Link>
              </li>
            ))}
          </ul>
        </nav>

        <div className="flex flex-col gap-1">
          <h2 className="mb-1 text-caption tracking-[0.18em] text-ink-faint">关于本站</h2>
          <p className="text-meta text-ink-muted">内容采用 CC BY-NC-SA 4.0 协议</p>
          <p className="text-meta text-ink-muted">
            © 2019–2026 {siteConfig.author}
          </p>
          <p className="mt-2 font-mono text-caption tracking-[0.12em] text-ink-faint">
            {siteConfig.service.name.toUpperCase()} v{siteConfig.service.version}
          </p>
        </div>
      </div>
    </footer>
  );
}