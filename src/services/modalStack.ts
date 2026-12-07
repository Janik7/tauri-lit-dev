/**
 * 受控弹窗注册栈（用于 Cmd+W：只关弹窗、不关软件）。
 *
 * 每个弹窗打开时 registerModal(closeFn)，关闭时 unregisterModal()。
 * 当用户按 Cmd+W 且有弹窗打开时：Rust 端拦截窗口关闭 → emit "close-top-modal" →
 * 前端 closeTopModal() 关闭最近打开的那个弹窗。
 * 弹窗数（count）实时同步给 Rust，供其判断是否应拦截关闭请求。
 */

type CloseFn = () => void;

const stack: CloseFn[] = [];
let syncFn: ((count: number) => void) | null = null;

/** 设置弹窗数量变化时上报给 Rust 的同步回调（App 初始化时设置一次） */
export function setModalCountSync(fn: (count: number) => void) {
  syncFn = fn;
}

/** 弹窗打开时注册其关闭函数 */
export function registerModal(close: CloseFn) {
  stack.push(() => close());
  syncFn?.(stack.length);
}

/** 弹窗关闭时注销（移除最近注册的那个） */
export function unregisterModal() {
  if (stack.length) stack.pop();
  syncFn?.(stack.length);
}

/** 关闭最近打开的那个弹窗（Cmd+W 触发） */
export function closeTopModal() {
  stack[stack.length - 1]?.();
}

/** 当前打开的受控弹窗数量 */
export function openModalCount() {
  return stack.length;
}
