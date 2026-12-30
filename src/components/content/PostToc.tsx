'use client';

import { useEffect, useState } from 'react';
import type { TocItem } from '@/lib/markdown';
import { cx } from '@/lib/utils';

/**
 * 文章目录（客户端组件，负责滚动高亮）。
 *
 * 数据来源：服务端从已渲染正文 HTML 里提取（见 `server/content/toc.ts`），
 * 因此 id 与正文标题 id 结构性一致，这里只负责「点亮当前章节」。
 *
 * 为什么不用 IntersectionObserver：
 * 观察器只能回答「元素是否可见」，而目录高亮要回答「读者现在读的是哪一节」。
 * 长章节（一屏以上）在观察器下会整段不触发回调，表现为高亮卡住不动。
 * 这里改用「最后一个已划过阈值线的标题」判定，并在触底时强制点亮最后一节 ——
 * 最后一节通常很短，永远越不过阈值线，不特殊处理就会出现「读到结尾但目录还停在上一节」。
 *
 * 性能：监听 scroll 但用 requestAnimationFrame 合帧，滚动期间每帧最多算一次
 * getBoundingClientRect；不动画、不改布局，不触发额外回流。
 */
export function PostToc({ items, className }: { items: TocItem[]; className?: string }) {
  const [activeId, setActiveId] = useState<string | null>(items[0]?.id ?? null);
  // 用 id 拼出的签名做依赖：items 是每次 SSR 传下来的新数组，直接放进依赖会反复重绑监听
  const signature = items.map((item) => item.id).join('|');

  useEffect(() => {
    const headings = items
      .map((item) => document.getElementById(item.id))
      .filter((element): element is HTMLElement => element !== null);

    if (headings.length === 0) return;

    let frame = 0;
    /** 判定线：页头（64px）加上一点余量，标题划过这里就算「进入该节」 */
    const THRESHOLD = 96;

    const update = () => {
      frame = 0;
      const first = headings[0];
      const last = headings[headings.length - 1];
      if (!first || !last) return;

      let current = first.id;
      for (const heading of headings) {
        if (heading.getBoundingClientRect().top - THRESHOLD <= 0) current = heading.id;
      }

      const atBottom =
        window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 4;
      setActiveId(atBottom ? last.id : current);
    };

    const onScroll = () => {
      if (frame) return;
      frame = window.requestAnimationFrame(update);
    };

    update();
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll);

    return () => {
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onScroll);
      if (frame) window.cancelAnimationFrame(frame);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 依赖签名即可，见上方注释
  }, [signature]);

  if (items.length < 2) return null;

  const baseDepth = Math.min(...items.map((item) => item.depth));
  const maxIndentLevel = 4;
  const indentStep = 12;

  return (
    <nav aria-labelledby="toc-heading" className={cx('text-meta', className)}>
      <p id="toc-heading" className="font-mono text-caption tracking-[0.18em] text-ink-faint">
        目录
      </p>
      <ol className="mt-3 space-y-1 border-l border-hairline pl-4">
        {items.map((item) => {
          const level = Math.min(item.depth - baseDepth, maxIndentLevel);
          const active = item.id === activeId;
          return (
            <li key={item.id} style={{ paddingLeft: level * indentStep }}>
              <a
                href={`#${item.id}`}
                aria-current={active ? 'location' : undefined}
                onClick={() => setActiveId(item.id)}
                className={cx(
                  'motion-fast block rounded-sm border-l-2 py-1 pl-2 -ml-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent',
                  active
                    ? 'border-accent font-medium text-ink-strong'
                    : 'border-transparent text-ink-muted hover:text-accent',
                )}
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