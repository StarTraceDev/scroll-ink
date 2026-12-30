import { describe, expect, it } from 'vitest';
import {
  DRAWING_SCENE_MAX_BYTES,
  drawingCreateSchema,
  drawingUpdateSchema,
} from '@/server/drawing/schemas';

/**
 * 绘图接口入参 schema 的单测。
 *
 * 重点是三条容易出错、出错了又很难在页面上发现的规则：
 * 1. 场景体积超限必须被拒绝（任务要求「超大场景直接拒绝并提示」）；
 * 2. 更新接口不能带默认值——否则「只传 status=published」会被默认的 draft 覆盖，
 *    已发布的图会被打回草稿；
 * 3. 更新接口必须至少给一个字段，空对象不该悄悄成功。
 */

function sceneWithSize(bytes: number): Record<string, unknown> {
  // 用一段可控长度的字符串撑体积，避免测试里造几千个元素
  return {
    type: 'excalidraw',
    version: 2,
    elements: [
      {
        id: 'a',
        type: 'rectangle',
        x: 0,
        y: 0,
        width: 10,
        height: 10,
        // 填充到目标字节数
        customData: { padding: 'x'.repeat(Math.max(0, bytes)) },
      },
    ],
    appState: {},
    files: {},
  };
}

const baseSvg = '<svg xmlns="http://www.w3.org/2000/svg"><rect width="1" height="1"/></svg>';

describe('绘图入参 schema', () => {
  it('正常场景通过校验', () => {
    const parsed = drawingCreateSchema.safeParse({
      title: '架构图',
      scene: sceneWithSize(100),
      svg: baseSvg,
    });
    expect(parsed.success).toBe(true);
    // 新建缺省状态是草稿
    expect(parsed.success && parsed.data.status).toBe('draft');
  });

  it('场景体积超过 2MB 被拒绝并给出可读提示', () => {
    const parsed = drawingCreateSchema.safeParse({
      title: '超大画布',
      scene: sceneWithSize(DRAWING_SCENE_MAX_BYTES),
      svg: baseSvg,
    });
    expect(parsed.success).toBe(false);
    const messages = parsed.success ? [] : parsed.error.issues.map((issue) => issue.message);
    expect(messages.join(' ')).toContain('超过上限 2MB');
  });

  it('元素数量超过上限被拒绝', () => {
    const elements = Array.from({ length: 3001 }, (_, index) => ({ id: String(index), type: 'rectangle' }));
    const parsed = drawingCreateSchema.safeParse({
      title: '元素过多',
      scene: { elements },
      svg: baseSvg,
    });
    expect(parsed.success).toBe(false);
  });

  it('更新接口不注入默认状态', () => {
    const parsed = drawingUpdateSchema.safeParse({ status: 'published' });
    expect(parsed.success).toBe(true);
    // 只传 status 时，结果里不能凭空多出其他字段（尤其是带默认值的 status=draft）
    expect(parsed.success && parsed.data).toEqual({ status: 'published' });
  });

  it('更新接口拒绝空对象', () => {
    const parsed = drawingUpdateSchema.safeParse({});
    expect(parsed.success).toBe(false);
  });

  it('多余字段被 strict 拒绝', () => {
    const parsed = drawingCreateSchema.safeParse({
      title: '带多余字段',
      scene: sceneWithSize(10),
      svg: baseSvg,
      authorId: 'someone-else',
    });
    expect(parsed.success).toBe(false);
  });
});
