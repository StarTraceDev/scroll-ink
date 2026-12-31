'use client';

import { useEffect, useRef, useState } from 'react';
import { usePathname } from 'next/navigation';
import { siteConfig } from '@/config/site.config';
import { AccountNav } from './AccountNav';
import { SiteNav } from './SiteNav';

/**
 * 移动端菜单抽屉。
 *
 * 为什么直接用原生 <dialog> 而不是自研 div：
 * - 焦点陷阱、Esc 关闭、`aria-modal` 语义都是浏览器内置行为，自研容易漏；
 * - 打开时自动把焦点移入、关闭后归还给触发按钮，键盘用户不需要额外处理；
 * - 不引入任何弹窗库，包体零增长。
 * 需要自己补的只有两件：锁背景滚动、路由变化时自动收起。
 */
export function MobileMenu() {
  const [open, setOpen] = useState(false);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const pathname = usePathname();

  // 状态 → 原生 dialog。showModal 会同时锁住页面其余区域的交互与焦点
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);

  // 点击导航项跳转后收起（否则新页面会被抽屉盖住）
  useEffect(() => {
    setOpen(false);
  }, [pathname]);

  // 打开时锁背景滚动：只改 body，不影响布局宽度
  useEffect(() => {
    if (!open) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = previous;
    };
  }, [open]);

  // 视口拉宽到桌面尺寸（≥768px）时自动收起，避免旋转屏幕后抽屉残留在桌面布局上
  useEffect(() => {
    const media = window.matchMedia('(min-width: 48rem)');
    const handleChange = () => {
      if (media.matches) setOpen(false);
    };
    media.addEventListener('change', handleChange);
    return () => media.removeEventListener('change', handleChange);
  }, []);

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        aria-expanded={open}
        aria-controls="mobile-nav"
        aria-label={open ? '关闭菜单' : '打开菜单'}
        onClick={() => setOpen((value) => !value)}
        className="motion-fast inline-flex min-h-11 min-w-11 items-center justify-center rounded-md border border-hairline text-ink-muted hover:bg-sunken/60 hover:text-ink md:hidden"
      >
        <svg
          width="18"
          height="18"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
          aria-hidden="true"
          focusable="false"
        >
          <path d="M4 7h16M4 12h16M4 17h16" />
        </svg>
      </button>

      <dialog
        ref={dialogRef}
        id="mobile-nav"
        aria-label="站点菜单"
        // md 以上强制隐藏：桌面端用页头横向导航，不需要抽屉
        className="m-0 h-dvh max-h-none w-screen max-w-none border-0 bg-canvas p-0 text-ink backdrop:bg-ink/40 md:hidden"
        onCancel={(event) => {
          // 阻止浏览器直接关 dialog，交给 React 状态统一收口，避免状态与 DOM 不一致
          event.preventDefault();
          setOpen(false);
        }}
        onClose={() => {
          setOpen(false);
          triggerRef.current?.focus();
        }}
        onClick={(event) => {
          // 点击遮罩（dialog 自身空白区）关闭
          if (event.target === event.currentTarget) setOpen(false);
        }}
      >
        <div className="flex h-full flex-col">
          <div className="flex h-16 items-center justify-between border-b border-hairline px-[var(--gutter)]">
            <p className="font-serif text-h4 text-ink-strong">{siteConfig.name}</p>
            <button
              type="button"
              onClick={() => setOpen(false)}
              aria-label="关闭菜单"
              className="motion-fast inline-flex min-h-11 min-w-11 items-center justify-center rounded-md border border-hairline text-ink-muted hover:text-ink"
            >
              <svg
                width="18"
                height="18"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
                aria-hidden="true"
                focusable="false"
              >
                <path d="M6 6l12 12M18 6L6 18" />
              </svg>
            </button>
          </div>

          <nav aria-label="移动端主导航" className="flex-1 overflow-y-auto p-3">
            <SiteNav variant="stacked" onNavigate={() => setOpen(false)} />
          </nav>

          {/* 身份入口：窄屏页头放不下，收进抽屉第一屏，保证「登录 / 写文章」两步可达 */}
          <div className="border-t border-hairline p-3">
            <AccountNav variant="stacked" />
          </div>

          <p className="border-t border-hairline px-[var(--gutter)] py-4 text-caption text-ink-muted">
            {siteConfig.nameEn} · {siteConfig.description}
          </p>
        </div>
      </dialog>
    </>
  );
}