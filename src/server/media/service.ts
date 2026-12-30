import { createHash } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { CONTENT_AUDIT_ACTIONS, writeAudit } from '@/server/auth/audit';
import type { Session } from '@/server/auth/session';
import { Errors } from '@/server/http/errors';
import { MAX_UPLOAD_BYTES, MAIN_MAX_EDGE, processImage } from './image';
import {
  detectImageMime,
  extensionMatches,
  normalizeDeclaredMime,
  sanitizeOriginalName,
} from './image-type';
import { storage } from './storage';

/**
 * 媒体服务：上传、列表、删除、文章引用同步。
 *
 * 上传链路的顺序是有讲究的：先看体积（最便宜的拒绝）→ 再嗅探类型（不看扩展名）
 * → 再查 hash 去重（命中就完全跳过 sharp，省 CPU）→ 才解码并重编码。
 * 把便宜的判断放前面，等于给后面每一步都加了一层过滤，也让常见失败路径更快返回。
 *
 * 去重的语义：同一个文件（sha256 相同）只存一份、只入库一条记录，
 * 再次上传直接返回已有记录并把 uploadedBy 保持不变 —— 图床被反复上传同一张图是常态，
 * 每次都写盘既浪费空间，也让「删除媒体」变得不可判断（到底是谁的引用）。
 */

export type MediaDto = {
  id: string;
  filename: string;
  url: string;
  thumbUrl: string | null;
  mimeType: string;
  sizeBytes: number;
  width: number | null;
  height: number | null;
  hash: string | null;
  createdAt: string;
  uploader: { id: string; displayName: string } | null;
  /** 被多少篇文章引用，后台列表用来提示「删除前要确认」 */
  referenceCount: number;
};

export type UploadInput = {
  buffer: Buffer;
  filename: string;
  /** 客户端声明的 Content-Type，仅作交叉校验，不作为判定依据 */
  declaredMime?: string | null;
};

const MEDIA_SELECT = {
  id: true,
  filename: true,
  url: true,
  thumbUrl: true,
  mimeType: true,
  sizeBytes: true,
  width: true,
  height: true,
  hash: true,
  createdAt: true,
  uploader: { select: { id: true, displayName: true } },
} satisfies Prisma.MediaSelect;

/** 从 hash 与日期拼出存储 key：uploads/2026/12/ab12cd34.webp */
function buildKeys(hash: string, now: Date) {
  const dir = `uploads/${now.getFullYear()}/${String(now.getMonth() + 1).padStart(2, '0')}`;
  const base = `${dir}/${hash.slice(0, 8)}`;
  return { main: `${base}.webp`, thumb: `${base}_${400}.webp` };
}

function toDto(row: Prisma.MediaGetPayload<{ select: typeof MEDIA_SELECT }> & { referenceCount?: number }): MediaDto {
  return {
    id: row.id,
    filename: row.filename,
    url: row.url,
    thumbUrl: row.thumbUrl,
    mimeType: row.mimeType,
    sizeBytes: row.sizeBytes,
    width: row.width,
    height: row.height,
    hash: row.hash,
    createdAt: row.createdAt.toISOString(),
    uploader: row.uploader,
    referenceCount: row.referenceCount ?? 0,
  };
}

/* ------------------------------------------------------------------ */
/* 上传                                                                */
/* ------------------------------------------------------------------ */

export async function uploadMedia(input: UploadInput, session: Session): Promise<MediaDto> {
  if (input.buffer.byteLength === 0) {
    throw Errors.validation([{ path: 'file', message: '文件内容为空' }]);
  }
  if (input.buffer.byteLength > MAX_UPLOAD_BYTES) {
    throw Errors.payloadTooLarge(`文件不能超过 ${MAX_UPLOAD_BYTES / 1024 / 1024}MB`, {
      sizeBytes: input.buffer.byteLength,
      maxBytes: MAX_UPLOAD_BYTES,
    });
  }

  // 真实类型只看文件头。伪造 .jpg 的 PHP/HTML 在这里就出不去
  const mime = detectImageMime(input.buffer);
  if (!mime) {
    throw Errors.unsupportedMedia('仅支持 JPG / PNG / WebP / GIF 图片');
  }
  if (!extensionMatches(mime, input.filename)) {
    throw Errors.unsupportedMedia('文件扩展名与真实内容不一致', { detected: mime });
  }
  const declared = normalizeDeclaredMime(input.declaredMime);
  if (input.declaredMime && !declared) {
    throw Errors.unsupportedMedia('不支持的 Content-Type', { declared: input.declaredMime });
  }
  if (declared && declared !== mime) {
    // 声明与内容不符：可能是客户端写错，也可能是绕过尝试。一律拒绝，不做「以内容为准」的宽容
    throw Errors.unsupportedMedia('Content-Type 与文件真实类型不一致', { detected: mime });
  }

  const hash = createHash('sha256').update(input.buffer).digest('hex');
  const existed = await prisma.media.findFirst({
    where: { hash, deletedAt: null },
    select: { ...MEDIA_SELECT, _count: { select: { posts: true } } },
  });
  if (existed) {
    return toDto({ ...existed, referenceCount: existed._count.posts });
  }

  const processed = await processImage(input.buffer);
  const now = new Date();
  const keys = buildKeys(hash, now);

  await storage().put(keys.main, processed.main, 'image/webp');
  await storage().put(keys.thumb, processed.thumb, 'image/webp');

  const created = await prisma.media.create({
    data: {
      filename: sanitizeOriginalName(input.filename),
      storageKey: keys.main,
      url: storage().publicUrl(keys.main),
      thumbUrl: storage().publicUrl(keys.thumb),
      mimeType: 'image/webp',
      sizeBytes: processed.main.byteLength,
      width: processed.width,
      height: processed.height,
      hash,
      uploadedBy: session.userId,
    },
    select: MEDIA_SELECT,
  });

  await writeAudit({
    action: CONTENT_AUDIT_ACTIONS.mediaUpload,
    userId: session.userId,
    targetId: created.id,
    payload: {
      mime: mime,
      sourceMime: mime,
      sizeBytes: created.sizeBytes,
      width: created.width,
      height: created.height,
      maxEdge: MAIN_MAX_EDGE,
    },
  });

  return toDto(created);
}

/* ------------------------------------------------------------------ */
/* 列表                                                                */
/* ------------------------------------------------------------------ */

export type MediaListQuery = {
  page: number;
  pageSize: number;
  q?: string;
};

export async function listMedia(query: MediaListQuery): Promise<{
  items: MediaDto[];
  meta: { page: number; pageSize: number; total: number; totalPages: number };
}> {
  const where: Prisma.MediaWhereInput = { deletedAt: null };
  if (query.q) where.filename = { contains: query.q, mode: 'insensitive' };

  const [total, rows] = await prisma.$transaction([
    prisma.media.count({ where }),
    prisma.media.findMany({
      where,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      skip: (query.page - 1) * query.pageSize,
      take: query.pageSize,
      select: { ...MEDIA_SELECT, _count: { select: { posts: true } } },
    }),
  ]);

  return {
    items: rows.map((row) => toDto({ ...row, referenceCount: row._count.posts })),
    meta: {
      page: query.page,
      pageSize: query.pageSize,
      total,
      totalPages: Math.max(1, Math.ceil(total / query.pageSize)),
    },
  };
}

/* ------------------------------------------------------------------ */
/* 删除                                                                */
/* ------------------------------------------------------------------ */

/**
 * 删除媒体：软删除（deletedAt），且必须先确认没有文章在引用。
 *
 * 为什么是软删除而不是删文件：
 * - 误删图片时正文会立刻变成红叉，且不可恢复；软删除保留记录与文件，能手工救回来；
 * - 文件本身不删（磁盘占用由后续清理任务统一处理），因为「已无引用」这个判断
 *   可能因为一次并发保存而失效 —— 先保留文件，代价只是空间，删错了就是丢数据。
 * 被引用时返回 409 并给出文章清单，让用户先去改文章，而不是静默把图片抽走。
 */
export async function deleteMedia(id: string, session: Session) {
  const media = await prisma.media.findFirst({
    where: { id, deletedAt: null },
    select: {
      id: true,
      filename: true,
      storageKey: true,
      posts: { select: { post: { select: { id: true, title: true, slug: true, deletedAt: true } } } },
    },
  });
  if (!media) throw Errors.notFound('媒体文件');

  const referencing = media.posts
    .map((link) => link.post)
    .filter((post) => post.deletedAt === null)
    .map((post) => ({ id: post.id, title: post.title, slug: post.slug }));

  if (referencing.length > 0) {
    throw Errors.conflict(`该图片仍被 ${referencing.length} 篇文章引用，请先移除引用`, {
      referenceCount: referencing.length,
      posts: referencing,
    });
  }

  const deleted = await prisma.media.update({
    where: { id },
    data: { deletedAt: new Date() },
    select: { id: true, filename: true },
  });

  await writeAudit({
    action: CONTENT_AUDIT_ACTIONS.mediaDelete,
    userId: session.userId,
    targetId: id,
    payload: { filename: deleted.filename, mode: 'soft' },
  });

  return { id: deleted.id, filename: deleted.filename };
}

/* ------------------------------------------------------------------ */
/* 文章引用同步                                                        */
/* ------------------------------------------------------------------ */

/** 从 Markdown 正文里提取图片地址（只认 Markdown 语法，HTML img 由消毒管线处理） */
export function extractImageUrls(content: string): string[] {
  const urls = new Set<string>();
  const markdown = /!\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g;
  for (const match of content.matchAll(markdown)) {
    const url = match[1];
    if (url && /^https?:\/\//.test(url)) urls.add(url);
  }
  // 站内相对路径（本地存储时 url 就是 /uploads/...）
  const relative = /!\[[^\]]*\]\((\/uploads\/[^)\s]+)\)/g;
  for (const match of content.matchAll(relative)) {
    const url = match[1];
    if (url) urls.add(url);
  }
  return [...urls];
}

/**
 * 重建某篇文章的媒体引用关系（在保存文章的同一个事务里调用）。
 *
 * 用「先清后建」而不是增量 diff：引用关系是派生数据，重建的成本只有一次 deleteMany
 * 加一次 createMany，比维护 diff 的复杂度低得多，也不会出现「少删一条」的残留。
 */
export async function syncPostMedia(
  tx: Prisma.TransactionClient,
  postId: string,
  content: string,
  coverUrl?: string | null,
): Promise<number> {
  const urls = extractImageUrls(content);
  if (coverUrl && !urls.includes(coverUrl)) urls.push(coverUrl);

  await tx.postMedia.deleteMany({ where: { postId } });
  if (urls.length === 0) return 0;

  const medias = await tx.media.findMany({
    where: { url: { in: urls }, deletedAt: null },
    select: { id: true },
  });
  if (medias.length === 0) return 0;

  await tx.postMedia.createMany({
    data: medias.map((media) => ({ postId, mediaId: media.id })),
    skipDuplicates: true,
  });
  return medias.length;
}