import { useEffect, useState } from "react";
import { Modal, Form, Input, InputNumber, Select, App } from "antd";
import { api } from "../services/api";
import type { Literature } from "../types";
import { useEnterConfirm } from "../hooks/useEnterConfirm";
import { useCmdWClose } from "../hooks/useCmdWClose";

interface Props {
  open: boolean;
  record: Literature | null; // null = 新增
  groups: string[]; // 现有分组名，供 select 多选
  onClose: () => void;
  onSaved: () => void;
}

export default function LitEditModal({ open, record, groups, onClose, onSaved }: Props) {
  const { message } = App.useApp();
  const [form] = Form.useForm();
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (open) {
      if (record) {
        form.setFieldsValue({
          标题: record["标题"],
          作者: record["作者"],
          年份: record["年份"],
          来源期刊: record["来源期刊"],
          DOI链接: record["DOI链接"],
          PDF链接: record["PDF链接"],
          状态: record["状态"] ?? "待拆解",
          关键词: splitTags(record["关键词"]),
          分组: splitTags(record["分组"]),
          摘要: record["摘要"],
          备注: record["备注"],
        });
      } else {
        form.resetFields();
      }
    }
  }, [open, record, form]);

  const handleSave = async () => {
    const v = await form.validateFields();
    setSaving(true);    try {
      const input = {
        标题: (v["标题"] ?? "").trim(),
        作者: (v["作者"] ?? "").trim(),
        年份: v["年份"] ?? undefined,
        来源期刊: (v["来源期刊"] ?? "").trim(),
        DOI链接: (v["DOI链接"] ?? "").trim(),
        PDF链接: (v["PDF链接"] ?? "").trim(),
        // 拆解状态字段已从表单移除，编辑时保留原值，新增时用默认值
        状态: record ? (record["状态"] ?? "待拆解") : "待拆解",
        关键词: (v["关键词"] ?? []).join(","),
        分组: (v["分组"] ?? []).join(","),
        摘要: (v["摘要"] ?? "").trim(),
        备注: (v["备注"] ?? "").trim(),
        // 长备注：编辑表单不直接编辑，编辑时保留原值，新增时为默认空值
        长备注: record ? (record["长备注"] ?? "") : "",
      };
      if (record) {
        await api.updateLiterature(record.id, input);
      } else {
        await api.createLiterature(input);
      }
      message.success(record ? "保存成功" : "文献已新增");
      onSaved();
      onClose();
    } catch (e) {
      message.error(String(e));
    } finally {
      setSaving(false);
    }
  };

  // 回车触发保存（弹窗打开时监听；保存中忽略；摘要/备注 textarea 内回车不拦截）
  useEnterConfirm(handleSave, { enabled: open, disabled: saving });

  // Cmd+W 关闭本弹窗（而不是关掉软件）
  useCmdWClose(onClose, open);

  return (
    <Modal
      title={record ? "编辑文献" : "新增文献"}
      open={open}
      onCancel={onClose}
      onOk={handleSave}
      confirmLoading={saving}
      okText="保存"
      cancelText="取消"
      width={720}
      destroyOnClose
    >
      <Form form={form} layout="vertical">
        <Form.Item name="标题" label="标题" rules={[{ required: true, message: "请输入标题" }]}>
          <Input placeholder="文献标题" />
        </Form.Item>
        <Form.Item name="作者" label="作者">
          <Input placeholder="作者，多个用逗号分隔" />
        </Form.Item>
        <Form.Item name="年份" label="年份">
          <InputNumber style={{ width: "100%" }} min={1900} max={2100} placeholder="年份" />
        </Form.Item>
        <Form.Item name="来源期刊" label="来源期刊">
          <Input placeholder="期刊 / 会议 / 出版社" />
        </Form.Item>
        <Form.Item name="DOI链接" label="DOI 链接">
          <Input placeholder="DOI 或链接" />
        </Form.Item>
        <Form.Item name="分组" label="主题（可多选）">
          <Select
            mode="tags"
            placeholder="输入或选择主题"
            options={groups.map((g) => ({ label: g, value: g }))}
          />
        </Form.Item>
        <Form.Item name="关键词" label="关键词">
          <Select mode="tags" placeholder="输入关键词" />
        </Form.Item>
        <Form.Item name="摘要" label="摘要">
          <Input.TextArea rows={5} placeholder="摘要" />
        </Form.Item>
        <Form.Item name="备注" label="备注 / 标注">
          <Input.TextArea rows={3} placeholder="笔记、心得、待办…" />
        </Form.Item>
      </Form>
    </Modal>
  );
}

function splitTags(v?: string | string[] | null): string[] {
  if (!v) return [];
  if (Array.isArray(v)) return v;
  return String(v)
    .split(/[,，;；]/)
    .map((s) => s.trim())
    .filter(Boolean);
}
