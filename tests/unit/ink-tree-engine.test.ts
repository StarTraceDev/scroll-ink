import { describe, expect, it } from 'vitest';
import {
  createTree,
  extendToward,
  snapshotTree,
  updateTree,
  type Tree,
} from '@/lib/ink-tree/engine';

const W = 1200;
const H = 800;

/** 让所有枝条都长完，模拟「用户停手之后」的状态 */
function settle(tree: Tree, times = 200): void {
  for (let i = 0; i < times; i++) updateTree(tree, 0.05, null);
}

/** 指针朝某个方向连划若干次 */
function stroke(tree: Tree, x: number, y: number, times: number, steps = 1): void {
  for (let i = 0; i < times; i++) {
    extendToward(tree, x, y, steps);
    settle(tree, 6);
  }
}

describe('createTree', () => {
  it('同一颗种子长出完全相同的树', () => {
    const a = createTree(20261230, W, H);
    const b = createTree(20261230, W, H);
    expect(a.segments.length).toBe(b.segments.length);
    expect(a.root?.x1).toBeCloseTo(b.root?.x1 ?? NaN, 6);
    expect(a.root?.y1).toBeCloseTo(b.root?.y1 ?? NaN, 6);
  });

  it('不同种子长出不同的主干', () => {
    const a = createTree(1, W, H);
    const b = createTree(999, W, H);
    expect(a.root?.x1).not.toBeCloseTo(b.root?.x1 ?? NaN, 6);
  });

  it('初始只有一截根桩，树冠不预生成', () => {
    const tree = createTree(7, W, H);
    expect(tree.segments).toHaveLength(1);
    expect(tree.tips).toHaveLength(1);
    expect(tree.root?.tier).toBe(0);
  });

  it('树根落在底部附近，主干宽度随画布给出合理量级', () => {
    const tree = createTree(7, W, H);
    expect(tree.originY).toBeGreaterThan(H * 0.85);
    expect(tree.root?.w0).toBeGreaterThan(4);
    expect(tree.root?.w0).toBeLessThan(20);
  });
});

describe('extendToward', () => {
  it('指针靠近根部时开始长出枝条', () => {
    const tree = createTree(42, W, H);
    settle(tree);
    const before = tree.segments.length;
    stroke(tree, tree.originX + 40, tree.originY - 260, 6);
    expect(tree.segments.length).toBeGreaterThan(before);
  });

  it('指针远在感知半径之外时不生长', () => {
    const tree = createTree(42, W, H);
    settle(tree);
    const before = tree.segments.length;
    // reach 默认 340，这里给到 5 倍距离之外
    stroke(tree, tree.originX + 2000, tree.originY - 2000, 6);
    expect(tree.segments.length).toBe(before);
  });

  it('生长朝向指针一侧，而不是反向', () => {
    const tree = createTree(5, W, H);
    settle(tree);
    const startX = tree.root?.x1 ?? 0;
    // 指针放在右上方
    stroke(tree, tree.originX + 220, tree.originY - 240, 8);
    const tips = tree.tips.map((t) => t.x1);
    const avg = tips.reduce((a, b) => a + b, 0) / tips.length;
    expect(avg).toBeGreaterThan(startX);
  });

  it('分叉代数不会超出 maxTier', () => {
    const tree = createTree(11, W, H, { maxTier: 3 });
    settle(tree);
    // 反复在树冠里绕，逼出尽可能多的分叉
    for (let i = 0; i < 40; i++) {
      const angle = (i / 40) * Math.PI * 2;
      extendToward(
        tree,
        tree.originX + Math.cos(angle) * 180,
        tree.originY - 220 + Math.sin(angle) * 160,
        2,
      );
      settle(tree, 4);
    }
    const deepest = Math.max(...tree.segments.map((s) => s.tier));
    expect(deepest).toBeLessThanOrEqual(3);
  });

  it('活跃枝头数量受上限约束，不会无限膨胀', () => {
    const tree = createTree(3, W, H, { maxTips: 10 });
    settle(tree);
    for (let i = 0; i < 60; i++) {
      const angle = i * 0.7;
      extendToward(
        tree,
        tree.originX + Math.cos(angle) * 200,
        tree.originY - 200 + Math.sin(angle) * 180,
        2,
      );
      settle(tree, 3);
    }
    expect(tree.tips.length).toBeLessThanOrEqual(10);
  });

  it('同一位置反复延伸不会卡住（连续划动必须每次都能出枝）', () => {
    const tree = createTree(17, W, H);
    settle(tree);
    const target = { x: tree.originX + 90, y: tree.originY - 200 };
    const counts: number[] = [];
    for (let i = 0; i < 5; i++) {
      extendToward(tree, target.x, target.y, 1);
      counts.push(tree.segments.length);
      // 刻意不做 settle：模拟手很快、上一段还没画完就继续划
    }
    for (let i = 1; i < counts.length; i++) {
      expect(counts[i]).toBeGreaterThan(counts[i - 1] ?? 0);
    }
  });
});

describe('updateTree', () => {
  it('生长进度最终收敛到 1', () => {
    const tree = createTree(8, W, H);
    settle(tree);
    for (const seg of tree.segments) expect(seg.grow).toBeCloseTo(1, 5);
  });

  it('指针靠近枝头时花才张开，移开后收回', () => {
    const tree = createTree(23, W, H);
    settle(tree);
    // 在树冠里来回划，逼出挂花的枝头
    for (let i = 0; i < 40 && snapshotTree(tree).buds === 0; i++) {
      const angle = i * 0.6;
      extendToward(
        tree,
        tree.originX + Math.cos(angle) * 200,
        tree.originY - 220 + Math.sin(angle) * 170,
        2,
      );
      settle(tree, 4);
    }
    expect(snapshotTree(tree).buds).toBeGreaterThan(0);

    const budSeg = tree.segments.find((s) => s.buds.length > 0);
    const bud = budSeg?.buds[0];
    expect(bud).toBeDefined();
    if (!budSeg || !bud) return;

    const bx = budSeg.x0 + (budSeg.x1 - budSeg.x0) * bud.t;
    const by = budSeg.y0 + (budSeg.y1 - budSeg.y0) * bud.t;

    // 指针压到花上：张开
    for (let i = 0; i < 40; i++) updateTree(tree, 0.05, { x: bx, y: by });
    expect(bud.open).toBeGreaterThan(0.6);

    // 指针移开：收回
    for (let i = 0; i < 200; i++) updateTree(tree, 0.05, { x: bx + 2000, y: by });
    expect(bud.open).toBeLessThan(0.3);
  });
});

describe('snapshotTree', () => {
  it('统计与树本身一致', () => {
    const tree = createTree(31, W, H);
    settle(tree);
    const snap = snapshotTree(tree);
    expect(snap.segments).toBe(tree.segments.length);
    expect(snap.tips).toBe(tree.tips.length);
    expect(snap.maxTier).toBe(Math.max(...tree.segments.map((s) => s.tier)));
  });
});
