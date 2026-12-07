import { useState } from "react";
import {
  Modal,
  Button,
  Typography,
  Alert,
  App,
  Space,
  Divider,
  List,
  Tag,
} from "antd";
import {
  FolderOpenOutlined,
  FolderOutlined,
  ExportOutlined,
  ImportOutlined,
  CloudUploadOutlined,
  InboxOutlined,
} from "@ant-design/icons";
import {
  api,
  pickLiteratureDir,
  pickExportPath,
  pickImportPath,
  pickEndnoteExportPath,
  pickEndnoteFile,
} from "../services/api";
import { parseEndnoteXml, parseImportFile, normalizeImports } from "../services/parsers";
import type { DirInfo, ImportItem } from "../types";
import { useEnterConfirm } from "../hooks/useEnterConfirm";
import { useCmdWClose } from "../hooks/useCmdWClose";

interface Props {
  open: boolean;
  /** setup = 设置页可取消修改；firstrun = 首次启动引导（不可取消） */
  mode: "setup" | "firstrun";
  /** 当前文献区目录（未配置时为 null） */
  currentDir: string | null;
  onClose: () => void;
  onSaved: (info: DirInfo) => void;
}

/**
 * 文献区目录设置：选定「文献区目录」——所有文献数据（数据库/分组/标注）的存储位置。
 * 首次启动引导时不可取消，必须选定后才能进入应用。
 */
export default function LitDirModal({
  open,
  mode,
  currentDir,
  onClose,
  onSaved,
}: Props) {
  const { message, modal } = App.useApp();
  const [picked, setPicked] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [importing, setImporting] = useState(false);
  const [enExporting, setEnExporting] = useState(false);

  // EndNote 导入状态
  const [endnoteItems, setEndnoteItems] = useState<ImportItem[]>([]);
  const [endnoteFileName, setEndnoteFileName] = useState("");
  const [endnoteBusy, setEndnoteBusy] = useState(false);
  const [endnoteImporting, setEndnoteImporting] = useState(false);

  const handleExport = async () => {
    const path = await pickExportPath();
    if (!path) {
      message.info("已取消导出");
      return;
    }
    setExporting(true);
    try {
      await api.exportDatabase(path);
      message.success("数据已导出：" + path);
    } catch (e) {
      message.error("导出失败：" + String(e));
    } finally {
      setExporting(false);
    }
  };

  // 数据合并导入：选择 .db 快照，当前库没有的补充进来，已有的保留当前
  const handleImport = async () => {
    const file = await pickImportPath();
    if (!file) {
      message.info("已取消导入");
      return;
    }
    const name = file.split(/[\\/]/).pop() ?? file;
    modal.confirm({
      title: "合并导入文献数据快照",
      content: (
        <div>
          将把「{name}」里的文献<b>并入</b>当前文献区：当前没有的会补充导入；
          <br />
          当前库已有的（按 DOI 或 标题+作者+年份 判定）<b>保留现有数据，不会被改动</b>。
          <br />
          确认继续？
        </div>
      ),
      okText: "确认合并导入",
      cancelText: "取消",
      onOk: async () => {
        setImporting(true);
        try {
          const info = await api.importDatabase(file);
          setPicked(null);
          const added = info.importedNew ?? 0;
          const skipped = info.importedSkipped ?? 0;
          const restored = info.importedRestored ?? 0;
          const parts: string[] = [];
          if (added) parts.push(`新增 ${added} 篇`);
          if (restored) parts.push(`从回收站恢复 ${restored} 篇`);
          if (skipped) parts.push(`已有 ${skipped} 篇已保留`);
          message.success(`合并完成：${parts.join("，") || "无变化"}`);
          onSaved(info);
        } catch (e) {
          message.error("导入失败：" + String(e));
        } finally {
          setImporting(false);
        }
      },
    });
  };

  // EndNote 格式导出（.enw）
  const handleEnExport = async () => {
    const path = await pickEndnoteExportPath();
    if (!path) {
      message.info("已取消导出");
      return;
    }
    setEnExporting(true);
    try {
      await api.exportEndnote(path);
      message.success("已导出为 EndNote 格式：" + path);
    } catch (e) {
      message.error("导出失败：" + String(e));
    } finally {
      setEnExporting(false);
    }
  };

  const handlePick = async () => {
    const dir = await pickLiteratureDir();
    if (dir) setPicked(dir);
    else message.info("未选择目录");
  };

  // ---------- EndNote 导入 ----------
  const handlePickEndnote = async () => {
    const file = await pickEndnoteFile();
    if (!file) {
      message.info("已取消选择");
      return;
    }
    setEndnoteBusy(true);
    try {
      const text = await api.readEndnoteFile(file);
      const fname = file.toLowerCase();
      // .enl / .enlx 走 EndNote XML 解析；其余（.ris/.enw/.bib 等）按内容自动识别
      const parsed = /\.(enl|enlx)$/.test(fname)
        ? normalizeImports(parseEndnoteXml(text))
        : normalizeImports(parseImportFile(fname, text));
      if (!parsed.length) {
        message.error("未能从该题录文件解析出文献，请确认其包含题录记录。");
        return;
      }
      setEndnoteItems(parsed);
      setEndnoteFileName(file.split(/[\\/]/).pop() ?? file);
    } catch (e) {
      message.error(String(e));
    } finally {
      setEndnoteBusy(false);
    }
  };

  const handleImportEndnote = async () => {
    if (!endnoteItems.length) return;
    setEndnoteImporting(true);
    try {
      const res = await api.importLiteratureBatch(endnoteItems);
      message.success(`已导入 ${res.createdCount} 篇文献`);
      setEndnoteItems([]);
      setEndnoteFileName("");
    } catch (e) {
      message.error(String(e));
    } finally {
      setEndnoteImporting(false);
    }
  };

  const handleSave = async () => {
    const target = picked?.trim() || currentDir?.trim();
    if (!target) {
      message.warning("请先选择文献区目录");
      return;
    }
    setSaving(true);
    try {
      const info = await api.setLiteratureDir(target);
      setPicked(null);
      message.success("文献区目录已更新");
      onSaved(info);
    } catch (e) {
      message.error(String(e));
    } finally {
      setSaving(false);
    }
  };

  const displayDir = picked || currentDir;

  // 回车触发「保存并应用」（弹窗打开时监听；未选目录或保存中忽略）
  useEnterConfirm(handleSave, { enabled: open, disabled: saving || !displayDir });

  // Cmd+W 关闭本弹窗（setup 模式可关；firstrun 引导不可被 Cmd+W 关闭）
  useCmdWClose(onClose, open && mode === "setup");

  return (
    <Modal
      title={
        mode === "firstrun" ? "欢迎使用文献研读 · 设置文献区" : "设置文献区目录"
      }
      open={open}
      closable={mode === "setup"}
      maskClosable={false}
      onCancel={onClose}
      width={760}
      style={{ top: 40, paddingBottom: 20 }}
      styles={{ body: { maxHeight: "calc(100vh - 160px)", overflowY: "auto", paddingRight: 8 } }}
      footer={[
        mode === "setup" ? (
          <Button key="cancel" onClick={onClose}>
            取消
          </Button>
        ) : null,
        <Button
          key="save"
          type="primary"
          icon={<FolderOutlined />}
          loading={saving}
          disabled={!displayDir}
          onClick={handleSave}
        >
          保存并应用
        </Button>,
      ]}
    >
      <Space direction="vertical" style={{ width: "100%" }}>
        <Alert
          type="info"
          showIcon
          message="文献区目录"
          description="所有文献数据（导入的文献记录、分组、标注）都会保存在你选定的这个目录下，数据库文件为其中的 literature.db。"
        />

        <Button
          icon={<FolderOpenOutlined />}
          loading={saving}
          onClick={handlePick}
          block
          size="large"
        >
          {displayDir ? "重新选择目录…" : "选择文献区目录…"}
        </Button>

        {displayDir ? (
          <Typography.Text
            code
            style={{
              display: "block",
              wordBreak: "break-all",
              fontSize: 12,
              padding: "8px 10px",
              background: "#1f1f1f",
              color: "#e8e8e8",
              borderRadius: 6,
            }}
          >
            {displayDir}
          </Typography.Text>
        ) : (
          <Typography.Text type="secondary">
            尚未选择目录。请选择文献区存储位置后，点击「保存并应用」。
          </Typography.Text>
        )}
      </Space>

      {mode === "setup" && (
        <>
          <Divider style={{ margin: "16px 0" }} />
          <Space direction="vertical" style={{ width: "100%" }}>
            <Typography.Text strong>
              数据导出
            </Typography.Text>
            <Alert
              type="info"
              showIcon
              message="导出全部文献数据。可选两种格式：本程序数据 / EndNote 格式。"
            />
            <Button
              icon={<ExportOutlined />}
              loading={exporting}
              onClick={handleExport}
              block
            >
              以本程序数据导出（.db 快照）
            </Button>
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
              打包为自包含的 SQLite 快照，可在任意电脑上用下方的「合并导入」读回本程序。
            </Typography.Text>
            <Button
              icon={<FolderOutlined />}
              loading={enExporting}
              onClick={handleEnExport}
              block
            >
              以 EndNote 导出（.enw）
            </Button>
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
              导出全部文献为 EndNote Import 标签格式（.enw）。在 EndNote 中选
              「文件 → 导入 → 文件」，导入选项选「EndNote Import」即可导入。
            </Typography.Text>
            <Button
              icon={<ImportOutlined />}
              loading={importing}
              onClick={handleImport}
              block
            >
              从 .db 快照合并导入（补充缺失文献）
            </Button>
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
              选择一份之前导出的「文献数据备份.db」。当前没有的文献会补充导入；
              已有的（按 DOI 或 标题+作者+年份 判定）保留现有数据，不会被覆盖。
            </Typography.Text>
          </Space>

          <Divider style={{ margin: "16px 0 0" }} />
          <Space direction="vertical" style={{ width: "100%" }}>
            <Typography.Text strong>
              导入题录（.enl / .enlx / .ris / .enw / .bib）
            </Typography.Text>
            <Alert
              type="info"
              showIcon
              message="从外部文献库导入题录。"
              description="支持 EndNote（.enl / .enlx）、RIS（.ris）、EndNote 标记（.enw）、BibTeX（.bib）；解析出的题录可预览后写入文献库。"
            />
            <Button
              icon={<ImportOutlined />}
              loading={endnoteBusy}
              onClick={handlePickEndnote}
              block
            >
              {endnoteFileName
                ? `已选择：${endnoteFileName}，重新选择…`
                : "选择题录文件（.enl / .enlx / .ris / .enw / .bib）…"}
            </Button>

            {endnoteItems.length > 0 ? (
              <>
                <List
                  size="small"
                  bordered
                  style={{ maxHeight: 240, overflowY: "auto" }}
                  dataSource={endnoteItems}
                  renderItem={(it, i) => (
                    <List.Item>
                      <div style={{ width: "100%" }}>
                        <Typography.Text strong>
                          #{i + 1} {it["标题"] || "（无标题）"}
                        </Typography.Text>
                        <div style={{ color: "#888", fontSize: 12, marginTop: 2 }}>
                          {[it["作者"], it["年份"], it["来源期刊"]]
                            .filter(Boolean)
                            .join(" · ")}
                        </div>
                        {it["关键词"]?.length ? (
                          <div style={{ marginTop: 4 }}>
                            {it["关键词"].map((k) => (
                              <Tag key={k} style={{ fontSize: 11 }}>
                                {k}
                              </Tag>
                            ))}
                          </div>
                        ) : null}
                      </div>
                    </List.Item>
                  )}
                />
                <Button
                  type="primary"
                  icon={<CloudUploadOutlined />}
                  loading={endnoteImporting}
                  onClick={handleImportEndnote}
                  block
                >
                  导入题录（{endnoteItems.length} 篇）
                </Button>
              </>
            ) : (
              <div style={{ textAlign: "center", padding: "12px 0", color: "#999" }}>
                <InboxOutlined style={{ fontSize: 26 }} />
                <div style={{ marginTop: 4, fontSize: 12 }}>
                  支持 .enl / .enlx / .ris / .enw / .bib
                </div>
              </div>
            )}
          </Space>
        </>
      )}
    </Modal>
  );
}
