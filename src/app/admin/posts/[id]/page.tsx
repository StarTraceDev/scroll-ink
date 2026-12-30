import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { PostEditor } from '@/components/admin/PostEditor';
import { requireSession } from '@/server/auth/session';
import { ApiError } from '@/server/http/errors';
import { getAdminPost } from '@/server/services/post.service';
import { listCategories, listTags } from '@/server/services/taxonomy.service';

/**
 * 编辑已有文章。
 *
 * 详情由服务端读好再交给客户端组件：这样打开编辑器不需要先发一个 GET，
 * 也不会出现「表单先空着再被填上」的闪烁。
 * 文章不存在或无权操作时直接 404 / 403 —— 与接口保持同一套判定。
 */

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: '编辑文章',
  robots: { index: false, follow: false },
};

type PageProps = { params: Promise<{ id: string }> };

export default async function EditPostPage({ params }: PageProps) {
  const session = await requireSession();
  const { id } = await params;

  const [post, categories, tags] = await Promise.all([
    getAdminPost(id, session).catch((error: unknown) => {
      if (error instanceof ApiError) {
        if (error.code === 'NOT_FOUND') notFound();
        if (error.code === 'FORBIDDEN') notFound();
      }
      throw error;
    }),
    listCategories('admin'),
    listTags('admin'),
  ]);

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 flex-col gap-0.5">
          <h1 className="truncate text-title font-semibold text-ink-strong">{post.title || '未命名'}</h1>
          <p className="font-mono text-[0.75rem] text-ink-faint">/posts/{post.slug}</p>
        </div>
        <Link href="/admin/posts" className="text-meta text-ink-muted hover:text-accent">
          ← 返回列表
        </Link>
      </div>

      <PostEditor
        mode="edit"
        postId={post.id}
        categories={categories.map((item) => ({ id: item.id, name: item.name, slug: item.slug }))}
        tags={tags.map((item) => ({ id: item.id, name: item.name, slug: item.slug }))}
        initial={{
          title: post.title,
          slug: post.slug,
          summary: post.summary ?? '',
          content: post.content,
          categoryId: post.categoryId ?? '',
          // 详情里的 tags 是摊平后的 { name, slug }，回填选中状态得回到选项列表里查 id
          tagIds: tags.filter((option) => post.tags.some((tag) => tag.slug === option.slug)).map((option) => option.id),
          coverUrl: post.coverUrl ?? '',
          allowComment: post.allowComment,
          isPinned: post.isPinned,
          status: post.status,
        }}
      />
    </div>
  );
}