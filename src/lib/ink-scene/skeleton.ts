/**
 * 水墨树骨架（纯函数，无 three 依赖，可在 node 里单测）。
 *
 * 坐标空间：y = 0 是地平线。主干自地平线下 y=-0.2 起笔、向上到 y=0.685 止于分叉，
 * 底部那截被画布裁掉，屏幕上看到的是"树干从地里长出来"而不是悬空柱子。
 *
 * 骨架是**手定**的，不再随机分形：主干是一张写在纸上的 S 弯控制点表，
 * 主枝是七行写死的（挂点高度 / 上扬角 / 长度 / 起笔半宽），
 * 每根主枝在自身 2/3 处再分两根短直末级梢，根三条。草图见 temp/sketch/。
 *
 * 生长窗口：
 *   -0.02~0.03  根（0% 时画面里只有这几笔）
 *   0.02~0.30   主干
 *   0.26~0.58   主枝（7 根，左右不均，相对竖直上扬 13°~52°）
 *   0.44~0.72   末级枝梢（每根主枝两根，0.42 比例，末端收尖）
 *   0.58~0.88   墨叶（每簇 3~5 笔"个/介"排布，单笔视口 3%~5%）
 *   0.86~0.99   梅花（18~24 朵，末端枝梢 2~4 朵一簇）
 */

import { mulberry32 } from './seed';

export interface Point {
  x: number;
  y: number;
}

export interface InkBranch {
  /** 折线采样点（沿笔画方向，从根到梢） */
  points: Point[];
  /** 每个采样点的半宽。枝干单调收窄；叶笔中段饱满、两端出锋，故意非单调 */
  widths: number[];
  /** 0=主干 1=主枝 2=次枝 3=末级枝梢/叶 */
  depth: number;
  /** 起笔墨色浓度 0..1（1 为焦墨） */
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
  /** 直径（世界单位） */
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
  // 主干从 -0.02 起笔：进度 0 时纸面上已经有一小截树身，
  // 否则首屏只剩一粒墨点，看不出“树还没长出来”这件事
  trunk: { t0: 0, t1: 0.3 },
  limb: { t0: 0.26, dur: 0.2 },
  twig: { t0: 0.44, dur: 0.16 },
  leaf: { t0: 0.58, dur: 0.1 },
  flower: { t0: 0.86, dur: 0.08 },
} as const;

/** 地平线在视口里的高度占比（树根扎在这条线以下） */
export const HORIZON_RATIO = 0.12;

/** 相机可见的世界高度：视口高度固定映射成这个值，横向按宽高比展开 */
export const VIEW_HEIGHT = 1.06;

/**
 * 主干顶（分叉点）在视口里的高度占比。
 * 构图缩放按它算：主干可见高度 = 1 - 0.35 = 65%，落在要求的 62%~68%。
 */
export const TRUNK_TOP_SCREEN = 0.35;

/** 主干起笔高度：落到视口底部之外，底端平切边被画布裁掉 */
export const TRUNK_ROOT_Y = -0.2;
/** 主干顶端（分叉点）高度：树不是一根粗管直贯到树冠顶，到此为止 */
export const TRUNK_TOP_Y = 0.685;
/** 主干起笔半宽：屏幕实测约视口宽 6%（1440 下约 86px） */
/**
 * 笔画整体加粗系数。
 * 场景最终会按「树冠塞进可用宽度」再整体 scale 一次（实测约 0.5），
 * 骨架里的世界宽度会被这一刀砍半，于是主干只剩屏宽 3.5%、叶宽不到 1%，
 * 看起来就是钢笔线而不是毛笔。这里把骨架宽度整体抬一档，抵消那一次缩放。
 */
export const STROKE_GAIN = 1.45;

export const TRUNK_BASE_HALF = 0.06;
/** 主干顶端半宽：约视口宽 1.5% */
export const TRUNK_TOP_HALF = 0.0155;

const DEPTH_TONE = [0.96, 0.68, 0.6, 0.52];
const DEPTH_DRY = [0.5, 0.54, 0.6, 0.62];
const DEPTH_ALPHA = [1.0, 0.97, 0.92, 0.86];

const DEG = Math.PI / 180;

/**
 * 主干中心线控制点（手定，从下往上）：先向右起步，中段压向左，
 * 过 y≈0.4 再向右甩出去，分叉点落回 x≈0.088。
 * 这条 S 是"树身有姿态"的全部来源，别再换成随机抖动。
 */
const TRUNK_PTS: Point[] = [
  { x: 0.022, y: TRUNK_ROOT_Y },
  { x: 0.004, y: 0.0 },
  { x: -0.055, y: 0.14 },
  { x: -0.072, y: 0.28 },
  { x: -0.03, y: 0.42 },
  { x: 0.035, y: 0.55 },
  { x: 0.084, y: 0.65 },
  { x: 0.088, y: TRUNK_TOP_Y },
];

interface LimbSpec {
  /** 挂点高度（主干上的 y） */
  atY: number;
  /** 相对竖直方向的上扬角，正=向右，负=向左（deg） */
  deg: number;
  /** 长度（世界单位；主干可见长 0.885，最短枝约为其 1/4） */
  len: number;
  /** 起笔半宽 */
  w: number;
  /** 弯势，越小越直（禁止钩状回卷） */
  bow: number;
}

/**
 * 主枝表（手定，见草图）：七根，右三左四，长度 0.21~0.68（三倍以上差）。
 * 上扬角全部落在 13°~52°，最长的两根几乎斜挑出去把树冠拉宽。
 * 挂点从 0.30 一路排到 0.685，枝不挤在顶部，中段也有枝可看。
 */
const LIMBS: LimbSpec[] = [
  { atY: 0.16, deg: -36, len: 0.4, w: 0.029, bow: 0.09 },
  { atY: 0.28, deg: 42, len: 0.38, w: 0.026, bow: -0.08 },
  { atY: 0.4, deg: -50, len: 0.74, w: 0.023, bow: 0.08 },
  { atY: 0.5, deg: 50, len: 0.68, w: 0.02, bow: -0.07 },
  { atY: 0.58, deg: -24, len: 0.22, w: 0.0185, bow: 0.06 },
  { atY: 0.64, deg: 34, len: 0.3, w: 0.017, bow: -0.06 },
  { atY: 0.685, deg: -20, len: 0.26, w: 0.016, bow: 0.05 },
];

/**
 * 根：三条，向两侧斜下方张开（数学角），宽而短，墨色比主干淡。
 * 等角放射会变成八爪鱼，所以三条的角度与长度都刻意不等。
 */
const ROOTS: { deg: number; len: number; w: number }[] = [
  { deg: 200, len: 0.13, w: 0.03 },
  { deg: 160, len: 0.095, w: 0.025 },
  { deg: 340, len: 0.115, w: 0.028 },
];

/** 墨叶两档浓淡：淡墨半透明，最淡的一档几乎化开 */
const LEAF_TONES = [0.5, 0.32];
const LEAF_ALPHAS = [0.72, 0.55];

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

/** Catmull-Rom 平滑：把主干控制点连成连续曲线，避免折角 */
function catmullRom(pts: Point[], perSeg: number): Point[] {
  const out: Point[] = [];
  for (let i = 0; i < pts.length - 1; i += 1) {
    const p0 = pts[Math.max(i - 1, 0)]!;
    const p1 = pts[i]!;
    const p2 = pts[i + 1]!;
    const p3 = pts[Math.min(i + 2, pts.length - 1)]!;
    for (let s = 0; s < perSeg; s += 1) {
      const t = s / perSeg;
      const t2 = t * t;
      const t3 = t2 * t;
      out.push({
        x:
          0.5 *
          (2 * p1.x + (-p0.x + p2.x) * t + (2 * p0.x - 5 * p1.x + 4 * p2.x - p3.x) * t2 + (-p0.x + 3 * p1.x - 3 * p2.x + p3.x) * t3),
        y:
          0.5 *
          (2 * p1.y + (-p0.y + p2.y) * t + (2 * p0.y - 5 * p1.y + 4 * p2.y - p3.y) * t2 + (-p0.y + 3 * p1.y - 3 * p2.y + p3.y) * t3),
      });
    }
  }
  out.push(pts[pts.length - 1]!);
  return out;
}

/** 弦中点沿法线偏移 bow×弦长，得到写意的弯势（不直挺） */
function bowed(a: Point, b: Point, bow: number): Point {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  return { x: (a.x + b.x) / 2 - dy * bow, y: (a.y + b.y) / 2 + dx * bow };
}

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

/**
 * 叶笔的宽度剖面：两端出锋、中段饱满，形状像一片墨叶而不是一根针。
 * 刻意**非单调**——枝干才单调收窄，叶笔的笔肚在中段。
 */
function spindleWidths(peak: number, n: number): number[] {
  const out: number[] = [];
  for (let i = 0; i < n; i += 1) {
    const t = n <= 1 ? 0 : i / (n - 1);
    // 前 40% 起锋快、后 60% 收锋慢，笔肚略偏后半段
    // 两端不留到零宽：毛笔起笔就有锋，零宽会让笔尖在纸上化成一缕雾
    const shape = 0.18 + 0.82 * Math.pow(Math.sin(Math.PI * Math.pow(t, 0.9)), 0.42);
    out.push(Math.max(peak * shape, 0.0006));
  }
  return out;
}

export function buildSkeleton(seed = 0x5c9011): InkSkeleton {
  const rnd = mulberry32(seed);
  const branches: InkBranch[] = [];
  const flowers: InkFlower[] = [];
  const earth: InkEarth[] = [];
  let strokeSeed = 1;
  const nextSeed = (): number => {
    strokeSeed = (strokeSeed * 1103515245 + 12345) % 2147483648;
    return strokeSeed / 2147483648;
  };

  const add = (spec: {
    pts: Point[];
    widths: number[];
    depth: number;
    t0: number;
    dur: number;
    toneScale?: number;
    alpha?: number;
    dry?: number;
    leaf?: boolean;
  }): InkBranch => {
    const branch: InkBranch = {
      points: spec.pts,
      widths: spec.widths,
      depth: spec.depth,
      tone: (DEPTH_TONE[spec.depth] ?? 0.7) * (spec.toneScale ?? 1),
      dry: spec.dry ?? DEPTH_DRY[spec.depth] ?? 0.6,
      alpha: spec.alpha ?? DEPTH_ALPHA[spec.depth] ?? 0.86,
      t0: spec.t0,
      t1: Math.min(spec.t0 + spec.dur, 0.995),
      seed: nextSeed(),
      leaf: spec.leaf ?? false,
    };
    branches.push(branch);
    return branch;
  };

  /* ------------------------------------------------------------ 主干 ---- */
  const trunkPts = catmullRom(TRUNK_PTS, 14);
  const trunkWidths = monotonize(
    trunkPts.map((p) => {
      const t = Math.min(Math.max((p.y - TRUNK_ROOT_Y) / (TRUNK_TOP_Y - TRUNK_ROOT_Y), 0), 1);
      // 1.15 次幂：根部收得缓，靠近分叉处才明显变细，像树干而不是锥子
      return (TRUNK_BASE_HALF + (TRUNK_TOP_HALF - TRUNK_BASE_HALF) * Math.pow(t, 1.15)) * STROKE_GAIN;
    }),
  );
  const trunk = add({
    pts: trunkPts,
    widths: trunkWidths,
    depth: 0,
    t0: GROWTH.trunk.t0,
    dur: GROWTH.trunk.t1 - GROWTH.trunk.t0,
    toneScale: 1,
    dry: 0.5,
  });

  /** 在一条笔的 t 处取样点、半宽与切向角 */
  const sampleAt = (branch: InkBranch, at: number): { p: Point; w: number; angle: number } => {
    const n = branch.points.length;
    const f = Math.min(Math.max(at, 0), 0.98) * (n - 1);
    const i = Math.min(Math.floor(f), n - 2);
    const frac = f - i;
    const a = branch.points[i]!;
    const b = branch.points[i + 1] ?? a;
    return {
      p: { x: a.x + (b.x - a.x) * frac, y: a.y + (b.y - a.y) * frac },
      w: (branch.widths[i] ?? 0.01) + ((branch.widths[i + 1] ?? 0) - (branch.widths[i] ?? 0)) * frac,
      angle: Math.atan2(b.y - a.y, b.x - a.x),
    };
  };

  /** 按 y 找主干上的挂点（主干是单调上升的，线性扫即可） */
  const trunkPointAtY = (y: number): { p: Point; w: number } => {
    const pts = trunk.points;
    let bestI = 0;
    let bestD = Number.POSITIVE_INFINITY;
    for (let i = 0; i < pts.length; i += 1) {
      const d = Math.abs(pts[i]!.y - y);
      if (d < bestD) {
        bestD = d;
        bestI = i;
      }
    }
    return { p: pts[bestI]!, w: trunk.widths[bestI] ?? 0.02 };
  };

  /* -------------------------------------------------------------- 根 ---- */
  for (const root of ROOTS) {
    const angle = root.deg * DEG;
    const from = trunkPointAtY(-0.03).p;
    const tip = { x: from.x + Math.cos(angle) * root.len, y: from.y + Math.sin(angle) * root.len };
    const pts = quad(from, bowed(from, tip, 0.04), tip, 10);
    add({
      pts,
      widths: taperWidths(root.w * STROKE_GAIN, 0.005 * STROKE_GAIN, pts.length, 0.95),
      depth: 0,
      // 根在进度 0 之前就已经长齐：首屏是「一纸宣纸 + 一小截短根」，
      // 不能是一粒看不出结构的墨点，也不能凭空长出来
      t0: -0.09,
      dur: 0.08,
      // 根比主干淡，靠 shader 的地面浸润再化开一层
      toneScale: 0.36,
      alpha: 0.34,
      dry: 0.3,
    });
  }

  /** 每一笔枝干的梢点，叶与花据此落位 */
  const tips: { p: Point; angle: number; depth: number }[] = [];

  /**
   * 一簇墨叶：3~5 笔从簇心扇形散开，成一团"个/介"字。
   * 单笔是能看出笔形的长撇——两端出锋、中段饱满，长约视口 3%~5%；
   * 笔与笔之间角度拉开 0.4rad 以上，簇与簇之间靠 40% 的挂载率天然留空。
   */
  const addLeafCluster = (at: Point, dirAngle: number, t0: number): void => {
    const count = 3 + (rnd() > 0.72 ? 1 : 0);
    const base = dirAngle;
    for (let i = 0; i < count; i += 1) {
      const tier = rnd() > 0.55 ? 0 : 1;
      // 扇形展开：从中心往两边摊，相邻笔隔开约 0.45rad，不会叠成一坨
      const spread = (i - (count - 1) / 2) * (0.34 + rnd() * 0.12) + (rnd() - 0.5) * 0.2;
      const angle = base + spread;
      const len = 0.046 + rnd() * 0.018;
      // 起笔点略偏离簇心，避免所有笔尖在同一个点上结成一个墨疙瘩
      const jitter = 0.007 + rnd() * 0.012;
      const from = {
        x: at.x + Math.cos(angle + Math.PI) * jitter,
        y: at.y + Math.sin(angle + Math.PI) * jitter,
      };
      const tip = { x: from.x + Math.cos(angle) * len, y: from.y + Math.sin(angle) * len };
      const pts = quad(from, bowed(from, tip, (rnd() - 0.5) * 0.16), tip, 9);
      add({
        pts,
        widths: spindleWidths((0.0086 + rnd() * 0.0024) * STROKE_GAIN, pts.length),
        depth: 3,
        t0,
        dur: GROWTH.leaf.dur,
        toneScale: LEAF_TONES[tier] ?? 0.24,
        dry: 0.16,
        alpha: LEAF_ALPHAS[tier] ?? 0.3,
        leaf: true,
      });
    }
  };

  /* ------------------------------------------------------------ 枝 ---- */
  const LEAF_CHANCE_TWIG = 0.6;

  LIMBS.forEach((limb, index) => {
    const anchor = trunkPointAtY(limb.atY);
    const angle = (90 - limb.deg) * DEG + (rnd() - 0.5) * 0.05;
    const t0 = GROWTH.limb.t0 + index * 0.026;
    // 起笔点必须落在主干半宽之外：主枝是半透明淡墨，只要压在焦墨主干上，
    // 就会在主干中段盖出一条灰管子（宽度还正好和枝一样）。
    const inset = -(anchor.w + 0.012);
    const from = {
      x: anchor.p.x - Math.cos(angle) * inset,
      y: anchor.p.y - Math.sin(angle) * inset,
    };
    const len = limb.len;
    const tip = { x: from.x + Math.cos(angle) * len, y: from.y + Math.sin(angle) * len };
    const pts = quad(from, bowed(from, tip, limb.bow), tip, 24);
    const main = add({
      pts,
      widths: taperWidths(limb.w * STROKE_GAIN, 0.0055 * STROKE_GAIN, pts.length, 0.82),
      depth: 1,
      t0,
      dur: GROWTH.limb.dur,
    });
    tips.push({ p: main.points[main.points.length - 1]!, angle, depth: 1 });

    /* ---- 末级枝梢：只在主枝 2/3 处分两根，短、直、锐利收尖 ---- */
    for (let k = 0; k < 2; k += 1) {
      const forkAt = 0.66 + (rnd() - 0.5) * 0.06;
      const node = sampleAt(main, forkAt);
      // 末级梢朝竖直收拢（角度乘 0.55），再左右分开一点：
      // 继续按母枝角度外张就成下垂的钩须了
      // 末级梢朝竖直收拢：母枝上扬角打 0.55 折，再左右分开 17°~23°
      const twigBase = (90 - limb.deg * 0.55) * DEG;
      const twigAngle = twigBase + (k === 0 ? 1 : -1) * (14 + rnd() * 5) * DEG;
      // 末级梢只取母枝的 1/4~1/3：再长就是一根铁丝，画里没有这种枝
      const twigLen = len * (0.26 + rnd() * 0.07);
      const twigT = Math.min(main.t0 + (main.t1 - main.t0) * 0.72 + k * 0.02, 0.62);
      const twigTip = {
        x: node.p.x + Math.cos(twigAngle) * twigLen,
        y: node.p.y + Math.sin(twigAngle) * twigLen,
      };
      // bow 极小：末级梢要近似直线，弯钩是上一轮最刺眼的毛病
      const twigPts = quad(node.p, bowed(node.p, twigTip, (rnd() - 0.5) * 0.03), twigTip, 12);
      const twig = add({
        pts: twigPts,
        widths: taperWidths(Math.max(node.w * 0.55, 0.012) * STROKE_GAIN, 0.0034 * STROKE_GAIN, twigPts.length, 0.9),
        depth: 3,
        t0: twigT,
        dur: GROWTH.twig.dur,
      });
      const twigEnd = twig.points[twig.points.length - 1]!;
      tips.push({ p: twigEnd, angle: twigAngle, depth: 3 });

      // 分叉口那一小片叶：写意树常从枝杈处撇叶，枝梢才不至于光秃
      if (k === 0 && rnd() < 0.6) {
        addLeafCluster(node.p, twigAngle, GROWTH.leaf.t0 + 0.02 + rnd() * 0.1);
      }

      if (rnd() < LEAF_CHANCE_TWIG) {
        // 一梢两簇：梢中一簇、梢头一簇，中间隔开一小段干枝，叶才成团不成串
        // 叶只挂到 0.8，梢尖留给花：两者同址时，18 朵小花会被叶团整个吃掉
        const clusters = rnd() < 0.5 ? [0.42, 0.62, 0.8] : [0.52, 0.72];
        for (const at of clusters) {
          const leafAt = sampleAt(twig, at + (rnd() - 0.5) * 0.06);
          addLeafCluster(leafAt.p, twigAngle, GROWTH.leaf.t0 + at * 0.14 + rnd() * 0.06);
        }
      }
    }

    // 主枝 2/3 附近也压一到两簇叶：叶只挂在十来个梢头时，树冠上半是秃的
    if (rnd() < 0.75) {
      const spots = rnd() < 0.5 ? [0.72, 0.9] : [0.84];
      for (const at of spots) {
        const midAt = sampleAt(main, at);
        addLeafCluster(midAt.p, angle, GROWTH.leaf.t0 + at * 0.12 + rnd() * 0.1);
      }
    }
  });

  /* ------------------------------------------------------------ 花 ---- */
  // 只开在末级枝梢，2~4 朵一簇；总数落在 18~24 朵
  {
    const pool = tips.filter((tip) => tip.depth === 3 && tip.p.y > 0.36).map((tip) => tip.p);
    const shuffled = pool.slice();
    for (let i = shuffled.length - 1; i > 0; i -= 1) {
      const j = Math.floor(rnd() * (i + 1));
      [shuffled[i], shuffled[j]] = [shuffled[j]!, shuffled[i]!];
    }
    const clusters: Point[] = [];
    for (const tip of shuffled) {
      if (clusters.length >= 8) break;
      if (clusters.some((c) => Math.hypot(c.x - tip.x, c.y - tip.y) < 0.14)) continue;
      clusters.push(tip);
    }
    let flowerIndex = 0;
    const pushFlower = (x: number, y: number): void => {
      if (flowers.length >= 24) return;
      flowers.push({
        x,
        y,
        // 直径 0.0136~0.0204 世界单位 = 视口宽 0.8%~1.2%
        size: (0.0095 + rnd() * 0.003) * STROKE_GAIN,
        angle: rnd() * Math.PI * 2,
        t0: Math.min(GROWTH.flower.t0 + flowerIndex * 0.005 + rnd() * 0.02, 0.95),
        t1: Math.min(GROWTH.flower.t0 + flowerIndex * 0.005 + GROWTH.flower.dur, 0.995),
        seed: rnd(),
      });
      flowerIndex += 1;
    };
    for (const center of clusters) {
      const perCluster = 2 + Math.floor(rnd() * 3);
      for (let k = 0; k < perCluster; k += 1) {
        if (flowers.length >= 24) break;
        // 簇内散开：小花的簇要挨得近才有"一簇"的样子，但不能糊成一团
        const spread = 0.012 + rnd() * 0.012;
        const dir = rnd() * Math.PI * 2;
        pushFlower(center.x + Math.cos(dir) * spread, center.y + Math.sin(dir) * spread * 0.8 + 0.006);
      }
    }
    // 不够下限时补到 18 朵
    for (const tip of shuffled) {
      if (flowers.length >= 18) break;
      const dir = rnd() * Math.PI * 2;
      const spread = 0.012 + rnd() * 0.014;
      pushFlower(tip.x + Math.cos(dir) * spread, tip.y + Math.sin(dir) * spread * 0.8);
    }
  }

  /* --------------------------------------------------- 地面墨晕（根） ---- */
  for (let i = 0; i < 4; i += 1) {
    earth.push({
      x: (i - 1.5) * 0.055 + (rnd() - 0.5) * 0.02,
      y: -0.006 - rnd() * 0.01,
      rx: 0.075 + rnd() * 0.045,
      ry: 0.018 + rnd() * 0.012,
      tone: 0.2,
      alpha: 0.24 + rnd() * 0.08,
      t0: GROWTH.trunk.t0,
      t1: GROWTH.trunk.t0 + 0.08,
      seed: rnd(),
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
  for (const f of flowers) {
    const r = f.size * 0.5;
    if (f.x - r < minX) minX = f.x - r;
    if (f.x + r > maxX) maxX = f.x + r;
    if (f.y + r > maxY) maxY = f.y + r;
  }

  return { branches, flowers, earth, bounds: { minX, maxX, minY, maxY } };
}

/**
 * 横向收窄一份骨架（窄屏构图）
 *
 * `k` 收树冠展开，`wScale` 收笔宽。窄屏必须两个一起收：
 * 树干的半宽是绝对尺寸，视口一窄，同一根干就占掉五分之一屏宽，
 * 看着像一根柱子；宽度也得按视口宽等比缩，比例才和桌面一致。
 */
export function squeezeX(skeleton: InkSkeleton, k: number, wScale = 1): InkSkeleton {
  const sx = (p: Point): Point => ({ x: p.x * k, y: p.y });
  return {
    branches: skeleton.branches.map((b) => ({
      ...b,
      points: b.points.map(sx),
      widths: wScale === 1 ? b.widths : b.widths.map((w) => w * wScale),
    })),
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
