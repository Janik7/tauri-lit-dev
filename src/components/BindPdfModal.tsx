import { useEffect, useState } from "react";
import { Modal, Button, Typography, Space, App, List, Tag } from "antd";
import {
  FolderOpenOutlined,
  FilePdfOutlined,
  LinkOutlined,
  DeleteOutlined,
  PlusOutlined,
} from "@ant-design/icons";
import { pdfBinding, api } from "../services/api";
import { splitPdfs, pdfFileName, openPdfLink } from "../utils/pdf";
import type { Literature } from "../types";
import { useEnterConfirm } from "../hooks/useEnterConfirm";
import { useCmdWClose } from "../hooks/useCmdWClose";

interface Props {
  open: boolean;
  record: Literature | null;
  onClose: () => void;
  onSaved: () => void;
}

/**
 * 绑定 PDF 弹窗（支持多 PDF：正文 / 附录…）。
 * 多个绑定按换行存储在「PDF链接」字段；这里以列表方式管理：
 * 逐个添加本地文件/线上链接，可对单个绑定「打开 / 删除」。
 */
export default function BindPdfModal({ open, record, onClose, onSaved }: Props) {
  const { message, modal } = App.useApp();
  // 当前这一批 PDF 绑定（每项为一个本地路径或线上链接）
  const [items, setItems] = useState<string[]>([]);
  // 待检查存在性的本地绑定 path（用于 Alert 提示）
  const [manualUrl, setManualUrl] = useState("");
  const [bindMode, setBindMode] = useState<"local" | "url">("local");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (open && record) {
      setItems(splitPdfs(record["PDF链接"]));
      setManualUrl("");
      setBindMode("local");
    }
  }, [open, record]);

  const handlePick = async () => {
    const picked = await pdfBinding.pickLocalPdf();
    if (picked) {
      // 去重（同路径不重复绑定）
      setItems((prev) => (prev.includes(picked) ? prev : [...prev, picked]));
    }
  };

  const handleAddUrl = () => {
    const u = manualUrl.trim();
    if (!u) {
      message.info("请先粘贴线上链接");
      return;
    }
    setItems((prev) => (prev.includes(u) ? prev : [...prev, u]));
    setManualUrl("");
  };

  const removeItem = (link: string) => {
    setItems((prev) => prev.filter((x) => x !== link));
  };

  const handleOpen = (link: string) => {
    openPdfLink(link).catch((e) => message.error("打开失败：" + String(e)));
  };

  const handleSave = async () => {
    if (!record) return;
    setSaving(true);
    try {
      await api.updateLiteraturePdf(record.id, items.join("\n"));
      message.success(items.length ? "PDF 绑定已保存" : "已清空 PDF 绑定");
      onSaved();
      onClose();
    } catch (e) {
      message.error(String(e));
    } finally {
      setSaving(false);
    }
  };

  const handleClearAll = () => {
    modal.confirm({
      title: "清空全部 PDF 绑定？",
      content: `将移除该文献的全部 ${items.length} 个 PDF 绑定。`,
      okText: "确认清空",
      okButtonProps: { danger: true },
      cancelText: "取消",
      onOk: () => setItems([]),
    });
  };

  // 回车触发「保存绑定」（弹窗打开时监听；保存中忽略；线上链接输入框内回车已 stopPropagation 不触发保存）
  useEnterConfirm(handleSave, { enabled: open, disabled: saving });

  // Cmd+W 关闭本弹窗（而不是关掉软件）
  useCmdWClose(onClose, open);

  return (
    <Modal
      title="绑定 PDF"
      open={open}
      onCancel={onClose}
      width={600}
      zIndex={1100}
      footer={[
        items.length ? (
          <Button key="clear" danger icon={<DeleteOutlined />} onClick={handleClearAll}>
            清空全部
          </Button>
        ) : null,
        <Button key="cancel" onClick={onClose}>
          取消
        </Button>,
        <Button key="save" type="primary" onClick={handleSave} loading={saving}>
          保存绑定
        </Button>,
      ]}
    >
      <Typography.Text strong>
        {record?.["标题"]}
        {record?.["年份"] ? `（${record["年份"]}）` : ""}
      </Typography.Text>
      <Typography.Text type="secondary" style={{ display: "block", marginTop: 2 }}>
        已绑定 {items.length} 个 PDF{items.length ? "（可绑定正文、附录等多个文件）" : "，点击下方按钮添加"}
      </Typography.Text>

      {/* 已有绑定列表 */}
      <List
        size="small"
        bordered
        style={{ marginTop: 12, maxHeight: 180, overflowY: "auto" }}
        locale={{ emptyText: "尚未绑定任何 PDF" }}
        dataSource={items}
        renderItem={(link) => (
          <List.Item
            actions={[
              <Button
                key="open"
                size="small"
                type="link"
                icon={<FilePdfOutlined />}
                onClick={() => handleOpen(link)}
              >
                打开
              </Button>,
              <Button
                key="del"
                size="small"
                type="text"
                danger
                icon={<DeleteOutlined />}
                onClick={() => removeItem(link)}
              >
                删除
              </Button>,
            ]}
          >
            <List.Item.Meta
              title={<Tag color="red">{pdfFileName(link)}</Tag>}
              description={
                <span style={{ fontSize: 12, color: "#888", wordBreak: "break-all" }}>
                  {link}
                </span>
              }
            />
          </List.Item>
        )}
      />

      {/* 添加区 */}
      <div style={{ marginTop: 12 }}>
        <Space>
          <Button
            type={bindMode === "local" ? "primary" : "default"}
            icon={<FolderOpenOutlined />}
            onClick={() => setBindMode("local")}
          >
            本地文件
          </Button>
          <Button
            type={bindMode === "url" ? "primary" : "default"}
            icon={<LinkOutlined />}
            onClick={() => setBindMode("url")}
          >
            线上链接
          </Button>
        </Space>
      </div>

      {bindMode === "local" ? (
        <div style={{ marginTop: 12 }}>
          <Button icon={<PlusOutlined />} onClick={handlePick} block>
            添加本地 PDF 文件…
          </Button>
          <Typography.Text type="secondary" style={{ fontSize: 12, display: "block", marginTop: 8 }}>
            从本机磁盘选择 PDF（正文、附录可多次添加）。
          </Typography.Text>
        </div>
      ) : (
        <div style={{ marginTop: 12 }}>
          <Space.Compact style={{ width: "100%" }}>
            <input
              type="text"
              value={manualUrl}
              onChange={(e) => setManualUrl(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.stopPropagation(); // 只「添加」，不冒泡触发 Modal 的保存
                  handleAddUrl();
                }
              }}
              placeholder="粘贴 PDF 的线上链接（https 网址）"
              style={{
                flex: 1,
                padding: "6px 10px",
                border: "1px solid #d9d9d9",
                borderRight: "none",
                borderRadius: 6,
                fontSize: 13,
              }}
            />
            <Button icon={<PlusOutlined />} onClick={handleAddUrl}>
              添加
            </Button>
          </Space.Compact>
          <Typography.Text type="secondary" style={{ fontSize: 12, display: "block", marginTop: 8 }}>
            粘贴线上链接点「添加」，可多次添加多个链接。
          </Typography.Text>
        </div>
      )}
    </Modal>
  );
}
