import { useEffect, useRef, useState } from "react";
import { Modal, Button, Typography, List, Tag, Space, App } from "antd";
import { readTextFile } from "@tauri-apps/plugin-fs";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { CloudUploadOutlined, InboxOutlined } from "@ant-design/icons";
import { api } from "../services/api";
import { parseImportFile, normalizeImports } from "../services/parsers";
import type { ImportItem } from "../types";
import { useEnterConfirm } from "../hooks/useEnterConfirm";
import { useCmdWClose } from "../hooks/useCmdWClose";

interface Props {
  open: boolean;
  onClose: () => void;
  onDone: () => void;
  /** 由概览「文献导入」卡片拖拽传入的初始文件路径，非空时自动解析 */
  initialPath?: string | null;
  /** 每次拖拽自增，用于同一文件重复拖入也能触发重新解析 */
  initialKey?: number;
}

/**
 * 导入文献：从本地选择 .ris / .bib / .enw 文件，解析后预览，确认后写入 SQLite。
 * 支持两种触发方式：① 选择文件按钮；② 从概览「文献导入」卡片拖拽文件进入（initialPath）。
 */
export default function ImportModal({ open, onClose, onDone, initialPath, initialKey = 0 }: Props) {
  const { message, modal } = App.useApp();
  const [items, setItems] = useState<ImportItem[]>([]);
  const [fileName, setFileName] = useState("");
  const [busy, setBusy] = useState(false);
  const [importing, setImporting] = useState(false);

  // 读取并解析某个题录文件，失败或空结果时给出提示
  const loadFromPath = async (path: string) => {
    setBusy(true);
    try {
      const text = await readTextFile(path);
      const raw = parseImportFile(path, text);
      const parsed = normalizeImports(raw);
      if (!parsed.length) {
        message.error("未能从该文件解析出文献，请确认是 .ris、.bib 或 .enw 格式。");
        return;
      }
      setItems(parsed);
      setFileName(path.split(/[\\/]/).pop() ?? path);
    } catch (e) {
      message.error("文件读取失败：" + String(e));
    } finally {
      setBusy(false);
    }
  };

  // 处理拖拽初始文件：每次 initialKey 变化时，若带路径则自动解析
  const lastKeyRef = useRef(initialKey);
  useEffect(() => {
    if (initialKey !== lastKeyRef.current) {
      lastKeyRef.current = initialKey;
      if (initialPath) loadFromPath(initialPath);
    }
    // 仅在 initialKey 变化时触发
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialKey]);

  const handlePickFile = async () => {
    const file = await openDialog({
      multiple: false,
      directory: false,
      filters: [
        { name: "文献文件", extensions: ["ris", "bib", "txt", "enw"] },
      ],
      title: "选择文献题录文件 (.ris / .bib / .enw)",
    });
    if (!file) return;
    const path = Array.isArray(file) ? file[0] : file;
    await loadFromPath(path);
  };

  const handleClear = () => {
    setItems([]);
    setFileName("");
  };

  const handleImport = async () => {
    if (!items.length) return;
    setImporting(true);
    try {
      const res = await api.importLiteratureBatch(items);
      if (res.failedCount > 0) {
        // 部分未导入（含「该文献已存在」去重提示）
        // 说明：在 <AntApp> 提供者内部必须用 App.useApp() 返回的 modal 实例，
        // 静态 Modal.warning 不挂接 App/ConfigProvider 上下文，点了不显示。
        const notes = res.failed.map((f) => `《${f.title}》：${f.error}`).join("；");
        modal.warning({
          title: `已导入 ${res.createdCount} 篇，${res.failedCount} 篇未导入`,
          content: notes,
          okText: "知道了",
        });
      } else {
        message.success(`已导入 ${res.createdCount} 篇文献`);
      }
      handleClear();
      onDone();
      onClose();
    } catch (e) {
      message.error(String(e));
    } finally {
      setImporting(false);
    }
  };

  // 回车触发「确定导入」（导入中或无题录时禁用）
  useEnterConfirm(handleImport, {
    enabled: open,
    disabled: importing || !items.length,
  });

  // Cmd+W 关闭本弹窗（而不是关掉软件）
  useCmdWClose(onClose, open);

  return (
    <Modal
      title="导入文献"
      open={open}
      onCancel={onClose}
      width={680}
      footer={[
        items.length ? (
          <Button key="clear" onClick={handleClear}>
            清空
          </Button>
        ) : null,
        <Button key="cancel" onClick={onClose}>
          关闭
        </Button>,
        <Button
          key="import"
          type="primary"
          disabled={!items.length}
          loading={importing}
          onClick={handleImport}
        >
          确定导入（{items.length} 篇）
        </Button>,
      ]}
    >
      <Space direction="vertical" style={{ width: "100%" }}>
        <Button
          icon={<CloudUploadOutlined />}
          loading={busy}
          onClick={handlePickFile}
          block
          size="large"
        >
          {fileName ? `已选择：${fileName}，重新选择…` : "选择文献文件（.ris / .bib / .enw）"}
        </Button>

        {items.length > 0 ? (
          <List
            size="small"
            bordered
            style={{ maxHeight: "46vh", overflowY: "auto" }}
            dataSource={items}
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
                  {it["摘要"] ? (
                    <div
                      style={{
                        fontSize: 12,
                        color: "#555",
                        lineHeight: 1.6,
                        marginTop: 4,
                        display: "-webkit-box",
                        WebkitLineClamp: 2,
                        WebkitBoxOrient: "vertical",
                        overflow: "hidden",
                      }}
                    >
                      {it["摘要"]}
                    </div>
                  ) : null}
                </div>
              </List.Item>
            )}
          />
        ) : (
          <div style={{ textAlign: "center", padding: "28px 0", color: "#999" }}>
            <InboxOutlined style={{ fontSize: 40 }} />
            <div style={{ marginTop: 8 }}>
              支持 EndNote、NoteExpress、RefWorks、NoteFirst 导出的 .ris 或 .bib（BibTeX）文件
            </div>
          </div>
        )}
      </Space>
    </Modal>
  );
}
