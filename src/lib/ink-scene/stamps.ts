/**
 * 把骨架笔触铺成一团"墨点"（brush stamps）。
 *
 * 为什么不用三角带填充：宽度一大，三角带就是一块多边形色板，边缘再柔也能看出
 * "板"的直边和切角。真毛笔是沿着笔路连续压印的，所以这里沿每笔的弧长按半宽的
 * 比例步进压印一堆软边墨点：重叠处自然变浓、边缘自然毛掉，飞白靠随机减淡实现。
 *
 * 全部墨点合成一个 InstancedBufferGeometry，仍然只占 1 次 draw call。
 */

import type { InkSkeleton, Point } from './skeleton';

export interface StampCloud {
  count: number;
  pos: Float32Array;
  radius: Float32Array;
  rot: Float32Array;
  t: Float32Array;
  alpha: Float32Array;
  tone: Float32Array;
  seed: Float32Array;
  dry: Float32Array;
  leaf: Float32Array;
  wash: Float32Array;
  aspect: Float32Array;
}

export const MAX_STAMPS = 26000;

/** 晕染团是否参与绘制（默认关闭：满帧率优先） */
export const WASH_ENABLED = false;

function smooth01(x: number): number {
  const t = Math.min(Math.max((x + 1) / 2, 0), 1);
  return t * t * (3 - 2 * t);
}

function rndFrom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface Walker {
  points: Point[];
  widths: number[];
}

function interpolate(walker: Walker, distance: number): { p: Point; w: number; total: number } {
  const { points, widths } = walker;
  let acc = 0;
  for (let i = 0; i < points.length - 1; i += 1) {
    const a = points[i] ?? { x: 0, y: 0 };
    const b = points[i + 1] ?? a;
    const seg = Math.hypot(b.x - a.x, b.y - a.y);
    if (acc + seg >= distance || i === points.length - 2) {
      const f = seg > 1e-9 ? Math.min(Math.max((distance - acc) / seg, 0), 1) : 0;
      const wa = widths[i] ?? 0;
      const wb = widths[i + 1] ?? wa;
      return {
        p: { x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f },
        w: wa + (wb - wa) * f,
        total: acc + seg,
      };
    }
    acc += seg;
  }
  const last = points[points.length - 1] ?? { x: 0, y: 0 };
  return { p: last, w: widths[widths.length - 1] ?? 0, total: acc };
}

function polylineLength(walker: Walker): number {
  let total = 0;
  for (let i = 0; i < walker.points.length - 1; i += 1) {
    const a = walker.points[i] ?? { x: 0, y: 0 };
    const b = walker.points[i + 1] ?? a;
    total += Math.hypot(b.x - a.x, b.y - a.y);
  }
  return total;
}

/** 生成墨点云；纯函数，同样的 seed 得到同样的墨点分布 */
export function buildStampCloud(skeleton: InkSkeleton): StampCloud {
  const cloud: StampCloud = {
    count: 0,
    pos: new Float32Array(MAX_STAMPS * 2),
    radius: new Float32Array(MAX_STAMPS),
    rot: new Float32Array(MAX_STAMPS),
    t: new Float32Array(MAX_STAMPS),
    alpha: new Float32Array(MAX_STAMPS),
    tone: new Float32Array(MAX_STAMPS),
    seed: new Float32Array(MAX_STAMPS),
    dry: new Float32Array(MAX_STAMPS),
    leaf: new Float32Array(MAX_STAMPS),
    wash: new Float32Array(MAX_STAMPS),
    aspect: new Float32Array(MAX_STAMPS),
  };

  let cursor = 0;
  const emit = (
    x: number,
    y: number,
    radius: number,
    t: number,
    alpha: number,
    tone: number,
    seed: number,
    dry: number,
    leaf: number,
    wash = 0,
    aspect = 1,
  ): void => {
    if (cursor >= MAX_STAMPS) return;
    cloud.pos[cursor * 2] = x;
    cloud.pos[cursor * 2 + 1] = y;
    cloud.radius[cursor] = radius;
    cloud.rot[cursor] = seed * Math.PI * 2;
    cloud.t[cursor] = Math.min(Math.max(t, 0), 1);
    cloud.alpha[cursor] = alpha;
    cloud.tone[cursor] = tone;
    cloud.seed[cursor] = seed;
    cloud.dry[cursor] = dry;
    cloud.leaf[cursor] = leaf;
    cloud.wash[cursor] = wash;
    cloud.aspect[cursor] = aspect;
    cursor += 1;
  };

  // 淡墨晕染团：保留在骨架里做构图记录，但当前不绘制——满帧时它会拖垮填充率，
  // 而树冠的墨色已经由点叶承担。需要重新启用时把 WASH_ENABLED 打开即可。
  for (const w of (WASH_ENABLED ? skeleton.washes : [])) {
    const rnd = rndFrom(Math.round(w.seed * 4294967) + 7717);
    emit(w.x, w.y, w.r * 0.5, w.t0, 0.9, w.tone, rnd(), 0, 1, 1);
  }

  for (const branch of skeleton.branches) {
    const rnd = rndFrom(branch.seed * 4294967 + 12345);
    const walker: Walker = { points: branch.points, widths: branch.widths };
    const total = polylineLength(walker);
    if (total <= 1e-6) continue;

    const leaf = branch.leaf ? 1 : 0;

    // 步进按"当前半宽"算：用整笔的最大宽度会让梢部点间距大于半径，墨就断成珠子
    let d = 0;
    let guard = 0;
    while (d <= total && guard < 5000) {
      const { p, w } = interpolate(walker, d);
      const along = Math.min(d / total, 1);
      const t = branch.t0 + (branch.t1 - branch.t0) * along;

      // 沿笔向的干湿起伏：干处整片减淡，就是飞白
      const wet = 0.55 + 0.45 * Math.sin(along * 5.1 + branch.seed * 6.283);
      const dryCut = rnd() < branch.dry * 0.45 ? 0.42 : 1;

      const baseAlpha = leaf ? 0.44 : branch.depth === 0 ? 0.86 : branch.depth === 1 ? 0.68 : branch.depth === 2 ? 0.56 : 0.52;
      const alpha = baseAlpha * (0.72 + 0.28 * wet) * dryCut;
      const taperTone = branch.depth >= 1 ? 1 - 0.28 * along : 1 - 0.12 * along;
      const tone = Math.min(branch.tone * taperTone * (0.9 + rnd() * 0.2), 1);
      const radius = leaf ? w * (1.15 + rnd() * 0.2) : w * (1.02 + rnd() * 0.1);

      emit(p.x, p.y, radius, t, alpha, tone, rnd(), branch.dry, leaf, 0, leaf ? 2.1 + rnd() * 0.7 : 1.0);

      // 粗笔：沿两侧再压两点稀薄的皴擦，笔肚子里才有层次
      if (!leaf && w > 0.016 && branch.depth > 0) {
        const ang = Math.atan2(
          (branch.points[1]?.y ?? 0) - (branch.points[0]?.y ?? 0),
          (branch.points[1]?.x ?? 0) - (branch.points[0]?.x ?? 0),
        );
        for (const side of [-1, 1]) {
          const offset = w * (0.4 + rnd() * 0.24) * side;
          // 纵向条状的干笔：沿笔向慢慢衰减，形成一条露纸的飞白，而不是均匀的灰
          const streak = 0.82 + 0.18 * smooth01(Math.sin(along * 3.1 + side * 1.7 + branch.seed * 5.3));
          emit(
            p.x - Math.sin(ang) * offset,
            p.y + Math.cos(ang) * offset,
            w * (0.5 + rnd() * 0.2),
            t,
            alpha * 0.6 * streak,
            Math.min(tone * (0.84 + rnd() * 0.18), 1),
            rnd(),
            Math.min(branch.dry + 0.2, 1),
            leaf,
          );
        }
      }

      d += leaf ? 0.0026 : Math.max(0.0022, 0.26 * w);
      guard += 1;
    }
  }

  cloud.count = cursor;
  return cloud;
}
