import { useMemo, useState, useEffect, useCallback } from "react";
import {
  Typography, Segmented, Input, Table, Tag, Space, Empty, Tooltip, Button,
  Dropdown, App, Modal, Form, InputNumber, Popconfirm,
} from "antd";
import type { ColumnsType } from "antd/es/table";
import type { TableProps } from "antd";
import type { MenuProps } from "antd";
import { ReloadOutlined, PlusOutlined, DeleteOutlined } from "@ant-design/icons";
import { SSCI_JOURNALS, CSSCI_JOURNALS, PRESET_JOURNAL_URLS } from "../data/journals";
import type { SSCIJournal, CSSCIJournal } from "../data/journals";
import { api } from "../services/api";
import type { JournalRecord } from "../types";

// 排序方向：ascend 升序 / descend 降序 / null 取消排序
type Dir = "ascend" | "descend" | null;

// 名称规范化：去所有非字母数字字符并转小写，用于容错匹配（预填官网映射）
const normName = (s: string) => s.toLowerCase().replace(/[^a-z0-9\u4e00-\u9fa5]/g, "");
// 预填官网映射：规范化 key → URL
const PRESET_URLS: Record<string, string> = {};
for (const [k, v] of Object.entries(PRESET_JOURNAL_URLS)) {
  PRESET_URLS[normName(k)] = v;
}
// 预填官网查表（容错大小写/标点）
const presetUrlFor = (name: string) => PRESET_URLS[normName(name)];

// 分区标签配色（SSCI 中科院分区；CSSCI 版本类型用中性色）
const LEVEL_TAG: Record<number, string> = {
  1: "red",
  2: "volcano",
  3: "gold",
  4: "default",
};
const TYPE_TAG: Record<string, string> = {
  正版: "blue",
  扩展版: "purple",
};

export default function Journals() {
  const { message } = App.useApp();

  // 当前板块：ssci / cssci
  const [panel, setPanel] = useState<"ssci" | "cssci">("ssci");
  // 视图：normal=正常目录 / trash=回收站（已删除的期刊）
  const [view, setView] = useState<"normal" | "trash">("normal");
  // 关键字（匹配期刊名称 / ISSN）
  const [keyword, setKeyword] = useState("");
  // SSCI 分区筛选：0 = 全部
  const [levelFilter, setLevelFilter] = useState<number>(0);
  // CSSCI 版本筛选：空 = 全部
  const [typeFilter, setTypeFilter] = useState<string>("");

  // 受控排序状态：点击列头排序 / 「重置排序」回退到默认排序都用它
  const INITIAL_SSCI_SORT = { name: null as Dir, level: null as Dir, _if: null as Dir };
  const INITIAL_CSSCI_SORT = { name: null as Dir, type: null as Dir };
  const [ssciSort, setSsciSort] = useState(INITIAL_SSCI_SORT);
  const [cssciSort, setCssciSort] = useState(INITIAL_CSSCI_SORT);

  // 全量期刊记录（数据库）：含自定义、编辑覆盖、删除标记。key = `${panel}:${id}`
  const [records, setRecords] = useState<Record<string, JournalRecord>>({});
  // 正在编辑的期刊（右键弹出编辑弹窗）
  const [editing, setEditing] = useState<{
    panel: string;
    id: number;
    name: string;
    url?: string;
    if?: number;
  } | null>(null);
  const [saving, setSaving] = useState(false);
  // 新增期刊弹窗表单
  const [adding, setAdding] = useState(false);
  const [addForm] = Form.useForm();
  const [addSaving, setAddSaving] = useState(false);

  // 刷新记录
  const reload = useCallback(async () => {
    const rows = await api.listJournalRecords();
    const m: Record<string, JournalRecord> = {};
    for (const r of rows) m[`${r.panel}:${r.id}`] = r;
    setRecords(m);
  }, []);

  // 首次加载
  useEffect(() => {
    let mounted = true;
    reload()
      .then(() => {
        if (mounted) message.success("期刊数据已加载");
      })
      .catch((e) => message.error(`加载期刊数据失败：${e}`));
    return () => {
      mounted = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 该 (panel,id) 是否已被软删除（无记录 = 未删除）
  const isDeleted = (panelName: string, id: number) =>
    !!records[`${panelName}:${id}`]?.deleted_at;
  // 某 (panel,id) 是否有数据库覆盖记录
  const rec = (panelName: string, id: number) => records[`${panelName}:${id}`];

  // 单个字段的最终展示值：数据库覆盖优先，其次预填/静态默认
  const finalUrl = (panelName: string, id: number, baseUrl?: string) => {
    const r = rec(panelName, id);
    if (r && r.url) return r.url;
    return baseUrl;
  };
  const finalIf = (panelName: string, id: number, baseIf?: number) => {
    const r = rec(panelName, id);
    if (r && r.if !== undefined && r.if !== null) return r.if;
    return baseIf;
  };

  // ---- 权威性排序比较器（数据源预排序：默认即按权威性排列） ----
  const ssciCompare = (a: SSCIJournal, b: SSCIJournal) => {
    if (a.level !== b.level) return a.level - b.level;
    const ia = a.if ?? 0;
    const ib = b.if ?? 0;
    if (ia !== ib) return ib - ia; // 影响因子高者在前
    return a.name.localeCompare(b.name);
  };
  const cssciCompare = (a: CSSCIJournal, b: CSSCIJournal) => {
    const ord = (t: string) => (t === "正版" ? 0 : 1);
    return ord(a.type) - ord(b.type) || a.name.localeCompare(b.name);
  };

  // 关键字匹配
  const kw = keyword.trim().toLowerCase();
  const kwMatch = (name: string, issn: string) => {
    if (!kw) return true;
    return name.toLowerCase().includes(kw) || issn.toLowerCase().includes(kw);
  };

  // 合并静态目录 + 自定义期刊，过滤已删除。返回带 _url/_if 的行
  const ssciData = useMemo(() => {
    // 静态（排除已删除）
    const statics = SSCI_JOURNALS.filter((j) => !isDeleted("ssci", j.id)).map((j) => ({
      ...j,
      _url: finalUrl("ssci", j.id, presetUrlFor(j.name)),
      _if: finalIf("ssci", j.id, j.if),
    }));
    // 自定义（is_custom 且未删除）
    const customs = Object.values(records)
      .filter((r) => r.panel === "ssci" && r.is_custom && !r.deleted_at && !!r.name)
      .map((r) => ({
        id: r.id,
        name: r.name as string,
        issn: r.issn || "",
        level: r.level ?? 4,
        if: r.if ?? undefined,
        type: undefined,
        is_custom: true,
        _url: r.url || undefined,
        _if: r.if ?? undefined,
      }));
    return [...statics, ...customs]
      .filter(
        (j) =>
          (levelFilter === 0 || j.level === levelFilter) && kwMatch(j.name, j.issn)
      )
      .slice()
      .sort(ssciCompare as (a: (typeof statics)[0], b: (typeof statics)[0]) => number);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [levelFilter, keyword, records]);

  const cssciData = useMemo(() => {
    const statics = CSSCI_JOURNALS.filter((j) => !isDeleted("cssci", j.id)).map((j) => ({
      ...j,
      _url: finalUrl("cssci", j.id, presetUrlFor(j.name)),
      _if: finalIf("cssci", j.id, undefined),
    }));
    const customs = Object.values(records)
      .filter((r) => r.panel === "cssci" && r.is_custom && !r.deleted_at && !!r.name)
      .map((r) => ({
        id: r.id,
        name: r.name as string,
        issn: r.issn || "",
        type: r.type || "正版",
        is_custom: true,
        _url: r.url || undefined,
        _if: r.if ?? undefined,
      }));
    return [...statics, ...customs]
      .filter(
        (j) => (!typeFilter || j.type === typeFilter) && kwMatch(j.name, j.issn)
      )
      .slice()
      .sort(cssciCompare as (a: (typeof statics)[0], b: (typeof statics)[0]) => number);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [typeFilter, keyword, records]);

  // 回收站列表：当前板块下已删除的期刊（静态或自定义）
  const trashData = useMemo(() => {
    return Object.values(records)
      .filter((r) => r.panel === panel && r.deleted_at && (r.name || r.is_custom))
      .map((r) => ({
        id: r.id,
        name: r.name || (panel === "ssci" ? `期刊#${r.id}` : `期刊#${r.id}`),
        deletedAt: r.deleted_at || "",
        isCustom: r.is_custom,
      }))
      .sort((a, b) => a.name.localeCompare(b.name, "zh-CN"));
  }, [records, panel]);

  // 打开官网（系统默认浏览器）
  const openWeb = (url?: string) => {
    if (!url) return;
    api.openUrl(url).catch((e) => message.error(`打开链接失败：${e}`));
  };

  // 期刊名称单元格：有官网链接显示为可点击，右键可编辑/删除
  const nameCell = (panelName: string, name: string, url?: string, rowId?: number, isCustom?: boolean) => {
    const id = rowId ?? 0;
    const menu: MenuProps = {
      items: [
        { key: "edit", label: "编辑期刊信息" },
        { type: "divider" },
        { key: "delete", label: isCustom ? "删除（可还原）" : "删除（可还原）", danger: true },
      ],
      onClick: async ({ key }) => {
        if (key === "edit") {
          const src = panelName === "ssci" ? SSCI_JOURNALS : CSSCI_JOURNALS;
          const j = src.find((x) => x.name === name);
          const baseIf =
            panelName === "ssci" && j ? (j as SSCIJournal).if : undefined;
          const r = rec(panelName, id);
          setEditing({
            panel: panelName,
            id,
            name,
            url: r?.url || finalUrl(panelName, id, presetUrlFor(name)),
            if: r && r.if !== undefined && r.if !== null ? r.if! : baseIf,
          });
        } else if (key === "delete") {
          const ok = window.confirm(`确定删除「${name}」吗？删除后可在「回收站」还原。`);
          if (!ok) return;
          try {
            await api.deleteJournal(panelName, id);
            await reload();
            message.success(`已删除「${name}」`);
          } catch (e) {
            message.error(`删除失败：${e}`);
          }
        }
      },
    };
    return (
      <Dropdown menu={menu} trigger={["contextMenu"]}>
        {url ? (
          <a
            onClick={(e) => {
              e.preventDefault();
              openWeb(url);
            }}
            style={{ cursor: "pointer" }}
          >
            {name}
          </a>
        ) : (
          <Tooltip title="暂无官网链接，右键可编辑">
            <span style={{ color: "#999", cursor: "context-menu" }}>{name}</span>
          </Tooltip>
        )}
      </Dropdown>
    );
  };

  // 保存编辑
  const saveEdit = async () => {
    if (!editing) return;
    setSaving(true);
    try {
      await api.setJournalOverride(editing.panel, editing.id, editing.url || null, editing.if ?? null);
      await reload();
      setEditing(null);
      message.success(`已保存「${editing.name}」`);
    } catch (e) {
      message.error(`保存失败：${e}`);
    } finally {
      setSaving(false);
    }
  };

  // 提交新增自定义期刊
  const submitAdd = async () => {
    try {
      const v = await addForm.validateFields();
      setAddSaving(true);
      await api.addJournal(
        panel,
        v.name,
        v.issn || null,
        panel === "ssci" ? v.level ?? null : null,
        panel === "cssci" ? v.type || "正版" : null,
        v.url || null,
        v.if ?? null
      );
      await reload();
      setAdding(false);
      addForm.resetFields();
      message.success(`已新增「${v.name}」`);
    } catch (e) {
      // antd 校验错误会以对象抛出，只提示业务错误
      if ((e as { errorFields?: unknown }).errorFields) return;
      message.error(`新增失败：${e}`);
    } finally {
      setAddSaving(false);
    }
  };

  // ---- SSCI 表格列 ----
  type SSCIWithRank = SSCIJournal & { _url?: string; _if?: number; is_custom?: boolean };
  const ssciColumns: ColumnsType<SSCIWithRank> = useMemo(
    () => [
      {
        title: "期刊名称",
        dataIndex: "name",
        sorter: {
          multiple: 4,
          compare: (a: SSCIWithRank, b: SSCIWithRank) =>
            String(a.name).localeCompare(String(b.name), "zh-CN"),
        },
        sortOrder: ssciSort.name,
        render: (_: unknown, row: SSCIWithRank) =>
          nameCell("ssci", row.name, row._url, row.id, row.is_custom),
      },
      { title: "ISSN", dataIndex: "issn", width: 130 },
      {
        title: "分区",
        dataIndex: "level",
        width: 90,
        align: "center",
        sorter: {
          multiple: 1,
          compare: (a: SSCIWithRank, b: SSCIWithRank) => a.level - b.level,
        },
        sortOrder: ssciSort.level,
        render: (lv: number) => <Tag color={LEVEL_TAG[lv]}>{lv} 区</Tag>,
      },
      {
        title: "影响因子",
        dataIndex: "_if",
        width: 100,
        align: "center",
        sorter: {
          multiple: 3,
          compare: (a: SSCIWithRank, b: SSCIWithRank) => (a._if ?? -1) - (b._if ?? -1),
        },
        sortOrder: ssciSort._if,
        render: (v?: number) => (v ? <span style={{ fontWeight: 600 }}>{v}</span> : <span style={{ color: "#999" }}>—</span>),
      },
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [ssciSort, records]
  );

  // ---- CSSCI 表格列 ----
  type CSSCIWithRank = CSSCIJournal & { _url?: string; _if?: number; is_custom?: boolean };
  const cssciColumns: ColumnsType<CSSCIWithRank> = useMemo(
    () => [
      {
        title: "期刊名称",
        dataIndex: "name",
        sorter: {
          multiple: 4,
          compare: (a: CSSCIWithRank, b: CSSCIWithRank) =>
            String(a.name).localeCompare(String(b.name), "zh-CN"),
        },
        sortOrder: cssciSort.name,
        render: (_: unknown, row: CSSCIWithRank) =>
          nameCell("cssci", row.name, row._url, row.id, row.is_custom),
      },
      {
        title: "版本",
        dataIndex: "type",
        width: 90,
        align: "center",
        sorter: {
          multiple: 3,
          compare: (a: CSSCIWithRank, b: CSSCIWithRank) => a.type.localeCompare(b.type, "zh-CN"),
        },
        sortOrder: cssciSort.type,
        render: (t: string) => <Tag color={TYPE_TAG[t] ?? "default"}>{t}</Tag>,
      },
      { title: "ISSN", dataIndex: "issn", width: 130, render: (v) => v || "—" },
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [cssciSort, records]
  );

  // 受控排序处理
  const handleSsciChange: TableProps<SSCIWithRank>["onChange"] = (_p, _f, sorter) => {
    const list = (Array.isArray(sorter) ? sorter : [sorter]).filter(
      (s) => s && s.columnKey && s.order
    );
    const next = { name: null as Dir, level: null as Dir, _if: null as Dir };
    for (const s of list) {
      if (s.columnKey && s.order) next[String(s.columnKey) as keyof typeof next] = s.order;
    }
    setSsciSort(next);
  };

  const handleCssciChange: TableProps<CSSCIWithRank>["onChange"] = (_p, _f, sorter) => {
    const list = (Array.isArray(sorter) ? sorter : [sorter]).filter(
      (s) => s && s.columnKey && s.order
    );
    const next = { name: null as Dir, type: null as Dir };
    for (const s of list) {
      if (s.columnKey && s.order) next[String(s.columnKey) as keyof typeof next] = s.order;
    }
    setCssciSort(next);
  };

  const resetSort = () => {
    setSsciSort(INITIAL_SSCI_SORT);
    setCssciSort(INITIAL_CSSCI_SORT);
  };

  return (
    <div>
      <Typography.Title level={3} style={{ marginBottom: 4 }}>
        期刊导航
      </Typography.Title>
      <Typography.Paragraph type="secondary" style={{ marginBottom: 16 }}>
        经济学期刊综合目录 · 按权威性排名（分区内按影响因子：1区最权威 → 4区）
        <br />
        数据来源：中外文核心期刊查询系统（Find Core Journals）＋ 中科院 2026 新锐分区表（分区）
        ＋ JCR 影响因子（Impact Factor 2025）
        <br />
        <span style={{ color: "#888" }}>
          点击期刊名打开官网；右键期刊名可编辑官网/影响因子、删除期刊（可在回收站还原）。
        </span>
      </Typography.Paragraph>

      {/* 板块切换 */}
      <Segmented
        value={panel}
        onChange={(v) => {
          setPanel(v as "ssci" | "cssci");
          setKeyword("");
          setLevelFilter(0);
          setTypeFilter("");
        }}
        options={[
          { label: `SSCI（${SSCI_JOURNALS.length}）`, value: "ssci" },
          { label: `CSSCI（${CSSCI_JOURNALS.length}）`, value: "cssci" },
        ]}
        style={{ marginBottom: 16 }}
      />

      {/* 视图切换：正常目录 / 回收站 */}
      <Segmented
        value={view}
        onChange={(v) => setView(v as "normal" | "trash")}
        options={[
          { label: "期刊目录", value: "normal" },
          { label: "回收站", value: "trash" },
        ]}
        style={{ marginBottom: 16 }}
      />

      {/* 筛选工具条（仅正常目录显示搜索与筛选） */}
      {view === "normal" && (
        <Space wrap style={{ marginBottom: 16 }}>
          <Input.Search
            allowClear
            placeholder="搜索期刊名称 / ISSN"
            value={keyword}
            onChange={(e) => setKeyword(e.target.value)}
            style={{ width: 240 }}
          />
          {panel === "ssci" ? (
            <Segmented
              value={levelFilter}
              onChange={(v) => setLevelFilter(v as number)}
              options={[
                { label: "全部", value: 0 },
                { label: "1 区", value: 1 },
                { label: "2 区", value: 2 },
                { label: "3 区", value: 3 },
                { label: "4 区", value: 4 },
              ]}
            />
          ) : (
            <Segmented
              value={typeFilter}
              onChange={(v) => setTypeFilter(v as string)}
              options={[
                { label: "全部", value: "" },
                { label: "正版", value: "正版" },
                { label: "扩展版", value: "扩展版" },
              ]}
            />
          )}
          <Button icon={<ReloadOutlined />} onClick={resetSort} title="恢复默认排序">
            重置排序
          </Button>
          <Button type="primary" icon={<PlusOutlined />} onClick={() => setAdding(true)}>
            新增期刊
          </Button>
        </Space>
      )}

      {view === "trash" ? (
        <Table
          rowKey="id"
          size="small"
          dataSource={trashData}
          pagination={false}
          locale={{ emptyText: <Empty description="回收站为空" /> }}
          columns={[
            {
              title: "期刊名称",
              dataIndex: "name",
              render: (n: string) => <span style={{ textDecoration: "line-through" }}>{n}</span>,
            },
            { title: "板块", dataIndex: "isCustom", width: 80, align: "center", render: (v: boolean) => (v ? <Tag>自定义</Tag> : <Tag color="default">标准</Tag>) },
            { title: "删除时间", dataIndex: "deletedAt", width: 180 },
            {
              title: "操作",
              key: "ops",
              width: 180,
              render: (_: unknown, row: { id: number; name: string }) => (
                <Space>
                  <Popconfirm
                    title={`还原「${row.name}」？`}
                    onConfirm={async () => {
                      try {
                        await api.restoreJournal(panel, row.id);
                        await reload();
                        message.success(`已还原「${row.name}」`);
                      } catch (e) {
                        message.error(`还原失败：${e}`);
                      }
                    }}
                  >
                    <Button size="small">还原</Button>
                  </Popconfirm>
                  <Popconfirm
                    title={`彻底删除「${row.name}」？此操作不可恢复！`}
                    okButtonProps={{ danger: true }}
                    onConfirm={async () => {
                      try {
                        await api.purgeJournal(panel, row.id);
                        await reload();
                        message.success(`已彻底删除「${row.name}」`);
                      } catch (e) {
                        message.error(`删除失败：${e}`);
                      }
                    }}
                  >
                    <Button size="small" danger icon={<DeleteOutlined />}>
                      彻底删除
                    </Button>
                  </Popconfirm>
                </Space>
              ),
            },
          ]}
        />
      ) : panel === "ssci" ? (
        <Table<SSCIWithRank>
          rowKey="id"
          size="small"
          columns={ssciColumns}
          dataSource={ssciData}
          onChange={handleSsciChange}
          pagination={{
            defaultPageSize: 20,
            pageSizeOptions: [10, 20, 50, 100],
            showSizeChanger: true,
            showTotal: (t) => `共 ${t} 种`,
          }}
          locale={{ emptyText: <Empty description="没有匹配的期刊" /> }}
        />
      ) : (
        <Table<CSSCIWithRank>
          rowKey="id"
          size="small"
          columns={cssciColumns}
          dataSource={cssciData}
          onChange={handleCssciChange}
          pagination={{
            defaultPageSize: 20,
            pageSizeOptions: [10, 20, 50, 100],
            showSizeChanger: true,
            showTotal: (t) => `共 ${t} 种`,
          }}
          locale={{ emptyText: <Empty description="没有匹配的期刊" /> }}
        />
      )}

      {/* 右键编辑弹窗 */}
      <Modal
        title={editing ? `编辑期刊：${editing.name}` : "编辑期刊"}
        open={!!editing}
        onCancel={() => setEditing(null)}
        onOk={saveEdit}
        confirmLoading={saving}
        okText="保存"
        cancelText="取消"
        width={460}
      >
        <Form layout="vertical" style={{ marginTop: 8 }}>
          <Form.Item label="官网链接">
            <Input
              value={editing?.url}
              placeholder="如 https://www.aeaweb.org/journals/aer"
              onChange={(e) => setEditing((ed) => (ed ? { ...ed, url: e.target.value } : ed))}
            />
          </Form.Item>
          <Form.Item label="影响因子">
            <InputNumber
              value={editing?.if}
              min={0}
              step={0.1}
              precision={1}
              style={{ width: "100%" }}
              placeholder="留空表示清除影响因子"
              onChange={(v) => setEditing((ed) => (ed ? { ...ed, if: v ?? undefined } : ed))}
            />
          </Form.Item>
        </Form>
      </Modal>

      {/* 新增期刊弹窗 */}
      <Modal
        title={`新增${panel === "ssci" ? "SSCI" : "CSSCI"}期刊`}
        open={adding}
        onCancel={() => {
          setAdding(false);
          addForm.resetFields();
        }}
        onOk={submitAdd}
        confirmLoading={addSaving}
        okText="新增"
        cancelText="取消"
        width={460}
      >
        <Form form={addForm} layout="vertical" style={{ marginTop: 8 }}>
          <Form.Item
            label="期刊名称"
            name="name"
            rules={[{ required: true, message: "请输入期刊名称" }]}
          >
            <Input placeholder="期刊名称（必填）" />
          </Form.Item>
          <Form.Item label="ISSN" name="issn">
            <Input placeholder="如 0022-0515（可选）" />
          </Form.Item>
          {panel === "ssci" ? (
            <Form.Item label="分区" name="level" initialValue={4}>
              <Segmented
                options={[
                  { label: "1 区", value: 1 },
                  { label: "2 区", value: 2 },
                  { label: "3 区", value: 3 },
                  { label: "4 区", value: 4 },
                ]}
              />
            </Form.Item>
          ) : (
            <Form.Item label="版本" name="type" initialValue="正版">
              <Segmented
                options={[
                  { label: "正版", value: "正版" },
                  { label: "扩展版", value: "扩展版" },
                ]}
              />
            </Form.Item>
          )}
          <Form.Item label="官网链接" name="url">
            <Input placeholder="如 https://www.aeaweb.org（可选）" />
          </Form.Item>
          <Form.Item label="影响因子" name="if">
            <InputNumber min={0} step={0.1} precision={1} style={{ width: "100%" }} placeholder="可选" />
          </Form.Item>
        </Form>
      </Modal>
    </div>
  );
}
