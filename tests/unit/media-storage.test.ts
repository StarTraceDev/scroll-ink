import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { assertSafeKey, createLocalStorage } from '@/server/media/storage';

/**
 * 存储层单测。
 *
 * 重点全在「路径安全」：key 是唯一能影响落盘位置的东西，
 * 一旦允许 `../` 通过，上传接口就变成了任意文件写入。
 */

describe('assertSafeKey', () => {
  it('允许正常的日期目录 + hash 文件名', () => {
    expect(assertSafeKey('uploads/2026/12/ab12cd34.webp')).toBe('uploads/2026/12/ab12cd34.webp');
  });

  it('拒绝目录穿越', () => {
    expect(() => assertSafeKey('../etc/passwd')).toThrowError(expect.objectContaining({ code: 'VALIDATION_ERROR' }));
    expect(() => assertSafeKey('uploads/../../secret')).toThrowError(
      expect.objectContaining({ code: 'VALIDATION_ERROR' }),
    );
  });

  it('拒绝绝对路径与非法字符', () => {
    expect(() => assertSafeKey('/etc/passwd')).toThrow();
    expect(() => assertSafeKey('uploads/a b.webp')).toThrow();
    expect(() => assertSafeKey('uploads/a.php\u0000.webp')).toThrow();
  });
});

describe('createLocalStorage', () => {
  let root = '';
  const storage = () => createLocalStorage(root);

  beforeAll(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'scroll-ink-media-'));
  });

  afterAll(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it('写入文件到指定 key，内容一致', async () => {
    const body = Buffer.from('fake-webp-bytes');
    await storage().put('uploads/2026/12/aaa.webp', body, 'image/webp');
    const saved = await readFile(path.join(root, 'uploads/2026/12/aaa.webp'));
    expect(saved.equals(body)).toBe(true);
  });

  it('publicUrl 在未配置 CDN 时返回站内相对路径', () => {
    delete process.env.CDN_BASE_URL;
    expect(storage().publicUrl('uploads/2026/12/aaa.webp')).toBe('/uploads/2026/12/aaa.webp');
  });

  it('删除不存在的文件不报错（幂等）', async () => {
    await expect(storage().remove('uploads/2026/12/none.webp')).resolves.toBeUndefined();
  });

  it('删除非法 key 直接抛错，不吞掉', async () => {
    await expect(storage().remove('../x')).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
  });
});