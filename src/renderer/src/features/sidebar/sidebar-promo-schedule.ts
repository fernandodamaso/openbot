import type { SentMessageStats } from "@openbot/contracts/ipc";
import { Option, Schema } from "effect";
import { createEffect, createSignal, onSettled } from "solid-js";
import { readStored, writeStored } from "../../stored-value";

const DAY_MS = 24 * 60 * 60 * 1000;

const FIRST_PROMO_MIN_AGE_MS = DAY_MS;
const FIRST_PROMO_MIN_MESSAGES = 5;
const PROMO_COOLDOWN_MS = 3 * DAY_MS;

const SIDEBAR_PROMO_STATE_KEY = "openbot:sidebar-promo-state:v1";
const SIDEBAR_PROMO_DISMISSED_PREFIX = "openbot:sidebar-promo-dismissed:";

export const SIDEBAR_PROMO_DISMISSED_KEYS = {
  "chrome-extension": "openbot:chrome-extension-card-dismissed",
  "mobile-app": "openbot:mobile-app-card-dismissed",
  community: "openbot:community-card-dismissed",
} as const;

export type SidebarPromoKind = "priority" | "evergreen";

export interface SidebarPromoRule {
  id: string;
  kind: SidebarPromoKind;
  eligible: boolean;
  dismissStorageKey?: string | undefined;
}

const SidebarPromoStateSchema = Schema.Struct({
  firstSentAt: Schema.NullOr(Schema.Finite),
  sentCount: Schema.Finite,
  lastDismissedAt: Schema.NullOr(Schema.Finite),
});

type SidebarPromoState = Schema.Schema.Type<typeof SidebarPromoStateSchema>;

const decodeState = Schema.decodeUnknownOption(Schema.fromJsonString(SidebarPromoStateSchema));

const EMPTY_SIDEBAR_PROMO_STATE: SidebarPromoState = {
  firstSentAt: null,
  sentCount: 0,
  lastDismissedAt: null,
};

const KNOWN_DISMISSED_KEYS = new Set<string>(Object.values(SIDEBAR_PROMO_DISMISSED_KEYS));

const [stateVersion, setStateVersion] = createSignal(0);
const sessionDismissedIds = new Set<string>();
let sessionLastDismissedAt: number | null = null;

function notifyStateChanged(): void {
  setStateVersion((version) => version + 1);
}

function promoDismissStorageKey(rule: Pick<SidebarPromoRule, "id" | "dismissStorageKey">): string {
  return rule.dismissStorageKey ?? `${SIDEBAR_PROMO_DISMISSED_PREFIX}${rule.id}`;
}

function readSidebarPromoState(): SidebarPromoState {
  const saved = readStored(SIDEBAR_PROMO_STATE_KEY);
  const decoded =
    saved === null ? EMPTY_SIDEBAR_PROMO_STATE : Option.getOrElse(decodeState(saved), () => EMPTY_SIDEBAR_PROMO_STATE);
  if (sessionLastDismissedAt === null || decoded.lastDismissedAt !== null) return decoded;
  return { ...decoded, lastDismissedAt: sessionLastDismissedAt };
}

function writeSidebarPromoState(state: SidebarPromoState): boolean {
  const serialized = JSON.stringify(state);
  writeStored(SIDEBAR_PROMO_STATE_KEY, serialized);
  const persisted = readStored(SIDEBAR_PROMO_STATE_KEY) === serialized;
  notifyStateChanged();
  return persisted;
}

function readDismissedPromoIds(
  rules: readonly Pick<SidebarPromoRule, "id" | "kind" | "dismissStorageKey">[],
): ReadonlySet<string> {
  const dismissed = new Set<string>(sessionDismissedIds);
  for (const rule of rules) {
    if (rule.kind === "evergreen" && readStored(promoDismissStorageKey(rule)) === "true") {
      dismissed.add(rule.id);
    }
  }
  return dismissed;
}

function mergeSentMessageStats(
  state: SidebarPromoState,
  stats: SentMessageStats | null,
  now: number,
): SidebarPromoState {
  if (!stats) return state;
  const parsedFirst = stats.firstSentAt ? Date.parse(stats.firstSentAt) : Number.NaN;
  const validFirst = Number.isFinite(parsedFirst) && parsedFirst >= 0 && parsedFirst <= now ? parsedFirst : null;
  const firstSentAt =
    validFirst !== null && state.firstSentAt !== null
      ? Math.min(validFirst, state.firstSentAt)
      : (validFirst ?? state.firstSentAt);
  const sentCount = Math.max(state.sentCount, Math.max(0, stats.sentCount));
  if (firstSentAt === state.firstSentAt && sentCount === state.sentCount) return state;
  return { ...state, firstSentAt, sentCount };
}

function hasEnoughHistory(state: SidebarPromoState, now: number): boolean {
  return (
    state.firstSentAt !== null &&
    state.sentCount >= FIRST_PROMO_MIN_MESSAGES &&
    now - state.firstSentAt >= FIRST_PROMO_MIN_AGE_MS
  );
}

function evergreenPromoDue(state: SidebarPromoState, now: number): boolean {
  if (!hasEnoughHistory(state, now)) return false;
  return state.lastDismissedAt === null || now - state.lastDismissedAt >= PROMO_COOLDOWN_MS;
}

function selectActiveSidebarPromo(input: {
  rules: readonly SidebarPromoRule[];
  state: SidebarPromoState;
  dismissed: ReadonlySet<string>;
  now: number;
}): string | null {
  for (const rule of input.rules) {
    if (rule.kind === "priority" && rule.eligible) return rule.id;
  }
  if (!evergreenPromoDue(input.state, input.now)) return null;
  for (const rule of input.rules) {
    if (rule.kind === "evergreen" && rule.eligible && !input.dismissed.has(rule.id)) return rule.id;
  }
  return null;
}

export function noteSidebarPromoMessageSent(now: number = Date.now()): void {
  const current = readSidebarPromoState();
  writeSidebarPromoState({
    ...current,
    firstSentAt: current.firstSentAt ?? now,
    sentCount: current.sentCount + 1,
  });
}

function isPromoStorageKey(key: string): boolean {
  return (
    key === SIDEBAR_PROMO_STATE_KEY || key.startsWith(SIDEBAR_PROMO_DISMISSED_PREFIX) || KNOWN_DISMISSED_KEYS.has(key)
  );
}

export function createSidebarPromoSchedule(options: {
  serverId: () => string | undefined;
  readStats: () => ((serverId: string) => Promise<SentMessageStats | null>) | undefined;
}) {
  const checkedServers = new Set<string>();

  onSettled(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.key === null || isPromoStorageKey(event.key)) notifyStateChanged();
    };
    window.addEventListener("storage", onStorage);
    return () => {
      window.removeEventListener("storage", onStorage);
    };
  });

  createEffect(
    () => ({ serverId: options.serverId(), readStats: options.readStats() }),
    ({ serverId, readStats }) => {
      if (!serverId || !readStats || checkedServers.has(serverId)) return;
      if (hasEnoughHistory(readSidebarPromoState(), Date.now())) return;
      checkedServers.add(serverId);
      void readStats(serverId)
        .then((stats) => {
          const current = readSidebarPromoState();
          const merged = mergeSentMessageStats(current, stats, Date.now());
          if (merged !== current) writeSidebarPromoState(merged);
        })
        .catch(() => {
          checkedServers.delete(serverId);
        });
    },
  );

  function recordDismissTime(): void {
    const now = Date.now();
    const current = readSidebarPromoState();
    const persisted = writeSidebarPromoState({ ...current, lastDismissedAt: now });
    sessionLastDismissedAt = persisted ? null : now;
  }

  return {
    activeId: (rules: readonly SidebarPromoRule[]): string | null => {
      stateVersion();
      return selectActiveSidebarPromo({
        rules,
        state: readSidebarPromoState(),
        dismissed: readDismissedPromoIds(rules),
        now: Date.now(),
      });
    },
    dismiss: (rule: Pick<SidebarPromoRule, "id" | "kind" | "dismissStorageKey">): void => {
      if (rule.kind === "evergreen") {
        const key = promoDismissStorageKey(rule);
        writeStored(key, "true");
        if (readStored(key) !== "true") sessionDismissedIds.add(rule.id);
      }
      recordDismissTime();
    },
    noteDismissed: recordDismissTime,
  };
}
