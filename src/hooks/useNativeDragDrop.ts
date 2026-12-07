import { useEffect, useRef, useState } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";

interface Options {
  /** 在本区域内松手时，把匹配扩展名的文件绝对路径交给该回调 */
  onFiles?: (paths: string[]) => void;
  /** 可接受的文件扩展名（不含点，小写）。默认 ris/bib/enw/txt */
  acceptExts?: string[];
  /** 是否启用（例如仅某个页面/弹窗打开时启用）。默认 true */
  enabled?: boolean;
}

/**
 * 原生文件拖拽接收 Hook（Tauri 2）。
 *
 * 为什么不用浏览器原生 drop 事件：
 * Tauri 的 webview 在 dragDropEnabled(默认 true) 时拦截了 HTML5 文件拖放，
 * 前端拿不到被拖文件的本地绝对路径。必须改用 `getCurrentWindow().onDragDropEvent()`
 * 才能拿到真实的文件路径，并用事件里带的物理坐标换算成 CSS 坐标，
 * 判断鼠标是否落在本组件区域内。
 *
 * 返回的 `overRef` 需要绑定到接收区的 DOM 元素上；`isOver` 供 UI 高亮。
 */
export function useNativeDragDrop({
  onFiles,
  acceptExts = ["ris", "bib", "enw", "txt"],
  enabled = true,
}: Options) {
  const overRef = useRef<HTMLElement | null>(null);
  const [isOver, setIsOver] = useState(false);

  // 用 ref 持有最新回调，避免 effect 重复注册/注销监听
  const onFilesRef = useRef(onFiles);
  onFilesRef.current = onFiles;

  useEffect(() => {
    if (!enabled) return;
    const el = overRef.current;
    if (!el) return;

    let unlisten: (() => void) | null = null;
    let cancelled = false;

    const inside = (x: number, y: number) => {
      const r = el.getBoundingClientRect();
      const dpr = window.devicePixelRatio || 1;
      const cx = x / dpr;
      const cy = y / dpr;
      return cx >= r.left && cx <= r.right && cy >= r.top && cy <= r.bottom;
    };

    getCurrentWindow()
      .onDragDropEvent((event) => {
        if (cancelled) return;
        const p = event.payload;

        if (p.type === "enter" || p.type === "over") {
          setIsOver(inside(p.position.x, p.position.y));
        } else if (p.type === "leave") {
          setIsOver(false);
        } else if (p.type === "drop") {
          const hit = inside(p.position.x, p.position.y);
          setIsOver(false);
          if (!hit || !onFilesRef.current) return;
          const ok = p.paths.filter((path) => {
            const ext = path.split(".").pop()?.toLowerCase() ?? "";
            return acceptExts.includes(ext);
          });
          if (ok.length) onFilesRef.current(ok);
        }
      })
      .then((u) => {
        if (cancelled) {
          u();
        } else {
          unlisten = u;
        }
      });

    return () => {
      cancelled = true;
      unlisten?.();
      setIsOver(false);
    };
    // acceptExts 只在显式变化时重注册
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, acceptExts.join(",")]);

  return { overRef, isOver };
}
