import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { PostToc } from '@/components/content/PostToc';
import { renderMarkdown } from '@/lib/markdown';
import { decodeRouteSegment } from '@/server/content/slug';
import { ApiError } from '@/server/http/errors';
import { getPublicPostBySlug } from '@/server/services/post.service';

/**
 * 文章详情页（服务端渲染）。
 *
 * 三件事在服务端做完，客户端只拿结果：
 * 1. 可见性判定 —— 草稿 / 归档 / 定时未到一律 notFound()，走的还是 API 那一套规则；
 * 2. Markdown 渲染与消毒 —— 与接口返回的 contentHtml 同一条管线；
 * 3. 目录提取 —— 从渲染后的标题结构生成，id 天然对齐。
 *
 * 正文用 dangerouslySetInnerHTML 注入是安全的：注入的是 rehype-sanitize 白名单过滤后的结果，
 * 不是用户原文。这一点在 docs/09 §2.1 有明确约束，改渲染管线时必须保持「消毒是最后一步」。
 */

type PageProps = { params: Promise<{ slug: string }> };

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

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { slug } = await params;
  const post = await fetchPost(decodeRouteSegment(slug));
  if (!post) return { title: '文章不存在' };

  return {
    title: post.title,
    description: post.summary ?? undefined,
    openGraph: {
      title: post.title,
      description: post.summary ?? undefined,
      type: 'article',
      publishedTime: post.publishedAt?.toISOString(),
    },
  };
}

export default async function PostPage({ params }: PageProps) {
  const { slug } = await params;
  const post = await fetchPost(decodeRouteSegment(slug));
  if (!post) notFound();

  const { html, toc, readingTime } = await renderMarkdown(post.content);

  return (
    <article className="mx-auto w-full max-w-content px-6 py-16">
      <header className="border-b border-hairline pb-8">
        <div className="flex flex-wrap items-center gap-3 text-meta text-ink-muted">
          {post.category ? (
            <Link href={`/posts?category=${post.category.slug}`} className="hover:text-accent">
              {post.category.name}
            </Link>
          ) : null}
          {post.publishedAt ? <time dateTime={post.publishedAt.toISOString()}>{DATE_FORMATTER.format(post.publishedAt)}</time> : null}
          <span aria-hidden="true">·</span>
          <span>约 {readingTime} 分钟</span>
        </div>
        <h1 className="mt-4 font-serif text-h1 text-ink-strong">{post.title}</h1>
        {post.summary ? <p className="mt-4 max-w-prose text-lead text-ink-muted">{post.summary}</p> : null}
        {post.tags.length > 0 ? (
          <ul className="mt-6 flex flex-wrap gap-2">
            {post.tags.map((tag) => (
              <li key={tag.slug}>
                <Link
                  href={`/posts?tag=${tag.slug}`}
                  className="rounded-full border border-hairline px-3 py-1 text-meta text-ink-muted transition-colors hover:border-accent hover:text-accent"
                >
                  {tag.name}
                </Link>
              </li>
            ))}
          </ul>
        ) : null}
      </header>

      <div className="mt-10 grid gap-12 lg:grid-cols-[1fr_14rem]">
        {/* 已消毒的 HTML，详见文件头注释 */}
        <div className="prose-ink min-w-0 max-w-prose" dangerouslySetInnerHTML={{ __html: html }} />
        <aside className="hidden lg:block">
          <div className="sticky top-24">
            <PostToc items={toc} />
          </div>
        </aside>
      </div>

      <footer className="mt-16 border-t border-hairline pt-6 text-meta text-ink-muted">
        <Link href="/posts" className="hover:text-accent">
          ← 回到文章列表
        </Link>
      </footer>
    </article>
  );
}