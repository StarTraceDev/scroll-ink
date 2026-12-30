import fs from 'node:fs/promises';
import path from 'node:path';
import { getPublicDrawingBySlug } from '@/server/services/drawing.service';
import { isUsableSvg, sanitizeSvg } from '@/server/drawing/svg-sanitize';
import { ApiError, Errors } from '@/server/http/errors';

/**
 * 前台只读出图：`/drawings/[slug]/svg`。
 *
 * 为什么不用直接暴露 `public/uploads/drawings/*.svg`：
 * 静态文件没有「发布状态」的概念——草稿一旦被猜到文件名就永久可访问。
 * 走 Route Handler 后，每次出图都先查库确认 `status = published` 且未删除，
 * 未发布直接 404，这是任务里「未发布的绘图在前台 404」的落点。
 *
 * 二次清洗（落盘时已清洗过一次）不是多余：
 * 磁盘上的文件可能被手工替换、或将来某次改动把未清洗的内容写进去；
 * 出图前再跑一遍白名单，是「最后一道闸」的位置，代价只是一次字符串扫描。
 *
 * 响应头里的 CSP 是第三层防护：即使清洗漏了某个构造，`default-src 'none'`
 * 也让 SVG 里的任何外部请求与脚本失效（独立打开该地址时同样生效）。
 */

const SVG_CONTENT_TYPE = 'image/svg+xml; charset=utf-8';

/** 从库里的公开路径还原到磁盘绝对路径（只接受 public 下的路径） */
function resolveAssetPath(publicPath: string): string | null {
  const relative = publicPath.replace(/^\/+/, '');
  if (!relative.startsWith('uploads/')) return null;
  return path.join(process.cwd(), 'public', relative);
}

export async function GET(_request: Request, context: { params: Promise<{ slug: string }> }) {
  const { slug } = await context.params;

  let drawing: Awaited<ReturnType<typeof getPublicDrawingBySlug>>;
  try {
    drawing = await getPublicDrawingBySlug(slug);
  } catch (error) {
    if (error instanceof ApiError && error.code === 'NOT_FOUND') {
      return new Response('绘图不存在或未发布', { status: 404, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
    }
    throw error;
  }

  if (!drawing.svgPath) {
    throw Errors.notFound('绘图文件');
  }

  const filePath = resolveAssetPath(drawing.svgPath);
  if (!filePath) {
    throw Errors.notFound('绘图文件');
  }

  let raw: string;
  try {
    raw = await fs.readFile(filePath, 'utf8');
  } catch {
    throw Errors.notFound('绘图文件');
  }

  const svg = sanitizeSvg(raw);
  if (!isUsableSvg(svg)) {
    throw Errors.notFound('绘图文件');
  }

  return new Response(svg, {
    headers: {
      'Content-Type': SVG_CONTENT_TYPE,
      // 图片可能被公众号 / 知乎抓走，允许公共缓存；改图后 5 分钟内自然过期
      'Cache-Control': 'public, max-age=300',
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; img-src data:",
    },
  });
}
