'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { siteConfig } from '@/config/site.config';
import { isActivePath } from '@/lib/nav';
import { cx } from '@/lib/utils';

type SiteNavProps = {
  /** inline：页头横向排布；stacked：移动菜单竖向排布 */
  variant?: 'inline' | 'stacked';
  /** 点击导航项后的回调（移动菜单用它关闭抽屉） */
  onNavigate?: () => void;
  className?: string;
};

/**
 * 主导航。
 * 用 usePathname 做当前页高亮，并同步 aria-current="page" ——
 * 高亮不能只靠颜色，屏幕阅读器也要能读到「当前所在页」。
 */
export function SiteNav({ variant = 'inline', onNavigate, className }: SiteNavProps) {
  const pathname = usePathname();

  return (
    <ul
      className={cx(
        variant === 'inline' ? 'flex items-center gap-1' : 'flex flex-col gap-1',
        className,
      )}
    >
      {siteConfig.nav.map((item) => {
        const active = isActivePath(pathname, item.href);
        return (
          <li key={item.href}>
            <Link
              href={item.href}
              onClick={onNavigate}
              aria-current={active ? 'page' : undefined}
              className={cx(
                // 移动端每项至少 44px 高，保证触控目标达标
                'motion-fast flex min-h-11 items-center rounded-md px-3 text-body',
                variant === 'inline' ? 'text-meta' : 'text-lead',
                active
                  ? 'bg-sunken/70 text-ink-strong'
                  : 'text-ink-muted hover:bg-sunken/50 hover:text-ink',
              )}
            >
              {item.label}
            </Link>
          </li>
        );
      })}
    </ul>
  );
}