import type { Metadata } from 'next';
import Image from 'next/image';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ArticleJsonLd } from '@/components/content/ArticleJsonLd';
import { PostToc } from '@/components/content/PostToc';
import { PostListItem } from '@/components/site/PostListItem';
import { siteConfig } from '@/config/site.config';
import { absoluteUrl } from '@/lib/utils';
import { renderMarkdown } from '@/lib/markdown';
import { decodeRouteSegment } from '@/server/content/slug';
import { demoteBodyH1, extractTocFromHtml, isEmptyBody, shouldRenderToc } from '@/server/content/toc';
import { ApiError } from '@/server/http/errors';
import {
  getAdjacentPublicPosts,
  getPublicPostBySlug,
  listRelatedPublicPosts,
} from '@/server/services/post.service';

/**
 * 文章详情页（服务端渲染）。
 *
 * 数据来源：`post.service.getPublicPostBySlug`，可见性规则与 `/api/posts/[slug]` 完全同一套
 * （未发布 / 定时未到 / 已归档 / 已软删除 → 一律 404，不暴露「存在但不可见」）。
 *
 * 渲染约束：
 * - 正文优先用库里已渲染好的 `contentHtml`（服务端产物），**不在前端二次解析 Markdown**；
 *   只有在历史数据 contentHtml 为空时才在服务端补渲染一次，作为兜底；
 * - 目录从**同一份 HTML** 提取（`extractTocFromHtml`），保证锚点与正文标题 id 一致；
 * - 注入 innerHTML 的安全前提是渲染管线的最后一步是 rehype-sanitize（docs/09 §2.1），
 *   改管线时必须保持「消毒在最后」。
 */

type PageProps = { params: Promise<{ slug: string }> };

export const revalidate = 3600;

/**
 * 这里**刻意不放 `loading.tsx`**：路由级 loading 会先流出一个 200 的页面外壳，
 * `notFound()` 只能在流中渲染 404 界面、拿不回 404 状态码。实测过两种形态：
 * - 有 loading.tsx：草稿 slug → HTTP 200 + 404 界面（页面已流出，状态码改不动）
 * - 无 loading.tsx：草稿 slug → HTTP 404（符合 docs/07 §4「不可见即 404」）
 * 列表页 /posts 没有 404 语义，骨架放在那里。
 */

const DATE_FORMATTER = new Intl.DateTimeFormat('zh-CN', {
  year: 'numeric',
  month: 'long',
  day: 'numeric',
  timeZone: 'Asia/Shanghai',
});

/** 取文章；不可见与不存在都归一成 null，交给 notFound() 处理 */
async function fetchPost(slug: string) {
  try {
    return await getPublicPostBySlug(slug);
  } catch (error) {
    if (error instanceof ApiError && error.code === 'NOT_FOUND') return null;
    throw error;
  }
}

/** 正文 HTML：优先服务端已渲染产物，缺失时兜底渲染，并降掉正文里的一级标题 */
async function resolveBody(post: { contentHtml: string | null; content: string }) {
  const stored = post.contentHtml?.trim();
  const html = stored && stored.length > 0 ? stored : (await renderMarkdown(post.content)).html;
  return demoteBodyH1(html);
}

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { slug } = await params;
  const post = await fetchPost(decodeRouteSegment(slug));
  // 不存在的文章给一个可索引的占位标题，但页面本身是 404，不会被收录
  if (!post) return { title: '文章不存在', robots: { index: false, follow: false } };

  const canonical = absoluteUrl(`/posts/${encodeURIComponent(post.slug)}`);
  const description = post.summary ?? `《${post.title}》，作者 ${post.author.displayName}。`;

  return {
    title: post.title,
    description,
    keywords: post.tags.map((tag) => tag.name),
    alternates: { canonical },
    openGraph: {
      type: 'article',
      url: canonical,
      title: post.title,
      description,
      siteName: siteConfig.name,
      locale: 'zh_CN',
      publishedTime: post.publishedAt?.toISOString(),
      modifiedTime: post.updatedAt.toISOString(),
      authors: [post.author.displayName],
      tags: post.tags.map((tag) => tag.name),
      images: post.coverUrl ? [{ url: absoluteUrl(post.coverUrl), alt: post.title }] : undefined,
    },
    twitter: {
      card: post.coverUrl ? 'summary_large_image' : 'summary',
      title: post.title,
      description,
    },
    robots: { index: true, follow: true },
  };
}

export default async function PostPage({ params }: PageProps) {
  const { slug } = await params;
  const post = await fetchPost(decodeRouteSegment(slug));
  if (!post) notFound();

  const html = await resolveBody(post);
  const bodyEmpty = isEmptyBody(html);
  const toc = bodyEmpty ? [] : extractTocFromHtml(html);
  const showToc = shouldRenderToc(toc);

  const [{ prev, next }, related] = await Promise.all([
    getAdjacentPublicPosts(post),
    listRelatedPublicPosts(post, 3),
  ]);

  const canonical = absoluteUrl(`/posts/${encodeURIComponent(post.slug)}`);

  return (
    <div className="mx-auto w-full max-w-content py-16 lg:max-w-[calc(var(--container-content)+17rem)]">
      {/*
        版心宽度：桌面端右侧多出 14rem 目录 + 3rem 间距，若仍按 42rem 的正文版心收窄，
        正文会被挤到 336px（约 21 个中文字/行），比手机端还窄。
        所以 lg 起把外壳放宽到「正文 42rem + 目录 14rem + 间距 3rem」（左右内边距由 (site)/layout 的 main 统一提供，页面不再重复加），
        目录出现时正文行宽仍是 42rem（≈42 个中文字/行，符合 docs/08 的 38~45 字）。
      */}
      <article>
        <header className="border-b border-hairline pb-8">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-meta text-ink-muted">
            {post.category ? (
              <Link
                href={`/categories/${encodeURIComponent(post.category.slug)}`}
                className="rounded-sm text-accent hover:text-accent-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
              >
                {post.category.name}
              </Link>
            ) : (
              <span>未分类</span>
            )}
            {post.publishedAt ? (
              <time dateTime={post.publishedAt.toISOString()}>{DATE_FORMATTER.format(post.publishedAt)}</time>
            ) : null}
            <span aria-hidden="true">·</span>
            <span>约 {post.readingTime} 分钟</span>
            {/*
              浏览量预留位（本轮不实现，见 docs/06 §6）。
              TODO(P2-阅读页): 接入浏览量统计时在此处渲染 viewCount，并新增 POST /api/posts/[slug]/view
              以 Redis 去重（同一 IP + slug 30 分钟内只记一次）后再累加 posts.view_count。
              现在刻意不显示 0，避免上线初期每篇文章都挂着「0 次阅读」。
            */}
          </div>

          <h1 className="mt-4 font-serif text-h1 text-ink-strong">{post.title}</h1>
          {post.summary ? <p className="mt-4 text-lead text-ink-muted">{post.summary}</p> : null}

          {post.tags.length > 0 ? (
            <ul className="mt-6 flex flex-wrap gap-2">
              {post.tags.map((tag) => (
                <li key={tag.slug}>
                  <Link
                    href={`/tags/${encodeURIComponent(tag.slug)}`}
                    className="motion-fast inline-flex min-h-9 items-center rounded-full border border-hairline px-3 text-meta text-ink-muted hover:border-accent hover:text-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                  >
                    {tag.name}
                  </Link>
                </li>
              ))}
            </ul>
          ) : null}

          <div className="mt-6">
            <Link
              href="/posts"
              className="text-meta text-ink-muted hover:text-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
            >
              ← 返回文章列表
            </Link>
          </div>
        </header>

        {post.coverUrl ? (
          <figure className="mt-8">
            {/*
              unoptimized：封面已经在上传管线里压成 WebP（P1 媒体模块），
              关闭即时优化可以避免为任意远程封面域名配置 next.config 的 remotePatterns。
            */}
            <Image
              src={post.coverUrl}
              alt={`${post.title} 的封面图`}
              width={1200}
              height={630}
              unoptimized
              sizes="(max-width: 768px) 100vw, 42rem"
              className="h-auto w-full rounded-card border border-hairline"
            />
          </figure>
        ) : null}

        {bodyEmpty ? (
          // 空正文不出空壳排版：给一句说明 + 出口，而不是一个只剩标题和页脚的页面
          <div className="mt-10 rounded-card border border-dashed border-hairline px-6 py-10 text-center">
            <p className="font-serif text-h3 text-ink-strong">这篇还没有正文</p>
            <p className="mt-3 text-body text-ink-muted">内容还在整理，先看看其他文章吧。</p>
            <Link
              href="/posts"
              className="mt-6 inline-flex min-h-11 items-center rounded-full border border-hairline px-5 text-meta text-ink hover:border-accent hover:text-accent"
            >
              浏览全部文章
            </Link>
          </div>
        ) : (
          <div className="mt-10 grid gap-12 lg:grid-cols-[minmax(0,1fr)_14rem]">
            {/* 已消毒的 HTML，安全性见文件头注释 */}
            <div
              className="prose-ink min-w-0 max-w-[var(--container-content)]"
              dangerouslySetInnerHTML={{ __html: html }}
            />
            {showToc ? (
              <aside aria-label="文章目录" className="hidden lg:block">
                <div className="sticky top-24 max-h-[calc(100dvh-8rem)] overflow-y-auto pr-1">
                  <PostToc items={toc} />
                </div>
              </aside>
            ) : null}
          </div>
        )}

        {showToc ? (
          // 移动端：侧栏放不下，收进可折叠的 details，避免目录把正文顶到第二屏
          <details className="mt-10 rounded-card border border-hairline px-4 py-3 lg:hidden">
            <summary className="cursor-pointer text-meta text-ink-strong">查看目录（{toc.length} 节）</summary>
            <div className="mt-3">
              <PostToc items={toc} />
            </div>
          </details>
        ) : null}
      </article>

      <nav aria-label="上一篇与下一篇" className="mt-16 border-t border-hairline pt-6">
        <ul className="grid gap-3 sm:grid-cols-2">
          <li>
            {prev ? (
              <Link
                href={`/posts/${encodeURIComponent(prev.slug)}`}
                className="motion-fast block h-full rounded-card border border-hairline px-4 py-3 hover:border-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
              >
                <span className="font-mono text-caption tracking-[0.16em] text-ink-faint">上一篇</span>
                <span className="mt-1 block text-body text-ink hover:text-accent">{prev.title}</span>
              </Link>
            ) : (
              <span className="block h-full rounded-card border border-dashed border-hairline px-4 py-3 text-meta text-ink-faint">
                上一篇：已经是第一篇了
              </span>
            )}
          </li>
          <li>
            {next ? (
              <Link
                href={`/posts/${encodeURIComponent(next.slug)}`}
                className="motion-fast block h-full rounded-card border border-hairline px-4 py-3 hover:border-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent sm:text-right"
              >
                <span className="font-mono text-caption tracking-[0.16em] text-ink-faint">下一篇</span>
                <span className="mt-1 block text-body text-ink hover:text-accent">{next.title}</span>
              </Link>
            ) : (
              <span className="block h-full rounded-card border border-dashed border-hairline px-4 py-3 text-meta text-ink-faint sm:text-right">
                下一篇：已经是最新一篇了
              </span>
            )}
          </li>
        </ul>
      </nav>

      {related.length > 0 ? (
        <section aria-labelledby="related-heading" className="mt-14">
          <h2 id="related-heading" className="font-mono text-caption tracking-[0.22em] text-ink-faint">
            相关文章
          </h2>
          <ul className="mt-2 divide-y divide-hairline">
            {related.map((item) => (
              <PostListItem key={item.id} post={item} />
            ))}
          </ul>
        </section>
      ) : null}

      <ArticleJsonLd
        title={post.title}
        description={post.summary}
        slug={post.slug}
        url={canonical}
        siteUrl={absoluteUrl('/')}
        siteName={siteConfig.name}
        author={post.author.displayName}
        publishedAt={post.publishedAt}
        updatedAt={post.updatedAt}
        coverUrl={post.coverUrl ? absoluteUrl(post.coverUrl) : null}
        categoryName={post.category?.name ?? null}
        tagNames={post.tags.map((tag) => tag.name)}
        wordCount={post.wordCount}
      />
    </div>
  );
}