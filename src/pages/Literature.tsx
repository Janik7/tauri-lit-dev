import { Fragment, useCallback, useEffect, useMemo, useState } from "react";
import type { Key } from "react";
import {
  Typography,
  Input,
  Button,
  Space,
  Table,
  Tag,
  App,
  Popconfirm,
  Modal as AntModal,
  Descriptions,
  Select,
  Dropdown,
} from "antd";
import type { MenuProps } from "antd";
import type { TableProps } from "antd";
import type { SortOrder } from "antd/es/table/interface";
import {
  SearchOutlined,
  DownloadOutlined,
  EditOutlined,
  FilePdfOutlined,
  DeleteOutlined,
  CommentOutlined,
  FolderAddOutlined,
  CheckOutlined,
  CheckSquareOutlined,
  CloseCircleOutlined,
  GlobalOutlined,
  SortAscendingOutlined,
} from "@ant-design/icons";
import { api } from "../services/api";
import { formatReferences } from "../services/export";
import { splitPdfs, pdfFileName, openPdfLink } from "../utils/pdf";
import type { Literature, Group, ExportFormat } from "../types";
import { UNGROUPED_GROUP } from "../types";
import LitEditModal from "../components/LitEditModal";
import BindPdfModal from "../components/BindPdfModal";
import ExportModal from "../components/ExportModal";
import { useEnterConfirm } from "../hooks/useEnterConfirm";
import { useCmdWClose } from "../hooks/useCmdWClose";

// 导出格式显示名与顺序
const EXPORT_FMT_OPTIONS: { value: ExportFormat; label: string }[] = [
  { value: "jjyj", label: "经济研究（GB/T 7714 顺序编码制）" },
  { value: "sjjj", label: "世界经济（著者-出版年制）" },
  { value: "gb", label: "GB / GB/T 7714（标准国标）" },
];

interface Props {
  refreshTick: number;
  // 当前筛选分组；空串 = 全部文献（来自侧边栏「文献库」下拉）
  currentGroup: string;
  // 分组列表在 App（侧边栏）持有；此处新建/添加分组后通知其刷新
  onGroupsChanged?: () => void;
}

export default function Literature({ refreshTick, currentGroup, onGroupsChanged }: Props) {
  const { message, modal } = App.useApp();

  const [records, setRecords] = useState<Literature[]>([]);
  const [groups, setGroups] = useState<string[]>([]);
  const [groupMeta, setGroupMeta] = useState<Group[]>([]);
  const [keyword, setKeyword] = useState("");
  const [loading, setLoading] = useState(false);

  // 默认导出格式（工具栏上选择）；导出弹窗直接使用，无需再次选择
  const [exportFmt, setExportFmt] = useState<ExportFormat>("jjyj");

  // 受控排序状态：记录每个可排序列的排序方向；「重置排序」时清空为 null（恢复默认无排序）
  const SORTER_KEYS = ["标题", "作者", "年份", "来源期刊"] as const;
  type SortKey = (typeof SORTER_KEYS)[number];
  const initialSort = (): Record<SortKey, SortOrder> => ({
    标题: null,
    作者: null,
    年份: null,
    来源期刊: null,
  });
  const [sortState, setSortState] = useState<Record<SortKey, SortOrder>>(initialSort);

  // 多选
  const [selectedRowKeys, setSelectedRowKeys] = useState<Key[]>([]);
  // 多选模式：点击工具栏「多选」进入，用于勾选后批量导出/删除
  const [selectMode, setSelectMode] = useState(false);

  // 弹窗状态
  const [editOpen, setEditOpen] = useState(false);
  const [editRecord, setEditRecord] = useState<Literature | null>(null);
  const [bindOpen, setBindOpen] = useState(false);
  const [bindRecord, setBindRecord] = useState<Literature | null>(null);
  const [exportOpen, setExportOpen] = useState(false);
  // 当前右键菜单对应的文献（标题右键时记录，供菜单 onClick 使用）
  const [activeTitleMenuRecord, setActiveTitleMenuRecord] = useState<Literature | null>(null);
  const [noteRecord, setNoteRecord] = useState<Literature | null>(null);
  const [noteText, setNoteText] = useState("");
  // 长备注：仅详情页显示，批注弹窗中编辑
  const [longNoteText, setLongNoteText] = useState("");
  const [noteGroups, setNoteGroups] = useState<string[]>([]);
  const [noteOpen, setNoteOpen] = useState(false);

  // 详情面板状态
  const [detailRecord, setDetailRecord] = useState<Literature | null>(null);
  const [detailOpen, setDetailOpen] = useState(false);

  // 「关联文献」弹窗：点击 年份/作者/期刊 单元格，列出“其他”同类文献
  const [relatedOpen, setRelatedOpen] = useState(false);
  const [relatedTitle, setRelatedTitle] = useState("");
  const [relatedRecords, setRelatedRecords] = useState<Literature[]>([]);

  const loadGroups = useCallback(async () => {
    try {
      const res = await api.listGroups();
      setGroupMeta(res.records);
      setGroups(res.records.map((g) => g["分组名称"]).filter(Boolean));
    } catch (e) {
      message.error("分组加载失败：" + String(e));
    }
  }, [message]);

  const loadRecords = useCallback(async () => {
    setLoading(true);
    try {
      const rows = await api.listLiterature();
      setRecords(rows);
    } catch (e) {
      message.error(String(e));
    } finally {
      setLoading(false);
    }
  }, [message]);

  // 由全量记录按 关键词 + 分组 实时派生展示列表（无需手动刷新即可生效）
  const visibleRecords = useMemo(() => {
    let rows = records;
    const q = keyword.trim().toLowerCase();
    if (q) {
      rows = rows.filter((r) =>
        (r["标题"] + r["作者"] + r["来源期刊"]).toLowerCase().includes(q)
      );
    }
    if (currentGroup) {
      if (currentGroup === UNGROUPED_GROUP) {
        // 「未分组文献」：只显示未加入任何分组的文献
        rows = rows.filter((r) => splitTags(r["分组"]).length === 0);
      } else {
        // 匹配：恰好是该分组，或以「分组/」为前缀（包含其全部斜杠子分组，如筛选 dsge 时包含 dsge/反事实分析）
        rows = rows.filter((r) =>
          splitTags(r["分组"]).some(
            (g) => g === currentGroup || g.startsWith(currentGroup + "/")
          )
        );
      }
    }
    return rows;
  }, [records, keyword, currentGroup]);

  const refresh = () => {
    loadRecords();
    loadGroups();
  };

  // 「重置排序」：清空所有排序列，恢复默认（无排序）
  const resetSort = () => {
    setSortState(initialSort());
    message.success("已重置排序");
  };

  // 首次加载 + 导入完成后（refreshTick 变化）刷新
  useEffect(() => {
    loadRecords();
    loadGroups();
    // 读取已保存的默认导出格式
    api
      .getExportFormat()
      .then((f) => setExportFmt((f as ExportFormat) || "jjyj"))
      .catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refreshTick]);

  // ---------- 打开的 PDF ----------
  // 打开单个 PDF 绑定（线上链接走默认浏览器，本地路径走系统默认程序）
  const openPdf = (link: string) => {
    openPdfLink(link).catch((e) => message.error("打开失败：" + String(e)));
  };

  // ---------- 标注弹窗 ----------
  const openNote = (rec: Literature) => {
    setNoteRecord(rec);
    setNoteText(rec["备注"] ?? "");
    setLongNoteText(rec["长备注"] ?? "");
    setNoteGroups(splitTags(rec["分组"]));
    // 打开时刷新分组列表：确保侧边栏新建的分组能立即出现在「分组」下拉候选中，
    // 无需先回概览页触发刷新（loadGroups 是异步的，加载完会自动更新受控 Select 的 options）
    loadGroups();
    setNoteOpen(true);
  };

  // 补建分组表中尚不存在的分组（标注里新输入的分组），让左侧栏可筛选
  const ensureGroupsExist = async (gs: string[]) => {
    for (const g of gs) {
      const name = g.trim();
      if (name && !groupMeta.some((gm) => gm["分组名称"] === name)) {
        try {
          await api.createGroup(name, "");
        } catch {
          // 并发/重复时忽略冲突
        }
      }
    }
  };

  const saveNote = async () => {
    if (!noteRecord) return;
    try {
      await api.updateLiterature(noteRecord.id, {
        ...noteRecord,
        备注: noteText.trim(),
        长备注: longNoteText.trim(),
        分组: noteGroups.map((g) => g.trim()).filter(Boolean).join(","),
      });
      await ensureGroupsExist(noteGroups);
      message.success("标注已保存");
      setNoteOpen(false);
      refresh();
      onGroupsChanged?.();
    } catch (e) {
      message.error(String(e));
    }
  };

  // 回车触发「保存标注」（弹窗打开时监听；备注 textarea 内回车不拦截）
  useEnterConfirm(saveNote, { enabled: noteOpen });

  // Cmd+W：关闭详情弹窗 / 标注弹窗（而不是关掉软件）
  useCmdWClose(() => setDetailOpen(false), detailOpen);
  useCmdWClose(() => setNoteOpen(false), noteOpen);

  // ---------- 多选 ----------
  // 退出多选模式：清空勾选并隐藏勾选框
  const exitSelectMode = () => {
    setSelectMode(false);
    setSelectedRowKeys([]);
  };

  // 多选模式下点击整行切换选中状态
  // 注意：key 需与 rowKey="id" 产出类型一致（数字），否则 antd 的 checkbox 无法命中（字符串 key 与数字 rowKey 严格不等）。
  const toggleRowSelect = (key: Key) => {
    setSelectedRowKeys((prev) => {
      const has = prev.some((k) => k === key);
      return has ? prev.filter((k) => k !== key) : [...prev, key];
    });
  };

  const rowSelection: TableProps<Literature>["rowSelection"] = {
    selectedRowKeys,
    preserveSelectedRowKeys: true,
    onChange: (keys) => {
      setSelectedRowKeys(keys);
    },
  };

  // 批量删除：先确认，再调用后端事务删除
  const handleBatchDelete = () => {
    const n = selectedRowKeys.length;
    if (!n) return;
    modal.confirm({
      title: `确定删除选中的 ${n} 篇文献吗？`,
      content: "将移入回收站，7 天内可在回收站还原。",
      okText: "删除",
      okButtonProps: { danger: true },
      cancelText: "取消",
      onOk: async () => {
        try {
          await api.deleteLiteratureBatch(selectedRowKeys.map(Number));
          message.success(`已删除 ${n} 篇文献`);
          setSelectedRowKeys([]);
          refresh();
        } catch (e) {
          message.error(String(e));
        }
      },
    });
  };

  // 由全量 records 按选中 key 映射出完整选中记录（跨页也能取全）
  const selectedFullRows = selectedRowKeys
    .map((k) => records.find((r) => String(r.id) === String(k)))
    .filter((r): r is Literature => Boolean(r));

  // 批量导出：把当前选中的记录交给导出弹窗
  const handleBatchExport = () => {
    if (!selectedFullRows.length) return;
    setExportOpen(true);
  };

  // ---------- 标题右键菜单 ----------
  // 打开文献的在线链接：用系统默认浏览器打开（Tauri 中 window.open / target=_blank 无效，走后端 open::that）
  const openOnline = (r: Literature) => {
    const v = (r["DOI链接"] || "").trim();
    if (!v) {
      message.info("该文献未填写在线链接");
      return;
    }
    api
      .openUrl(v)
      .then(() => {})
      .catch((e) => message.error("打开失败：" + String(e)));
  };

  // 把单条文献加入某分组（前端先判断是否已在，避免重复）
  const handleAddToGroup = async (r: Literature, g: string) => {
    const current = splitTags(r["分组"]);
    if (current.includes(g)) {
      message.info(`该文献已在分组「${g}」`);
      return;
    }
    try {
      await api.addLiteratureGroup(r.id, g);
      message.success(`已添加到分组「${g}」`);
      refresh();
    } catch (e) {
      message.error(String(e));
    }
  };

  // 右键菜单「添加到分组 → 新建分组」：先建分组，再把这条文献加入
  const handleAddToNewGroup = (r: Literature) => {
    let name = "";
    modal.confirm({
      title: "新建分组并添加",
      content: (
        <Input
          autoFocus
          onChange={(e) => (name = e.target.value)}
          placeholder="分组名称"
        />
      ),
      okText: "创建并添加",
      cancelText: "取消",
      onOk: async () => {
        if (!name.trim()) return;
        await api.createGroup(name.trim(), "");
        await api.addLiteratureGroup(r.id, name.trim());
        message.success(`已创建并加入「${name.trim()}」`);
        onGroupsChanged?.();
        refresh();
      },
    });
  };

  // 快速导出：按当前导出格式生成该条文献的参考文献文本，直接复制到剪贴板
  const handleQuickExport = async (r: Literature) => {
    const text = formatReferences([r], exportFmt);
    try {
      await navigator.clipboard.writeText(text);
      message.success("已复制到剪贴板");
    } catch {
      message.info("复制失败，请手动选择复制");
    }
  };

  // 生成某条文献的右键菜单项
  const buildTitleMenu = (r: Literature): MenuProps["items"] => {
    const hasUrl = Boolean((r["DOI链接"] || "").trim());
    return [
      {
        key: "export",
        label: "快速导出",
        icon: <DownloadOutlined />,
      },
      {
        key: "group",
        label: "添加到分组",
        icon: <FolderAddOutlined />,
        children: [
          ...groupMeta.map((g) => ({
            key: "g-" + g.id,
            label: g["分组名称"],
          })),
          { type: "divider" as const },
          { key: "g-new", label: "新建分组…" },
        ],
      },
      { type: "divider" as const },
      {
        key: "openurl",
        label: "打开在线网站",
        icon: <GlobalOutlined />,
        disabled: !hasUrl,
      },
    ];
  };

  const onTitleMenuClick: MenuProps["onClick"] = ({ key, domEvent }) => {
    if (!activeTitleMenuRecord) return;
    const r = activeTitleMenuRecord;
    domEvent.stopPropagation();
    if (key === "export") {
      handleQuickExport(r);
    } else if (key === "openurl") {
      openOnline(r);
    } else if (key === "g-new") {
      handleAddToNewGroup(r);
    } else if (key.startsWith("g-")) {
      const gid = Number(key.slice(2));
      const g = groupMeta.find((x) => x.id === gid);
      if (g) handleAddToGroup(r, g["分组名称"]);
    }
  };

  // ---------- 关联文献：点击 年份/作者/期刊 弹出同类文献（含本篇自身） ----------
  // 均从全量 records 中匹配，包含当前篇
  const openRelatedYear = (year: number) => {
    const matches = records.filter((x) => x["年份"] === year);
    setRelatedTitle(`${year} 年同年的文献（共 ${matches.length} 篇）`);
    setRelatedRecords(matches);
    setRelatedOpen(true);
  };

  const openRelatedAuthor = (name: string) => {
    const matches = records.filter((x) =>
      splitAuthors(x["作者"]).some((a) => a === name)
    );
    setRelatedTitle(`作者「${name}」的文献（共 ${matches.length} 篇）`);
    setRelatedRecords(matches);
    setRelatedOpen(true);
  };

  const openRelatedJournal = (journal: string) => {
    const matches = records.filter((x) => x["来源期刊"] === journal);
    setRelatedTitle(`期刊《${journal}》的文献（共 ${matches.length} 篇）`);
    setRelatedRecords(matches);
    setRelatedOpen(true);
  };

  // 关联文献弹窗内的列表（点标题可在详情中打开）
  const relatedColumns: TableProps<Literature>["columns"] = [
    {
      title: "标题",
      dataIndex: "标题",
      key: "标题",
      render: (v: string, r) => (
        <a
          style={{ color: "#1677ff", fontWeight: 600 }}
          onClick={(e) => {
            e.preventDefault();
            setRelatedOpen(false);
            setDetailRecord(r);
            setDetailOpen(true);
          }}
        >
          {v}
        </a>
      ),
    },
    { title: "作者", dataIndex: "作者", key: "作者", width: 220 },
    { title: "年份", dataIndex: "年份", key: "年份", width: 80 },
    { title: "期刊", dataIndex: "来源期刊", key: "来源期刊", width: 180 },
  ];

  // ---------- 表格列 ----------
  const columns: TableProps<Literature>["columns"] = [
    {
      title: "标题",
      dataIndex: "标题",
      key: "标题",
      width: 300,
      align: "center",
      sorter: {
        multiple: 4,
        compare: (a: Literature, b: Literature) =>
          String(a["标题"] ?? "").localeCompare(String(b["标题"] ?? ""), "zh-CN"),
      },
      sortOrder: sortState["标题"],
      render: (v: string, r) => (
        <Dropdown
          trigger={["contextMenu"]}
          menu={{ items: buildTitleMenu(r), onClick: onTitleMenuClick }}
          onOpenChange={(open) => {
            if (open) setActiveTitleMenuRecord(r);
          }}
        >
          <a
            style={{
              display: "block",
              textAlign: "left",
              ...(selectMode ? { fontWeight: 600, color: "inherit" } : { fontWeight: 600 }),
            }}
            onClick={(e) => {
              if (selectMode) {
                e.preventDefault();
                e.stopPropagation();
                toggleRowSelect(r.id);
                return;
              }
              setDetailRecord(r);
              setDetailOpen(true);
            }}
            onContextMenu={(e) => e.preventDefault()}
          >
            {v}
          </a>
        </Dropdown>
      ),
    },
    {
      title: "作者",
      dataIndex: "作者",
      key: "作者",
      width: 180,
      align: "center",
      sorter: {
        multiple: 3,
        compare: (a: Literature, b: Literature) =>
          String(a["作者"] ?? "").localeCompare(String(b["作者"] ?? ""), "zh-CN"),
      },
      sortOrder: sortState["作者"],
      render: (v: string) => {
        const authors = splitAuthors(v);
        return authors.length ? (
          <span>
            {authors.map((a, i) => (
              <Fragment key={i}>
                {i > 0 && "、"}
                <a
                  style={{ color: "#1677ff" }}
                  title={`查看作者「${a}」的文献`}
                  onClick={(e) => {
                    if (selectMode) {
                      e.preventDefault();
                      e.stopPropagation();
                      return;
                    }
                    e.stopPropagation();
                    openRelatedAuthor(a);
                  }}
                >
                  {a}
                </a>
              </Fragment>
            ))}
          </span>
        ) : (
          <span style={{ color: "#bbb" }}>—</span>
        );
      },
    },
    {
      title: "年份",
      dataIndex: "年份",
      key: "年份",
      width: 70,
      align: "center",
      sorter: {
        multiple: 2,
        compare: (a: Literature, b: Literature) =>
          (a["年份"] ?? -Infinity) - (b["年份"] ?? -Infinity),
      },
      sortOrder: sortState["年份"],
      render: (v: number) =>
        v != null ? (
          <a
            style={{ color: "#1677ff" }}
            title={`查看 ${v} 年同年的文献`}
            onClick={(e) => {
              if (selectMode) {
                e.preventDefault();
                e.stopPropagation();
                return;
              }
              e.stopPropagation();
              openRelatedYear(v);
            }}
          >
            {v}
          </a>
        ) : (
          <span style={{ color: "#bbb" }}>—</span>
        ),
    },
    {
      title: "期刊",
      dataIndex: "来源期刊",
      key: "来源期刊",
      width: 140,
      align: "center",
      sorter: {
        multiple: 1,
        compare: (a: Literature, b: Literature) =>
          String(a["来源期刊"] ?? "").localeCompare(String(b["来源期刊"] ?? ""), "zh-CN"),
      },
      sortOrder: sortState["来源期刊"],
      render: (v: string) =>
        v ? (
          <a
            style={{ color: "#1677ff" }}
            title={`查看期刊《${v}》的文献`}
            onClick={(e) => {
              if (selectMode) {
                e.preventDefault();
                e.stopPropagation();
                return;
              }
              e.stopPropagation();
              openRelatedJournal(v);
            }}
          >
            {v}
          </a>
        ) : (
          <span style={{ color: "#bbb" }}>—</span>
        ),
    },
    {
      title: "备注",
      key: "note",
      width: 180,
      align: "center",
      render: (_, r) =>
        r["备注"] ? (
          <span style={{ color: "#9a3412", background: "#fff7ed", padding: "2px 8px", borderRadius: 6 }}>
            {r["备注"].slice(0, 30)}
            {r["备注"].length > 30 ? "…" : ""}
          </span>
        ) : (
          <span style={{ color: "#bbb" }}>—</span>
        ),
    },
    {
      title: "分组",
      key: "group",
      align: "center",
      render: (_, r) => (
        <span>
          {splitTags(r["分组"]).map((t) => (
            <Tag key={t} color="blue">
              {t}
            </Tag>
          ))}
        </span>
      ),
    },
    {
      title: "PDF",
      key: "pdf",
      width: 70,
      align: "center",
      render: (_, r) => {
        const links = splitPdfs(r["PDF链接"]);
        if (!links.length) return <span style={{ color: "#ddd" }}>—</span>;
        if (links.length === 1) {
          return (
            <Button
              size="small"
              type="link"
              icon={<FilePdfOutlined style={{ color: "#dc2626" }} />}
              title={links[0]}
              onClick={() => openPdf(links[0])}
            />
          );
        }
        return (
          <Dropdown
            trigger={["click"]}
            menu={{
              items: links.map((l, i) => ({
                key: i,
                label: pdfFileName(l) || l,
                onClick: () => openPdf(l),
              })),
            }}
          >
            <Button size="small" type="link" style={{ color: "#dc2626" }}>
              <FilePdfOutlined /> {links.length}
            </Button>
          </Dropdown>
        );
      },
    },
    {
      title: "操作",
      key: "action",
      width: 200,
      align: "center",
      render: (_, r) => (
        <Space size={2}>
          <Button
            size="small"
            type="text"
            icon={<CommentOutlined />}
            onClick={() => openNote(r)}
          >
            标注
          </Button>
          <Button
            size="small"
            type="text"
            icon={<FilePdfOutlined />}
            onClick={() => {
              setBindRecord(r);
              setBindOpen(true);
            }}
          >
            绑定
          </Button>
          <Popconfirm
            title="确定删除这篇文献？"
            onConfirm={async () => {
              await api.deleteLiterature(r.id);
              message.success("已删除");
              refresh();
            }}
          >
            <Button size="small" type="text" danger icon={<DeleteOutlined />} />
          </Popconfirm>
        </Space>
      ),
    },
  ];

  return (
    <div>
      <Typography.Title level={3} style={{ marginBottom: 4 }}>
        文献库
      </Typography.Title>
      <Typography.Paragraph type="secondary">
        管理文献题录，建立你的文献台账
      </Typography.Paragraph>

      {/* 工具栏 */}
      <Space style={{ marginBottom: 14, width: "100%", justifyContent: "space-between" }}>
        <Space.Compact>
          <Input
            placeholder="搜索标题/作者/期刊"
            style={{ width: 250 }}
            value={keyword}
            onChange={(e) => setKeyword(e.target.value)}
            onPressEnter={() => loadRecords()}
          />
          <Button icon={<SearchOutlined />} onClick={() => loadRecords()} 
            title="搜索" />
          <Button
            icon={<CloseCircleOutlined />}
            title="清空搜索"
            disabled={!keyword}
            onClick={() => setKeyword("")}
          />
        </Space.Compact>
        <Space>
          <Button icon={<SortAscendingOutlined />} onClick={resetSort} title="恢复默认排序（无排序）">
            重置排序
          </Button>
          <Select<ExportFormat>
            value={exportFmt}
            options={EXPORT_FMT_OPTIONS}
            style={{ width: 260 }}
            placeholder="导出格式"
            onChange={(v) => {
              setExportFmt(v);
              api.setExportFormat(v).catch(() => {});
            }}
            title="默认导出格式（导出时直接使用该格式）"
          />
          <Button
            type={selectMode ? "primary" : "default"}
            icon={selectMode ? <CheckOutlined /> : <CheckSquareOutlined />}
            onClick={() => {
              if (selectMode) {
                exitSelectMode();
              } else {
                setSelectMode(true);
              }
            }}
          >
            {selectMode ? "完成" : "多选"}
          </Button>
        </Space>
      </Space>

      {/* 多选操作栏：多选模式下有选中时显示。用固定悬浮层，避免占位把下方内容顶下去。 */}
      {selectMode && selectedRowKeys.length > 0 && (
        <div
          style={{
            position: "fixed",
            left: 0,
            right: 100,
            bottom: 28,
            display: "flex",
            justifyContent: "center",
            zIndex: 100,
            pointerEvents: "none",
          }}
        >
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: 8,
              padding: "6px 14px",
              borderRadius: 10,
              background: "#ffffff",
              border: "1px solid rgba(22,119,255,0.30)",
              boxShadow: "0 4px 16px rgba(0,0,0,0.12)",
              pointerEvents: "auto",
            }}
          >
            <span style={{ color: "#1677ff", marginRight: 4 }}>
              已选 <b>{selectedRowKeys.length}</b> 篇
            </span>
            <Button
              size="small"
              icon={<CloseCircleOutlined />}
              onClick={() => setSelectedRowKeys([])}
            >
              清空
            </Button>
            <Button
              size="small"
              type="primary"
              icon={<DownloadOutlined />}
              onClick={handleBatchExport}
            >
              导出所选
            </Button>
            <Button
              size="small"
              danger
              icon={<DeleteOutlined />}
              onClick={handleBatchDelete}
            >
              删除所选
            </Button>
            <Button size="small" type="text" onClick={exitSelectMode}>
              完成
            </Button>
          </div>
        </div>
      )}

      <Table<Literature>
        rowKey="id"
        rowSelection={selectMode ? rowSelection : undefined}
        onRow={
          selectMode
            ? (record) => ({
                style: { cursor: "pointer" },
                onClick: () => toggleRowSelect(record.id),
              })
            : undefined
        }
        columns={columns}
        dataSource={visibleRecords}
        loading={loading}
        pagination={{
          defaultPageSize: 15,
          pageSizeOptions: [10, 15, 20, 50, 100],
          showSizeChanger: true,
          showTotal: (t) => `共 ${t} 篇`,
        }}
        size="middle"
        locale={{
          emptyText: currentGroup
            ? currentGroup === UNGROUPED_GROUP
              ? "暂无未分组文献"
              : `暂无「${currentGroup}」分组的文献`
            : "暂无文献",
        }}
        onChange={(_, __, sorter) => {
          const active = (Array.isArray(sorter) ? sorter : [sorter]).filter(
            (s) => s && s.columnKey && s.order
          );
          // 受控排序：先清空所有列，再按当前激活的排序列回填（支持多列叠加）
          const next = initialSort();
          for (const s of active) {
            if (s.columnKey && s.order) next[s.columnKey as SortKey] = s.order;
          }
          setSortState(next);
          // 以列的 multiple（数值越大优先级越高）为主排序依据，与表格实际生效的排序顺序一致
          const chain = active
            .slice()
            .sort((a, b) => getSorterPriority(b) - getSorterPriority(a))
            .map((s) => {
              const key = String(s.columnKey);
              const name = key === "来源期刊" ? "期刊" : key;
              const dir = s.order === "ascend" ? "升序" : "降序";
              return `${name}${dir}`;
            });
          if (chain.length > 1) {
            message.success(`已排序：${chain.join("，")}（按点击顺序叠加次级排序）`);
          } else if (chain.length === 1) {
            message.success(`已按${chain[0]}排序`);
          } else {
            message.info("已取消全部排序");
          }
        }}
      />

      {/* 弹窗 */}
      <LitEditModal
        open={editOpen}
        record={editRecord}
        groups={groups}
        onClose={() => setEditOpen(false)}
        onSaved={refresh}
      />
      <BindPdfModal
        open={bindOpen}
        record={bindRecord}
        onClose={() => setBindOpen(false)}
        onSaved={refresh}
      />
      <ExportModal
        open={exportOpen}
        records={selectedFullRows}
        fmt={exportFmt}
        onClose={() => setExportOpen(false)}
      />

      {/* 标注弹窗 */}
      <AntModal
        title="论文标注"
        open={noteOpen}
        onCancel={() => setNoteOpen(false)}
        onOk={saveNote}
        okText="保存标注"
        cancelText="取消"
      >
        <Typography.Text strong>
          {noteRecord?.["标题"]}
          {noteRecord?.["年份"] ? `（${noteRecord["年份"]}）` : ""}
        </Typography.Text>
        <div style={{ marginTop: 12 }}>
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
            分组（可多个，可直接输入新建）
          </Typography.Text>
          <Select
            mode="tags"
            style={{ width: "100%", marginTop: 4 }}
            placeholder="搜索或选择已有分组，输入新名称可新建"
            value={noteGroups}
            onChange={(v) => setNoteGroups(v as string[])}
            options={groups.map((g) => ({ label: g, value: g }))}
            allowClear
            maxTagCount="responsive"
            tokenSeparators={[",", "，", ";", "；"]}
          />
        </div>
        <Input.TextArea
          rows={7}
          style={{ marginTop: 12 }}
          value={noteText}
          onChange={(e) => setNoteText(e.target.value)}
          placeholder="写下针对这篇文献的标注、心得、待办…"
        />
        <Typography.Text type="secondary" style={{ fontSize: 12, marginTop: 16, display: "block" }}>
          长备注（仅详情页展示）
        </Typography.Text>
        <Input.TextArea
          rows={6}
          style={{ marginTop: 4 }}
          value={longNoteText}
          onChange={(e) => setLongNoteText(e.target.value)}
          placeholder="可写较长的读书笔记、想法、摘录等，仅在详情页查看时显示"
        />
      </AntModal>

      {/* 详情弹窗 */}
      <AntModal
        title={detailRecord?.["标题"]}
        open={detailOpen}
        onCancel={() => setDetailOpen(false)}
        footer={
          <Button
            type="primary"
            icon={<EditOutlined />}
            onClick={() => {
              setEditRecord(detailRecord);
              setDetailOpen(false);
              setEditOpen(true);
            }}
          >
            编辑
          </Button>
        }
        width={860}
      >
        {detailRecord && (
          <Descriptions
            column={2}
            bordered
            size="middle"
            style={{ marginTop: 8 }}
            labelStyle={{ width: 110 }}
          >
            <Descriptions.Item label="作者">
              {detailRecord["作者"] || "—"}
            </Descriptions.Item>
            <Descriptions.Item label="来源期刊">
              {detailRecord["来源期刊"] || "—"}
            </Descriptions.Item>
            <Descriptions.Item label="年份">
              {detailRecord["年份"] ?? "—"}
            </Descriptions.Item>
            <Descriptions.Item label="关键词">
              {detailRecord["关键词"] || "—"}
            </Descriptions.Item>
            <Descriptions.Item label="分组">
              {splitTags(detailRecord["分组"]).length
                ? splitTags(detailRecord["分组"]).join("、")
                : "—"}
            </Descriptions.Item>
            <Descriptions.Item label="PDF">
              <Space size={6} wrap>
                {(() => {
                  const links = splitPdfs(detailRecord["PDF链接"]);
                  if (!links.length) {
                    return <Typography.Text type="secondary">未绑定</Typography.Text>;
                  }
                  if (links.length === 1) {
                    return (
                      <Button
                        size="small"
                        type="link"
                        icon={<FilePdfOutlined style={{ color: "#dc2626" }} />}
                        title={links[0]}
                        onClick={() => openPdf(links[0])}
                      >
                        {pdfFileName(links[0]) || links[0]}
                      </Button>
                    );
                  }
                  // 多个 PDF：点按钮先弹出下拉菜单选择要打开的 PDF
                  return (
                    <Dropdown
                      trigger={["click"]}
                      menu={{
                        items: links.map((l, i) => ({
                          key: i,
                          label: pdfFileName(l) || l,
                          onClick: () => openPdf(l),
                        })),
                      }}
                    >
                      <Button size="small" type="link" style={{ color: "#dc2626" }}>
                        <FilePdfOutlined /> {links.length} 个 PDF
                      </Button>
                    </Dropdown>
                  );
                })()}
                <Button
                  size="small"
                  type="link"
                  icon={<FilePdfOutlined />}
                  onClick={() => {
                    setBindRecord(detailRecord);
                    setBindOpen(true);
                  }}
                >
                  管理 PDF
                </Button>
              </Space>
            </Descriptions.Item>
            <Descriptions.Item label="摘要" span={2}>
              {detailRecord["摘要"] || "—"}
            </Descriptions.Item>
            <Descriptions.Item label="备注" span={2}>
              {detailRecord["备注"] || "—"}
            </Descriptions.Item>
            <Descriptions.Item label="长备注" span={2}>
              {detailRecord["长备注"] ? (
                <div style={{ whiteSpace: "pre-wrap", wordBreak: "break-word" }}>
                  {detailRecord["长备注"]}
                </div>
              ) : (
                "—"
              )}
            </Descriptions.Item>
            <Descriptions.Item label="DOI" span={2}>
              {detailRecord["DOI链接"] ? (
                <a
                  href="#"
                  onClick={(e) => {
                    e.preventDefault();
                    api
                      .openUrl(detailRecord["DOI链接"] || "")
                      .catch((err) => message.error("打开失败：" + String(err)));
                  }}
                  style={{ color: "#1677ff" }}
                >
                  {detailRecord["DOI链接"]}
                </a>
              ) : (
                "—"
              )}
            </Descriptions.Item>
          </Descriptions>
        )}
      </AntModal>

      {/* 关联文献弹窗：点击 年份/作者/期刊 弹出其他同类文献 */}
      <AntModal
        title={relatedTitle}
        open={relatedOpen}
        onCancel={() => setRelatedOpen(false)}
        footer={null}
        width={860}
      >
        <Table<Literature>
          rowKey="id"
          size="small"
          dataSource={relatedRecords}
          pagination={{
            defaultPageSize: 10,
            pageSizeOptions: [10, 15, 20, 50, 100],
            showSizeChanger: true,
            showTotal: (t) => `共 ${t} 篇`,
          }}
          locale={{ emptyText: "未找到其他同类文献" }}
          columns={relatedColumns}
        />
      </AntModal>
    </div>
  );
}

// 作者拆分为数组：按 , ， ; ； 、 分隔（用于“同一作者”匹配）
function splitAuthors(a: unknown): string[] {
  return String(a ?? "")
    .split(/[,，;；、]+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

function splitTags(v?: string | string[] | null): string[] {
  if (!v) return [];
  if (Array.isArray(v)) return v;
  return String(v)
    .split(/[,，;；]/)
    .map((s) => s.trim())
    .filter(Boolean);
}

// 读取某排序列的排序优先级（数值越大优先级越高）。非对象 sorter 视为单列排序，返回 0。
function getSorterPriority(s: { column?: { sorter?: unknown } | null }): number {
  const c = s.column;
  if (c && c.sorter && typeof c.sorter === "object" && !Array.isArray(c.sorter)) {
    const m = (c.sorter as { multiple?: number }).multiple;
    return typeof m === "number" ? m : 0;
  }
  return 0;
}
