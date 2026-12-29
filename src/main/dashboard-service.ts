import {
  type DashboardAction,
  type DashboardCard,
  type DashboardSnapshot,
  dashboardSnapshotView,
} from "@openbot/contracts/ipc";
import { Effect } from "effect";
import type { AgentDashboard } from "../backend/agent/dashboard-tools";
import type { DashboardRefresher } from "../backend/dashboard-refresher";
import { DashboardChangeRefused, type DashboardStore } from "../backend/dashboard-store";
import { type StoredStateFailure, storedSync } from "../backend/stored-state-effects";

export interface DashboardActionCards {
  card: DashboardCard;
  before: DashboardCard | null;
}

export interface DashboardActionTarget {
  cards: DashboardActionCards | null;
  tabs: readonly DashboardActionTab[];
}

export interface DashboardActionTab {
  cards: readonly DashboardCard[];
  changed: boolean;
}

export interface DashboardSources {
  store: Pick<DashboardStore, "cardCount" | "getSnapshot" | "mutate" | "removeAgent">;
  refresher: Pick<DashboardRefresher, "runNow">;
}

function actionCards(
  snapshot: DashboardSnapshot,
  cardId: string,
  beforeCardId: string | null = null,
): DashboardActionCards {
  const find = (id: string) => {
    const card = snapshot.cards.find((candidate) => candidate.id === id);
    if (!card) throw new DashboardChangeRefused("unknown-card");
    return card;
  };
  return { card: find(cardId), before: beforeCardId === null ? null : find(beforeCardId) };
}

function actionTab(snapshot: DashboardSnapshot, tabId: string, changed: boolean): DashboardActionTab {
  if (!snapshot.tabs?.some((tab) => tab.id === tabId)) throw new DashboardChangeRefused("unknown-tab");
  return { cards: snapshot.cards.filter((card) => card.tabId === tabId), changed };
}

function actionTarget(snapshot: DashboardSnapshot, action: DashboardAction): DashboardActionTarget {
  switch (action.type) {
    case "move":
      return { cards: actionCards(snapshot, action.cardId, action.beforeCardId), tabs: [] };
    case "resize":
    case "remove":
      return { cards: actionCards(snapshot, action.cardId), tabs: [] };
    case "place":
      return {
        cards: actionCards(snapshot, action.cardId),
        tabs: action.tabId === null ? [] : [actionTab(snapshot, action.tabId, false)],
      };
    case "add-tab":
      return { cards: null, tabs: [] };
    case "rename-tab":
    case "remove-tab":
      return { cards: null, tabs: [actionTab(snapshot, action.tabId, true)] };
    case "move-tab":
      return {
        cards: null,
        tabs: [
          actionTab(snapshot, action.tabId, true),
          ...(action.beforeTabId === null ? [] : [actionTab(snapshot, action.beforeTabId, false)]),
        ],
      };
  }
}

export class DashboardService {
  readonly #sources: DashboardSources;

  constructor(sources: DashboardSources) {
    this.#sources = sources;
  }

  snapshot(): DashboardSnapshot {
    return dashboardSnapshotView(this.#sources.store.getSnapshot());
  }

  cardCount(keep: (agentId: string) => boolean): number {
    return this.#sources.store.cardCount(keep);
  }

  readonly change = Effect.fn("Dashboard.change")(function* (
    this: DashboardService,
    action: DashboardAction,
    authorize?: (target: DashboardActionTarget) => void,
  ) {
    if (authorize) {
      const snapshot = this.#sources.store.getSnapshot();
      yield* storedSync(() => authorize(actionTarget(snapshot, action)));
    }
    return dashboardSnapshotView(yield* this.#sources.store.mutate(action));
  }).bind(this);

  readonly refresh = Effect.fn("Dashboard.refresh")(function* (
    this: DashboardService,
    cardId: string,
    authorize?: (cards: DashboardActionCards) => void,
  ) {
    const card = yield* storedSync(() => {
      const target = actionCards(this.#sources.store.getSnapshot(), cardId);
      authorize?.(target);
      return target.card;
    });
    if (!card.refresh) return { ok: true, card };
    return { ok: (yield* this.#sources.refresher.runNow(cardId)).outcome === "ok" };
  }).bind(this);

  removeAgent(agentId: string): Effect.Effect<DashboardSnapshot, StoredStateFailure> {
    return this.#sources.store.removeAgent(agentId).pipe(Effect.map(dashboardSnapshotView));
  }

  forAgents(): AgentDashboard {
    const { store, refresher } = this.#sources;
    return {
      getSnapshot: () => store.getSnapshot(),
      mutate: (change) => store.mutate(change),
      removeAgent: (agentId) => store.removeAgent(agentId),
      runRefresh: (cardId) => refresher.runNow(cardId),
    };
  }
}
