/**
 * 从「服务端已渲染好的正文 HTML」里提取目录，并做一处显示层修正。
 *
 * 为什么从 HTML 提取而不是再解析一次 Markdown：
 * 详情页注入浏览器的正文是 `posts.content_html`（渲染管线消毒后的产物），
 * 目录里的锚点必须与这份 HTML 里的标题 id 完全一致。如果改用「再跑一次
 * renderMarkdown 拿 toc」的做法，就有两份产物可能不同步的风险（例如老文章的
 * content_html 与 content 已经漂移），表现为「点目录跳不到」。
 * 从同一份 HTML 提取，一致性是结构性的，不依赖人工同步。
 *
 * 提取规则与 hast 版的 extractToc 对齐：
 * - 只认 h1~h6 且带非空 id；
 * - 跳过类名含 `sr-only` 的标题（脚注区「参考链接」是辅助文本，不该进目录）；
 * - 标题文本去掉 rehypeHeadingAnchors 插入的 `§` 锚点链接。
 */

import type { TocItem } from '@/lib/markdown';

/** 标题块：属性里可能有 id / class，顺序不固定，所以整体捕获后再解析 */
const HEADING_BLOCK = /<h([1-6])\b([^>]*)>([\s\S]*?)<\/h\1>/gi;

/** 从属性串里取某个属性值（HTML 序列化后的引号固定为双引号） */
function readAttribute(attributes: string, name: string): string | null {
  const matched = new RegExp(`${name}="([^"]*)"`, 'i').exec(attributes);
  return matched?.[1] ?? null;
}

const NAMED_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
};

/** 反转义标题文本：rehype-stringify 会把 `&`、`<` 等写成实体 */
function decodeEntities(value: string): string {
  return value
    .replace(/&#(\d+);/g, (_, code: string) => String.fromCodePoint(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_, code: string) => String.fromCodePoint(Number.parseInt(code, 16)))
    .replace(/&([a-z]+);/gi, (match, name: string) => NAMED_ENTITIES[name.toLowerCase()] ?? match);
}

/** 去掉标题里的锚点链接与所有内联标签，得到纯文本 */
function headingText(innerHtml: string): string {
  const withoutAnchor = innerHtml.replace(
    /<a\b[^>]*class="[^"]*heading-anchor[^"]*"[^>]*>[\s\S]*?<\/a>/gi,
    '',
  );
  return decodeEntities(withoutAnchor.replace(/<[^>]+>/g, '')).replace(/\s+/g, ' ').trim();
}

/**
 * 提取目录。
 *
 * 用正则而不是引入 HTML 解析器：输入是本项目渲染管线产出的规范化 HTML
 * （标签成对、属性双引号、无自闭合标题），正则足以处理，且不必为一个目录
 * 额外引入 parse5 这类依赖。原始 HTML 已在入库前被 rehype-sanitize 白名单过滤，
 * 不存在畸形标签。
 */
export function extractTocFromHtml(html: string): TocItem[] {
  const toc: TocItem[] = [];
  if (!html) return toc;

  HEADING_BLOCK.lastIndex = 0;
  let match: RegExpExecArray | null = HEADING_BLOCK.exec(html);
  while (match !== null) {
    const depth = Number(match[1]);
    const attributes = match[2] ?? '';
    const inner = match[3] ?? '';
    const id = readAttribute(attributes, 'id');
    const className = readAttribute(attributes, 'class') ?? '';

    const isAuxiliary = className.split(/\s+/).includes('sr-only');
    const text = headingText(inner);

    if (id && !isAuxiliary && text.length > 0) {
      toc.push({ id: decodeEntities(id), text, depth });
    }
    match = HEADING_BLOCK.exec(html);
  }

  return toc;
}

/**
 * 把正文里的一级标题降为二级。
 *
 * 原因：页面自身的 `<h1>` 是文章标题，正文若再用 `<h1>` 就会出现两个一级标题，
 * 屏幕阅读器与 SEO 都会把它当成两个并列主题（a11y 要求每页一个 h1）。
 * 只降 h1，不动 h2~h6：作者写的层级关系保持不变，标题 id 也不改，锚点照旧可用。
 * 这是显示层修正，不改库里的 content_html。
 */
export function demoteBodyH1(html: string): string {
  if (!html.includes('<h1')) return html;
  return html.replace(/<h1\b/gi, '<h2').replace(/<\/h1>/gi, '</h2>');
}

/** 正文是否为空（渲染后只有空白或空段落时不该出空壳排版） */
export function isEmptyBody(html: string | null | undefined): boolean {
  if (!html) return true;
  const withoutTags = html.replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ');
  return withoutTags.trim().length === 0 && !/<(img|video|iframe|pre|table|hr)\b/i.test(html);
}

/** 标题数量：用于判断是否值得渲染目录（只有一两个标题时目录没有意义） */
export function shouldRenderToc(toc: TocItem[]): boolean {
  return toc.length >= 2;
}