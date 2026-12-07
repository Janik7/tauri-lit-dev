#!/usr/bin/env bash
# 生成「文献研读」的安装 DMG（绕开 tauri 内嵌 create-dmg 的 find_mount_dir grep 正则 bug）
#
# 用法：
#   ./make-dmg.sh             # 用已构建好的 .app 生成 DMG
#   ./make-dmg.sh --build     # 先执行 tauri build --bundles app，再生成 DMG
#
# 输出：src-tauri/target/release/bundle/dmg/文献研读_<ver>_<arch>.dmg
#
# 背景：tauri 自带的 bundle_dmg.sh（内嵌于 CLI 二进制，每次构建重新生成、无法直接改模板）
# 在 find_mount_dir 里用 `grep -E "${dev_name}"` 把设备名当正则解析，在部分 macOS 系统 grep
# 下触发 `brackets ([ ]) not balanced` 导致 DMG 构建失败。本脚本直接改用 hdiutil 原生流程，
# 完全不使用 create-dmg，规避该 bug。

set -euo pipefail

# ---- 路径 ----
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SRC_TAURI="$ROOT/src-tauri"
APP_NAME="文献研读"
VERSION="$(node -p "require('$ROOT/src-tauri/tauri.conf.json').version" 2>/dev/null || echo '0.1.0')"
ARCH="$(uname -m)"
[ "$ARCH" = "arm64" ] && ARCH="aarch64" || ARCH="x86_64"

APP_PATH="$SRC_TAURI/target/release/bundle/macos/${APP_NAME}.app"
DMG_DIR="$SRC_TAURI/target/release/bundle/dmg"
DMG_PATH="$DMG_DIR/${APP_NAME}_${VERSION}_${ARCH}.dmg"
VOLUME_NAME="${APP_NAME}"

# ---- 可选：先构建 .app ----
if [[ "${1:-}" == "--build" ]]; then
  echo ">> 构建 .app（仅 app，跳过有 bug 的内置 dmg）..."
  (
    cd "$ROOT"
    export PATH="$HOME/.cargo/bin:$PATH"
    npm run tauri build -- --bundles app
  )
fi

# ---- 校验 .app ----
if [[ ! -d "$APP_PATH" ]]; then
  echo "错误：未找到 ${APP_PATH}" >&2
  echo "请先运行 ./make-dmg.sh --build" >&2
  exit 1
fi

mkdir -p "$DMG_DIR"

# ---- 准备临时目录与可写镜像 ----
STAGE="$(mktemp -d "$SRC_TAURI/target/release/bundle/dmg/.dmg-stage.XXXXXX")"
trap 'rm -rf "$STAGE" >/dev/null 2>&1 || true' EXIT

WRITABLE_IMG="$STAGE/rw.dmg"
MOUNTPOINT="$STAGE/vol"

echo ">> 创建可写磁盘镜像..."
hdiutil create \
  -volname "$VOLUME_NAME" \
  -srcfolder "$APP_PATH" \
  -ov \
  -fs HFS+ \
  -format UDRW \
  "$WRITABLE_IMG" >/dev/null

echo ">> 挂载..."
# 读取 attach 输出第一行的第一列作为设备名（例如 /dev/disk4），不用 grep，规避正则解析问题
DEVICE="$(hdiutil attach "$WRITABLE_IMG" -mountpoint "$MOUNTPOINT" -nobrowse -noverify \
  | head -n 1 | awk '{print $1}')"
if [[ -z "$DEVICE" ]] || [[ "$DEVICE" != /dev/* ]]; then
  echo "错误：无法解析挂载设备（得到：${DEVICE}）" >&2
  exit 1
fi

# ---- 添加「拖到 Applications 文件夹」链接 ----
ln -s /Applications "$MOUNTPOINT/Applications"

# ---- 附带「项目开发指南」（供他人调整修改）----
# 1) 放入 .app 资源内（随应用分发）
GUIDE_SRC="$ROOT/docs/开发者指南.md"
GUIDE_IN_APP="$MOUNTPOINT/${APP_NAME}.app/Contents/Resources/项目开发指南.md"
if [[ -f "$GUIDE_SRC" ]]; then
  cp "$GUIDE_SRC" "$GUIDE_IN_APP" 2>/dev/null || true
  # 2) 也在 DMG 根目录放一份（Finder 直接可见）
  cp "$GUIDE_SRC" "$MOUNTPOINT/项目开发指南.md" 2>/dev/null || true
  echo ">> 已附带项目开发指南到 DMG 与 .app 资源目录"
else
  echo ">> 警告：未找到 docs/开发者指南.md，跳过附带文档"
fi

# ---- 收尾：设置图标可见、清理、卸载、压缩 ----
# AppleScript 美化（图标排版）需要 Finder/Automation 权限，非必要；这里仅设置体积图标，
# 使其在 Finder 中显示应用图标
if [[ -f "$APP_PATH/Contents/Resources/${APP_NAME}.icns" ]]; then
  cp "$APP_PATH/Contents/Resources/${APP_NAME}.icns" "$MOUNTPOINT/.VolumeIcon.icns" 2>/dev/null || true
fi

# 删除文件系统事件日志（UDRW 镜像自动生成的临时目录，无需保留）
rm -rf "$MOUNTPOINT/.fseventsd" 2>/dev/null || true

echo ">> 卸载..."
hdiutil detach "$DEVICE" >/dev/null

echo ">> 压缩为只读 UDZO 镜像..."
rm -f "$DMG_PATH"
hdiutil convert \
  -format UDZO \
  -imagekey zlib-level=9 \
  -o "$DMG_PATH" \
  "$WRITABLE_IMG" >/dev/null

echo ">> 完成：$DMG_PATH"
ls -lh "$DMG_PATH"
