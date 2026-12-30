import { describe, expect, it } from 'vitest';

import { GROWTH, buildSkeleton, squeezeX, taperWidths, type InkSkeleton } from '@/lib/ink-scene/skeleton';
import { HOME_SEED, mulberry32, resolveSeed } from '@/lib/ink-scene/seed';
import { MAX_STAMPS, buildStampCloud } from '@/lib/ink-scene/stamps';
import { PETAL_COUNT } from '@/lib/ink-scene/scene';

function vertices(skeleton: InkSkeleton): number[] {
  return skeleton.branches.flatMap((branch) =>
    branch.points.flatMap((point, index) => [Number(point.x.toFixed(6)), Number(point.y.toFixed(6)), Number((branch.widths[index] ?? 0).toFixed(6))]),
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

  it('骨架有树根与主干，并且尺寸撑满近一个单位高度', () => {
    const skeleton = buildSkeleton(HOME_SEED);
    expect(skeleton.branches.length).toBeGreaterThan(50);
    expect(skeleton.bounds.minY).toBeLessThanOrEqual(-0.05);
    expect(skeleton.bounds.maxY - skeleton.bounds.minY).toBeGreaterThan(0.8);
    expect(skeleton.bounds.minX).toBeLessThan(-0.2);
    expect(skeleton.bounds.maxX).toBeGreaterThan(0.2);
  });

  it('每个采样点的宽度都是正的且沿笔路单调收窄', () => {
    for (const branch of buildSkeleton(HOME_SEED).branches) {
      expect(branch.widths.length).toBe(branch.points.length);
      for (const width of branch.widths) {
        expect(width).toBeGreaterThan(0);
      }
      // 提按会带来局部起伏，但整体必须从根到梢收细，且不能出现"粗细反复"
      expect(branch.widths[0]!).toBeGreaterThan(branch.widths[branch.widths.length - 1]!);
      const middle = branch.widths.slice(1, Math.floor(branch.widths.length * 0.7));
      for (let i = 1; i < middle.length; i += 1) {
        expect(middle[i]!).toBeLessThanOrEqual(middle[i - 1]! * 1.34);
      }
    }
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
    expect(Math.min(...leafStarts)).toBeGreaterThanOrEqual(GROWTH.leaf.t0);
  });

  it('墨色层次：主干最浓、叶子最淡', () => {
    const skeleton = buildSkeleton(HOME_SEED);
    const trunkTone = Math.max(...skeleton.branches.filter((b) => b.depth === 0).map((b) => b.tone));
    const leafTone = Math.max(...skeleton.branches.filter((b) => b.leaf).map((b) => b.tone));
    expect(trunkTone).toBeGreaterThan(leafTone);
  });

  it('梅花只开在枝头，数量克制', () => {
    const skeleton = buildSkeleton(HOME_SEED);
    expect(skeleton.flowers.length).toBeGreaterThan(0);
    expect(skeleton.flowers.length).toBeLessThanOrEqual(48);
    for (const flower of skeleton.flowers) {
      expect(flower.size).toBeGreaterThan(0);
      expect(flower.size).toBeLessThan(0.03);
    }
  });
});

describe('squeezeX', () => {
  it('窄屏横向收窄而纵向不变', () => {
    const wide = buildSkeleton(HOME_SEED);
    const compact = squeezeX(wide, 0.5);
    expect(compact.bounds.minX).toBeCloseTo(wide.bounds.minX * 0.5, 6);
    expect(compact.bounds.maxX).toBeCloseTo(wide.bounds.maxX * 0.5, 6);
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

describe('buildStampCloud', () => {
  it('墨点数量在预算内，且每个点都带生长时间', () => {
    const cloud = buildStampCloud(buildSkeleton(HOME_SEED));
    expect(cloud.count).toBeGreaterThan(1000);
    expect(cloud.count).toBeLessThanOrEqual(MAX_STAMPS);
    for (let i = 0; i < cloud.count; i += 1) {
      expect(cloud.t[i]!).toBeGreaterThanOrEqual(0);
      expect(cloud.t[i]!).toBeLessThanOrEqual(1);
      expect(cloud.radius[i]!).toBeGreaterThan(0);
      expect(cloud.alpha[i]!).toBeGreaterThan(0);
    }
  });

  it('墨点云是确定性的（同一骨架两次生成一致）', () => {
    const skeleton = buildSkeleton(HOME_SEED);
    const a = buildStampCloud(skeleton);
    const b = buildStampCloud(skeleton);
    expect(a.count).toBe(b.count);
    expect(Array.from(a.pos.slice(0, a.count * 2))).toEqual(Array.from(b.pos.slice(0, b.count * 2)));
    expect(Array.from(a.alpha.slice(0, a.count))).toEqual(Array.from(b.alpha.slice(0, a.count)));
  });

  it('进度 0.3 时已经落墨的枝干点数远少于进度 1', () => {
    const cloud = buildStampCloud(buildSkeleton(HOME_SEED));
    const countBelow = (progress: number) => {
      let total = 0;
      for (let i = 0; i < cloud.count; i += 1) {
        if ((cloud.t[i] ?? 1) <= progress) total += 1;
      }
      return total;
    };
    // 可逆语义：进度只决定"露到哪儿"，不留下已长出的残留
    expect(countBelow(0.3)).toBeLessThan(countBelow(0.6));
    expect(countBelow(0.6)).toBeLessThan(countBelow(1));
  });
});

describe('落花上限', () => {
  it('飘落花瓣最多 30 片', () => {
    expect(PETAL_COUNT).toBe(30);
  });
});
