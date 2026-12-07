import { useCallback, useEffect, useMemo, useState } from "react";
import { Layout, Menu, Input, Modal as AntModal, App as AntApp, Dropdown, Tree } from "antd";
import type { MenuProps, TreeDataNode } from "antd";
import {
  DashboardOutlined,
  ReadOutlined,
  DeleteOutlined,
  SettingOutlined,
  PlusOutlined,
  BookOutlined,
} from "@ant-design/icons";
import Dashboard from "./pages/Dashboard";
import Literature from "./pages/Literature";
import Trash from "./pages/Trash";
import Journals from "./pages/Journals";
import ImportModal from "./components/ImportModal";
import LitDirModal from "./components/LitDirModal";
import { api } from "./services/api";
import { setModalCountSync, closeTopModal } from "./services/modalStack";
import type { DirInfo, Group } from "./types";
import { UNGROUPED_GROUP } from "./types";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";

const { Sider, Content } = Layout;

type ViewKey = "dashboard" | "literature" | "trash" | "journals";

// 分组树节点：path=完整路径（如 dsge/政策），label=最后一段
interface GroupNode {
  path: string;
  label: string;
  children: GroupNode[];
}

// 由扁平分组路径构建树（父级由路径前缀自动推断，非显式存在的中间节点也会补齐）
function buildGroupTree(paths: string[]): GroupNode[] {
  const map: Record<string, GroupNode> = {};
  for (const p of paths) {
    if (!p) continue;
    const parts = p.split("/").map((s) => s.trim()).filter(Boolean);
    let cur = "";
    for (const seg of parts) {
      cur = cur ? `${cur}/${seg}` : seg;
      if (!map[cur]) map[cur] = { path: cur, label: seg, children: [] };
    }
  }
  const roots: GroupNode[] = [];
  for (const p of Object.keys(map)) {
    const node = map[p];
    const idx = p.lastIndexOf("/");
    if (idx > 0) {
      const parentPath = p.slice(0, idx);
      if (map[parentPath]) map[parentPath].children.push(node);
      else roots.push(node);
    } else {
      roots.push(node);
    }
  }
  const sortRec = (ns: GroupNode[]) => {
    ns.sort((a, b) => a.label.localeCompare(b.label, "zh-CN"));
    ns.forEach((n) => sortRec(n.children));
  };
  sortRec(roots);
  return roots;
}

// ---------- 分组层级辅助 ----------

// 各级别的标签颜色（侧边栏深色主题下用亮色，按层级循环区分）
const LEVEL_COLORS = ["#69b1ff", "#5cdbd3", "#b37feb", "#ffe58f", "#95de64", "#ff9c6e", "#85a5ff"];
const levelColor = (depth: number) => LEVEL_COLORS[Math.max(0, depth) % LEVEL_COLORS.length];

// 分组路径的层级深度（顶层=0，dsge/政策=1，dsge/政策/收入=2）

// 取一个路径的最后一段（叶子名）
const lastSeg = (path: string) => path.split("/").filter(Boolean).pop() ?? "";

/**
 * 提高等级：把叶子从父级里上移一级，成为祖父级的直接子项。
 * 例：`A/B/C`（C 位于第 2 层）→ `A/C`（C 上移到第 1 层）。
 * 顶层节点（depth===0）不能提高，返回 null。
 */
function promotePath(path: string): string | null {
  const parts = path.split("/").filter(Boolean);
  if (parts.length <= 1) return null; // 顶层
  // 去掉倒数第 2 段（即叶子的直接父级），叶子与祖父直接相连
  const kept = [...parts.slice(0, parts.length - 2), parts[parts.length - 1]];
  return kept.join("/");
}

/**
 * 计算一个「不与任何现有分组重名」的新路径。
 * base 是首选路径（可能已被占用）；若已占用则顺延编号：
 * - 最后一段是纯数字时按数值递增（如「1」→「2」→「3」）
 * - 否则追加序号（如「收入」→「收入-2」→「收入-3」）
 * 用于提高/降低等级时避免撞名导致分组“消失”。
 */
function nextFreePath(existing: Set<string>, base: string): string {
  if (!existing.has(base)) return base;
  const parts = base.split("/").filter(Boolean);
  const parent = parts.slice(0, -1).join("/");
  const leaf = parts[parts.length - 1];
  const isNumeric = /^\d+$/.test(leaf);
  const start = isNumeric ? parseInt(leaf, 10) + 1 : 2;
  let i = start;
  for (;;) {
    let cand: string;
    if (isNumeric) {
      cand = parent ? `${parent}/${i}` : `${i}`;
    } else {
      cand = `${base}-${i}`;
    }
    if (!existing.has(cand)) return cand;
    i++;
  }
}

/**
 * 新建子分组的自动默认名称（叶段）：按层级编号顺延。
 * - 顶层（parent 为空）：依次为 1、2、3……
 * - 选中父级「1」：子级依次为 1.1、1.2……（父级「1/1.1」→ 子级 1.1.1……）
 * 返回的只是「叶段」名，由上层拼成完整路径 parent + "/" + 叶段，可避免与现有分组重名。
 */
function defaultChildName(parent: string, realPaths: string[]): string {
  const existing = new Set(realPaths);
  const base = parent ? `${lastSeg(parent)}.` : "";
  let i = 1;
  for (;;) {
    const cand = parent ? `${base}${i}` : `${i}`;
    const fullPath = parent ? `${parent}/${cand}` : cand;
    if (!existing.has(fullPath)) return cand;
    i++;
  }
}

/**
 * 返回把某分组路径完全展开所需的子菜单 key 列表。
 * 例：「a/b/c」→ ['litsub-a', 'litsub-a/b']（展开 a、a/b，从而可见 a/b/c）。
 * 用于新建分组后自动展开父级链，无需用户再手动点展开。
 */
function expandKeysFor(parent: string): string[] {
  const parts = parent.split("/").filter(Boolean);
  const keys: string[] = [];
  let cur = "";
  for (const seg of parts) {
    cur = cur ? `${cur}/${seg}` : seg;
    keys.push(`litsub-${cur}`);
  }
  return keys;
}

export default function App() {
  const [view, setView] = useState<ViewKey>("dashboard");
  // 文献库当前筛选分组；空串 = 全部文献
  const [currentGroup, setCurrentGroup] = useState("");
  // 侧边栏「文献库」下拉里展示的分组
  const [groups, setGroups] = useState<Group[]>([]);
  // 「文献库」子菜单展开状态：进入文献库时默认展开，便于点选分组
  const [litOpenKeys, setLitOpenKeys] = useState<string[]>([]);
  // 「新建分组」弹窗（左侧栏「文献库」下拉底部入口）
  const [newGroupOpen, setNewGroupOpen] = useState(false);
  const [newGroupName, setNewGroupName] = useState("");
  // 新建分组的父级分组路径；空串 = 顶层。选中某分组时创建其子级
  const [newGroupParent, setNewGroupParent] = useState("");
  // 「降低等级」弹窗：当前要降级的分组路径；null = 关闭
  const [demoteTarget, setDemoteTarget] = useState<string | null>(null);
  // 各分组（含子分组）文献数：分组路径 → 数量，用于侧边栏分组名旁显示
  const [groupCount, setGroupCount] = useState<Record<string, number>>({});
  const [importOpen, setImportOpen] = useState(false);
  // 拖拽到概览「文献导入」卡片时传入的初始文件路径：弹窗打开后自动解析该文件
  const [importInitPath, setImportInitPath] = useState<string | null>(null);
  // 每次拖拽自增，确保同一文件重复拖入也能触发重新解析
  const [importInitKey, setImportInitKey] = useState(0);
  // 导入完成后递增，用于通知 Dashboard / 文献库刷新
  const [refreshTick, setRefreshTick] = useState(0);

  // 文献区目录状态
  const [litDir, setLitDir] = useState<DirInfo | null>(null);
  const [litDirOpen, setLitDirOpen] = useState(false);
  const [litDirMode, setLitDirMode] = useState<"setup" | "firstrun">("setup");

  // 首次启动：读取文献区目录，若尚未配置则弹出引导
  useEffect(() => {
    api
      .getLiteratureDir()
      .then((info) => {
        setLitDir(info);
        if (!info.configured) {
          setLitDirMode("firstrun");
          setLitDirOpen(true);
        }
      })
      .catch((e) => console.error("读取文献区目录失败：", e));
  }, []);

  // Cmd+W（mac）：
  // 把「当前是否打开弹窗」同步给 Rust，Rust 在有关闭请求时据此拦截；并监听 Rust 发来的
  // 「关闭最上层弹窗」信号，从而做到有弹窗时 Cmd+W 只关弹窗、不关掉整个软件。
  useEffect(() => {
    setModalCountSync((n) => {
      invoke("set_modal_open", { open: n > 0 }).catch(() => {});
    });
    let unlisten: (() => void) | null = null;
    listen<unknown>("close-top-modal", () => closeTopModal()).then((u) => {
      unlisten = u;
    });
    return () => {
      unlisten?.();
      setModalCountSync(() => {});
    };
  }, []);

  // 双击打开题录文件（.ris/.enw/.bib）→ 自动进入导入流程
  // 两条路径：① 后端在 app 已运行时收到「打开方式」请求，实时推送 open-files 事件；
  // ② 冷启动时路径已进后端缓存，这里主动拉取一次兜底。
  useEffect(() => {
    const openWithFiles = (files: string[]) => {
      // 取第一个可导入的题录文件（当前导入弹窗每次处理单个文件）
      const f = files.find((p) => /\.(ris|enw|bib)$/i.test(p));
      if (!f) return;
      setImportInitPath(f);
      setImportInitKey((k) => k + 1);
      setImportOpen(true);
    };
    let alive = true;
    let unlisten: (() => void) | null = null;
    listen<string[]>("open-files", (e) => {
      if (alive) openWithFiles(e.payload ?? []);
    }).then((u) => {
      unlisten = u;
    });
    api.takeOpenedFiles().then((files) => {
      if (alive) openWithFiles(files);
    });
    return () => {
      alive = false;
      unlisten?.();
    };
  }, []);

  // 加载分组列表（侧边栏「文献库」下拉用）；refreshTick 变化时同步刷新
  const reloadGroups = useCallback(() => {
    api
      .listGroups()
      .then((res) => setGroups(res.records))
      .catch((e) => console.error("读取分组失败：", e));
    api
      .countGroupLiterature()
      .then(setGroupCount)
      .catch((e) => console.error("读取分组文献数失败：", e));
  }, []);
  useEffect(() => {
    reloadGroups();
  }, [reloadGroups, refreshTick]);

  // 点击分组卡片：只「展开」该分组的子分组（把其作为子菜单的 key 加入展开集，只增不减）。
  // 收起只能通过点击行首箭头触发 antd onOpenChange 从展开集移除，因此这里永不因点卡片而收起。
  const expandOnly = useCallback((path: string) => {
    setLitOpenKeys((prev) => Array.from(new Set([...prev, `litsub-${path}`])));
  }, []);

  // 新建分组完成后：刷新列表，直接进入文献库视图书并选中新分组，同时展开「文献库」及新分组的
  // 父级链，让新分组立即可见、无需再手点展开
  const handleGroupCreated = useCallback(
    (fullPath: string) => {
      reloadGroups();
      if (fullPath) {
        setView("literature");
        setCurrentGroup(fullPath);
        setLitOpenKeys((prev) =>
          Array.from(new Set([...prev, "literature", ...expandKeysFor(fullPath)]))
        );
      }
    },
    [reloadGroups]
  );

  // 进入文献库时自动展开「文献库」子菜单
  useEffect(() => {
    setLitOpenKeys(view === "literature" ? ["literature"] : []);
  }, [view]);

  const handleMenuClick = (key: string) => {
    if (key === "settings") {
      setLitDirMode("setup");
      setLitDirOpen(true);
      return;
    }
    if (key === "lit-new-group") {
      // 选中某分组时在其下新建子级（自动预填编号）；选中「未分组文献」或未选中时在顶层新建
      const parent =
        currentGroup && currentGroup !== UNGROUPED_GROUP ? currentGroup : "";
      setNewGroupParent(parent);
      setNewGroupName(defaultChildName(parent, realPaths));
      setNewGroupOpen(true);
      return;
    }
    if (key === "literature") {
      // 点「文献库」本身（不选下拉分组）默认显示全部文献
      setCurrentGroup("");
      setView("literature");
      return;
    }
    if (key.startsWith("lit-group-")) {
      setCurrentGroup(key.slice("lit-group-".length));
      setView("literature");
      return;
    }
    setView(key as ViewKey);
  };

  // 展开键：当前分组路径的所有父级（保证选中项可见）
  const groupOpenKeys = useMemo(() => {
    if (!currentGroup) return [] as string[];
    const parts = currentGroup.split("/");
    const keys: string[] = [];
    let cur = "";
    for (let i = 0; i < parts.length - 1; i++) {
      cur = cur ? `${cur}/${parts[i]}` : parts[i];
      keys.push(`litsub-${cur}`);
    }
    return keys;
  }, [currentGroup]);

  // 最终展开键：用户在菜单里手动展开的 + 文献库 + 当前分组父级
  const finalOpenKeys = useMemo(() => {
    const set = new Set<string>(litOpenKeys);
    if (view === "literature") set.add("literature");
    groupOpenKeys.forEach((k) => set.add(k));
    return Array.from(set);
  }, [litOpenKeys, view, groupOpenKeys]);

  // 真实存在的分组行：path → id（删除时需要用 id）
  const pathToId = useMemo(() => {
    const m: Record<string, number> = {};
    for (const g of groups) {
      const n = g["分组名称"];
      if (n) m[n] = g.id;
    }
    return m;
  }, [groups]);

  const realPaths = useMemo(
    () => groups.map((g) => g["分组名称"]).filter(Boolean),
    [groups]
  );

  // 递归把分组树转成 antd 菜单 items；父节点=子菜单（点标题选中该子树），叶子=点击项
  // 每个分组标签都包裹右键菜单（提高/降低/删除），并按层级上色
  const buildGroupItems = (nodes: GroupNode[], depth = 0): MenuProps["items"] =>
    nodes.map((n) => {
      const labelNode = (
        <GroupLabel
          path={n.path}
          label={n.label}
          depth={depth}
          currentGroup={currentGroup}
          setCurrentGroup={setCurrentGroup}
          realPaths={realPaths}
          id={pathToId[n.path]}
          onChanged={reloadGroups}
          onSelect={() => handleMenuClick(`lit-group-${n.path}`)}
          onExpandOnly={expandOnly}
          onDemoteRequest={setDemoteTarget}
          count={groupCount[n.path] ?? 0}
        />
      );
      return n.children.length
        ? {
            key: `litsub-${n.path}`,
            label: labelNode,
            onTitleClick: () => handleMenuClick(`lit-group-${n.path}`),
            children: buildGroupItems(n.children, depth + 1),
          }
        : { key: `lit-group-${n.path}`, label: labelNode };
    });

  const groupItems = useMemo(
    () => buildGroupItems(buildGroupTree(groups.map((g) => g["分组名称"]))),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [groups]
  ) as MenuProps["items"];

  // 选中菜单项：文献库视图下，有分组时高亮该项及其父级；无分组时高亮「文献库」本身
  const selectedMenuKeys = useMemo(() => {
    if (view !== "literature") return [view];
    if (!currentGroup) return ["literature"];
    if (currentGroup === UNGROUPED_GROUP) return [`lit-group-${UNGROUPED_GROUP}`];
    return [`lit-group-${currentGroup}`, `litsub-${currentGroup}`];
  }, [view, currentGroup]);

  return (
    <AntApp>
      <Layout style={{ minHeight: "100vh" }}>
        <Sider
          width={220}
          theme="dark"
          style={{ position: "fixed", insetInlineStart: 0, top: 0, bottom: 0 }}
        >
          <div
            style={{
              height: 56,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              color: "#fff",
              fontWeight: 700,
              fontSize: 16,
              letterSpacing: 1,
            }}
          >
            文献研读
          </div>
          {/* 菜单滚动区：顶部标题 56px 固定、底部固定入口约 160px 占位；
              分组树过长时在此区域内独立滚动，避免超出可视区被截断 */}
          <div
            style={{
              height: "calc(100vh - 56px)",
              overflowY: "auto",
              // 阻断滚动链：分组区滚到边界时不要把滚轮事件透传给外层/正文，
              // 否则会造成右侧文献区跟随滚动（overscroll chaining）
              overscrollBehavior: "contain",
              paddingBottom: 160,
              boxSizing: "border-box",
            }}
          >
          <Menu
            theme="dark"
            mode="inline"
            selectedKeys={selectedMenuKeys}
            openKeys={finalOpenKeys}
            onOpenChange={(keys) => setLitOpenKeys(keys as string[])}
            onClick={({ key }) => handleMenuClick(key)}
            items={[
              { key: "dashboard", icon: <DashboardOutlined />, label: "概览" },
              {
                key: "literature",
                icon: <ReadOutlined />,
                label: "文献库",
                // 点「文献库」标题本身 → 显示全部文献概览（inline 子菜单标题点击不触发 onClick）
                onTitleClick: () => {
                  setCurrentGroup("");
                  setView("literature");
                },
                children: [
                  // 固定存在的「未分组文献」入口：显示所有未加入任何分组的文献
                  {
                    key: `lit-group-${UNGROUPED_GROUP}`,
                    label: (
                      <span
                        style={{
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "space-between",
                          width: "100%",
                        }}
                      >
                        <span>未分组文献</span>
                        {(groupCount[UNGROUPED_GROUP] ?? 0) > 0 && (
                          <span
                            style={{
                              fontSize: 11,
                              lineHeight: "16px",
                              padding: "0 6px",
                              borderRadius: 8,
                              color: "rgba(255,255,255,0.75)",
                              backgroundColor: "rgba(255,255,255,0.12)",
                            }}
                          >
                            {groupCount[UNGROUPED_GROUP]}
                          </span>
                        )}
                      </span>
                    ),
                  },
                  { type: "divider" as const },
                  ...(groupItems ?? []),
                ],
              },
              { key: "journals", icon: <BookOutlined />, label: "期刊导航" },
            ]}
          />
          </div>
          {/* 左下角固定入口：新建分组（最上）+ 垃圾桶（中）+ 设置（最下） */}
          <div
            style={{
              position: "absolute",
              bottom: 104,
              left: 0,
              right: 0,
              display: "flex",
              alignItems: "center",
              gap: 10,
              padding: "12px 24px",
              color: "rgba(255,255,255,0.7)",
              fontSize: 14,
              cursor: "pointer",
              transition: "background .2s, color .2s",
              userSelect: "none",
              borderTop: "1px solid rgba(255,255,255,0.12)",
            }}
            onClick={() => handleMenuClick("lit-new-group")}
            onMouseEnter={(e) => {
              e.currentTarget.style.background = "rgba(255,255,255,0.08)";
              e.currentTarget.style.color = "#fff";
            }}
            onMouseLeave={(e) => {
              e.currentTarget.style.background = "transparent";
              e.currentTarget.style.color = "rgba(255,255,255,0.7)";
            }}
            title={
              currentGroup && currentGroup !== UNGROUPED_GROUP
                ? `在「${currentGroup}」下新建子分组`
                : "新建分组"
            }
          >
            <PlusOutlined style={{ fontSize: 16 }} />
            <span>
              {currentGroup && currentGroup !== UNGROUPED_GROUP
                ? `在「${currentGroup.split("/").pop()}」下新建`
                : "新建分组"}
            </span>
          </div>
          {/* 左下角固定的「垃圾桶」入口（独立于菜单列表） */}
          <div
            style={{
              position: "absolute",
              bottom: 52,
              left: 0,
              right: 0,
              display: "flex",
              alignItems: "center",
              gap: 10,
              padding: "12px 24px",
              color: "rgba(255,255,255,0.66)",
              fontSize: 14,
              cursor: "pointer",
              borderTop: "1px solid rgba(255,255,255,0.12)",
              transition: "background .2s, color .2s",
              userSelect: "none",
            }}
            onClick={() => handleMenuClick("trash")}
            onMouseEnter={(e) => {
              e.currentTarget.style.background = "rgba(255,255,255,0.08)";
              e.currentTarget.style.color = "#fff";
            }}
            onMouseLeave={(e) => {
              e.currentTarget.style.background = "transparent";
              e.currentTarget.style.color = "rgba(255,255,255,0.66)";
            }}
            title="垃圾桶"
          >
            <DeleteOutlined style={{ fontSize: 16 }} />
            <span>垃圾桶</span>
          </div>
          {/* 左下角固定的「设置」入口（独立于菜单列表） */}
          <div
            style={{
              position: "absolute",
              bottom: 0,
              left: 0,
              right: 0,
              display: "flex",
              alignItems: "center",
              gap: 10,
              padding: "12px 24px",
              color: "rgba(255,255,255,0.66)",
              fontSize: 14,
              cursor: "pointer",
              borderTop: "1px solid rgba(255,255,255,0.12)",
              transition: "background .2s, color .2s",
              userSelect: "none",
            }}
            onClick={() => {
              setLitDirMode("setup");
              setLitDirOpen(true);
            }}
            onMouseEnter={(e) => {
              e.currentTarget.style.background = "rgba(255,255,255,0.08)";
              e.currentTarget.style.color = "#fff";
            }}
            onMouseLeave={(e) => {
              e.currentTarget.style.background = "transparent";
              e.currentTarget.style.color = "rgba(255,255,255,0.66)";
            }}
            title="设置"
          >
            <SettingOutlined style={{ fontSize: 16 }} />
            <span>设置</span>
          </div>
        </Sider>
        <Layout style={{ marginInlineStart: 220 }}>
          <Content
            style={{
              padding: "24px 32px",
              background: "#f5f6f8",
              minHeight: "100vh",
            }}
          >
            {view === "dashboard" ? (
              <Dashboard
                onGoImport={() => {
                  setImportInitPath(null);
                  setImportOpen(true);
                }}
                onDropImport={(path) => {
                  setImportInitPath(path);
                  setImportInitKey((k) => k + 1);
                  setImportOpen(true);
                }}
                refreshTick={refreshTick}
              />
            ) : view === "trash" ? (
              <Trash refreshTick={refreshTick} />
            ) : view === "journals" ? (
              <Journals />
            ) : (
              <Literature
                refreshTick={refreshTick}
                currentGroup={currentGroup}
                onGroupsChanged={reloadGroups}
              />
            )}
          </Content>
        </Layout>
      </Layout>

      <ImportModal
        open={importOpen}
        initialPath={importInitPath}
        initialKey={importInitKey}
        onClose={() => setImportOpen(false)}
        onDone={() => {
          // 导入完成：递增刷新信号，通知 Dashboard / 文献库重新加载
          setRefreshTick((t) => t + 1);
          // 导入完成后自动切换到文献库（总览）页面，便于直接查看刚导入的文献
          setCurrentGroup("");
          setView("literature");
        }}
      />

      <LitDirModal
        open={litDirOpen}
        mode={litDirMode}
        currentDir={litDir?.dir ?? null}
        onClose={() => setLitDirOpen(false)}
        onSaved={(info) => {
          setLitDir(info);
          setLitDirOpen(false);
          // 文献区目录变更 / 数据恢复后，通知 Dashboard / 文献库重新加载
          setRefreshTick((t) => t + 1);
        }}
      />

      <NewGroupModal
        open={newGroupOpen}
        name={newGroupName}
        parent={newGroupParent}
        onNameChange={setNewGroupName}
        onClose={() => setNewGroupOpen(false)}
        onCreated={handleGroupCreated}
      />

      <DemoteModal
        target={demoteTarget}
        realPaths={realPaths}
        onClose={() => setDemoteTarget(null)}
        onDemoted={(oldName, newName) => {
          setDemoteTarget(null);
          if (currentGroup === oldName) setCurrentGroup(newName);
          else if (currentGroup.startsWith(oldName + "/"))
            setCurrentGroup(newName + currentGroup.slice(oldName.length));
          reloadGroups();
        }}
      />
    </AntApp>
  );
}

// 「新建分组」弹窗：左侧栏「文献库」下拉底部的「新建分组」入口触发
// parent 为父级分组路径（空串=顶层）；最终分组名 = parent + name（完整路径）
interface NewGroupModalProps {
  open: boolean;
  name: string;
  parent: string;
  onNameChange: (v: string) => void;
  onClose: () => void;
  onCreated: (fullPath: string) => void;
}

function NewGroupModal({ open, name, parent, onNameChange, onClose, onCreated }: NewGroupModalProps) {
  const { message } = AntApp.useApp();
  const handleOk = async () => {
    const leaf = name.trim().replace(/^\/+|\/+$/g, "");
    if (!leaf) {
      message.info("请输入分组名称");
      return;
    }
    const fullPath = parent ? `${parent}/${leaf}` : leaf;
    try {
      await api.createGroup(fullPath, "");
      message.success(parent ? `已在「${parent}」下创建分组` : "分组已创建");
      onNameChange("");
      onClose();
      onCreated(fullPath);
    } catch (e) {
      message.error(String(e));
    }
  };
  return (
    <AntModal
      title={parent ? `在「${parent}」下新建子分组` : "新建分组"}
      open={open}
      onCancel={onClose}
      onOk={handleOk}
      okText="创建"
      cancelText="取消"
    >
      <Input
        autoFocus
        placeholder={parent ? `输入子分组名称（位于 ${parent}/ 下）` : "分组名称"}
        value={name}
        onChange={(e) => onNameChange(e.target.value)}
        onPressEnter={handleOk}
      />
    </AntModal>
  );
}

// ---------------- 分组标签（右键菜单 + 层级配色） ----------------
// 由于 App 组件自身不在 <AntApp> 提供者内部，这里用子组件调用 useApp() 拿 message/modal。
// 每个分组标签包裹一个「右键菜单」（提高等级 / 降低等级 / 删除），并按层级上色。
interface GroupLabelProps {
  path: string;
  label: string;
  depth: number;
  /** 当前选中的分组路径（空串=全部） */
  currentGroup: string;
  setCurrentGroup: (v: string) => void;
  /** 真实存在的全部分组路径（用于找「前一个兄弟」以降低等级） */
  realPaths: string[];
  /** 该分组对应的数据行 id（删除分组表记录需用） */
  id?: number;
  /** 操作完成后回调（一般传 reloadGroups 刷新分组树） */
  onChanged: () => void;
  /** 点击该分组标签时选中该层级（父级点击回到其层级，而非仅展开/收起） */
  onSelect: () => void;
  /** 点击该分组标签时「只展开」其子分组（只增不减，收起仅能靠箭头触发的 onOpenChange） */
  onExpandOnly: (path: string) => void;
  /** 请求「降低等级」：把该分组降为某个其他分组的下级（由 App 弹出目标选择框） */
  onDemoteRequest: (path: string) => void;
  /** 该分组（含子分组）的文献数，显示在分组名旁 */
  count: number;
}

function GroupLabel({
  path,
  label,
  depth,
  currentGroup,
  setCurrentGroup,
  realPaths,
  id,
  onChanged,
  onSelect,
  onExpandOnly,
  onDemoteRequest,
  count,
}: GroupLabelProps) {
  const { message, modal } = AntApp.useApp();

  const doMove = async (oldName: string, newName: string) => {
    try {
      await api.moveGroup(oldName, newName);
      if (currentGroup === oldName) setCurrentGroup(newName);
      else if (currentGroup.startsWith(oldName + "/"))
        setCurrentGroup(newName + currentGroup.slice(oldName.length));
      onChanged();
      message.success("分组已调整");
    } catch (e) {
      message.error(String(e));
    }
  };

  const existingSet = useMemo(() => new Set(realPaths), [realPaths]);

  const onPromote = () => {
    const np = promotePath(path);
    if (!np) {
      message.info("顶层分组已是最高等级");
      return;
    }
    // 目标名可能撞到已有分组（如「1/1.1」提高后理想是「1」），自动顺延可用名，避免分组“消失”
    doMove(path, nextFreePath(existingSet, np));
  };

  const onDemote = () => {
    // 交给 App 弹出「选择目标父分组」的弹窗；具体降级逻辑（含可选父级判断）由 App 层执行
    onDemoteRequest(path);
  };

  const onDelete = () => {
    modal.confirm({
      title: `删除分组「${lastSeg(path)}」`,
      content: "将删除该分组及其所有子分组。文献本身不会被删除，仅移除其分组归属。",
      okText: "删除",
      okButtonProps: { danger: true },
      cancelText: "取消",
      onOk: async () => {
        if (id == null) {
          message.error("分组不存在");
          return;
        }
        try {
          await api.deleteGroup(id, path);
          if (currentGroup === path || currentGroup.startsWith(path + "/"))
            setCurrentGroup("");
          onChanged();
          message.success("分组已删除");
        } catch (e) {
          message.error(String(e));
        }
      },
    });
  };

  const contextMenu: MenuProps = {
    items: [
      {
        key: "promote",
        label: "提高等级",
        disabled: depth <= 0,
        onClick: onPromote,
      },
      {
        key: "demote",
        label: "降低等级",
        // 降级目标选择在弹窗里处理；此处若除自身与后代外没有其他分组可作父级则禁用
        disabled: !realPaths.some(
          (p) => p !== path && !p.startsWith(path + "/")
        ),
        onClick: onDemote,
      },
      { type: "divider" },
      { key: "delete", label: "删除", danger: true, onClick: onDelete },
    ],
  };

  return (
    <Dropdown trigger={["contextMenu"]} menu={contextMenu} destroyPopupOnHide>
      <span
        onClick={(e) => {
          // 阻止冒泡：不让 antd 的 SubMenu 标题默认展开/收起逻辑接管（收起只能靠箭头触发）
          e.stopPropagation();
          // 选中该层级：右侧文献列表显示该分组（及子分组）的文献
          onSelect();
          // 只展开：把该分组的子菜单 key 加入展开集（只增不减，重复点击不会收起）
          onExpandOnly(path);
        }}
        style={{
          color: levelColor(depth),
          display: "flex",
          alignItems: "center",
          gap: 6,
          width: "100%",
          cursor: "pointer",
        }}
      >
        <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", flex: 1 }}>
          {label}
        </span>
        {count > 0 && (
          <span
            style={{
              flexShrink: 0,
              fontSize: 11,
              lineHeight: "16px",
              padding: "0 6px",
              borderRadius: 8,
              color: "rgba(255,255,255,0.75)",
              backgroundColor: "rgba(255,255,255,0.12)",
            }}
          >
            {count}
          </span>
        )}
      </span>
    </Dropdown>
  );
}

// 把分组树节点转成 antd Tree 的 treeData 结构（key=完整路径，title=叶段名）
function toTreeData(nodes: GroupNode[]): TreeDataNode[] {
  return nodes.map((n) => ({
    key: n.path,
    title: n.label,
    children: n.children.length ? toTreeData(n.children) : undefined,
  }));
}

// 「降低等级」目标选择弹窗：把当前分组降为选中分组的子级。
// 可选父级 = 除自身与自身后代之外的所有分组；选中后在弹窗内执行 moveGroup。
interface DemoteModalProps {
  /** 当前要降级的分组完整路径；null = 弹窗关闭 */
  target: string | null;
  /** 真实存在的全部分组路径（用于构建可选父级并防重名） */
  realPaths: string[];
  onClose: () => void;
  /** 降级成功回调：传旧路径与新路径，由上层刷新分组树并校正当前选中 */
  onDemoted: (oldName: string, newName: string) => void;
}

function DemoteModal({ target, realPaths, onClose, onDemoted }: DemoteModalProps) {
  const { message } = AntApp.useApp();
  const [selected, setSelected] = useState<string[]>([]);

  // 可选作「新父级」的分组路径（排除自身及其后代，避免形成环）
  const availablePaths = useMemo(
    () =>
      target == null
        ? []
        : realPaths.filter((p) => p !== target && !p.startsWith(target + "/")),
    [target, realPaths]
  );

  const treeData = useMemo(
    () => (target == null ? [] : toTreeData(buildGroupTree(availablePaths))),
    [availablePaths, target]
  );

  // 关闭时清空选中
  const handleClose = () => {
    setSelected([]);
    onClose();
  };

  const handleOk = async () => {
    if (target == null) return;
    const parentPath = selected[0];
    if (!parentPath) {
      message.info("请先选择要降级到的目标分组");
      return;
    }
    const leaf = lastSeg(target);
    const np = parentPath ? `${parentPath}/${leaf}` : leaf;
    const existingSet = new Set(availablePaths);
    const newName = nextFreePath(existingSet, np);
    try {
      await api.moveGroup(target, newName);
      message.success(`已把「${leaf}」降级为「${parentPath}」的下级`);
      setSelected([]);
      onDemoted(target, newName);
    } catch (e) {
      message.error(String(e));
    }
  };

  return (
    <AntModal
      title={target ? `将「${lastSeg(target)}」降级为哪个分组的下级？` : "降低等级"}
      open={target != null}
      onCancel={handleClose}
      onOk={handleOk}
      okText="降级"
      cancelText="取消"
      okButtonProps={{ disabled: selected.length === 0 }}
    >
      {target != null && availablePaths.length === 0 ? (
        <div style={{ color: "rgba(255,255,255,0.6)" }}>
          没有可作为其父级的分组（不能选自身或自己的子分组）。
        </div>
      ) : (
        <>
          <div
            style={{
              marginBottom: 8,
              color: "rgba(255,255,255,0.6)",
              fontSize: 13,
            }}
          >
            请选择「{target != null ? lastSeg(target) : ""}」要成为哪个分组的下级（可跨层级）：
          </div>
          <div
            style={{
              maxHeight: 320,
              overflow: "auto",
              border: "1px solid rgba(255,255,255,0.12)",
              borderRadius: 6,
              padding: 8,
            }}
          >
            <Tree
              showLine
              defaultExpandAll
              selectable
              selectedKeys={selected}
              onSelect={(keys) => setSelected(keys as string[])}
              treeData={treeData}
            />
          </div>
          {selected.length > 0 && target != null && (
            <div
              style={{
                marginTop: 12,
                color: "rgba(255,255,255,0.6)",
                fontSize: 13,
              }}
            >
              降级后路径：
              <span style={{ color: "#69b1ff" }}>{`${selected[0]}/${lastSeg(target)}`}</span>
            </div>
          )}
        </>
      )}
    </AntModal>
  );
}
