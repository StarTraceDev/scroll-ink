'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  createTree,
  extendToward,
  updateTree,
  drawTree,
  drawBuds,
  LIGHT_PALETTE,
  DARK_PALETTE,
  type Palette,
  type Segment,
  type Tree,
} from '@/lib/ink-tree/engine';

type Props = {
  /** 由文章数据派生的种子，同一批文章长出同一棵树 */
  seed: number;
  /** 树根在宽度上的位置比例，偏右给文案留白 */
  originRatio?: number;
};

/**
 * 首页的水墨树。
 *
 * 交互设计：树不会自己长完。页面打开时只落下一截主干，之后往哪里长由指针决定——
 * 指针离哪个枝头最近，哪个枝头就朝指针方向延伸。停手就停笔，所以每个人长出来的树都不一样。
 *
 * 性能：已经长完的枝条会烘焙到离屏画布，每帧只重画正在生长的几段与花，
 * 否则几百段枝条乘上每段几十个采样点，每帧要画上万次圆，必然掉帧。
 */
export default function InkTree({ seed, originRatio = 0.68 }: Props) {
  const hostRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const treeRef = useRef<Tree | null>(null);
  const staticRef = useRef<HTMLCanvasElement | null>(null);
  const pointerRef = useRef<{ x: number; y: number } | null>(null);
  const lastRef = useRef<{ x: number; y: number } | null>(null);
  const paletteRef = useRef<Palette>(LIGHT_PALETTE);
  const sizeRef = useRef({ w: 0, h: 0, dpr: 1 });
  const seedRef = useRef(seed);
  /** 当前生效的树根位置比例（窄屏会覆盖成 0.5） */
  const ratioRef = useRef(originRatio);
  const [touched, setTouched] = useState(false);

  /** 读出当前主题对应的墨色 */
  const readPalette = useCallback((): Palette => {
    const theme = document.documentElement.dataset.theme;
    return theme === 'dark' ? DARK_PALETTE : LIGHT_PALETTE;
  }, []);

  /** 清空静态层并让所有枝条重新烘焙（主题切换或重建时用） */
  const resetStatic = useCallback(() => {
    const layer = staticRef.current;
    if (!layer) return;
    const ctx = layer.getContext('2d');
    if (!ctx) return;
    const { dpr } = sizeRef.current;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, layer.width, layer.height);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    for (const seg of treeRef.current?.segments ?? []) seg.settled = false;
    // 地面只在静态层画一次：它不参与生长，每帧重画纯属浪费
    const tree = treeRef.current;
    if (tree) drawTree(ctx, tree, paletteRef.current, { ground: true, only: [], buds: false });
  }, []);

  /** 按当前尺寸重建整棵树 */
  const rebuild = useCallback(
    (nextSeed?: number) => {
      const host = hostRef.current;
      if (!host) return;
      const w = host.clientWidth;
      const h = host.clientHeight;
      if (w < 2 || h < 2) return;

      if (nextSeed !== undefined) seedRef.current = nextSeed;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      sizeRef.current = { w, h, dpr };

      const canvas = canvasRef.current;
      if (canvas) {
        canvas.width = Math.round(w * dpr);
        canvas.height = Math.round(h * dpr);
        canvas.style.width = `${w}px`;
        canvas.style.height = `${h}px`;
      }

      if (!staticRef.current) staticRef.current = document.createElement('canvas');
      const layer = staticRef.current;
      layer.width = Math.round(w * dpr);
      layer.height = Math.round(h * dpr);

      // 移动端层级收一档，避免枝条过密变成一团墨；树根回到中线，因为下方是整幅画布
      const compact = w < 860;
      ratioRef.current = compact ? 0.5 : originRatio;
      treeRef.current = createTree(seedRef.current, w, h, {
        maxTier: 4,
        maxSegment: compact ? 22 : 28,
        reach: compact ? 230 : 340,
        maxTips: compact ? 14 : 16,
        originXRatio: ratioRef.current,
      });

      pointerRef.current = null;
      lastRef.current = null;
      resetStatic();
      setTouched(false);
    },
    [originRatio, resetStatic],
  );

  useEffect(() => {
    const host = hostRef.current;
    const canvas = canvasRef.current;
    if (!host || !canvas) return;

    paletteRef.current = readPalette();
    rebuild();

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let raf = 0;
    let prev = performance.now();

    /** 把已经长完的枝条烘焙进静态层，之后每帧不再重画 */
    const settleFinished = (): Segment[] => {
      const tree = treeRef.current;
      const layerCtx = staticRef.current?.getContext('2d');
      if (!tree || !layerCtx) return [];
      const fresh: Segment[] = [];
      for (const seg of tree.segments) {
        if (seg.settled) continue;
        if (seg.grow >= 1) {
          drawTree(layerCtx, tree, paletteRef.current, { only: [seg], buds: false });
          seg.settled = true;
        } else {
          fresh.push(seg);
        }
      }
      return fresh;
    };

    const frame = (now: number) => {
      const tree = treeRef.current;
      const dt = Math.min(0.05, (now - prev) / 1000);
      prev = now;
      if (!tree) {
        raf = requestAnimationFrame(frame);
        return;
      }

      updateTree(tree, dt, pointerRef.current);
      const fresh = settleFinished();

      const { w, h, dpr } = sizeRef.current;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      // 纸底
      ctx.fillStyle = paletteRef.current.paper;
      ctx.fillRect(0, 0, w, h);

      // 已完成的枝条
      if (staticRef.current) {
        ctx.drawImage(staticRef.current, 0, 0, w, h);
      }

      // 正在生长的枝条 + 全部的花
      if (fresh.length) drawTree(ctx, tree, paletteRef.current, { only: fresh, buds: false });
      drawBuds(ctx, tree, paletteRef.current);

      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);

    /**
     * 判断某个视口坐标是否落在可以驱动树的区域内。
     *
     * 为什么要判区域：文字层（z-index 1）盖在画布（z-index 0）之上，
     * 挂在画布上的 pointermove 根本收不到——事件命中的是上层元素，
     * 而两者是兄弟节点，不会冒泡过去。所以监听只能挂到 window，
     * 再用几何位置把「指针在哪儿」判回来。
     *
     * 桌面端左侧是正文，划过去不该长树，否则读文章时树会乱长；
     * 窄屏时树独占下半屏，整块区域都响应。
     */
    const locate = (clientX: number, clientY: number) => {
      const rect = host.getBoundingClientRect();
      if (rect.width < 2 || rect.height < 2) return null;
      if (
        clientX < rect.left ||
        clientX > rect.right ||
        clientY < rect.top ||
        clientY > rect.bottom
      ) {
        return null;
      }

      const compact = rect.width < 860;
      if (!compact && clientX < rect.left + rect.width * 0.3) return null;

      const ratio = ratioRef.current;
      const minX = rect.width * (ratio - 0.28);
      const maxX = rect.width * 0.96;
      return {
        x: Math.min(maxX, Math.max(minX, clientX - rect.left)),
        y: Math.min(
          rect.height * 0.94,
          Math.max(rect.height * 0.04, clientY - rect.top),
        ),
      };
    };

    const onPointerMove = (e: PointerEvent) => {
      const tree = treeRef.current;
      if (!tree) return;
      const p = locate(e.clientX, e.clientY);
      if (!p) {
        pointerRef.current = null;
        lastRef.current = null;
        return;
      }
      pointerRef.current = p;

      const last = lastRef.current;
      const dist = last ? Math.hypot(p.x - last.x, p.y - last.y) : 999;
      // 移动太小时不长，避免高频事件把枝条切成一堆碎段
      if (dist > 7) {
        const steps = dist > 70 ? 3 : dist > 28 ? 2 : 1;
        extendToward(tree, p.x, p.y, steps);
        lastRef.current = p;
        setTouched(true);
      }
    };

    /** 点击让最近的枝头向点击处猛长几下，并顺手催开附近的花 */
    const onPointerDown = (e: PointerEvent) => {
      const tree = treeRef.current;
      if (!tree) return;
      // 点按钮不该顺手长一枝：pointerdown 早于 click，不排除就会先长再被重建清掉
      if (e.target instanceof Element && e.target.closest('button')) return;
      const p = locate(e.clientX, e.clientY);
      if (!p) return;
      pointerRef.current = p;
      extendToward(tree, p.x, p.y, 3);
      for (const seg of tree.segments) {
        for (const bud of seg.buds) {
          const bx = seg.x0 + (seg.x1 - seg.x0) * bud.t;
          const by = seg.y0 + (seg.y1 - seg.y0) * bud.t;
          if (Math.hypot(bx - p.x, by - p.y) < 130) bud.target = 1;
        }
      }
      setTouched(true);
    };

    // 指针离开窗口时不再催花，否则花会一直定格在张开状态
    const onWindowOut = () => {
      pointerRef.current = null;
      lastRef.current = null;
    };

    window.addEventListener('pointermove', onPointerMove, { passive: true });
    window.addEventListener('pointerdown', onPointerDown, { passive: true });
    window.addEventListener('blur', onWindowOut);

    // 主题切换时换墨色并重新烘焙，否则静态层留着旧墨
    const observer = new MutationObserver(() => {
      const next = readPalette();
      if (next === paletteRef.current) return;
      paletteRef.current = next;
      resetStatic();
    });
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme'],
    });

    const resize = () => rebuild();
    const ro = new ResizeObserver(resize);
    ro.observe(host);

    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('blur', onWindowOut);
      observer.disconnect();
      ro.disconnect();
    };
  }, [rebuild, readPalette, resetStatic, originRatio]);

  return (
    <div ref={hostRef} className="ink-tree" data-touched={touched ? '1' : '0'}>
      <canvas ref={canvasRef} className="ink-tree__canvas" aria-hidden="true" />

      {/* 交互引导：划动后自动隐去 */}
      <p className="ink-tree__hint" aria-live="polite">
        在右侧轻轻划动，让树跟着你的笔长出来
      </p>

      <button
        type="button"
        className="ink-tree__reset"
        onClick={() => rebuild(Math.floor(Math.random() * 1e9))}
      >
        换一棵
      </button>

      {/* JS 未执行时的兜底说明，脚本接管后由 canvas 覆盖 */}
      <noscript>
        <p className="ink-tree__noscript">
          这棵树由脚本按你的划动生长。当前浏览器未执行脚本，可在下方文章列表继续阅读。
        </p>
      </noscript>
    </div>
  );
}
