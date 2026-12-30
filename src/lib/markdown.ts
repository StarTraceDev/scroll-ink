import rehypeHighlight from 'rehype-highlight';
import rehypeRaw from 'rehype-raw';
import rehypeSanitize, { defaultSchema } from 'rehype-sanitize';
import rehypeSlug from 'rehype-slug';
import rehypeStringify from 'rehype-stringify';
import remarkGfm from 'remark-gfm';
import remarkParse from 'remark-parse';
import remarkRehype from 'remark-rehype';
import { unified } from 'unified';
import { visit } from 'unist-util-visit';
import type { Element, Root as HastRoot } from 'hast';
import { remarkDrawingEmbed } from '@/server/content/remark-drawing';

/**
 * Markdown 渲染管线（docs/06 §1.4、docs/09 §2.1）。
 *
 * 只在服务端执行：解析与消毒都在 Node 运行时完成，产物是消毒后的 HTML 字符串，
 * 客户端只接收结果，不再参与 Markdown 解析（避免把 parser 打进浏览器包，也避免
 * 「客户端渲染 + innerHTML」这条经典 XSS 路径）。
 *
 * 管线顺序有强约束，改动前先看这条链路：
 *   parse → gfm 扩展 → rehype（允许原始 HTML）→ rehype-raw 解析原始 HTML
 *   → 标题锚点 id → 代码高亮 → 链接/图片增强 → **消毒** → 序列化
 *
 * 为什么 allowDangerousHtml 是 true、而不是直接丢掉原始 HTML：
 * Markdown 规范允许内联 HTML，作者会用到 <details>、<kbd>、<sub> 这类标签；
 * 一刀切丢弃会让正常排版失效。真正的防线是后面的 rehype-sanitize：
 * 白名单之外的标签、属性和协议一律删除，而不是「尽力保留」。
 */

/** 消毒白名单：在 GitHub schema（defaultSchema）基础上按本项目需要做最小放宽 */
export const markdownSchema: typeof defaultSchema = {
  ...defaultSchema,
  tagNames: Array.from(
    new Set([...(defaultSchema.tagNames ?? []), 'figure', 'figcaption', 'mark', 'kbd', 'details', 'summary']),
  ),
  attributes: {
    ...defaultSchema.attributes,
    // 标题 id 由 rehype-slug 生成，必须允许，否则目录锚点全部失效
    '*': Array.from(new Set([...(defaultSchema.attributes?.['*'] ?? []), 'id'])),
    // rel / target 由本站的链接增强插件写入，属于固定安全值
    a: ['href', 'rel', 'target', 'title', 'id', 'className', 'ariaHidden', 'ariaDescribedBy', 'dataFootnoteRef'],
    // loading / decoding 是图片懒加载属性；宽高留给作者控制布局抖动
    img: ['src', 'alt', 'title', 'loading', 'decoding', 'width', 'height'],
    // 高亮插件会写 hljs / language-xxx 类名
    code: ['className'],
    span: ['className'],
    // GFM 任务列表的复选框：只允许 disabled 的复选框，不允许可交互控件混进正文
    input: ['type', 'checked', 'disabled'],
    div: ['className'],
    section: ['className', 'dataFootnotes'],
    sup: ['id', 'className'],
    li: ['className', 'id'],
  },
  protocols: {
    ...defaultSchema.protocols,
    // 只放行 http / https / mailto：javascript:、 一律拦掉
    href: ['http', 'https', 'mailto'],
    src: ['http', 'https'],
  },
  /**
   * 关掉 id 的 clobber 前缀改写，只保留 name 的防护。
   * 原因：clobberPrefix 会把标题 id 改成 `user-content-xxx`，目录锚点与外部深链全部要跟着改，
   * 而本站标题 id 只用于页面内跳转。name 属性仍然禁止（表单元素命名是 DOM clobbering 的主要入口）。
   */
  clobber: ['name'],
};

/** 目录条目：id 与渲染后的标题 id 完全一致，depth 为 1~6 */
export type TocItem = {
  id: string;
  text: string;
  depth: number;
};

export type RenderedMarkdown = {
  html: string;
  toc: TocItem[];
  wordCount: number;
  readingTime: number;
};

/** 外链改写的判定：站内相对路径与同站绝对路径不加 target */
function isExternalUrl(href: string): boolean {
  return /^(https?:)?\/\//i.test(href);
}

/**
 * 链接增强：外链加 target/_blank 与 rel，避免新标签页拿到 window.opener（反向 tabnabbing）。
 *
 * nofollow 一起加上：正文里的外链不传递权重，属于博客的常见约定。
 */
function rehypeSafeLinks() {
  return (tree: HastRoot): void => {
    visit(tree, 'element', (node: Element) => {
      if (node.tagName !== 'a') return;
      const href = node.properties?.href;
      if (typeof href !== 'string' || !isExternalUrl(href)) return;
      node.properties.target = '_blank';
      node.properties.rel = ['noopener', 'noreferrer', 'nofollow'];
    });
  };
}

/**
 * 图片懒加载：首屏之外一律 lazy，并带 decoding=async。
 * 不设置宽高——强制宽高会把作者没写尺寸的图压变形，布局抖动交给 CSS 的 aspect-ratio。
 */
function rehypeLazyImages() {
  return (tree: HastRoot): void => {
    visit(tree, 'element', (node: Element) => {
      if (node.tagName !== 'img') return;
      node.properties.loading = 'lazy';
      node.properties.decoding = 'async';
    });
  };
}

/** 标题锚点：在标题末尾插入 "§" 链接，供复制深链。视觉细节交给 .prose-ink 的样式 */
const HEADING_ANCHOR_CLASS = 'heading-anchor';

function rehypeHeadingAnchors() {
  return (tree: HastRoot): void => {
    visit(tree, 'element', (node: Element) => {
      if (!/^h[1-6]$/.test(node.tagName)) return;
      const id = node.properties?.id;
      if (typeof id !== 'string' || id.length === 0) return;
      node.children.push({
        type: 'element',
        tagName: 'a',
        properties: {
          href: `#${id}`,
          className: [HEADING_ANCHOR_CLASS],
          ariaHidden: 'true',
          tabIndex: -1,
        },
        children: [{ type: 'text', value: '§' }],
      });
    });
  };
}

/** 取元素的纯文本，跳过锚点链接自身，避免标题文字里混进 "§" */
function textOf(node: Element): string {
  let text = '';
  for (const child of node.children) {
    if (child.type === 'text') {
      text += child.value;
      continue;
    }
    if (child.type !== 'element') continue;
    const className = child.properties?.className;
    const isAnchor =
      Array.isArray(className) && className.some((name) => String(name) === HEADING_ANCHOR_CLASS);
    if (isAnchor) continue;
    text += textOf(child);
  }
  return text.trim();
}

/** 从已消毒的 hast 树里按出现顺序提取目录（层级即 h1~h6 的数字） */
export function extractToc(tree: HastRoot): TocItem[] {
  const toc: TocItem[] = [];
  visit(tree, 'element', (node: Element) => {
    const matched = /^h([1-6])$/.exec(node.tagName);
    if (!matched) return;
    const id = node.properties?.id;
    if (typeof id !== 'string' || id.length === 0) return;
    // 脚注区的标题是辅助文本（sr-only），写进目录只会干扰阅读
    const className = node.properties?.className;
    if (Array.isArray(className) && className.some((name) => String(name) === 'sr-only')) return;
    toc.push({ id, text: textOf(node), depth: Number(matched[1]) });
  });
  return toc;
}

/**
 * 字数与阅读时长（docs/06 §1.5）。
 * 中文按字计数，英文按词计数；混合文本折算 350 字/分钟，最少 1 分钟。
 */
export function countWords(text: string): { wordCount: number; readingTime: number } {
  const cjk = (text.match(/[\u4e00-\u9fa5]/g) ?? []).length;
  const words = (text.match(/[a-zA-Z0-9]+/g) ?? []).length;
  const wordCount = cjk + words;
  return { wordCount, readingTime: Math.max(1, Math.ceil(wordCount / 350)) };
}

/** 单例 processor：插件注册只做一次，渲染时复用（parse/run/stringify 都是无状态的） */
const processor = unified()
  .use(remarkParse)
  .use(remarkGfm)
  // 绘图嵌入必须在 remarkRehype 之前：它工作在 mdast 阶段，
  // 把 ```excalidraw 代码块换成 figure/img 的 html 节点，之后照常被 rehypeRaw 解析、
  // 被 rehypeSanitize 过滤（见 server/content/remark-drawing.ts 的说明）
  .use(remarkDrawingEmbed)
  .use(remarkRehype, { allowDangerousHtml: true, footnoteLabel: '参考链接' })
  .use(rehypeRaw)
  .use(rehypeSlug)
  .use(rehypeHighlight, { detect: false, ignoreMissing: true })
  .use(rehypeSafeLinks)
  .use(rehypeLazyImages)
  .use(rehypeHeadingAnchors)
  .use(rehypeSanitize, markdownSchema)
  .use(rehypeStringify);

/**
 * 渲染 Markdown。
 *
 * 分三步走（parse → run → stringify）而不是 process()，是为了在 run 之后拿到
 * 消毒后的 hast 树直接提取目录：目录里的 id 与 HTML 里的 id 天然一致，
 * 不需要再用 slugger 猜一遍（猜错就会出现「点了目录跳不到」的问题）。
 */
export async function renderMarkdown(markdown: string): Promise<RenderedMarkdown> {
  const mdast = processor.parse(markdown);
  const tree = (await processor.run(mdast)) as HastRoot;
  const html = processor.stringify(tree);
  const { wordCount, readingTime } = countWords(markdown);
  return { html: String(html), toc: extractToc(tree), wordCount, readingTime };
}