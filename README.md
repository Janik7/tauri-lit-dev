<div align="center">

# 📚 文献研读 · 科研文献管理工作台

> 一款面向定量科研（经济 / 金融 / 管理 等）的 **本地桌面文献管理应用**。
> 由 Tauri 2 + React 驱动的轻量级桌面端，数据完全存储在本地。

**题录管理 · 分组归档 · 本地 PDF 绑定打开 · 统计概览 · 一键引用导出**

</div>

---

## ✨ 特性亮点

- **📄 文献库 CRUD**：新增 / 编辑 / 删除 / 搜索，字段完整（标题、作者、年份、期刊、DOI、摘要、关键词、备注等）。
- **🗂 多级分组**：支持层级文件夹式分组 ，侧边栏折叠树 + 数量统计。
- **📖 本地 PDF 绑定**：用**系统原生文件对话框**选择本地 PDF，一键用系统默认程序打开；也保留线上链接方式。
- **📥 批量导入**：解析 EndNote / NoteExpress / RefWorks 导出的 `.ris` / `.bib` / `.enw` 题录文件，自动去重。
- **🗑 回收站**：删除进入回收站，7 天内可还原，防止误删。
- **📊 统计概览**：文献总数、今日 / 本周新增，期刊来源 / 主题分布（饼图 ↔ 列表双视图，自动归并前 7 大项）。
- **📤 引用导出**：一键导出为 **经济研究 / 世界经济 / GB·T 7714** 等格式，复制或存为文件。
- **🔒 完全本地、隐私安全**：所有数据存储在用户自定义的 `literature.db`（SQLite），**不上传任何服务器**，离线可用；PDF 绑定的是原文件绝对路径，不会复制 / 移动你的文件。

---

## 🖥 安装与使用

### 下载

- **macOS（Apple 芯片 / arm64）· v0.1.0**：[下载 DMG（3.5 MB）](https://github.com/Janik7/tauri-lit-dev/releases/latest/download/wenxian-yandu-0.1.0-aarch64.dmg)
- **Windows（x64）**：即将提供 — [前往 Releases 页面](https://github.com/Janik7/tauri-lit-dev/releases)（安装包构建完成后在此更新下载直链）

<!-- 预留：Windows 安装包上传后，把上面 Windows 一行替换为
     - **Windows（x64）· v0.1.0**：[下载安装包（.exe）](https://github.com/Janik7/tauri-lit-dev/releases/latest/download/wenxian-yandu-0.1.0-x64-setup.exe)
     约定附件名 wenxian-yandu-0.1.0-x64-setup.exe（NSIS 安装包，见 docs/Windows开发指南.md）；
     附件名必须用 ASCII，GitHub 会过滤中文字符导致直链 404。 -->

其他版本与更新说明见 [Releases 页面](https://github.com/Janik7/tauri-lit-dev/releases)。

当前已发布版本为 **macOS（Apple 芯片 / arm64）**，未做开发者签名；Windows 版尚在移植中，详见 [Windows 开发指南](docs/Windows开发指南.md)。

1. 双击打开下载好的 DMG，将「文献研读」拖入 **Applications** 文件夹。
2. 首次打开若提示「无法验证开发者」：**右键 → 打开**，或在「系统设置 → 隐私与安全性」中放行一次即可。
3. 首次启动引导选择「**文献区目录**」——所有数据将保存在这里。
4. 在概览页点「上传文献文件」，拖入你的 `.ris / .bib / .enw` 题录文件即可开始使用。

> 💡 **跨设备同步**：将「文献区目录」纳入云盘同步（iCloud / 坚果云等），即可自动同步文献数据。

---

## 🛠 从源码构建

### 环境要求

- **Node.js** ≥ 18
- **Rust** 工具链（[rustup 安装](https://rustup.rs/)）：`curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh`

### 开发模式（热更新）

```bash
npm install
npm run tauri dev
```

### 构建发布版

```bash
# 仅构建 release 版 .app
npm run tauri build -- --bundles app

# 一步到位：构建 .app 并封装为 DMG
npm run build:dmg
```

产物路径：

| 产物 | 路径 |
| --- | --- |
| 应用本体 | `src-tauri/target/release/bundle/macos/文献研读.app` |
| 安装镜像 | `src-tauri/target/release/bundle/dmg/文献研读_0.1.0_aarch64.dmg` |

---

## 🧱 技术栈

| 层 | 技术 |
| --- | --- |
| 桌面壳 | **Tauri 2**（Rust） |
| 前端 | **React 18 · TypeScript · Vite 5** |
| UI | **Ant Design 5** + **ECharts**（图表） |
| 存储 | **SQLite**（rusqlite） |

---

## 📁 项目结构

```
tauri-lit-dev/
├── src/                      # 前端（React）
│   ├── App.tsx               # 主入口 / 路由 / 全局状态
│   ├── pages/                # Dashboard / Literature / Trash / Journals
│   ├── components/           # 编辑 / 导入 / 导出 / PDF绑定 / 文献区设置 / PieChart
│   ├── services/             # 前端调 Rust 命令的封装
│   └── types/  hooks/  utils/
├── src-tauri/                # 后端（Rust）
│   ├── src/
│   │   ├── main.rs           # 后端入口
│   │   ├── lib.rs            # Tauri builder
│   │   ├── commands.rs       # 命令实现（CRUD / 导入 / 导出 / 统计）
│   │   └── db.rs             # 建表 / 迁移 / 配置
│   ├── tauri.conf.json       # 应用配置
│   └── make-dmg.sh           # DMG 打包脚本
├── docs/                     # 项目介绍 & 开发者指南
└── package.json
```

完整开发文档见 [`docs/开发者指南.md`](docs/开发者指南.md)，其中包含**已知问题**（如 `row_to_lit` 的 NULL 读取坑）与常见任务改动点。

---

## 🗄 数据位置

| 项 | 说明 |
| --- | --- |
| 数据库 | `<文献区目录>/literature.db`（SQLite，含文献、分组、期刊全部数据） |
| 存储位置配置 | `~/Library/Application Support/com.janik.lit-dev/config.json` |
| PDF | 记录原文件绝对路径，不复制、不移动 |

> 数据表：`文献`、`分组`、`期刊`。字段模型详见 `docs/开发者指南.md`。

---

## 🤝 贡献

欢迎提交 Issue 与 Pull Request！请阅读 [CONTRIBUTING.md](CONTRIBUTING.md)。

## 📜 License

本项目基于 [MIT License](LICENSE) 开源。

---

*祝研究顺利。 📖*
