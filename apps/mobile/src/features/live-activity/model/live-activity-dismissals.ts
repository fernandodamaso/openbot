import { isDynamicRecord } from "@openbot/contracts/runtime-values";
import { File, Paths } from "expo-file-system";

export interface LiveActivityFailure {
  serverId: string;
  agentId: string;
  turnId: string;
}

export interface LiveActivityUnread {
  serverId: string;
  agentId: string;
  count: number;
  firstMessageId: string | null;
}

export interface LiveActivityDismissals {
  shown: { failure: LiveActivityFailure; startedAt: number } | null;
  dismissed: LiveActivityFailure[];
  shownUnread: { unread: LiveActivityUnread[]; startedAt: number } | null;
  dismissedUnread: LiveActivityUnread[];
  notifiedUnread: LiveActivityUnread[];
}

const FILE_NAME = "live-activity-dismissals.json";
const WRITE_DELAY_MS = 500;

let pendingSave: LiveActivityDismissals | null = null;
let saveTimer: ReturnType<typeof setTimeout> | null = null;
let writeGeneration = 0;
let saveChain: Promise<void> = Promise.resolve();

export function emptyLiveActivityDismissals(): LiveActivityDismissals {
  return { shown: null, dismissed: [], shownUnread: null, dismissedUnread: [], notifiedUnread: [] };
}

export async function loadLiveActivityDismissals(): Promise<LiveActivityDismissals> {
  try {
    const file = new File(Paths.document, FILE_NAME);
    if (!file.exists) return emptyLiveActivityDismissals();
    const saved = JSON.parse(await file.text());
    if (!isDynamicRecord(saved)) return emptyLiveActivityDismissals();
    const shown = isDynamicRecord(saved.shown) ? saved.shown : null;
    const shownUnread = isDynamicRecord(saved.shownUnread) ? saved.shownUnread : null;
    return {
      shown:
        shown && isFailure(shown.failure) && typeof shown.startedAt === "number"
          ? { failure: shown.failure, startedAt: shown.startedAt }
          : null,
      dismissed: Array.isArray(saved.dismissed) ? saved.dismissed.filter(isFailure) : [],
      shownUnread:
        shownUnread && Array.isArray(shownUnread.unread) && typeof shownUnread.startedAt === "number"
          ? { unread: shownUnread.unread.filter(isUnread), startedAt: shownUnread.startedAt }
          : null,
      dismissedUnread: Array.isArray(saved.dismissedUnread) ? saved.dismissedUnread.filter(isUnread) : [],
      notifiedUnread: Array.isArray(saved.notifiedUnread) ? saved.notifiedUnread.filter(isUnread) : [],
    };
  } catch {
    return emptyLiveActivityDismissals();
  }
}

function writeDismissalsNow(dismissals: LiveActivityDismissals): Promise<void> {
  const empty =
    !dismissals.shown &&
    dismissals.dismissed.length === 0 &&
    !dismissals.shownUnread &&
    dismissals.dismissedUnread.length === 0 &&
    dismissals.notifiedUnread.length === 0;
  const serialized = empty ? null : JSON.stringify(dismissals);
  const generation = writeGeneration;
  const write = saveChain.then(async () => {
    if (generation !== writeGeneration) return;
    try {
      const file = new File(Paths.document, FILE_NAME);
      if (serialized === null) {
        if (file.exists) file.delete();
        return;
      }
      await file.write(serialized);
    } catch {}
  });
  saveChain = write;
  return write;
}

export function flushLiveActivityDismissals(): void {
  if (saveTimer !== null) {
    clearTimeout(saveTimer);
    saveTimer = null;
  }
  const next = pendingSave;
  if (!next) return;
  pendingSave = null;
  void writeDismissalsNow(next);
}

export function saveLiveActivityDismissals(dismissals: LiveActivityDismissals): void {
  pendingSave = dismissals;
  if (saveTimer !== null) clearTimeout(saveTimer);
  saveTimer = setTimeout(flushLiveActivityDismissals, WRITE_DELAY_MS);
}

export function resetLiveActivityDismissals(): void {
  if (saveTimer !== null) {
    clearTimeout(saveTimer);
    saveTimer = null;
  }
  pendingSave = null;
  writeGeneration += 1;
  const resetGeneration = writeGeneration;
  try {
    const file = new File(Paths.document, FILE_NAME);
    if (file.exists) file.delete();
  } catch {}
  saveChain = saveChain.then(() => {
    if (resetGeneration !== writeGeneration) return;
    try {
      const file = new File(Paths.document, FILE_NAME);
      if (file.exists) file.delete();
    } catch {}
  });
}

export function sameLiveActivityFailure(left: LiveActivityFailure, right: LiveActivityFailure): boolean {
  return left.serverId === right.serverId && left.agentId === right.agentId && left.turnId === right.turnId;
}

export function stillDismissedUnread(
  dismissed: readonly LiveActivityUnread[],
  current: readonly LiveActivityUnread[],
): LiveActivityUnread[] {
  return dismissed.filter((entry) => {
    const now = current.find((other) => sameUnreadAgent(other, entry));
    return !now || now.firstMessageId === entry.firstMessageId;
  });
}

export function unreadAllDismissed(
  dismissed: readonly LiveActivityUnread[],
  current: readonly LiveActivityUnread[],
): boolean {
  return current.length > 0 && withoutUnread(current, dismissed).length === 0;
}

export function withoutUnread(
  current: readonly LiveActivityUnread[],
  known: readonly LiveActivityUnread[],
): LiveActivityUnread[] {
  return current.filter(
    (entry) =>
      !known.some(
        (other) =>
          sameUnreadAgent(other, entry) && other.firstMessageId === entry.firstMessageId && other.count >= entry.count,
      ),
  );
}

export function withNotifiedUnread(
  known: readonly LiveActivityUnread[],
  current: readonly LiveActivityUnread[],
  notified: ReadonlySet<string>,
): LiveActivityUnread[] {
  const added = withoutUnread(current, known).filter((entry) => notified.has(entry.agentId));
  return [...known.filter((entry) => !added.some((other) => sameUnreadAgent(other, entry))), ...added];
}

function sameUnreadAgent(left: LiveActivityUnread, right: LiveActivityUnread): boolean {
  return left.serverId === right.serverId && left.agentId === right.agentId;
}

function isFailure(value: unknown): value is LiveActivityFailure {
  return (
    isDynamicRecord(value) &&
    typeof value.serverId === "string" &&
    typeof value.agentId === "string" &&
    typeof value.turnId === "string"
  );
}

function isUnread(value: unknown): value is LiveActivityUnread {
  return (
    isDynamicRecord(value) &&
    typeof value.serverId === "string" &&
    typeof value.agentId === "string" &&
    typeof value.count === "number" &&
    (typeof value.firstMessageId === "string" || value.firstMessageId === null)
  );
}
