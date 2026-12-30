/**
 * 水墨生长树的绘制引擎（Canvas 2D）。
 *
 * 为什么放弃 Three.js 的三角形带方案：
 * 上一版沿骨架生成变宽闭合轮廓再三角化，一旦相邻环的宽度方向翻转或自交，
 * 三角形就会互相穿插，渲染出来是黑色刀刃与碎片——这不是调参能救的，是方案错。
 * 毛笔笔触的本质是「无数个半径连续变化的墨点重叠」，用 Canvas 2D 的圆点叠加
 * 天然连续、天然圆润，且能逐点控制浓淡，比几何轮廓更接近墨的真实形态。
 *
 * 为什么生长由指针驱动：
 * 自动播放的生长动画看完一遍就没有第二次，树也永远长成同一棵。
 * 这里把生长权交给指针——树朝指针方向延伸，停手就停笔，所以每次长出来的形态都不同。
 *
 * 坐标约定：本文件所有坐标与尺寸都是 CSS 像素，画布缩放由调用方通过
 * ctx.setTransform(dpr, 0, 0, dpr, 0, 0) 处理，避免两处都乘 dpr 导致尺寸翻倍。
 *
 * 两个容易踩的坑（都是实测踩过的）：
 * 1. 「一段枝条能接着长多少段」不能同时用来表示「分叉了几次」。早先把两者混成一个
 *    depth 字段，结果每条路径最多 5 段就到底，树永远只有一截矮芽。现在拆成：
 *    tier = 分叉代数（决定是否还允许分叉），vitality = 这支还能延伸几段。
 * 2. 延伸不能等上一段画完才允许。上一段画完约需 0.4 秒，用户连续划动时
 *    所有划动都会被丢掉，画布上什么都长不出来。
 */

/** 墨与纸的配色。亮色是白纸焦墨，暗色是夜纸淡墨，两套不是反相关系 */
export type Palette = {
  paper: string;
  /** 主墨，近根处最浓 */
  ink: string;
  /** 二级墨，中段枝条 */
  inkSoft: string;
  /** 淡墨，末梢 */
  inkFaint: string;
  blossom: string;
  blossomEdge: string;
  ground: string;
};

/** 枝头的花苞 */
export type Bud = {
  /** 沿枝条的位置 0~1 */
  t: number;
  /** 基础半径（CSS 像素） */
  size: number;
  /** 当前绽放程度 0~1 */
  open: number;
  /** 目标绽放程度，指针靠近时抬高 */
  target: number;
  angle: number;
  seed: number;
};

/** 一段枝条 */
export type Segment = {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  /** 起点笔宽（半径，CSS 像素） */
  w0: number;
  w1: number;
  /** 分叉代数：同向延伸不增，分叉才 +1 */
  tier: number;
  /** 生长进度 0~1 */
  grow: number;
  /** 每秒推进量 */
  speed: number;
  /** 墨色强度 0~1 */
  tone: number;
  /** 是否已画进静态层 */
  settled: boolean;
  parent: Segment | null;
  children: Segment[];
  buds: Bud[];
  /** 这支还能延伸几段，耗尽后分叉或收笔 */
  vitality: number;
};

export type TreeOptions = {
  /** 允许的分叉代数 */
  maxTier: number;
  /** 指针影响半径（CSS 像素） */
  reach: number;
  maxSegment: number;
  /** 每段的分叉概率，越高树越散 */
  branchChance: number;
  /** 同时存在的活跃枝头上限，防止手指乱划把树撑成一团 */
  maxTips: number;
  bloom: boolean;
};

export type Tree = {
  root: Segment | null;
  segments: Segment[];
  tips: Segment[];
  rand: () => number;
  opts: TreeOptions;
  width: number;
  height: number;
  originX: number;
  originY: number;
};

const TAU = Math.PI * 2;
const DEG = Math.PI / 180;

/** 32 位确定性随机，保证同一种子长出同一棵树 */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

/** 角度差归一到 -PI~PI，避免转向时绕远路 */
function angleDiff(target: number, current: number): number {
  let d = target - current;
  while (d > Math.PI) d -= TAU;
  while (d < -Math.PI) d += TAU;
  return d;
}

function newSegment(props: Partial<Segment> & {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  w0: number;
  w1: number;
  tier: number;
  parent: Segment | null;
}): Segment {
  return {
    grow: 0.14,
    speed: 2.4,
    tone: 1,
    settled: false,
    children: [],
    buds: [],
    vitality: 6,
    ...props,
  };
}

/**
 * 建树：底部只埋一截根桩，树冠等用户划动时长出来。
 * 不预生成整棵树，是因为预生成后无论怎么交互，看到的都是同一棵。
 */
export function createTree(
  seed: number,
  width: number,
  height: number,
  opts: Partial<TreeOptions> & { originXRatio?: number } = {},
): Tree {
  const rand = mulberry32(seed);
  const { originXRatio = 0.5, ...rest } = opts;
  const options: TreeOptions = {
    maxTier: 5,
    reach: 340,
    maxSegment: 28,
    branchChance: 0.56,
    maxTips: 22,
    bloom: true,
    ...rest,
  };

  const originX = width * originXRatio;
  const originY = height * 0.9;
  const trunkW = clamp(width * 0.0088, 8, 12.5);

  const rootSeg = newSegment({
    x0: originX,
    y0: originY,
    x1: originX + (rand() - 0.5) * 4,
    y1: originY - height * 0.075,
    w0: trunkW,
    w1: trunkW * 0.88,
    tier: 0,
    parent: null,
    grow: 0.24,
    speed: 2.2,
    tone: 1,
    // 主干该长几段取决于画布多高，写死一个数在不同屏幕上不是太短就是太长。
    // 但也不能太长：主干一直不分叉，画面上就是一根顶到天的黑柱，
    // 树味全在有层次的枝上。
    vitality: clamp(Math.round(height / 165), 4, 7),
  });

  return {
    root: rootSeg,
    segments: [rootSeg],
    tips: [rootSeg],
    rand,
    opts: options,
    width,
    height,
    originX,
    originY,
  };
}

/** 从某段的末端接出一段新枝 */
function attach(
  tree: Tree,
  parent: Segment,
  angle: number,
  length: number,
  opts: { branch: boolean; vitality: number },
): Segment {
  // 同向延伸时笔宽缓慢收细（长干才能保持厚度），分叉时明显降一档
  const decay = opts.branch ? 0.87 : 0.972;
  const w0 = Math.max(0.9, parent.w1 * decay);
  const tier = opts.branch ? parent.tier + 1 : parent.tier;

  const seg = newSegment({
    x0: parent.x1,
    y0: parent.y1,
    x1: parent.x1 + Math.cos(angle) * length,
    y1: parent.y1 + Math.sin(angle) * length,
    w0,
    w1: Math.max(0.7, w0 * (opts.branch ? 0.92 : 0.99)),
    tier,
    parent,
    // 越靠末梢写得越快，收笔才有扫出去的轻快感
    speed: 2.3 + tier * 0.5,
    // 层级越深墨越淡，形成由实到虚的过渡
    tone: clamp(1 - tier * 0.12, 0.5, 1),
    vitality: opts.vitality,
  });

  parent.children.push(seg);
  tree.segments.push(seg);

  const i = tree.tips.indexOf(parent);
  if (i >= 0) tree.tips.splice(i, 1);
  tree.tips.push(seg);

  // 枝头挂苞：分过叉的末梢才有花，主干上开花是假的
  if (tree.opts.bloom && tier >= 2 && opts.vitality <= 3 && tree.rand() < 0.5) {
    seg.buds.push({
      t: 0.7 + tree.rand() * 0.26,
      size: clamp(6.4 + tree.rand() * 3.4 - tier * 0.4, 4.2, 9.4),
      open: 0,
      target: 0,
      angle: angle + (tree.rand() - 0.5) * 1.2,
      seed: tree.rand() * 1000,
    });
  }

  return seg;
}

/** 在枝头处分叉：一左一右两支，各自带上新的生命力 */
function fork(tree: Tree, seg: Segment): void {
  if (seg.tier >= tree.opts.maxTier) {
    // 到了分叉上限就地收笔，从活跃枝头里摘掉
    const i = tree.tips.indexOf(seg);
    if (i >= 0) tree.tips.splice(i, 1);
    return;
  }

  const baseAngle = Math.atan2(seg.y1 - seg.y0, seg.x1 - seg.x0);
  const spread = (0.3 + tree.rand() * 0.26) * (tree.rand() < 0.5 ? 1 : -1);

  const segLen = tree.opts.maxSegment * (1 - seg.tier * 0.14);
  const a = attach(tree, seg, baseAngle + spread, segLen * 0.95, {
    branch: true,
    vitality: 5 + Math.floor(tree.rand() * 4),
  });
  attach(tree, a.parent ?? seg, baseAngle - spread * 0.6, segLen * 0.82, {
    branch: true,
    vitality: 5 + Math.floor(tree.rand() * 4),
  });

  // 枝头过多时淘汰最老的一个，避免手指乱划把树撑成一团
  while (tree.tips.length > tree.opts.maxTips) tree.tips.shift();
}

/** 让某一个枝头朝目标点延伸一段，返回新段 */
function growOne(tree: Tree, tip: Segment, px: number, py: number): Segment | null {
  // 生命力耗尽的枝头：分叉续命，本轮就此结束（分叉已产生新枝头）
  if (tip.vitality <= 0) {
    fork(tree, tip);
    return null;
  }

  const dist = Math.hypot(px - tip.x1, py - tip.y1);
  const curAngle = Math.atan2(tip.y1 - tip.y0, tip.x1 - tip.x0);
  const wantAngle = Math.atan2(py - tip.y1, px - tip.x1);
  // 主干（tier 0）几乎不跟指针拐弯，否则粗干会被鼠标拉成一条蛇
  const agility = tip.tier === 0 ? 0.1 : tip.tier === 1 ? 0.22 : 0.13;
  const turn = clamp(angleDiff(wantAngle, curAngle), -0.9, 0.9) * agility;
  // 末梢抖动要小：抖动一大，几段短线接起来就是锯齿
  const jitter = (tree.rand() - 0.5) * (tip.tier >= 2 ? 0.05 : 0.09);
  // 主干给一条固定的缓慢弧度，纯靠指针拉出来的主干太直，像一根木棍
  const curve = tip.tier === 0 ? Math.sin(tip.y1 * 0.012) * 0.07 : 0;
  const angle = curAngle + turn + jitter + curve;

  // 越靠末梢步子越短：末梢还用 28px 一段往前拉，画出来就是一根铁丝
  const segLen = tree.opts.maxSegment * (1 - tip.tier * 0.22);
  const length = clamp(Math.min(segLen, dist * 0.7), 6, segLen);

  const seg = attach(tree, tip, angle, length, { branch: false, vitality: tip.vitality - 1 });
  tip.vitality -= 1;

  // 长到一定程度主动分一次叉，树冠才张得开
  const forkChance = tree.opts.branchChance * (seg.tier >= 3 ? 0.3 : 1);
  if (seg.tier >= 1 && tree.rand() < forkChance) fork(tree, seg);

  return seg;
}

/**
 * 朝指针方向延伸。
 *
 * 朝向不是直接指向指针，而是当前方向向指针方向插值——否则树会被拉成一根直线，
 * 失去「树往上长」的本性。
 *
 * 关键：指针附近的多个枝头要一起长，只让最近那一支延伸，树就永远是一条单线，
 * 划得再久树冠也只有一根枝——实测树冠一直是秃的。
 */
export function extendToward(tree: Tree, px: number, py: number, steps = 1): void {
  const reach2 = tree.opts.reach * tree.opts.reach;

  for (let s = 0; s < steps; s++) {
    const near: { tip: Segment; d: number }[] = [];
    for (const tip of tree.tips) {
      const dx = px - tip.x1;
      const dy = py - tip.y1;
      const d = dx * dx + dy * dy;
      if (d <= reach2) near.push({ tip, d });
    }
    // 指针离所有枝头都太远时不长，避免树被远处一个点整棵拽过去
    if (near.length === 0) return;
    near.sort((a, b) => a.d - b.d);

    const primary = near[0];
    if (!primary) return;
    growOne(tree, primary.tip, px, py);

    // 次要生长挑「最久没长的那一支」而不是次近的那一支。
    // 原因：指针总在某一侧时，次近的枝也总是在同一侧，树冠就会全挤向一边，
    // 划得再久也长成一根偏头枝。attach 会把新段推到 tips 末尾，
    // 所以队首天然就是最久没被光顾的那支。
    const far = (tree.opts.reach * 1.75) ** 2;
    for (let k = 0; k < 2; k++) {
      const starved = tree.tips[k];
      if (!starved) break;
      const dx = px - starved.x1;
      const dy = py - starved.y1;
      if (dx * dx + dy * dy < far && tree.rand() < (k === 0 ? 0.72 : 0.4)) {
        growOne(tree, starved, px, py);
      }
    }
  }
}

/** 推进生长进度与花的绽放 */
export function updateTree(
  tree: Tree,
  dt: number,
  pointer: { x: number; y: number } | null,
): void {
  for (const seg of tree.segments) {
    if (seg.grow < 1) seg.grow = Math.min(1, seg.grow + dt * seg.speed);

    for (const bud of seg.buds) {
      // 指针靠近枝头时才开——花开是交互的结果，不是定时播放
      if (pointer) {
        const bx = lerp(seg.x0, seg.x1, bud.t);
        const by = lerp(seg.y0, seg.y1, bud.t);
        const d = Math.hypot(pointer.x - bx, pointer.y - by);
        bud.target = d < 100 ? 1 : d < 190 ? 0.55 : 0.12;
      } else {
        bud.target = 0.12;
      }
      // 开比合快，收的时候留缓冲，手感更自然
      const rate = bud.target > bud.open ? 5.5 : 2.2;
      bud.open += (bud.target - bud.open) * Math.min(1, dt * rate);
    }
  }
}

/* ------------------------------------------------------------------ */
/* 绘制                                                                */
/* ------------------------------------------------------------------ */

/**
 * 画一段枝条：沿段长密集采样，每个采样点画三层同心圆（外晕 / 过渡 / 墨芯）。
 *
 * 为什么用圆点叠加而不是 lineTo：
 * 线段只能有一个 lineWidth，画出来等宽硬边；圆点可以逐点改半径与透明度，
 * 于是同一笔里能看到起笔重、中段饱满、收梢渐淡，边缘还有洇开的外晕。
 */
function drawSegment(ctx: CanvasRenderingContext2D, seg: Segment, palette: Palette): void {
  const len = Math.hypot(seg.x1 - seg.x0, seg.y1 - seg.y0);
  const upto = seg.grow;
  if (upto <= 0.01 || len <= 0) return;

  // 采样步长按笔宽自适应：粗干要密，否则能看出颗粒
  const step = clamp(seg.w0 * 0.5, 1.2, 4);
  const count = Math.max(3, Math.ceil((len / step) * upto));
  const ink =
    seg.tier === 0 ? palette.ink : seg.tier <= 2 ? palette.inkSoft : palette.inkFaint;

  // 法线与偏移方向按段起点定，同一段每次重绘都一致，不会闪
  const nx = -(seg.y1 - seg.y0) / len;
  const ny = (seg.x1 - seg.x0) / len;

  // 粗干不能只用一条中心线画。
  // 单条路径无论怎么改半径，始终是等宽圆管，在纸上就是一根钢管；
  // 真实树干是几笔墨落下去叠出来的：位置略错开、粗细不同、浓淡不同，
  // 叠完中心实、边沿散，边缘自然不齐——这才是「树干」而不是「管子」。
  const passes = seg.tier === 0 ? 4 : seg.tier === 1 ? 2 : 1;
  const passAlpha = passes === 1 ? 1 : 0.46;

  for (let pass = 0; pass < passes; pass++) {
    const mid = (passes - 1) / 2;
    // 偏移与半径都按笔宽缩放，换画布尺寸时比例不变
    const passOff = passes === 1 ? 0 : (pass - mid) * 0.32;
    const passW = passes === 1 ? 1 : 0.6 + 0.07 * pass;

    for (let i = 0; i <= count; i++) {
      const t = (i / count) * upto;
      const px0 = lerp(seg.x0, seg.x1, t);
      const py0 = lerp(seg.y0, seg.y1, t);

      // 提按的相位必须用世界坐标，不能用「段内 0~1」。
      // 用段内相位时每一段都自成一个两头细中间鼓的香肠形，段与段的接缝处收窄；
      // 主干由几十段拼成，接缝一多，放大看就是一条串珠，非常显眼。
      const phase = px0 * 0.09 + py0 * 0.13;
      const belly = 1 + 0.09 * Math.sin(phase * 2.1);
      const wob = 1 + 0.05 * Math.sin(phase * 2.3 + seg.tier);
      const baseW = lerp(seg.w0, seg.w1, t) * belly * wob;

      // 干笔的毛刺：边缘不是光滑曲线，逐点给半径一点哈希噪声（位置固定，不是随机）
      const h2 = Math.sin(px0 * 7.31 + py0 * 3.77) * 43758.5453;
      const grain = 1 + ((h2 - Math.floor(h2)) - 0.5) * 0.1;

      const w = baseW * passW * grain;
      const x = px0 + nx * baseW * passOff;
      const y = py0 + ny * baseW * passOff;

      // 起笔一顿、收梢一淡，是毛笔最基本的节奏。
      // 但只对「这一支笔的头和尾」生效：每段都顿一下、淡一下，
      // 段接缝处就会周期性变浅，整根主干看起来像一节节的珠子。
      const headIn = seg.parent === null && t < 0.1 ? 0.72 + (t / 0.1) * 0.28 : 1;
      const tailOut =
        seg.children.length === 0 && t > 0.84 ? 1 - ((t - 0.84) / 0.16) * 0.7 : 1;
      // 浓淡由这一笔的层级决定（attach 里按 tier 赋给 tone），不按段内位置衰减：
      // 按段衰减同样会在接缝处明暗跳变
      const tone = seg.tone * headIn * tailOut * passAlpha;

      // 干笔飞白：用位置哈希（不是每次随机的 Math.random），保证重绘时缝隙位置固定。
      // 只在笔画够粗时才飞白：细枝本身只有两三个像素宽，跳过采样点就是断线，
      // 一串断点连起来像虚线珠子，反而不像墨。
      if (seg.tier >= 2 && w > 3.2) {
        const h = Math.sin(x * 12.9898 + y * 78.233) * 43758.5453;
        if (h - Math.floor(h) < 0.18) continue;
      }

      // 外晕：宽而极淡，模拟墨在纸上的洇开
      ctx.globalAlpha = 0.024 * tone;
      ctx.fillStyle = ink;
      ctx.beginPath();
      ctx.arc(x, y, w * 1.7, 0, TAU);
      ctx.fill();

      // 过渡层：软边，避免外晕与墨芯之间出现硬阶
      ctx.globalAlpha = 0.13 * tone;
      ctx.beginPath();
      ctx.arc(x, y, w * 1.32, 0, TAU);
      ctx.fill();

      // 墨芯
      ctx.globalAlpha = (0.3 + 0.4 * seg.tone) * tone;
      ctx.beginPath();
      ctx.arc(x, y, w, 0, TAU);
      ctx.fill();
    }
  }

  ctx.globalAlpha = 1;
  void DEG;
}

/**
 * 画一朵写意花：没骨画法。
 *
 * 不用描边的花瓣轮廓，而是几团大小不等的淡红晕按圆周交错叠开，
 * 中心再点两三个浓点当花蕊。之前用尖头贝塞尔捏花瓣，
 * 缩小到 5px 以下时尖角会糊成一个小叉，像贴图碎屑；墨晕不会。
 */
function drawBlossom(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  bud: Bud,
  palette: Palette,
): void {
  const open = bud.open;
  if (open < 0.03) return;

  const r = bud.size * (0.45 + open * 1.05);
  const sr = mulberry32(Math.floor(bud.seed));
  const petals = 5;

  ctx.save();
  ctx.translate(x, y);

  for (let i = 0; i < petals; i++) {
    // 角度与半径都带抖动，花瓣才不像是用圆规画的
    const a = (i / petals) * TAU + (sr() - 0.5) * 0.5;
    const dist = r * (0.36 + sr() * 0.22);
    const cx = Math.cos(a) * dist;
    const cy = Math.sin(a) * dist;
    const pr = r * (0.4 + sr() * 0.26);

    const grad = ctx.createRadialGradient(cx, cy, 0, cx, cy, pr);
    grad.addColorStop(0, palette.blossom);
    grad.addColorStop(0.42, palette.blossom);
    grad.addColorStop(1, 'rgba(255,255,255,0)');

    ctx.globalAlpha = 0.37 * open;
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(cx, cy, pr, 0, TAU);
    ctx.fill();
  }

  // 花心：一小团浓色压住花瓣交叠处，花才有重量
  ctx.globalAlpha = 0.58 * open;
  ctx.fillStyle = palette.blossomEdge;
  ctx.beginPath();
  ctx.arc(0, 0, Math.max(0.8, r * 0.26), 0, TAU);
  ctx.fill();

  // 花蕊：两三个更小的浓点
  ctx.globalAlpha = 0.62 * open;
  for (let i = 0; i < 3; i++) {
    const a = sr() * TAU;
    const d = r * (0.14 + sr() * 0.12);
    ctx.beginPath();
    ctx.arc(Math.cos(a) * d, Math.sin(a) * d, Math.max(0.45, r * 0.09), 0, TAU);
    ctx.fill();
  }

  ctx.restore();
  ctx.globalAlpha = 1;
}

/** 地面：几笔横向扫过、两端淡出的土坡，不是一条直线 */
function drawGround(ctx: CanvasRenderingContext2D, tree: Tree, palette: Palette): void {
  const { width, originX, originY } = tree;
  const rand = mulberry32(20260822);

  for (let k = 0; k < 3; k++) {
    const y = originY + (k - 1) * 4;
    const halfW = width * (0.12 + k * 0.05);
    const steps = 200;
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      // 中间实、两端虚，一笔扫出去的样子
      const fade = Math.sin(t * Math.PI) ** 1.7;
      const x = originX - halfW + t * halfW * 2;
      const jitter = (rand() - 0.5) * 0.8;
      const w = (1.7 + k * 1.1) * fade;
      ctx.globalAlpha = 0.2 * fade * (1 - k * 0.18);
      ctx.fillStyle = palette.ground;
      ctx.beginPath();
      ctx.arc(x, y + jitter, Math.max(0.3, w), 0, TAU);
      ctx.fill();
    }
  }
  ctx.globalAlpha = 1;
}

/** 只画花（花是动态的，不能进静态层） */
export function drawBuds(
  ctx: CanvasRenderingContext2D,
  tree: Tree,
  palette: Palette,
  segments?: Segment[],
): void {
  for (const seg of segments ?? tree.segments) {
    for (const bud of seg.buds) {
      drawBlossom(
        ctx,
        lerp(seg.x0, seg.x1, bud.t),
        lerp(seg.y0, seg.y1, bud.t),
        bud,
        palette,
      );
    }
  }
}

/** 整棵树：土 → 枝 → 花（顺序即层次）。细枝后画，压在上面符合墨的堆叠习惯 */
export function drawTree(
  ctx: CanvasRenderingContext2D,
  tree: Tree,
  palette: Palette,
  opts: { ground?: boolean; only?: Segment[]; buds?: boolean } = {},
): void {
  ctx.globalAlpha = 1;
  if (opts.ground) drawGround(ctx, tree, palette);

  const list = opts.only ?? tree.segments;
  const ordered = [...list].sort((a, b) => a.tier - b.tier);
  for (const seg of ordered) drawSegment(ctx, seg, palette);
  if (opts.buds !== false) drawBuds(ctx, tree, palette, ordered);
}

/** 亮色：白纸焦墨 */
export const LIGHT_PALETTE: Palette = {
  paper: '#ffffff',
  ink: 'rgb(24,22,20)',
  inkSoft: 'rgb(48,44,40)',
  inkFaint: 'rgb(96,88,80)',
  blossom: 'rgb(198,96,82)',
  blossomEdge: 'rgb(148,50,40)',
  ground: 'rgb(70,64,58)',
};

/** 暗色：夜纸淡墨。墨色提亮、层次关系保留，不是简单反相 */
export const DARK_PALETTE: Palette = {
  paper: '#111110',
  ink: 'rgb(238,234,224)',
  inkSoft: 'rgb(198,192,180)',
  inkFaint: 'rgb(130,124,114)',
  blossom: 'rgb(228,148,128)',
  blossomEdge: 'rgb(200,100,84)',
  ground: 'rgb(184,178,166)',
};

/** 树的一份快照统计，供验收使用 */
export function snapshotTree(tree: Tree): {
  segments: number;
  buds: number;
  tips: number;
  maxTier: number;
} {
  let buds = 0;
  let maxTier = 0;
  for (const s of tree.segments) {
    buds += s.buds.length;
    if (s.tier > maxTier) maxTier = s.tier;
  }
  return { segments: tree.segments.length, buds, tips: tree.tips.length, maxTier };
}
