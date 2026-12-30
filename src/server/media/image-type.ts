/**
 * 图片类型判定：只看文件头（magic number），不看扩展名与 Content-Type。
 *
 * 为什么不用 `file-type` 包：本项目只需要判 4 种图片，手写魔数表更可控 ——
 * 依赖包的返回值会随版本变化（v19 起纯 ESM，且对部分容器格式判定更宽松），
 * 而上传安全这块「判定逻辑本身」必须一眼能读懂、能写进单元测试。
 *
 * SVG 一律拒绝：SVG 是 XML，可以内嵌 script 与事件属性，浏览器直接打开即可执行，
 * 放在同源域名下等于给自己开了一个存储型 XSS 入口（docs/09 §5）。
 */

/** 允许的图片类型。mime 是判定结果，不接受调用方传入 */
export type ImageMime = 'image/jpeg' | 'image/png' | 'image/webp' | 'image/gif';

/** 扩展名白名单：与 mime 互查，两侧都要对得上才进入处理流程 */
const EXTENSION_BY_MIME: Record<ImageMime, string[]> = {
  'image/jpeg': ['jpg', 'jpeg'],
  'image/png': ['png'],
  'image/webp': ['webp'],
  'image/gif': ['gif'],
};

/** 允许的声明 Content-Type。浏览器偶尔给 image/jpg 这种非标准值，一并容忍 */
const DECLARED_ALIASES: Record<string, ImageMime> = {
  'image/jpeg': 'image/jpeg',
  'image/jpg': 'image/jpeg',
  'image/pjpeg': 'image/jpeg',
  'image/png': 'image/png',
  'image/webp': 'image/webp',
  'image/gif': 'image/gif',
};

function startsWith(buffer: Buffer, bytes: number[], offset = 0): boolean {
  if (buffer.length < offset + bytes.length) return false;
  return bytes.every((byte, index) => buffer[offset + index] === byte);
}

function asciiAt(buffer: Buffer, offset: number, length: number): string {
  if (buffer.length < offset + length) return '';
  return buffer.subarray(offset, offset + length).toString('latin1');
}

/**
 * 从文件头判定真实图片类型。不认识的一律返回 null，由调用方转成 415。
 *
 * WebP 需要三段同时匹配：RIFF 头 + 偏移 8 处的 WEBP + 偏移 12 处的 VP8/VP8L/VP8X，
 * 只判 RIFF 会把 wav/avi 也放进来。
 */
export function detectImageMime(buffer: Buffer): ImageMime | null {
  if (startsWith(buffer, [0xff, 0xd8, 0xff])) return 'image/jpeg';
  if (startsWith(buffer, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'image/png';
  if (asciiAt(buffer, 0, 6) === 'GIF87a' || asciiAt(buffer, 0, 6) === 'GIF89a') return 'image/gif';
  if (asciiAt(buffer, 0, 4) === 'RIFF' && asciiAt(buffer, 8, 4) === 'WEBP') {
    const chunk = asciiAt(buffer, 12, 4);
    if (chunk === 'VP8 ' || chunk === 'VP8L' || chunk === 'VP8X') return 'image/webp';
  }
  return null;
}

/** 从文件名取小写扩展名（不含点）。没有扩展名返回空串 */
export function extensionOf(filename: string): string {
  const base = filename.split(/[\\/]/).pop() ?? '';
  const dot = base.lastIndexOf('.');
  if (dot <= 0 || dot === base.length - 1) return '';
  return base.slice(dot + 1).toLowerCase();
}

/** 扩展名是否在某个 mime 的白名单里 */
export function extensionMatches(mime: ImageMime, filename: string): boolean {
  return EXTENSION_BY_MIME[mime].includes(extensionOf(filename));
}

/** 声明的 Content-Type 是否可被容忍；不在别名表里说明客户端在胡说 */
export function normalizeDeclaredMime(declared: string | null | undefined): ImageMime | null {
  if (!declared) return null;
  const key = declared.split(';')[0]?.trim().toLowerCase() ?? '';
  return DECLARED_ALIASES[key] ?? null;
}

/**
 * 清洗用于展示的原始文件名。
 *
 * 存进 media.filename 的只是「给人看的名字」，不参与落盘路径（落盘名是 hash）。
 * 但仍要清掉路径分隔符与控制字符：这个字段会出现在后台列表和导出里，
 * 留着 `../../` 或换行符只会在别的地方变成漏洞。
 */
export function sanitizeOriginalName(filename: string): string {
  const base = filename.split(/[\\/]/).pop() ?? '';
  const cleaned = base
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .replace(/[<>:"|?*]/g, '')
    .trim();
  const safe = cleaned.length > 0 ? cleaned : 'unnamed';
  return safe.slice(0, 200);
}