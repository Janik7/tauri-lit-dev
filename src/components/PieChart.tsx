import { useEffect, useRef } from "react";
import * as echarts from "echarts";

interface PieChartProps {
  data: { name: string; value: number }[];
  height?: number;
}

// 沉稳深色系调色板（深蓝/深绿/深紫/深红…，配合浅色底、黑色文字）
const PALETTE = [
  "#1f6feb",
  "#1a7f57",
  "#7048a8",
  "#c0392b",
  "#d97706",
  "#16697a",
  "#b23b68",
  "#5b3f8e",
  "#9a7b4f",
  "#3b82a8",
];

export default function PieChart({ data, height = 260 }: PieChartProps) {
  const ref = useRef<HTMLDivElement>(null);
  const chartRef = useRef<echarts.ECharts | null>(null);

  useEffect(() => {
    if (!ref.current) return;
    const chart = echarts.init(ref.current);
    chartRef.current = chart;

    const resize = () => chart.resize();
    window.addEventListener("resize", resize);

    return () => {
      window.removeEventListener("resize", resize);
      chart.dispose();
      chartRef.current = null;
    };
  }, []);

  useEffect(() => {
    const chart = chartRef.current;
    if (!chart || !data.length) {
      chart?.clear();
      return;
    }
    chart.setOption({
      color: PALETTE,
      tooltip: {
        trigger: "item",
        backgroundColor: "#ffffff",
        borderColor: "#e0e0e0",
        textStyle: { color: "#1f1f1f" },
      },
      legend: {
        type: "scroll",
        orient: "vertical",
        right: 0,
        top: "center",
        textStyle: { color: "#1f1f1f" },
      },
      series: [
        {
          name: "占比",
          type: "pie",
          radius: ["38%", "65%"],
          center: ["40%", "50%"],
          avoidLabelOverlap: true,
          // 文字统一使用黑色（与图例一致）
          label: {
            color: "#1f1f1f",
            formatter: "{b}\n{d}%",
          },
          labelLine: { lineStyle: { color: "#8a8f98" } },
          data,
        },
      ],
    });
  }, [data]);

  return <div ref={ref} style={{ width: "100%", height }} />;
}
