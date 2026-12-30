import { readFile, rm } from 'node:fs/promises';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import sharp from 'sharp';
import { prisma } from '@/lib/prisma';
import { hashPassword } from '@/server/auth/password';
import { ACCESS_COOKIE } from '@/server/auth/cookies';
import { getSessionFromCookieHeader, type Session } from '@/server/auth/session';
import { createPost, softDeletePost } from '@/server/services/post.service';
import { deleteMedia, listMedia, uploadMedia } from '@/server/media/service';
import { storage } from '@/server/media/storage';

/**
 * 媒体上传集成测试（真实 PostgreSQL + 真实文件系统）。
 *
 * 覆盖：入库与落盘一致、同文件复用、体积与类型拒绝、被引用时删除被拒、解除引用后可删。
 * 图片全部用 sharp 现场生成，跑完把记录与文件都清掉，不留脏数据。
 */

const ADMIN: Session = { userId: '', role: 'admin', expiresAt: 0 };

/** 现场生成一张 PNG，尺寸可控 */
async function makePng(width = 1200, height = 800): Promise<Buffer> {
  return sharp({ create: { width, height, channels: 3, background: { r: 158, g: 43, b: 37 } } })
    .png()
    .toBuffer();
}

/** 落盘位置与 storage 的 key 约定保持一致 */
function absolutePathForUrl(url: string): string {
  const key = url.replace(/^\//, '');
  return path.join(process.cwd(), 'public', key);
}

const createdMediaIds: string[] = [];
const createdFiles: string[] = [];
let postId = '';
let mediaUrl = '';

beforeAll(async () => {
  const passwordHash = await hashPassword('Media-Integration-2026');
  const admin = await prisma.user.create({
    data: {
      email: 'media-it@example.com',
      passwordHash,
      displayName: '媒体测试管理员',
      role: 'admin',
    },
    select: { id: true },
  });
  ADMIN.userId = admin.id;
});

afterAll(async () => {
  if (postId) {
    await prisma.postMedia.deleteMany({ where: { postId } });
    await prisma.postRevision.deleteMany({ where: { postId } });
    await prisma.post.deleteMany({ where: { id: postId } });
  }
  if (createdMediaIds.length > 0) {
    await prisma.media.deleteMany({ where: { id: { in: createdMediaIds } } });
  }
  for (const file of createdFiles) {
    await rm(file, { force: true });
  }
  await prisma.auditLog.deleteMany({ where: { userId: ADMIN.userId } });
  await prisma.user.deleteMany({ where: { id: ADMIN.userId } });
  await prisma.$disconnect();
});

describe('上传', () => {
  it('PNG 上传成功：入库、落盘、转 WebP、带缩略图', async () => {
    const buffer = await makePng(1200, 800);
    const media = await uploadMedia(
      { buffer, filename: '测试配图.png', declaredMime: 'image/png' },
      ADMIN,
    );
    createdMediaIds.push(media.id);
    createdFiles.push(absolutePathForUrl(media.url));
    if (media.thumbUrl) createdFiles.push(absolutePathForUrl(media.thumbUrl));

    expect(media.mimeType).toBe('image/webp');
    expect(media.width).toBe(1200);
    expect(media.height).toBe(800);
    expect(media.url).toMatch(/^\/uploads\/\d{4}\/\d{2}\/[0-9a-f]{8}\.webp$/);
    expect(media.thumbUrl).toMatch(/_400\.webp$/);
    expect(media.hash).toMatch(/^[0-9a-f]{64}$/);
    expect(media.referenceCount).toBe(0);

    // 落盘内容真的是 WebP，而不是原样写入的 PNG
    const saved = await readFile(absolutePathForUrl(media.url));
    expect(saved.subarray(8, 12).toString('latin1')).toBe('WEBP');
    expect(saved.byteLength).toBe(media.sizeBytes);

    mediaUrl = media.url;
  });

  it('同一文件二次上传复用同一条记录（不重复存储）', async () => {
    const buffer = await makePng(1200, 800);
    const again = await uploadMedia({ buffer, filename: '换个名字.png', declaredMime: 'image/png' }, ADMIN);
    expect(again.id).toBe(createdMediaIds[0]);
    expect(again).toMatchObject({ url: mediaUrl });
  });

  it('超过 5MB 被拒（PAYLOAD_TOO_LARGE）', async () => {
    const big = Buffer.alloc(5 * 1024 * 1024 + 1);
    await expect(
      uploadMedia({ buffer: big, filename: 'big.png', declaredMime: 'image/png' }, ADMIN),
    ).rejects.toMatchObject({ code: 'PAYLOAD_TOO_LARGE' });
  });

  it('内容是 HTML 但扩展名是 .png 被拒（UNSUPPORTED_MEDIA_TYPE）', async () => {
    const fake = Buffer.from('<html><script>alert(1)</script></html>');
    await expect(
      uploadMedia({ buffer: fake, filename: 'shell.png', declaredMime: 'image/png' }, ADMIN),
    ).rejects.toMatchObject({ code: 'UNSUPPORTED_MEDIA_TYPE' });
  });

  it('内容是 PNG 但扩展名是 .php 被拒', async () => {
    const buffer = await makePng(100, 100);
    await expect(
      uploadMedia({ buffer, filename: 'shell.php', declaredMime: 'image/png' }, ADMIN),
    ).rejects.toMatchObject({ code: 'UNSUPPORTED_MEDIA_TYPE' });
  });

  it('声明 Content-Type 与真实内容不一致被拒', async () => {
    const buffer = await makePng(100, 100);
    await expect(
      uploadMedia({ buffer, filename: 'a.png', declaredMime: 'image/gif' }, ADMIN),
    ).rejects.toMatchObject({ code: 'UNSUPPORTED_MEDIA_TYPE' });
  });

  it('空文件被拒（VALIDATION_ERROR）', async () => {
    await expect(
      uploadMedia({ buffer: Buffer.alloc(0), filename: 'empty.png' }, ADMIN),
    ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
  });
});

describe('未登录上传被拒', () => {
  it('没有 Cookie 头时解析不出会话（Route 层据此返回 401）', async () => {
    expect(await getSessionFromCookieHeader(null)).toBeNull();
    expect(await getSessionFromCookieHeader(`${ACCESS_COOKIE}=forged.token.value`)).toBeNull();
  });
});

describe('列表与删除', () => {
  it('列表能查到刚上传的记录', async () => {
    const result = await listMedia({ page: 1, pageSize: 50 });
    expect(result.items.some((item) => item.id === createdMediaIds[0])).toBe(true);
    expect(result.meta.total).toBeGreaterThanOrEqual(1);
  });

  it('被文章引用时删除返回 409 并列出文章', async () => {
    const created = await createPost(
      {
        title: `媒体引用测试 ${Date.now()}`,
        content: `正文配图：\n\n![配图](${mediaUrl})\n`,
        status: 'draft',
        isPinned: false,
        allowComment: true,
      },
      ADMIN,
    );
    postId = created.id;

    // 保存文章时已把引用写进 post_media
    const links = await prisma.postMedia.count({ where: { postId } });
    expect(links).toBe(1);

    await expect(deleteMedia(createdMediaIds[0]!, ADMIN)).rejects.toMatchObject({
      code: 'CONFLICT',
      details: { referenceCount: 1 },
    });
  });

  it('软删除文章后引用消失，可以删除媒体', async () => {
    await softDeletePost(postId, ADMIN);
    await expect(deleteMedia(createdMediaIds[0]!, ADMIN)).resolves.toMatchObject({
      id: createdMediaIds[0],
    });

    const row = await prisma.media.findUnique({ where: { id: createdMediaIds[0]! }, select: { deletedAt: true } });
    expect(row?.deletedAt).not.toBeNull();
    // 软删除只标记，不物理删文件（可恢复）
    await expect(readFile(absolutePathForUrl(mediaUrl))).resolves.toBeTruthy();
  });

  it('删除不存在的媒体返回 404', async () => {
    await expect(
      deleteMedia('00000000-0000-4000-8000-000000000000', ADMIN),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});

describe('存储路径安全', () => {
  it('publicUrl 生成的地址不含原始文件名（防穿越与信息泄露）', async () => {
    const buffer = await makePng(320, 200);
    const media = await uploadMedia(
      { buffer, filename: '../../etc/passwd.png', declaredMime: 'image/png' },
      ADMIN,
    );
    createdMediaIds.push(media.id);
    createdFiles.push(absolutePathForUrl(media.url));
    if (media.thumbUrl) createdFiles.push(absolutePathForUrl(media.thumbUrl));

    expect(media.url).not.toContain('passwd');
    expect(media.url).not.toContain('..');
    expect(storage().publicUrl(media.url.replace(/^\//, ''))).toBe(media.url);
  });
});