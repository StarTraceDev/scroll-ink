import { describe, expect, it } from 'vitest';
import { ApiError } from '@/server/http/errors';
import {
  assertSlugAvailable,
  ensureUniqueSlug,
  fallbackSlug,
  isValidSlug,
  slugify,
} from '@/server/content/slug';

/** 内存版唯一性检查：单测不连库，用 Set 模拟已占用的 slug */
function existsFrom(slugs: string[]) {
  const set = new Set(slugs);
  return (slice: string) => Promise.resolve(set.has(slice));
}

describe('slugify', () => {
  it('中文标题原样保留，不退化成一串随机字符', () => {
    expect(slugify('未名集的第一篇文章')).toBe('未名集的第一篇文章');
  });

  it('中英混排：英文小写、空格转短横线', () => {
    expect(slugify('Next.js 15 工程骨架')).toBe('nextjs-15-工程骨架');
  });

  it('全角字符与下划线归一', () => {
    expect(slugify('ＡＢＣ　测试_记录')).toBe('abc-测试-记录');
  });

  it('连续分隔符折叠、首尾短横线去掉', () => {
    expect(slugify('  --hello---world--  ')).toBe('hello-world');
  });

  it('纯符号标题清洗为空（由兜底逻辑接管）', () => {
    expect(slugify('!!!???')).toBe('');
    expect(slugify('   ')).toBe('');
  });

  it('超长标题截断到 60 字符以内且不以短横线结尾', () => {
    const long = '很长的标题'.repeat(30);
    const result = slugify(long);
    expect(result.length).toBeLessThanOrEqual(60);
    expect(result.endsWith('-')).toBe(false);
  });
});

describe('fallbackSlug', () => {
  it('生成非空且带可读前缀的 slug', () => {
    const slug = fallbackSlug(1767225600000);
    expect(slug.startsWith('post-')).toBe(true);
    expect(slug.length).toBeGreaterThan(5);
  });
});

describe('isValidSlug', () => {
  it('接受中文、英文、数字与单词内短横线', () => {
    expect(isValidSlug('未名集')).toBe(true);
    expect(isValidSlug('nextjs-15')).toBe(true);
    expect(isValidSlug('a1')).toBe(true);
  });

  it('拒绝空、大写、连续短横线、首尾短横线、特殊字符', () => {
    expect(isValidSlug('')).toBe(false);
    expect(isValidSlug('NextJs')).toBe(false);
    expect(isValidSlug('a--b')).toBe(false);
    expect(isValidSlug('-abc')).toBe(false);
    expect(isValidSlug('abc-')).toBe(false);
    expect(isValidSlug('a b')).toBe(false);
    expect(isValidSlug('a/b')).toBe(false);
  });

  it('拒绝与站内路由冲突的保留字', () => {
    expect(isValidSlug('admin')).toBe(false);
    expect(isValidSlug('api')).toBe(false);
    expect(isValidSlug('_next')).toBe(false);
  });

  it('拒绝超过 80 字符的 slug', () => {
    expect(isValidSlug('a'.repeat(81))).toBe(false);
  });
});

describe('ensureUniqueSlug', () => {
  it('没冲突时原样返回', async () => {
    await expect(ensureUniqueSlug('未名集', existsFrom([]))).resolves.toBe('未名集');
  });

  it('重复时从 -2 开始加后缀（与人的编号直觉一致）', async () => {
    await expect(ensureUniqueSlug('未名集', existsFrom(['未名集']))).resolves.toBe('未名集-2');
    await expect(ensureUniqueSlug('未名集', existsFrom(['未名集', '未名集-2']))).resolves.toBe('未名集-3');
  });

  it('清洗后为空时使用兜底 slug，不会返回空字符串', async () => {
    const slug = await ensureUniqueSlug('!!!', existsFrom([]));
    expect(slug.startsWith('post-')).toBe(true);
  });

  it('保留字自动加 -post 后缀', async () => {
    await expect(ensureUniqueSlug('admin', existsFrom([]))).resolves.toBe('admin-post');
  });

  it('长标题加后缀后仍不超过 60 字符', async () => {
    const long = '很长的标题'.repeat(30);
    const slug = await ensureUniqueSlug(long, existsFrom([]));
    expect(slug.length).toBeLessThanOrEqual(60);
  });
});

describe('assertSlugAvailable', () => {
  it('格式非法抛 VALIDATION_ERROR', async () => {
    await expect(assertSlugAvailable('Bad Slug', existsFrom([]))).rejects.toMatchObject({
      code: 'VALIDATION_ERROR',
    });
  });

  it('被占用抛 CONFLICT', async () => {
    await expect(assertSlugAvailable('taken', existsFrom(['taken']))).rejects.toMatchObject({
      code: 'CONFLICT',
    });
  });

  it('合法且未被占用时返回原值，不做静默改写', async () => {
    await expect(assertSlugAvailable('free-one', existsFrom([]))).resolves.toBe('free-one');
  });

  it('抛出的确实是 ApiError 实例', async () => {
    await expect(assertSlugAvailable('admin', existsFrom([]))).rejects.toBeInstanceOf(ApiError);
  });
});