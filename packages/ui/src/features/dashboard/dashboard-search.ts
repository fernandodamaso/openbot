import { dashboardTabView } from "@openbot/contracts/dashboard-page-document";
import {
  type DashboardCard,
  type DashboardCardTab,
  type DashboardPageSummary,
  dashboardCardChart,
} from "@openbot/contracts/ipc";
import { markdownPlainText } from "@openbot/contracts/markdown-preview-text";
import { normalizedSearchText } from "../../components/global-search-text";

export type DashboardSearchResult = {
  key: string;
  label: string;
  detail: string;
  text: string;
  view: string;
} & (
  | { kind: "card"; card: DashboardCard; place: string }
  | { kind: "tab" }
  | { kind: "page"; page: DashboardPageSummary }
);

export interface DashboardSearchSource {
  cards: readonly DashboardCard[];
  tabs: readonly DashboardCardTab[];
  pages: readonly DashboardPageSummary[];
  overview: string;
}

function chartWords(card: DashboardCard): string[] {
  const chart = dashboardCardChart(card);
  if (!chart) return [];
  const names = chart.rows.map((row) => row[0]).filter((cell) => typeof cell === "string" && !/^\d/u.test(cell));
  return [...new Set([...chart.columns, ...names].map(String))];
}

function cardDetail(card: DashboardCard): string {
  const { body } = card;
  switch (body.kind) {
    case "stat":
      return [body.value, body.change?.text, body.caption].filter(Boolean).join(" ");
    case "numbers":
      return body.items.map((item) => `${item.label} ${item.value}`).join(", ");
    case "text":
      return markdownPlainText(body.text).replace(/\s+/gu, " ").trim();
    case "chart":
      return chartWords(card).join(", ");
  }
}

function cardLabel(card: DashboardCard): string {
  return dashboardCardChart(card)?.title ?? card.title;
}

export function dashboardSearchResults(source: DashboardSearchSource): DashboardSearchResult[] {
  const names = new Map(source.tabs.map((tab) => [tab.id, tab.name]));
  const cards = source.cards.map((card): DashboardSearchResult => {
    const label = cardLabel(card);
    const detail = cardDetail(card);
    return {
      kind: "card",
      key: `card:${card.id}`,
      label,
      detail,
      text: normalizedSearchText(`${label} ${detail}`),
      view: dashboardTabView(card.tabId ?? null),
      card,
      place: source.tabs.length === 0 ? "" : ((card.tabId && names.get(card.tabId)) ?? source.overview),
    };
  });
  const tab = (id: string | null, name: string): DashboardSearchResult => ({
    kind: "tab",
    key: `tab:${id ?? ""}`,
    label: name,
    detail: "",
    text: normalizedSearchText(name),
    view: dashboardTabView(id),
  });
  const tabs =
    source.tabs.length === 0 ? [] : [tab(null, source.overview), ...source.tabs.map(({ id, name }) => tab(id, name))];
  const pages = source.pages.map(
    (page): DashboardSearchResult => ({
      kind: "page",
      key: `page:${page.id}`,
      label: page.title,
      detail: "",
      text: normalizedSearchText(page.title),
      view: page.id,
      page,
    }),
  );
  return [...cards, ...tabs, ...pages];
}
