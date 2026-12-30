import type { AppFormat, AppTranslate } from "@openbot/i18n";
import type { AgentMessage, ChatActionMarkerModel, RoutineRunMarkerModel } from "../../data";
import { dayMarkerLabel } from "./chat-day-markers";

const CHAT_GROUPING_WINDOW_MS = 5 * 60_000;

const CHAT_TIME_GAP_MS = 15 * 60_000;

const TIMESTAMP_CACHE_LIMIT = 2_048;

interface CachedTimestamp {
  ms: number;
  localDay: number;
}

const timestampCache = new Map<string, CachedTimestamp>();

function timestampInfo(iso: string): CachedTimestamp {
  const cached = timestampCache.get(iso);
  if (cached !== undefined) return cached;
  const ms = Date.parse(iso);
  let localDay = Number.NaN;
  if (!Number.isNaN(ms)) {
    const date = new Date(ms);
    localDay = date.getFullYear() * 10_000 + date.getMonth() * 100 + date.getDate();
  }
  const entry: CachedTimestamp = { ms, localDay };
  if (timestampCache.size >= TIMESTAMP_CACHE_LIMIT) timestampCache.clear();
  timestampCache.set(iso, entry);
  return entry;
}

function crossesCalendarDay(previousIso: string, currentIso: string): boolean {
  const current = timestampInfo(currentIso);
  if (Number.isNaN(current.ms)) return false;
  const previous = timestampInfo(previousIso);
  return Number.isNaN(previous.ms) || previous.localDay !== current.localDay;
}

const ACTIVITY_MARKER_KINDS: ReadonlySet<ChatActionMarkerModel["kind"]> = new Set([
  "agent-message",
  "agent-message-group",
  "routine-run",
  "routine-run-group",
  "activity-group",
]);

function drawsOwnTime(message: AgentMessage): boolean {
  const marker = message.actionMarker;
  if (!marker || !ACTIVITY_MARKER_KINDS.has(marker.kind)) return false;
  return marker.kind !== "routine-run" || !marker.card;
}

function rowEndedAt(message: AgentMessage): string | undefined {
  if (message.meetTranscript) return message.meetTranscript.lastMessageAt;
  const marker = message.actionMarker;
  return marker?.kind === "routine-run-cards" ? marker.runs.at(-1)?.marker.timestamp : marker?.timestamp;
}

function pauseStartedAt(previous: AgentMessage, currentIso: string): string | undefined {
  const endedAt = rowEndedAt(previous);
  if (endedAt === undefined) return previous.createdAt;
  return timestampInfo(endedAt).ms > timestampInfo(currentIso).ms ? currentIso : endedAt;
}

export function timeMarkerLabel(
  previous: AgentMessage | undefined,
  current: AgentMessage,
  options: { t: AppTranslate; format: AppFormat; showGaps: boolean },
): string | null {
  const { t, format, showGaps } = options;
  if (current.createdAt === undefined) return previous === undefined ? (current.time ?? t("chat.day.now")) : null;
  const currentInfo = timestampInfo(current.createdAt);
  if (Number.isNaN(currentInfo.ms)) return null;
  if (previous !== undefined && previous.createdAt !== undefined) {
    const previousInfo = timestampInfo(previous.createdAt);
    const sameDay = !Number.isNaN(previousInfo.ms) && previousInfo.localDay === currentInfo.localDay;
    if (sameDay) {
      if (!showGaps || (drawsOwnTime(previous) && drawsOwnTime(current))) return null;
      const pauseIso = pauseStartedAt(previous, current.createdAt);
      if (pauseIso !== undefined) {
        const pauseInfo = timestampInfo(pauseIso);
        if (
          !Number.isNaN(pauseInfo.ms) &&
          pauseInfo.localDay === currentInfo.localDay &&
          Math.abs(currentInfo.ms - pauseInfo.ms) < CHAT_TIME_GAP_MS
        ) {
          return null;
        }
      }
      return dayMarkerLabel(pauseIso, current.createdAt, { t, format, gapMs: CHAT_TIME_GAP_MS });
    }
  }
  const newDay = dayMarkerLabel(previous?.createdAt, current.createdAt, { t, format });
  if (newDay !== null || previous === undefined || !showGaps) return newDay;
  if (drawsOwnTime(previous) && drawsOwnTime(current)) return null;
  return dayMarkerLabel(pauseStartedAt(previous, current.createdAt), current.createdAt, {
    t,
    format,
    gapMs: CHAT_TIME_GAP_MS,
  });
}

export interface SenderRunRow {
  author: string;
  createdAt?: string;
  turnId?: string;
}

function withinGroupingWindow(previousIso: string | undefined, currentIso: string | undefined): boolean {
  if (previousIso === undefined || currentIso === undefined) return false;
  const previous = timestampInfo(previousIso).ms;
  const current = timestampInfo(currentIso).ms;
  if (Number.isNaN(previous) || Number.isNaN(current)) return false;
  return current - previous <= CHAT_GROUPING_WINDOW_MS;
}

export function continuesSenderRun(
  previous: SenderRunRow | undefined,
  current: SenderRunRow,
  options: { previousDrawsTime: boolean; startsDay: boolean },
): boolean {
  if (previous === undefined || !options.previousDrawsTime || options.startsDay) return false;
  if (previous.author !== current.author) return false;
  if (previous.turnId !== undefined && previous.turnId === current.turnId) return true;
  return withinGroupingWindow(previous.createdAt, current.createdAt);
}

export function routineCards(marker: ChatActionMarkerModel | undefined): readonly RoutineRunMarkerModel[] | undefined {
  if (marker?.kind === "routine-run-cards") return marker.runs.map((run) => run.marker);
  return marker?.kind === "routine-run" && marker.card ? [marker] : undefined;
}

export function groupRoutineCards(
  messages: readonly AgentMessage[],
  firstUnreadMessageId?: string | null,
): AgentMessage[] {
  const rows: AgentMessage[] = [];
  let runs: Array<{ id: string; marker: RoutineRunMarkerModel }> = [];
  const closeGroup = () => {
    const first = runs[0];
    const row = rows.at(-1);
    if (runs.length > 1 && first && row) {
      rows[rows.length - 1] = {
        ...row,
        actionMarker: { kind: "routine-run-cards", runs, timestamp: first.marker.timestamp },
      };
    }
    runs = [];
  };
  for (const message of messages) {
    const marker = message.actionMarker;
    if (marker?.kind !== "routine-run" || !marker.card) {
      if (runs.length) closeGroup();
      rows.push(message);
      continue;
    }
    const previous = runs.at(-1);
    if (
      previous &&
      (message.id === firstUnreadMessageId || crossesCalendarDay(previous.marker.timestamp, marker.timestamp))
    )
      closeGroup();
    if (runs.length === 0) rows.push(message);
    runs.push({ id: message.id, marker });
  }
  closeGroup();
  return rows;
}

export function groupedMessageIds(message: AgentMessage | undefined): string | undefined {
  if (message?.meetTranscript) return message.meetTranscript.ids.join(" ");
  return message?.actionMarker ? markerMessageIds(message.actionMarker) : undefined;
}

function markerMessageIds(marker: ChatActionMarkerModel): string | undefined {
  if (marker.kind === "agent-message-group") return marker.messages.map((entry) => entry.id).join(" ");
  if (marker.kind === "routine-run-group" || marker.kind === "routine-run-cards")
    return marker.runs.flatMap((entry) => [entry.id, ...(entry.marker.foldedReport?.messageIds ?? [])]).join(" ");
  if (marker.kind === "skill-lifecycle") return marker.installMessageIds?.join(" ");
  if (marker.kind === "activity-group" && !marker.expanded)
    return marker.entries.map((entry) => markerMessageIds(entry.marker) ?? entry.id).join(" ");
  return undefined;
}
