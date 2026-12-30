import Link from 'next/link';
import { redirect } from 'next/navigation';
import type { ReactNode } from 'react';
import { LogoutButton } from '@/components/admin/LogoutButton';
import { siteConfig } from '@/config/site.config';
import { prisma } from '@/lib/prisma';
import { ADMIN_HOME, buildLoginRedirect } from '@/server/auth/guard';
import { getSession } from '@/server/auth/session';

/**
 * 后台外壳布局。
 *
 * 双重守卫：中间件已经拦过一次（无 access token 直接跳登录），这里再查一次库。
 * 必要性在于两点：① 中间件只验签，不保证用户还在；② 直接以 RSC 渲染的请求
 * 或未来新增的路由不一定走中间件 matcher。安全判定不接受「另一层已经做过」的假设。
 *
 * 布局职责：顶栏（站点标识 + 当前用户 + 登出）、侧栏导航、内容区。
 * 侧栏项里未实现的模块标「待开发」，而不是给一个点了没反应的链接 ——
 * 空链接比没有链接更让人困惑。
 */

export const dynamic = 'force-dynamic';

type NavItem = {
  href: string;
  label: string;
  /** 仅管理员可见的项 */
  adminOnly?: boolean;
  /** 未完成的模块，渲染为不可点击的占位 */
  pending?: boolean;
};

const NAV_ITEMS: NavItem[] = [
  { href: '/admin', label: '概览' },
  { href: '/admin/posts', label: '文章' },
  { href: '/admin/categories', label: '分类', pending: true },
  { href: '/admin/comments', label: '评论', pending: true },
  { href: '/admin/media', label: '媒体' },
  { href: '/admin/drawings', label: '绘图' },
  { href: '/admin/users', label: '用户', adminOnly: true, pending: true },
  { href: '/admin/settings', label: '设置', adminOnly: true, pending: true },
];

export default async function AdminLayout({ children }: { children: ReactNode }) {
  const session = await getSession();
  if (!session) redirect(buildLoginRedirect(ADMIN_HOME));

  const user = await prisma.user.findUnique({
    where: { id: session.userId },
    select: { id: true, email: true, displayName: true, role: true, isActive: true },
  });

  // 令牌有效但账号不存在/已停用：清不掉 Cookie，交给登录页去覆盖
  if (!user || !user.isActive) redirect(buildLoginRedirect(ADMIN_HOME));

  const visibleItems = NAV_ITEMS.filter((item) => !item.adminOnly || user.role === 'admin');

  return (
    <div className="flex min-h-dvh flex-col">
      <header className="sticky top-0 z-30 border-b border-hairline bg-raised/85 backdrop-blur">
        <div className="mx-auto flex w-full max-w-wide items-center justify-between gap-4 px-[var(--gutter)] py-3">
          <div className="flex min-w-0 items-center gap-3">
            <Link href="/" className="motion-fast truncate text-body font-semibold text-ink-strong hover:text-accent">
              {siteConfig.name}
            </Link>
            <span className="shrink-0 rounded-sm border border-hairline-strong px-2 py-0.5 text-[0.75rem] text-ink-muted">
              后台
            </span>
          </div>

          <div className="flex items-center gap-3">
            <div className="hidden text-right sm:block">
              <p className="text-meta font-medium text-ink">{user.displayName}</p>
              <p className="text-[0.75rem] text-ink-muted">
                {user.email} · {user.role === 'admin' ? '管理员' : '作者'}
              </p>
            </div>
            <LogoutButton />
          </div>
        </div>
      </header>

      <div className="mx-auto flex w-full max-w-wide flex-1 flex-col gap-6 px-[var(--gutter)] py-6 lg:flex-row lg:gap-8 lg:py-8">
        <aside className="lg:w-52 lg:shrink-0">
          <nav aria-label="后台导航">
            <ul className="flex gap-1 overflow-x-auto pb-1 lg:flex-col lg:gap-0.5 lg:overflow-visible lg:pb-0">
              {visibleItems.map((item) => (
                <li key={item.href} className="shrink-0">
                  {item.pending ? (
                    <span
                      aria-disabled="true"
                      className="flex items-center justify-between gap-2 rounded-md px-3 py-2 text-meta text-ink-faint"
                    >
                      {item.label}
                      <span className="text-[0.7rem]">待开发</span>
                    </span>
                  ) : (
                    <Link
                      href={item.href}
                      className="motion-fast flex items-center rounded-md px-3 py-2 text-meta text-ink hover:bg-sunken hover:text-ink-strong"
                    >
                      {item.label}
                    </Link>
                  )}
                </li>
              ))}
            </ul>
          </nav>
        </aside>

        <main id="admin-main" className="min-w-0 flex-1">
          {children}
        </main>
      </div>
    </div>
  );
}