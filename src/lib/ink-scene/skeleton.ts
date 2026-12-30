/**
 * 水墨树骨架（纯函数，无 three 依赖，可在 node 里单测）。
 *
 * 坐标空间：y = 0 是地平线，主干自地平线向上到 y≈0.82，树梢约 0.95；
 * x 以主干为轴（树身居中）。每笔画记录生长窗口 t0/t1，shader 据此决定墨走到哪儿：
 *   0.02~0.30  主干（根笔 t0 略小于 0，0% 时画面里是一小截贴地的根）
 *   0.26~0.63  主枝
 *   0.36~0.67  次枝
 *   0.50~0.81  细枝与梢
 *   0.58~0.86  墨叶（个字/介字成组）
 *   0.86~0.99  梅花
 *
 * 树形不是「沿球形包络均匀分枝」，而是手定的不对称骨架：主干挺直略弯，
 * 主枝向上斜出、长短悬殊，右上与左中各留明显缺口，所以树冠轮廓是开口的。
 *
 * 每一笔的宽度沿笔路严格单调收窄（不叠提按起伏），提按与枯润全部交给片元：
 * 几何只负责「笔路在哪、多宽」，墨色浓淡由 shader 沿笔向低频渐变。
 */

import { mulberry32 } from './seed';

export interface Point {
  x: number;
  y: number;
}

export interface InkBranch {
  /** 折线采样点（沿笔画方向，从根到梢） */
  points: Point[];
  /** 每个采样点的半宽，沿笔路严格单调不增 */
  widths: number[];
  /** 0=主干 1=主枝 2=次枝 3=细枝/梢/叶 */
  depth: number;
  /** 起笔墨色浓度 0..1（1 为焦墨），沿笔向还要再衰减 */
  tone: number;
  /** 枯笔飞白强度 0..1 */
  dry: number;
  /** 这一笔的整体不透明度 */
  alpha: number;
  t0: number;
  t1: number;
  seed: number;
  /** 该笔是不是一笔墨叶 */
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

/** 地面墨晕：树根扎进地里那一圈化开的淡墨 */
export interface InkEarth {
  x: number;
  y: number;
  /** 横向半径 */
  rx: number;
  /** 纵向半径 */
  ry: number;
  tone: number;
  alpha: number;
  t0: number;
  t1: number;
  seed: number;
}

export interface InkSkeleton {
  branches: InkBranch[];
  flowers: InkFlower[];
  earth: InkEarth[];
  bounds: { minX: number; maxX: number; minY: number; maxY: number };
}

export const GROWTH = {
  trunk: { t0: 0.02, t1: 0.3 },
  limb: { t0: 0.26, dur: 0.22 },
  sub: { dur: 0.17, relay: 0.55 },
  twig: { dur: 0.13, relay: 0.55 },
  leaf: { t0: 0.58, dur: 0.08 },
  flower: { t0: 0.86, dur: 0.07 },
} as const;

/** 地平线在视口里的高度占比（树根扎在这条线以下） */
export const HORIZON_RATIO = 0.12;

const DEPTH_TONE = [1, 0.92, 0.72, 0.56];
const DEPTH_DRY = [0.5, 0.54, 0.62, 0.7];
const DEPTH_ALPHA = [1.0, 0.94, 0.84, 0.72];

const DEG = Math.PI / 180;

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
 * 严格单调收窄：宽度只减不增，末梢收成尖。
 * 提按起伏不放在几何上——几何一抖，条带的顶点环就会自交，成了「黑刀刃」。
 */
/** 逐点压成单调不增：宽度序列里不允许出现"又变粗"的回头弯 */
function monotonize(widths: number[]): number[] {
  const out = widths.slice();
  for (let i = 1; i < out.length; i += 1) {
    out[i] = Math.min(out[i] ?? 0, out[i - 1] ?? 0);
  }
  return out;
}

export function taperWidths(w0: number, w1: number, n: number, curve = 0.9): number[] {
  const out: number[] = [];
  const start = Math.max(w0, 1e-5);
  const end = Math.min(Math.max(w1, 0), start);
  for (let i = 0; i < n; i += 1) {
    const t = n <= 1 ? 0 : i / (n - 1);
    out.push(Math.max(start + (end - start) * Math.pow(t, curve), 0.0002));
  }
  return out;
}

/** 把一笔的走向朝「竖直向上」偏 amt 弧度：写意的枝都是往上挑的 */
function toUp(angle: number, amt: number): number {
  const up = Math.PI / 2;
  return angle + Math.sign(up - angle) * amt;
}

interface LimbSpec {
  /** 挂点（主干 0~1） */
  t: number;
  /** 出枝角度（数学角，0=右，90=上） */
  deg: number;
  len: number;
  w: number;
  /** 弯势：正负决定往哪边弓 */
  bow: number;
}

/**
 * 主枝表——写意构图的关键，刻意不匀：
 * 右下只有一根短的下垂枝，右上 20°~44° 之间没有枝（缺角），
 * 左中 100°~148° 也是空的，所以树冠右上与左上各有一个开口。
 */
const LIMBS: LimbSpec[] = [
  { t: 0.16, deg: -22, len: 0.16, w: 0.022, bow: 0.34 },
  { t: 0.28, deg: 202, len: 0.42, w: 0.029, bow: -0.26 },
  { t: 0.39, deg: 5, len: 0.34, w: 0.031, bow: -0.2 },
  { t: 0.49, deg: 168, len: 0.24, w: 0.025, bow: 0.24 },
  { t: 0.58, deg: 44, len: 0.4, w: 0.028, bow: -0.18 },
  { t: 0.67, deg: 152, len: 0.19, w: 0.02, bow: 0.22 },
  { t: 0.77, deg: 66, len: 0.28, w: 0.018, bow: -0.14 },
  { t: 0.87, deg: 128, len: 0.12, w: 0.013, bow: 0.16 },
];

interface StrokeSpec {
  pts: Point[];
  widths: number[];
  depth: number;
  t0: number;
  dur: number;
  toneScale?: number;
  dry?: number;
  alpha?: number;
  leaf?: boolean;
}

export function buildSkeleton(seed: number): InkSkeleton {
  const rnd = mulberry32(seed >>> 0);
  const branches: InkBranch[] = [];
  const flowers: InkFlower[] = [];
  const earth: InkEarth[] = [];

  const add = (spec: StrokeSpec): InkBranch => {
    const depth = spec.depth;
    const branch: InkBranch = {
      points: spec.pts,
      widths: monotonize(spec.widths),
      depth,
      tone: Math.min((DEPTH_TONE[depth] ?? 0.7) * (spec.toneScale ?? 1), 1),
      dry: Math.min((spec.dry ?? DEPTH_DRY[depth] ?? 0.55), 1.2),
      alpha: Math.min((spec.alpha ?? DEPTH_ALPHA[depth] ?? 0.6), 1),
      t0: spec.t0,
      t1: Math.min(spec.t0 + spec.dur, 0.992),
      seed: rnd(),
      leaf: spec.leaf ?? false,
    };
    branches.push(branch);
    return branch;
  };

  /* ------------------------------------------------------------ 主干 ---- */
  // 挺拔略弯：只在三分之一处偏一点，避免整根笔直像柱子
  const trunkPts = // 起笔点落到视口底部之外：主干底端那道平切边会被画布裁掉，不会形成裙摆
  quad({ x: 0.012, y: -0.2 }, { x: -0.052, y: 0.32 }, { x: 0.036, y: 0.82 }, 56);
  const trunkWidths = taperWidths(0.062, 0.006, trunkPts.length, 0.95);
  const trunk = add({
    pts: trunkPts,
    widths: trunkWidths,
    depth: 0,
    t0: GROWTH.trunk.t0,
    dur: GROWTH.trunk.t1 - GROWTH.trunk.t0,
    dry: 0.42,
    alpha: 1.0,
  });


  // 根笔：贴地向外撇的短粗笔，让树"踩"在地平线上
  for (const side of [-1, 1]) {
    const anchorY = -0.012;
    const anchor = { x: (side < 0 ? -0.012 : 0.02) + side * 0.006, y: anchorY };
    // 贴地横出：斜向下撇会跟主干一起形成一条裙摆
    const angle = (side < 0 ? 187 : 353) * DEG + (rnd() - 0.5) * 0.1;
    const len = (side < 0 ? 0.118 : 0.104) + rnd() * 0.03;
    const tip = { x: anchor.x + Math.cos(angle) * len, y: anchor.y + Math.sin(angle) * len * 0.35 - 0.008 };
    const pts = quad(anchor, bowed(anchor, tip, 0.12 * side), tip, 10);
    // 起手只落这两笔贴地的根：0% 时画面里就是"很短的一截树根"
    add({
      pts,
      widths: taperWidths(0.026, 0.0015, pts.length, 0.85),
      depth: 0,
      // 起点进度给负值：0% 时就能看到一段完整的短根须，而不是两个起笔平头的黑三角
      t0: -0.075,
      dur: 0.06,
      toneScale: 0.8,
      dry: 0.9,
      alpha: 0.72,
    });
  }

  // 地面墨晕：地平线上几团被土吃掉的淡墨，不让树根悬空
  const EARTH: { x: number; rx: number; ry: number; tone: number; alpha: number }[] = [
    { x: 0, rx: 0.19, ry: 0.02, tone: 0.3, alpha: 0.12 },
    { x: -0.1, rx: 0.13, ry: 0.015, tone: 0.34, alpha: 0.09 },
    { x: 0.11, rx: 0.14, ry: 0.013, tone: 0.28, alpha: 0.09 },
    { x: 0.03, rx: 0.06, ry: 0.024, tone: 0.42, alpha: 0.13 },
  ];
  for (const item of EARTH) {
    earth.push({
      x: item.x,
      y: -0.004 + rnd() * 0.01,
      rx: item.rx,
      ry: item.ry,
      tone: item.tone,
      alpha: item.alpha,
      t0: GROWTH.trunk.t0 - 0.004,
      t1: GROWTH.trunk.t0 + 0.06,
      seed: rnd(),
    });
  }

  /** 一枝：给定起点、角度、长度与起收笔宽度，弯势由 bow 定 */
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
    return add({
      pts,
      widths: taperWidths(w0, w1, pts.length, depth <= 1 ? 0.82 : 0.94),
      depth,
      t0,
      dur,
    });
  };

  /**
   * 一组墨叶：个字 / 介字笔法——中间一长笔，两侧短笔外撇，
   * 整组朝向跟着枝势走。淡墨、半透明，落笔就收。
   */
  const addLeafGroup = (at: Point, dirAngle: number, t0: number, scale: number): void => {
    const n = 2 + (rnd() > 0.55 ? 1 : 0);
    // 组心稍微退离枝尖：叶是"撇"在枝头的，不是枝条的延长线
    const cx = at.x - Math.cos(dirAngle) * 0.01 + (rnd() - 0.5) * 0.008;
    const cy = at.y - Math.sin(dirAngle) * 0.01 + (rnd() - 0.5) * 0.008;
    const nx = Math.cos(dirAngle + Math.PI / 2);
    const ny = Math.sin(dirAngle + Math.PI / 2);
    for (let i = 0; i < n; i += 1) {
      const bias = n <= 1 ? 0 : (i / (n - 1)) * 2 - 1;
      // 个字：中间一笔长、两侧短；张角要小，否则几笔会合成一个箭头
      const angle = dirAngle + bias * (0.26 + rnd() * 0.14);
      const len = (0.032 - Math.abs(bias) * 0.007 + rnd() * 0.007) * scale;
      // 每笔起点沿法向错开：全都从一个点散开必然叠出一个三角
      const sx = cx + nx * bias * 0.007 + (rnd() - 0.5) * 0.004;
      const sy = cy + ny * bias * 0.007 + (rnd() - 0.5) * 0.004;
      const tip = { x: sx + Math.cos(angle) * len, y: sy + Math.sin(angle) * len };
      const pts = quad({ x: sx, y: sy }, bowed({ x: sx, y: sy }, tip, (rnd() - 0.5) * 0.3), tip, 6);
      add({
        pts,
        widths: taperWidths((0.0118 + rnd() * 0.0016) * scale, 0.0038, pts.length, 1.1),
        depth: 3,
        t0,
        dur: GROWTH.leaf.dur,
        toneScale: 0.5 + rnd() * 0.12,
        dry: 0.35,
        alpha: 0.62,
        leaf: true,
      });
    }
  };

  const addFlower = (at: Point, t0: number): void => {
    flowers.push({
      x: at.x,
      y: at.y,
      // 大小不一：写意的花不会一样大，但都不能小到看不出五瓣
      size: 0.032 + rnd() * 0.016,
      angle: rnd() * Math.PI * 2,
      t0,
      t1: Math.min(t0 + GROWTH.flower.dur, 0.995),
      seed: rnd(),
    });
  };

  /** 梢点候选池：花只开在这些地方里挑出来的一小撮 */
  const tips: { p: Point; angle: number }[] = [];

  LIMBS.forEach((limb, index) => {
    const n = trunk.points.length;
    const f = limb.t * (n - 1);
    const idx = Math.min(Math.floor(f), n - 2);
    const frac = f - idx;
    const a = trunk.points[idx]!;
    const b = trunk.points[idx + 1] ?? a;
    const anchor = { x: a.x + (b.x - a.x) * frac, y: a.y + (b.y - a.y) * frac };
    const anchorW = (trunk.widths[idx] ?? 0.02) + ((trunk.widths[idx + 1] ?? 0) - (trunk.widths[idx] ?? 0)) * frac;

    const angle = limb.deg * DEG + (rnd() - 0.5) * 0.1;
    const t0 = GROWTH.limb.t0 + index * 0.022;
    const len = limb.len * (0.94 + rnd() * 0.12);
    // 主枝起笔不会比该处的主干更粗，否则接口处会出现一个鼓包
    // 起笔伸进主干里：接口被主干吞掉，枝干交界不会留下一个平头接缝
    // 从主干外缘起笔：压在主干表面上会留下一个色差补丁，看着像竹节
    const inset = -0.012;
    const from = { x: anchor.x - Math.cos(angle) * inset, y: anchor.y - Math.sin(angle) * inset };
    const main = grow(from, angle, len + inset, Math.min(limb.w, anchorW * 0.34), 0.0035, 1, t0, GROWTH.limb.dur, limb.bow, 24);

    tips.push({ p: main.points[main.points.length - 1] ?? anchor, angle });

    // ---- 次枝：只长两到三根，全部往上挑，不铺满整根主枝 ----
    const subCount = 2 + (rnd() > 0.45 ? 1 : 0) + (rnd() > 0.78 ? 1 : 0);
    for (let si = 0; si < subCount; si += 1) {
      const at = 0.34 + si * 0.2 + (rnd() - 0.5) * 0.08;
      const nn = main.points.length;
      const ff = Math.min(at, 0.94) * (nn - 1);
      const ii = Math.min(Math.floor(ff), nn - 2);
      const fr = ff - ii;
      const pa = main.points[ii]!;
      const pb = main.points[ii + 1] ?? pa;
      const node = { x: pa.x + (pb.x - pa.x) * fr, y: pa.y + (pb.y - pa.y) * fr };
      const nodeW = (main.widths[ii] ?? 0.01) + ((main.widths[ii + 1] ?? 0) - (main.widths[ii] ?? 0)) * fr;
      const nodeAngle = Math.atan2(pb.y - pa.y, pb.x - pa.x);

      const spread = (rnd() > 0.5 ? 1 : -1) * (0.3 + rnd() * 0.42);
      const subAngle = toUp(nodeAngle + spread, 0.26 + rnd() * 0.2);
      const subLen = len * (0.58 + rnd() * 0.3);
      const subT = Math.min(main.t0 + (main.t1 - main.t0) * (0.42 + si * 0.14), 0.62);
      const sub = grow(node, subAngle, subLen, Math.max(nodeW * 0.92, 0.004), 0.0022, 2, subT, GROWTH.sub.dur, (rnd() - 0.5) * 0.34, 14);

      const subTip = sub.points[sub.points.length - 1] ?? node;
      tips.push({ p: subTip, angle: subAngle });

      // ---- 细枝：一半次枝才分叉，留白靠这里省出来 ----
      if (rnd() > 0.28) {
        const twigAt = 0.44 + rnd() * 0.34;
        const sn = sub.points.length;
        const sf = Math.min(twigAt, 0.9) * (sn - 1);
        const sj = Math.min(Math.floor(sf), sn - 2);
        const sfr = sf - sj;
        const sa = sub.points[sj]!;
        const sb = sub.points[sj + 1] ?? sa;
        const tnode = { x: sa.x + (sb.x - sa.x) * sfr, y: sa.y + (sb.y - sa.y) * sfr };
        const tnodeW = (sub.widths[sj] ?? 0.006) + ((sub.widths[sj + 1] ?? 0) - (sub.widths[sj] ?? 0)) * sfr;
        const twigAngle = toUp(subAngle + (rnd() - 0.5) * 0.5, 0.2 + rnd() * 0.24);
        const twigLen = subLen * (0.44 + rnd() * 0.24);
        const twigT = Math.min(subT + (sub.t1 - subT) * GROWTH.twig.relay, 0.72);
        const twig = grow(tnode, twigAngle, twigLen, Math.max(tnodeW * 0.9, 0.003), 0.0016, 3, twigT, GROWTH.twig.dur, (rnd() - 0.5) * 0.36, 10);

        const twigTip = twig.points[twig.points.length - 1] ?? tnode;
        tips.push({ p: twigTip, angle: twigAngle });

        // 叶：只有约四成梢上才长叶，疏密严重不均
        if (rnd() < 0.7) {
          addLeafGroup(twigTip, twigAngle, Math.max(twig.t1 - 0.02, GROWTH.leaf.t0), 0.9 + rnd() * 0.4);
        }
      }

      if (rnd() < 0.55) {
        addLeafGroup(subTip, subAngle, Math.max(sub.t1 - 0.02, GROWTH.leaf.t0), 0.85 + rnd() * 0.35);
      }
    }

    // 主枝梢也会挂一小撮叶（少量，保持"只在枝头点叶"）
    if (rnd() < 0.6) {
      const mainTip = main.points[main.points.length - 1] ?? anchor;
      addLeafGroup(mainTip, toUp(angle, 0.3), Math.max(main.t1 - 0.02, GROWTH.leaf.t0), 0.95 + rnd() * 0.35);
    }
  });

  // ---- 梅花：从梢点里挑 20~30 处，彼此拉开距离，不铺满 ----
  {
    const target = 20 + Math.floor(rnd() * 9);
    const picked: Point[] = [];
    const shuffled = tips.slice();
    for (let i = shuffled.length - 1; i > 0; i -= 1) {
      const j = Math.floor(rnd() * (i + 1));
      [shuffled[i], shuffled[j]] = [shuffled[j]!, shuffled[i]!];
    }
    for (const tip of shuffled) {
      if (picked.length >= target) break;
      if (tip.p.y < 0.42) continue;
      const crowded = picked.some((p) => Math.hypot(p.x - tip.p.x, p.y - tip.p.y) < 0.056);
      if (crowded) continue;
      picked.push(tip.p);
    }
    // 候选稀疏时放宽间距再挑一轮，保证花量落在 20~30 朵
    if (picked.length < target) {
      for (const tip of shuffled) {
        if (picked.length >= target) break;
        if (tip.p.y < 0.4) continue;
        if (picked.some((p) => Math.hypot(p.x - tip.p.x, p.y - tip.p.y) < 0.032)) continue;
        picked.push(tip.p);
      }
    }
    // 还不够就只按高度过滤，保证花量下限
    if (picked.length < target) {
      for (const tip of shuffled) {
        if (picked.length >= target) break;
        if (tip.p.y < 0.45) continue;
        picked.push(tip.p);
      }
    }
    picked.forEach((p, i) => {
      addFlower({ x: p.x + (rnd() - 0.5) * 0.014, y: p.y + (rnd() - 0.5) * 0.014 }, Math.min(GROWTH.flower.t0 + i * 0.004 + rnd() * 0.03, 0.95));
    });
  }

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

  return { branches, flowers, earth, bounds: { minX, maxX, minY, maxY } };
}

/** 横向收窄一份骨架（窄屏构图：树干粗细不变，只收树冠展开） */
export function squeezeX(skeleton: InkSkeleton, k: number): InkSkeleton {
  const sx = (p: Point): Point => ({ x: p.x * k, y: p.y });
  return {
    branches: skeleton.branches.map((b) => ({ ...b, points: b.points.map(sx) })),
    flowers: skeleton.flowers.map((f) => ({ ...f, x: f.x * k, size: f.size * (0.78 + 0.22 * k) })),
    earth: skeleton.earth.map((e) => ({ ...e, x: e.x * k, rx: e.rx * (0.7 + 0.3 * k) })),
    bounds: {
      minX: skeleton.bounds.minX * k,
      maxX: skeleton.bounds.maxX * k,
      minY: skeleton.bounds.minY,
      maxY: skeleton.bounds.maxY,
    },
  };
}
