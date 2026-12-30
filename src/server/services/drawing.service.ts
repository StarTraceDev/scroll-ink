import type { DrawingStatus, Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import type { Session } from '@/server/auth/session';
import { assertSlugAvailable, ensureUniqueSlug } from '@/server/content/slug';
import { isUsableSvg, sanitizeSvg } from '@/server/drawing/svg-sanitize';
import type { AdminDrawingListQuery, DrawingCreateInput, DrawingUpdateInput } from '@/server/drawing/schemas';
import { Errors } from '@/server/http/errors';
import { storage } from '@/server/media/storage';

/**
 * 绘图业务层（后台增删改 + 前台只读）。
 *
 * 职责边界与文章服务一致：route 只做「取参 → 调这里 → 包响应」，
 * slug 唯一性、资产落盘、可见性判定、鉴权范围全部收在这里，
 * 这样集成测试可以直接调服务，不必起 HTTP。
 *
 * 安全相关的三条硬规则：
 * 1. 落盘的 SVG 一定先过 `sanitizeSvg`，落盘的是清洗后的内容，不是客户端原样；
 * 2. 前台只认 `status = published` 且未软删除的绘图，其余一律 404（与文章同口径）；
 * 3. 资产文件名用绘图 id 生成，不接受客户端给的任何路径。
 */

/** 资产在 public 下的相对目录 */
const ASSET_PREFIX = 'uploads/drawings';

/** 后台列表项：不带 scene，避免列表接口拖着几 MB 的 JSON */
export type AdminDrawingListItem = {
  id: string;
  title: string;
  slug: string;
  status: DrawingStatus;
  thumbnailPath: string | null;
  svgPath: string | null;
  updatedAt: Date;
  author: { id: string; displayName: string };
};

const LIST_SELECT = {
  id: true,
  title: true,
  slug: true,
  status: true,
  thumbnailPath: true,
  svgPath: true,
  updatedAt: true,
  author: { select: { id: true, displayName: true } },
} satisfies Prisma.DrawingSelect;

/** slug 占用查询（excludeId 用于更新时排除自己） */
function slugExists(slug: string, excludeId?: string): Promise<boolean> {
  return prisma.drawing
    .findFirst({ where: { slug, ...(excludeId ? { id: { not: excludeId } } : {}) }, select: { id: true } })
    .then((row) => row !== null);
}

/** admin 不限，author 只能动自己的绘图（与文章同一套权限模型） */
function assertCanMutate(authorId: string, session: Session): void {
  if (session.role === 'admin') return;
  if (authorId === session.userId) return;
  throw Errors.forbidden('只能操作自己的绘图');
}

/**
 * 资产落盘：SVG 清洗后写入 public，缩略图按 base64 解码写入。
 *
 * 为什么在写库之前落盘并返回路径：写库失败时文件会变成孤儿（很少、可接受），
 * 反过来「先写库再落盘」如果落盘失败，库里就会有一条指向不存在文件的记录，
 * 前台直接裂图——孤儿文件比裂图好收拾。
 */
async function saveAssets(
  drawingId: string,
  svg: string,
  thumbnailBase64?: string,
): Promise<{ svgPath: string; thumbnailPath: string | null }> {
  const cleanSvg = sanitizeSvg(svg);
  if (!isUsableSvg(cleanSvg)) {
    throw Errors.validation([{ path: 'svg', message: '导出的 SVG 无法解析或不含图形内容' }]);
  }

  const svgKey = `${ASSET_PREFIX}/${drawingId}.svg`;
  await storage().put(svgKey, Buffer.from(cleanSvg, 'utf8'), 'image/svg+xml');

  let thumbnailPath: string | null = null;
  if (thumbnailBase64) {
    // 只接受 PNG 的 base64：接受任意 data URI 等于让上传者决定 Content-Type
    const normalized = thumbnailBase64.replace(/^data:image\/png;base64,/, '');
    let buffer: Buffer;
    try {
      buffer = Buffer.from(normalized, 'base64');
    } catch {
      throw Errors.validation([{ path: 'thumbnailBase64', message: '缩略图不是合法的 base64' }]);
    }
    if (buffer.length === 0) {
      throw Errors.validation([{ path: 'thumbnailBase64', message: '缩略图内容为空' }]);
    }
    const thumbKey = `${ASSET_PREFIX}/${drawingId}.png`;
    await storage().put(thumbKey, buffer, 'image/png');
    thumbnailPath = storage().publicUrl(thumbKey);
  }

  return { svgPath: storage().publicUrl(svgKey), thumbnailPath };
}

/* ------------------------------------------------------------------ */
/* 后台                                                                */
/* ------------------------------------------------------------------ */

/** 后台列表：默认全部状态，author 只看自己的 */
export async function listAdminDrawings(
  query: AdminDrawingListQuery,
  session: Session,
): Promise<AdminDrawingListItem[]> {
  const where: Prisma.DrawingWhereInput = { deletedAt: null };
  if (query.status !== 'all') where.status = query.status;
  if (session.role !== 'admin') where.authorId = session.userId;
  if (query.q) where.title = { contains: query.q, mode: 'insensitive' };

  return prisma.drawing.findMany({
    where,
    orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
    select: LIST_SELECT,
  });
}

/** 后台详情：带完整场景，供编辑器回填 */
export async function getAdminDrawing(id: string, session: Session) {
  const drawing = await prisma.drawing.findFirst({
    where: { id, deletedAt: null },
    select: { ...LIST_SELECT, scene: true, createdAt: true },
  });
  if (!drawing) throw Errors.notFound('绘图');
  assertCanMutate(drawing.author.id, session);
  return drawing;
}

/** 新建绘图：slug 自动生成（或用手工指定的），资产清洗后落盘 */
export async function createDrawing(input: DrawingCreateInput, session: Session) {
  const slug = input.slug
    ? await assertSlugAvailable(input.slug, slugExists)
    : await ensureUniqueSlug(input.title, slugExists);

  // 先建记录拿到 id：资产文件名要用 id，而 id 由数据库生成
  const created = await prisma.drawing.create({
    data: {
      title: input.title,
      slug,
      scene: input.scene as Prisma.InputJsonValue,
      status: input.status,
      authorId: session.userId,
    },
    select: { id: true },
  });

  try {
    const assets = await saveAssets(created.id, input.svg, input.thumbnailBase64);
    return await prisma.drawing.update({
      where: { id: created.id },
      data: assets,
      select: LIST_SELECT,
    });
  } catch (error) {
    // 资产写不进去就没有可用产物，把占位记录删掉，避免后台留下一条打不开的空绘图
    await prisma.drawing.delete({ where: { id: created.id } }).catch(() => undefined);
    throw error;
  }
}

/** 更新绘图：字段可选；带 svg 时重写资产，未带则保留旧图 */
export async function updateDrawing(id: string, input: DrawingUpdateInput, session: Session) {
  const existing = await prisma.drawing.findFirst({
    where: { id, deletedAt: null },
    select: { id: true, authorId: true, slug: true },
  });
  if (!existing) throw Errors.notFound('绘图');
  assertCanMutate(existing.authorId, session);

  const data: Prisma.DrawingUpdateInput = {};
  if (input.title !== undefined) data.title = input.title;
  if (input.status !== undefined) data.status = input.status;
  if (input.scene !== undefined) data.scene = input.scene as Prisma.InputJsonValue;
  if (input.slug !== undefined && input.slug !== existing.slug) {
    data.slug = await assertSlugAvailable(input.slug, slugExists, id);
  }

  if (input.svg !== undefined) {
    const assets = await saveAssets(id, input.svg, input.thumbnailBase64);
    data.svgPath = assets.svgPath;
    if (assets.thumbnailPath) data.thumbnailPath = assets.thumbnailPath;
  }

  return prisma.drawing.update({ where: { id }, data, select: LIST_SELECT });
}

/**
 * 删除绘图：软删除。
 *
 * 为什么是软删除而不是物理删除：文章正文里可能引用着这张图，
 * 硬删会让历史文章出现裂图且无法追溯；软删除后前台立刻 404，
 * 后台仍可在库里查回来（与文章的回收站口径一致）。
 */
export async function deleteDrawing(id: string, session: Session) {
  const existing = await prisma.drawing.findFirst({
    where: { id, deletedAt: null },
    select: { id: true, authorId: true },
  });
  if (!existing) throw Errors.notFound('绘图');
  assertCanMutate(existing.authorId, session);

  await prisma.drawing.update({ where: { id }, data: { deletedAt: new Date() } });
}

/* ------------------------------------------------------------------ */
/* 前台                                                                */
/* ------------------------------------------------------------------ */

export type PublicDrawing = {
  id: string;
  title: string;
  slug: string;
  svgPath: string | null;
  updatedAt: Date;
  author: { displayName: string };
};

/**
 * 前台取图：只有「已发布 + 未软删除」存在。
 * 草稿一律 404（不是 403）——否则等于告诉外界「这里有一张还没发布的图」。
 */
export async function getPublicDrawingBySlug(slug: string): Promise<PublicDrawing> {
  const drawing = await prisma.drawing.findFirst({
    where: { slug, status: 'published', deletedAt: null },
    select: {
      id: true,
      title: true,
      slug: true,
      svgPath: true,
      updatedAt: true,
      author: { select: { displayName: true } },
    },
  });
  if (!drawing) throw Errors.notFound('绘图');
  return drawing;
}

/** 前台可见绘图的批量查询：文章正文里的 ```excalidraw 引用用它确认是否可展示 */
export async function findPublishedDrawingsBySlugs(slugs: string[]): Promise<Map<string, PublicDrawing>> {
  const unique = Array.from(new Set(slugs.filter((slug) => slug.length > 0)));
  if (unique.length === 0) return new Map();

  const rows = await prisma.drawing.findMany({
    where: { slug: { in: unique }, status: 'published', deletedAt: null },
    select: {
      id: true,
      title: true,
      slug: true,
      svgPath: true,
      updatedAt: true,
      author: { select: { displayName: true } },
    },
  });
  return new Map(rows.map((row) => [row.slug, row]));
}
