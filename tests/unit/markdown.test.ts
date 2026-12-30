import { describe, expect, it } from 'vitest';
import { countWords, renderMarkdown } from '@/lib/markdown';

/**
 * Markdown 管线测试。
 *
 * 重点不是「渲染得好不好看」，而是消毒是否真的生效：
 * 每一条 XSS 用例都断言「危险片段不存在」，而不是「页面里没有脚本执行」——
 * 后者在 Node 环境里测不出来，前者才是可回归的契约。
 */
describe('XSS 消毒', () => {
  it('script 标签被整段删除，连内容一起消失', async () => {
    const { html } = await renderMarkdown('前文\n\n<script>alert("xss")</script>\n\n后文');
    expect(html).not.toContain('<script');
    expect(html).not.toContain('alert("xss")');
    expect(html).toContain('前文');
  });

  it('事件属性 onerror / onload / onclick 全部被清除', async () => {
    const { html } = await renderMarkdown(
      '<img src="https://example.com/a.png" onerror="alert(1)">\n\n<svg onload="alert(2)"></svg>\n\n<div onclick="alert(3)">点</div>',
    );
    expect(html).not.toMatch(/onerror/i);
    expect(html).not.toMatch(/onload/i);
    expect(html).not.toMatch(/onclick/i);
  });

  it('javascript: 协议的链接被去掉 href，文字保留', async () => {
    const { html } = await renderMarkdown('[点我](javascript:alert(1))');
    expect(html).not.toContain('javascript:');
    expect(html).toContain('点我');
  });

  it('jav&#x09;ascript 这类实体混淆也拦得住', async () => {
    const { html } = await renderMarkdown('<a href="jav&#x09;ascript:alert(1)">混淆</a>');
    expect(html.toLowerCase()).not.toContain('avascript:alert');
  });

  it('data:image/png 协议的图片被清除', async () => {
    const { html } = await renderMarkdown('![图](data:image/png;base64,PHNjcmlwdD4=)');
    expect(html).not.toContain('data:image/png');
  });

  it('iframe / object / embed 等外嵌标签不在白名单内', async () => {
    const { html } = await renderMarkdown(
      '<iframe src="https://evil.example"></iframe>\n\n<object data="x"></object>\n\n<embed src="y">',
    );
    expect(html).not.toContain('<iframe');
    expect(html).not.toContain('<object');
    expect(html).not.toContain('<embed');
  });

  it('style 标签与 style 属性不保留（避免 CSS 注入与布局劫持）', async () => {
    const { html } = await renderMarkdown('<style>body{display:none}</style>\n\n<p style="color:red">文字</p>');
    expect(html).not.toContain('<style');
    // 标签删掉后 CSS 文本会作为普通文本残留，在 HTML 里没有样式效果，属于预期
    expect(html).toContain('body{display:none}');
    expect(html).not.toContain('style="color:red"');
    expect(html).toContain('文字');
  });
});

describe('标题与目录', () => {
  const doc = ['# 第一章', '', '正文', '', '## 小节 A', '', '### 更深一层', '', '## 小节 A'].join('\n');

  it('标题生成 id（中文也能作为锚点）', async () => {
    const { html } = await renderMarkdown('# 引子\n\n内容');
    expect(html).toContain('id="引子"');
  });

  it('重复标题自动加 -1 后缀，锚点不冲突', async () => {
    const { html } = await renderMarkdown('## 重复\n\n## 重复');
    expect(html).toContain('id="重复"');
    expect(html).toContain('id="重复-1"');
  });

  it('目录按标题顺序提取，层级与 h1~h6 对应', async () => {
    const { toc } = await renderMarkdown(doc);
    expect(toc.map((item) => [item.depth, item.text])).toEqual([
      [1, '第一章'],
      [2, '小节 A'],
      [3, '更深一层'],
      [2, '小节 A'],
    ]);
  });

  it('目录文本不包含锚点符号 §', async () => {
    const { toc } = await renderMarkdown('# 标题\n\n内容');
    expect(toc[0]?.text).toBe('标题');
  });

  it('目录 id 与 HTML 中的 id 一致（点了能跳到）', async () => {
    const { html, toc } = await renderMarkdown(doc);
    for (const item of toc) {
      expect(html).toContain(`id="${item.id}"`);
    }
  });
});

describe('链接与图片增强', () => {
  it('外链加 target=_blank 与 noopener/noreferrer/nofollow', async () => {
    const { html } = await renderMarkdown('[外链](https://example.com/a)');
    expect(html).toContain('target="_blank"');
    expect(html).toContain('rel="noopener noreferrer nofollow"');
  });

  it('站内路径不加 target（站内跳转不该开新标签页）', async () => {
    const { html } = await renderMarkdown('[站内](/posts/abc)');
    expect(html).toContain('href="/posts/abc"');
    expect(html).not.toContain('target="_blank"');
  });

  it('图片带 loading=lazy 与 decoding=async', async () => {
    const { html } = await renderMarkdown('![图](https://example.com/a.png)');
    expect(html).toContain('loading="lazy"');
    expect(html).toContain('decoding="async"');
    expect(html).toContain('alt="图"');
  });
});

describe('GFM 能力', () => {
  it('表格渲染成 table', async () => {
    const { html } = await renderMarkdown('| A | B |\n| --- | --- |\n| 1 | 2 |');
    expect(html).toContain('<table>');
    expect(html).toContain('<th>A</th>');
    expect(html).toContain('<td>1</td>');
  });

  it('代码块高亮：带 language 类名与 hljs 标记', async () => {
    const { html } = await renderMarkdown('```ts\nconst a: number = 1;\n```');
    expect(html).toContain('hljs');
    expect(html).toContain('language-ts');
  });

  it('脚注渲染成脚注区，且不写进目录', async () => {
    const { html, toc } = await renderMarkdown('引用[^1]\n\n[^1]: 脚注正文');
    expect(html).toContain('data-footnotes');
    expect(html).toContain('脚注正文');
    expect(toc.some((item) => item.text.includes('参考链接'))).toBe(false);
  });

  it('任务列表渲染成 disabled 复选框', async () => {
    const { html } = await renderMarkdown('- [x] 已完成\n- [ ] 未完成');
    expect(html).toContain('type="checkbox"');
    expect(html).toContain('disabled');
  });
});

describe('原始 HTML 的允许范围', () => {
  it('details / summary / kbd 这类排版标签保留', async () => {
    const { html } = await renderMarkdown('<details><summary>展开</summary>隐藏</details>\n\n<kbd>Ctrl</kbd>');
    expect(html).toContain('<details>');
    expect(html).toContain('<summary>展开</summary>');
    expect(html).toContain('<kbd>Ctrl</kbd>');
  });

  it('白名单外的自定义标签被拆掉，文字保留', async () => {
    const { html } = await renderMarkdown('<my-widget>内容</my-widget>');
    expect(html).not.toContain('my-widget');
    expect(html).toContain('内容');
  });
});

describe('字数与阅读时长', () => {
  it('中文按字计数，至少 1 分钟', () => {
    expect(countWords('一二三四五')).toEqual({ wordCount: 5, readingTime: 1 });
  });

  it('超过 350 字时阅读时长递增', () => {
    const text = '字'.repeat(700);
    expect(countWords(text).readingTime).toBe(2);
  });

  it('英文按词计数', () => {
    expect(countWords('hello world foo').wordCount).toBe(3);
  });

  it('空文本也算 0 字 1 分钟', () => {
    expect(countWords('')).toEqual({ wordCount: 0, readingTime: 1 });
  });
});