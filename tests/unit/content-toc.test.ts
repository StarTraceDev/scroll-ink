import { describe, expect, it } from 'vitest';
import { renderMarkdown } from '@/lib/markdown';
import {
  demoteBodyH1,
  extractTocFromHtml,
  isEmptyBody,
  shouldRenderToc,
} from '@/server/content/toc';

/**
 * 目录提取测试（对应交付要求：TOC 锚点与标题 id 一致）。
 *
 * 详情页注入的正文是「服务端渲染好的 HTML」，目录也从这份 HTML 提取，
 * 所以要断言的是：`extractTocFromHtml(html)` 得到的 id 必须都能在 html 里
 * 找到同名 `id="..."`，且顺序、层级、文本与 `renderMarkdown` 的 hast 版目录一致。
 */
const DOC = `# 一级标题

正文段落。

## 二级标题 A

内容。

### 三级标题 A-1

内容。

## 二级标题 B

内容。
`;

describe('extractTocFromHtml', () => {
  it('与 renderMarkdown 的目录完全一致（id / 层级 / 文本）', async () => {
    const { html, toc } = await renderMarkdown(DOC);
    expect(extractTocFromHtml(html)).toEqual(toc);
  });

  it('每个目录锚点都能在 HTML 里找到对应 id', async () => {
    const { html } = await renderMarkdown(DOC);
    const toc = extractTocFromHtml(html);

    expect(toc.length).toBeGreaterThan(0);
    for (const item of toc) {
      expect(html).toContain(`id="${item.id}"`);
    }
  });

  it('标题文本不含锚点符号 §', async () => {
    const { html } = await renderMarkdown(DOC);
    for (const item of extractTocFromHtml(html)) {
      expect(item.text).not.toContain('§');
    }
  });

  it('跳过脚注区的辅助标题（class="sr-only"）', async () => {
    const { html, toc } = await renderMarkdown('引用[^1]\n\n[^1]: 脚注正文');
    const extracted = extractTocFromHtml(html);
    expect(extracted.some((item) => item.text.includes('参考链接'))).toBe(false);
    expect(extracted).toEqual(toc);
  });

  it('没有标题时返回空数组', () => {
    expect(extractTocFromHtml('<p>只有段落</p>')).toEqual([]);
    expect(extractTocFromHtml('')).toEqual([]);
  });

  it('标题文本里的 HTML 实体会被还原', async () => {
    const { html } = await renderMarkdown('## A & B\n\n内容');
    const [first] = extractTocFromHtml(html);
    expect(first?.text).toBe('A & B');
  });

  it('属性顺序不同也能取到 id', () => {
    const html = '<h2 class="x" id="a">标题甲</h2><h3 id="b" class="y">标题乙</h3>';
    expect(extractTocFromHtml(html)).toEqual([
      { id: 'a', text: '标题甲', depth: 2 },
      { id: 'b', text: '标题乙', depth: 3 },
    ]);
  });
});

describe('demoteBodyH1', () => {
  it('把正文里的 h1 降为 h2，避免页面上出现两个一级标题', () => {
    expect(demoteBodyH1('<h1 id="a">标题</h1>')).toBe('<h2 id="a">标题</h2>');
  });

  it('不动 h2 及以下，作者写的层级保持不变', () => {
    const html = '<h2 id="b">二级</h2><h3 id="c">三级</h3>';
    expect(demoteBodyH1(html)).toBe(html);
  });

  it('没有 h1 时原样返回（不产生多余字符串操作）', () => {
    const html = '<p>纯段落</p>';
    expect(demoteBodyH1(html)).toBe(html);
  });

  it('降级后目录层级也跟着变，锚点 id 不变', () => {
    const html = demoteBodyH1('<h1 id="keep">标题</h1><h2 id="keep2">子标题</h2>');
    expect(extractTocFromHtml(html)).toEqual([
      { id: 'keep', text: '标题', depth: 2 },
      { id: 'keep2', text: '子标题', depth: 2 },
    ]);
  });
});

describe('isEmptyBody', () => {
  it('空值、空标签都算空', () => {
    expect(isEmptyBody(null)).toBe(true);
    expect(isEmptyBody('')).toBe(true);
    expect(isEmptyBody('<p>   </p>')).toBe(true);
    expect(isEmptyBody('&nbsp;')).toBe(true);
  });

  it('有文字不算空', () => {
    expect(isEmptyBody('<p>一个字</p>')).toBe(false);
  });

  it('只有图片 / 代码块 / 表格也算有内容', () => {
    expect(isEmptyBody('<p><img src="/a.webp" alt="图"></p>')).toBe(false);
    expect(isEmptyBody('<pre><code>SELECT 1</code></pre>')).toBe(false);
    expect(isEmptyBody('<table><tbody><tr><td>1</td></tr></tbody></table>')).toBe(false);
  });
});

describe('shouldRenderToc', () => {
  it('少于两个标题时不渲染目录', () => {
    expect(shouldRenderToc([])).toBe(false);
    expect(shouldRenderToc([{ id: 'a', text: 'A', depth: 2 }])).toBe(false);
  });

  it('两个及以上渲染', () => {
    expect(
      shouldRenderToc([
        { id: 'a', text: 'A', depth: 2 },
        { id: 'b', text: 'B', depth: 2 },
      ]),
    ).toBe(true);
  });
});