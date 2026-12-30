import { safeJsonLd } from '@/lib/json-ld';

/**
 * 文章结构化数据（JSON-LD，docs/07 §2）。
 *
 * 为什么用 `<script type="application/ld+json">` 内联而不是走 metadata API：
 * Next 的 `metadata` 只覆盖基础 meta/OG 标签，BlogPosting 这类结构化数据没有官方字段。
 * 内联脚本是搜索引擎与 AI 摘要在页面里找结构化数据的标准位置。
 *
 * 安全：内容全部来自数据库并经 `safeJsonLd` 转义（`<` → `\u003c`），
 * 标题里出现 `</script>` 也不会截断脚本。
 */
export type ArticleJsonLdProps = {
  title: string;
  description: string | null;
  slug: string;
  url: string;
  siteUrl: string;
  siteName: string;
  author: string;
  publishedAt: Date | null;
  updatedAt: Date;
  coverUrl: string | null;
  categoryName?: string | null;
  tagNames?: string[];
  wordCount?: number;
};

export function ArticleJsonLd(props: ArticleJsonLdProps) {
  const {
    title,
    description,
    url,
    siteUrl,
    siteName,
    author,
    publishedAt,
    updatedAt,
    coverUrl,
    categoryName,
    tagNames,
    wordCount,
  } = props;

  const data = {
    '@context': 'https://schema.org',
    '@type': 'BlogPosting',
    headline: title,
    description: description ?? undefined,
    image: coverUrl ? [coverUrl] : undefined,
    datePublished: publishedAt?.toISOString(),
    dateModified: updatedAt.toISOString(),
    author: { '@type': 'Person', name: author, url: `${siteUrl}/about` },
    publisher: { '@type': 'Organization', name: siteName },
    mainEntityOfPage: { '@type': 'WebPage', '@id': url },
    articleSection: categoryName ?? undefined,
    keywords: tagNames && tagNames.length > 0 ? tagNames.join(',') : undefined,
    wordCount: wordCount && wordCount > 0 ? wordCount : undefined,
    inLanguage: 'zh-CN',
  };

  return (
    <script
      type="application/ld+json"
      // 已转义，安全性见文件头注释
      dangerouslySetInnerHTML={{ __html: safeJsonLd(data) }}
    />
  );
}