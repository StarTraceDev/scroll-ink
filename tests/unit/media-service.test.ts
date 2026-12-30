import { describe, expect, it } from 'vitest';
import { extractImageUrls } from '@/server/media/service';
import { UPLOAD_MAX_PER_WINDOW, UPLOAD_WINDOW_SECONDS, judgeUploadLimit, uploadLimitKey } from '@/server/media/rate-limit';

/**
 * 媒体服务的纯函数部分：正文图片地址提取 + 上传限流判定。
 * 都在这里覆盖边界，集成测试只验证「接了数据库之后的行为」。
 */

describe('extractImageUrls', () => {
  it('提取 Markdown 语法里的绝对地址与站内相对路径', () => {
    const content = [
      '正文开头',
      '![配图](https://cdn.example.com/a.webp)',
      '![本地](/uploads/2026/12/ab12cd34.webp)',
      '![带标题](https://cdn.example.com/b.webp "说明")',
    ].join('\n\n');

    expect(extractImageUrls(content)).toEqual([
      'https://cdn.example.com/a.webp',
      'https://cdn.example.com/b.webp',
      '/uploads/2026/12/ab12cd34.webp',
    ]);
  });

  it('忽略普通链接与代码块里的伪图片语法', () => {
    const content = '[普通链接](https://example.com/a.webp)\n\n`![x](https://example.com/b.webp)`';
    expect(extractImageUrls(content)).toEqual(['https://example.com/b.webp']);
  });

  it('同一地址重复出现只保留一次', () => {
    const content = '![a](/uploads/a.webp)\n\n![a](/uploads/a.webp)';
    expect(extractImageUrls(content)).toEqual(['/uploads/a.webp']);
  });

  it('没有图片时返回空数组', () => {
    expect(extractImageUrls('纯文本正文')).toEqual([]);
    expect(extractImageUrls('')).toEqual([]);
  });
});

describe('judgeUploadLimit', () => {
  it('未超限时放行并给出剩余次数', () => {
    expect(judgeUploadLimit(1, 60)).toEqual({ allowed: true, remaining: UPLOAD_MAX_PER_WINDOW - 1 });
    expect(judgeUploadLimit(UPLOAD_MAX_PER_WINDOW, 60)).toEqual({ allowed: true, remaining: 0 });
  });

  it('刚好超过上限时拒绝，并带剩余等待时间', () => {
    expect(judgeUploadLimit(UPLOAD_MAX_PER_WINDOW + 1, 42)).toEqual({ allowed: false, retryAfter: 42 });
  });

  it('ttl 异常（0 或负数）时按整个窗口兜底', () => {
    expect(judgeUploadLimit(UPLOAD_MAX_PER_WINDOW + 1, 0)).toEqual({
      allowed: false,
      retryAfter: UPLOAD_WINDOW_SECONDS,
    });
  });

  it('限流键按用户隔离', () => {
    expect(uploadLimitKey('user-a')).not.toBe(uploadLimitKey('user-b'));
    expect(uploadLimitKey('user-a')).toBe('ratelimit:upload:user-a');
  });
});