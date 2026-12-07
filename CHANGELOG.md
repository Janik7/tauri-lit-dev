# 更新日志

本项目遵循 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/) 规范，版本号遵循 [语义化版本](https://semver.org/lang/zh-CN/)。

## [0.1.0] - 2026-11

### 新增
- **文献库**：题录新增 / 编辑 / 删除 / 搜索，字段完整（标题、作者、年份、期刊、DOI、摘要、关键词、备注等）。
- **多级分组**：层级文件夹式分组管理，侧边栏折叠树 + 数量统计。
- **本地 PDF 绑定打开**：系统原生文件对话框选择本地 PDF，一键用默认程序打开；保留线上链接方式。
- **批量导入**：解析 `.ris` / `.bib` / `.enw` 题录文件（EndNote / NoteExpress / RefWorks），自动去重。
- **回收站**：删除进入回收站，7 天内可还原。
- **统计概览**：文献总数、今日 / 本周新增，期刊来源 / 主题分布（饼图 ↔ 列表双视图）。
- **引用导出**：经济研究 / 世界经济 / GB·T 7714 格式，复制或存为文件。
- **本地存储**：文献数据存于用户自定义的「文献区目录」`literature.db`（SQLite），完全本地。
- **DMG 打包**：自研 `make-dmg.sh` 打包脚本，绕开 Tauri 内嵌 create-dmg 的 bug。

### 技术栈
- 桌面壳：Tauri 2（Rust）
- 前端：React 18 · TypeScript · Vite 5 · Ant Design 5 · ECharts
- 存储：SQLite（rusqlite）
