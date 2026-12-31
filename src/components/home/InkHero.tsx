'use client';

import Link from 'next/link';
import { useEffect, useRef } from 'react';

import type { InkSceneHandle, InkTheme } from '@/lib/ink-scene/scene';

interface InkHeroProps {
  seed: number;
}

/**
 * 首页只画纸与墨，不跟站点深色主题换肤。
 *
 * 早先这里读 <html> 的 dark class，系统一开深色，整幅画就被换成夜墨底：
 * 宣纸变黑、墨迹变白，一幅国画直接反相，肉眼看到的是一棵发光的白树。
 * 现在恒为 light，配合 globals.css 里 .ink-home 作用域的纸色变量锁定纸面。
 */
const PAGE_THEME: InkTheme = 'light';

/**
 * 全屏沉浸式水墨舞台。
 *
 * 滚动由 GSAP ScrollTrigger 驱动：滚动进度 → uProgress 单一 uniform，
 * 向下长、向上回放，树不会"自己动"。three 与 gsap 都是动态 import，
 * 首屏先出宣纸底（CSS 画），墨迹随后淡入。
 *
 * 与站点外壳的关系：舞台满屏、页头浮在画面上（canvas 是 pointer-events:none，
 * 不会拦住导航点击）；舞台里的 canvas 用 sticky 钉在滚动行程上，
 * 行程走完就随段落一起离开视口，首页画面之后的内容自然接上来。
 */
export default function InkHero({ seed }: InkHeroProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    const stage = stageRef.current;
    if (!canvas || !stage) return;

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
        theme: PAGE_THEME,
        reducedMotion,
      });

      const state = { progress: 0 };
      const tween = gsap.to(state, {
        progress: 1,
        ease: 'none',
        duration: 1,
        onUpdate: () => scene.setProgress(state.progress),
        scrollTrigger: {
          // 以整个舞台为行程：舞台顶部对齐视口顶部即 0%，舞台底部对齐视口底部即 100%，
          // 与画布的粘性行程（舞台底 - 一屏）终点重合，树长满的瞬间画面正好开始离场
          trigger: stage,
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

      const onResize = (): void => scene.resize();
      window.addEventListener('resize', onResize);
      window.addEventListener('orientationchange', onResize);

      (window as unknown as { __inkScene?: InkSceneHandle }).__inkScene = scene;
      stage.dataset.ready = '1';

      teardown = (): void => {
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
      {/* 画面在前、行程在后：画布占掉首屏一屏并用 sticky 钉住，
          后面的行程只补剩余距离，所以「舞台总高 = 480vh」，画面不会溢出舞台 */}
      <canvas ref={canvasRef} className="ink-stage__canvas" aria-hidden="true" />
      <div className="ink-stage__scroll" aria-hidden="true" />
      <p className="sr-only">
        首页是一棵随滚动生长的水墨树。
        <Link href="/posts">读文章</Link>
      </p>
    </div>
  );
}
