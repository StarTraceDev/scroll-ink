import { describe, expect, it } from 'vitest';
import sharp from 'sharp';
import {
  MAIN_MAX_EDGE,
  MAX_INPUT_EDGE,
  MAX_INPUT_PIXELS,
  THUMB_WIDTH,
  assertPixelBudget,
  processImage,
} from '@/server/media/image';

/**
 * 图片处理单测。
 *
 * 用 sharp 现场生成图片，不引用任何外部素材：
 * 这样测试在任何机器上都能跑，也不会因为某个 URL 失效而莫名其妙挂掉。
 */

async function makePng(width: number, height: number): Promise<Buffer> {
  return sharp({
    create: { width, height, channels: 3, background: { r: 245, g: 240, b: 230 } },
  })
    .png()
    .toBuffer();
}

describe('assertPixelBudget', () => {
  it('正常尺寸通过并原样返回', () => {
    expect(assertPixelBudget(1200, 800)).toEqual({ width: 1200, height: 800 });
  });

  it('缺少宽高视为损坏', () => {
    expect(() => assertPixelBudget(undefined, 800)).toThrowError(
      expect.objectContaining({ code: 'UNSUPPORTED_MEDIA_TYPE' }),
    );
    expect(() => assertPixelBudget(0, 0)).toThrowError(
      expect.objectContaining({ code: 'UNSUPPORTED_MEDIA_TYPE' }),
    );
  });

  it('单边超限报 IMAGE_TOO_LARGE', () => {
    expect(() => assertPixelBudget(MAX_INPUT_EDGE + 1, 10)).toThrowError(
      expect.objectContaining({ code: 'IMAGE_TOO_LARGE' }),
    );
  });

  it('总像素超限报 IMAGE_TOO_LARGE', () => {
    // 9000×9000 = 81MP，单边没超但总像素超了
    expect(() => assertPixelBudget(9000, 9000)).toThrowError(
      expect.objectContaining({ code: 'IMAGE_TOO_LARGE' }),
    );
    expect(MAX_INPUT_PIXELS).toBe(40_000_000);
  });

  it('边界值本身是允许的', () => {
    expect(() => assertPixelBudget(MAX_INPUT_EDGE, 400)).not.toThrow();
  });
});

describe('processImage', () => {
  it('输出 WebP 主图与缩略图，并按最长边缩放', async () => {
    const result = await processImage(await makePng(4000, 1200));

    expect(result.main.subarray(8, 12).toString('latin1')).toBe('WEBP');
    expect(result.thumb.subarray(8, 12).toString('latin1')).toBe('WEBP');
    // 4000px 宽被压到 2000，等比缩放 → 高 600
    expect(result.width).toBe(MAIN_MAX_EDGE);
    expect(result.height).toBe(600);
    expect(result.thumb.length).toBeGreaterThan(0);
  });

  it('小图不放大（withoutEnlargement）', async () => {
    const result = await processImage(await makePng(200, 100));
    expect(result.width).toBe(200);
    expect(result.height).toBe(100);
  });

  it('缩略图按 400 宽度缩放', async () => {
    const result = await processImage(await makePng(1600, 900));
    const thumbMeta = await sharp(result.thumb).metadata();
    expect(thumbMeta.width).toBe(THUMB_WIDTH);
  });

  it('非图片内容报 UNSUPPORTED_MEDIA_TYPE', async () => {
    await expect(processImage(Buffer.from('not an image at all'))).rejects.toMatchObject({
      code: 'UNSUPPORTED_MEDIA_TYPE',
    });
  });

  it('截断的 PNG 头能读元数据但解码失败时报错而不是崩溃', async () => {
    const png = await makePng(800, 600);
    const truncated = png.subarray(0, 60);
    await expect(processImage(truncated)).rejects.toMatchObject({
      code: expect.stringMatching(/UNSUPPORTED_MEDIA_TYPE|IMAGE_TOO_LARGE/),
    });
  });
});