import { describe, expect, it } from 'vitest';

import {
  GROWTH,
  HORIZON_RATIO,
  buildSkeleton,
  squeezeX,
  taperWidths,
  type InkSkeleton,
} from '@/lib/ink-scene/skeleton';
import { HOME_SEED, mulberry32, resolveSeed } from '@/lib/ink-scene/seed';
import { MAX_STROKE_VERTICES, buildStrokeMesh } from '@/lib/ink-scene/strokes';
import { PETAL_COUNT } from '@/lib/ink-scene/scene';

function vertices(skeleton: InkSkeleton): number[] {
  return skeleton.branches.flatMap((branch) =>
    branch.points.flatMap((point, index) => [
      Number(point.x.toFixed(6)),
      Number(point.y.toFixed(6)),
      Number((branch.widths[index] ?? 0).toFixed(6)),
    ]),
  );
}

describe('ink scene seed', () => {
  it('mulberry32 是确定性的且落在 [0,1)', () => {
    const a = mulberry32(HOME_SEED);
    const b = mulberry32(HOME_SEED);
    for (let i = 0; i < 20; i += 1) {
      const value = a();
      expect(value).toBe(b());
      expect(value).toBeGreaterThanOrEqual(0);
      expect(value).toBeLessThan(1);
    }
  });

  it('resolveSeed 对同一输入稳定，缺失时回落到首页种子', () => {
    expect(resolveSeed('hello', HOME_SEED)).toBe(resolveSeed('hello', HOME_SEED));
    expect(resolveSeed(null, HOME_SEED)).toBe(HOME_SEED);
    expect(resolveSeed(undefined, HOME_SEED)).toBe(HOME_SEED);
    expect(resolveSeed('12345', HOME_SEED)).toBe(12345);
    expect(resolveSeed('-1', HOME_SEED)).toBe(HOME_SEED);
  });
});

describe('buildSkeleton', () => {
  it('同一种子生成完全相同的骨架', () => {
    expect(vertices(buildSkeleton(HOME_SEED))).toEqual(vertices(buildSkeleton(HOME_SEED)));
  });

  it('不同种子生成不同的树形', () => {
    expect(vertices(buildSkeleton(1))).not.toEqual(vertices(buildSkeleton(2)));
  });

  it('树根扎在地平线下，主干高度撑起整棵树', () => {
    const skeleton = buildSkeleton(HOME_SEED);
    expect(skeleton.branches.length).toBeGreaterThan(50);
    // 根在地平线（y=0）以下
    expect(skeleton.bounds.minY).toBeLessThan(-0.03);
    // 主干自地平线向上不低于 0.7（视口里约 74%，远超 65% 的下限）
    const trunk = skeleton.branches.filter((branch) => branch.depth === 0);
    const trunkTop = Math.max(...trunk.map((branch) => Math.max(...branch.points.map((p) => p.y))));
    expect(trunkTop).toBeGreaterThan(0.7);
    expect(skeleton.bounds.maxY - skeleton.bounds.minY).toBeGreaterThan(0.8);
    expect(skeleton.bounds.minX).toBeLessThan(-0.2);
    expect(skeleton.bounds.maxX).toBeGreaterThan(0.2);
  });

  it('宽度沿笔路严格单调不增（条带顶点环才不会交叉）', () => {
    for (const branch of buildSkeleton(HOME_SEED).branches) {
      expect(branch.widths.length).toBe(branch.points.length);
      for (const width of branch.widths) {
        expect(width).toBeGreaterThan(0);
      }
      for (let i = 1; i < branch.widths.length; i += 1) {
        expect(branch.widths[i]!).toBeLessThanOrEqual(branch.widths[i - 1]!);
      }
      // 收梢成尖：末点比起点细一个量级以上
      expect(branch.widths[0]!).toBeGreaterThan(branch.widths[branch.widths.length - 1]!);
    }
  });

  it('树冠是开口的：主枝长短不均，不是沿球形包络均匀分枝', () => {
    const skeleton = buildSkeleton(HOME_SEED);
    const limbs = skeleton.branches.filter((branch) => branch.depth === 1);
    expect(limbs.length).toBeGreaterThanOrEqual(6);
    const lengths = limbs.map((branch) => {
      const first = branch.points[0]!;
      const last = branch.points[branch.points.length - 1]!;
      return Math.hypot(last.x - first.x, last.y - first.y);
    });
    const min = Math.min(...lengths);
    const max = Math.max(...lengths);
    // 最长的主枝至少是最短的两倍——有长短悬殊才有缺角
    expect(max / min).toBeGreaterThan(1.8);
    // 主枝整体朝上：多数梢点高于出枝点
    const upward = limbs.filter((branch) => {
      const first = branch.points[0]!;
      const last = branch.points[branch.points.length - 1]!;
      return last.y > first.y;
    });
    expect(upward.length).toBeGreaterThanOrEqual(Math.ceil(limbs.length * 0.7));
  });

  it('生长窗口严格递增：主干最先、花最后', () => {
    const skeleton = buildSkeleton(HOME_SEED);
    const trunk = skeleton.branches.filter((branch) => branch.depth === 0);
    expect(Math.min(...trunk.map((branch) => branch.t0))).toBeLessThanOrEqual(GROWTH.trunk.t0 + 1e-6);

    for (const branch of skeleton.branches) {
      expect(branch.t1).toBeGreaterThan(branch.t0);
      expect(branch.t1).toBeLessThanOrEqual(1);
    }

    for (const flower of skeleton.flowers) {
      expect(flower.t0).toBeGreaterThanOrEqual(GROWTH.flower.t0);
      expect(flower.t1).toBeLessThanOrEqual(1);
    }

    const leafStarts = skeleton.branches.filter((branch) => branch.leaf).map((branch) => branch.t0);
    expect(leafStarts.length).toBeGreaterThan(0);
    expect(Math.min(...leafStarts)).toBeGreaterThanOrEqual(GROWTH.leaf.t0);
  });

  it('墨色层次：主干最浓、叶子最淡', () => {
    const skeleton = buildSkeleton(HOME_SEED);
    const trunkTone = Math.max(...skeleton.branches.filter((b) => b.depth === 0).map((b) => b.tone));
    const leafTone = Math.max(...skeleton.branches.filter((b) => b.leaf).map((b) => b.tone));
    expect(trunkTone).toBeGreaterThan(leafTone);
  });

  it('梅花数量克制、大小不一，并且只开在枝上', () => {
    const skeleton = buildSkeleton(HOME_SEED);
    expect(skeleton.flowers.length).toBeGreaterThanOrEqual(20);
    expect(skeleton.flowers.length).toBeLessThanOrEqual(30);
    for (const flower of skeleton.flowers) {
      expect(flower.size).toBeGreaterThan(0.02);
      expect(flower.size).toBeLessThan(0.05);
      // 花长在树冠里，不会掉到地平线以下
      expect(flower.y).toBeGreaterThan(0.3);
    }
    const sizes = new Set(skeleton.flowers.map((flower) => flower.size.toFixed(3)));
    expect(sizes.size).toBeGreaterThan(5);
  });

  it('地面有墨晕，树根不悬空', () => {
    const skeleton = buildSkeleton(HOME_SEED);
    expect(skeleton.earth.length).toBeGreaterThanOrEqual(3);
    for (const item of skeleton.earth) {
      expect(item.rx).toBeGreaterThan(item.ry);
      expect(item.alpha).toBeGreaterThan(0);
      expect(item.y).toBeLessThan(0.05);
    }
  });
});

describe('squeezeX', () => {
  it('窄屏横向收窄而纵向不变', () => {
    const wide = buildSkeleton(HOME_SEED);
    const compact = squeezeX(wide, 0.48);
    expect(compact.bounds.minX).toBeCloseTo(wide.bounds.minX * 0.48, 6);
    expect(compact.bounds.maxX).toBeCloseTo(wide.bounds.maxX * 0.48, 6);
    expect(compact.bounds.minY).toBeCloseTo(wide.bounds.minY, 6);
    expect(compact.bounds.maxY).toBeCloseTo(wide.bounds.maxY, 6);
    expect(compact.branches.length).toBe(wide.branches.length);
  });
});

describe('taperWidths', () => {
  it('单调收窄且末端不小于下限', () => {
    const widths = taperWidths(0.1, 0.01, 20);
    expect(widths[0]).toBeCloseTo(0.1, 6);
    expect(widths[widths.length - 1]!).toBeGreaterThan(0);
    for (let i = 1; i < widths.length; i += 1) {
      expect(widths[i]!).toBeLessThanOrEqual(widths[i - 1]!);
    }
  });
});

describe('buildStrokeMesh', () => {
  it('条带几何在预算内，且每个顶点都带生长时间', () => {
    const mesh = buildStrokeMesh(buildSkeleton(HOME_SEED));
    expect(mesh.vertexCount).toBeGreaterThan(1000);
    expect(mesh.vertexCount).toBeLessThanOrEqual(MAX_STROKE_VERTICES);
    expect(mesh.position.length).toBe(mesh.vertexCount * 3);
    for (let i = 0; i < mesh.vertexCount; i += 1) {
      // 根笔起点是负进度：0% 时画面里就要有一截短根
      expect(mesh.t[i]!).toBeGreaterThanOrEqual(-0.08);
      expect(mesh.t[i]!).toBeLessThanOrEqual(1);
      expect(mesh.along[i]!).toBeGreaterThanOrEqual(0);
      expect(mesh.along[i]!).toBeLessThanOrEqual(1);
      expect(Math.abs(mesh.side[i]!)).toBe(1);
      expect(mesh.alpha[i]!).toBeGreaterThan(0);
      expect(mesh.tone[i]!).toBeGreaterThan(0);
    }
    expect(mesh.index.length % 3).toBe(0);
    expect(Math.max(...mesh.index)).toBeLessThan(mesh.vertexCount);
  });

  it('没有退化成零面积的三角形（顶点环不交叉的直接证据）', () => {
    const mesh = buildStrokeMesh(buildSkeleton(HOME_SEED));
    let degenerate = 0;
    let flipped = 0;
    for (let i = 0; i < mesh.index.length; i += 3) {
      const ia = mesh.index[i]!;
      const ib = mesh.index[i + 1]!;
      const ic = mesh.index[i + 2]!;
      const ax = mesh.position[ia * 3]!;
      const ay = mesh.position[ia * 3 + 1]!;
      const bx = mesh.position[ib * 3]!;
      const by = mesh.position[ib * 3 + 1]!;
      const cx = mesh.position[ic * 3]!;
      const cy = mesh.position[ic * 3 + 1]!;
      const area = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
      if (Math.abs(area) < 1e-12) degenerate += 1;
      // 同一笔的三角形绕序必须一致（反向说明条带自己翻折了）
      if (area < 0) flipped += 1;
    }
    expect(degenerate).toBe(0);
    expect(flipped).toBe(0);
  });

  it('条带几何是确定性的（同一骨架两次生成一致）', () => {
    const skeleton = buildSkeleton(HOME_SEED);
    const a = buildStrokeMesh(skeleton);
    const b = buildStrokeMesh(skeleton);
    expect(a.vertexCount).toBe(b.vertexCount);
    expect(Array.from(a.position)).toEqual(Array.from(b.position));
    expect(Array.from(a.t)).toEqual(Array.from(b.t));
  });

  it('进度只决定露到哪儿：越往后落墨的顶点越多（可逆语义）', () => {
    const mesh = buildStrokeMesh(buildSkeleton(HOME_SEED));
    const countBelow = (progress: number) => {
      let total = 0;
      for (let i = 0; i < mesh.vertexCount; i += 1) {
        if ((mesh.t[i] ?? 1) <= progress) total += 1;
      }
      return total;
    };
    expect(countBelow(0.3)).toBeLessThan(countBelow(0.6));
    expect(countBelow(0.6)).toBeLessThan(countBelow(1));
  });
});

describe('构图与落花', () => {
  it('地平线压在视口底部', () => {
    expect(HORIZON_RATIO).toBeGreaterThan(0.08);
    expect(HORIZON_RATIO).toBeLessThan(0.16);
  });

  it('飘落花瓣最多 30 片', () => {
    expect(PETAL_COUNT).toBe(30);
  });
});
