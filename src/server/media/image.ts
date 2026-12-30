import sharp from 'sharp';
import { Errors } from '@/server/http/errors';

/**
 * 图片处理管线（docs/06 §5.2、docs/09 §5）。
 *
 * 处理顺序固定：读元数据 → 尺寸校验 → 自动转正（rotate，按 EXIF 方向）→ 缩放 → 转 WebP。
 * 几个关键取舍：
 *
 * - **重编码即消毒**：sharp 输出的是重新计算的像素，原始文件里的 EXIF（含 GPS）、
 *   附加数据块、私有段全部被丢弃。这是上传安全的主要防线之一：
 *   一个伪装成图片、靠附加数据落地 payload 的文件，走完这一步就只剩像素。
 * - **像素上限双重判定**：总像素与单边都限，避免超长条图把解码 CPU 拖死；
 *   sharp 自身的 limitInputPixels 是第三道闸。
 * - **GIF 会被转成静态 WebP**（只保留首帧）。当前实现的明确取舍：
 *   动图需要额外帧处理与体积控制，本轮不做，接口文档里写清楚，避免用户以为动图能保住。
 */

/** 单文件体积上限：与 docs/09 §5 一致（5MB） */
export const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;
/** 原图总像素上限（40MP，约 8000×5000） */
export const MAX_INPUT_PIXELS = 40_000_000;
/** 原图单边上限，用于拦截极端长条图 */
export const MAX_INPUT_EDGE = 10_000;

/**
 * 单个请求体上限（docs/09 §5：单文件 5MB、单请求 10MB）。
 * 比单文件上限宽出一倍，是为了让 multipart 的边界与头部开销不算进"文件体积"，
 * 但又不至于让一次请求把内存撑爆。
 */
export const MAX_REQUEST_BYTES = 10 * 1024 * 1024;
/** 输出主图最长边 */
export const MAIN_MAX_EDGE = 2000;
/** 缩略图宽度 */
export const THUMB_WIDTH = 400;

export type ProcessedImage = {
  main: Buffer;
  thumb: Buffer;
  /** 输出主图的实际宽高（已含 EXIF 转正与缩放），入库用这个而不是原图尺寸 */
  width: number;
  height: number;
};

/**
 * 校验原图尺寸。单独导出是为了能在单测里直接断言「多大算大」，
 * 不必真的构造一张 40MP 的图去跑 sharp。
 */
export function assertPixelBudget(width?: number, height?: number): { width: number; height: number } {
  if (!width || !height) {
    throw Errors.unsupportedMedia('无法解析图片尺寸，文件可能已损坏');
  }
  if (width > MAX_INPUT_EDGE || height > MAX_INPUT_EDGE) {
    throw Errors.imageTooLarge(`图片单边不能超过 ${MAX_INPUT_EDGE} 像素`, { width, height, maxEdge: MAX_INPUT_EDGE });
  }
  if (width * height > MAX_INPUT_PIXELS) {
    throw Errors.imageTooLarge(`图片总像素不能超过 ${MAX_INPUT_PIXELS / 1_000_000} 百万`, {
      width,
      height,
      maxPixels: MAX_INPUT_PIXELS,
    });
  }
  return { width, height };
}

export async function processImage(buffer: Buffer): Promise<ProcessedImage> {
  // 类型交给推断：sharp 的 metadata 类型挂在命名空间上，ESM interop 下拿不到
  const probe = sharp(buffer, { limitInputPixels: MAX_INPUT_PIXELS });
  const metadata = await probe.metadata().catch(() => null);
  if (!metadata) {
    // 头信息都读不出来：要么文件被截断，要么根本不是 sharp 认得的图片
    throw Errors.unsupportedMedia('文件无法作为图片解析');
  }

  assertPixelBudget(metadata.width, metadata.height);

  try {
    const mainResult = await sharp(buffer, { limitInputPixels: MAX_INPUT_PIXELS })
      .rotate()
      .resize({ width: MAIN_MAX_EDGE, height: MAIN_MAX_EDGE, fit: 'inside', withoutEnlargement: true })
      .webp({ quality: 82, effort: 4 })
      .toBuffer({ resolveWithObject: true });

    const thumb = await sharp(buffer, { limitInputPixels: MAX_INPUT_PIXELS })
      .rotate()
      .resize({ width: THUMB_WIDTH, height: THUMB_WIDTH, fit: 'inside', withoutEnlargement: true })
      .webp({ quality: 78, effort: 4 })
      .toBuffer();

    return {
      main: mainResult.data,
      thumb,
      width: mainResult.info.width,
      height: mainResult.info.height,
    };
  } catch (error) {
    // 这里只可能是解码/编码失败（尺寸问题已在上一步拦掉），归为不可处理
    if (error instanceof Error && /pixel limit/i.test(error.message)) {
      throw Errors.imageTooLarge();
    }
    throw Errors.unsupportedMedia('图片处理失败');
  }
}
