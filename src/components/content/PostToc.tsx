import type { TocItem } from '@/lib/markdown';

/**
 * 文章目录（服务端组件）。
 *
 * 目录数据来自渲染管线的同一棵 hast 树，id 与正文标题 id 严格一致，
 * 所以不需要在前端用 slugger 再算一遍（算错就会出现「点了跳不到」）。
 *
 * 层级不做无限缩进：h1 起每深一层缩进 12px，超过四层不再继续加，
 * 否则窄屏上目录会被挤成一列单字。
 */
const INDENT_STEP = 12;
const MAX_INDENT_LEVEL = 4;

export function PostToc({ items }: { items: TocItem[] }) {
  if (items.length < 2) return null;
  const baseDepth = Math.min(...items.map((item) => item.depth));

  return (
    <nav aria-labelledby="toc-heading" className="text-meta">
      <p id="toc-heading" className="font-mono text-caption tracking-[0.18em] text-ink-faint">
        目录
      </p>
      <ol className="mt-3 space-y-2 border-l border-hairline pl-4">
        {items.map((item) => {
          const level = Math.min(item.depth - baseDepth, MAX_INDENT_LEVEL);
          return (
            <li key={item.id} style={{ paddingLeft: level * INDENT_STEP }}>
              <a
                href={`#${item.id}`}
                className="text-ink-muted transition-colors hover:text-accent"
              >
                {item.text}
              </a>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}