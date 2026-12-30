/**
 * 首页水墨场景（three.js）。只在浏览器里跑，由组件动态 import。
 *
 * 绘制预算：宣纸底 1 次 draw + 枝干合并网格 1 次 + 梅花 instanced 1 次 +
 * 落花 instanced 1 次 = 4 次 draw call。枝干全部合进一个 BufferGeometry，
 * 不用逐枝 Mesh，也不开任何后处理。
 *
 * 生长只认一个入口：setProgress()。没有计时器、没有自动补完，
 * 进度不动，树就停在原处。
 */

import * as THREE from 'three';

import { buildSkeleton, squeezeX, type InkSkeleton } from './skeleton';
import { buildStampCloud } from './stamps';
import {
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
  paper: '#F7F2E7',
  paperDeep: '#EDE5D4',
  inkDeep: '#111111',
  inkLight: '#5E5B56',
  petal: '#F2DCD6',
  petalDeep: '#D2A8A2',
};

export const DARK_PALETTE: InkPalette = {
  paper: '#17150F',
  paperDeep: '#100E0A',
  inkDeep: '#F0EBE1',
  inkLight: '#847C6E',
  petal: '#B98E87',
  petalDeep: '#8B5C56',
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

interface FlowerUniforms extends UniformsRecord {
  uProgress: Uniform<number>;
  uPetal: Uniform<THREE.Vector3>;
  uPetalDeep: Uniform<THREE.Vector3>;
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
  flowerUniforms: FlowerUniforms;
  petalUniforms: PetalUniforms;
  materials: THREE.ShaderMaterial[];
}

const VIEW_HEIGHT = 1.06;
/** 视口比这个更瘦就换成收窄树冠的窄屏构图，避免横向溢出 */
const COMPACT_ASPECT = 0.86;
const WIDE_SQUEEZE = 0.5;
export const PETAL_COUNT = 30;

function hexToVec3(hex: string): THREE.Vector3 {
  const value = hex.replace('#', '');
  return new THREE.Vector3(
    parseInt(value.slice(0, 2), 16) / 255,
    parseInt(value.slice(2, 4), 16) / 255,
    parseInt(value.slice(4, 6), 16) / 255,
  );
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
    uHaze: { value: options.reducedMotion ? 0.35 : 1 },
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

  /* ------------------------------------------------------------ 枝干 ---- */
  const wide = buildSkeleton(options.seed);
  const compact = squeezeX(wide, WIDE_SQUEEZE);

  const buildVariant = (skeleton: InkSkeleton): Variant => {
    const group = new THREE.Group();

    /* ---- 枝干：所有墨点合成一个 instanced 网格，一次 draw call ---- */
    const cloud = buildStampCloud(skeleton);
    const stampGeometry = new THREE.InstancedBufferGeometry();
    const stampPlane = new THREE.PlaneGeometry(1, 1);
    stampGeometry.index = stampPlane.index;
    stampGeometry.setAttribute('position', stampPlane.getAttribute('position'));
    stampGeometry.setAttribute('uv', stampPlane.getAttribute('uv'));
    stampGeometry.setAttribute('aPos', new THREE.InstancedBufferAttribute(cloud.pos, 2));
    stampGeometry.setAttribute('aRadius', new THREE.InstancedBufferAttribute(cloud.radius, 1));
    stampGeometry.setAttribute('aRot', new THREE.InstancedBufferAttribute(cloud.rot, 1));
    stampGeometry.setAttribute('aT', new THREE.InstancedBufferAttribute(cloud.t, 1));
    stampGeometry.setAttribute('aAlpha', new THREE.InstancedBufferAttribute(cloud.alpha, 1));
    stampGeometry.setAttribute('aTone', new THREE.InstancedBufferAttribute(cloud.tone, 1));
    stampGeometry.setAttribute('aSeed', new THREE.InstancedBufferAttribute(cloud.seed, 1));
    stampGeometry.setAttribute('aDry', new THREE.InstancedBufferAttribute(cloud.dry, 1));
    stampGeometry.setAttribute('aLeaf', new THREE.InstancedBufferAttribute(cloud.leaf, 1));
    stampGeometry.setAttribute('aWash', new THREE.InstancedBufferAttribute(cloud.wash, 1));
    stampGeometry.setAttribute('aAspect', new THREE.InstancedBufferAttribute(cloud.aspect, 1));
    stampGeometry.instanceCount = cloud.count;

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
    });
    const branchMesh = new THREE.Mesh(stampGeometry, inkMaterial);
    branchMesh.frustumCulled = false;
    branchMesh.renderOrder = 0;
    group.add(branchMesh);

    /* ---- 梅花：一朵一个实例 ---- */
    const flowerCount = Math.max(skeleton.flowers.length, 1);
    const flowerGeometry = new THREE.InstancedBufferGeometry();
    const flowerPlane = new THREE.PlaneGeometry(1, 1);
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
    const petalPlane = new THREE.PlaneGeometry(1, 1);
    petalGeometry.index = petalPlane.index;
    petalGeometry.setAttribute('position', petalPlane.getAttribute('position'));
    petalGeometry.setAttribute('uv', petalPlane.getAttribute('uv'));

    const pOffset = new Float32Array(PETAL_COUNT * 2);
    const pPhase = new Float32Array(PETAL_COUNT);
    const pSpeed = new Float32Array(PETAL_COUNT);
    const pRot = new Float32Array(PETAL_COUNT);
    const pLen = new Float32Array(PETAL_COUNT);
    const sources: { x: number; y: number }[] =
      skeleton.flowers.length > 0 ? skeleton.flowers : [{ x: 0, y: 0.6 }];
    for (let i = 0; i < PETAL_COUNT; i += 1) {
      const src = sources[i % sources.length] ?? { x: 0, y: 0.6 };
      pOffset[i * 2] = src.x + Math.sin(i * 12.9898) * 0.5 * 0.05;
      pOffset[i * 2 + 1] = src.y - 0.02 - (i % 5) * 0.01;
      pPhase[i] = (i * 0.137) % 1;
      pSpeed[i] = 0.042 + ((i * 37) % 11) * 0.0022;
      pRot[i] = (i * 1.7) % Math.PI;
      pLen[i] = 0.0062 + ((i * 53) % 7) * 0.0006;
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
      uPetal: { value: hexToVec3(palette.petal) },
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
      flowerUniforms,
      petalUniforms,
      materials: [inkMaterial, flowerMaterial, petalMaterial],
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

  const fitVariant = (variant: Variant): void => {
    const b = variant.bounds;
    const treeW = Math.max(b.maxX - b.minX, 0.05);
    const treeH = Math.max(b.maxY - b.minY, 0.05);
    const fill = viewW < COMPACT_ASPECT * viewH ? 0.8 : 0.92;
    const scale = Math.min((viewH * fill) / treeH, (viewW * fill) / treeW);
    const centerX = (b.minX + b.maxX) / 2;
    variant.group.scale.setScalar(scale);
    variant.group.position.set(-centerX * scale, -viewH / 2 + viewH * 0.022 - b.minY * scale, 0);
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
    // 高 dpi 下墨点是大量半透明叠色，像素比封到 1.75 才能稳住 60fps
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
      variant.flowerUniforms.uPetal.value.copy(hexToVec3(next.petal));
      variant.flowerUniforms.uPetalDeep.value.copy(hexToVec3(next.petalDeep));
      variant.petalUniforms.uPetal.value.copy(hexToVec3(next.petal));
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
