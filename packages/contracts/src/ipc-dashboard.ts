import {
  type ChatChartSpec,
  type ChatChartType,
  canonicalChatChartSource,
  chatChartHeading,
  parseChatChart,
} from "./chat-chart";
import {
  decodeBoundedText,
  decodeExactRecord,
  decodeFinite,
  decodeIdentifier,
  decodeOneOf,
  invalid,
} from "./ipc-decoding";
import { isBoolean, isDynamicRecord, isNumber, isString } from "./runtime-values";

export const DASHBOARD_LIMITS = {
  cards: 60,
  title: 80,
  request: 240,
  chartSource: 20_000,
  text: 2_000,
  statValue: 40,
  statCaption: 120,
  statChange: 40,
  trendPoints: 60,
  trendUnit: 12,
  trendDecimals: 8,
  numberItems: 4,
  numberLabel: 40,
  columns: 4,
  rows: 4,
  refreshCommand: 4_000,
  refreshMinSeconds: 10,
  refreshMaxSeconds: 86_400,
  buttons: 3,
  buttonLabel: 32,
  buttonMessage: 1_000,
  tabs: 40,
  tabName: 60,
} as const;

export const DASHBOARD_REFRESH_FAILURES = ["exit", "timeout", "output", "start"] as const;

export type DashboardRefreshFailure = (typeof DASHBOARD_REFRESH_FAILURES)[number];

export interface DashboardRefreshPlan {
  command: string;
  everySeconds: number;
}

export interface DashboardCardRefresh {
  everySeconds: number;
  command?: string;
  failure?: DashboardRefreshFailure;
}

export const DASHBOARD_CHANGE_DIRECTIONS = ["up", "down", "flat"] as const;
export const DASHBOARD_CHANGE_TONES = ["good", "bad", "neutral"] as const;
export const DASHBOARD_PROGRESS_SHAPES = ["bar", "ring"] as const;
export const DASHBOARD_SPARKLINE_VARIANTS = ["area", "line", "bar"] as const;

export type DashboardChangeDirection = (typeof DASHBOARD_CHANGE_DIRECTIONS)[number];
export type DashboardChangeTone = (typeof DASHBOARD_CHANGE_TONES)[number];
export type DashboardProgressShape = (typeof DASHBOARD_PROGRESS_SHAPES)[number];

export interface DashboardStatChange {
  text: string;
  direction: DashboardChangeDirection;
  tone: DashboardChangeTone;
}

export interface DashboardStatProgress {
  value: number;
  max: number;
  shape: DashboardProgressShape;
}

export interface DashboardNumberItem {
  value: string;
  label: string;
}

export interface DashboardSparkline {
  labels?: string[];
  variant?: (typeof DASHBOARD_SPARKLINE_VARIANTS)[number];
  unit?: string;
  decimals?: number;
}

export interface DashboardStatBody {
  kind: "stat";
  value: string;
  caption?: string;
  change?: DashboardStatChange;
  trend?: number[];
  sparkline?: DashboardSparkline;
  progress?: DashboardStatProgress;
}

export interface DashboardNumbersBody {
  kind: "numbers";
  items: DashboardNumberItem[];
}

export type DashboardCardBody =
  | { kind: "chart"; source: string }
  | DashboardStatBody
  | DashboardNumbersBody
  | { kind: "text"; text: string };

export const DASHBOARD_BUTTON_PLACES = ["top", "side", "bottom"] as const;

export type DashboardButtonPlace = (typeof DASHBOARD_BUTTON_PLACES)[number];

export interface DashboardCardButton {
  label: string;
  message: string;
  place: DashboardButtonPlace;
  primary?: true;
}

export interface DashboardCardTab {
  id: string;
  name: string;
}

export interface DashboardCard {
  id: string;
  agentId: string;
  title: string;
  body: DashboardCardBody;
  cols: number;
  rows: number;
  request?: string;
  buttons?: DashboardCardButton[];
  refresh?: DashboardCardRefresh;
  tabId?: string;
  updatedAt: string;
}

export interface DashboardSnapshot {
  revision: number;
  cards: DashboardCard[];
  tabs?: DashboardCardTab[];
}

export interface DashboardWindowTarget {
  serverId: string;
}

export interface DashboardRefreshRequest {
  cardId: string;
}

export interface DashboardRefreshResult {
  ok: boolean;
  card?: DashboardCard;
}

export type DashboardCardAction =
  | { type: "move"; cardId: string; beforeCardId: string | null }
  | { type: "resize"; cardId: string; cols: number; rows: number }
  | { type: "remove"; cardId: string };

export type DashboardTabAction =
  | { type: "place"; cardId: string; tabId: string | null }
  | { type: "add-tab"; tabId: string; name: string }
  | { type: "rename-tab"; tabId: string; name: string }
  | { type: "move-tab"; tabId: string; beforeTabId: string | null }
  | { type: "remove-tab"; tabId: string };

export type DashboardAction = DashboardCardAction | DashboardTabAction;

export interface DashboardCardDraft {
  id: string;
  agentId: string;
  title: string;
  body: DashboardCardBody;
  cols?: number;
  rows?: number;
  request?: string;
  buttons?: DashboardCardButton[];
  refresh?: DashboardRefreshPlan;
  beforeCardId?: string | null;
  tab?: DashboardCardTab | null;
}

export interface DashboardCardPatch {
  title?: string;
  body?: DashboardCardBody;
  request?: string;
  buttons?: DashboardCardButton[];
  refresh?: DashboardRefreshPlan | null;
  tab?: DashboardCardTab | null;
}

export type DashboardRefreshChange =
  | { type: "refreshed"; cardId: string; command: string; body: DashboardCardBody }
  | { type: "refresh-failed"; cardId: string; command: string; failure: DashboardRefreshFailure };

export type DashboardChange =
  | DashboardAction
  | DashboardRefreshChange
  | { type: "add"; card: DashboardCardDraft }
  | { type: "update"; cardId: string; patch: DashboardCardPatch };

export type DashboardRefusalReason =
  | "card-limit"
  | "unknown-card"
  | "size"
  | "chart"
  | "content"
  | "taken-id"
  | "refresh"
  | "tab-limit"
  | "unknown-tab";

export class DashboardRefusal extends Error {
  readonly reason: DashboardRefusalReason;

  constructor(reason: DashboardRefusalReason) {
    super(`Dashboard change refused: ${reason}.`);
    this.name = "DashboardRefusal";
    this.reason = reason;
  }
}

export const EMPTY_DASHBOARD: DashboardSnapshot = { revision: 0, cards: [] };

export const DASHBOARD_SIZES = [
  { name: "small", cols: 1, rows: 1 },
  { name: "wide", cols: 2, rows: 1 },
  { name: "tall", cols: 1, rows: 2 },
  { name: "large", cols: 2, rows: 2 },
  { name: "largeTall", cols: 2, rows: 3 },
  { name: "full", cols: 4, rows: 2 },
  { name: "largeExtraTall", cols: 2, rows: 4 },
  { name: "fullTall", cols: 4, rows: 3 },
  { name: "fullExtraTall", cols: 4, rows: 4 },
] as const;

export type DashboardSizeName = (typeof DASHBOARD_SIZES)[number]["name"];

function refuse(reason: DashboardRefusalReason): never {
  throw new DashboardRefusal(reason);
}

export function dashboardChartSource(text: string): string {
  const fenced = /^\s*```chart[^\n]*\n([\s\S]*?)\n?```\s*$/u.exec(text);
  return fenced?.[1] ?? text;
}

type ChartBody = Extract<DashboardCardBody, { kind: "chart" }>;

interface ParsedChart {
  source: string;
  spec: ChatChartSpec | null;
  titled?: { title: string; spec: ChatChartSpec };
}

const parsedCharts = new WeakMap<ChartBody, ParsedChart>();

function parsedChart(body: DashboardCardBody): ParsedChart | null {
  if (body.kind !== "chart") return null;
  const { source } = body;
  const cached = parsedCharts.get(body);
  if (cached && cached.source === source) return cached;
  const parsed = { source, spec: parseChatChart(source) };
  parsedCharts.set(body, parsed);
  return parsed;
}

export function dashboardChartType(body: DashboardCardBody): ChatChartType | null {
  return parsedChart(body)?.spec?.type ?? null;
}

export function dashboardCardChart(card: DashboardCard): ChatChartSpec | null {
  const parsed = parsedChart(card.body);
  const spec = parsed?.spec;
  if (!parsed || !spec) return null;
  if (parsed.titled?.title !== card.title)
    parsed.titled = {
      title: card.title,
      spec: { ...spec, title: chatChartHeading({ title: card.title, unit: spec.unit }) },
    };
  return parsed.titled.spec;
}

export function dashboardProgressShare(progress: DashboardStatProgress): number {
  return Math.min(1, Math.max(0, progress.value / progress.max));
}

export function dashboardTrendValue(
  value: number,
  sparkline: DashboardSparkline | undefined,
  format: (value: number, options?: Intl.NumberFormatOptions) => string,
): string {
  const decimals = sparkline?.decimals;
  const options =
    decimals === undefined
      ? { maximumSignificantDigits: 15 }
      : { minimumFractionDigits: decimals, maximumFractionDigits: decimals };
  const unit = sparkline?.unit;
  if (!unit) return format(value, options);
  if (/^\p{Sc}$/u.test(unit)) return `${value < 0 ? "−" : ""}${unit}${format(Math.abs(value), options)}`;
  return `${format(value, options)}${/^[%‰°]/u.test(unit) ? "" : " "}${unit}`;
}

export function dashboardTrendReading(
  stat: DashboardStatBody,
  selected: number | null,
  format: (value: number, options?: Intl.NumberFormatOptions) => string,
): { value: string; label: string | undefined; historical: boolean } {
  const count = stat.trend?.length ?? 0;
  const index = selected ?? count - 1;
  const amount = selected === null ? undefined : stat.trend?.[selected];
  return {
    value: amount === undefined ? stat.value : dashboardTrendValue(amount, stat.sparkline, format),
    label:
      stat.sparkline?.labels?.[index] ??
      (selected !== null && count > 0 ? `${format(index + 1)} / ${format(count)}` : undefined),
    historical: selected !== null && selected !== count - 1,
  };
}

export function dashboardTrendPoints(
  values: readonly number[],
  width: number,
  height: number,
): readonly { x: number; y: number }[] {
  const low = Math.min(...values);
  const high = Math.max(...values);
  const step = values.length > 1 ? width / (values.length - 1) : 0;
  return values.map((value, index) => ({
    x: index * step,
    y: high === low ? height / 2 : height - ((value - low) / (high - low)) * height,
  }));
}

function chartFits(type: ChatChartType, cols: number, rows: number): boolean {
  switch (type) {
    case "pie":
    case "funnel":
      return cols >= 2 && rows >= 2;
    case "radar":
      return cols >= 2 && rows >= 3;
    case "heatmap":
      return rows >= 3 || (cols === 1 && rows >= 2);
    case "gantt":
      return cols >= 2 && rows >= 4;
    default:
      return rows >= 2;
  }
}

function inGrid(cols: number, rows: number): boolean {
  return (
    Number.isSafeInteger(cols) &&
    Number.isSafeInteger(rows) &&
    cols >= 1 &&
    rows >= 1 &&
    cols <= DASHBOARD_LIMITS.columns &&
    rows <= DASHBOARD_LIMITS.rows
  );
}

export function dashboardSizeFits(body: DashboardCardBody, cols: number, rows: number): boolean {
  if (!inGrid(cols, rows)) return false;
  if (body.kind === "numbers") return cols >= 2 || rows >= 2;
  const type = dashboardChartType(body);
  return type === null ? true : chartFits(type, cols, rows);
}

function gridSizesFrom(cols: number, rows: number, wideFirst: boolean): DashboardGridSize[] {
  const sizes: DashboardGridSize[] = [];
  for (let width = Math.max(1, cols); width <= DASHBOARD_LIMITS.columns; width += 1) {
    for (let height = Math.max(1, rows); height <= DASHBOARD_LIMITS.rows; height += 1) {
      sizes.push({ cols: width, rows: height });
    }
  }
  return wideFirst ? sizes.sort((left, right) => left.rows - right.rows || left.cols - right.cols) : sizes;
}

export function dashboardNearestSize(body: DashboardCardBody, cols: number, rows: number): DashboardGridSize | null {
  return (
    gridSizesFrom(cols, rows, body.kind === "numbers").find((size) => dashboardSizeFits(body, size.cols, size.rows)) ??
    null
  );
}

export interface DashboardGridSize {
  cols: number;
  rows: number;
}

const STAT_SIZE: DashboardGridSize = { cols: 1, rows: 1 };
const WIDE_SIZE: DashboardGridSize = { cols: 2, rows: 1 };
const CHART_SIZE: DashboardGridSize = { cols: 2, rows: 2 };

function defaultSize(body: DashboardCardBody): DashboardGridSize {
  switch (body.kind) {
    case "stat":
      return body.trend && !body.sparkline ? WIDE_SIZE : STAT_SIZE;
    case "numbers":
    case "text":
      return WIDE_SIZE;
    case "chart":
      return dashboardNearestSize(body, CHART_SIZE.cols, CHART_SIZE.rows) ?? CHART_SIZE;
  }
}

function cleanText(value: string, limit: number): string {
  const trimmed = value.trim();
  if (trimmed.length === 0 || trimmed.length > limit) refuse("content");
  return trimmed;
}

function cleanChange(change: DashboardStatChange): DashboardStatChange {
  return {
    text: cleanText(change.text, DASHBOARD_LIMITS.statChange),
    direction: change.direction,
    tone: change.tone,
  };
}

function cleanTrend(trend: readonly number[]): number[] {
  if (trend.length < 2 || trend.length > DASHBOARD_LIMITS.trendPoints || !trend.every(Number.isFinite))
    refuse("content");
  return [...trend];
}

function cleanProgress(progress: DashboardStatProgress): DashboardStatProgress {
  if (!Number.isFinite(progress.value) || !Number.isFinite(progress.max) || progress.value < 0 || progress.max <= 0)
    refuse("content");
  return { value: progress.value, max: progress.max, shape: progress.shape };
}

function cleanStat(body: DashboardStatBody): DashboardStatBody {
  if (body.trend && body.progress) refuse("content");
  const stat: DashboardStatBody = { kind: "stat", value: cleanText(body.value, DASHBOARD_LIMITS.statValue) };
  const caption = body.caption?.trim();
  if (caption && caption.length > DASHBOARD_LIMITS.statCaption) refuse("content");
  if (caption) stat.caption = caption;
  if (body.change) stat.change = cleanChange(body.change);
  if (body.trend) stat.trend = cleanTrend(body.trend);
  if (body.sparkline) {
    try {
      stat.sparkline = decodeSparkline(body.sparkline, stat.trend);
    } catch {
      refuse("content");
    }
  }
  if (body.progress) stat.progress = cleanProgress(body.progress);
  return stat;
}

function cleanNumbers(body: DashboardNumbersBody): DashboardNumbersBody {
  if (body.items.length < 2 || body.items.length > DASHBOARD_LIMITS.numberItems) refuse("content");
  return {
    kind: "numbers",
    items: body.items.map((item) => ({
      value: cleanText(item.value, DASHBOARD_LIMITS.statValue),
      label: cleanText(item.label, DASHBOARD_LIMITS.numberLabel),
    })),
  };
}

function cleanBody(body: DashboardCardBody): DashboardCardBody {
  switch (body.kind) {
    case "chart": {
      const source = canonicalChatChartSource(body.source.trim());
      if (source.length === 0 || source.length > DASHBOARD_LIMITS.chartSource) refuse("chart");
      const chart: ChartBody = { kind: "chart", source };
      if (!parsedChart(chart)?.spec) refuse("chart");
      return chart;
    }
    case "stat":
      return cleanStat(body);
    case "numbers":
      return cleanNumbers(body);
    case "text":
      return { kind: "text", text: cleanText(body.text, DASHBOARD_LIMITS.text) };
  }
}

function cleanRequest(request: string | undefined): string | undefined {
  const trimmed = request?.trim();
  if (!trimmed) return undefined;
  return trimmed.length > DASHBOARD_LIMITS.request ? trimmed.slice(0, DASHBOARD_LIMITS.request) : trimmed;
}

function cleanButtons(buttons: readonly DashboardCardButton[] | undefined): DashboardCardButton[] | undefined {
  if (!buttons || buttons.length === 0) return undefined;
  if (buttons.length > DASHBOARD_LIMITS.buttons) refuse("content");
  const cleaned = buttons.map(
    (button): DashboardCardButton => ({
      label: cleanText(button.label.replace(/\s+/gu, " "), DASHBOARD_LIMITS.buttonLabel),
      message: cleanText(button.message, DASHBOARD_LIMITS.buttonMessage),
      place: button.place,
      ...(button.primary ? { primary: true } : {}),
    }),
  );
  if (new Set(cleaned.map((button) => button.label)).size !== cleaned.length) refuse("content");
  return cleaned;
}

function cleanRefresh(plan: DashboardRefreshPlan): DashboardCardRefresh {
  const command = plan.command.trim();
  if (command.length === 0 || command.length > DASHBOARD_LIMITS.refreshCommand) refuse("refresh");
  if (
    !Number.isSafeInteger(plan.everySeconds) ||
    plan.everySeconds < DASHBOARD_LIMITS.refreshMinSeconds ||
    plan.everySeconds > DASHBOARD_LIMITS.refreshMaxSeconds
  )
    refuse("refresh");
  return { command, everySeconds: plan.everySeconds };
}

function patchedRefresh(card: DashboardCard, plan: DashboardRefreshPlan | null | undefined) {
  if (plan === undefined) return card.refresh;
  if (plan === null) return undefined;
  const next = cleanRefresh(plan);
  const current = card.refresh;
  return current && current.command === next.command && current.everySeconds === next.everySeconds ? current : next;
}

function sameBody(left: DashboardCardBody, right: DashboardCardBody): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

function refreshTarget(snapshot: DashboardSnapshot, change: DashboardRefreshChange): DashboardCard | null {
  const card = snapshot.cards.find((candidate) => candidate.id === change.cardId);
  return card?.refresh?.command === change.command ? card : null;
}

function requireCard(snapshot: DashboardSnapshot, cardId: string): DashboardCard {
  return snapshot.cards.find((card) => card.id === cardId) ?? refuse("unknown-card");
}

function placed(cards: readonly DashboardCard[], card: DashboardCard, beforeCardId: string | null): DashboardCard[] {
  const rest = cards.filter((candidate) => candidate.id !== card.id);
  const at = beforeCardId === null ? -1 : rest.findIndex((candidate) => candidate.id === beforeCardId);
  return at < 0 ? [...rest, card] : [...rest.slice(0, at), card, ...rest.slice(at)];
}

function withCard(snapshot: DashboardSnapshot, card: DashboardCard): DashboardCard[] {
  return snapshot.cards.map((candidate) => (candidate.id === card.id ? card : candidate));
}

function withContents(
  revision: number,
  cards: DashboardCard[],
  tabs: DashboardCardTab[] | undefined,
): DashboardSnapshot {
  return tabs === undefined ? { revision, cards } : { revision, cards, tabs };
}

function requireTab(tabs: readonly DashboardCardTab[], tabId: string): DashboardCardTab {
  return tabs.find((tab) => tab.id === tabId) ?? refuse("unknown-tab");
}

function namedTab(tabs: readonly DashboardCardTab[], wanted: DashboardCardTab | null | undefined) {
  if (!wanted) return wanted;
  const name = wanted.name.trim().toLowerCase();
  return (
    tabs.find((tab) => tab.id === wanted.id) ?? tabs.find((tab) => tab.name.trim().toLowerCase() === name) ?? wanted
  );
}

function tabsWith(tabs: DashboardCardTab[], wanted: DashboardCardTab): DashboardCardTab[] {
  if (tabs.some((tab) => tab.id === wanted.id)) return tabs;
  if (tabs.length >= DASHBOARD_LIMITS.tabs) refuse("tab-limit");
  return [...tabs, { id: wanted.id, name: cleanText(wanted.name, DASHBOARD_LIMITS.tabName) }];
}

function inTab(card: DashboardCard, tabId: string | undefined): DashboardCard {
  const { tabId: _tabId, ...rest } = card;
  return tabId === undefined ? rest : { ...rest, tabId };
}

function movedTabs(tabs: DashboardCardTab[], tabId: string, beforeTabId: string | null): DashboardCardTab[] {
  const tab = requireTab(tabs, tabId);
  if (beforeTabId !== null) requireTab(tabs, beforeTabId);
  if (beforeTabId === tabId) return tabs;
  const rest = tabs.filter((candidate) => candidate.id !== tabId);
  const at = beforeTabId === null ? rest.length : rest.findIndex((candidate) => candidate.id === beforeTabId);
  const next = [...rest.slice(0, at), tab, ...rest.slice(at)];
  return next.every((candidate, index) => candidate.id === tabs[index]?.id) ? tabs : next;
}

function applyTabAction(current: DashboardSnapshot, action: DashboardTabAction): DashboardSnapshot {
  const revision = current.revision + 1;
  const tabs = current.tabs ?? [];
  switch (action.type) {
    case "place": {
      const card = requireCard(current, action.cardId);
      const tabId = action.tabId === null ? undefined : requireTab(tabs, action.tabId).id;
      if (card.tabId === tabId) return current;
      return withContents(revision, placed(current.cards, inTab(card, tabId), null), tabs);
    }
    case "add-tab": {
      if (tabs.some((tab) => tab.id === action.tabId)) refuse("taken-id");
      return withContents(revision, current.cards, tabsWith(tabs, { id: action.tabId, name: action.name }));
    }
    case "rename-tab": {
      const tab = requireTab(tabs, action.tabId);
      const name = cleanText(action.name, DASHBOARD_LIMITS.tabName);
      if (tab.name === name) return current;
      return withContents(
        revision,
        current.cards,
        tabs.map((candidate) => (candidate === tab ? { id: tab.id, name } : candidate)),
      );
    }
    case "move-tab": {
      const next = movedTabs(tabs, action.tabId, action.beforeTabId);
      return next === tabs ? current : withContents(revision, current.cards, next);
    }
    case "remove-tab": {
      requireTab(tabs, action.tabId);
      return withContents(
        revision,
        current.cards.map((card) => (card.tabId === action.tabId ? inTab(card, undefined) : card)),
        tabs.filter((tab) => tab.id !== action.tabId),
      );
    }
  }
}

function patchesOnlyTab(patch: DashboardCardPatch): boolean {
  return patch.tab !== undefined && Object.keys(patch).length === 1;
}

export function applyDashboardChange(
  current: DashboardSnapshot,
  change: DashboardChange,
  now: string,
): DashboardSnapshot {
  const revision = current.revision + 1;
  const withCards = (cards: DashboardCard[]) => withContents(revision, cards, current.tabs);
  switch (change.type) {
    case "add": {
      if (current.cards.length >= DASHBOARD_LIMITS.cards) refuse("card-limit");
      if (current.cards.some((card) => card.id === change.card.id)) refuse("taken-id");
      if (change.card.beforeCardId) requireCard(current, change.card.beforeCardId);
      const body = cleanBody(change.card.body);
      const wanted = defaultSize(body);
      const cols = change.card.cols ?? wanted.cols;
      const rows = change.card.rows ?? wanted.rows;
      const size =
        change.card.cols === undefined && change.card.rows === undefined
          ? wanted
          : dashboardSizeFits(body, cols, rows)
            ? { cols, rows }
            : refuse("size");
      const request = cleanRequest(change.card.request);
      const buttons = cleanButtons(change.card.buttons);
      const refresh = change.card.refresh ? cleanRefresh(change.card.refresh) : undefined;
      const tab = namedTab(current.tabs ?? [], change.card.tab);
      const card: DashboardCard = {
        id: change.card.id,
        agentId: change.card.agentId,
        title: cleanText(change.card.title, DASHBOARD_LIMITS.title),
        body,
        ...size,
        ...(request ? { request } : {}),
        ...(buttons ? { buttons } : {}),
        ...(refresh ? { refresh } : {}),
        ...(tab ? { tabId: tab.id } : {}),
        updatedAt: now,
      };
      return withContents(
        revision,
        placed(current.cards, card, change.card.beforeCardId ?? null),
        tab ? tabsWith(current.tabs ?? [], tab) : current.tabs,
      );
    }
    case "update": {
      const card = requireCard(current, change.cardId);
      const body = change.patch.body ? cleanBody(change.patch.body) : card.body;
      const size = dashboardSizeFits(body, card.cols, card.rows)
        ? { cols: card.cols, rows: card.rows }
        : (dashboardNearestSize(body, card.cols, card.rows) ?? refuse("size"));
      const request = change.patch.request === undefined ? card.request : cleanRequest(change.patch.request);
      const buttons = change.patch.buttons === undefined ? card.buttons : cleanButtons(change.patch.buttons);
      const refresh = patchedRefresh(card, change.patch.refresh);
      const tab = namedTab(current.tabs ?? [], change.patch.tab);
      const tabId = tab === undefined ? card.tabId : tab?.id;
      const next: DashboardCard = {
        id: card.id,
        agentId: card.agentId,
        title: change.patch.title === undefined ? card.title : cleanText(change.patch.title, DASHBOARD_LIMITS.title),
        body,
        ...size,
        ...(request ? { request } : {}),
        ...(buttons ? { buttons } : {}),
        ...(refresh ? { refresh } : {}),
        ...(tabId === undefined ? {} : { tabId }),
        updatedAt: patchesOnlyTab(change.patch) ? card.updatedAt : now,
      };
      return withContents(
        revision,
        tabId === card.tabId ? withCard(current, next) : placed(current.cards, next, null),
        tab ? tabsWith(current.tabs ?? [], tab) : current.tabs,
      );
    }
    case "refreshed": {
      const card = refreshTarget(current, change);
      if (!card?.refresh) return current;
      const body = cleanBody(change.body);
      if (card.refresh.failure === undefined && sameBody(card.body, body)) return current;
      const size = dashboardSizeFits(body, card.cols, card.rows)
        ? { cols: card.cols, rows: card.rows }
        : (dashboardNearestSize(body, card.cols, card.rows) ?? refuse("size"));
      const refresh: DashboardCardRefresh = { ...card.refresh };
      delete refresh.failure;
      return withCards(withCard(current, { ...card, body, ...size, refresh, updatedAt: now }));
    }
    case "refresh-failed": {
      const card = refreshTarget(current, change);
      if (!card?.refresh || card.refresh.failure === change.failure) return current;
      return withCards(withCard(current, { ...card, refresh: { ...card.refresh, failure: change.failure } }));
    }
    case "move": {
      const card = requireCard(current, change.cardId);
      if (change.beforeCardId !== null && change.beforeCardId !== card.id) requireCard(current, change.beforeCardId);
      const cards = placed(current.cards, card, change.beforeCardId === card.id ? null : change.beforeCardId);
      const same = cards.every((candidate, index) => candidate.id === current.cards[index]?.id);
      return same ? current : withCards(cards);
    }
    case "resize": {
      const card = requireCard(current, change.cardId);
      if (card.cols === change.cols && card.rows === change.rows) return current;
      if (!dashboardSizeFits(card.body, change.cols, change.rows)) refuse("size");
      return withCards(withCard(current, { ...card, cols: change.cols, rows: change.rows }));
    }
    case "remove": {
      requireCard(current, change.cardId);
      return withCards(current.cards.filter((card) => card.id !== change.cardId));
    }
    case "place":
    case "add-tab":
    case "rename-tab":
    case "move-tab":
    case "remove-tab":
      return applyTabAction(current, change);
  }
}

export function withoutDashboardAgents(
  snapshot: DashboardSnapshot,
  keep: (agentId: string) => boolean,
): DashboardSnapshot {
  const cards = snapshot.cards.filter((card) => keep(card.agentId));
  if (cards.length === snapshot.cards.length) return snapshot;
  const used = new Set(snapshot.cards.map((card) => card.tabId));
  const shown = new Set(cards.map((card) => card.tabId));
  const tabs = snapshot.tabs?.filter((tab) => shown.has(tab.id) || !used.has(tab.id));
  return withContents(snapshot.revision, cards, tabs);
}

export function dashboardCardWithoutTab(card: DashboardCard): DashboardCard {
  return card.tabId === undefined ? card : inTab(card, undefined);
}

function shortened(text: string, limit: number): string {
  return text.length > limit ? `${text.slice(0, limit - 1)}…` : text;
}

function plainCaption(parts: readonly (string | undefined)[]): string | undefined {
  const shown = parts.filter((part): part is string => part !== undefined && part.length > 0);
  return shown.length === 0 ? undefined : shortened(shown.join(" · "), DASHBOARD_LIMITS.statCaption);
}

const PLAIN_CHANGE_MARKS: Readonly<Record<DashboardChangeDirection, string>> = { up: "↑", down: "↓", flat: "→" };

function plainChange(change: DashboardStatChange | undefined): string | undefined {
  return change === undefined ? undefined : `${PLAIN_CHANGE_MARKS[change.direction]} ${change.text}`;
}

function plainNumberBody(body: DashboardCardBody): DashboardCardBody {
  switch (body.kind) {
    case "stat": {
      if (!body.change && !body.trend && !body.progress) return body;
      const caption = plainCaption([plainChange(body.change), body.caption]);
      return caption === undefined ? { kind: "stat", value: body.value } : { kind: "stat", value: body.value, caption };
    }
    case "numbers": {
      const [first, ...rest] = body.items;
      if (!first) return body;
      const caption = plainCaption([first.label, ...rest.map((item) => `${item.value} ${item.label}`)]);
      return caption === undefined
        ? { kind: "stat", value: first.value }
        : { kind: "stat", value: first.value, caption };
    }
    default:
      return body;
  }
}

export function dashboardSnapshotUsesNumberForms(snapshot: DashboardSnapshot): boolean {
  return snapshot.cards.some(({ body }) => plainNumberBody(body) !== body);
}

export function dashboardCardWithoutButtons(card: DashboardCard): DashboardCard {
  if (card.buttons === undefined) return card;
  const { buttons: _buttons, ...rest } = card;
  return rest;
}

export function dashboardCardWithoutSparkline(card: DashboardCard): DashboardCard {
  if (card.body.kind !== "stat" || !card.body.sparkline) return card;
  const { sparkline: _sparkline, ...body } = card.body;
  return { ...card, body };
}

export function dashboardCardWithPlainNumbers(card: DashboardCard): DashboardCard {
  const body = plainNumberBody(card.body);
  return body === card.body ? card : { ...card, body };
}

export function withRefreshedDashboardCard(
  snapshot: DashboardSnapshot,
  requested: DashboardCard,
  saved: DashboardCard,
): DashboardSnapshot {
  if (requested.id !== saved.id || requested.agentId !== saved.agentId) return snapshot;
  const index = snapshot.cards.indexOf(requested);
  if (index < 0 || JSON.stringify(requested) === JSON.stringify(saved)) return snapshot;
  const cards = snapshot.cards.slice();
  cards[index] = saved;
  return { ...snapshot, cards };
}

function cardView(card: DashboardCard): DashboardCard {
  if (card.refresh?.command === undefined) return card;
  const refresh: DashboardCardRefresh = { everySeconds: card.refresh.everySeconds };
  if (card.refresh.failure !== undefined) refresh.failure = card.refresh.failure;
  return { ...card, refresh };
}

export function dashboardSnapshotView(snapshot: DashboardSnapshot): DashboardSnapshot {
  return withContents(snapshot.revision, snapshot.cards.map(cardView), snapshot.tabs ?? []);
}

function gridCount(value: unknown, limit: number, label: string): number {
  if (!isNumber(value) || !Number.isSafeInteger(value) || value < 1 || value > limit) invalid(label);
  return value;
}

function decodeChange(value: unknown): DashboardStatChange {
  const input = decodeExactRecord(value, ["text", "direction", "tone"], "dashboard number change");
  return {
    text: decodeBoundedText(input.text, DASHBOARD_LIMITS.statChange, "dashboard number change"),
    direction: decodeOneOf(input.direction, DASHBOARD_CHANGE_DIRECTIONS, "dashboard number change direction"),
    tone: decodeOneOf(input.tone, DASHBOARD_CHANGE_TONES, "dashboard number change tone"),
  };
}

function decodeTrend(value: unknown): number[] {
  if (!Array.isArray(value) || value.length < 2 || value.length > DASHBOARD_LIMITS.trendPoints)
    invalid("dashboard number trend");
  return value.map((point) => decodeFinite(point, "dashboard number trend"));
}

function decodeSparkline(value: unknown, trend: readonly number[] | undefined): DashboardSparkline {
  const label = "dashboard sparkline";
  const input = decodeExactRecord(value, ["labels", "variant", "unit", "decimals"], label);
  if (!trend) invalid(label);
  const result: DashboardSparkline = {};
  if (input.labels !== undefined) {
    if (!Array.isArray(input.labels) || input.labels.length !== trend.length) invalid(label);
    result.labels = input.labels.map(
      (text) => decodeBoundedText(text, DASHBOARD_LIMITS.numberLabel, label).trim() || invalid(label),
    );
  }
  if (input.variant !== undefined) result.variant = decodeOneOf(input.variant, DASHBOARD_SPARKLINE_VARIANTS, label);
  if (input.unit !== undefined)
    result.unit = decodeBoundedText(input.unit, DASHBOARD_LIMITS.trendUnit, label).trim() || invalid(label);
  if (input.decimals !== undefined) {
    const digits = decodeFinite(input.decimals, label);
    if (!Number.isInteger(digits) || digits < 0 || digits > DASHBOARD_LIMITS.trendDecimals) invalid(label);
    result.decimals = digits;
  }
  if (!Object.keys(result).length) invalid(label);
  return result;
}

function decodeProgress(value: unknown): DashboardStatProgress {
  const input = decodeExactRecord(value, ["value", "max", "shape"], "dashboard number progress");
  const progress = {
    value: decodeFinite(input.value, "dashboard number progress"),
    max: decodeFinite(input.max, "dashboard number progress"),
    shape: decodeOneOf(input.shape, DASHBOARD_PROGRESS_SHAPES, "dashboard number progress shape"),
  };
  if (progress.value < 0 || progress.max <= 0) invalid("dashboard number progress");
  return progress;
}

function decodeStat(value: unknown): DashboardStatBody {
  const input = decodeExactRecord(
    value,
    ["kind", "value", "caption", "change", "trend", "sparkline", "progress"],
    "dashboard number",
  );
  const body: DashboardStatBody = {
    kind: "stat",
    value: decodeBoundedText(input.value, DASHBOARD_LIMITS.statValue, "dashboard number"),
  };
  if (input.caption !== undefined)
    body.caption = decodeBoundedText(input.caption, DASHBOARD_LIMITS.statCaption, "dashboard number caption");
  if (input.change !== undefined) body.change = decodeChange(input.change);
  if (input.trend !== undefined) body.trend = decodeTrend(input.trend);
  if (input.sparkline !== undefined) body.sparkline = decodeSparkline(input.sparkline, body.trend);
  if (input.progress !== undefined) body.progress = decodeProgress(input.progress);
  if (body.trend && body.progress) invalid("dashboard number");
  return body;
}

function decodeNumbers(value: unknown): DashboardNumbersBody {
  const input = decodeExactRecord(value, ["kind", "items"], "dashboard numbers");
  const items = input.items;
  if (!Array.isArray(items) || items.length < 2 || items.length > DASHBOARD_LIMITS.numberItems)
    invalid("dashboard numbers");
  return {
    kind: "numbers",
    items: items.map((item) => {
      const entry = decodeExactRecord(item, ["value", "label"], "dashboard numbers");
      return {
        value: decodeBoundedText(entry.value, DASHBOARD_LIMITS.statValue, "dashboard numbers"),
        label: decodeBoundedText(entry.label, DASHBOARD_LIMITS.numberLabel, "dashboard numbers"),
      };
    }),
  };
}

export function decodeDashboardCardBody(value: unknown): DashboardCardBody {
  if (!isDynamicRecord(value)) invalid("dashboard card content");
  switch (value.kind) {
    case "chart": {
      const input = decodeExactRecord(value, ["kind", "source"], "dashboard chart");
      return {
        kind: "chart",
        source: decodeBoundedText(input.source, DASHBOARD_LIMITS.chartSource, "dashboard chart"),
      };
    }
    case "stat":
      return decodeStat(value);
    case "numbers":
      return decodeNumbers(value);
    case "text": {
      const input = decodeExactRecord(value, ["kind", "text"], "dashboard text");
      return { kind: "text", text: decodeBoundedText(input.text, DASHBOARD_LIMITS.text, "dashboard text") };
    }
    default:
      return invalid("dashboard card content");
  }
}

function decodeRefresh(value: unknown): DashboardCardRefresh {
  const input = decodeExactRecord(value, ["everySeconds", "command", "failure"], "dashboard card update");
  const everySeconds = input.everySeconds;
  if (
    !isNumber(everySeconds) ||
    !Number.isSafeInteger(everySeconds) ||
    everySeconds < DASHBOARD_LIMITS.refreshMinSeconds ||
    everySeconds > DASHBOARD_LIMITS.refreshMaxSeconds
  )
    invalid("dashboard card update interval");
  const refresh: DashboardCardRefresh = { everySeconds };
  if (input.command !== undefined)
    refresh.command = decodeBoundedText(
      input.command,
      DASHBOARD_LIMITS.refreshCommand,
      "dashboard card update command",
    );
  if (input.failure !== undefined) {
    const failure = DASHBOARD_REFRESH_FAILURES.find((candidate) => candidate === input.failure);
    if (failure === undefined) invalid("dashboard card update failure");
    refresh.failure = failure;
  }
  return refresh;
}

function decodeButtons(value: unknown): DashboardCardButton[] {
  if (!Array.isArray(value) || value.length === 0 || value.length > DASHBOARD_LIMITS.buttons)
    invalid("dashboard card buttons");
  return value.map((entry) => {
    const input = decodeExactRecord(entry, ["label", "message", "place", "primary"], "dashboard card button");
    if (input.primary !== undefined && input.primary !== true) invalid("dashboard card button");
    return {
      label: decodeBoundedText(input.label, DASHBOARD_LIMITS.buttonLabel, "dashboard card button label"),
      message: decodeBoundedText(input.message, DASHBOARD_LIMITS.buttonMessage, "dashboard card button message"),
      place: decodeOneOf(input.place, DASHBOARD_BUTTON_PLACES, "dashboard card button place"),
      ...(input.primary === true ? { primary: true as const } : {}),
    };
  });
}

function decodeCard(value: unknown): DashboardCard {
  const input = decodeExactRecord(
    value,
    ["id", "agentId", "title", "body", "cols", "rows", "request", "buttons", "refresh", "tabId", "updatedAt"],
    "dashboard card",
  );
  if (!isString(input.updatedAt) || input.updatedAt.length > 64 || Number.isNaN(Date.parse(input.updatedAt)))
    invalid("dashboard card time");
  const card: DashboardCard = {
    id: decodeIdentifier(input.id, "dashboard card"),
    agentId: decodeIdentifier(input.agentId, "dashboard card agent"),
    title: decodeBoundedText(input.title, DASHBOARD_LIMITS.title, "dashboard card title"),
    body: decodeDashboardCardBody(input.body),
    cols: gridCount(input.cols, DASHBOARD_LIMITS.columns, "dashboard card width"),
    rows: gridCount(input.rows, DASHBOARD_LIMITS.rows, "dashboard card height"),
    updatedAt: input.updatedAt,
  };
  if (input.request !== undefined)
    card.request = decodeBoundedText(input.request, DASHBOARD_LIMITS.request, "dashboard card request");
  if (input.buttons !== undefined) card.buttons = decodeButtons(input.buttons);
  if (input.refresh !== undefined) card.refresh = decodeRefresh(input.refresh);
  if (input.tabId !== undefined) card.tabId = decodeIdentifier(input.tabId, "dashboard card tab");
  return card;
}

function decodeTabName(value: unknown): string {
  return decodeBoundedText(value, DASHBOARD_LIMITS.tabName, "dashboard tab name");
}

function decodeTabs(value: unknown): DashboardCardTab[] | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || value.length > DASHBOARD_LIMITS.tabs) invalid("dashboard tabs");
  const tabs = new Map<string, DashboardCardTab>();
  for (const entry of value) {
    const input = decodeExactRecord(entry, ["id", "name"], "dashboard tab");
    const id = decodeIdentifier(input.id, "dashboard tab");
    if (!tabs.has(id)) tabs.set(id, { id, name: decodeTabName(input.name) });
  }
  return [...tabs.values()];
}

export function decodeDashboardSnapshot(value: unknown): DashboardSnapshot {
  if (!isDynamicRecord(value)) invalid("dashboard");
  if (!isNumber(value.revision) || !Number.isSafeInteger(value.revision) || value.revision < 0)
    invalid("dashboard revision");
  if (!Array.isArray(value.cards) || value.cards.length > DASHBOARD_LIMITS.cards) invalid("dashboard cards");
  const seen = new Set<string>();
  const cards = value.cards.map(decodeCard).filter((card) => {
    if (seen.has(card.id)) return false;
    seen.add(card.id);
    return true;
  });
  const tabs = decodeTabs(value.tabs);
  const known = new Set(tabs?.map((tab) => tab.id));
  const placedCards = cards.map((card) =>
    card.tabId === undefined || known.has(card.tabId) ? card : dashboardCardWithoutTab(card),
  );
  return withContents(value.revision, placedCards, tabs);
}

export function decodeOptionalDashboardSnapshot(value: unknown): DashboardSnapshot | null {
  return value === null ? null : decodeDashboardSnapshot(value);
}

export function parseDashboardRefreshRequest(value: unknown): DashboardRefreshRequest {
  const input = decodeExactRecord(value, ["cardId"], "dashboard refresh");
  return { cardId: decodeIdentifier(input.cardId, "dashboard card") };
}

export function decodeDashboardRefreshResult(value: unknown): DashboardRefreshResult {
  const input = decodeExactRecord(value, ["ok", "card"], "dashboard refresh result");
  if (!isBoolean(input.ok)) invalid("dashboard refresh result");
  if (input.card === undefined) return { ok: input.ok };
  const card = decodeCard(input.card);
  if (!input.ok || card.refresh) invalid("dashboard refresh result");
  return { ok: true, card };
}

export function parseDashboardAction(value: unknown): DashboardAction {
  if (!isDynamicRecord(value)) invalid("dashboard action");
  switch (value.type) {
    case "move": {
      const input = decodeExactRecord(value, ["type", "cardId", "beforeCardId"], "dashboard action");
      return {
        type: "move",
        cardId: decodeIdentifier(input.cardId, "dashboard card"),
        beforeCardId: input.beforeCardId === null ? null : decodeIdentifier(input.beforeCardId, "dashboard card"),
      };
    }
    case "resize": {
      const input = decodeExactRecord(value, ["type", "cardId", "cols", "rows"], "dashboard action");
      return {
        type: "resize",
        cardId: decodeIdentifier(input.cardId, "dashboard card"),
        cols: gridCount(input.cols, DASHBOARD_LIMITS.columns, "dashboard card width"),
        rows: gridCount(input.rows, DASHBOARD_LIMITS.rows, "dashboard card height"),
      };
    }
    case "remove": {
      const input = decodeExactRecord(value, ["type", "cardId"], "dashboard action");
      return { type: "remove", cardId: decodeIdentifier(input.cardId, "dashboard card") };
    }
    case "place": {
      const input = decodeExactRecord(value, ["type", "cardId", "tabId"], "dashboard action");
      return {
        type: "place",
        cardId: decodeIdentifier(input.cardId, "dashboard card"),
        tabId: input.tabId === null ? null : decodeIdentifier(input.tabId, "dashboard tab"),
      };
    }
    case "add-tab":
    case "rename-tab": {
      const input = decodeExactRecord(value, ["type", "tabId", "name"], "dashboard action");
      return {
        type: value.type,
        tabId: decodeIdentifier(input.tabId, "dashboard tab"),
        name: decodeTabName(input.name),
      };
    }
    case "move-tab": {
      const input = decodeExactRecord(value, ["type", "tabId", "beforeTabId"], "dashboard action");
      return {
        type: "move-tab",
        tabId: decodeIdentifier(input.tabId, "dashboard tab"),
        beforeTabId: input.beforeTabId === null ? null : decodeIdentifier(input.beforeTabId, "dashboard tab"),
      };
    }
    case "remove-tab": {
      const input = decodeExactRecord(value, ["type", "tabId"], "dashboard action");
      return { type: "remove-tab", tabId: decodeIdentifier(input.tabId, "dashboard tab") };
    }
    default:
      return invalid("dashboard action");
  }
}
