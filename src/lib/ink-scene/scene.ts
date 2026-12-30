/**
 * 首页水墨场景（three.js）。只在浏览器里跑，由组件动态 import。
 *
 * 绘制预算：宣纸底（含远山薄雾）1 次 draw + 枝干墨带 1 次 + 地面墨晕 1 次 +
 * 梅瓣 instanced 1 次 + 落花 instanced 1 次 = 5 次 draw call。
 * 所有枝干合并进一个 BufferGeometry，不用逐枝 Mesh，也不开任何后处理。
 *
 * 构图：地平线固定在视口底部 12%，树身（骨架 x=0）对齐视口中心，
 * 树干底部落在地平线上、根笔扎到线以下；树高按可见高度撑满，四周留白。
 *
 * 生长只认一个入口：setProgress()。没有计时器、没有自动补完，
 * 进度不动，树就停在原处。
 */

import * as THREE from 'three';

import {
  HORIZON_RATIO,
  TRUNK_TOP_SCREEN,
  TRUNK_TOP_Y,
  VIEW_HEIGHT,
  buildSkeleton,
  squeezeX,
  type InkSkeleton,
} from './skeleton';
import { buildStrokeMesh } from './strokes';
import {
  earthFragmentShader,
  earthVertexShader,
  flowerFragmentShader,
  flowerVertexShader,
  inkFragmentShader,
  inkVertexShader,
  paperFragmentShader,
  paperVertexShader,
  petalFragmentShader,
  petalVertexShader,
} from './shaders';

export type InkTheme = 'light' | 'dark';

export interface InkPalette {
  paper: string;
  paperDeep: string;
  inkDeep: string;
  inkLight: string;
  petal: string;
  petalDeep: string;
}

export const LIGHT_PALETTE: InkPalette = {
  paper: '#FAF7EF',
  paperDeep: '#F0EADC',
  inkDeep: '#0D0C0B',
  inkLight: '#4A4641',
  /** 极淡胭脂：低饱和、偏灰粉，不是亮粉 */
  petal: '#D8C6C2',
  petalDeep: '#C0ADA8',
};

export const DARK_PALETTE: InkPalette = {
  paper: '#17150F',
  paperDeep: '#100E0A',
  inkDeep: '#F0EBE1',
  inkLight: '#8A8276',
  petal: '#A9857F',
  petalDeep: '#7C5852',
};

export interface InkSceneOptions {
  seed: number;
  theme: InkTheme;
  reducedMotion: boolean;
}

export interface InkSceneStats {
  fps: number;
  drawCalls: number;
  triangles: number;
  progress: number;
}

export interface InkSceneHandle {
  setProgress(progress: number): void;
  setTheme(theme: InkTheme): void;
  resize(): void;
  getStats(): InkSceneStats;
  dispose(): void;
}

type Uniform<T> = { value: T };
/** 让自家的 uniform 组能直接塞进 ShaderMaterial（它要求索引签名） */
type UniformsRecord = Record<string, THREE.IUniform>;

interface InkUniforms extends UniformsRecord {
  uProgress: Uniform<number>;
  uInkDeep: Uniform<THREE.Vector3>;
  uInkLight: Uniform<THREE.Vector3>;
}

interface EarthUniforms extends UniformsRecord {
  uProgress: Uniform<number>;
  uInkDeep: Uniform<THREE.Vector3>;
  uInkLight: Uniform<THREE.Vector3>;
}

interface FlowerUniforms extends UniformsRecord {
  uProgress: Uniform<number>;
  uPetal: Uniform<THREE.Vector3>;
  uPetalDeep: Uniform<THREE.Vector3>;
  uInkDeep: Uniform<THREE.Vector3>;
}

interface PetalUniforms extends UniformsRecord {
  uTime: Uniform<number>;
  uPetalOn: Uniform<number>;
  uPetal: Uniform<THREE.Vector3>;
}

interface PaperUniforms extends UniformsRecord {
  uPaper: Uniform<THREE.Vector3>;
  uPaperDeep: Uniform<THREE.Vector3>;
  uInk: Uniform<THREE.Vector3>;
  uAspect: Uniform<number>;
  uTime: Uniform<number>;
  uHaze: Uniform<number>;
}

interface Variant {
  group: THREE.Group;
  bounds: InkSkeleton['bounds'];
  inkUniforms: InkUniforms;
  earthUniforms: EarthUniforms;
  flowerUniforms: FlowerUniforms;
  petalUniforms: PetalUniforms;
  materials: THREE.ShaderMaterial[];
}

/** 视口比这个更瘦就换成收窄树冠的窄屏构图，避免横向溢出 */
const COMPACT_ASPECT = 0.86;
const WIDE_SQUEEZE = 0.3;
/** 窄屏笔宽缩放：390 宽视口下主干仍约视口宽 5% */
const COMPACT_WIDTH_SCALE = 0.3;
/** 树梢到视口顶部之间留的空白比例 */
export const PETAL_COUNT = 30;

function srgbToLinear(channel: number): number {
  // 渲染器按 sRGB 输出，uniform 必须是线性值；直接 /255 会让所有深色被整体提亮成灰
  return channel <= 0.04045 ? channel / 12.92 : Math.pow((channel + 0.055) / 1.055, 2.4);
}

function hexToVec3(hex: string): THREE.Vector3 {
  const value = hex.replace('#', '');
  return new THREE.Vector3(
    srgbToLinear(parseInt(value.slice(0, 2), 16) / 255),
    srgbToLinear(parseInt(value.slice(2, 4), 16) / 255),
    srgbToLinear(parseInt(value.slice(4, 6), 16) / 255),
  );
}

/** 一张 -0.5~0.5 的单位面片：instanced 用 */
function unitPlane(): THREE.PlaneGeometry {
  return new THREE.PlaneGeometry(1, 1);
}

export function createInkScene(canvas: HTMLCanvasElement, options: InkSceneOptions): InkSceneHandle {
  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: true,
    alpha: true,
    powerPreference: 'high-performance',
  });
  renderer.setClearAlpha(0);

  const scene = new THREE.Scene();
  const camera = new THREE.OrthographicCamera(-0.5, 0.5, 0.5, -0.5, -10, 10);

  let palette: InkPalette = options.theme === 'dark' ? DARK_PALETTE : LIGHT_PALETTE;

  /* ---------------------------------------------------------- 宣纸底 ---- */
  const paperUniforms: PaperUniforms = {
    uPaper: { value: hexToVec3(palette.paper) },
    uPaperDeep: { value: hexToVec3(palette.paperDeep) },
    uInk: { value: hexToVec3(palette.inkLight) },
    uAspect: { value: 1 },
    uTime: { value: 0 },
    uHaze: { value: options.reducedMotion ? 0.55 : 1 },
  };
  const paperMaterial = new THREE.ShaderMaterial({
    uniforms: paperUniforms,
    vertexShader: paperVertexShader,
    fragmentShader: paperFragmentShader,
    depthTest: false,
    depthWrite: false,
  });
  const paperMesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), paperMaterial);
  paperMesh.renderOrder = -10;
  paperMesh.frustumCulled = false;
  scene.add(paperMesh);

  /* ------------------------------------------------------------ 树 ---- */
  const wide = buildSkeleton(options.seed);
  const compact = squeezeX(wide, WIDE_SQUEEZE, COMPACT_WIDTH_SCALE);

  const buildVariant = (skeleton: InkSkeleton): Variant => {
    const group = new THREE.Group();

    /* ---- 枝干：所有条带合成一个 BufferGeometry，一次 draw call ---- */
    const strokes = buildStrokeMesh(skeleton);
    const strokeGeometry = new THREE.BufferGeometry();
    strokeGeometry.setAttribute('position', new THREE.Float32BufferAttribute(strokes.position, 3));
    strokeGeometry.setAttribute('aSide', new THREE.Float32BufferAttribute(strokes.side, 1));
    strokeGeometry.setAttribute('aAlong', new THREE.Float32BufferAttribute(strokes.along, 1));
    strokeGeometry.setAttribute('aT', new THREE.Float32BufferAttribute(strokes.t, 1));
    strokeGeometry.setAttribute('aLeaf', new THREE.Float32BufferAttribute(strokes.leaf, 1));
    strokeGeometry.setAttribute('aAlpha', new THREE.Float32BufferAttribute(strokes.alpha, 1));
    strokeGeometry.setAttribute('aTone', new THREE.Float32BufferAttribute(strokes.tone, 1));
    strokeGeometry.setAttribute('aDry', new THREE.Float32BufferAttribute(strokes.dry, 1));
    strokeGeometry.setAttribute('aSeed', new THREE.Float32BufferAttribute(strokes.seed, 1));
    strokeGeometry.setIndex(new THREE.BufferAttribute(strokes.index, 1));

    const inkUniforms: InkUniforms = {
      uProgress: { value: 0 },
      uInkDeep: { value: hexToVec3(palette.inkDeep) },
      uInkLight: { value: hexToVec3(palette.inkLight) },
    };
    const inkMaterial = new THREE.ShaderMaterial({
      uniforms: inkUniforms,
      vertexShader: inkVertexShader,
      fragmentShader: inkFragmentShader,
      transparent: true,
      depthTest: false,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const branchMesh = new THREE.Mesh(strokeGeometry, inkMaterial);
    branchMesh.frustumCulled = false;
    branchMesh.renderOrder = 0;
    group.add(branchMesh);

    /* ---- 地面墨晕：树根扎进土里那一圈化开的淡墨 ---- */
    const earthCount = Math.max(skeleton.earth.length, 1);
    const earthGeometry = new THREE.InstancedBufferGeometry();
    const earthPlane = unitPlane();
    earthGeometry.index = earthPlane.index;
    earthGeometry.setAttribute('position', earthPlane.getAttribute('position'));
    earthGeometry.setAttribute('uv', earthPlane.getAttribute('uv'));

    const eOffset = new Float32Array(earthCount * 2);
    const eScale = new Float32Array(earthCount * 2);
    const eTone = new Float32Array(earthCount);
    const eAlpha = new Float32Array(earthCount);
    const eT = new Float32Array(earthCount);
    const eSeed = new Float32Array(earthCount);
    skeleton.earth.forEach((item, i) => {
      eOffset[i * 2] = item.x;
      eOffset[i * 2 + 1] = item.y;
      eScale[i * 2] = item.rx;
      eScale[i * 2 + 1] = item.ry;
      eTone[i] = item.tone;
      eAlpha[i] = item.alpha;
      eT[i] = item.t0;
      eSeed[i] = item.seed;
    });
    earthGeometry.setAttribute('aOffset', new THREE.InstancedBufferAttribute(eOffset, 2));
    earthGeometry.setAttribute('aScale', new THREE.InstancedBufferAttribute(eScale, 2));
    earthGeometry.setAttribute('aTone', new THREE.InstancedBufferAttribute(eTone, 1));
    earthGeometry.setAttribute('aAlpha', new THREE.InstancedBufferAttribute(eAlpha, 1));
    earthGeometry.setAttribute('aT', new THREE.InstancedBufferAttribute(eT, 1));
    earthGeometry.setAttribute('aSeed', new THREE.InstancedBufferAttribute(eSeed, 1));
    earthGeometry.instanceCount = earthCount;

    const earthUniforms: EarthUniforms = {
      uProgress: { value: 0 },
      uInkDeep: { value: hexToVec3(palette.inkDeep) },
      uInkLight: { value: hexToVec3(palette.inkLight) },
    };
    const earthMaterial = new THREE.ShaderMaterial({
      uniforms: earthUniforms,
      vertexShader: earthVertexShader,
      fragmentShader: earthFragmentShader,
      transparent: true,
      depthTest: false,
      depthWrite: false,
    });
    const earthMesh = new THREE.Mesh(earthGeometry, earthMaterial);
    earthMesh.frustumCulled = false;
    // 压在枝干下面：土地是背景，不能盖住树根
    earthMesh.renderOrder = -1;
    group.add(earthMesh);

    /* ---- 梅花：一朵一个实例 ---- */
    const flowerCount = Math.max(skeleton.flowers.length, 1);
    const flowerGeometry = new THREE.InstancedBufferGeometry();
    const flowerPlane = unitPlane();
    flowerGeometry.index = flowerPlane.index;
    flowerGeometry.setAttribute('position', flowerPlane.getAttribute('position'));
    flowerGeometry.setAttribute('uv', flowerPlane.getAttribute('uv'));

    const fOffset = new Float32Array(flowerCount * 2);
    const fSize = new Float32Array(flowerCount);
    const fRot = new Float32Array(flowerCount);
    const fT = new Float32Array(flowerCount);
    const fSeed = new Float32Array(flowerCount);
    skeleton.flowers.forEach((flower, i) => {
      fOffset[i * 2] = flower.x;
      fOffset[i * 2 + 1] = flower.y;
      fSize[i] = flower.size;
      fRot[i] = flower.angle;
      fT[i] = flower.t0;
      fSeed[i] = flower.seed;
    });
    flowerGeometry.setAttribute('aOffset', new THREE.InstancedBufferAttribute(fOffset, 2));
    flowerGeometry.setAttribute('aSize', new THREE.InstancedBufferAttribute(fSize, 1));
    flowerGeometry.setAttribute('aRot', new THREE.InstancedBufferAttribute(fRot, 1));
    flowerGeometry.setAttribute('aT', new THREE.InstancedBufferAttribute(fT, 1));
    flowerGeometry.setAttribute('aSeed', new THREE.InstancedBufferAttribute(fSeed, 1));
    flowerGeometry.instanceCount = flowerCount;

    const flowerUniforms: FlowerUniforms = {
      uProgress: { value: 0 },
      uPetal: { value: hexToVec3(palette.petal) },
      uPetalDeep: { value: hexToVec3(palette.petalDeep) },
      uInkDeep: { value: hexToVec3(palette.inkDeep) },
    };
    const flowerMaterial = new THREE.ShaderMaterial({
      uniforms: flowerUniforms,
      vertexShader: flowerVertexShader,
      fragmentShader: flowerFragmentShader,
      transparent: true,
      depthTest: false,
      depthWrite: false,
    });
    const flowerMesh = new THREE.Mesh(flowerGeometry, flowerMaterial);
    flowerMesh.frustumCulled = false;
    flowerMesh.renderOrder = 1;
    group.add(flowerMesh);

    /* ---- 落花：上限 30 片，只在开花之后才允许落下 ---- */
    const petalGeometry = new THREE.InstancedBufferGeometry();
    const petalPlane = unitPlane();
    petalGeometry.index = petalPlane.index;
    petalGeometry.setAttribute('position', petalPlane.getAttribute('position'));
    petalGeometry.setAttribute('uv', petalPlane.getAttribute('uv'));

    const pOffset = new Float32Array(PETAL_COUNT * 2);
    const pPhase = new Float32Array(PETAL_COUNT);
    const pSpeed = new Float32Array(PETAL_COUNT);
    const pRot = new Float32Array(PETAL_COUNT);
    const pLen = new Float32Array(PETAL_COUNT);
    const sources: { x: number; y: number }[] =
      skeleton.flowers.length > 0 ? skeleton.flowers : [{ x: 0, y: 0.7 }];
    for (let i = 0; i < PETAL_COUNT; i += 1) {
      const src = sources[i % sources.length] ?? { x: 0, y: 0.7 };
      pOffset[i * 2] = src.x + Math.sin(i * 12.9898) * 0.5 * 0.03;
      pOffset[i * 2 + 1] = src.y - 0.02 - (i % 5) * 0.01;
      pPhase[i] = (i * 0.137) % 1;
      pSpeed[i] = 0.042 + ((i * 37) % 11) * 0.0022;
      pRot[i] = (i * 1.7) % Math.PI;
      pLen[i] = 0.0068 + ((i * 53) % 7) * 0.0007;
    }
    petalGeometry.setAttribute('aOffset', new THREE.InstancedBufferAttribute(pOffset, 2));
    petalGeometry.setAttribute('aPhase', new THREE.InstancedBufferAttribute(pPhase, 1));
    petalGeometry.setAttribute('aSpeed', new THREE.InstancedBufferAttribute(pSpeed, 1));
    petalGeometry.setAttribute('aRot', new THREE.InstancedBufferAttribute(pRot, 1));
    petalGeometry.setAttribute('aLen', new THREE.InstancedBufferAttribute(pLen, 1));
    petalGeometry.instanceCount = PETAL_COUNT;

    const petalUniforms: PetalUniforms = {
      uTime: { value: 0 },
      uPetalOn: { value: 0 },
      uPetal: { value: hexToVec3(palette.petalDeep) },
    };
    const petalMaterial = new THREE.ShaderMaterial({
      uniforms: petalUniforms,
      vertexShader: petalVertexShader,
      fragmentShader: petalFragmentShader,
      transparent: true,
      depthTest: false,
      depthWrite: false,
    });
    const petalMesh = new THREE.Mesh(petalGeometry, petalMaterial);
    petalMesh.frustumCulled = false;
    petalMesh.renderOrder = 2;
    group.add(petalMesh);

    scene.add(group);

    return {
      group,
      bounds: skeleton.bounds,
      inkUniforms,
      earthUniforms,
      flowerUniforms,
      petalUniforms,
      materials: [inkMaterial, earthMaterial, flowerMaterial, petalMaterial],
    };
  };

  const variants: Record<'wide' | 'compact', Variant> = {
    wide: buildVariant(wide),
    compact: buildVariant(compact),
  };

  let viewW = VIEW_HEIGHT;
  let viewH = VIEW_HEIGHT;
  let progress = 0;
  let elapsed = 0;
  let disposed = false;

  /**
   * 构图：地平线固定在底部 12%，树干底部落在这条线上（骨架 y=0 就是地平线），
   * 树身对齐视口中心，树高按地平线以上的可见高度撑满。
   */
  const fitVariant = (variant: Variant): void => {
    const b = variant.bounds;
    const treeW = Math.max(b.maxX - b.minX, 0.05);
    const horizonY = -viewH / 2 + HORIZON_RATIO * viewH;
    const availW = viewW * (viewW < COMPACT_ASPECT * viewH ? 0.96 : 0.94);
    // 缩放不由"枝梢顶到视口顶"决定，而由主干顶落在哪一行决定：
    // 主干顶要落在距视口顶 TRUNK_TOP_SCREEN 处，主干可见高度才是稳定可量的 76%。
    // 按树顶贴边算的话，枝梢一高一低就带着主干一起缩，比例永远飘。
    const trunkTopWorldY = viewH * (0.5 - TRUNK_TOP_SCREEN);
    const scaleByTrunk = (trunkTopWorldY - horizonY) / TRUNK_TOP_Y;
    const scale = Math.min(scaleByTrunk, availW / treeW);
    variant.group.scale.setScalar(scale);
    variant.group.position.set(0, horizonY, 0);
  };

  const stats: InkSceneStats = { fps: 0, drawCalls: 0, triangles: 0, progress: 0 };
  const render = (): void => {
    renderer.render(scene, camera);
    stats.drawCalls = renderer.info.render.calls;
    stats.triangles = renderer.info.render.triangles;
    stats.progress = progress;
  };

  const resize = (): void => {
    const width = canvas.clientWidth || window.innerWidth;
    const height = canvas.clientHeight || window.innerHeight;
    // 高 dpi 下半透明墨层叠色吃填充率，像素比封到 1.5 才能稳住 60fps
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    renderer.setSize(width, height, false);

    const aspect = width / Math.max(height, 1);
    viewH = VIEW_HEIGHT;
    viewW = VIEW_HEIGHT * aspect;

    camera.left = -viewW / 2;
    camera.right = viewW / 2;
    camera.top = viewH / 2;
    camera.bottom = -viewH / 2;
    camera.updateProjectionMatrix();

    paperMesh.scale.set(viewW, viewH, 1);
    paperUniforms.uAspect.value = aspect;

    const useCompact = aspect < COMPACT_ASPECT;
    variants.wide.group.visible = !useCompact;
    variants.compact.group.visible = useCompact;
    fitVariant(variants.wide);
    fitVariant(variants.compact);
    render();
  };

  const applyProgress = (): void => {
    const petalOn = Math.min(Math.max((progress - 0.88) / 0.1, 0), 1);
    for (const variant of [variants.wide, variants.compact]) {
      variant.inkUniforms.uProgress.value = progress;
      variant.earthUniforms.uProgress.value = progress;
      variant.flowerUniforms.uProgress.value = progress;
      variant.petalUniforms.uPetalOn.value = petalOn;
    }
  };

  const applyPalette = (next: InkPalette): void => {
    paperUniforms.uPaper.value.copy(hexToVec3(next.paper));
    paperUniforms.uPaperDeep.value.copy(hexToVec3(next.paperDeep));
    paperUniforms.uInk.value.copy(hexToVec3(next.inkLight));
    for (const variant of [variants.wide, variants.compact]) {
      variant.inkUniforms.uInkDeep.value.copy(hexToVec3(next.inkDeep));
      variant.inkUniforms.uInkLight.value.copy(hexToVec3(next.inkLight));
      variant.earthUniforms.uInkDeep.value.copy(hexToVec3(next.inkDeep));
      variant.earthUniforms.uInkLight.value.copy(hexToVec3(next.inkLight));
      variant.flowerUniforms.uPetal.value.copy(hexToVec3(next.petal));
      variant.flowerUniforms.uPetalDeep.value.copy(hexToVec3(next.petalDeep));
      variant.flowerUniforms.uInkDeep.value.copy(hexToVec3(next.inkDeep));
      variant.petalUniforms.uPetal.value.copy(hexToVec3(next.petalDeep));
    }
  };

  let rafId = 0;
  let lastTick = performance.now();
  let frames = 0;
  let fpsMark = lastTick;

  const loop = (now: number): void => {
    if (disposed) return;
    rafId = requestAnimationFrame(loop);
    const dt = Math.min((now - lastTick) / 1000, 0.05);
    lastTick = now;

    if (!options.reducedMotion) {
      elapsed += dt;
      paperUniforms.uTime.value = elapsed;
      for (const variant of [variants.wide, variants.compact]) {
        variant.petalUniforms.uTime.value = elapsed;
      }
    }

    if (document.hidden) return;
    render();

    frames += 1;
    if (now - fpsMark >= 500) {
      stats.fps = Math.round((frames * 1000) / (now - fpsMark));
      frames = 0;
      fpsMark = now;
    }
  };

  resize();
  applyProgress();
  applyPalette(palette);
  rafId = requestAnimationFrame(loop);

  return {
    setProgress(next: number): void {
      const clamped = Math.min(Math.max(next, 0), 1);
      if (Math.abs(clamped - progress) < 0.00005) return;
      progress = clamped;
      applyProgress();
    },
    setTheme(theme: InkTheme): void {
      palette = theme === 'dark' ? DARK_PALETTE : LIGHT_PALETTE;
      applyPalette(palette);
    },
    resize,
    getStats(): InkSceneStats {
      return { ...stats };
    },
    dispose(): void {
      disposed = true;
      cancelAnimationFrame(rafId);
      for (const variant of [variants.wide, variants.compact]) {
        variant.group.traverse((object) => {
          const mesh = object as THREE.Mesh;
          mesh.geometry?.dispose();
        });
        for (const material of variant.materials) material.dispose();
        scene.remove(variant.group);
      }
      paperMesh.geometry.dispose();
      paperMaterial.dispose();
      renderer.dispose();
    },
  };
}
