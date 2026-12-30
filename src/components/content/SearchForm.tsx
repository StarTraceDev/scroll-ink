/**
 * 站内搜索框（服务端可用的原生表单）。
 *
 * 刻意不写客户端组件：搜索是「输入 → 提交 → 服务端渲染结果」的流程，
 * `<form method="get">` 天然支持回车提交、书签、刷新、禁用 JS 也能用，
 * 比自绘一个受控输入框加防抖接口少一半代码，也少一半出错面。
 *
 * a11y：`<label>` 与 input 用 htmlFor 关联；`type="search"` 让移动端键盘出现「搜索」键；
 * `maxLength` 与后端的 100 字上限对齐，先在前端拦一道，后端仍然会截断（信任边界不在浏览器）。
 */

export function SearchForm({
  defaultValue = '',
  action = '/search',
  autoFocus = false,
}: {
  defaultValue?: string;
  action?: string;
  autoFocus?: boolean;
}) {
  return (
    <form action={action} method="get" role="search" className="flex flex-wrap items-center gap-2">
      <label htmlFor="search-q" className="sr-only">
        搜索文章
      </label>
      <input
        id="search-q"
        name="q"
        type="search"
        defaultValue={defaultValue}
        autoFocus={autoFocus}
        maxLength={100}
        placeholder="搜索标题、摘要或正文…"
        enterKeyHint="search"
        className="h-11 min-w-0 flex-1 rounded-md border border-hairline bg-raised px-3 text-body text-ink placeholder:text-ink-faint focus-visible:border-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
      />
      <button
        type="submit"
        className="motion-fast h-11 rounded-md bg-accent px-5 text-meta text-accent-fg hover:bg-accent-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
      >
        搜索
      </button>
    </form>
  );
}
