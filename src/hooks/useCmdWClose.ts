import { useEffect, useRef } from "react";
import { registerModal, unregisterModal } from "../services/modalStack";

/**
 * 让弹窗参与「Cmd+W 关闭」。弹窗打开（enabled）时注册其关闭函数，
 * 关闭后注销，并同步弹窗数给 Rust（用于拦截关闭窗口）。
 */
export function useCmdWClose(close: () => void, enabled: boolean) {
  const closeRef = useRef(close);
  closeRef.current = close;

  useEffect(() => {
    if (!enabled) return;
    registerModal(() => closeRef.current());
    return () => unregisterModal();
  }, [enabled]);
}
