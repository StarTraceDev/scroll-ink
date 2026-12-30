'use client';

import { useEffect } from 'react';

/**
 * 前台错误边界（`(site)` 路由组内）。
 *
 * 作用：数据库连接抖动、查询超时这类「页面数据取不到」的失败，由这里兜住，
 * 给用户「重试」按钮，而不是把 React 的错误堆栈怼到屏幕上（也避免把内部信息暴露给访客）。
 *
 * 注意：`notFound()` 抛的 NEXT_NOT_FOUND 不会走到这里 —— Next 会优先匹配最近的 404 边界，
 * 所以「文章不存在」仍然是 (site)/not-found.tsx，两件事互不干扰。
 *
 * 日志：只 `console.error`（`no-console` 允许 warn/error），方便本地与线上抓取，不外泄给用户。
 */
export default function SiteError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error('[site] 页面渲染失败', error.message, error.digest);
  }, [error]);

  return (
    <section className="mx-auto flex w-full max-w-content flex-col justify-center py-24">
      <p className="font-mono text-caption tracking-[0.22em] text-ink-faint">500 · 页面出错了</p>
      <h1 className="mt-4 font-serif text-h1 text-ink-strong">这一页暂时打不开</h1>
      <p className="mt-4 max-w-prose text-body text-ink-muted">
        可能是阅读数据暂时取不到。稍等一下再试，如果一直这样，说明是服务端出了问题。
      </p>
      <div className="mt-8">
        <button
          type="button"
          onClick={reset}
          className="motion-fast inline-flex min-h-11 items-center rounded-full bg-accent px-5 text-meta text-accent-fg hover:bg-accent-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
        >
          重新加载
        </button>
      </div>
    </section>
  );
}