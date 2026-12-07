# 贡献指南

感谢你愿意为 **文献研读** 贡献代码、想法或反馈。这份指南帮助你快速上手，让协作更顺畅。

## 开发环境

在开始前，请先完成本地开发环境的搭建：

```bash
# 1. 安装 Rust 工具链（若尚未安装）
curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh

# 2. 安装前端依赖
npm install

# 3. 启动开发模式（前端热更新 + Rust 后端）
npm run tauri dev
```

详细的环境搭建与目录结构说明，请参阅 [`docs/开发者指南.md`](docs/开发者指南.md)。

## 提交 Issue

- **Bug 报告**：请描述复现步骤、期望行为与实际行为，并附上运行环境（macOS 版本、架构、应用版本）。
- **功能建议**：请说明使用场景与期望效果。

## 提交 Pull Request

1. 从 `main` 分支新建一个功能分支：`git checkout -b feat/your-feature`。
2. 提交信息遵循 [Conventional Commits](https://www.conventionalcommits.org/) 规范，例如：
   - `feat: 支持按年份筛选文献`
   - `fix: 修复 row_to_lit 在 NULL 字段下的崩溃`
   - `docs: 更新 README`
3. 改动前请先阅读 `docs/开发者指南.md` 中「重要修改点」章节，尤其是：
   - `row_to_lit` 的非空读取坑（可空列应使用 `Option<String>` 兜底）；
   - 增删 `文献` 表列时需同步更新 `db.rs`、`commands.rs` 与前端结构体；
   - 涉及新后端命令时需在 `lib.rs` 的 `generate_handler!` 注册。
4. 在 PR 描述中说明改动内容、动机与测试方式。

## 代码风格

- 前端：TypeScript + React，遵循项目内已有的组件与 hooks 组织方式。
- 后端：Rust，运行 `cargo fmt` 与 `cargo check` 确保无编译警告。
- 中英文注释均可，但保持用户可见文案为中文。

## License

通过提交内容到本仓库，你同意你的贡献在 [MIT License](LICENSE) 下发布。
