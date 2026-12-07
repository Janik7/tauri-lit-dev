import { api, pdfBinding } from "../services/api";

/**
 * 一篇文献可绑定多个 PDF（正文、附录…）。多个绑定以换行分隔存储在「PDF链接」字段。
 * 这里提供拆分 / 取显示名 / 打开的公共工具。
 */

/** 拆分为单个 PDF 绑定（按换行），去除空行 */
export function splitPdfs(v?: string | null): string[] {
  if (!v) return [];
  return String(v)
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean);
}

/** 绑定项显示名：本地路径取文件名，线上链接原样显示 */
export function pdfFileName(link: string): string {
  if (/^https?:\/\//i.test(link)) return link;
  const parts = link.split(/[\\/]/);
  return parts[parts.length - 1] || link;
}

/** 打开单个 PDF 绑定：线上链接走默认浏览器，本地路径走系统默认程序 */
export function openPdfLink(link: string): Promise<void> {
  if (/^https?:\/\//i.test(link)) {
    return api.openUrl(link).then(() => {});
  }
  return pdfBinding.openLocalPdf(link);
}
