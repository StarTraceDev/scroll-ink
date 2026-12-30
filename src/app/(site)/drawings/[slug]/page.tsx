import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { absoluteUrl } from '@/lib/utils';
import { decodeRouteSegment } from '@/server/content/slug';
import { ApiError } from '@/server/http/errors';
import { getPublicDrawingBySlug } from '@/server/services/drawing.service';

/**
 * 绘图独立只读展示页（`/drawings/[slug]`）。
 *
 * 只读的实现方式：整页不加载 Excalidraw 运行时，也没有任何客户端组件，
 * 图就是一张 `<img src="/drawings/[slug]/svg">`——
 * 替换元素不产生可拖拽 / 可选中 / 可编辑的子节点，点击也不会出现编辑框。
 * 出图路由本身会再验一次发布状态，未发布直接 404。
 *
 * 为什么还要有独立页：文章里嵌图适合正文语境，但一张复杂的架构图往往需要
 * 「单独发链接给别人看」的形态。这一页就是那个形态，URL 稳定、可直接分享。
 */

type PageProps = { params: Promise<{ slug: string }> };

const DATE_FORMATTER = new Intl.DateTimeFormat('zh-CN', {
  year: 'numeric',
  month: 'long',
  day: 'numeric',
  timeZone: 'Asia/Shanghai',
});

async function fetchDrawing(slug: string) {
  try {
    return await getPublicDrawingBySlug(slug);
  } catch (error) {
    // 不存在与未发布都归一成 404，不泄露「存在但没发布」
    if (error instanceof ApiError && error.code === 'NOT_FOUND') return null;
    throw error;
  }
}

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { slug } = await params;
  const drawing = await fetchDrawing(decodeRouteSegment(slug));
  if (!drawing) return { title: '绘图不存在', robots: { index: false, follow: false } };

  const canonical = absoluteUrl(`/drawings/${encodeURIComponent(drawing.slug)}`);
  const description = `${drawing.author.displayName}的绘图：${drawing.title}`;

  return {
    title: drawing.title,
    description,
    alternates: { canonical },
    openGraph: {
      type: 'article',
      url: canonical,
      title: drawing.title,
      description,
      images: [{ url: absoluteUrl(`/drawings/${encodeURIComponent(drawing.slug)}/svg`), alt: drawing.title }],
    },
    twitter: { card: 'summary_large_image', title: drawing.title, description },
    robots: { index: true, follow: true },
  };
}

export default async function DrawingPage({ params }: PageProps) {
  const { slug } = await params;
  const drawing = await fetchDrawing(decodeRouteSegment(slug));
  if (!drawing) notFound();

  return (
    <section className="mx-auto w-full max-w-content py-16">
      <header className="border-b border-hairline pb-6">
        <p className="font-mono text-caption tracking-[0.22em] text-ink-faint">DRAWING</p>
        <h1 className="mt-3 font-serif text-h1 text-ink-strong">{drawing.title}</h1>
        <p className="mt-2 text-meta text-ink-muted">
          {drawing.author.displayName} · 更新于 {DATE_FORMATTER.format(drawing.updatedAt)}
        </p>
      </header>

      <figure className="mt-8">
        {/*
          只读：img 没有可交互子节点，也没有 Excalidraw 运行时。
          刻意不用 next/image：出图路由已经做了发布校验与 CSP，且 SVG 交给 Image 优化
          需要全局打开 dangerouslyAllowSVG，等于为一张图放宽全站策略。
        */}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={`/drawings/${encodeURIComponent(drawing.slug)}/svg`}
          alt={drawing.title}
          loading="eager"
          decoding="async"
          className="h-auto w-full rounded-card border border-hairline bg-ink-inverse"
        />
        <figcaption className="mt-3 text-meta text-ink-faint">此图为静态展示，不可在页面上编辑。</figcaption>
      </figure>

      <div className="mt-10">
        <Link
          href="/posts"
          className="text-meta text-ink-muted hover:text-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
        >
          ← 返回文章列表
        </Link>
      </div>
    </section>
  );
}
