import { useCallback, useEffect, useState } from "react";
import type { Key } from "react";
import {
  Typography,
  Button,
  Space,
  Table,
  Tag,
  App,
  Popconfirm,
} from "antd";
import {
  UndoOutlined,
  DeleteOutlined,
  ClearOutlined,
  ReloadOutlined,
} from "@ant-design/icons";
import type { TableProps } from "antd";
import { api } from "../services/api";
import type { Literature } from "../types";

interface Props {
  refreshTick: number;
}

/** 把后端返回的 UTC 时间（YYYY-MM-DD HH:MM:SS）格式化为本地可读时间 */
function formatDeletedAt(s?: string): string {
  if (!s) return "—";
  // 补上 Z 视为 UTC，再转本地
  const date = new Date(s.replace(" ", "T") + "Z");
  if (Number.isNaN(date.getTime())) return s;
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  const h = String(date.getHours()).padStart(2, "0");
  const min = String(date.getMinutes()).padStart(2, "0");
  return `${y}-${m}-${d} ${h}:${min}`;
}

export default function Trash({ refreshTick }: Props) {
  const { message } = App.useApp();
  const [records, setRecords] = useState<Literature[]>([]);
  const [loading, setLoading] = useState(false);
  const [selectedRowKeys, setSelectedRowKeys] = useState<Key[]>([]);

  const loadTrash = useCallback(async () => {
    setLoading(true);
    try {
      const rows = await api.listTrash();
      setRecords(rows);
      setSelectedRowKeys([]);
    } catch (e) {
      message.error("回收站加载失败：" + String(e));
    } finally {
      setLoading(false);
    }
  }, [message]);

  useEffect(() => {
    loadTrash();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refreshTick]);

  const doRefresh = () => {
    loadTrash();
  };

  // 还原
  const restoreOne = async (r: Literature) => {
    try {
      await api.restoreLiterature(r.id);
      message.success(`已还原「${r["标题"]}」`);
      doRefresh();
    } catch (e) {
      message.error(String(e));
    }
  };

  const restoreSelected = async () => {
    const ids = selectedRowKeys.map(Number);
    const n = ids.length;
    try {
      await api.restoreLiteratureBatch(ids);
      message.success(`已还原 ${n} 篇文献`);
      doRefresh();
    } catch (e) {
      message.error(String(e));
    }
  };

  // 彻底删除
  const purgeOne = async (r: Literature) => {
    try {
      await api.purgeLiterature(r.id);
      message.success(`已彻底删除「${r["标题"]}」`);
      doRefresh();
    } catch (e) {
      message.error(String(e));
    }
  };

  const purgeSelected = async () => {
    const ids = selectedRowKeys.map(Number);
    const n = ids.length;
    try {
      await api.purgeLiteratureBatch(ids);
      message.success(`已彻底删除 ${n} 篇文献`);
      doRefresh();
    } catch (e) {
      message.error(String(e));
    }
  };

  const purgeAll = async () => {
    const ids = records.map((r) => r.id);
    if (!ids.length) return;
    try {
      await api.purgeLiteratureBatch(ids);
      message.success("已清空回收站");
      doRefresh();
    } catch (e) {
      message.error(String(e));
    }
  };

  const rowSelection: TableProps<Literature>["rowSelection"] = {
    selectedRowKeys,
    onChange: (keys) => setSelectedRowKeys(keys),
  };

  const columns: TableProps<Literature>["columns"] = [
    {
      title: "标题",
      dataIndex: "标题",
      key: "标题",
      ellipsis: true,
      render: (v: string) => (
        <span style={{ fontWeight: 500, color: "#b91c1c" }}>{v}</span>
      ),
    },
    { title: "作者", dataIndex: "作者", key: "作者", width: 180, ellipsis: true },
    { title: "年份", dataIndex: "年份", key: "年份", width: 70 },
    { title: "期刊", dataIndex: "来源期刊", key: "来源期刊", width: 130, ellipsis: true },
    {
      title: "删除时间",
      dataIndex: "删除时间",
      key: "删除时间",
      width: 130,
      render: (v?: string) => (
        <Tag color="orange" style={{ fontSize: 12 }}>
          {formatDeletedAt(v)}
        </Tag>
      ),
    },
    {
      title: "操作",
      key: "action",
      width: 160,
      render: (_, r) => (
        <Space size={2}>
          <Button
            size="small"
            type="text"
            icon={<UndoOutlined />}
            onClick={() => restoreOne(r)}
          >
            还原
          </Button>
          <Popconfirm
            title="彻底删除这篇文献？"
            description="删除后不可恢复。"
            onConfirm={() => purgeOne(r)}
          >
            <Button size="small" type="text" danger icon={<DeleteOutlined />}>
              彻底删除
            </Button>
          </Popconfirm>
        </Space>
      ),
    },
  ];

  return (
    <div>
      <Typography.Title level={3} style={{ marginBottom: 4 }}>
        垃圾桶
      </Typography.Title>
      <Typography.Paragraph type="secondary">
        最近 7 天删除的文献（超过 7 天自动清理）。可还原回文献库，或彻底删除（不可恢复）。
      </Typography.Paragraph>

      <Space style={{ marginBottom: 14, width: "100%", justifyContent: "space-between" }}>
        <Space>
          <Tag color="red" style={{ marginRight: 8 }}>
            {records.length} 篇
          </Tag>
          {selectedRowKeys.length > 0 && (
            <>
              <Button
                type="primary"
                icon={<UndoOutlined />}
                onClick={restoreSelected}
              >
                还原所选（{selectedRowKeys.length}）
              </Button>
              <Popconfirm
                title={`彻底删除选中的 ${selectedRowKeys.length} 篇文献？`}
                description="删除后不可恢复。"
                onConfirm={purgeSelected}
              >
                <Button danger icon={<DeleteOutlined />}>
                  彻底删除所选
                </Button>
              </Popconfirm>
            </>
          )}
        </Space>
        <Space>
          {records.length > 0 && (
            <Popconfirm
              title="清空回收站？"
              description={`将彻底删除全部 ${records.length} 篇文献，不可恢复。`}
              onConfirm={purgeAll}
            >
              <Button danger icon={<ClearOutlined />}>
                清空回收站
              </Button>
            </Popconfirm>
          )}
          <Button icon={<ReloadOutlined />} onClick={doRefresh}>
            刷新
          </Button>
        </Space>
      </Space>

      <Table<Literature>
        rowKey="id"
        columns={columns}
        dataSource={records}
        loading={loading}
        rowSelection={rowSelection}
        pagination={{ pageSize: 15, showSizeChanger: true }}
        size="middle"
        locale={{ emptyText: "垃圾桶是空的" }}
      />
    </div>
  );
}
