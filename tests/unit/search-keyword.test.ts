import { describe, expect, it } from 'vitest';
import {
  buildLikePattern,
  escapeHtml,
  escapeLikePattern,
  escapeRegExp,
  makeHighlightedExcerpt,
  makePlainExcerpt,
  markKeyword,
  normalizeSearchKeyword,
  SEARCH_KEYWORD_MAX_LENGTH,
} from '@/server/content/search-keyword';

/**
 * 搜索关键词处理测试（对应交付要求：空、超长、特殊字符）。
 *
 * 这组用例守三条底线：
 * 1. 空关键词不能变成 `%%`，否则一次请求就能把全站文章拉出来；
 * 2. 超长关键词要截断而不是报错；
 * 3. 高亮必须先转义 HTML 再包 <mark>，否则正文里的 <script> 会被当标签注入。
 */
describe('normalizeSearchKeyword', () => {
  it('空值与空串归空', () => {
    expect(normalizeSearchKeyword(undefined)).toEqual({ keyword: '', truncated: false });
    expect(normalizeSearchKeyword(null)).toEqual({ keyword: '', truncated: false });
    expect(normalizeSearchKeyword('')).toEqual({ keyword: '', truncated: false });
    expect(normalizeSearchKeyword('    ')).toEqual({ keyword: '', truncated: false });
    expect(normalizeSearchKeyword('\n\t  \r')).toEqual({ keyword: '', truncated: false });
  });

  it('折叠连续空白并去首尾空格', () => {
    expect(normalizeSearchKeyword('  Next   js  ')).toEqual({ keyword: 'Next js', truncated: false });
  });

  it('删掉控制字符（\u0000 会让 PostgreSQL 文本函数报错）', () => {
    expect(normalizeSearchKeyword('缓\u0000存').keyword).toBe('缓 存');
  });

  it('超长关键词截断到上限并标记 truncated', () => {
    const long = '长'.repeat(SEARCH_KEYWORD_MAX_LENGTH + 50);
    const result = normalizeSearchKeyword(long);
    expect(result.truncated).toBe(true);
    expect(result.keyword).toHaveLength(SEARCH_KEYWORD_MAX_LENGTH);
  });

  it('恰好等于上限时不标记截断', () => {
    const exact = 'a'.repeat(SEARCH_KEYWORD_MAX_LENGTH);
    expect(normalizeSearchKeyword(exact)).toEqual({ keyword: exact, truncated: false });
  });

  it('特殊字符原样保留（转义交给下游，不在这一步丢信息）', () => {
    expect(normalizeSearchKeyword('100%_test').keyword).toBe('100%_test');
    expect(normalizeSearchKeyword('"引号" (括号) & 和').keyword).toBe('"引号" (括号) & 和');
  });
});

describe('escapeLikePattern', () => {
  it('转义 % 与 _，避免变成通配符', () => {
    expect(escapeLikePattern('100%')).toBe('100\\%');
    expect(escapeLikePattern('a_b')).toBe('a\\_b');
  });

  it('先转义反斜杠本身，避免 \\% 被解析错', () => {
    expect(escapeLikePattern('a\\b')).toBe('a\\\\b');
    expect(escapeLikePattern('\\%')).toBe('\\\\\\%');
  });

  it('buildLikePattern 产出首尾带百分号的模式串', () => {
    expect(buildLikePattern('缓存')).toBe('%缓存%');
    expect(buildLikePattern('50%')).toBe('%50\\%%');
  });
});

describe('escapeHtml / escapeRegExp', () => {
  it('转义 HTML 元字符', () => {
    expect(escapeHtml('<script>alert(1)</script>')).toBe(
      '&lt;script&gt;alert(1)&lt;/script&gt;',
    );
    expect(escapeHtml('a & b "c" \'d\'')).toBe('a &amp; b &quot;c&quot; &#39;d&#39;');
  });

  it('转义正则元字符，关键词里出现 . 或 ( 不会让 RegExp 崩', () => {
    expect(escapeRegExp('Next.js (v15)')).toBe('Next\\.js \\(v15\\)');
    expect(() => new RegExp(escapeRegExp('a+b*c?'))).not.toThrow();
  });
});

describe('markKeyword', () => {
  it('大小写不敏感地包裹关键词', () => {
    expect(markKeyword('Next.js 缓存', 'next')).toBe('<mark>Next</mark>.js 缓存');
  });

  it('全局替换（同一行出现多次都标）', () => {
    expect(markKeyword('缓存与缓存', '缓存')).toBe('<mark>缓存</mark>与<mark>缓存</mark>');
  });

  it('空关键词原样返回，不生成空匹配', () => {
    expect(markKeyword('正文', '')).toBe('正文');
  });
});

describe('makeHighlightedExcerpt', () => {
  it('空正文返回空串', () => {
    expect(makeHighlightedExcerpt(null, '缓存')).toBe('');
    expect(makeHighlightedExcerpt(undefined, '缓存')).toBe('');
    expect(makeHighlightedExcerpt('   ', '缓存')).toBe('');
  });

  it('命中时围绕关键词取窗口并高亮', () => {
    const text = `${'前置内容'.repeat(20)}关键词在这里${'后置内容'.repeat(20)}`;
    const excerpt = makeHighlightedExcerpt(text, '关键词');
    expect(excerpt).toContain('<mark>关键词</mark>');
    expect(excerpt.startsWith('…')).toBe(true);
  });

  it('先转义再高亮：正文里的 <script> 不会变成标签', () => {
    const excerpt = makeHighlightedExcerpt('<script>alert(1)</script> 缓存', '缓存');
    expect(excerpt).not.toContain('<script>');
    expect(excerpt).toContain('&lt;script&gt;');
    expect(excerpt).toContain('<mark>缓存</mark>');
  });

  it('关键词本身含 HTML 元字符时不会污染输出', () => {
    const excerpt = makeHighlightedExcerpt('比较 a<b 与 c>d 的写法', 'a<b');
    expect(excerpt).toContain('&lt;');
    expect(excerpt).not.toContain('<b>');
  });

  it('关键词未命中时从开头截取，仍然做转义', () => {
    const excerpt = makeHighlightedExcerpt('一段没有命中的正文 <b>粗</b>', '不存在');
    expect(excerpt).not.toContain('<mark>');
    expect(excerpt).not.toContain('<b>');
    expect(excerpt).toContain('&lt;b&gt;');
  });
});

describe('makePlainExcerpt', () => {
  it('去掉 Markdown 噪声并截断', () => {
    const text = '## 标题\n\n这是**正文**，含 [链接](https://example.com)。';
    const plain = makePlainExcerpt(text, 100);
    expect(plain).not.toContain('##');
    expect(plain).not.toContain('**');
    expect(plain).not.toContain('](');
    expect(plain).toContain('标题');
    expect(plain).toContain('正文');
  });

  it('超长时追加省略号', () => {
    const plain = makePlainExcerpt('字'.repeat(200), 20);
    expect(plain).toHaveLength(21);
    expect(plain.endsWith('…')).toBe(true);
  });
});