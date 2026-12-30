/**
 * 把骨架里的每一笔变成「沿曲线连续采样的条带几何」（无 three 依赖，可单测）。
 *
 * 为什么不再是墨点：上一版沿笔路压一片重叠的软圆点，密集叠加后必然糊成
 * 一整根焦黑实心棒，边缘还会被无数圆形外晕叠出毛绒边。改成条带后：
 *   - 一笔就是一条连续的面，宽度沿长度严格单调收窄、收梢成尖；
 *   - 每个采样点只出左右两个顶点，顶点环不交叉，所以不会出现自交翻转的「黑刀刃」；
 *   - 横向软化、干笔飞白、浓淡渐变全部交给片元 shader，几何不参与。
 *
 * 顶点环不自交的判据不是「半宽小于点间距」（那会把主干压成一根细线，
 * 真机上就是「钢笔线」），而是曲率半径：h ≤ 弧长 / 转角。
 *
 * 所有笔合并进一个 BufferGeometry，一次 draw call。
 */

import type { InkBranch, InkSkeleton } from './skeleton';

export interface InkStrokeMesh {
  /** 三元组 xyz（z 恒为 0）：itemSize 必须是 3，否则 three 算包围球时会读到 NaN */
  position: Float32Array;
  /** -1 / +1：顶点在笔路的哪一边（片元用它算横向坐标） */
  side: Float32Array;
  /** 0..1：沿笔路的归一化弧长 */
  along: Float32Array;
  /** 该顶点开始落墨的滚动进度 */
  t: Float32Array;
  /** 1 = 叶笔（片元里把锥形条带收成纺锤，才像一片墨叶而不是箭头） */
  leaf: Float32Array;
  alpha: Float32Array;
  tone: Float32Array;
  dry: Float32Array;
  seed: Float32Array;
  index: Uint32Array;
  vertexCount: number;
  triangleCount: number;
}

/** 顶点预算：一笔平均 2×点数，全部加起来远低于这个上限 */
export const MAX_STROKE_VERTICES = 24000;

/** 曲率半径的留量：半宽最多用到局部曲率半径的这个比例 */
const CURVATURE_FILL = 0.72;

/** 几何比笔宽多留一点：软边、外洇、笔缘缺口都要落在三角形内部，
 * 否则会在几何边界处被硬裁，看着就是一圈白描边（像贴纸）。 */
export const STROKE_BLEED = 1.18;

function cleanPoints(branch: InkBranch): { pts: { x: number; y: number }[]; widths: number[] } {
  const pts: { x: number; y: number }[] = [];
  const widths: number[] = [];
  for (let i = 0; i < branch.points.length; i += 1) {
    const p = branch.points[i]!;
    const prev = pts[pts.length - 1];
    if (prev && Math.hypot(p.x - prev.x, p.y - prev.y) < 1e-5) continue;
    pts.push({ x: p.x, y: p.y });
    widths.push(Math.max(branch.widths[i] ?? 0, 0.00015));
  }
  return { pts, widths };
}

export function buildStrokeMesh(skeleton: InkSkeleton): InkStrokeMesh {
  const positions: number[] = [];
  const sides: number[] = [];
  const alongs: number[] = [];
  const ts: number[] = [];
  const leafs: number[] = [];
  const alphas: number[] = [];
  const tones: number[] = [];
  const drys: number[] = [];
  const seeds: number[] = [];
  const indices: number[] = [];
  let cursor = 0;

  for (const branch of skeleton.branches) {
    const { pts, widths } = cleanPoints(branch);
    const n = pts.length;
    if (n < 2) continue;

    // 累计弧长：along 用弧长归一化，笔的"生长前端"才不会忽快忽慢
    const s: number[] = [0];
    for (let i = 1; i < n; i += 1) {
      const a = pts[i - 1]!;
      const b = pts[i]!;
      s.push((s[i - 1] ?? 0) + Math.hypot(b.x - a.x, b.y - a.y));
    }
    const total = s[n - 1] ?? 0;
    if (total < 1e-5) continue;

    let prevTx = 0;
    let prevTy = 0;

    for (let i = 0; i < n; i += 1) {
      const prev = pts[Math.max(i - 1, 0)]!;
      const next = pts[Math.min(i + 1, n - 1)]!;
      let tx = next.x - prev.x;
      let ty = next.y - prev.y;
      const len = Math.hypot(tx, ty);
      if (len < 1e-9) {
        tx = prevTx || 1;
        ty = prevTy;
      } else {
        tx /= len;
        ty /= len;
      }

      // 转角：相邻两环切线的夹角。半宽不能超过「弧长 / 转角」（曲率半径），
      // 否则凹侧的顶点会翻过去、条带自交成刀刃。
      let dTheta = 0;
      if (i > 0) {
        const cross = prevTx * ty - prevTy * tx;
        const dot = prevTx * tx + prevTy * ty;
        dTheta = Math.abs(Math.atan2(cross, dot));
      }
      const segPrev = i > 0 ? Math.hypot(pts[i]!.x - pts[i - 1]!.x, pts[i]!.y - pts[i - 1]!.y) : Number.POSITIVE_INFINITY;
      const segNext = i < n - 1 ? Math.hypot(pts[i + 1]!.x - pts[i]!.x, pts[i + 1]!.y - pts[i]!.y) : Number.POSITIVE_INFINITY;
      const seg = Math.min(segPrev, segNext);
      const limit = dTheta > 1e-5 && Number.isFinite(seg) ? (seg / dTheta) * CURVATURE_FILL : Number.POSITIVE_INFINITY;

      // 骨架里的 widths 就是半宽，直接用
      const half = Math.min(widths[i]!, limit) * STROKE_BLEED;
      const nx = -ty;
      const ny = tx;
      const p = pts[i]!;
      const along = total > 0 ? (s[i] ?? 0) / total : 0;
      const t = branch.t0 + (branch.t1 - branch.t0) * along;

      for (const side of [-1, 1] as const) {
        positions.push(p.x + nx * half * side, p.y + ny * half * side, 0);
        sides.push(side);
        alongs.push(along);
        ts.push(t);
        leafs.push(branch.leaf ? 1 : 0);
        alphas.push(branch.alpha);
        tones.push(branch.tone);
        drys.push(branch.dry);
        seeds.push(branch.seed);
      }

      prevTx = tx;
      prevTy = ty;
    }

    for (let i = 0; i < n - 1; i += 1) {
      const a = cursor + i * 2;
      const b = a + 1;
      const c = a + 2;
      const d = a + 3;
      // 逆时针绕序：同一笔的所有三角形同向，翻折才会露馅
      indices.push(a, c, b, b, c, d);
    }
    cursor += n * 2;
  }

  return {
    position: new Float32Array(positions),
    side: new Float32Array(sides),
    along: new Float32Array(alongs),
    t: new Float32Array(ts),
    leaf: new Float32Array(leafs),
    alpha: new Float32Array(alphas),
    tone: new Float32Array(tones),
    dry: new Float32Array(drys),
    seed: new Float32Array(seeds),
    index: new Uint32Array(indices),
    vertexCount: cursor,
    triangleCount: indices.length / 3,
  };
}
