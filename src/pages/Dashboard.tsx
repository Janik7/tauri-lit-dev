import { useEffect, useState } from "react";
import { Card, Statistic, Row, Col, Typography, Skeleton, Empty, App, Segmented, Progress } from "antd";
import { FileTextOutlined, InboxOutlined, RiseOutlined, FieldTimeOutlined, PieChartOutlined, UnorderedListOutlined } from "@ant-design/icons";
import { api } from "../services/api";
import type { DashboardStats } from "../types";
import PieChart from "../components/PieChart";
import { useNativeDragDrop } from "../hooks/useNativeDragDrop";

interface Props {
  onGoImport: () => void;
  onDropImport: (path: string) => void;
  refreshTick: number;
}

export default function Dashboard({ onGoImport, onDropImport, refreshTick }: Props) {
  const { message } = App.useApp();
  const [stats, setStats] = useState<DashboardStats | null>(null);
  const [loading, setLoading] = useState(false);

  const load = async () => {
    setLoading(true);
    try {
      setStats(await api.getDashboardStats());
    } catch (e) {
      message.error(String(e));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refreshTick]);

  // 原生拖拽接收：把 .ris / .bib / .enw 文件拖进「文献导入」卡片，松手即读取解析
  const { overRef, isOver } = useNativeDragDrop({
    acceptExts: ["ris", "bib", "enw", "txt"],
    onFiles: (paths) => {
      if (paths[0]) onDropImport(paths[0]);
    },
  });

  if (loading && !stats) {
    return <Skeleton active paragraph={{ rows: 6 }} />;
  }

  const groupDist = stats?.["分组分布"] ?? {};
  const journalDist = stats?.["期刊分布"] ?? {};
  const total = stats?.["文献总数"] ?? 0;
  const today = stats?.["今日新增"] ?? 0;
  const week = stats?.["本周新增"] ?? 0;

  // 分布对象 → 饼图数据（按数量降序）
  const toPie = (obj: Record<string, number>) =>
    Object.entries(obj)
      .map(([name, value]) => ({ name, value }))
      .sort((a, b) => b.value - a.value);

  /**
   * 分布归并：只保留数量前 top 个，其余全部归并为「其他」。
   * 例：7+1 =「前7个 + 其他」，用于期刊来源、主题分布等避免种类过多撑爆饼图。
   */
  const topNWithOther = (obj: Record<string, number>, top = 7, otherName = "其他") => {
    const sorted = toPie(obj);
    const head = sorted.slice(0, top);
    const other = sorted.slice(top).reduce((s, d) => s + d.value, 0);
    if (other > 0) head.push({ name: otherName, value: other });
    return head;
  };

  return (
    <div>
      <Typography.Title level={3} style={{ marginBottom: 4 }}>
        文献研读概览
      </Typography.Title>
      <Typography.Paragraph type="secondary">
        文献题录管理 · 批量导入与检索
      </Typography.Paragraph>

      <Row gutter={16} style={{ marginBottom: 20 }}>
        <Col span={8}>
          <Card>
            <Statistic title="文献总数" value={total} prefix={<FileTextOutlined />} />
          </Card>
        </Col>
        <Col span={8}>
          <Card>
            <Statistic title="今日新增" value={today} prefix={<RiseOutlined />} />
          </Card>
        </Col>
        <Col span={8}>
          <Card>
            <Statistic title="本周新增" value={week} prefix={<FieldTimeOutlined />} />
          </Card>
        </Col>
      </Row>

      <div
        ref={overRef as React.RefObject<HTMLDivElement>}
        style={{
          borderRadius: 10,
          border: isOver ? "2px dashed #1677ff" : "2px dashed transparent",
          background: isOver ? "rgba(22,119,255,0.06)" : "transparent",
          transition: "border-color .2s, background .2s",
          marginBottom: 20,
        }}
      >
        <Card title="文献导入">
          <div
            onClick={onGoImport}
            style={{
              display: "flex",
              flexDirection: "column",
              alignItems: "center",
              justifyContent: "center",
              minHeight: 200,
              padding: "30px 24px",
              borderRadius: 10,
              cursor: "pointer",
              background: isOver
                ? "rgba(22,119,255,0.08)"
                : "rgba(255,255,255,0.45)",
              backdropFilter: "blur(9px)",
              WebkitBackdropFilter: "blur(9px)",
              border: isOver ? "1.5px dashed #1677ff" : "1.5px dashed #d9d9d9",
              transition: "border-color .2s, background .2s, backdrop-filter .2s",
              textAlign: "center",
            }}
            onMouseEnter={(e) => {
              if (!isOver) e.currentTarget.style.background = "rgba(255,255,255,0.75)";
            }}
            onMouseLeave={(e) => {
              if (!isOver) e.currentTarget.style.background = "rgba(255,255,255,0.45)";
            }}
          >
            <InboxOutlined
              style={{ fontSize: 46, color: isOver ? "#1677ff" : "#bfbfbf" }}
            />
            <Typography.Title
              level={4}
              style={{ margin: "18px 0 6px" }}
            >
              上传文献文件
            </Typography.Title>
            <Typography.Text
              type="secondary"
              style={{ display: "block", marginBottom: 24, maxWidth: 480 }}
            >
              点击本区域选择题录文件，或把 EndNote / NoteExpress / RefWorks / NoteFirst
              导出的 .ris / .bib / .enw / .txt 文件直接拖拽到卡片内，
              松手即自动解析并写入本地文献库。
            </Typography.Text>
          </div>
        </Card>
      </div>

      {/* 期刊来源 + 主题分布并排 */}
      <Row gutter={16}>
        {/* 期刊来源：前7期刊 + 其他期刊，可切换饼图/列表 */}
        <TogglablePieCard title="期刊来源" data={topNWithOther(journalDist, 7, "其他期刊")} span={12} unit="篇" />
        {/* 主题分布：前7分组 + 其他，可切换饼图/列表 */}
        <TogglablePieCard title="主题分布" data={topNWithOther(groupDist)} span={12} unit="篇" />
      </Row>
    </div>
  );
}

/**
 * 可切换卡片：右上角在「饼图 / 列表」之间切换，二者共用同一份数据。
 * 适用于期刊来源、主题分布等任意 {name, value}[] 分布。
 */
function TogglablePieCard({
  title,
  data,
  span = 8,
  unit = "",
  height = 280,
}: {
  title: string;
  data: { name: string; value: number }[];
  span?: number;
  unit?: string;
  height?: number;
}) {
  const [view, setView] = useState<"pie" | "list">("pie");
  return (
    <Col span={span} style={{ marginBottom: 16 }}>
      <Card
        title={title}
        size="small"
        extra={
          <Segmented
            size="small"
            value={view}
            onChange={(v) => setView(v as "pie" | "list")}
            options={[
              { value: "pie", label: <PieChartOutlined /> },
              { value: "list", label: <UnorderedListOutlined /> },
            ]}
          />
        }
      >
        {data.length === 0 ? (
          <Empty description="暂无数据" style={{ padding: "40px 0" }} />
        ) : view === "pie" ? (
          <PieChart data={data} height={height} />
        ) : (
          <DistList data={data} unit={unit} />
        )}
      </Card>
    </Col>
  );
}

/**
 * 分布「列表视图」：逐行显示名称、数量及占比进度条。
 */
function DistList({ data, unit = "" }: { data: { name: string; value: number }[]; unit?: string }) {
  const total = data.reduce((s, d) => s + d.value, 0) || 1;
  return (
    <div style={{ maxHeight: 280, overflowY: "auto", paddingRight: 4 }}>
      {data.map((d, i) => {
        const pct = (d.value / total) * 100;
        return (
          <div key={d.name} style={{ marginBottom: 9 }}>
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                fontSize: 13,
                marginBottom: 2,
              }}
            >
              <span style={{ color: "#1f1f1f", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                {i + 1}. {d.name}
              </span>
              <span style={{ color: "#595959", flexShrink: 0, marginLeft: 12 }}>
                {d.value} {unit} · {pct.toFixed(1)}%
              </span>
            </div>
            <Progress
              percent={pct}
              showInfo={false}
              size="small"
              strokeColor={["#1f6feb", "#1a7f57", "#7048a8", "#c0392b", "#d97706", "#16697a", "#b23b68"][i % 7]}
            />
          </div>
        );
      })}
    </div>
  );
}
