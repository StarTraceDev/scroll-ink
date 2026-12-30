import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * token 层的契约测试。
 *
 * 目的不是「测样式长什么样」，而是把设计决策变成可执行断言：
 * - 两套主题必须定义同一批语义色，少一个就会在某个组件上退化成继承色；
 * - 正文与次要文字的对比度必须过 WCAG AA，改色值时这条测试会直接拦下来；
 * - 组件只能通过语义层取色，因此 @theme inline 里不允许出现写死的 hex；
 * - 主题切换时长必须落在 300~500ms 的克制区间。
 */

const css = readFileSync(resolve(process.cwd(), 'src/app/globals.css'), 'utf8');

function extractBlock(pattern: RegExp, label: string): string {
  const match = css.match(pattern);
  if (!match?.[1]) throw new Error(`globals.css 中找不到 ${label}`);
  return match[1];
}

const lightBlock = extractBlock(/:root\s*\{([\s\S]*?)\n\}/, ':root');
const darkBlock = extractBlock(/\.dark\s*\{([\s\S]*?)\n\}/, '.dark');
const themeBlock = extractBlock(/@theme\s*\{([\s\S]*?)\n\}/, '@theme');
const inlineThemeBlock = extractBlock(/@theme\s+inline\s*\{([\s\S]*?)\n\}/, '@theme inline');

type Rgb = { r: number; g: number; b: number };

/** 从样式块里抽出「三通道 RGB」变量，其余声明（如 color-scheme）自动忽略 */
function parseChannels(block: string): Map<string, Rgb> {
  const result = new Map<string, Rgb>();
  const pattern = /--([a-z0-9-]+):\s*(\d{1,3})\s+(\d{1,3})\s+(\d{1,3})\s*;/g;
  for (const match of block.matchAll(pattern)) {
    const [, name, r, g, b] = match;
    if (!name || !r || !g || !b) continue;
    result.set(name, { r: Number(r), g: Number(g), b: Number(b) });
  }
  return result;
}

function channelLuminance(value: number): number {
  const normalized = value / 255;
  return normalized <= 0.03928 ? normalized / 12.92 : ((normalized + 0.055) / 1.055) ** 2.4;
}

function relativeLuminance(color: Rgb): number {
  return (
    0.2126 * channelLuminance(color.r) +
    0.7152 * channelLuminance(color.g) +
    0.0722 * channelLuminance(color.b)
  );
}

/** WCAG 2.x 对比度 */
function contrastRatio(a: Rgb, b: Rgb): number {
  const la = relativeLuminance(a);
  const lb = relativeLuminance(b);
  const lighter = Math.max(la, lb);
  const darker = Math.min(la, lb);
  return (lighter + 0.05) / (darker + 0.05);
}

const light = parseChannels(lightBlock);
const dark = parseChannels(darkBlock);

/** 两套主题都必须存在的语义色 */
const REQUIRED_COLORS = [
  'paper',
  'paper-raised',
  'paper-sunken',
  'ink-strong',
  'ink',
  'ink-muted',
  'ink-faint',
  'ink-inverse',
  'hairline',
  'hairline-strong',
  'accent',
  'accent-hover',
  'accent-fg',
  'danger',
  'success',
];

describe.each([
  ['亮色', light],
  ['暗色', dark],
])('%s主题的色板完整性', (_label, palette) => {
  it('定义全部语义色', () => {
    const missing = REQUIRED_COLORS.filter((name) => !palette.has(name));
    expect(missing).toEqual([]);
  });

  it('RGB 通道均在 0~255 范围内', () => {
    for (const [name, color] of palette) {
      for (const value of [color.r, color.g, color.b]) {
        expect(value, `${name} 的通道值越界`).toBeGreaterThanOrEqual(0);
        expect(value, `${name} 的通道值越界`).toBeLessThanOrEqual(255);
      }
    }
  });
});

describe.each([
  ['亮色', light],
  ['暗色', dark],
])('%s主题的对比度（WCAG AA）', (_label, palette) => {
  const surface = palette.get('paper')!;
  const surfaceRaised = palette.get('paper-raised')!;

  it.each(['ink-strong', 'ink', 'ink-muted', 'accent', 'accent-hover', 'danger', 'success'])(
    '%s 在页面底与卡片底上均 ≥ 4.5:1',
    (name) => {
      const color = palette.get(name)!;
      expect(contrastRatio(color, surface), `${name} on paper`).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(color, surfaceRaised), `${name} on raised`).toBeGreaterThanOrEqual(4.5);
    },
  );

  it('ink-faint 只用于装饰，但仍需 ≥ 3:1', () => {
    expect(contrastRatio(palette.get('ink-faint')!, surface)).toBeGreaterThanOrEqual(3);
  });

  it('强调色底上的文字 ≥ 4.5:1', () => {
    expect(
      contrastRatio(palette.get('ink-inverse')!, palette.get('accent')!),
      'ink-inverse on accent',
    ).toBeGreaterThanOrEqual(4.5);
  });

  it('描边与底色可区分（≥ 1.4:1，保证边界看得见）', () => {
    expect(contrastRatio(palette.get('hairline')!, surface)).toBeGreaterThanOrEqual(1.4);
    expect(contrastRatio(palette.get('hairline-strong')!, surface)).toBeGreaterThanOrEqual(1.4);
  });

  it('暗色不是纯黑底，亮色不是纯白底', () => {
    if (_label === '暗色') {
      expect(relativeLuminance(surface)).toBeGreaterThan(0);
      expect(surface.r + surface.g + surface.b).toBeGreaterThan(0);
    } else {
      expect(contrastRatio(surface, { r: 255, g: 255, b: 255 })).toBeGreaterThan(1);
    }
  });
});

describe('字号阶梯', () => {
  const REQUIRED_TEXT_TOKENS = [
    'display',
    'h1',
    'h2',
    'h3',
    'h4',
    'lead',
    'body',
    'meta',
    'caption',
  ];

  it.each(REQUIRED_TEXT_TOKENS)('--text-%s 存在且定义了行高', (token) => {
    expect(themeBlock).toContain(`--text-${token}:`);
    expect(themeBlock).toContain(`--text-${token}--line-height:`);
  });

  it('正文行高不低于 1.7（中文可读性下限）', () => {
    const match = themeBlock.match(/--text-body--line-height:\s*([\d.]+)/);
    expect(match).not.toBeNull();
    expect(Number(match![1])).toBeGreaterThanOrEqual(1.7);
  });

  it('标题使用流体字号，移动端不挤压', () => {
    expect(themeBlock).toMatch(/--text-display:\s*clamp\(/);
    expect(themeBlock).toMatch(/--text-h1:\s*clamp\(/);
  });

  it('中文标题不做负字距（负值会把汉字挤在一起）', () => {
    expect(themeBlock).toMatch(/--text-h1--letter-spacing:\s*0\.01em/);
    expect(themeBlock).toMatch(/--text-h2--letter-spacing:\s*0\.01em/);
  });
});

describe('动效 token', () => {
  it('主题切换时长落在 300~500ms', () => {
    const match = themeBlock.match(/--duration-theme:\s*(\d+)ms/);
    expect(match).not.toBeNull();
    const duration = Number(match![1]);
    expect(duration).toBeGreaterThanOrEqual(300);
    expect(duration).toBeLessThanOrEqual(500);
  });

  it('缓动曲线均使用三次贝塞尔', () => {
    const easings = [...themeBlock.matchAll(/--ease-[a-z-]+:\s*([^;]+);/g)];
    expect(easings.length).toBeGreaterThanOrEqual(3);
    for (const [, value] of easings) {
      expect(value).toMatch(/cubic-bezier\(/);
    }
  });
});

describe('组件取色的约束', () => {
  it('@theme inline 里的每个颜色都引用原始层变量，不含写死色值', () => {
    const colors = [...inlineThemeBlock.matchAll(/--color-([a-z0-9-]+):\s*([^;]+);/g)];
    expect(colors.length).toBeGreaterThanOrEqual(14);
    for (const [, name, value] of colors) {
      expect(value, `--color-${name} 必须引用 rgb(var(--x))`).toMatch(/^rgb\(var\(--[a-z-]+\)\)$/);
    }
  });

  it('阴影随主题重定义，暗色不直接复用亮色阴影', () => {
    expect(lightBlock).toContain('--elevation-card:');
    expect(darkBlock).toContain('--elevation-card:');
    const lightCard = lightBlock.match(/--elevation-card:\s*([^;]+);/)?.[1];
    const darkCard = darkBlock.match(/--elevation-card:\s*([^;]+);/)?.[1];
    expect(lightCard).not.toEqual(darkCard);
  });
});