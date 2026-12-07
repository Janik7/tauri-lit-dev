// 「未分组文献」哨兵值：作为 currentGroup 的一种特殊取值，表示筛选「未加入任何分组」的文献。
// 与后端 commands.rs 的 UNGROUPED_KEY 一致；不会是真实分组名（真实分组名不含 __）
export const UNGROUPED_GROUP = "__ungrouped__";

// 文献实体
export interface Literature {
  id: number; // SQLite 自增主键
  标题: string;
  作者: string;
  年份?: number;
  来源期刊?: string;
  DOI链接?: string;
  摘要?: string;
  主题?: string; // 逗号分隔标签
  关键词?: string;
  状态?: string; // 待拆解 / 已拆解 / 已完成
  备注?: string;
  长备注?: string; // 长备注：仅详情页显示，批注弹窗可编辑
  PDF链接?: string; // 本地 PDF 绝对路径
  分组?: string; // 逗号分隔
  删除时间?: string; // 回收站用：软删除时间（正常文献为 undefined）
}

// 新建/编辑文献时提交的字段（不含 id）
export type LiteratureInput = Omit<Literature, "id">;

// 分组实体
export interface Group {
  id: number;
  分组名称: string;
  描述?: string;
}

// 概览统计
export interface DashboardStats {
  文献总数: number;
  今日新增: number;
  本周新增: number;
  分组分布: Record<string, number>;
  期刊分布: Record<string, number>;
  作者分布: Record<string, number>;
}

// 导入题录项
export interface ImportItem {
  标题: string;
  作者: string;
  年份?: number;
  来源期刊: string;
  摘要: string;
  DOI链接: string;
  主题: string[];
  关键词: string[];
  状态: string;
  备注: string;
}

// 解析结果
export interface ParseResult {
  items: ImportItem[];
}

// 批量导入返回
export interface ImportResult {
  createdCount: number;
  failedCount: number;
  failed: { title: string; error: string }[];
}

// 导出格式
export type ExportFormat = "jjyj" | "sjjj" | "gb";

// 文献区目录信息（存储位置）
export interface DirInfo {
  configured: boolean; // 是否已由用户设定文献区目录
  dir: string; // 当前文献区根目录绝对路径
  dbPath: string; // 数据库文件绝对路径
  importedNew?: number; // 合并导入时新增的文献数
  importedSkipped?: number; // 合并导入时因已存在而跳过的文献数
  importedRestored?: number; // 合并导入时从回收站恢复的文献数
}

// 期刊导航：用户编辑覆盖记录（官网 URL / 影响因子）
export interface JournalOverride {
  panel: string; // ssci / cssci
  id: number; // 期刊在静态目录中的序号
  url?: string | null; // 用户填写的官网 URL
  if?: number | null; // 用户填写的影响因子
}

// 期刊导航：完整期刊记录（含自定义新增 / 删除标记 / 编辑覆盖）
export interface JournalRecord {
  panel: string; // ssci / cssci
  id: number; // 静态为正数序号；自定义为负数
  name?: string | null; // 期刊名称（自定义期刊必有；静态可能为 null）
  issn?: string | null;
  level?: number | null; // SSCI 分区
  type?: string | null; // CSSCI 版本（正版/扩展版）
  url?: string | null; // 官网链接（编辑覆盖）
  if?: number | null; // 影响因子（编辑覆盖 / 自定义）
  is_custom: boolean; // 是否为用户自定义期刊
  deleted_at?: string | null; // 删除时间（null=正常，非 null=在菜单「回收站」）
}
