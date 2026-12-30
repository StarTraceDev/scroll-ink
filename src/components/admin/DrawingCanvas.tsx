'use client';

import { Excalidraw, exportToBlob, exportToSvg } from '@excalidraw/excalidraw';
import type { ExcalidrawImperativeAPI, ExcalidrawInitialDataState } from '@excalidraw/excalidraw/types';
import '@excalidraw/excalidraw/index.css';
import { useCallback, useEffect, useRef } from 'react';

/**
 * Excalidraw 画布（只在后台的绘图编辑页里被异步加载）。
 *
 * 这个文件是「Excalidraw 依赖的唯一入口」：
 * - 它自己通过 `next/dynamic({ ssr: false })` 被外层加载，本文件里的
 *   `import '@excalidraw/excalidraw'` 与样式表也就只落在后台这条路由的异步 chunk 里，
 *   既不会进前台首屏，也不会进后台其他页面；
 * - Excalidraw 依赖 window / ResizeObserver，服务端渲染必然报错，所以必须 ssr:false。
 *
 * 父组件通过 `onApiReady` 拿到命令式 API，保存时用它取场景、导出 SVG 与缩略图。
 */

export type DrawingCanvasHandle = {
  getElements: () => readonly unknown[];
  getAppState: () => Record<string, unknown>;
  getFiles: () => Record<string, unknown>;
  exportSvg: () => Promise<string>;
  exportPngBase64: () => Promise<string>;
};

type Props = {
  initialScene: unknown;
  onApiReady: (handle: DrawingCanvasHandle | null) => void;
};

/** 保存前先收敛 appState：只留与画面相关的字段，避免把协作、滚动、选中态写进库 */
function pickAppState(state: unknown): Record<string, unknown> {
  const source = (state ?? {}) as Record<string, unknown>;
  const keep = [
    'viewBackgroundColor',
    'currentItemStrokeColor',
    'currentItemBackgroundColor',
    'currentItemFillStyle',
    'currentItemStrokeWidth',
    'currentItemRoughness',
    'currentItemOpacity',
    'currentItemFontFamily',
    'currentItemFontSize',
    'currentItemTextAlign',
    'currentItemStrokeStyle',
    'gridSize',
    'zoom',
    'scrollX',
    'scrollY',
  ];
  const result: Record<string, unknown> = {};
  for (const key of keep) {
    if (key in source) result[key] = source[key];
  }
  return result;
}

/**
 * 缩略图尺寸收敛。
 * 列表里的缩略图最长边 640px 足够；不收敛的话，一张大画布导出的 PNG 能到几 MB，
 * 直接顶到接口的体积上限，作者会看到「缩略图体积超过上限」这种莫名其妙的报错。
 */
function thumbnailDimensions(width: number, height: number) {
  const longest = Math.max(width, height);
  const scale = longest > 640 ? 640 / longest : 1;
  return { width: Math.round(width * scale), height: Math.round(height * scale), scale };
}

export default function DrawingCanvas({ initialScene, onApiReady }: Props) {
  const apiRef = useRef<ExcalidrawImperativeAPI | null>(null);

  const buildHandle = useCallback((api: ExcalidrawImperativeAPI): DrawingCanvasHandle => {
    return {
      getElements: () => api.getSceneElements(),
      getAppState: () => pickAppState(api.getAppState()),
      getFiles: () => api.getFiles() ?? {},
      exportSvg: async () => {
        const svg = await exportToSvg({
          elements: api.getSceneElements(),
          appState: pickAppState(api.getAppState()),
          files: api.getFiles() ?? null,
          exportPadding: 12,
        });
        return svg.outerHTML;
      },
      exportPngBase64: async () => {
        const blob = await exportToBlob({
          elements: api.getSceneElements(),
          appState: pickAppState(api.getAppState()),
          files: api.getFiles() ?? null,
          mimeType: 'image/png',
          exportPadding: 12,
          getDimensions: thumbnailDimensions,
        });
        const buffer = await blob.arrayBuffer();
        // btoa 只吃 latin1，先转成字节串再编码
        let binary = '';
        const bytes = new Uint8Array(buffer);
        const chunk = 0x8000;
        for (let index = 0; index < bytes.length; index += chunk) {
          binary += String.fromCharCode(...bytes.subarray(index, index + chunk));
        }
        return btoa(binary);
      },
    };
  }, []);

  useEffect(() => {
    // 卸载时清掉持有的 API，避免父组件在页面切换后继续调用已销毁的画布
    return () => {
      apiRef.current = null;
      onApiReady(null);
    };
  }, [onApiReady]);

  const initialData = (initialScene ?? null) as ExcalidrawInitialDataState | null;

  return (
    <div className="h-[68vh] min-h-[420px] w-full overflow-hidden rounded-card border border-hairline bg-raised">
      <Excalidraw
        // 关闭「协作 / AI / 表情」等与出图无关的入口，减少干扰
        UIOptions={{
          canvasActions: { loadScene: false, saveToActiveFile: false, export: false, toggleTheme: false },
        }}
        initialData={
          initialData
            ? {
                elements: (initialData.elements ?? []) as ExcalidrawInitialDataState['elements'],
                appState: (initialData.appState ?? {}) as ExcalidrawInitialDataState['appState'],
                files: initialData.files as ExcalidrawInitialDataState['files'],
                scrollToContent: true,
              }
            : { scrollToContent: true }
        }
        excalidrawAPI={(api) => {
          apiRef.current = api;
          onApiReady(buildHandle(api));
        }}
      />
    </div>
  );
}
