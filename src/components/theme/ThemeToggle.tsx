'use client';

import { useCallback, useEffect, useState } from 'react';
import { flushSync } from 'react-dom';
import {
  THEME_STORAGE_KEY,
  applyTheme,
  computeRevealRadius,
  prefersReducedMotion,
  readThemePref,
  supportsViewTransition,
  type ThemePref,
} from '@/lib/theme';
import { cx } from '@/lib/utils';

/** 三态选项。顺序即渲染顺序：浅色 → 深色 → 跟随系统 */
const OPTIONS = [
  { value: 'light', label: '浅色' },
  { value: 'dark', label: '深色' },
  { value: 'system', label: '跟随系统' },
] as const satisfies ReadonlyArray<{ value: ThemePref; label: string }>;

/** 内联图标：不引图标库，避免为 3 个 16px 图标增加一个依赖与额外请求 */
function ThemeIcon({ name }: { name: ThemePref }) {
  const common = {
    width: 16,
    height: 16,
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 1.8,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
    'aria-hidden': true,
    focusable: false,
  };

  if (name === 'light') {
    return (
      <svg {...common}>
        <circle cx="12" cy="12" r="4" />
        <path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
      </svg>
    );
  }

  if (name === 'dark') {
    return (
      <svg {...common}>
        <path d="M20 14.5A8.5 8.5 0 1 1 9.5 4a6.8 6.8 0 0 0 10.5 10.5Z" />
      </svg>
    );
  }

  return (
    <svg {...common}>
      <rect x="2.5" y="4" width="19" height="13" rx="2" />
      <path d="M8 20h8M12 17v3" />
      <path d="M12 4v13" strokeOpacity="0.35" />
    </svg>
  );
}

/**
 * 主题切换（亮色 / 暗色 / 跟随系统）。
 *
 * 动画三层降级：
 * 1. 支持 View Transitions 且未开启减动效：以按钮中心为圆心做圆形揭露，
 *    半径按「圆心到最远角」算出，保证任何点击位置都能刚好盖满整屏；
 * 2. 不支持该 API：给 <html> 打 data-theme-anim，由 CSS 做整页颜色同步渐变；
 * 3. 用户声明 prefers-reduced-motion：直接换色，不产生任何过渡。
 *
 * 为什么用按钮中心而不是 event.clientX：键盘（Enter/Space）触发时 clientX 恒为 0，
 * 会把扩散圆心甩到屏幕左上角，视觉上像从页面外飞进来。
 */
export function ThemeToggle() {
  // null 表示还没读到本地偏好（SSR 阶段）。此时不高亮任何项，避免水合不一致
  const [pref, setPref] = useState<ThemePref | null>(null);

  useEffect(() => {
    setPref(readThemePref());
  }, []);

  // 跟随系统时，系统主题变化要实时跟进（不写 localStorage，偏好仍是 system）
  useEffect(() => {
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const handleChange = () => {
      if (readThemePref() === 'system') applyTheme('system');
    };
    media.addEventListener('change', handleChange);
    return () => media.removeEventListener('change', handleChange);
  }, []);

  const change = useCallback(
    (next: ThemePref, origin: { x: number; y: number }) => {
      // 已经是当前偏好就不重复触发动画，避免连点造成快照堆叠
      if (next === readThemePref()) return;

      try {
        window.localStorage.setItem(THEME_STORAGE_KEY, next);
      } catch {
        // 隐私模式下存储不可用：仍然切换，只是不记忆
      }

      const commit = () => {
        setPref(next);
        applyTheme(next);
      };

      if (prefersReducedMotion()) {
        commit();
        return;
      }

      if (supportsViewTransition() && document.startViewTransition) {
        const root = document.documentElement;
        root.style.setProperty('--theme-origin-x', `${origin.x}px`);
        root.style.setProperty('--theme-origin-y', `${origin.y}px`);
        root.style.setProperty(
          '--theme-radius',
          `${computeRevealRadius(origin.x, origin.y, window.innerWidth, window.innerHeight)}px`,
        );

        // flushSync：让按钮的高亮状态进入「新快照」，否则整段动画里旧高亮会滞留
        const transition = document.startViewTransition(() => {
          flushSync(commit);
        });

        void transition.finished
          .catch(() => {
            // 动画被浏览器中止（例如切到后台）不是错误，主题已经切好了
          })
          .finally(() => {
            root.style.removeProperty('--theme-origin-x');
            root.style.removeProperty('--theme-origin-y');
            root.style.removeProperty('--theme-radius');
          });
        return;
      }

      // 兜底：一次性颜色过渡，时长与 CSS 中的 data-theme-anim 规则一致
      const root = document.documentElement;
      root.dataset.themeAnim = 'on';
      commit();
      window.setTimeout(() => {
        delete root.dataset.themeAnim;
      }, 300);
    },
    [],
  );

  return (
    <div
      role="group"
      aria-label="主题切换"
      className="inline-flex items-center gap-0.5 rounded-pill border border-hairline bg-sunken/60 p-0.5"
    >
      {OPTIONS.map((option) => {
        const active = pref === option.value;
        return (
          <button
            key={option.value}
            type="button"
            aria-pressed={active}
            aria-label={`${option.label}主题`}
            title={`${option.label}主题`}
            onClick={(event) => {
              // 取按钮实际中心，键盘触发与触屏点击都得到正确圆心
              const rect = event.currentTarget.getBoundingClientRect();
              change(option.value, {
                x: rect.left + rect.width / 2,
                y: rect.top + rect.height / 2,
              });
            }}
            className={cx(
              'motion-fast inline-flex min-h-11 min-w-11 items-center justify-center gap-1.5 rounded-pill px-2 text-meta',
              // 768~1023 区间只留图标：此时页头已显示横向导航，三段文字会挤掉导航空间
              'lg:min-w-0 lg:px-2.5',
              active
                ? 'bg-raised text-ink-strong shadow-card'
                : 'text-ink-muted hover:bg-raised/60 hover:text-ink',
            )}
          >
            <ThemeIcon name={option.value} />
            {/* 移动端只留图标省横向空间，sm 以上补文字，两种形态都有 aria-label 兜底 */}
            <span className="hidden lg:inline">{option.label}</span>
          </button>
        );
      })}
    </div>
  );
}