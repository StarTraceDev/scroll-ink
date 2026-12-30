import { describe, expect, it } from 'vitest';
import { renderMarkdown } from '@/lib/markdown';

/**
 * 绘图嵌入的前台只读渲染单测。
 *
 * 断言的是「前台拿到什么」：一段静态 figure/img，
 * 里面不能有 Excalidraw 运行时标记（容器类名、编辑按钮），也不能有任何脚本。
 * 一旦有人把内联 SVG 或客户端组件塞进渲染结果，这些断言会先失败。
 */

describe('Markdown 绘图嵌入', () => {
  it('把 excalidraw 代码块渲染成静态图片', async () => {
    const { html } = await renderMarkdown('```excalidraw\nsystem-arch\n```\n');
    expect(html).toContain('<figure>');
    expect(html).toContain('<img src="/drawings/system-arch/svg"');
    expect(html).toContain('loading="lazy"');
    expect(html).toContain('<figcaption>');
  });

  it('第二行作为 alt 与图注', async () => {
    const { html } = await renderMarkdown('```excalidraw\nflow\n请求从网关进来，落到内容服务\n```\n');
    expect(html).toContain('alt="请求从网关进来，落到内容服务"');
    expect(html).toContain('<figcaption>请求从网关进来，落到内容服务</figcaption>');
  });

  it('中文 slug 也能生成可访问的地址', async () => {
    const { html } = await renderMarkdown('```excalidraw\n首页渲染流程\n```\n');
    expect(html).toContain(`/drawings/${encodeURIComponent('首页渲染流程')}/svg`);
  });

  it('非法 slug 不会被拼进属性，原样保留为代码块', async () => {
    const { html } = await renderMarkdown('```excalidraw\n../../etc/passwd\n```\n');
    expect(html).not.toContain('<img');
    expect(html).toContain('language-excalidraw');
  });

  it('渲染结果里没有 Excalidraw 运行时与交互控件', async () => {
    const { html } = await renderMarkdown('```excalidraw\nsystem-arch\n```\n');
    expect(html.toLowerCase()).not.toContain('excalidraw-container');
    expect(html.toLowerCase()).not.toContain('excalidraw-button');
    expect(html).not.toContain('<script');
    expect(html).not.toContain('contenteditable');
    // 只读的关键：没有可聚焦 / 可拖拽的 SVG 元素被内联进正文
    expect(html).not.toContain('<svg');
  });

  it('普通代码块不受影响', async () => {
    const { html } = await renderMarkdown('```ts\nconst a = 1;\n```\n');
    expect(html).toContain('language-ts');
    expect(html).not.toContain('<figure>');
  });

  it('正文里的 alt 文本会被转义，不能注入标签', async () => {
    const { html } = await renderMarkdown('```excalidraw\nflow\n<img src=x onerror=alert(1)>\n```\n');
    // 危险字符只允许待在属性引号内部（浏览器按属性值处理，不会生成标签）
    expect(html).toContain('alt="<img src=x onerror=alert(1)>"');
    expect(html).not.toContain('><img src=x');
    // 图注里的尖括号被转成实体，页面上是纯文本
    expect(html).toContain('&#x3C;img');
  });
});
