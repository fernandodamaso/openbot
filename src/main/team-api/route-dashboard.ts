import {
  canAdministerServer,
  type DashboardAction,
  type DashboardCard,
  type DashboardSnapshot,
  dashboardCardWithoutButtons,
  dashboardCardWithoutSparkline,
  dashboardCardWithoutTab,
  dashboardCardWithPlainNumbers,
  parseDashboardAction,
  parseDashboardRefreshRequest,
  type TeamRole,
  withoutDashboardAgents,
} from "@openbot/contracts/ipc";
import {
  DASHBOARD_BUTTONS_CAPABILITY,
  DASHBOARD_CAPABILITY,
  DASHBOARD_CARD_TABS_CAPABILITY,
  DASHBOARD_NUMBER_FORMS_CAPABILITY,
  DASHBOARD_REFRESH_CAPABILITY,
  DASHBOARD_ROUTES,
  DASHBOARD_SPARKLINE_CAPABILITY,
} from "@openbot/contracts/team-protocol/dashboard-v1";
import { sourceText } from "@openbot/i18n/source";
import { DashboardChangeRefused } from "../../backend/dashboard-store";
import { runCauseEffect } from "../../backend/effect-boundary";
import type { DashboardActionCards, DashboardActionTab } from "../dashboard-service";
import type { TeamApiDashboard } from "./dependencies";
import { HttpError } from "./http-error";
import type { RouteOutcome, TeamApiRequestContext } from "./request-context";
import { hasAgentLevel, readJson, requireAgentLevel } from "./request-helpers";

type AgentVisibility = (agentId: string) => boolean;

export function dashboardAgentShown(
  role: TeamRole,
  hiddenAgentIds: ReadonlySet<string>,
  agentIds: () => ReadonlySet<string>,
): AgentVisibility {
  const livingAgentIds = canAdministerServer(role) ? null : agentIds();
  return (agentId) => !hiddenAgentIds.has(agentId) && (livingAgentIds === null || livingAgentIds.has(agentId));
}

function requireCardAccess(
  context: TeamApiRequestContext,
  { card, before }: DashboardActionCards,
  shown: AgentVisibility,
) {
  const hidden = (candidate: DashboardCard | null) => candidate !== null && !shown(candidate.agentId);
  if (!shown(card.agentId) || hidden(before)) throw new HttpError(404, sourceText("error.backend.dashboardCardGone"));
  requireAgentLevel(context, card.agentId, "chat");
}

const CARD_ACTIONS: ReadonlySet<DashboardAction["type"]> = new Set(["move", "resize", "remove"]);

function requireTabAccess(context: TeamApiRequestContext, tab: DashboardActionTab, shown: AgentVisibility) {
  const visible = tab.cards.filter((card) => shown(card.agentId));
  if (tab.cards.length > 0 && visible.length === 0)
    throw new HttpError(404, sourceText("error.backend.dashboardTabGone"));
  if (!tab.changed) return;
  if (visible.length < tab.cards.length || !visible.every((card) => hasAgentLevel(context, card.agentId, "chat")))
    throw new HttpError(403, sourceText("error.backend.dashboardTabAccess"));
}

export async function routeDashboard(
  context: TeamApiRequestContext,
  dashboard: TeamApiDashboard | undefined,
  hiddenAgentIds: ReadonlySet<string>,
  agentIds: () => ReadonlySet<string>,
): Promise<RouteOutcome> {
  const { method, url, capabilities, member, request, json } = context;
  if (method !== "POST" || !Object.values(DASHBOARD_ROUTES).some((path) => path === url.pathname)) return "unmatched";
  const refresh = url.pathname === DASHBOARD_ROUTES.refresh;
  if (
    !dashboard ||
    !capabilities.has(DASHBOARD_CAPABILITY) ||
    (refresh && !capabilities.has(DASHBOARD_REFRESH_CAPABILITY))
  )
    throw new HttpError(400, sourceText("error.team.dashboardUnsupported"));
  const body = await readJson(request);
  const shown = dashboardAgentShown(member.role, hiddenAgentIds, agentIds);
  const formats: ((card: DashboardCard) => DashboardCard)[] = [];
  if (!capabilities.has(DASHBOARD_NUMBER_FORMS_CAPABILITY)) formats.push(dashboardCardWithPlainNumbers);
  else if (!capabilities.has(DASHBOARD_SPARKLINE_CAPABILITY)) formats.push(dashboardCardWithoutSparkline);
  if (!capabilities.has(DASHBOARD_BUTTONS_CAPABILITY)) formats.push(dashboardCardWithoutButtons);
  const showsTabs = capabilities.has(DASHBOARD_CARD_TABS_CAPABILITY);
  if (!showsTabs) formats.push(dashboardCardWithoutTab);
  const format = (card: DashboardCard) => formats.reduce((shown, change) => change(shown), card);
  const visible = (snapshot: DashboardSnapshot) => {
    const { revision, cards, tabs } = withoutDashboardAgents(snapshot, shown);
    return { revision, cards: cards.map(format), ...(showsTabs ? { tabs: tabs ?? [] } : {}) };
  };
  if (url.pathname === DASHBOARD_ROUTES.read) return json(200, visible(dashboard.snapshot()));
  const authorize = (cards: DashboardActionCards) => requireCardAccess(context, cards, shown);
  try {
    if (refresh) {
      const { cardId } = parseDashboardRefreshRequest(body);
      const result = await runCauseEffect(dashboard.refresh(cardId, authorize));
      return json(200, result.card ? { ...result, card: format(result.card) } : result);
    }
    const action = parseDashboardAction(body);
    if (!showsTabs && !CARD_ACTIONS.has(action.type))
      throw new HttpError(400, sourceText("error.team.dashboardUnsupported"));
    const snapshot = await runCauseEffect(
      dashboard.change(action, ({ cards, tabs }) => {
        if (cards) authorize(cards);
        for (const tab of tabs) requireTabAccess(context, tab, shown);
      }),
    );
    return json(200, visible(snapshot));
  } catch (error) {
    if (error instanceof DashboardChangeRefused)
      throw new HttpError(error.reason === "unknown-card" || error.reason === "unknown-tab" ? 404 : 400, error.message);
    throw error;
  }
}
