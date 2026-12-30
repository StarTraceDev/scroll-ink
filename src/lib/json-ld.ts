/**
 * JSON-LD 输出工具（docs/07 §2）。
 *
 * 为什么不能直接 `JSON.stringify` 塞进 `<script type="application/ld+json">`：
 * 标题里只要出现 `</script>`，浏览器会在那里提前闭合脚本，后面剩下的 JSON
 * 变成页面正文，既是排版灾难也是一个注入点。把 `<` 转义成 `\u003c` 即可，
 * JSON 语义不变（`\u003c` 就是 `<`），解析器读到的仍是原字符串。
 */
export function safeJsonLd(value: unknown): string {
  return JSON.stringify(value).replace(/</g, '\\u003c').replace(/>/g, '\\u003e');
}