import {
  type ChatChartPresentation,
  chatChartPresentation,
  chatChartSyncOption,
  TRUE_VALUE,
} from "./chat-chart-presentation";
import { isNumber } from "./runtime-values";

export const CHAT_CHART_LANGUAGE = "chart";

export const CHAT_CHART_TYPES = [
  "line",
  "area",
  "bar",
  "pie",
  "radar",
  "funnel",
  "scatter",
  "heatmap",
  "sankey",
  "gauge",
  "candlestick",
  "gantt",
] as const;

export type ChatChartType = (typeof CHAT_CHART_TYPES)[number];

export type ChatChartCell = string | number | null;

export type ChatChartRow = readonly ChatChartCell[];

export type ChatChartView = Readonly<{
  label: string;
  rows: readonly ChatChartRow[];
  plot?: ChatChartPresentation["plot"];
  markers?: ChatChartPresentation["markers"];
  forecastAfter?: ChatChartPresentation["forecastAfter"];
}>;

export type ChatChartSpec = ChatChartPresentation &
  Readonly<{
    type: ChatChartType;
    title: string;
    unit: string;
    stacked: boolean;
    horizontal: boolean;
    columns: readonly string[];
    rows: readonly ChatChartRow[];
    viewColumn?: string;
    views?: readonly ChatChartView[];
  }>;

export function chatChartViewSpec(spec: ChatChartSpec, index: number): ChatChartSpec {
  const view = spec.views?.[index];
  if (!view) return spec;
  const { plot: _plot, markers: _markers, forecastAfter: _forecastAfter, ...base } = spec;
  return {
    ...base,
    rows: view.rows,
    ...(view.plot !== undefined ? { plot: view.plot } : {}),
    ...(view.markers !== undefined ? { markers: view.markers } : {}),
    ...(view.forecastAfter !== undefined ? { forecastAfter: view.forecastAfter } : {}),
  };
}

export type InlineSparkline = Readonly<{
  variant: "line" | "bar";
  values: readonly number[];
}>;

const INLINE_SPARKLINE = /^(spark|sparkbar|sparkline)\s*:\s*(.+)$/iu;
const INLINE_SPARKLINE_BRACKETS = /^\[(.*)\]$/u;
const INLINE_SPARKLINE_MIN = 3;
const INLINE_SPARKLINE_MAX = 24;

export function parseInlineSparkline(text: string): InlineSparkline | null {
  const match = INLINE_SPARKLINE.exec(text.trim());
  if (!match?.[1] || !match[2]) return null;
  const raw = match[2].trim();
  const unwrapped = INLINE_SPARKLINE_BRACKETS.exec(raw)?.[1]?.trim() ?? raw;
  const parts = unwrapped.split(",").map((part) => part.trim());
  if (parts.length < INLINE_SPARKLINE_MIN || parts.length > INLINE_SPARKLINE_MAX) return null;
  const values: number[] = [];
  for (const part of parts) {
    if (part === "") return null;
    const value = parseNumber(part);
    if (value === null || value === undefined) return null;
    values.push(value);
  }
  return { variant: match[1].toLowerCase() === "sparkbar" ? "bar" : "line", values };
}

const COMPARABLE_TABLE_NUMBER = /^([-+]?)\s*[$€£¥]?\s*([-+]?\d[\d,\s]*(?:\.\d+)?)\s*%?$/u;

export function parseComparableTableNumber(text: string): number | null {
  const spark = parseInlineSparkline(text);
  if (spark) return spark.values.at(-1) ?? null;
  const trimmed = text.trim();
  if (trimmed === "") return null;
  const direct = Number(trimmed);
  if (Number.isFinite(direct)) return direct;
  const match = COMPARABLE_TABLE_NUMBER.exec(trimmed);
  if (!match?.[2]) return null;
  const lead = match[1] ?? "";
  const body = match[2].replaceAll(",", "").replaceAll(" ", "");
  if (lead !== "" && (body.startsWith("-") || body.startsWith("+"))) return null;
  const parsed = Number(`${lead}${body}`);
  return Number.isFinite(parsed) ? parsed : null;
}

export function chatChartHeading({ title, unit }: Pick<ChatChartSpec, "title" | "unit">, fallback = ""): string {
  const heading = title || fallback;
  if (!heading) return unit;
  if (!unit || heading.split(/[\s()[\]·]+/u).includes(unit)) return heading;
  return `${heading} · ${unit}`;
}

export function chatChartRowNote(spec: ChatChartSpec, index: number, forecastLabel: string): string {
  const notes = spec.markers?.filter((marker) => marker.row === index).map((marker) => marker.label) ?? [];
  if (spec.forecastAfter !== undefined && index > spec.forecastAfter) notes.unshift(forecastLabel);
  return notes.join(" · ");
}

export function chatChartReferences(spec: ChatChartSpec, format: (value: number) => string) {
  const { target, range } = spec;
  return {
    target: target ? [target.label, format(target.value)].filter(Boolean).join(" · ") : "",
    range: range ? [range.label, `${format(range.from)}–${format(range.to)}`].filter(Boolean).join(" · ") : "",
  };
}

export function chatChartReferenceText(spec: ChatChartSpec, format: (value: number) => string): string {
  const { target, range } = chatChartReferences(spec, format);
  return [target, range].filter(Boolean).join(" · ");
}

export const CHAT_CHART_MAX_SOURCE = 200_000;
export const CHAT_CHART_MAX_ROWS = 5_000;
export const CHAT_CHART_MAX_SERIES = 8;
export const CHAT_CHART_MAX_DAYS = 3_660;
export const CHAT_CHART_MAX_VIEWS = 8;

type ColumnKind = "label" | "number" | "optionalNumber" | "date";

type ColumnRule = Readonly<{ required: readonly ColumnKind[]; optional?: readonly ColumnKind[]; repeat?: ColumnKind }>;

const SERIES_RULE: ColumnRule = { required: ["label", "optionalNumber"], repeat: "optionalNumber" };

const COLUMN_RULES: Readonly<Record<ChatChartType, ColumnRule>> = {
  line: SERIES_RULE,
  area: SERIES_RULE,
  bar: SERIES_RULE,
  radar: SERIES_RULE,
  pie: { required: ["label", "number"] },
  funnel: { required: ["label", "number"] },
  scatter: { required: ["number", "number"], optional: ["label"] },
  heatmap: { required: ["date", "number"] },
  sankey: { required: ["label", "label", "number"] },
  gauge: { required: ["number"], optional: ["number"] },
  candlestick: { required: ["label", "number", "number", "number", "number"], optional: ["number"] },
  gantt: { required: ["label", "date", "date"], optional: ["label"] },
};

const MIN_ROWS: Readonly<Partial<Record<ChatChartType, number>>> = { radar: 3 };

const DATE_COLUMNS: Readonly<Partial<Record<ChatChartType, readonly number[]>>> = { heatmap: [0], gantt: [1, 2] };

const HEADERLESS_TYPES: ReadonlySet<ChatChartType> = new Set(["scatter", "heatmap", "sankey", "candlestick", "gantt"]);

const DAY_MS = 86_400_000;

const OPTION_LINE = /^(type|title|unit|stacked|horizontal|views|view|tabs|scenarios)\s*:\s*(.*)$/iu;
const UNKNOWN_OPTION_LINE = /^[a-z][\w -]*:[^,]*$/iu;
const TYPE_OPTION_VALUE = /^(\s*type\s*:\s*)\S+/iu;
const DATE_TEXT = /^\d{4}-\d{2}(-\d{2}(T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})?)?)?$/u;
const DATE_TIME_SPACE = /^(\d{4}-\d{2}-\d{2}) (?=\d)/u;
const NUMBER_SPACING = /[\s_]/gu;
const CURRENCY_PREFIX = /^([-+]?)[$€£¥]/u;
const PERCENT_SUFFIX = /%$/u;
const GROUPED_NUMBER = /^[-+]?\d{1,3}(,\d{3})+(\.\d+)?$/u;
const YEAR_NAME = /^(19|20)\d{2}$/u;
const MISSING_VALUE = /^(-|—|n\/?a|null|none)$/iu;

const CHAT_CHART_TYPE_ALIASES: ReadonlyMap<string, ChatChartType> = new Map([
  ["donut", "pie"],
  ["doughnut", "pie"],
]);

function isChatChartType(value: string): value is ChatChartType {
  return CHAT_CHART_TYPES.some((type) => type === value);
}

function chatChartTypeNamed(name: string): ChatChartType | undefined {
  const word = name.toLowerCase();
  return isChatChartType(word) ? word : CHAT_CHART_TYPE_ALIASES.get(word);
}

function fenceWord(language: string | undefined): string {
  return language?.trim().split(/\s+/u)[0]?.toLowerCase() ?? "";
}

export function chatChartFenceType(language: string | undefined): ChatChartType | undefined {
  return chatChartTypeNamed(fenceWord(language));
}

export function isChatChartLanguage(language: string | undefined): boolean {
  return fenceWord(language) === CHAT_CHART_LANGUAGE || chatChartFenceType(language) !== undefined;
}

export function chatChartSource(text: string, language: string | undefined): string {
  const fenceType = chatChartFenceType(language);
  return fenceType ? `type: ${fenceType}\n${text}` : text;
}

export function canonicalChatChartSource(source: string): string {
  const lines = source.split("\n");
  for (const [index, line] of lines.entries()) {
    const trimmed = line.trim();
    if (trimmed === "") continue;
    const match = OPTION_LINE.exec(trimmed);
    if (!match) {
      if (UNKNOWN_OPTION_LINE.test(trimmed)) continue;
      break;
    }
    if (match[1]?.toLowerCase() !== "type") continue;
    const alias = CHAT_CHART_TYPE_ALIASES.get(match[2]?.trim().toLowerCase() ?? "");
    if (alias) lines[index] = line.replace(TYPE_OPTION_VALUE, `$1${alias}`);
  }
  return lines.join("\n");
}

function isChatChartDate(value: string): boolean {
  return DATE_TEXT.test(value) && Number.isFinite(Date.parse(value));
}

function splitCsvLine(line: string): string[] | null {
  if (!line.includes('"')) return line.split(",").map((cell) => cell.trim());
  const cells: string[] = [];
  let cell = "";
  let quoted = false;
  let wasQuoted = false;
  for (let index = 0; index < line.length; index += 1) {
    const char = line.charAt(index);
    if (quoted) {
      if (char === '"' && line[index + 1] === '"') {
        cell += '"';
        index += 1;
      } else if (char === '"') {
        quoted = false;
      } else {
        cell += char;
      }
    } else if (char === '"' && cell.trim() === "" && !wasQuoted) {
      quoted = true;
      wasQuoted = true;
      cell = "";
    } else if (char === ",") {
      cells.push(wasQuoted ? cell : cell.trim());
      cell = "";
      wasQuoted = false;
    } else if (!wasQuoted) {
      cell += char;
    } else if (char.trim() !== "") {
      return null;
    }
  }
  if (quoted) return null;
  cells.push(wasQuoted ? cell : cell.trim());
  return cells;
}

export function normalizeChatChartDate(text: string): string | undefined {
  const date = text.replace(DATE_TIME_SPACE, "$1T");
  return isChatChartDate(date) ? date : undefined;
}

function numberText(text: string): string | undefined {
  const plain = text.replace(NUMBER_SPACING, "").replace(CURRENCY_PREFIX, "$1").replace(PERCENT_SUFFIX, "");
  if (!plain.includes(",")) return plain;
  return GROUPED_NUMBER.test(plain) ? plain.replaceAll(",", "") : undefined;
}

function parseNumber(text: string): number | null | undefined {
  if (text === "") return null;
  const direct = Number(text);
  if (Number.isFinite(direct)) return text.trim() === "" ? undefined : direct;
  if (MISSING_VALUE.test(text)) return null;
  const plain = numberText(text);
  if (plain === undefined || plain === "") return undefined;
  const value = Number(plain);
  return Number.isFinite(value) ? value : undefined;
}

function daySpan(rows: readonly ChatChartRow[], columns: readonly number[]): number {
  const times = rows.flatMap((row) => columns.map((index) => Date.parse(String(row[index]))));
  return (Math.max(...times) - Math.min(...times)) / DAY_MS;
}

function hasFlowCycle(rows: readonly ChatChartRow[]): boolean {
  const targets = new Map<ChatChartCell | undefined, (ChatChartCell | undefined)[]>();
  const incoming = new Map<ChatChartCell | undefined, number>();
  for (const [source, target, value] of rows) {
    if (source === target || !isNumber(value) || value <= 0) continue;
    targets.set(source, [...(targets.get(source) ?? []), target]);
    incoming.set(source, incoming.get(source) ?? 0);
    incoming.set(target, (incoming.get(target) ?? 0) + 1);
  }
  const ready = [...incoming].flatMap(([node, count]) => (count === 0 ? [node] : []));
  for (const node of ready) {
    for (const target of targets.get(node) ?? []) {
      const left = (incoming.get(target) ?? 0) - 1;
      incoming.set(target, left);
      if (left === 0) ready.push(target);
    }
  }
  return ready.length < incoming.size;
}

function columnKinds(rule: ColumnRule, count: number): ColumnKind[] | null {
  const required = rule.required.length;
  const optional = rule.optional?.length ?? 0;
  if (count < required) return null;
  if (rule.repeat) {
    if (count - 1 > CHAT_CHART_MAX_SERIES) return null;
    return Array.from({ length: count }, (_, index) => rule.required[index] ?? rule.repeat ?? "label");
  }
  if (count > required + optional) return null;
  return [...rule.required, ...(rule.optional ?? [])].slice(0, count);
}

function parseCell(text: string, kind: ColumnKind): ChatChartCell | undefined {
  switch (kind) {
    case "label":
      return text === "" ? undefined : text;
    case "date":
      return normalizeChatChartDate(text);
    case "number": {
      const value = parseNumber(text);
      return value === null ? undefined : value;
    }
    case "optionalNumber":
      return parseNumber(text);
  }
}

function withoutGaugeLabel(table: readonly (readonly string[])[], options: Options): readonly (readonly string[])[] {
  const row = table[1];
  if (table.length !== 2 || !row || row.length < 2 || parseNumber(row[0] ?? "") !== undefined) return table;
  const label = row[0] ?? "";
  if (options.title === "") options.title = label;
  const [header = [], ...body] = table.map((cells) => cells.slice(1));
  return [[label, ...header.slice(1)], ...body];
}

function isDataRow(cells: readonly string[], kinds: readonly ColumnKind[]): boolean {
  return kinds.every((kind, index) => parseCell(cells[index] ?? "", kind) !== undefined);
}

function areMeasurements(cells: readonly string[]): boolean {
  return cells.every((cell) => isNumber(parseNumber(cell))) && !cells.every((cell) => YEAR_NAME.test(cell));
}

function splitHeader(
  table: readonly (readonly string[])[],
  type: ChatChartType,
): { header: readonly string[]; body: readonly (readonly string[])[] } | null {
  const first = table[0];
  if (!first) return null;
  const kinds = columnKinds(COLUMN_RULES[type], first.length);
  const headerless = HEADERLESS_TYPES.has(type) || (kinds?.[0] === "label" && areMeasurements(first.slice(1)));
  if (kinds && headerless && isDataRow(first, kinds)) {
    return { header: first.map(() => ""), body: table };
  }
  if (first.some((name) => name === "")) return null;
  return { header: first, body: table.slice(1) };
}

type Options = {
  type: ChatChartType | undefined;
  title: string;
  unit: string;
  stacked: boolean;
  horizontal: boolean;
  views: boolean;
  viewOrder: readonly string[];
};

function parseChartRows(
  body: readonly (readonly string[])[],
  header: readonly string[],
  kinds: readonly ColumnKind[],
  type: ChatChartType,
): ChatChartRow[] | null {
  if (body.length === 0 || body.length > CHAT_CHART_MAX_ROWS) return null;
  if (body.length < (MIN_ROWS[type] ?? 1)) return null;
  if (type === "gauge" && body.length !== 1) return null;
  const rows: ChatChartRow[] = [];
  for (const cells of body) {
    if (cells.length !== header.length) return null;
    const row: ChatChartCell[] = [];
    for (const [index, kind] of kinds.entries()) {
      const cell = parseCell(cells[index] ?? "", kind);
      if (cell === undefined) return null;
      row.push(cell);
    }
    rows.push(row);
  }
  const dateColumns = DATE_COLUMNS[type];
  if (dateColumns && daySpan(rows, dateColumns) > CHAT_CHART_MAX_DAYS) return null;
  if (type === "sankey" && hasFlowCycle(rows)) return null;
  return rows;
}

function parseViewsOption(value: string): { enabled: boolean; order: string[] } {
  const trimmed = value.trim();
  if (TRUE_VALUE.test(trimmed)) return { enabled: true, order: [] };
  const names = trimmed
    .split("|")
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
  return names.length > 0
    ? { enabled: true, order: names.slice(0, CHAT_CHART_MAX_VIEWS) }
    : { enabled: false, order: [] };
}

function splitViews(
  parsedLines: readonly (readonly string[])[],
  type: ChatChartType,
  order: readonly string[],
): { viewColumn: string; header: readonly string[]; views: ChatChartView[] } | null {
  if (parsedLines.length < 2) return null;
  const first = parsedLines[0];
  if (!first || first.length < 2) return null;
  const viewColumn = first[0]?.trim() ?? "";
  const header = first.slice(1);
  if (header.some((name) => name === "")) return null;
  const kinds = columnKinds(COLUMN_RULES[type], header.length);
  if (!kinds) return null;
  const grouped = new Map<string, (readonly string[])[]>();
  for (const line of parsedLines.slice(1)) {
    const label = line[0]?.trim() ?? "";
    if (!label || line.length !== first.length) return null;
    const list = grouped.get(label);
    if (list) list.push(line.slice(1));
    else {
      if (grouped.size >= CHAT_CHART_MAX_VIEWS) return null;
      grouped.set(label, [line.slice(1)]);
    }
  }
  if (grouped.size === 0) return null;
  const labels =
    order.length > 0
      ? [...order.filter((name) => grouped.has(name)), ...[...grouped.keys()].filter((name) => !order.includes(name))]
      : [...grouped.keys()];
  const views: ChatChartView[] = [];
  for (const label of labels) {
    const body = grouped.get(label);
    if (!body) continue;
    const rows = parseChartRows(body, header, kinds, type);
    if (!rows) return null;
    views.push({ label, rows });
  }
  return views.length > 0 ? { viewColumn, header, views } : null;
}

function isTrailingOptionLine(line: string): boolean {
  return !line.includes(",") && (OPTION_LINE.test(line) || UNKNOWN_OPTION_LINE.test(line));
}

export function chatChartSyncGroup(source: string): string | undefined {
  if (source.length > CHAT_CHART_MAX_SOURCE) return undefined;
  const lines = source
    .split(/\r?\n/u)
    .map((line) => line.trim())
    .filter((line) => line !== "");
  const optionLines: string[] = [];
  let start = 0;
  for (; start < lines.length; start += 1) {
    const line = lines[start] ?? "";
    if (!OPTION_LINE.test(line) && !UNKNOWN_OPTION_LINE.test(line)) break;
    optionLines.push(line);
  }
  let end = lines.length;
  while (end > start + 1) {
    const line = lines[end - 1] ?? "";
    if (!isTrailingOptionLine(line)) break;
    end -= 1;
  }
  for (const line of lines.slice(end)) optionLines.push(line);
  return chatChartSyncOption(optionLines);
}

export function parseChatChart(source: string, language?: string): ChatChartSpec | null {
  if (source.length > CHAT_CHART_MAX_SOURCE) return null;
  const lines = source
    .split(/\r?\n/u)
    .map((line) => line.trim())
    .filter((line) => line !== "");
  const options: Options = {
    type: chatChartFenceType(language),
    title: "",
    unit: "",
    stacked: false,
    horizontal: false,
    views: false,
    viewOrder: [],
  };
  let start = 0;
  const optionLines: string[] = [];
  const applyOptionLine = (line: string): boolean | "invalid" => {
    const match = OPTION_LINE.exec(line);
    if (!match) {
      if (UNKNOWN_OPTION_LINE.test(line)) {
        optionLines.push(line);
        return true;
      }
      return false;
    }
    optionLines.push(line);
    const key = match[1]?.toLowerCase();
    const value = match[2]?.trim() ?? "";
    if (key === "type") {
      const type = chatChartTypeNamed(value);
      if (!type) return "invalid";
      options.type = type;
    } else if (key === "title") options.title = value;
    else if (key === "unit") options.unit = value;
    else if (key === "stacked") options.stacked = TRUE_VALUE.test(value);
    else if (key === "horizontal") options.horizontal = TRUE_VALUE.test(value);
    else if (key === "views" || key === "view" || key === "tabs" || key === "scenarios") {
      const parsed = parseViewsOption(value);
      options.views = parsed.enabled;
      options.viewOrder = parsed.order;
    }
    return true;
  };
  for (; start < lines.length; start += 1) {
    const line = lines[start] ?? "";
    const applied = applyOptionLine(line);
    if (applied === "invalid") return null;
    if (!applied) break;
  }
  let end = lines.length;
  while (end > start + 1) {
    const line = lines[end - 1] ?? "";
    if (!isTrailingOptionLine(line)) break;
    end -= 1;
  }
  for (const line of lines.slice(end)) {
    const applied = applyOptionLine(line);
    if (applied === "invalid") return null;
  }
  const type = options.type ?? (options.views ? "bar" : undefined);
  if (!type) return null;
  if (end - start - 1 > CHAT_CHART_MAX_ROWS) return null;
  const parsedLines: (readonly string[])[] = [];
  for (const line of lines.slice(start, end)) {
    const cells = splitCsvLine(line);
    if (!cells) return null;
    parsedLines.push(cells);
  }
  if (options.views) {
    const sliced = splitViews(parsedLines, type, options.viewOrder);
    if (!sliced) return null;
    const enrichedViews = sliced.views.map((view) => {
      const presentation = chatChartPresentation(optionLines, {
        type,
        rows: view.rows,
        stacked: options.stacked,
        horizontal: options.horizontal,
      });
      return {
        ...view,
        ...(presentation.plot ? { plot: presentation.plot } : {}),
        ...(presentation.markers ? { markers: presentation.markers } : {}),
        ...(presentation.forecastAfter !== undefined ? { forecastAfter: presentation.forecastAfter } : {}),
      };
    });
    const primary = enrichedViews[0];
    if (!primary) return null;
    return {
      type,
      title: options.title,
      unit: options.unit,
      stacked: options.stacked,
      horizontal: options.horizontal,
      columns: sliced.header,
      rows: primary.rows,
      ...(enrichedViews.length > 1
        ? { ...(sliced.viewColumn ? { viewColumn: sliced.viewColumn } : {}), views: enrichedViews }
        : {}),
      ...chatChartPresentation(optionLines, {
        type,
        rows: primary.rows,
        stacked: options.stacked,
        horizontal: options.horizontal,
      }),
    };
  }
  const table = type === "gauge" ? withoutGaugeLabel(parsedLines, options) : parsedLines;
  const split = splitHeader(table, type);
  if (!split) return null;
  const { header, body } = split;
  const kinds = columnKinds(COLUMN_RULES[type], header.length);
  if (!kinds) return null;
  const rows = parseChartRows(body, header, kinds, type);
  if (!rows) return null;
  return {
    type,
    title: options.title,
    unit: options.unit,
    stacked: options.stacked,
    horizontal: options.horizontal,
    columns: header,
    rows,
    ...chatChartPresentation(optionLines, {
      type,
      rows,
      stacked: options.stacked,
      horizontal: options.horizontal,
    }),
  };
}

export function parseStreamingChatChart(source: string, language?: string): ChatChartSpec | null {
  if (source.endsWith("\n")) return parseChatChart(source, language);
  const lastBreak = source.lastIndexOf("\n");
  if (lastBreak < 0) return null;
  return parseChatChart(source.slice(0, lastBreak), language);
}
