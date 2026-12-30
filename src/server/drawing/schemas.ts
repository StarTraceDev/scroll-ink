import { z } from 'zod';
import { isValidSlug, SLUG_MAX_LENGTH } from '@/server/content/slug';

/**
 * 绘图的请求参数 schema（Zod）。
 *
 * 体积上限是这一层的重点（任务要求「超大场景直接拒绝并提示」）：
 * 一张画布的场景 JSON 正常在几十 KB 以内，包含大量图片（data URI）时才可能到几 MB。
 * 不设上限的后果不是磁盘慢，而是「一次 POST 把 Node 进程的内存和 Prisma 的 JSONB 写放大吃满」。
 * 这里用字节数（而不是字符数）判定，因为中文与 base64 的字符数不等于落盘体积。
 */

/** 场景 JSON 上限 2MB：足够放下几十张内嵌图片，超过基本是误操作或恶意上传 */
export const DRAWING_SCENE_MAX_BYTES = 2 * 1024 * 1024;
/** 导出 SVG 上限 1MB：矢量图超过这个体量说明元素数量失控 */
export const DRAWING_SVG_MAX_BYTES = 1024 * 1024;
/** 缩略图（PNG base64）上限 2MB */
export const DRAWING_THUMBNAIL_MAX_BYTES = 2 * 1024 * 1024;
/** 单张画布的元素数量上限：防御「无限元素」型 payload */
export const DRAWING_MAX_ELEMENTS = 3000;

/** 手工 slug：与文章同一套规则（复用 slug 工具，避免两处格式定义漂移） */
const manualSlug = z
  .string()
  .trim()
  .min(1, 'slug 不能为空')
  .max(SLUG_MAX_LENGTH, `slug 不能超过 ${SLUG_MAX_LENGTH} 个字符`)
  .refine(isValidSlug, 'slug 只能包含中文、小写字母、数字与单个短横线，且不能与站内路由冲突');

/**
 * Excalidraw 场景。
 *
 * 刻意用 passthrough 而不是 strict：场景由 `@excalidraw/excalidraw` 序列化产生，
 * 版本升级会新增字段（source、files 等）。strict 会让「升级一次编辑器就保存失败」，
 * 而这里真正需要守住的是「elements 是数组、体积可控」，不是字段穷举。
 */
export const drawingSceneSchema = z
  .object({
    type: z.string().max(40).optional(),
    version: z.number().int().nonnegative().max(1000).optional(),
    elements: z.array(z.record(z.string(), z.unknown())).max(DRAWING_MAX_ELEMENTS, '画布元素过多'),
    appState: z.record(z.string(), z.unknown()).optional(),
    files: z.record(z.string(), z.unknown()).optional(),
  })
  .passthrough();

export type DrawingScene = z.infer<typeof drawingSceneSchema>;
export type DrawingSceneInput = z.input<typeof drawingSceneSchema>;

/** 场景体积的字节数校验（Zod 只能看结构，体积要单独算） */
function assertSceneSize(value: unknown, ctx: z.RefinementCtx): void {
  const bytes = Buffer.byteLength(JSON.stringify(value ?? null), 'utf8');
  if (bytes > DRAWING_SCENE_MAX_BYTES) {
    ctx.addIssue({
      code: 'custom',
      path: ['scene'],
      message: `画布数据 ${(bytes / 1024 / 1024).toFixed(1)}MB 超过上限 2MB，请删掉部分元素或内嵌图片后重试`,
    });
  }
}

/**
 * 字段定义（不含 refine）。
 *
 * 为什么要拆成「字段对象 + 各自的 refine」而不是直接 `.partial()`：
 * Zod 4 不允许对带 refinement 的对象做 `partial()`，
 * 而更新接口又必须是全字段可选（列表上点「发布」只传 status），
 * 所以基础字段对象保持「干净」，refine 加在各自导出的 schema 上。
 */
const drawingFields = z.object({
  title: z.string().trim().min(1, '标题不能为空').max(120, '标题不能超过 120 个字符'),
  slug: manualSlug.optional(),
  scene: drawingSceneSchema,
  /** 客户端 `exportToSvg` 的产物；服务端会再清洗一次后才落盘 */
  svg: z.string().min(1, '缺少导出 SVG').max(DRAWING_SVG_MAX_BYTES, 'SVG 体积超过上限'),
  /** 客户端 `exportToBlob` 的 PNG base64（不含 data: 前缀） */
  thumbnailBase64: z.string().max(DRAWING_THUMBNAIL_MAX_BYTES, '缩略图体积超过上限').optional(),
  status: z.enum(['draft', 'published']),
});

/** 新建绘图：状态缺省草稿。默认值只加在 create 上——update 带默认值会把已发布的图打回草稿 */
export const drawingCreateSchema = drawingFields
  .extend({ status: z.enum(['draft', 'published']).default('draft') })
  .strict()
  .superRefine((value, ctx) => {
    assertSceneSize(value.scene, ctx);
  });

export type DrawingCreateInput = z.infer<typeof drawingCreateSchema>;

/**
 * 更新绘图：字段全部可选，但至少给一个。
 * 为什么允许「只改状态」：后台列表上的发布 / 撤回只需要传 status，
 * 强制带上整份场景会让每次发布都上传一次几 MB 的 JSON。
 */
export const drawingUpdateSchema = drawingFields
  .partial()
  .strict()
  .superRefine((value, ctx) => {
    if (Object.keys(value).length === 0) {
      ctx.addIssue({ code: 'custom', path: [], message: '至少需要修改一个字段' });
    }
    if (value.scene !== undefined) {
      assertSceneSize(value.scene, ctx);
    }
  });

export type DrawingUpdateInput = z.infer<typeof drawingUpdateSchema>;

/** 列表查询：状态过滤 + 关键词（后台搜索画布标题） */
export const adminDrawingListQuerySchema = z
  .object({
    status: z.enum(['draft', 'published', 'all']).default('all'),
    q: z.string().trim().max(100).optional(),
  })
  .strip();

export type AdminDrawingListQuery = z.infer<typeof adminDrawingListQuerySchema>;
