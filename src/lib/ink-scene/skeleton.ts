/**
 * 水墨树骨架（纯函数，无 three 依赖，可在 node 里单测）。
 *
 * 坐标空间：树高 1.0（y=0 是地平线，y≈0.95 是树梢），x 以主干为中心。
 * 每笔画记录「生长窗口」t0/t1，shader 据此决定笔到哪：
 *   -0.02~0.28 主干（t0 略小于 0，0% 时留一小截树根，而不是一片空纸）
 *   0.20~0.50  主枝
 *   0.36~0.66  次枝
 *   0.50~0.80  细枝与梢
 *   0.56~0.86  墨叶
 *   0.85~1.00  梅花
 *
 * 树形靠「分叉」长出来：主干一笔带弯势，侧枝错落挂干，枝再分次枝、细枝、梢；
 * 叶子是成团撒的点（写意的叶是点出来的），不是一片片画出来的形状。
 */

import { mulberry32 } from './seed';

export interface Point {
  x: number;
  y: number;
}

export interface InkBranch {
  /** 折线采样点（沿笔画方向，从根到梢） */
  points: Point[];
  /** 每个采样点的半宽 */
  widths: number[];
  /** 0=主干 1=主枝 2=次枝 3=细枝/梢/叶 */
  depth: number;
  /** 墨色浓度 0..1（1 为焦墨，0 为极淡） */
  tone: number;
  /** 枯笔飞白强度 0..1 */
  dry: number;
  t0: number;
  t1: number;
  seed: number;
  /** 该笔是不是一团墨叶 */
  leaf: boolean;
}

export interface InkFlower {
  x: number;
  y: number;
  /** 半径（世界单位） */
  size: number;
  angle: number;
  t0: number;
  t1: number;
  seed: number;
}

/** 淡墨晕染团：写意树冠的体量不是点出来的，是先泼一层"很淡的墨" */
export interface InkWash {
  x: number;
  y: number;
  /** 半径（世界单位） */
  r: number;
  /** 墨色浓度 0..1，树冠用很淡的值 */
  tone: number;
  t0: number;
  t1: number;
  seed: number;
}

export interface InkSkeleton {
  branches: InkBranch[];
  flowers: InkFlower[];
  washes: InkWash[];
  bounds: { minX: number; maxX: number; minY: number; maxY: number };
}

export const GROWTH = {
  trunk: { t0: 0.035, t1: 0.28 },
  limb: { t0: 0.19, dur: 0.2 },
  sub: { dur: 0.17, relay: 0.55 },
  twig: { dur: 0.16, relay: 0.55 },
  leaf: { t0: 0.56, dur: 0.08 },
  flower: { t0: 0.85, dur: 0.06 },
} as const;

const DEPTH_TONE = [1, 0.95, 0.74, 0.56];
const DEPTH_DRY = [0.42, 0.4, 0.46, 0.54];

function quad(a: Point, c: Point, b: Point, steps: number): Point[] {
  const out: Point[] = [];
  for (let i = 0; i <= steps; i += 1) {
    const t = i / steps;
    const mt = 1 - t;
    out.push({
      x: mt * mt * a.x + 2 * mt * t * c.x + t * t * b.x,
      y: mt * mt * a.y + 2 * mt * t * c.y + t * t * b.y,
    });
  }
  return out;
}

/** 弦中点沿法线偏移 bow×弦长，得到写意的弯势（不直挺） */
function bowed(a: Point, b: Point, bow: number): Point {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  return { x: (a.x + b.x) / 2 - dy * bow, y: (a.y + b.y) / 2 + dx * bow };
}

/**
 * 收锋 + 提按：主体按 t^curve 收窄，press 叠一层慢周期起伏，模拟落笔按压。
 * 起伏幅度远小于采样间距，墨点位置不受影响（几何上只影响宽度插值）。
 */
export function taperWidths(w0: number, w1: number, n: number, curve = 0.62, press = 0, phase = 0): number[] {
  const out: number[] = [];
  const start = Math.max(w0, 1e-5);
  const k = 1 - Math.min(w1, start) / start;
  for (let i = 0; i < n; i += 1) {
    const t = n <= 1 ? 0 : i / (n - 1);
    const body = start * (1 - k * Math.pow(t, curve));
    const breathe = press > 0 ? 1 + press * 0.18 * Math.sin(t * Math.PI * 2.2 + phase) * (1 - t * 0.5) : 1;
    out.push(Math.max(body * breathe, 0.0012));
  }
  return out;
}

interface Sample {
  p: Point;
  angle: number;
  half: number;
}

function sampleAlong(branch: InkBranch, t: number): Sample {
  const n = branch.points.length;
  const f = Math.min(Math.max(t, 0), 1) * (n - 1);
  const i = Math.min(Math.floor(f), n - 2);
  const frac = f - i;
  const a = branch.points[i] ?? { x: 0, y: 0 };
  const b = branch.points[i + 1] ?? a;
  const wa = branch.widths[i] ?? 0;
  const wb = branch.widths[i + 1] ?? wa;
  return {
    p: { x: a.x + (b.x - a.x) * frac, y: a.y + (b.y - a.y) * frac },
    angle: Math.atan2(b.y - a.y, b.x - a.x),
    half: wa + (wb - wa) * frac,
  };
}

const DEG = Math.PI / 180;

export function buildSkeleton(seed: number): InkSkeleton {
  const rnd = mulberry32(seed >>> 0);
  const branches: InkBranch[] = [];
  const flowers: InkFlower[] = [];
  const washes: InkWash[] = [];

  const add = (
    pts: Point[],
    widths: number[],
    depth: number,
    t0: number,
    dur: number,
    toneScale: number,
    dryScale: number,
    leaf: boolean,
  ): InkBranch => {
    const branch: InkBranch = {
      points: pts,
      widths,
      depth,
      tone: Math.min((DEPTH_TONE[depth] ?? 0.7) * toneScale, 1),
      dry: Math.min((DEPTH_DRY[depth] ?? 0.45) * dryScale, 1),
      t0,
      t1: Math.min(t0 + dur, 0.995),
      seed: rnd(),
      leaf,
    };
    branches.push(branch);
    return branch;
  };

  /* ------------------------------------------------------------ 主干 ---- */
  const trunkPts = quad({ x: -0.01, y: -0.075 }, { x: -0.07, y: 0.3 }, { x: 0.045, y: 0.7 }, 44);
  const trunkWidths = taperWidths(0.135, 0.02, trunkPts.length, 1.12, 0.5, rnd() * 6.283);
  // 根部收细：树从地平线"起"出来，不是被人横切一刀
  for (let i = 0; i < 5; i += 1) {
    trunkWidths[i] = (trunkWidths[i] ?? 0.05) * ([0.3, 0.6, 0.82, 0.94, 0.99][i] ?? 1);
  }
  const trunk = add(trunkPts, trunkWidths, 0, GROWTH.trunk.t0, 0.3, 1, 1, false);

  // 根笔：贴地向外撇的短粗笔，让树"踩"在地上
  for (const side of [-1, 1]) {
    const anchor = sampleAlong(trunk, 0.05);
    const angle = (side < 0 ? 202 : 344) * DEG + (rnd() - 0.5) * 0.24;
    const len = 0.075 + rnd() * 0.045;
    const tip = { x: anchor.p.x + Math.cos(angle) * len, y: anchor.p.y + Math.sin(angle) * len - 0.012 };
    const pts = quad(anchor.p, bowed(anchor.p, tip, 0.12 * side), tip, 9);
    // 起手只落这两笔贴地的根：0% 时画面里就是"很短的一截树根"
    add(pts, taperWidths(0.034, 0.005, pts.length, 0.85, 0.2, rnd() * 6.283), 0, -0.012, 0.03, 0.9, 1.4, false);
  }

  /* ------------------------------------------------------------ 枝 ---- */
  const grow = (
    from: Point,
    angle: number,
    len: number,
    w0: number,
    w1: number,
    depth: number,
    t0: number,
    dur: number,
    bow: number,
    steps: number,
  ): InkBranch => {
    const tip = { x: from.x + Math.cos(angle) * len, y: from.y + Math.sin(angle) * len };
    const pts = quad(from, bowed(from, tip, bow), tip, steps);
    const widths = taperWidths(w0, w1, pts.length, depth <= 1 ? 0.78 : 0.9, 0.5, rnd() * 6.283);
    // 梢不是针尖：末端留一点钝，像枯笔拖出去断掉
    for (let i = 1; i <= 2; i += 1) {
      const idx = widths.length - i;
      widths[idx] = (widths[idx] ?? 0) * ([0, 0.62, 0.84][i] ?? 1);
    }
    return add(pts, widths, depth, t0, dur, 1, 1, false);
  };

  /**
   * 一片墨叶：一撇短笔（起笔重、收锋尖），和枝干用同一套笔法，
   * 这样叶子才像是"画上去的一笔"，而不是贴上去的一团。
   */
  const addLeaf = (at: Point, angle: number, t0: number, scale: number): void => {
    // 一点叶：短促的一按，边缘被晕开，不是几何图形
    const len = (0.006 + rnd() * 0.004) * scale;
    const tip = { x: at.x + Math.cos(angle) * len, y: at.y + Math.sin(angle) * len };
    const pts = quad(at, bowed(at, tip, (rnd() - 0.5) * 0.4), tip, 3);
    add(pts, taperWidths(0.0062 * scale, 0.0052 * scale, pts.length, 0.98), 3, t0, GROWTH.leaf.dur, 0.62, 0.1, true);
  };


  /**
   * 一丛叶：沿枝条在一小段长度里"点"出 4~7 笔，方向顺着枝势扇形散开，
   * 形成介字/个字那样的成组叶，而不是散落的圆点。
   */
  const addLeafCluster = (at: Point, angle: number, t0: number, spread: number, lo: number): void => {
    const count = 5 + (rnd() > 0.4 ? 1 : 0) + (rnd() > 0.55 ? 2 : 0);
    for (let i = 0; i < count; i += 1) {
      const bias = count <= 1 ? 0 : (i / (count - 1)) * 2 - 1;
      const a = angle + bias * (0.34 + rnd() * 0.5) + (rnd() - 0.5) * 0.16;
      const r = spread * (0.2 + rnd() * 0.85);
      addLeaf(
        { x: at.x + Math.cos(angle) * r, y: at.y + Math.sin(angle) * r },
        a,
        Math.min(lo + rnd() * 0.06, 0.86),
        0.85 + rnd() * 0.5,
      );
    }
  };

  /** 淡墨晕团：大而淡，边缘靠 shader 晕开，只负责树冠的"气" */
  const addWash = (at: Point, r: number, tone: number, t0: number): void => {
    washes.push({
      x: at.x,
      y: at.y,
      r,
      tone,
      t0,
      t1: Math.min(t0 + 0.12, 0.99),
      seed: rnd(),
    });
  };

  const addFlower = (at: Point, t0: number): void => {
    flowers.push({
      x: at.x,
      y: at.y,
      size: 0.018 + rnd() * 0.011,
      angle: rnd() * Math.PI * 2,
      t0,
      t1: Math.min(t0 + GROWTH.flower.dur, 0.995),
      seed: rnd(),
    });
  };

  interface LimbSpec {
    /** 挂点（主干 0~1） */
    t: number;
    deg: number;
    len: number;
    w: number;
  }

  const LIMBS: LimbSpec[] = [
    { t: 0.15, deg: 186, len: 0.3, w: 0.042 },
    { t: 0.24, deg: 6, len: 0.32, w: 0.046 },
    { t: 0.35, deg: 156, len: 0.34, w: 0.04 },
    { t: 0.46, deg: 28, len: 0.36, w: 0.038 },
    { t: 0.56, deg: 138, len: 0.33, w: 0.034 },
    { t: 0.66, deg: 48, len: 0.34, w: 0.032 },
    { t: 0.75, deg: 112, len: 0.3, w: 0.028 },
    { t: 0.84, deg: 72, len: 0.27, w: 0.024 },
    { t: 0.92, deg: 100, len: 0.22, w: 0.02 },
  ];

  // 主干中部的下垂枝：让轮廓不是纯扇形
  {
    const anchor = sampleAlong(trunk, 0.12);
    const angle = 208 * DEG;
    grow(anchor.p, angle, 0.15, 0.028, 0.009, 1, GROWTH.limb.t0, 0.17, 0.24, 12);
  }

  LIMBS.forEach((limb, index) => {
    const anchor = sampleAlong(trunk, limb.t);
    const angle = limb.deg * DEG + (rnd() - 0.5) * 0.1;
    const t0 = GROWTH.limb.t0 + index * 0.012;
    const main = grow(anchor.p, angle, limb.len, limb.w, limb.w * 0.42, 1, t0, GROWTH.limb.dur, (rnd() - 0.5) * 0.34, 22);

    // 主枝辅笔：淡墨一笔贴在背光侧
    if (limb.w > 0.028) {
      const side = rnd() > 0.5 ? 1 : -1;
      const slices: Point[] = [];
      for (let i = 0; i <= 14; i += 1) {
        const s = sampleAlong(main, 0.06 + 0.6 * (i / 14));
        const offset = s.half * (0.48 + 0.2 * Math.sin(i * 2)) * side;
        slices.push({ x: s.p.x - Math.sin(s.angle) * offset, y: s.p.y + Math.cos(s.angle) * offset });
      }
      add(slices, taperWidths(limb.w * 0.42, limb.w * 0.1, slices.length, 0.6, 0.35, rnd() * 6.283), 1, t0 + 0.03, 0.16, 0.55, 1.8, false);
    }

    // ---- 次枝：每根主枝四出，方向不对称 ----
    const SUB_AT = [0.2, 0.42, 0.63, 0.84];
    SUB_AT.forEach((at, si) => {
      const node = sampleAlong(main, at + (rnd() - 0.5) * 0.06);
      const side = si % 2 === 0 ? -1 : 1;
      const subAngle = node.angle + (17 + rnd() * 26) * side * DEG;
      const subLen = limb.len * (0.66 - si * 0.06) * (0.9 + rnd() * 0.2);
      const subT = main.t0 + (main.t1 - main.t0) * (0.3 + si * 0.16);
      const sub = grow(
        node.p,
        subAngle,
        subLen,
        node.half * 0.98,
        Math.max(node.half * 0.42, 0.004),
        2,
        Math.min(subT, 0.66),
        GROWTH.sub.dur,
        (rnd() - 0.5) * 0.4,
        13,
      );

      // 主枝末段一大团极淡晕染，树冠的轮廓靠它"化"开
      if (si >= 2) {
        const bigAt = sampleAlong(sub, 0.75 + rnd() * 0.2);
        addWash(bigAt.p, 0.07 + rnd() * 0.05, 0.18 + rnd() * 0.16, GROWTH.leaf.t0 + rnd() * 0.04);
      }

      // ---- 细枝：短促，梢部再分两叉 ----
      const TWIG_AT = [0.42, 0.74];
      TWIG_AT.forEach((wAt, wi) => {
        const wNode = sampleAlong(sub, wAt + (rnd() - 0.5) * 0.08);
        const wAngle = wNode.angle + (24 + rnd() * 30) * (wi === 0 ? -1 : 1) * DEG;
        const wLen = subLen * (0.52 + rnd() * 0.2);
        const wt0 = sub.t0 + (sub.t1 - sub.t0) * (GROWTH.twig.relay + wi * 0.06);
        const twig = grow(
          wNode.p,
          wAngle,
          wLen,
          wNode.half * 0.96,
          Math.max(wNode.half * 0.4, 0.0026),
          3,
          Math.min(wt0, 0.76),
          GROWTH.twig.dur,
          (rnd() - 0.5) * 0.46,
          10,
        );

        // 梢：末端再分两小叉，树冠才有细碎的收梢
        const tip = twig.points[twig.points.length - 1] ?? { x: 0, y: 0 };
        for (let k = 0; k < 2; k += 1) {
          const forkAngle = wAngle + (k === 0 ? -1 : 1) * (20 + rnd() * 28) * DEG;
          const fork = grow(
            tip,
            forkAngle,
            wLen * (0.32 + rnd() * 0.18),
            Math.max(wNode.half * 0.42, 0.0026),
            0.0018,
            3,
            Math.min(twig.t1 - 0.004, 0.79),
            0.09,
            (rnd() - 0.5) * 0.3,
            6,
          );
          const forkTip = fork.points[fork.points.length - 1] ?? tip;
          if (rnd() > 0.15) {
            addLeafCluster(forkTip, forkAngle, Math.max(fork.t1 - 0.008, GROWTH.leaf.t0), 0.036, GROWTH.leaf.t0);
          }
          if (rnd() > 0.25) {
            addWash(forkTip, 0.05 + rnd() * 0.035, 0.28 + rnd() * 0.18, GROWTH.leaf.t0 + rnd() * 0.05);
          }
        }

        // 枝身也带叶：叶团沿细枝分布，树冠成团不成点
        for (let c = 0; c < 3; c += 1) {
          const body = sampleAlong(twig, 0.34 + c * 0.22);
          if (rnd() > 0.3) {
            addLeafCluster(body.p, body.angle, Math.max(twig.t1 - 0.05, GROWTH.leaf.t0), 0.032, GROWTH.leaf.t0);
          }
          if (rnd() > 0.15) {
            addWash(
              { x: body.p.x + (rnd() - 0.5) * 0.03, y: body.p.y + (rnd() - 0.5) * 0.03 },
              0.055 + rnd() * 0.05,
              0.24 + rnd() * 0.2,
              GROWTH.leaf.t0 + rnd() * 0.06,
            );
          }
        }

        // ---- 花：只开在少数枝头 ----
        if (rnd() > 0.66) {
          const ft = GROWTH.flower.t0 + rnd() * 0.1;
          const group = 1 + (rnd() > 0.5 ? 1 : 0) + (rnd() > 0.82 ? 1 : 0);
          for (let g = 0; g < group; g += 1) {
            addFlower(
              { x: tip.x + (rnd() - 0.5) * 0.026, y: tip.y + (rnd() - 0.5) * 0.026 },
              Math.min(ft + g * 0.012, 0.94),
            );
          }
        }
      });
    });
  });

  let minX = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (const branch of branches) {
    for (const p of branch.points) {
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.y > maxY) maxY = p.y;
    }
  }

  return { branches, flowers, washes, bounds: { minX, maxX, minY, maxY } };
}

/** 横向收窄一份骨架（窄屏构图：树干粗细不变，只收树冠展开） */
export function squeezeX(skeleton: InkSkeleton, k: number): InkSkeleton {
  const sx = (p: Point): Point => ({ x: p.x * k, y: p.y });
  return {
    branches: skeleton.branches.map((b) => ({ ...b, points: b.points.map(sx) })),
    flowers: skeleton.flowers.map((f) => ({ ...f, x: f.x * k, size: f.size * (0.72 + 0.28 * k) })),
    washes: skeleton.washes.map((w) => ({ ...w, x: w.x * k, r: w.r * (0.6 + 0.4 * k) })),
    bounds: {
      minX: skeleton.bounds.minX * k,
      maxX: skeleton.bounds.maxX * k,
      minY: skeleton.bounds.minY,
      maxY: skeleton.bounds.maxY,
    },
  };
}
