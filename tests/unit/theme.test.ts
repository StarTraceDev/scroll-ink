import { describe, expect, it } from 'vitest';
import {
  DARK_MEDIA_QUERY,
  THEME_STORAGE_KEY,
  buildThemeScript,
  computeRevealRadius,
  isThemePref,
  readThemePref,
  resolveIsDark,
  supportsViewTransition,
} from '@/lib/theme';

describe('isThemePref', () => {
  it('接受三种合法偏好', () => {
    expect(isThemePref('light')).toBe(true);
    expect(isThemePref('dark')).toBe(true);
    expect(isThemePref('system')).toBe(true);
  });

  it('拒绝被篡改或空值', () => {
    expect(isThemePref('Dark')).toBe(false);
    expect(isThemePref('')).toBe(false);
    expect(isThemePref(null)).toBe(false);
    expect(isThemePref(undefined)).toBe(false);
    expect(isThemePref(1)).toBe(false);
  });
});

describe('resolveIsDark', () => {
  it('显式偏好不受系统影响', () => {
    expect(resolveIsDark('dark', false)).toBe(true);
    expect(resolveIsDark('light', true)).toBe(false);
  });

  it('system 完全跟随系统', () => {
    expect(resolveIsDark('system', true)).toBe(true);
    expect(resolveIsDark('system', false)).toBe(false);
  });
});

describe('computeRevealRadius', () => {
  it('左上角点击时取到右下角的距离', () => {
    // hypot(100, 100) = 141.42 → 向上取整 142
    expect(computeRevealRadius(0, 0, 100, 100)).toBe(142);
  });

  it('右上角点击时仍能覆盖左下角', () => {
    expect(computeRevealRadius(100, 0, 100, 100)).toBe(142);
  });

  it('居中点击的半径最小，但足够盖住半屏', () => {
    expect(computeRevealRadius(50, 50, 100, 100)).toBe(71);
  });

  it('真实视口下不出现小于视口半宽的结果', () => {
    const radius = computeRevealRadius(720, 40, 1440, 900);
    expect(radius).toBeGreaterThanOrEqual(720);
    // 半径必须覆盖到最远角，否则扩散结束时会残留旧主题一角
    expect(radius).toBeGreaterThanOrEqual(Math.hypot(1440 - 720, 900 - 40));
  });
});

describe('buildThemeScript', () => {
  const script = buildThemeScript();

  it('使用与组件一致的存储键名', () => {
    expect(script).toContain(THEME_STORAGE_KEY);
  });

  it('使用与 CSS 一致的系统偏好查询', () => {
    expect(script).toContain(DARK_MEDIA_QUERY);
  });

  it('非法存储值回退为 system，避免首屏与水合判定不一致', () => {
    expect(script).toContain("if(p!=='light'&&p!=='dark')p='system'");
  });

  it('同时设置 color-scheme，让滚动条与原生控件一开始就是对的', () => {
    expect(script).toContain('r.style.colorScheme');
    expect(script).toContain("r.classList.toggle('dark'");
  });

  it('整段包在 try/catch 里，隐私模式禁用存储时也不会中断首屏', () => {
    expect(script).toContain('try{');
    expect(script).toContain('}catch(e){}');
  });
});

describe('服务端（无 window）环境的兜底', () => {
  it('readThemePref 回退为 system', () => {
    expect(readThemePref()).toBe('system');
  });

  it('supportsViewTransition 返回 false 而不是抛错', () => {
    expect(supportsViewTransition()).toBe(false);
  });
});