# 文献研读 · Windows 版开发指南

> 本 zip 包含「文献研读」桌面应用的完整 Tauri 2 源码，用于在 **Windows** 上继续开发 / 移植。
> 原项目面向 macOS（Apple 芯片）开发，本指南说明如何在 Windows 上搭建环境、构建 .exe，并列出需要做的平台适配。

---

## 一、项目简介

「文献研读」是一款本地文献管理工作台：题录 CRUD、批量导入 `.ris/.bib/.enw`、层级分组、本地 PDF 绑定打开、统计概览（期刊/主题分布，饼图↔列表切换、7+1 归并）、引用导出、回收站。

**技术栈**
- 桌面壳：**Tauri 2**（Rust 后端）
- 前端：**React 18 + TypeScript + Vite 5**
- UI：**Ant Design 5**、ECharts
- 存储：**SQLite**（rusqlite，bundled 特性，无需外部依赖）

---

## 二、Windows 环境搭建（一次性）

### 1. 安装 Rust（MSVC 工具链）
1. 安装 **Visual Studio Build Tools**（含「使用 C++ 的桌面开发」工作负载）——MSVC 链接器必经依赖。
2. 安装 Rust：下载 [rustup-init.exe](https://rustup.rs)，选择 **`x86_64-pc-windows-msvc`** 工具链。
3. 验证：`rustc --version`、`cargo --version`。

### 2. 安装 WebView2
Windows 10/11 多数自带 **Microsoft Edge WebView2 Runtime**。若目标机器没有，安装包会提示，或到微软官网单独装。

### 3. 安装 Node.js + 包管理器
建议 Node 18+（项目用 Vite 5 / TS 5.6）。装好后：

```bash
# 在项目根目录
npm install
```

> 若 `npm install` 慢，可换国内镜像：`npm config set registry https://registry.npmmirror.com`

---

## 三、构建与运行

```bash
# 开发模式（热更新，带调试窗口）
npm run tauri dev

# 构建 Windows 发行版（产出 .exe + NSIS/MSI 安装包）
npm run tauri build
```

构建产物位于 `src-tauri/target/release/bundle/`：
- `nsis/` → **安装程序 .exe**（推荐分发）
- `msi/` → MSI 安装包

> 首次 `tauri build` 会**全量编译 Rust 依赖**，耗时较长属正常。
> 前端代码改动无须重编 Rust：`npm run build` 生成 `dist/` 后，`tauri build` 会自动嵌入。

---

## 四、平台适配点清单（关键）

原代码大部分已跨平台，**仅以下少数点需为 Windows 调整**：

### 1. 双击打开题录文件（唯一必须改的 Rust 点）
- **现状（macOS）**：`src-tauri/src/lib.rs` 用
  `#[cfg(target_os = "macos")] if let RunEvent::Opened { urls } = event { ... }`
  接收「打开方式」传来的文件，写入 `OPENED_FILES` 缓存并 `emit("open-files", files)` 推给前端。
- **Windows 实现**：Windows 没有 `RunEvent::Opened`。标准做法是**文件关联 + 命令行参数**：
  1. 保留 `tauri.conf.json` 中已有的 `fileAssociations`（`.ris/.enw/.bib`），Windows 会自动注册关联。
  2. 双击关联文件时，Windows 会把文件路径作为**命令行参数**传给已运行/新启动的 exe。
  3. 用 `tauri-plugin-single-instance` 保证单实例，并在回调里拿 `argv`，过滤出 `.ris/.enw/.bib`，等效写入 `OPENED_FILES` + `emit("open-files", files)`。
  4. **前端无需改动**：`App.tsx` 已统一监听 `open-files` 事件并调用 `take_opened_files` 兜底，接口跨平台一致。
- **建议 Cargo.toml 增加**：`tauri-plugin-single-instance = "2"`。

### 2. 图标（生成 Windows .ico）
- 当前 `src-tauri/icons/` 是 macOS 用的 png/icns。Windows 需要 `.ico`。
- 从源图生成全套图标（含 ico / icns / png）：
  ```bash
  npx tauri icon icon-src/<源图>.png     # 源图建议 1024x1024
  ```
  生成的图标会覆盖到 `src-tauri/icons/`，Windows 构建会自动用 `.ico`。

### 3. 关闭窗口快捷键
- 已适配：`lib.rs` 的 `on_window_event` 拦截 `CloseRequested`（Cmd+W / Ctrl+W）已在 **macOS/Windows/Linux** 通用，前端 `useCmdWClose` 逻辑不变，无需改动。

### 4. 其他已验证跨平台、无需改动的部分
- **打开 PDF / 在线链接**：`commands.rs` 用 `open = "5"` 的 `open::that()`（跨平台）。
- **SQLite 存储**：`rusqlite` bundled，无需额外安装。
- **文件关联**：`tauri.conf.json` 已配置。
- **前端 React/antd**：无平台相关 API。

### 5. 可选：数据目录默认位置
- 原 macOS 默认把文献区目录放在 iCloud（用户手动配置）。Windows 上没有 iCloud，首次启动会走「未配置 → 引导用户自选目录」逻辑，正常可用；若想默认放 Windows 的用户目录，可调整 `db.rs` 的 `resolve_database_dir`。

---

## 五、一键开发 Prompt（可整段复制给 AI 助手）

> 你在 Windows 上打开源码后，可直接把下面这段拷给 AI（如 WorkBuddy / Claude / ChatGPT），让它帮你完成剩余移植。

---

**角色**：高级前端 / Rust 工程师。目标：把「文献研读」Tauri 2 桌面应用（当前已为 macOS 版）移植并可在 Windows 上构建运行。

**项目技术栈**：Tauri 2（Rust 后端）+ React 18 + TypeScript + Vite + Ant Design 5 + SQLite（rusqlite bundled）。

**当前代码位置**：本 zip 解压后的项目根目录（`src/` 前端、`src-tauri/src/` 后端）。

**已完成的事实**：
- 前端与绝大多数后端逻辑已跨平台（`open::that` 打开 PDF/链接、`on_window_event` 处理关闭窗口、SQLite 本地存储、fileAssociations 已配置）。
- 后端唯一的 macOS 专属代码是 `src-tauri/src/lib.rs` 里 `#[cfg(target_os = "macos")]` 的 `RunEvent::Opened`，用于接收「双击打开 .ris/.enw/.bib 题录文件」。

**请在 Windows 上完成以下任务**：
1. 环境已按项目内《Windows 开发指南》装好（Rust-MSVC、Node、WebView2）。先跑 `npm install`。
2. **实现 Windows「双击打开题录文件」**：用 `tauri-plugin-single-instance` 保证单实例；在它的回调里解析命令行参数，过滤出 `.ris/.enw/.bib` 文件路径；把路径写入现有 `OPENED_FILES` 缓存（`lib.rs` 里的 global static），并 `emit("open-files", files)`。保持前端 `App.tsx` 对 `open-files` 事件和 `take_opened_files` 的现有接口不变。
3. **生成 Windows 图标**：用 `npx tauri icon <1024x1024源图>` 生成 `.ico`，确保 Windows 构建有图标。
4. 跑 `npm run tauri build` 直到产出 `src-tauri/target/release/bundle/nsis/*.exe`；修复过程中出现的任何编译/运行错误（尤其 Windows 平台差异）。
5. 验证：应用能启动、能导入 `.ris` 题录、能双击该文件用本应用打开、PDF 能调用系统默认程序打开、统计概览图表正常。
6. 完成后给出：构建产物路径、遇到的平台差异与处理方式、以及一份给测试人员的 Windows 安装与注意事项。

**约束**：不改动业务逻辑与数据库结构；不引入额外重型依赖；保持原有 UI（中文、Ant Design 5）风格一致。

---

## 六、交付物内容

| 目录 / 文件 | 说明 |
|---|---|
| `src/` | 前端源码（React + TS） |
| `src-tauri/` | Rust 后端 + Tauri 配置（含 `tauri.conf.json`、`Cargo.toml`） |
| `docs/` | 项目介绍、本指南 |
| `package.json` / `vite.config.ts` / `tsconfig*.json` | 前端构建配置 |
| 排除项 | `node_modules/`、`src-tauri/target/`、`dist/`（可在 Windows 上 `npm install` / 构建时自动再生） |

---

## 七、分发建议（Windows）

- 首选 **NSIS 安装包**（自动装 WebView2、注册文件关联、生成开始菜单/桌面快捷方式）。
- 若需免安装绿色版：`tauri build` 的 `bundle/nsis/*-setup.exe` 之外，`target/release/文献研读.exe` 是最小可执行文件（首次运行需目标机有 WebView2）。
- 上线分发若需规避 SmartScreen 警告，需申请 **代码签名证书**（EV/OV），属可选优化。

---

*祝你移植顺利。*
