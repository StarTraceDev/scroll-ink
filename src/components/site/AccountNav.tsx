'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { accountLinks, type AccountLink } from '@/lib/account-nav';
import { cx } from '@/lib/utils';

type AuthState = 'loading' | 'anonymous' | 'authenticated';

/**
 * 页头身份入口：未登录显示「登录」，已登录显示「写文章」与「后台」。
 *
 * 为什么在客户端探测会话，而不是在 (site) 布局里读 Cookie：
 * 那一层是全站共用的，一旦调用 `cookies()`，(site) 整组路由（包括走 ISR 的文章列表）
 * 都会退化成动态渲染 —— 为了一个右上角按钮牺牲全站缓存不值得。
 * `/api/auth/me` 本身 `Cache-Control: no-store`，且会验签 + 查库确认账号仍在，
 * 401 即视为未登录，判定口径与后台一致。
 *
 * 身份未确定时先按「登录」渲染：这是两种身份下都成立的安全兜底 ——
 * 已登录用户点它会被路由守卫送回后台，不会出现「点了没反应」的空按钮，
 * 也不会因为占位不同造成页头横向抖动。
 */
export function AccountNav({ variant = 'inline' }: { variant?: 'inline' | 'stacked' }) {
  const [state, setState] = useState<AuthState>('loading');

  useEffect(() => {
    let alive = true;
    const controller = new AbortController();

    fetch('/api/auth/me', {
      credentials: 'same-origin',
      cache: 'no-store',
      signal: controller.signal,
    })
      .then((response) => {
        if (alive) setState(response.ok ? 'authenticated' : 'anonymous');
      })
      .catch(() => {
        // 主动 abort（组件卸载）与网络失败都落到这里：前者已由 alive 拦住，
        // 后者按未登录处理，用户仍能点「登录」重新认证
        if (alive) setState('anonymous');
      });

    return () => {
      alive = false;
      controller.abort();
    };
  }, []);

  const links = accountLinks(state === 'authenticated');

  return (
    <ul
      className={cx(
        variant === 'inline' ? 'flex items-center gap-1.5' : 'flex flex-col gap-1',
      )}
    >
      {links.map((link) => (
        <li key={link.href} className={variant === 'stacked' ? 'w-full' : undefined}>
          <AccountLinkItem link={link} variant={variant} />
        </li>
      ))}
    </ul>
  );
}

function AccountLinkItem({ link, variant }: { link: AccountLink; variant: 'inline' | 'stacked' }) {
  // 「写文章」是主动作：朱砂底 + 反白字，一眼能找到；「登录」「后台」是描边次要入口
  const primary = link.kind === 'write';

  return (
    <Link
      href={link.href}
      className={cx(
        'motion-fast inline-flex items-center justify-center rounded-pill border',
        // 触控目标 44px：页头高度 64px，不会把布局顶高
        variant === 'inline' ? 'min-h-11 px-3 text-meta' : 'min-h-11 w-full px-3 text-lead',
        primary
          ? 'border-accent bg-accent text-accent-fg hover:border-accent-hover hover:bg-accent-hover'
          : 'border-hairline text-ink-muted hover:border-hairline-strong hover:text-ink',
      )}
    >
      {link.label}
    </Link>
  );
}
