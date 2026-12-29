'use client';

import { useCallback, useEffect, useState } from 'react';
import {
  REDUCE_MOTION_QUERY,
  THEME_STORAGE_KEY,
  applyTheme,
  readThemePref,
  type ThemePref,
} from '@/lib/theme';
import { cx } from '@/lib/utils';

/** 三态选项。顺序即渲染顺序：浅色 → 深色 → 跟随系统 */
const OPTIONS = [
  { value: 'light', label: '浅色' },
  { value: 'dark', label: '深色' },
  { value: 'system', label: '跟随系统' },
] as const satisfies ReadonlyArray<{ value: ThemePref; label: string }>;

/** 浏览器是否支持 View Transitions API（Chrome 111+ / Safari 18+ / Firefox 暂不支持） */
type ViewTransitionDocument = Document & {
  startViewTransition?: (callback: () => void) => { finished: Promise<void> };
};

/**
 * 主题切换按钮组。
 *
 * 动画策略（由强到弱三层降级）：
 * 1. 支持 View Transitions：以点击位置为圆心做圆形扩散换肤；
 * 2. 不支持该 API：给 <html> 加 data-theme-anim，由 CSS 统一过渡颜色（约 300ms）；
 * 3. prefers-reduced-motion：直接切换，不做任何过渡。
 *
 * 为什么不用 CSS transition 常驻：全站常驻颜色过渡会让首屏渲染、滚动重绘都带上 300ms 延迟，
 * 只在切换的那一瞬间开启才是正确做法。
 */
export function ThemeToggle() {
  // null 表示尚未读取本地偏好（服务端渲染阶段）。此时不高亮任何选项，避免闪烁与 hydration 不一致
  const [pref, setPref] = useState<ThemePref | null>(null);

  useEffect(() => {
    setPref(readThemePref());
  }, []);

  // 跟随系统时，系统主题变化要同步跟随
  useEffect(() => {
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const handleChange = () => {
      if (readThemePref() === 'system') applyTheme('system');
    };
    media.addEventListener('change', handleChange);
    return () => media.removeEventListener('change', handleChange);
  }, []);

  const change = useCallback((next: ThemePref, origin?: { x: number; y: number }) => {
    setPref(next);
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, next);
    } catch {
      // 存储不可用（隐私模式）时仍然切换，只是不记忆
    }

    const reduce = window.matchMedia(REDUCE_MOTION_QUERY).matches;
    if (reduce) {
      applyTheme(next);
      return;
    }

    const doc = document as ViewTransitionDocument;
    if (typeof doc.startViewTransition === 'function' && origin) {
      const root = document.documentElement;
      root.style.setProperty('--theme-origin-x', `${origin.x}px`);
      root.style.setProperty('--theme-origin-y', `${origin.y}px`);
      const transition = doc.startViewTransition(() => applyTheme(next));
      void transition.finished.finally(() => {
        root.style.removeProperty('--theme-origin-x');
        root.style.removeProperty('--theme-origin-y');
      });
      return;
    }

    // 兜底：一次性颜色过渡
    const root = document.documentElement;
    root.dataset.themeAnim = 'on';
    applyTheme(next);
    window.setTimeout(() => {
      delete root.dataset.themeAnim;
    }, 320);
  }, []);

  return (
    <div
      role="group"
      aria-label="主题切换"
      className="inline-flex items-center gap-0.5 rounded-full border border-hairline bg-canvas-subtle/60 p-0.5 backdrop-blur"
    >
      {OPTIONS.map((option) => {
        const active = pref === option.value;
        return (
          <button
            key={option.value}
            type="button"
            onClick={(event) => change(option.value, { x: event.clientX, y: event.clientY })}
            aria-pressed={active}
            className={cx(
              'min-h-8 rounded-full px-2.5 text-xs transition-colors duration-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent',
              active
                ? 'bg-canvas text-ink shadow-[0_1px_2px_rgba(0,0,0,0.08)]'
                : 'text-ink-muted hover:text-ink',
            )}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}
