/**
 * Markdown 里的绘图嵌入（```excalidraw 代码块 → 静态图片）。
 *
 * 语法（写在文章 Markdown 里）：
 *   ```excalidraw
 *   系统架构图
 *   ```
 * 代码块内容就是绘图的 slug。也支持两行写法：第二行作为 alt 文本。
 *   ```excalidraw
 *   system-arch
 *   整体架构：请求从网关进来，落到内容服务
 *   ```
 *
 * 为什么转成 `<img>` 而不是内联 SVG：
 * 1. 内联 SVG 在页面里是 DOM，元素可被选中、可被拖拽，还可能带 `<a>` 之类的交互节点——
 *    这正是任务要求「前台不能编辑或操作」要排除的东西；
 * 2. `<img>` 是替换元素，浏览器不会执行其中任何脚本，也没有事件目标，天然只读；
 * 3. 内联会让每张图的几 KB~几百 KB 直接进 HTML 文档，多图文章的首屏会明显变慢。
 *
 * 渲染时机：这一步在服务端的 Markdown 管线里完成（remark 插件，mdast 阶段），
 * 产物是普通的 figure/img 节点，随后照常经过 rehypeSanitize。
 * 也就是说前台拿到的始终是一段静态 HTML，浏览器里不存在 Excalidraw 运行时。
 */

/** 只接受「slug 形态」的内容，避免把任意字符串拼进 HTML 属性 */
const SLUG_PATTERN = /^[\w\u4e00-\u9fa5-]{1,80}$/;

type MdNode = {
  type: string;
  value?: string;
  lang?: string | null;
  children?: MdNode[];
};

/** 极小的递归替换器：不引额外 AST 遍历库，避免为一个插件加依赖 */
function replaceCodeBlocks(node: MdNode): void {
  if (!node.children) return;

  for (let index = 0; index < node.children.length; index += 1) {
    const child = node.children[index];
    if (!child) continue;

    if (child.type === 'code' && child.lang === 'excalidraw') {
      const replacement = buildFigure(child.value ?? '');
      if (replacement) {
        node.children[index] = replacement;
        continue;
      }
      // 语法不合法就保留原样：让作者看到自己的代码块，而不是静默吞掉
      continue;
    }

    replaceCodeBlocks(child);
  }
}

function buildFigure(rawContent: string): MdNode | null {
  const lines = rawContent
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
  const slug = lines[0] ?? '';
  if (!SLUG_PATTERN.test(slug)) return null;

  const altText = lines.slice(1).join(' ').slice(0, 200);
  const alt = altText.length > 0 ? altText : `绘图：${slug}`;
  const href = `/drawings/${encodeURIComponent(slug)}/svg`;

  // 属性值全部经过 HTML 转义；slug 已用白名单正则限定，不存在引号注入
  const html = [
    '<figure>',
    `<img src="${href}" alt="${escapeHtmlAttribute(alt)}" loading="lazy" decoding="async">`,
    `<figcaption>${escapeHtmlText(altText.length > 0 ? altText : slug)}</figcaption>`,
    '</figure>',
  ].join('');

  return { type: 'html', value: html };
}

function escapeHtmlAttribute(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function escapeHtmlText(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/** remark 插件：在 mdast 阶段把 excalidraw 代码块替换成 figure */
export function remarkDrawingEmbed() {
  return (tree: MdNode): void => {
    replaceCodeBlocks(tree);
  };
}
