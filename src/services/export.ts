import type { Literature, ExportFormat } from "../types";

// 作者拆分为数组：按 , ， ; ； 、 分隔
function splitAuthors(a: unknown): string[] {
  return String(a ?? "")
    .split(/[,，;；、]+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

// 条目内作者串（前3 + 等）
function authorsShort(a: unknown): string {
  const arr = splitAuthors(a);
  if (arr.length > 3) {
    const head = arr.slice(0, 3);
    head.push("等");
    return head.join("，");
  }
  return arr.join("，");
}

function firstAuthor(a: unknown): string {
  const arr = splitAuthors(a);
  return arr[0] ?? "";
}

function yearOf(lit: Literature): string {
  return lit["年份"] ? String(lit["年份"]) : "";
}

// 《经济研究》：GB/T 7714 顺序编码制，[n]
function fmtJJYJ(lit: Literature, n: number): string {
  let s = "[" + n + "] ";
  const a = authorsShort(lit["作者"]);
  if (a) s += a + ". ";
  s += (lit["标题"] ?? "").trim() + "[J]. ";
  s += (lit["来源期刊"] ?? "").trim();
  if (yearOf(lit)) s += "，" + yearOf(lit);
  s += ".";
  return s;
}

// 《世界经济》：著者-出版年制，作者（年）：《题名》，《刊名》；
function fmtSJJJ(lit: Literature): string {
  let s = "";
  const a = authorsShort(lit["作者"]);
  if (a) s += a;
  if (yearOf(lit)) s += "（" + yearOf(lit) + "）";
  else s += "（?）";
  s += "：《" + (lit["标题"] ?? "").trim() + "》";
  s += "，《" + (lit["来源期刊"] ?? "").trim() + "》";
  s += "。";
  return s;
}

// GB / GB/T 7714 顺序编码制
function fmtGB(lit: Literature, n: number): string {
  return fmtJJYJ(lit, n);
}

export function formatReferences(rows: Literature[], fmt: ExportFormat): string {
  const f: ExportFormat =
    fmt === "sjjj" ? "sjjj" : fmt === "gb" ? "gb" : "jjyj";
  if (f === "sjjj") {
    let coll: Intl.Collator | null = null;
    try {
      coll = new Intl.Collator("zh");
    } catch {
      coll = null;
    }
    const srows = (rows || []).slice();
    if (coll) {
      srows.sort((a, b) => {
        const c = coll.compare(firstAuthor(a["作者"]), firstAuthor(b["作者"]));
        if (c !== 0) return c;
        return String(a["年份"] ?? "").localeCompare(String(b["年份"] ?? ""));
      });
    }
    return srows.map((r) => fmtSJJJ(r)).join("\n");
  }
  return (rows || []).map((r, i) => fmtGB(r, i + 1)).join("\n");
}

export const EXPORT_FORMATS: { value: ExportFormat; label: string }[] = [
  { value: "jjyj", label: "经济研究（GB/T 7714 顺序编码制）" },
  { value: "sjjj", label: "世界经济（著者-出版年制）" },
  { value: "gb", label: "GB / GB/T 7714（标准国标）" },
];
