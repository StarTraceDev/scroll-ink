import type { Metadata } from 'next';
import Link from 'next/link';
import { PostEditor } from '@/components/admin/PostEditor';
import { requireSession } from '@/server/auth/session';
import { listCategories, listTags } from '@/server/services/taxonomy.service';

/**
 * 新建文章。
 *
 * 分类与标签在这里一次性取好传给客户端组件：编辑器里再发请求拿选项，
 * 只会让「打开页面 → 能选标签」之间多一次白屏等待。
 */

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: '写新文章',
  robots: { index: false, follow: false },
};

export default async function NewPostPage() {
  await requireSession();
  const [categories, tags] = await Promise.all([listCategories('admin'), listTags('admin')]);

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-title font-semibold text-ink-strong">写新文章</h1>
        <Link href="/admin/posts" className="text-meta text-ink-muted hover:text-accent">
          ← 返回列表
        </Link>
      </div>

      <PostEditor
        mode="create"
        categories={categories.map((item) => ({ id: item.id, name: item.name, slug: item.slug }))}
        tags={tags.map((item) => ({ id: item.id, name: item.name, slug: item.slug }))}
        initial={{
          title: '',
          slug: '',
          summary: '',
          content: '',
          categoryId: '',
          tagIds: [],
          coverUrl: '',
          allowComment: true,
          isPinned: false,
          status: 'draft',
        }}
      />
    </div>
  );
}