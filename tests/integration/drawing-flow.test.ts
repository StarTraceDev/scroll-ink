import fs from 'node:fs/promises';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { prisma } from '@/lib/prisma';
import type { DrawingSceneInput } from '@/server/drawing/schemas';
import { hashPassword } from '@/server/auth/password';
import type { Session } from '@/server/auth/session';
import { ApiError } from '@/server/http/errors';
import {
  createDrawing,
  deleteDrawing,
  findPublishedDrawingsBySlugs,
  getAdminDrawing,
  getPublicDrawingBySlug,
  updateDrawing,
} from '@/server/services/drawing.service';

/**
 * 绘图服务的集成测试（真实 PostgreSQL scroll_ink_test，不经过 HTTP）。
 *
 * 覆盖四条交付要求里能在服务层验证的部分：
 * 1. 新建时 SVG 落盘并被清洗（script / 事件属性被剥掉）；
 * 2. 草稿在前台一律 404，发布后才可见（这是「未发布 404」的落点）；
 * 3. author 角色不能动别人的绘图（403），admin 不限；
 * 4. 软删除后前台立即不可见。
 *
 * 为什么不在这一层测 HTTP 401：`cookies()` 依赖请求作用域，vitest 里直接调
 * Route Handler 拿不到上下文。鉴权链路由 `content-guard` 那套测试覆盖
 * （getSessionFromCookieHeader + assertCsrf），端到端 401 由真实接口实测承担。
 *
 * 隔离：数据带 `dr-<时间戳>` 前缀，afterAll 清理记录与落盘文件。
 */

const PREFIX = `dr-${Date.now().toString(36)}`;

const ADMIN: Session = { userId: '', role: 'admin', expiresAt: 0 };
const AUTHOR: Session = { userId: '', role: 'author', expiresAt: 0 };

const createdIds: string[] = [];

function svgFixture(): string {
  return [
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 100">',
    '<script>alert("xss")</script>',
    '<rect x="10" y="10" width="80" height="40" fill="#FCFBF9" onclick="alert(1)"/>',
    '<text x="20" y="80">架构图</text>',
    '</svg>',
  ].join('');
}

function sceneFixture(): DrawingSceneInput {
  return {
    type: 'excalidraw',
    version: 2,
    elements: [{ id: 'rect-1', type: 'rectangle', x: 10, y: 10, width: 80, height: 40 }],
    appState: { viewBackgroundColor: '#ffffff' },
    files: {},
  };
}

async function removeAssets(svgPath: string | null): Promise<void> {
  if (!svgPath) return;
  const absolute = path.join(process.cwd(), 'public', svgPath.replace(/^\/+/, ''));
  await fs.unlink(absolute).catch(() => undefined);
}

beforeAll(async () => {
  const passwordHash = await hashPassword('Drawing-Integration-2026');

  const admin = await prisma.user.create({
    data: { email: `${PREFIX}-admin@example.com`, passwordHash, displayName: '绘图测试管理员', role: 'admin' },
    select: { id: true },
  });
  ADMIN.userId = admin.id;

  const author = await prisma.user.create({
    data: { email: `${PREFIX}-author@example.com`, passwordHash, displayName: '绘图测试作者', role: 'author' },
    select: { id: true },
  });
  AUTHOR.userId = author.id;
});

afterAll(async () => {
  const rows = await prisma.drawing.findMany({ where: { title: { startsWith: PREFIX } }, select: { svgPath: true } });
  for (const row of rows) await removeAssets(row.svgPath);

  await prisma.drawing.deleteMany({ where: { id: { in: createdIds } } });
  await prisma.drawing.deleteMany({ where: { title: { startsWith: PREFIX } } });
  await prisma.user.deleteMany({ where: { email: { startsWith: PREFIX } } });
});

describe('绘图服务', () => {
  it('新建时清洗 SVG 并落盘', async () => {
    const created = await createDrawing(
      {
        title: `${PREFIX} 系统架构`,
        scene: sceneFixture(),
        svg: svgFixture(),
        status: 'draft',
      },
      ADMIN,
    );
    createdIds.push(created.id);

    expect(created.slug.startsWith(PREFIX)).toBe(true);
    expect(created.svgPath).toBeTruthy();

    const onDisk = await fs.readFile(path.join(process.cwd(), 'public', created.svgPath!.replace(/^\/+/, '')), 'utf8');
    expect(onDisk).not.toContain('<script');
    expect(onDisk).not.toContain('onclick');
    expect(onDisk).not.toContain('alert');
    // 正常图形必须保留，否则等于把图洗没了
    expect(onDisk).toContain('<rect');
    expect(onDisk).toContain('架构图');
  });

  it('草稿在前台一律 404，发布后才可见', async () => {
    const created = await createDrawing(
      {
        title: `${PREFIX} 未发布图`,
        scene: sceneFixture(),
        svg: svgFixture(),
        status: 'draft',
      },
      ADMIN,
    );
    createdIds.push(created.id);

    await expect(getPublicDrawingBySlug(created.slug)).rejects.toMatchObject({ code: 'NOT_FOUND' });
    // 批量查询同样不能返回草稿（文章正文引用时用它判断是否可展示）
    const map = await findPublishedDrawingsBySlugs([created.slug]);
    expect(map.size).toBe(0);

    await updateDrawing(created.id, { status: 'published' }, ADMIN);

    const visible = await getPublicDrawingBySlug(created.slug);
    expect(visible.id).toBe(created.id);

    const publishedMap = await findPublishedDrawingsBySlugs([created.slug]);
    expect(publishedMap.get(created.slug)?.id).toBe(created.id);
  });

  it('author 不能修改或删除别人的绘图', async () => {
    const created = await createDrawing(
      {
        title: `${PREFIX} 归属校验`,
        scene: sceneFixture(),
        svg: svgFixture(),
        status: 'draft',
      },
      ADMIN,
    );
    createdIds.push(created.id);

    await expect(getAdminDrawing(created.id, AUTHOR)).rejects.toBeInstanceOf(ApiError);
    await expect(updateDrawing(created.id, { title: '被篡改' }, AUTHOR)).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });
    await expect(deleteDrawing(created.id, AUTHOR)).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });

  it('软删除后前台立即不可见', async () => {
    const created = await createDrawing(
      {
        title: `${PREFIX} 删除用例`,
        scene: sceneFixture(),
        svg: svgFixture(),
        status: 'published',
      },
      ADMIN,
    );
    createdIds.push(created.id);

    await expect(getPublicDrawingBySlug(created.slug)).resolves.toMatchObject({ id: created.id });
    await deleteDrawing(created.id, ADMIN);
    await expect(getPublicDrawingBySlug(created.slug)).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('更新场景时保留原 slug，只改内容', async () => {
    const created = await createDrawing(
      {
        title: `${PREFIX} 再次编辑`,
        scene: sceneFixture(),
        svg: svgFixture(),
        status: 'draft',
      },
      ADMIN,
    );
    createdIds.push(created.id);

    const updated = await updateDrawing(
      created.id,
      { title: `${PREFIX} 再次编辑（改标题）`, scene: sceneFixture() },
      ADMIN,
    );
    expect(updated.slug).toBe(created.slug);
    expect(updated.title).toContain('改标题');

    // 场景确实写回了库，刷新编辑器才能看到上次的画布
    const reloaded = await getAdminDrawing(created.id, ADMIN);
    expect(reloaded.scene).toMatchObject({ type: 'excalidraw' });
  });
});
