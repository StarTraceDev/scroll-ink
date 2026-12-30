'use client';

import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Button } from '@/components/ui/Button';
import { apiFetch, readFieldErrors } from '@/lib/admin-client';
import { cx } from '@/lib/utils';

/**
 * 后台文章编辑器（客户端组件）。
 *
 * 本轮按 docs/06 的结论做「左右分栏 Markdown + 实时预览」，不引入 Vditor：
 * 富编辑器的收益是所见即所得，代价是一套自己的 Markdown 方言与 HTML 直通风险；
 * 在内容管线（服务端消毒）已经定型的前提下，先让全链路跑通更划算。
 *
 * 预览严格走服务端 /api/admin/preview（同一条 unified 管线），前端不做任何 Markdown 解析 ——
 * 否则「预览好看、发布变样」这类问题根本无从排查。
 *
 * 保存策略：
 * - 编辑已有文章：内容改动后 3 秒防抖自动保存草稿；
 * - 新建文章：首次保存后才拿到 id（之后同样进入自动保存）；
 * - Cmd/Ctrl + S 立即保存，并在有未保存改动时挂 beforeunload 提醒。
 */

export type CategoryOption = { id: string; name: string; slug: string };
export type TagOption = { id: string; name: string; slug: string };

export type PostFormValues = {
  title: string;
  slug: string;
  summary: string;
  content: string;
  categoryId: string;
  tagIds: string[];
  coverUrl: string;
  allowComment: boolean;
  isPinned: boolean;
  status: string;
};

export type PostEditorProps = {
  mode: 'create' | 'edit';
  postId?: string;
  initial: PostFormValues;
  categories: CategoryOption[];
  tags: TagOption[];
};

type SaveState = 'idle' | 'dirty' | 'saving' | 'saved' | 'error';

type PreviewPayload = {
  html: string;
  toc: Array<{ id: string; text: string; depth: number }>;
  wordCount: number;
  readingTime: number;
};

const SAVE_STATE_TEXT: Record<SaveState, string> = {
  idle: '尚未保存',
  dirty: '有未保存的更改',
  saving: '保存中…',
  saved: '已保存',
  error: '保存失败',
};

const SAVE_STATE_CLASS: Record<SaveState, string> = {
  idle: 'text-ink-muted',
  dirty: 'text-accent',
  saving: 'text-ink-muted',
  saved: 'text-success',
  error: 'text-danger',
};

const AUTOSAVE_DELAY_MS = 3000;
const PREVIEW_DELAY_MS = 500;

export function PostEditor({ mode, postId, initial, categories, tags }: PostEditorProps) {
  const router = useRouter();
  const titleId = useId();
  const slugId = useId();
  const summaryId = useId();
  const contentId = useId();
  const coverId = useId();

  const [values, setValues] = useState<PostFormValues>(initial);
  const [currentId, setCurrentId] = useState<string | undefined>(postId);
  const [saveState, setSaveState] = useState<SaveState>('idle');
  const [formError, setFormError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [slugManual, setSlugManual] = useState(mode === 'edit');
  const [preview, setPreview] = useState<PreviewPayload | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);

  const contentRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const coverInputRef = useRef<HTMLInputElement>(null);
  /** 用 ref 记录「是否还没保存」，避免把 values 塞进 beforeunload 的闭包 */
  const unsavedRef = useRef(false);

  const update = useCallback(<K extends keyof PostFormValues>(key: K, value: PostFormValues[K]) => {
    setValues((prev) => ({ ...prev, [key]: value }));
    unsavedRef.current = true;
    setSaveState((prev) => (prev === 'saving' ? prev : 'dirty'));
  }, []);

  /* ---------------- 标题 → slug（仅当用户没手动改过） ---------------- */
  useEffect(() => {
    if (slugManual) return;
    const title = values.title.trim();
    if (title.length === 0) return;

    const timer = setTimeout(() => {
      const params = new URLSearchParams({ title });
      if (currentId) params.set('excludeId', currentId);
      void apiFetch<{ slug: string }>(`/api/admin/posts/slug?${params.toString()}`).then((result) => {
        if (result.ok) setValues((prev) => (prev.slug === result.data.slug ? prev : { ...prev, slug: result.data.slug }));
      });
    }, 400);
    return () => clearTimeout(timer);
  }, [values.title, slugManual, currentId]);

  /* ---------------- 预览（服务端渲染） ---------------- */
  useEffect(() => {
    const content = values.content;
    if (content.trim().length === 0) {
      setPreview(null);
      setPreviewError(null);
      return;
    }
    const timer = setTimeout(() => {
      void apiFetch<PreviewPayload>('/api/admin/preview', {
        method: 'POST',
        body: JSON.stringify({ content }),
      }).then((result) => {
        if (result.ok) {
          setPreview(result.data);
          setPreviewError(null);
        } else {
          setPreviewError(result.message);
        }
      });
    }, PREVIEW_DELAY_MS);
    return () => clearTimeout(timer);
  }, [values.content]);

  /* ---------------- 保存 ---------------- */
  const persist = useCallback(
    async (options: { publish?: boolean; silent?: boolean } = {}): Promise<boolean> => {
      setSaveState('saving');
      setFormError(null);
      setFieldErrors({});

      const body = {
        title: values.title.trim(),
        slug: values.slug.trim() || undefined,
        summary: values.summary.trim() || undefined,
        content: values.content,
        categoryId: values.categoryId || null,
        tagIds: values.tagIds,
        coverUrl: values.coverUrl || undefined,
        allowComment: values.allowComment,
        isPinned: values.isPinned,
      };

      let result;
      if (!currentId) {
        result = await apiFetch<{ id: string; slug: string; status: string }>('/api/admin/posts', {
          method: 'POST',
          body: JSON.stringify({ ...body, status: 'draft' }),
        });
      } else {
        result = await apiFetch<{ id: string; slug: string; status: string }>(
          `/api/admin/posts/${currentId}`,
          { method: 'PUT', body: JSON.stringify(body) },
        );
      }

      if (!result.ok) {
        setSaveState('error');
        setFormError(result.message);
        setFieldErrors(readFieldErrors(result.details));
        if (result.status === 401) router.push('/login?next=/admin/posts');
        return false;
      }

      const id = result.data.id;
      if (!currentId) {
        setCurrentId(id);
        // 用 replace 而不是 push：避免返回键回到「新建」页面又生成一篇重复草稿
        router.replace(`/admin/posts/${id}`);
      }
      if (result.data.slug && result.data.slug !== values.slug) {
        setValues((prev) => ({ ...prev, slug: result.data.slug }));
      }

      if (options.publish) {
        const published = await apiFetch<{ status: string }>(`/api/admin/posts/${id}/status`, {
          method: 'PATCH',
          body: JSON.stringify({ status: 'published' }),
        });
        if (!published.ok) {
          setSaveState('error');
          setFormError(published.message);
          return false;
        }
        setValues((prev) => ({ ...prev, status: published.data.status }));
        router.refresh();
      }

      unsavedRef.current = false;
      setSaveState('saved');
      if (!options.silent) router.refresh();
      return true;
    },
    [values, currentId, router],
  );

  /* ---------------- 自动保存（防抖） ---------------- */
  useEffect(() => {
    if (saveState !== 'dirty') return;
    if (values.content.trim().length === 0 && values.title.trim().length === 0) return;
    const timer = setTimeout(() => {
      void persist({ silent: true });
    }, AUTOSAVE_DELAY_MS);
    return () => clearTimeout(timer);
  }, [saveState, values, persist]);

  /* ---------------- 快捷键 Cmd/Ctrl + S ---------------- */
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 's') {
        event.preventDefault();
        void persist({ silent: true });
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [persist]);

  /* ---------------- 离开页面提醒 ---------------- */
  useEffect(() => {
    function onBeforeUnload(event: BeforeUnloadEvent) {
      if (!unsavedRef.current) return;
      event.preventDefault();
      // 部分浏览器仍要求 returnValue 非空才弹确认框
      event.returnValue = '';
    }
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, []);

  /* ---------------- 上传 ---------------- */
  async function uploadImage(file: File): Promise<{ url: string } | null> {
    const form = new FormData();
    form.append('file', file);
    setUploading(true);
    setFormError(null);
    const result = await apiFetch<{ url: string; thumbUrl: string | null }>('/api/admin/media/upload', {
      method: 'POST',
      body: form,
    });
    setUploading(false);
    if (!result.ok) {
      // 错误码区分清楚：413 体积、415 类型、422 尺寸、429 限流
      setFormError(`${result.message}（${result.code}）`);
      return null;
    }
    return { url: result.data.url };
  }

  function insertAtCursor(text: string) {
    const element = contentRef.current;
    if (!element) {
      update('content', `${values.content}${text}`);
      return;
    }
    const start = element.selectionStart;
    const end = element.selectionEnd;
    const next = `${values.content.slice(0, start)}${text}${values.content.slice(end)}`;
    update('content', next);
    requestAnimationFrame(() => {
      element.focus();
      const caret = start + text.length;
      element.setSelectionRange(caret, caret);
    });
  }

  async function handleContentImage(file: File) {
    const uploaded = await uploadImage(file);
    if (uploaded) insertAtCursor(`\n![${file.name.replace(/\.[^.]+$/, '')}](${uploaded.url})\n`);
  }

  async function handleCoverImage(file: File) {
    const uploaded = await uploadImage(file);
    if (uploaded) update('coverUrl', uploaded.url);
  }

  function toggleTag(tagId: string) {
    const next = values.tagIds.includes(tagId)
      ? values.tagIds.filter((id) => id !== tagId)
      : [...values.tagIds, tagId].slice(0, 10);
    update('tagIds', next);
  }

  const published = values.status === 'published';

  return (
    <div className="flex flex-col gap-6">
      {/* 顶部工具条：保存状态与主操作 */}
      <div className="sticky top-0 z-10 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-hairline bg-raised/95 px-4 py-3 backdrop-blur">
        <div className="flex items-center gap-3">
          <span className={cx('text-meta', SAVE_STATE_CLASS[saveState])} role="status" aria-live="polite">
            {SAVE_STATE_TEXT[saveState]}
          </span>
          <span className="text-[0.75rem] text-ink-faint">⌘/Ctrl + S 保存</span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {currentId && published ? (
            <a
              href={`/posts/${encodeURIComponent(values.slug)}`}
              target="_blank"
              rel="noopener noreferrer"
              className="motion-fast text-meta text-ink-muted underline-offset-4 hover:text-accent hover:underline"
            >
              查看前台
            </a>
          ) : null}
          <Button variant="secondary" onClick={() => void persist({ silent: true })} disabled={saveState === 'saving'}>
            存草稿
          </Button>
          <Button onClick={() => void persist({ publish: true })} disabled={saveState === 'saving'}>
            {published ? '更新并保持发布' : '发布'}
          </Button>
        </div>
      </div>

      {formError ? (
        <p role="alert" className="rounded-md border border-danger/40 bg-danger/8 px-3 py-2 text-meta text-danger">
          {formError}
        </p>
      ) : null}

      {/* 基础信息 */}
      <section aria-label="基础信息" className="flex flex-col gap-4 rounded-lg border border-hairline bg-raised p-4">
        <div className="flex flex-col gap-2">
          <label htmlFor={titleId} className="text-meta font-medium text-ink">
            标题
          </label>
          <input
            id={titleId}
            value={values.title}
            onChange={(event) => update('title', event.target.value)}
            maxLength={120}
            placeholder="给这篇文章一个标题"
            className="motion-fast h-11 rounded-md border border-hairline-strong bg-sunken px-3 text-body text-ink placeholder:text-ink-faint"
          />
          {fieldErrors.title ? <p className="text-meta text-danger">{fieldErrors.title}</p> : null}
        </div>

        <div className="grid gap-4 md:grid-cols-2">
          <div className="flex flex-col gap-2">
            <label htmlFor={slugId} className="text-meta font-medium text-ink">
              Slug（URL 路径）
            </label>
            <input
              id={slugId}
              value={values.slug}
              onChange={(event) => {
                setSlugManual(true);
                update('slug', event.target.value);
              }}
              placeholder="留空自动按标题生成"
              className="motion-fast h-11 rounded-md border border-hairline-strong bg-sunken px-3 font-mono text-meta text-ink placeholder:text-ink-faint"
            />
            {fieldErrors.slug ? <p className="text-meta text-danger">{fieldErrors.slug}</p> : null}
            <p className="text-[0.75rem] text-ink-faint">中文标题会生成可读的中文 slug，重复时自动加后缀。</p>
          </div>

          <div className="flex flex-col gap-2">
            <label htmlFor={summaryId} className="text-meta font-medium text-ink">
              摘要
            </label>
            <input
              id={summaryId}
              value={values.summary}
              onChange={(event) => update('summary', event.target.value)}
              maxLength={300}
              placeholder="一句话说明这篇文章讲什么"
              className="motion-fast h-11 rounded-md border border-hairline-strong bg-sunken px-3 text-body text-ink placeholder:text-ink-faint"
            />
            {fieldErrors.summary ? <p className="text-meta text-danger">{fieldErrors.summary}</p> : null}
          </div>
        </div>

        <div className="grid gap-4 md:grid-cols-2">
          <div className="flex flex-col gap-2">
            <label htmlFor={`${slugId}-category`} className="text-meta font-medium text-ink">
              分类
            </label>
            <select
              id={`${slugId}-category`}
              value={values.categoryId}
              onChange={(event) => update('categoryId', event.target.value)}
              className="motion-fast h-11 rounded-md border border-hairline-strong bg-sunken px-3 text-body text-ink"
            >
              <option value="">不归入分类</option>
              {categories.map((category) => (
                <option key={category.id} value={category.id}>
                  {category.name}
                </option>
              ))}
            </select>
          </div>

          <div className="flex flex-col gap-2">
            <span className="text-meta font-medium text-ink">标签（最多 10 个）</span>
            <div className="flex flex-wrap gap-2">
              {tags.length === 0 ? (
                <span className="text-meta text-ink-muted">还没有标签，可先去「分类 / 标签」创建</span>
              ) : (
                tags.map((tag) => {
                  const active = values.tagIds.includes(tag.id);
                  return (
                    <button
                      key={tag.id}
                      type="button"
                      aria-pressed={active}
                      onClick={() => toggleTag(tag.id)}
                      className={cx(
                        'motion-fast rounded-full border px-3 py-1 text-meta',
                        active
                          ? 'border-accent bg-accent/12 text-accent'
                          : 'border-hairline text-ink-muted hover:border-accent hover:text-accent',
                      )}
                    >
                      #{tag.name}
                    </button>
                  );
                })
              )}
            </div>
          </div>
        </div>

        <div className="grid gap-4 md:grid-cols-2">
          <div className="flex flex-col gap-2">
            <label htmlFor={coverId} className="text-meta font-medium text-ink">
              封面图
            </label>
            <div className="flex flex-wrap items-center gap-2">
              <input
                id={coverId}
                value={values.coverUrl}
                onChange={(event) => update('coverUrl', event.target.value)}
                placeholder="/uploads/... 或 https://..."
                className="motion-fast h-11 min-w-0 flex-1 rounded-md border border-hairline-strong bg-sunken px-3 font-mono text-meta text-ink placeholder:text-ink-faint"
              />
              <Button variant="secondary" onClick={() => coverInputRef.current?.click()} disabled={uploading}>
                {uploading ? '上传中…' : '上传'}
              </Button>
              <input
                ref={coverInputRef}
                type="file"
                accept="image/jpeg,image/png,image/webp,image/gif"
                className="sr-only"
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  if (file) void handleCoverImage(file);
                  event.target.value = '';
                }}
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-6">
            <label className="flex items-center gap-2 text-meta text-ink">
              <input
                type="checkbox"
                checked={values.allowComment}
                onChange={(event) => update('allowComment', event.target.checked)}
                className="size-4 accent-[var(--accent)]"
              />
              允许评论
            </label>
            <label className="flex items-center gap-2 text-meta text-ink">
              <input
                type="checkbox"
                checked={values.isPinned}
                onChange={(event) => update('isPinned', event.target.checked)}
                className="size-4 accent-[var(--accent)]"
              />
              置顶
            </label>
          </div>
        </div>
      </section>

      {/* 正文与预览 */}
      <section aria-label="正文" className="rounded-lg border border-hairline bg-raised">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-hairline px-4 py-2">
          <span className="text-meta font-medium text-ink">正文（Markdown）</span>
          <div className="flex items-center gap-2">
            <Button variant="ghost" onClick={() => fileInputRef.current?.click()} disabled={uploading}>
              {uploading ? '上传中…' : '插入图片'}
            </Button>
            <input
              ref={fileInputRef}
              type="file"
              accept="image/jpeg,image/png,image/webp,image/gif"
              className="sr-only"
              onChange={(event) => {
                const file = event.target.files?.[0];
                if (file) void handleContentImage(file);
                event.target.value = '';
              }}
            />
          </div>
        </div>

        <div className="grid gap-0 lg:grid-cols-2">
          <div className="border-hairline lg:border-r">
            <label htmlFor={contentId} className="sr-only">
              正文内容
            </label>
            <textarea
              id={contentId}
              ref={contentRef}
              value={values.content}
              onChange={(event) => update('content', event.target.value)}
              placeholder="# 在这里写 Markdown，右侧会实时显示服务端渲染结果"
              spellCheck={false}
              className="block min-h-[28rem] w-full resize-y bg-transparent px-4 py-4 font-mono text-meta leading-7 text-ink placeholder:text-ink-faint focus:outline-none"
            />
            {fieldErrors.content ? <p className="px-4 pb-3 text-meta text-danger">{fieldErrors.content}</p> : null}
          </div>

          <div className="min-w-0 px-4 py-4">
            <p className="text-[0.75rem] uppercase tracking-wider text-ink-faint">预览（服务端渲染 + 消毒）</p>
            {previewError ? <p className="mt-2 text-meta text-danger">{previewError}</p> : null}
            {preview ? (
              <>
                <p className="mt-1 text-[0.75rem] text-ink-muted">
                  {preview.wordCount} 字 · 约 {preview.readingTime} 分钟
                </p>
                <div
                  className="prose-ink mt-3 max-w-none"
                  // 内容来自服务端同一条管线，已过 rehype-sanitize
                  dangerouslySetInnerHTML={{ __html: preview.html }}
                />
              </>
            ) : (
              <p className="mt-2 text-meta text-ink-muted">开始输入后这里会出现预览。</p>
            )}
          </div>
        </div>
      </section>
    </div>
  );
}