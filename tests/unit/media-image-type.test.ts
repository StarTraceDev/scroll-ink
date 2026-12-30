import { describe, expect, it } from 'vitest';
import {
  detectImageMime,
  extensionMatches,
  extensionOf,
  normalizeDeclaredMime,
  sanitizeOriginalName,
} from '@/server/media/image-type';

/**
 * 文件类型嗅探单测。
 *
 * 这一层的价值在于「不看扩展名」：攻击者把 webshell 改成 .jpg 是最常见的上传绕过手段，
 * 所以这里每个用例都在验证「内容说话」这件事。
 */

function png(): Buffer {
  const buffer = Buffer.alloc(32);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(buffer, 0);
  return buffer;
}

function jpeg(): Buffer {
  const buffer = Buffer.alloc(32);
  Buffer.from([0xff, 0xd8, 0xff, 0xe0]).copy(buffer, 0);
  return buffer;
}

function gif(): Buffer {
  const buffer = Buffer.alloc(32);
  Buffer.from('GIF89a', 'latin1').copy(buffer, 0);
  return buffer;
}

function webp(): Buffer {
  const buffer = Buffer.alloc(32);
  Buffer.from('RIFF', 'latin1').copy(buffer, 0);
  Buffer.from('WEBP', 'latin1').copy(buffer, 8);
  Buffer.from('VP8 ', 'latin1').copy(buffer, 12);
  return buffer;
}

describe('detectImageMime', () => {
  it('识别 PNG / JPEG / GIF / WebP 的文件头', () => {
    expect(detectImageMime(png())).toBe('image/png');
    expect(detectImageMime(jpeg())).toBe('image/jpeg');
    expect(detectImageMime(gif())).toBe('image/gif');
    expect(detectImageMime(webp())).toBe('image/webp');
  });

  it('SVG 返回 null（默认禁止，含脚本执行风险）', () => {
    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
    expect(detectImageMime(svg)).toBeNull();
  });

  it('伪装成图片的 HTML / PHP 返回 null', () => {
    expect(detectImageMime(Buffer.from('<?php system($_GET["c"]); ?>'))).toBeNull();
    expect(detectImageMime(Buffer.from('<html><body>hi</body></html>'))).toBeNull();
  });

  it('只判 RIFF 不够：wav/avi 不能被当成 WebP', () => {
    const wav = Buffer.alloc(32);
    Buffer.from('RIFF', 'latin1').copy(wav, 0);
    Buffer.from('WAVE', 'latin1').copy(wav, 8);
    expect(detectImageMime(wav)).toBeNull();

    const badChunk = Buffer.alloc(32);
    Buffer.from('RIFF', 'latin1').copy(badChunk, 0);
    Buffer.from('WEBP', 'latin1').copy(badChunk, 8);
    Buffer.from('XXXX', 'latin1').copy(badChunk, 12);
    expect(detectImageMime(badChunk)).toBeNull();
  });

  it('空 buffer 与截断的文件头都返回 null', () => {
    expect(detectImageMime(Buffer.alloc(0))).toBeNull();
    expect(detectImageMime(Buffer.from([0x89, 0x50]))).toBeNull();
  });
});

describe('扩展名与真实类型比对', () => {
  it('扩展名提取忽略目录与大小写', () => {
    expect(extensionOf('a.JPG')).toBe('jpg');
    expect(extensionOf('/tmp/x/y/photo.PnG')).toBe('png');
    expect(extensionOf('C:\\temp\\a.jpeg')).toBe('jpeg');
    expect(extensionOf('noext')).toBe('');
    expect(extensionOf('.hidden')).toBe('');
  });

  it('内容是 PNG 但扩展名是 .php → 不匹配', () => {
    expect(extensionMatches('image/png', 'shell.php')).toBe(false);
    expect(extensionMatches('image/png', 'photo.png')).toBe(true);
  });

  it('jpeg 允许 .jpg 与 .jpeg 两种写法', () => {
    expect(extensionMatches('image/jpeg', 'a.jpg')).toBe(true);
    expect(extensionMatches('image/jpeg', 'a.jpeg')).toBe(true);
    expect(extensionMatches('image/jpeg', 'a.png')).toBe(false);
  });
});

describe('声明的 Content-Type', () => {
  it('容忍 image/jpg 与带参数的写法', () => {
    expect(normalizeDeclaredMime('image/jpg')).toBe('image/jpeg');
    expect(normalizeDeclaredMime('image/png; charset=binary')).toBe('image/png');
  });

  it('SVG / html / 空值不通过', () => {
    expect(normalizeDeclaredMime('image/svg+xml')).toBeNull();
    expect(normalizeDeclaredMime('text/html')).toBeNull();
    expect(normalizeDeclaredMime('')).toBeNull();
    expect(normalizeDeclaredMime(null)).toBeNull();
  });
});

describe('sanitizeOriginalName', () => {
  it('剥离路径，只留文件名（防目录穿越）', () => {
    expect(sanitizeOriginalName('../../etc/passwd')).toBe('passwd');
    expect(sanitizeOriginalName('/var/www/a.png')).toBe('a.png');
    expect(sanitizeOriginalName('..\\..\\windows\\system32\\a.dll')).toBe('a.dll');
  });

  it('清掉控制字符与危险符号', () => {
    expect(sanitizeOriginalName('a\u0000b\u001f.png')).toBe('ab.png');
    expect(sanitizeOriginalName('a<b>c|d?.png')).toBe('abcd.png');
  });

  it('空名与超长名都有兜底', () => {
    expect(sanitizeOriginalName('   ')).toBe('unnamed');
    expect(sanitizeOriginalName('')).toBe('unnamed');
    expect(sanitizeOriginalName(`${'长'.repeat(300)}.png`).length).toBe(200);
  });
});