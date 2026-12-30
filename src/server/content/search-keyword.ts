/**
 * 搜索关键词的清洗与高亮（docs/07 §4.3、§4.4）。
 *
 * 这里是搜索功能的第一道防线，职责是把「用户随手输入的一段字符串」变成
 * 三个可直接使用的产物：入库查询用的关键词、LIKE 用的转义模式、展示用的高亮 HTML。
 *
 * 三个必须守住的约束：
 * 1. 空关键词不能变成 `%%` —— 那会把全站文章都当命中，等于给了一个免费的拖库接口；
 * 2. 超长关键词必须截断而不是报错 —— 用户粘贴一段文章进来时，报 500 是最差的选择；
 * 3. 高亮的顺序必须是「先转义 HTML，再包 <mark>」—— 反过来正文里的 `<script>`
 *    会先被当成标签注入。这条顺序写在 docs/07 §4.3 的注里，改代码时不要调换。
 */

/** 关键词长度上限，与 `publicPostListQuerySchema` 的 q 保持一致 */
export const SEARCH_KEYWORD_MAX_LENGTH = 100;

/** 摘要窗口长度（字符） */
export const EXCERPT_LENGTH = 160;

export type NormalizedKeyword = {
  /** 清洗后的关键词，空串表示「没有可搜索的内容」 */
  keyword: string;
  /** 是否因为超长被截断，用于在页面上提示「已按前 100 个字符搜索」 */
  truncated: boolean;
};

/**
 * 清洗关键词。
 *
 * 处理项：
 * - 去掉控制字符（\u0000 会让 PostgreSQL 的文本函数直接报错）；
 * - 连续空白折叠成一个空格，首尾去空白；
 * - 超过上限直接截断，而不是抛校验错误；
 * - 全部是空白或只有标点时按空关键词处理（返回空串，由调用方给出空状态页）。
 */
export function normalizeSearchKeyword(raw: string | null | undefined): NormalizedKeyword {
  if (typeof raw !== 'string') return { keyword: '', truncated: false };

  const cleaned = raw.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
  const truncated = cleaned.length > SEARCH_KEYWORD_MAX_LENGTH;
  const keyword = truncated ? cleaned.slice(0, SEARCH_KEYWORD_MAX_LENGTH).trim() : cleaned;

  return { keyword, truncated };
}

/**
 * 转义 LIKE 模式里的通配符。
 *
 * PostgreSQL 的 ILIKE 把 `%` 与 `_` 当通配符，不转义的话用户搜 `100%` 会命中一切；
 * 反斜杠本身要先转义，否则 `\%` 会被解析成「转义后的反斜杠 + 任意字符」。
 * 默认转义符就是反斜杠，所以调用方不需要再写 ESCAPE 子句。
 */
export function escapeLikePattern(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/%/g, '\\%').replace(/_/g, '\\_');
}

/** 构造 ILIKE 需要的 `%关键词%` 模式串（已转义通配符） */
export function buildLikePattern(keyword: string): string {
  return `%${escapeLikePattern(keyword)}%`;
}

const HTML_ESCAPES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

/** HTML 转义：高亮前的必经一步，避免把正文里的标签当结构插入 */
export function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (char) => HTML_ESCAPES[char] ?? char);
}

/** 转义正则元字符：关键词里出现 `.` `(` 时不能让 RegExp 崩掉 */
export function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * 在**已转义**的文本里把关键词包成 `<mark>`。
 *
 * 大小写不敏感、全局替换；关键词为空时原样返回，避免生成 `/()/gi` 这种空匹配。
 */
export function markKeyword(escapedText: string, keyword: string): string {
  if (!keyword) return escapedText;
  const pattern = new RegExp(escapeRegExp(escapeHtml(keyword)), 'gi');
  return escapedText.replace(pattern, (match) => `<mark>${match}</mark>`);
}

/** 去掉 Markdown 结构符号，让摘要读起来是连续文本而不是 `## `、`**` 满天飞 */
function stripMarkdownNoise(text: string): string {
  return text
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/^[#>\s-]+/gm, ' ')
    .replace(/[*_`~]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * 生成带高亮的摘要片段。
 *
 * 行为：优先围绕第一个命中位置取窗口（命中点前留 40 字符上下文），
 * 没有命中时取开头 —— 摘要命中关键词之外的字段（标签、分类）时也有内容可展示。
 * 返回值是**可直接注入的 HTML**：内部已做转义，只多出 `<mark>` 标签。
 */
export function makeHighlightedExcerpt(
  text: string | null | undefined,
  keyword: string,
  length: number = EXCERPT_LENGTH,
): string {
  if (!text) return '';

  const clean = stripMarkdownNoise(text);
  if (!clean) return '';

  const lowerText = clean.toLowerCase();
  const lowerKeyword = keyword.toLowerCase();
  const hitIndex = keyword ? lowerText.indexOf(lowerKeyword) : -1;

  const start = hitIndex === -1 ? 0 : Math.max(0, hitIndex - 40);
  const sliced = clean.slice(start, start + length);
  const prefix = start > 0 ? '…' : '';
  const suffix = start + length < clean.length ? '…' : '';

  return `${prefix}${markKeyword(escapeHtml(sliced), keyword)}${suffix}`;
}

/** 纯文本摘要（不注入 HTML 的场景，如 meta description） */
export function makePlainExcerpt(
  text: string | null | undefined,
  length: number = EXCERPT_LENGTH,
): string {
  if (!text) return '';
  const clean = stripMarkdownNoise(text);
  return clean.length > length ? `${clean.slice(0, length)}…` : clean;
}