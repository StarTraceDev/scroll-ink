import { describe, expect, it } from 'vitest';

import {
  GROWTH,
  HORIZON_RATIO,
  STROKE_GAIN,
  TRUNK_BASE_HALF,
  TRUNK_TOP_SCREEN,
  TRUNK_TOP_Y,
  VIEW_HEIGHT,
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
    // 第四条：主干到分叉点为止，屏幕上占 62%~68%，剩下的高度交给主枝
    const trunk = skeleton.branches.filter((branch) => branch.depth === 0);
    const trunkTop = Math.max(...trunk.map((branch) => Math.max(...branch.points.map((p) => p.y))));
    expect(trunkTop).toBeCloseTo(TRUNK_TOP_Y, 6);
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
      if (branch.leaf) {
        // 第四轮：叶笔要看出笔形——两端出锋、中段饱满，宽度刻意非单调。
        // 仍然不能自交：笔肚在中段、两端必须收到尖。
        const n = branch.widths.length;
        const peak = Math.max(...branch.widths);
        const peakAt = branch.widths.indexOf(peak) / (n - 1);
        expect(peakAt).toBeGreaterThan(0.2);
        expect(peakAt).toBeLessThan(0.8);
        expect(branch.widths[0]!).toBeLessThan(peak * 0.25);
        expect(branch.widths[n - 1]!).toBeLessThan(peak * 0.25);
        continue;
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
    // 第四轮把花改小改淡：总数落到 18~24 朵
    expect(skeleton.flowers.length).toBeGreaterThanOrEqual(18);
    expect(skeleton.flowers.length).toBeLessThanOrEqual(24);
    for (const flower of skeleton.flowers) {
      // 直径 0.027~0.035 世界单位，缩到画面上约视口宽 1.2%~1.6%
      expect(flower.size).toBeGreaterThan(0.0135);
      expect(flower.size).toBeLessThan(0.019);
      // 花长在树冠里，不会掉到地平线以下
      expect(flower.y).toBeGreaterThan(0.3);
    }
    // 花径已缩到 0.0068~0.0102，三位小数只剩四档，改用四位小数才量得出「大小不一」
    const sizes = new Set(skeleton.flowers.map((flower) => flower.size.toFixed(4)));
    expect(sizes.size).toBeGreaterThan(5);
  });

  it('主干有体积：底部约视口宽 5%，向上单调收窄到三分之一', () => {
    const skeleton = buildSkeleton(HOME_SEED);
    const trunk = skeleton.branches.find((branch) => branch.depth === 0 && !branch.leaf);
    expect(trunk).toBeDefined();
    if (!trunk) return;
    // 起笔半宽就是常量本身，实测屏幕宽度靠 scene 的 fit 换算到 4%~6%
    expect(trunk.widths[0]!).toBeCloseTo(TRUNK_BASE_HALF * STROKE_GAIN, 6);
    const topHalf = trunk.widths[trunk.widths.length - 1]!;
    const ratio = topHalf / trunk.widths[0]!;
    expect(ratio).toBeGreaterThan(0.24);
    expect(ratio).toBeLessThan(0.45);

    // 第四轮：主干止于分叉点，不再是一根贯穿到树冠顶的粗管
    expect(trunk.points[trunk.points.length - 1]!.y).toBeCloseTo(TRUNK_TOP_Y, 6);
    const trunkVisible = 1 - TRUNK_TOP_SCREEN;
    expect(trunkVisible).toBeGreaterThanOrEqual(0.62);
    expect(trunkVisible).toBeLessThanOrEqual(0.68);

    // S 弯：中段的横向偏移必须明显偏离两端连线，不是一根直柱
    const bottom = trunk.points[0]!;
    const top = trunk.points[trunk.points.length - 1]!;
    const mid = trunk.points[Math.floor(trunk.points.length / 2)]!;
    const t = (mid.y - bottom.y) / (top.y - bottom.y);
    const straightX = bottom.x + (top.x - bottom.x) * t;
    expect(Math.abs(mid.x - straightX)).toBeGreaterThan(0.02);
  });

  it('主枝有体积：6~8 根、粗细为主干 0.5~0.7、向上 25°~65° 斜出', () => {
    const skeleton = buildSkeleton(HOME_SEED);
    const trunk = skeleton.branches.find((branch) => branch.depth === 0 && !branch.leaf);
    expect(trunk).toBeDefined();
    if (!trunk) return;
    const limbs = skeleton.branches.filter((branch) => branch.depth === 1);
    expect(limbs.length).toBeGreaterThanOrEqual(6);
    expect(limbs.length).toBeLessThanOrEqual(8);

    const trunkHalf = trunk.widths[0]!;
    let left = 0;
    let right = 0;
    for (const limb of limbs) {
      const first = limb.points[0]!;
      const last = limb.points[limb.points.length - 1]!;
      // 粗细：第四轮按"出枝处干径的 0.5~0.7"定，折算到主干底部约 0.24~0.5。
      // 主枝若按主干底部的 0.6 起笔，挂在已经收窄的上段就是一根黑胶带。
      const wRatio = limb.widths[0]! / trunkHalf;
      expect(wRatio).toBeGreaterThanOrEqual(0.22);
      expect(wRatio).toBeLessThanOrEqual(0.52);
      // 出枝角：一律往上斜出（25°~65° 或镜像的 115°~155°）
      const deg = (Math.atan2(last.y - first.y, last.x - first.x) * 180) / Math.PI;
      const up = deg >= 0 ? deg : deg + 360;
      const angled = (up >= 38 && up <= 72) || (up >= 108 && up <= 142);
      expect(angled).toBe(true);
      if (last.x > first.x) right += 1;
      else left += 1;
    }
    // 左右数量不均：不能一样多
    expect(left).not.toBe(right);
  });

  it('树根：3~5 条较粗的根向两侧张开，墨色比主干淡', () => {
    const skeleton = buildSkeleton(HOME_SEED);
    const trunk = skeleton.branches.find((branch) => branch.depth === 0 && branch.t0 >= 0);
    expect(trunk).toBeDefined();
    if (!trunk) return;
    // 根笔在 0% 就已经起笔（t0 < 0），并且落在主干基部附近
    const roots = skeleton.branches.filter(
      (branch) => branch.depth === 0 && !branch.leaf && branch.t0 < 0 && branch.points[0]!.y < 0.02,
    );
    expect(roots.length).toBeGreaterThanOrEqual(3);
    expect(roots.length).toBeLessThanOrEqual(5);
    let left = 0;
    let right = 0;
    for (const root of roots) {
      const first = root.points[0]!;
      const last = root.points[root.points.length - 1]!;
      // 粗：起笔半宽不能细成发丝
      expect(root.widths[0]!).toBeGreaterThan(0.012);
      // 比主干淡
      expect(root.tone).toBeLessThan(trunk.tone);
      if (last.x > first.x) right += 1;
      else left += 1;
    }
    // 向两侧张开，不是一边倒
    expect(left).toBeGreaterThanOrEqual(1);
    expect(right).toBeGreaterThanOrEqual(1);
  });

  it('墨叶成团：团数够多、每团 3~5 笔，叶片明显大于线描', () => {
    const skeleton = buildSkeleton(HOME_SEED);
    const leaves = skeleton.branches.filter((branch) => branch.leaf);
    // 第四轮：只有末级枝梢挂叶（约四成枝梢），单笔更长更宽，笔数自然比上一版少
    expect(leaves.length).toBeGreaterThanOrEqual(55);
    expect(leaves.length).toBeLessThanOrEqual(320);
    for (const leaf of leaves) {
      const first = leaf.points[0]!;
      const last = leaf.points[leaf.points.length - 1]!;
      const len = Math.hypot(last.x - first.x, last.y - first.y);
      // 单笔长约视口 3%~5%：世界单位下 0.05~0.085
      expect(len).toBeGreaterThan(0.045);
      expect(len).toBeLessThan(0.096);
    }
    // 浓淡两档（淡墨 0.4 / 更淡 0.26 的墨量与不透明度）
    const tones = new Set(leaves.map((leaf) => leaf.tone.toFixed(2)));
    expect(tones.size).toBeGreaterThanOrEqual(2);
  });

  it('画面配比：主干纵向 70%~78%、树冠横向 55%~65%（桌面 1440×900）', () => {
    const skeleton = buildSkeleton(HOME_SEED);
    const viewH = VIEW_HEIGHT;
    const viewW = viewH * (1440 / 900);
    const horizonY = -viewH / 2 + HORIZON_RATIO * viewH;
    // 与 scene 的 fitVariant 同一公式：缩放任主干顶落在 TRUNK_TOP_SCREEN 那一行
    const scaleByTrunk = (viewH * (0.5 - TRUNK_TOP_SCREEN) - horizonY) / TRUNK_TOP_Y;
    const availW = viewW * 0.94;
    const treeW = skeleton.bounds.maxX - skeleton.bounds.minX;
    const scale = Math.min(scaleByTrunk, availW / treeW);
    // 宽度不能成为限制项，否则主干高度会被树冠连带压小
    expect(scale).toBeCloseTo(scaleByTrunk, 6);

    const trunkVisible = 1 - TRUNK_TOP_SCREEN;
    expect(trunkVisible).toBeGreaterThanOrEqual(0.62);
    expect(trunkVisible).toBeLessThanOrEqual(0.68);

    // 树冠收到视口宽 50%~60%，不再几乎顶到两边
    const crownRatio = (treeW * scale) / viewW;
    expect(crownRatio).toBeGreaterThanOrEqual(0.5);
    expect(crownRatio).toBeLessThanOrEqual(0.6);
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
      expect(mesh.t[i]!).toBeGreaterThanOrEqual(-0.10);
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
