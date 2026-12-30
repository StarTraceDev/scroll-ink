'use client';

import Link from 'next/link';
import { useEffect, useRef } from 'react';

import type { InkSceneHandle, InkTheme } from '@/lib/ink-scene/scene';

interface InkHeroProps {
  seed: number;
}

function readTheme(): InkTheme {
  if (typeof document === 'undefined') return 'light';
  const root = document.documentElement;
  if (root.dataset.theme === 'dark' || root.classList.contains('dark')) return 'dark';
  return 'light';
}

/**
 * 全屏沉浸式水墨舞台。
 *
 * 滚动由 GSAP ScrollTrigger 驱动：滚动进度 → uProgress 单一 uniform，
 * 向下长、向上回放，树不会"自己动"。three 与 gsap 都是动态 import，
 * 首屏先出宣纸底（CSS 画），墨迹随后淡入。
 */
export default function InkHero({ seed }: InkHeroProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const spacerRef = useRef<HTMLDivElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    const spacer = spacerRef.current;
    const stage = stageRef.current;
    if (!canvas || !spacer || !stage) return;

    let disposed = false;
    let teardown: (() => void) | null = null;

    void (async () => {
      const [sceneModule, gsapModule, scrollModule] = await Promise.all([
        import('@/lib/ink-scene/scene'),
        import('gsap'),
        import('gsap/ScrollTrigger'),
      ]);
      if (disposed) return;

      const gsap = gsapModule.gsap ?? gsapModule.default;
      const ScrollTrigger = scrollModule.ScrollTrigger ?? scrollModule.default;
      gsap.registerPlugin(ScrollTrigger);

      const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      const scene = sceneModule.createInkScene(canvas, {
        seed,
        theme: readTheme(),
        reducedMotion,
      });

      const state = { progress: 0 };
      const tween = gsap.to(state, {
        progress: 1,
        ease: 'none',
        duration: 1,
        onUpdate: () => scene.setProgress(state.progress),
        scrollTrigger: {
          trigger: spacer,
          start: 'top top',
          end: 'bottom bottom',
          scrub: 0.7,
          invalidateOnRefresh: true,
        },
      });

      // 宣纸先出，墨迹再淡入：不白屏、不突然弹出
      gsap.fromTo(
        canvas,
        { opacity: 0 },
        {
          opacity: 1,
          duration: reducedMotion ? 0.2 : 1.8,
          ease: 'power1.inOut',
          delay: reducedMotion ? 0 : 0.12,
        },
      );

      const observer = new MutationObserver(() => scene.setTheme(readTheme()));
      observer.observe(document.documentElement, {
        attributes: true,
        attributeFilter: ['data-theme', 'class'],
      });

      const onResize = (): void => scene.resize();
      window.addEventListener('resize', onResize);
      window.addEventListener('orientationchange', onResize);

      (window as unknown as { __inkScene?: InkSceneHandle }).__inkScene = scene;
      stage.dataset.ready = '1';

      teardown = (): void => {
        observer.disconnect();
        window.removeEventListener('resize', onResize);
        window.removeEventListener('orientationchange', onResize);
        tween.scrollTrigger?.kill();
        tween.kill();
        scene.dispose();
        delete (window as unknown as { __inkScene?: InkSceneHandle }).__inkScene;
      };
    })();

    return () => {
      disposed = true;
      teardown?.();
    };
  }, [seed]);

  return (
    <div ref={stageRef} className="ink-stage">
      <div ref={spacerRef} className="ink-stage__scroll" aria-hidden="true" />
      <canvas ref={canvasRef} className="ink-stage__canvas" aria-hidden="true" />
      <p className="sr-only">
        首页是一棵随滚动生长的水墨树。
        <Link href="/posts">读文章</Link>
      </p>
    </div>
  );
}
