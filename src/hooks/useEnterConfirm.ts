import { useEffect, useRef } from "react";

interface Options {
  /** 弹窗打开时启用监听（= Modal 的 open） */
  enabled?: boolean;
  /** 暂时禁用回车触发（例如请求进行中） */
  disabled?: boolean;
}

/**
 * 让「回车」触发主确认操作（供 Modal 使用）。
 *
 * antd 的 Modal Props 不透传 onKeyDown 到 DOM，故改为在 window 上监听 keydown，
 * 仅在弹窗打开（enabled）时挂载。捕获时排除多行输入（textarea / contentEditable），
 * 避免干扰其自身换行；同时 preventDefault/stopPropagation，覆盖按钮聚焦时
 * 回车跟随焦点的默认行为，保证「回车 = 确定」。
 */
export function useEnterConfirm(confirm?: () => void, options: Options = {}) {
  const { enabled = true, disabled = false } = options;

  // 用 ref 持有最新回调，避免每次渲染重挂监听
  const confirmRef = useRef(confirm);
  confirmRef.current = confirm;

  useEffect(() => {
    if (!enabled) return;

    const onKeyDown = (e: KeyboardEvent) => {
      if (disabled) return;
      if (e.key !== "Enter") return;
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === "TEXTAREA" || t.isContentEditable)) return;
      e.preventDefault();
      e.stopPropagation();
      confirmRef.current?.();
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [enabled, disabled]);
}
