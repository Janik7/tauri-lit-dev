import { useEffect, useState } from "react";
import { Modal, Input, Button, Typography, Space, App } from "antd";
import { CopyOutlined, SaveOutlined } from "@ant-design/icons";
import { saveReferencesToFile } from "../services/api";
import { formatReferences } from "../services/export";
import type { Literature, ExportFormat } from "../types";
import { useEnterConfirm } from "../hooks/useEnterConfirm";
import { useCmdWClose } from "../hooks/useCmdWClose";

interface Props {
  open: boolean;
  records: Literature[];
  fmt: ExportFormat;
  onClose: () => void;
}

// 格式显示名
const FMT_LABEL: Record<ExportFormat, string> = {
  jjyj: "经济研究（GB/T 7714 顺序编码制）",
  sjjj: "世界经济（著者-出版年制）",
  gb: "GB / GB/T 7714（标准国标）",
};

export default function ExportModal({ open, records, fmt, onClose }: Props) {
  const { message } = App.useApp();
  const [text, setText] = useState("");

  useEffect(() => {
    if (open) {
      if (!records.length) {
        setText("（暂无文献可导出）");
      } else {
        setText(formatReferences(records, fmt));
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, records, fmt]);

  const handleCopy = async () => {
    if (!text.trim()) {
      message.info("暂无可复制的内容");
      return;
    }
    try {
      await navigator.clipboard.writeText(text);
      message.success("已复制到剪贴板");
    } catch {
      message.info("复制失败，请手动选择复制");
    }
  };

  const handleSave = async () => {
    try {
      await saveReferencesToFile(text, "参考文献.txt");
    } catch (e) {
      message.error(String(e));
    }
  };

  // 回车触发主操作「复制到剪贴板」（弹窗打开时监听；导出文本区为只读 textarea，回车不拦截保留换行）
  useEnterConfirm(handleCopy, { enabled: open, disabled: !text.trim() });

  // Cmd+W 关闭本弹窗（而不是关掉软件）
  useCmdWClose(onClose, open);

  return (
    <Modal
      title={`导出参考文献（${records.length} 篇）`}
      open={open}
      onCancel={onClose}
      width={680}
      footer={[
        <Button key="close" onClick={onClose}>
          关闭
        </Button>,
        <Button key="save" icon={<SaveOutlined />} onClick={handleSave} disabled={!text.trim()}>
          保存为文件
        </Button>,
        <Button
          key="copy"
          type="primary"
          icon={<CopyOutlined />}
          onClick={handleCopy}
          disabled={!text.trim()}
        >
          复制到剪贴板
        </Button>,
      ]}
    >
      <Space direction="vertical" style={{ width: "100%" }}>
        <Space>
          <Typography.Text strong>参考格式</Typography.Text>
          <Typography.Text code>{FMT_LABEL[fmt]}</Typography.Text>
        </Space>
        <Typography.Text type="secondary" style={{ fontSize: 12 }}>
          卷、期、页码等字段未收录时保持留空（不编造要素）。
        </Typography.Text>
        <Input.TextArea
          value={text}
          readOnly
          rows={12}
          style={{
            fontFamily: "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace",
            fontSize: 12.5,
            background: "#fafafa",
          }}
        />
      </Space>
    </Modal>
  );
}
