import {
  type DashboardAction,
  type DashboardCard,
  type DashboardCardBody,
  type DashboardCardButton,
  type DashboardStatBody,
  decodeDashboardRefreshResult,
  decodeDashboardSnapshot,
  parseDashboardAction,
  parseDashboardRefreshRequest,
} from "../ipc-dashboard";
import { isDynamicRecord } from "../runtime-values";
import { type AdminDecoder, adminRoute, empty, type OptionalRouteCodec } from "./admin-wire";
import type { TeamProtocolV2Json } from "./webrtc-framing";

export const DASHBOARD_CAPABILITY = "dashboard-v1";
export const DASHBOARD_NUMBER_FORMS_CAPABILITY = "dashboard-number-forms-v1";
export const DASHBOARD_SPARKLINE_CAPABILITY = "dashboard-sparkline-v1";
export const DASHBOARD_REFRESH_CAPABILITY = "dashboard-refresh-v1";
export const DASHBOARD_BUTTONS_CAPABILITY = "dashboard-buttons-v1";
export const DASHBOARD_CARD_TABS_CAPABILITY = "dashboard-card-tabs-v1";
export const DASHBOARD_ROUTES = {
  read: "/v1/dashboard",
  actions: "/v1/dashboard/actions",
  refresh: "/v1/dashboard/refresh",
} as const;

export type DashboardEvent = { type: "dashboard-changed"; cards: number };

export function dashboardEvent(value: unknown): DashboardEvent | null {
  if (!isDynamicRecord(value) || value.type !== "dashboard-changed") return null;
  const cards = value.cards;
  if (typeof cards !== "number" || !Number.isSafeInteger(cards) || cards < 0) return null;
  return { type: "dashboard-changed", cards };
}

function statJson(body: DashboardStatBody): TeamProtocolV2Json {
  const json: { [key: string]: TeamProtocolV2Json } = { kind: body.kind, value: body.value };
  if (body.caption !== undefined) json.caption = body.caption;
  if (body.change !== undefined)
    json.change = { text: body.change.text, direction: body.change.direction, tone: body.change.tone };
  if (body.trend !== undefined) json.trend = [...body.trend];
  if (body.sparkline) {
    const { labels, variant, unit, decimals } = body.sparkline;
    const settings: { [key: string]: TeamProtocolV2Json } = {};
    if (labels !== undefined) settings.labels = [...labels];
    if (variant !== undefined) settings.variant = variant;
    if (unit !== undefined) settings.unit = unit;
    if (decimals !== undefined) settings.decimals = decimals;
    json.sparkline = settings;
  }
  if (body.progress !== undefined)
    json.progress = { value: body.progress.value, max: body.progress.max, shape: body.progress.shape };
  return json;
}

function bodyJson(body: DashboardCardBody): TeamProtocolV2Json {
  switch (body.kind) {
    case "chart":
      return { kind: body.kind, source: body.source };
    case "stat":
      return statJson(body);
    case "numbers":
      return { kind: body.kind, items: body.items.map((item) => ({ value: item.value, label: item.label })) };
    case "text":
      return { kind: body.kind, text: body.text };
  }
}

function buttonJson({ label, message, place, primary }: DashboardCardButton): TeamProtocolV2Json {
  const json: { [key: string]: TeamProtocolV2Json } = { label, message, place };
  if (primary) json.primary = primary;
  return json;
}

function cardJson(card: DashboardCard): TeamProtocolV2Json {
  const json: { [key: string]: TeamProtocolV2Json } = {
    id: card.id,
    agentId: card.agentId,
    title: card.title,
    body: bodyJson(card.body),
    cols: card.cols,
    rows: card.rows,
    updatedAt: card.updatedAt,
  };
  if (card.request !== undefined) json.request = card.request;
  if (card.buttons !== undefined) json.buttons = card.buttons.map(buttonJson);
  if (card.refresh !== undefined)
    json.refresh =
      card.refresh.failure === undefined
        ? { everySeconds: card.refresh.everySeconds }
        : { everySeconds: card.refresh.everySeconds, failure: card.refresh.failure };
  if (card.tabId !== undefined) json.tabId = card.tabId;
  return json;
}

function actionJson(action: DashboardAction): TeamProtocolV2Json {
  switch (action.type) {
    case "move":
      return { type: action.type, cardId: action.cardId, beforeCardId: action.beforeCardId };
    case "resize":
      return { type: action.type, cardId: action.cardId, cols: action.cols, rows: action.rows };
    case "remove":
      return { type: action.type, cardId: action.cardId };
    case "place":
      return { type: action.type, cardId: action.cardId, tabId: action.tabId };
    case "add-tab":
    case "rename-tab":
      return { type: action.type, tabId: action.tabId, name: action.name };
    case "move-tab":
      return { type: action.type, tabId: action.tabId, beforeTabId: action.beforeTabId };
    case "remove-tab":
      return { type: action.type, tabId: action.tabId };
  }
}

const snapshot: AdminDecoder = (input) => {
  const decoded = decodeDashboardSnapshot(input);
  const json: { [key: string]: TeamProtocolV2Json } = {
    revision: decoded.revision,
    cards: decoded.cards.map(cardJson),
  };
  if (decoded.tabs) json.tabs = decoded.tabs.map(({ id, name }) => ({ id, name }));
  return json;
};
const action: AdminDecoder = (input) => actionJson(parseDashboardAction(input));
const refresh: AdminDecoder = (input) => ({ cardId: parseDashboardRefreshRequest(input).cardId });
const refreshResult: AdminDecoder = (input): TeamProtocolV2Json => {
  const { ok, card } = decodeDashboardRefreshResult(input);
  if (card) return { ok, card: cardJson(card) };
  return { ok };
};

export const DASHBOARD_CODECS: ReadonlyMap<string, OptionalRouteCodec> = new Map([
  [DASHBOARD_ROUTES.read, adminRoute(empty, snapshot)],
  [DASHBOARD_ROUTES.actions, adminRoute(action, snapshot)],
  [DASHBOARD_ROUTES.refresh, adminRoute(refresh, refreshResult)],
]);
