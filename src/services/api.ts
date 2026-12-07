import { invoke } from "@tauri-apps/api/core";
import {
  open,
  save,
} from "@tauri-apps/plugin-dialog";
import type {
  Literature,
  LiteratureInput,
  Group,
  DashboardStats,
  ImportItem,
  ImportResult,
  DirInfo,
  JournalOverride,
  JournalRecord,
} from "../types";

// ---------- 通用调用封装 ----------
async function call<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  return invoke<T>(cmd, args);
}

// ---------- 文献 CRUD ----------
export const api = {
  // 文献区目录（存储位置配置）
  getLiteratureDir: (): Promise<DirInfo> => call("get_literature_dir"),

  setLiteratureDir: (newDir: string): Promise<DirInfo> =>
    call("set_literature_dir", { newDir }),

  // 默认导出格式（jjyj / sjjj / gb）
  getExportFormat: (): Promise<string> => call("get_export_format"),

  setExportFormat: (format: string): Promise<string> =>
    call("set_export_format", { format }),

  // 文献
  listLiterature: (): Promise<Literature[]> =>
    call("list_literature"),

  getLiterature: (id: number): Promise<Literature> =>
    call("get_literature", { id }),

  createLiterature: (input: LiteratureInput): Promise<Literature> =>
    call("create_literature", { input }),

  updateLiterature: (id: number, input: LiteratureInput): Promise<Literature> =>
    call("update_literature", { id, input }),

  // 更新 PDF 绑定（本地路径或线上链接）
  updateLiteraturePdf: (id: number, link: string): Promise<void> =>
    call("update_literature_pdf", { id, link }),

  // 更新备注/标注
  updateLiteratureNote: (id: number, note: string): Promise<void> =>
    call("update_literature_note", { id, note }),

  deleteLiterature: (id: number): Promise<void> =>
    call("delete_literature", { id }),

  deleteLiteratureBatch: (ids: number[]): Promise<void> =>
    call("delete_literature_batch", { ids }),

  // 回收站（最近 7 天删除的文献，可还原 / 彻底删除）
  listTrash: (): Promise<Literature[]> => call("list_trash"),

  restoreLiterature: (id: number): Promise<void> =>
    call("restore_literature", { id }),

  restoreLiteratureBatch: (ids: number[]): Promise<void> =>
    call("restore_literature_batch", { ids }),

  purgeLiterature: (id: number): Promise<void> =>
    call("purge_literature", { id }),

  purgeLiteratureBatch: (ids: number[]): Promise<void> =>
    call("purge_literature_batch", { ids }),

  // 分组
  listGroups: (): Promise<{ records: Group[]; total: number }> =>
    call("list_groups"),

  // 各分组（含子分组）的文献数统计：分组路径 → 文献数
  countGroupLiterature: (): Promise<Record<string, number>> =>
    call("count_group_literature"),

  createGroup: (name: string, desc?: string): Promise<Group> =>
    call("create_group", { name, desc }),

  updateGroup: (id: number, name: string, desc?: string): Promise<Group> =>
    call("update_group", { id, name, desc }),

  deleteGroup: (id: number, name: string): Promise<void> =>
    call("delete_group", { id, name }),

  // 移动/重命名分组（含所有后代）：oldName → newName（完整 path）
  moveGroup: (oldName: string, newName: string): Promise<void> =>
    call("move_group", { oldName, newName }),

  // 把单篇文献添加到某分组（追加到「分组」字段，去重）
  addLiteratureGroup: (id: number, group: string): Promise<void> =>
    call("add_literature_group", { id, group }),

  // 统计
  getDashboardStats: (): Promise<DashboardStats> =>
    call("get_dashboard_stats"),

  // 导入（Rust 端批量写入 SQLite）
  importLiteratureBatch: (items: ImportItem[]): Promise<ImportResult> =>
    call("import_literature_batch", { items }),

  // 数据导出（跨电脑迁移）：把整个数据库备份为自包含 .db 快照
  exportDatabase: (destPath: string): Promise<void> =>
    call("export_database", { destPath }),

  // 数据恢复：把导出的 .db 快照恢复到当前文献区目录（自动先备份当前库）
  importDatabase: (srcPath: string): Promise<DirInfo> =>
    call("import_database", { srcPath }),

  // EndNote 导出：把全部文献导出为 EndNote Import 标签格式（.enw）
  exportEndnote: (destPath: string): Promise<void> =>
    call("export_endnote", { destPath }),

  // EndNote 导入：读取 .enl / .enlx 返回其中 XML 文本
  readEndnoteFile: (path: string): Promise<string> =>
    call("read_endnote_file", { path }),

  // 用系统默认浏览器打开在线链接（后端自动补 https://doi.org/）
  openUrl: (url: string): Promise<void> => call("open_url", { url }),

  // 期刊导航：读取全部用户编辑覆盖（官网 URL / 影响因子）
  getJournalOverrides: (): Promise<JournalOverride[]> =>
    call("get_journal_overrides"),

  // 期刊导航：保存一条用户编辑覆盖（url / if 传 undefined 表示保留原值；两者都删则清除覆盖）
  setJournalOverride: (
    panel: string,
    id: number,
    url?: string | null,
    ifv?: number | null
  ): Promise<void> =>
    call("set_journal_override", { panel, id, url, if: ifv }),

  // 期刊导航：读取全部期刊记录（自定义新增 + 编辑覆盖 + 删除标记）
  listJournalRecords: (): Promise<JournalRecord[]> =>
    call("list_journal_records"),

  // 期刊导航：新增自定义期刊，返回新 id（负整数）
  addJournal: (
    panel: string,
    name: string,
    issn?: string | null,
    level?: number | null,
    type?: string | null,
    url?: string | null,
    ifv?: number | null
  ): Promise<number> =>
    call("add_journal", { panel, name, issn, level, type, url, if: ifv }),

  // 期刊导航：软删除（进垃圾桶，可还原）
  deleteJournal: (panel: string, id: number): Promise<void> =>
    call("delete_journal", { panel, id }),

  // 期刊导航：还原被删除的期刊
  restoreJournal: (panel: string, id: number): Promise<void> =>
    call("restore_journal", { panel, id }),

  // 期刊导航：彻底删除（不可恢复）
  purgeJournal: (panel: string, id: number): Promise<void> =>
    call("purge_journal", { panel, id }),

  // 双击打开题录文件（.ris/.enw/.bib）：取出并清空后端缓存的文件路径
  takeOpenedFiles: (): Promise<string[]> => call("take_opened_files"),
};

// ---------- 本地 PDF 绑定（原生文件选择器） ----------
// 这是本迁移的核心改进：不再粘贴线上 URL，而是弹系统对话框选本地 PDF，
// 存本地绝对路径；打开时用系统默认程序打开。
export const pdfBinding = {
  /**
   * 弹出系统原生文件选择对话框，让用户选一个本地 PDF。
   * 返回选中文件的绝对路径；取消返回 null。
   */
  async pickLocalPdf(): Promise<string | null> {
    const file = await open({
      multiple: false,
      directory: false,
      filters: [
        { name: "PDF 文件", extensions: ["pdf"] },
        { name: "所有文件", extensions: ["*"] },
      ],
      title: "选择本地 PDF 文献",
    });
    if (file === null) return null;
    // open() 单文件模式返回 string | string[]，这里取 string
    return Array.isArray(file) ? (file[0] ?? null) : file;
  },

  /**
   * 用系统默认程序打开本地 PDF（Rust 端调用 open::that）。
   */
  async openLocalPdf(path: string): Promise<void> {
    return call("open_local_pdf", { path });
  },

  /**
   * 检查本地路径是否存在（用于 UI 上判断绑定是否有效）。
   */
  async checkPdfExists(path: string): Promise<boolean> {
    return call("check_pdf_exists", { path });
  },
};

// ---------- 导出为文本文件（保存到本地 .txt / .bib） ----------
export async function saveReferencesToFile(content: string, defaultName: string): Promise<void> {
  const path = await save({
    defaultPath: defaultName,
    filters: [{ name: "文本文件", extensions: ["txt"] }],
  });
  if (!path) return;
  return call("write_text_file", { path, content });
}

// ---------- 文献区目录（原生目录选择器） ----------
/**
 * 弹出系统原生目录选择对话框，让用户选定「文献区目录」。
 * 返回选中目录的绝对路径；取消返回 null。
 */
export async function pickLiteratureDir(): Promise<string | null> {
  const dir = await open({
    multiple: false,
    directory: true,
    title: "选择文献区目录（文献数据将保存在此）",
  });
  if (dir === null) return null;
  return Array.isArray(dir) ? (dir[0] ?? null) : dir;
}

// ---------- 数据导出（原生保存对话框） ----------
/**
 * 弹出系统原生「保存文件」对话框，让用户选择导出文件位置与文件名。
 * 返回目标绝对路径；取消返回 null。
 */
export async function pickExportPath(): Promise<string | null> {
  const path = await save({
    defaultPath: "文献数据备份.db",
    filters: [{ name: "SQLite 数据库", extensions: ["db"] }],
    title: "导出文献数据（保存为 .db 快照）",
  });
  if (!path) return null;
  return path;
}

// ---------- 数据恢复（原生文件选择对话框） ----------
/**
 * 弹出系统原生文件选择框，让用户选择要恢复的 .db 快照文件。
 * 返回选中文件绝对路径；取消返回 null。
 */
export async function pickImportPath(): Promise<string | null> {
  const file = await open({
    multiple: false,
    directory: false,
    filters: [
      { name: "文献数据快照（.db）", extensions: ["db"] },
      { name: "所有文件", extensions: ["*"] },
    ],
    title: "选择要恢复的文献数据快照（.db）",
  });
  if (file === null) return null;
  return Array.isArray(file) ? (file[0] ?? null) : file;
}

// ---------- EndNote 导出（原生保存对话框） ----------
/**
 * 弹出「保存文件」对话框，让用户选择 EndNote 导出文件位置。
 * 导出为 EndNote Import 标签格式（.enw），用 EndNote 的「文件 → 导入 → 文件→
 * 选择 "EndNote Import" 过滤器即可导入。
 * 返回目标绝对路径；取消返回 null。
 */
export async function pickEndnoteExportPath(): Promise<string | null> {
  const path = await save({
    defaultPath: "EndNote文献导出.enw",
    filters: [{ name: "EndNote Import", extensions: ["enw"] }],
    title: "导出文献为 EndNote Import 格式（.enw）",
  });
  if (!path) return null;
  return path;
}

// ---------- 题录导入（原生文件选择对话框） ----------
/**
 * 弹出系统原生文件选择框，让用户选择题录文件（.enl / .enlx / .ris / .enw / .bib）。
 * 返回选中文件绝对路径；取消返回 null。
 */
export async function pickEndnoteFile(): Promise<string | null> {
  const file = await open({
    multiple: false,
    directory: false,
    filters: [
      { name: "题录文件（EndNote / RIS / ENW / BibTeX）", extensions: ["enl", "enlx", "ris", "enw", "bib"] },
      { name: "所有文件", extensions: ["*"] },
    ],
    title: "选择题录文件（.enl / .enlx / .ris / .enw / .bib）",
  });
  if (file === null) return null;
  return Array.isArray(file) ? (file[0] ?? null) : file;
}
