import { Effect } from "effect";
import type { ThreadItem } from "./protocol";
import type { ProviderClientOperationError } from "./provider-client-effects";

export interface ProviderHistoryFragment {
  turnId: string;
  rootTurnId?: string;
  status?: string;
  startedAt?: number;
  itemOffset?: number;
  replayTextOffset?: number;
  items: ThreadItem[];
  liveTurnId?: string;
  recordsOnly?: boolean;
  complete: boolean;
}

export interface ProviderHistoryRequest {
  threadId: string;
  cwd?: string;
  items: "none" | "full";
  providerOnly?: boolean;
  resumeKey?: string;
  background?: boolean;
}

export type ProviderHistoryConsumer = (
  fragment: ProviderHistoryFragment,
) => Effect.Effect<boolean, ProviderClientOperationError>;

export type ReadProviderHistory = (
  request: ProviderHistoryRequest,
  consume: ProviderHistoryConsumer,
) => Effect.Effect<void, ProviderClientOperationError>;

export const PROVIDER_HISTORY_PAGE_SIZE = 50;
export const ACP_HISTORY_SLICE_MS = 10;

export interface HistoryTurn {
  id: string;
  status?: string;
  startedAt?: number;
  items: ThreadItem[];
}

export const collectHistoryTurns = Effect.fnUntraced(function* (
  readHistory: ReadProviderHistory,
  threadId: string,
  cwd: string | null,
): Effect.fn.Return<HistoryTurn[], ProviderClientOperationError> {
  const turns = new Map<string, HistoryTurn>();
  const seenItems = new Map<string, Set<string>>();
  yield* readHistory({ threadId, items: "full", ...(cwd === null ? {} : { cwd }) }, (fragment) =>
    Effect.sync(() => {
      let turn = turns.get(fragment.turnId);
      if (!turn) {
        turn = { id: fragment.turnId, items: [] };
        turns.set(fragment.turnId, turn);
      }
      if (fragment.status !== undefined) turn.status = fragment.status;
      if (fragment.startedAt !== undefined) turn.startedAt = fragment.startedAt;
      const ids = seenItems.get(fragment.turnId) ?? new Set<string>();
      for (const item of fragment.items) {
        if (item.id && ids.has(item.id)) continue;
        if (item.id) ids.add(item.id);
        turn.items.push(item);
      }
      seenItems.set(fragment.turnId, ids);
      return true;
    }),
  );
  return [...turns.values()].reverse();
});
