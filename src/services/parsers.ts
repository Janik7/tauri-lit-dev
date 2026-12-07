import type { ImportItem } from "../types";

// 统一题录项（解析中间结果）
interface RawItem {
  title?: string;
  authors?: string[];
  author?: string;
  year?: number;
  journal?: string;
  source?: string;
  abstract?: string;
  doi?: string;
  url?: string;
  keywords?: string[];
  theme?: string[];
  status?: string;
  note?: string;
}

// RIS 多行字段，累加时可用的字符串字段
type StrField = "title" | "journal" | "abstract";

function numYear(s: unknown): number | undefined {
  if (typeof s === "number" && s > 0) return s;
  const m = String(s ?? "").match(/\b(19|20)\d{2}\b/);
  return m ? Number(m[0]) : undefined;
}

function clean(s: unknown): string {
  return String(s ?? "")
    .replace(/\s+/g, " ")
    .replace(/[{}]/g, "")
    .trim();
}

// ---------- RIS ----------
export function parseRis(text: string): RawItem[] {
  const items: RawItem[] = [];
  let cur: RawItem | null = null;
  let field: StrField | null = null;

  for (const line of text.split(/\r?\n/)) {
    const m = line.match(/^([A-Z][A-Z0-9]?)\s*-\s?(.*)$/);
    if (!m) {
      if (cur && field) {
        const prev = (cur[field] ?? "").trim();
        cur[field] = (prev + " " + line.trim()).trim();
      }
      continue;
    }
    const tag = m[1];
    const val = m[2].trim();
    if (tag === "ER") {
      if (cur?.title) items.push(cur);
      cur = null;
      field = null;
      continue;
    }
    if (tag === "TY") {
      cur = cur ?? {};
      continue;
    }
    cur = cur ?? {};
    if (tag === "TI" || tag === "T1" || tag === "CT") {
      cur.title = (cur.title ? cur.title + val : val || "").trim();
      field = "title";
    } else if (tag === "AU" || tag === "A1" || tag === "ED") {
      cur.authors = (cur.authors ?? []).concat([val]).filter(Boolean);
      field = null;
    } else if (tag === "PY" || tag === "Y1" || tag === "DA") {
      if (!cur.year) cur.year = numYear(val);
      field = null;
    } else if (tag === "JO" || tag === "JF" || tag === "JA" || tag === "T2" || tag === "J1") {
      cur.journal = (cur.journal ? cur.journal + val : val || "").trim();
      field = "journal";
    } else if (tag === "AB" || tag === "N2") {
      cur.abstract = (cur.abstract ? cur.abstract + val : val || "").trim();
      field = "abstract";
    } else if (tag === "DO") {
      cur.doi = val;
      field = null;
    } else if (tag === "UR" || tag === "L1" || tag === "L2") {
      if (/^https?:\/\//i.test(val)) cur.url = val;
      field = null;
    } else if (tag === "KW" || tag === "ID") {
      cur.keywords = (cur.keywords ?? []).concat([val]).filter(Boolean);
      field = null;
    } else {
      field = null;
    }
  }
  if (cur?.title) items.push(cur);
  return items;
}

// ---------- BibTeX ----------
export function parseBib(text: string): RawItem[] {
  const items: RawItem[] = [];
  const entryRe = /@(\w+)\s*[\{\(]\s*([^,\s]*)\s*,/g;
  for (const m of text.matchAll(entryRe)) {
    const start = m.index + m[0].length;
    let depth = 1;
    let end = -1;
    let quote = false;
    for (let k = start; k < text.length; k++) {
      const c = text[k];
      if (c === "\\" && k + 1 < text.length) {
        k++;
        continue;
      }
      if (c === '"') {
        quote = !quote;
        continue;
      }
      if (quote) continue;
      if (c === "{" || c === "(") depth++;
      else if (c === "}" || c === ")") {
        depth--;
        if (depth <= 0) {
          end = k;
          break;
        }
      }
    }
    if (end < 0) break;
    const body = text.substring(start, end);
    const fields: Record<string, string> = {};
    const fre = /([a-zA-Z0-9_]+)\s*=\s*\{/g;
    for (const fm of body.matchAll(fre)) {
      const vs = fm.index + fm[0].length - 1;
      let d = 1;
      let close = -1;
      let inStr = false;
      for (let t = vs + 1; t < body.length; t++) {
        const ch = body[t];
        if (ch === "\\" && t + 1 < body.length) {
          t++;
          continue;
        }
        if (ch === '"') {
          inStr = !inStr;
          continue;
        }
        if (inStr) continue;
        if (ch === "{") d++;
        else if (ch === "}") {
          d--;
          if (d === 0) {
            close = t;
            break;
          }
        }
      }
      if (close < 0) continue;
      fields[fm[1].toLowerCase()] = body.substring(vs + 1, close).trim();
    }
    const authors = fields["author"]
      ? fields["author"].split(/\s+and\s+/i).map(clean).filter(Boolean)
      : [];
    if (fields["title"]) {
      items.push({
        title: clean(fields["title"]),
        authors,
        year: numYear(fields["year"] || fields["date"]),
        journal: clean(fields["journal"] || fields["booktitle"] || fields["publisher"]),
        abstract: clean(fields["abstract"]),
        doi: clean(fields["doi"]),
        keywords: fields["keywords"] ? fields["keywords"].split(/[,;，；]/).map(clean).filter(Boolean) : [],
      });
    }
  }
  return items;
}

// ---------- EndNote tagged (ENW) ----------
export function parseEnw(text: string): RawItem[] {
  const records = text.split(/\r?\n\s*\r?\n/);
  const items: RawItem[] = [];
  records.forEach((block) => {
    const cur: RawItem = {};
    const authors: string[] = [];
    const keywords: string[] = [];
    block.split(/\r?\n/).forEach((line) => {
      const mm = line.match(/^\s*%([0-9A-Z&])\s*(.*)?$/);
      if (!mm) return;
      const tag = mm[1];
      const val = (mm[2] ?? "").trim();
      if (!val) return;
      switch (tag) {
        case "A":
        case "E":
          authors.push(val);
          break;
        case "T":
          cur.title = cur.title ? cur.title + val : val;
          break;
        case "J":
        case "B":
          cur.journal = cur.journal ? cur.journal + val : val;
          break;
        case "D":
        case "8":
          cur.year = numYear(val);
          break;
        case "X":
        case "2":
          cur.abstract = cur.abstract ? cur.abstract + " " + val : val;
          break;
        case "K":
          keywords.push(val);
          break;
        case "R":
        case "&":
          cur.doi = val;
          break;
        case "U":
          if (/^https?:\/\//i.test(val)) cur.url = val;
          break;
        default:
          break;
      }
    });
    if (!cur.title) return;
    cur.authors = authors.filter(Boolean);
    cur.keywords = keywords;
    items.push(cur);
  });
  return items;
}

// ---------- 统一为 ImportItem ----------
export function normalizeImports(list: RawItem[]): ImportItem[] {
  return list
    .map((rec) => ({
      标题: (rec.title ?? "").trim(),
      作者: (rec.authors ?? (typeof rec.author === "string" ? rec.author : ""))
        .toString()
        .trim(),
      年份: rec.year,
      来源期刊: ((rec.journal ?? rec.source ?? "") as string).toString().trim(),
      摘要: (rec.abstract ?? "").trim(),
      DOI链接: clean(rec.doi) || clean(rec.url),
      主题: rec.theme ?? [],
      关键词: rec.keywords ?? [],
      状态: rec.status ?? "待拆解",
      备注: rec.note ?? "",
    }))
    .filter((i) => i["标题"]);
}

// 根据文件名/内容自动选择解析器
export function parseImportFile(fileName: string, text: string): RawItem[] {
  const fname = fileName.toLowerCase();
  if (/\.enw$/.test(fname) || /^\s*%\w/m.test(text)) return parseEnw(text);
  if (/@\w+\s*[\{\(]/.test(text)) return parseBib(text);
  return parseRis(text);
}

// ---------- EndNote XML（.enl / .enlx 内部） ----------
// 工具：取 XML 标签内首个文本
function xmlText(xml: string, tag: string): string {
  const re = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tag}>`);
  const m = xml.match(re);
  return m ? clean(m[1]) : "";
}

// 工具：取某标签下全部子标签文本
function xmlTexts(xml: string, tag: string): string[] {
  const out: string[] = [];
  const re = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tag}>`, "g");
  for (const m of xml.matchAll(re)) {
    const t = clean(m[1]);
    if (t) out.push(t);
  }
  return out;
}

export function parseEndnoteXml(text: string): RawItem[] {
  // 按 <record> 切分；兼容 records 包裹
  const items: RawItem[] = [];
  const recordRe = /<record(?:\s[^>]*)?>([\s\S]*?)<\/record>/g;
  let rec: RegExpExecArray | null;
  while ((rec = recordRe.exec(text)) !== null) {
    const xml = rec[1];

    const authors = xmlTexts(xml, "author");
    const year = numYear(
      xmlText(xml, "year") || xmlText(xml, "date") || xmlText(xml, "pub-dates")
    );
    // 期刊：优先 periodical/full-title，其次 titles/secondary-title
    const journal =
      xmlText(xml, "full-title") ||
      xmlText(xml, "secondary-title") ||
      xmlText(xml, "tertiary-title") ||
      xmlText(xml, "book-title");
    const title =
      xmlText(xml, "title") || xmlText(xml, "work-title") || xmlText(xml, "review-title");

    // DOI：electronic-resource-num 可能是 DOI 或 URL，取含 doi 的
    const erNums = xmlTexts(xml, "electronic-resource-num");
    const doi =
      erNums.find((v) => /(?:\/|^)10\.\d{4,}/.test(v) && !v.includes("://")) ||
      xmlText(xml, "doi") ||
      "";

    const keywords = xmlTexts(xml, "keyword");
    const abstract = xmlText(xml, "abstract-text");
    const note = xmlText(xml, "notes") || xmlText(xml, "custom1") || "";

    if (!title) continue;
    items.push({
      title,
      authors,
      year,
      journal,
      abstract,
      doi: clean(doi),
      keywords,
      note: note || undefined,
    });
  }
  return items;
}
