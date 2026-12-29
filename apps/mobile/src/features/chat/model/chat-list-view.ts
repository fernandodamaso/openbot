import type { AttachmentSummary } from "@openbot/contracts/ipc";
import type { AppFormat, MobileTranslate } from "@openbot/i18n/mobile";
import { chatDayLabels } from "./chat-day-markers";
import {
  answersAbovePlacedFiles,
  type ChatMarkerGroup,
  type ChatMessage,
  groupActivityRows,
  groupExchangeMarkers,
  groupRoutineRunMarkers,
} from "./chat-messages";
import { startOfDay } from "./message-time";

export type ChatListRow = ChatMessage | ChatMarkerGroup;

export interface ChatListViewInput {
  messages: readonly ChatMessage[];
  shown: (message: ChatMessage) => boolean;
  focusMessageId: string | null;
  focusUnread: boolean;
  unreadMessageIds: ReadonlySet<string> | null;
  branchRowId: string | undefined;
  text: { t: MobileTranslate; format: AppFormat };
  hasOlder: boolean;
  viewableImage: (attachment: AttachmentSummary) => boolean;
}

export interface ChatListView {
  rows: ChatListRow[];
  dayLabels: ReadonlyMap<string, string>;
  images: AttachmentSummary[];
}

function listed(input: ChatListViewInput, message: ChatMessage): boolean {
  return (
    input.shown(message) ||
    (message.kind !== "thinking" && (message.id === input.focusMessageId || message.id === input.branchRowId))
  );
}

function listRows(input: ChatListViewInput): ChatListRow[] {
  const { messages, focusMessageId, focusUnread, unreadMessageIds, branchRowId } = input;
  const stops = {
    unreadMessageIds,
    focusMessageId: focusUnread ? null : focusMessageId,
    branchRowId: branchRowId ?? null,
  };
  return groupActivityRows(
    groupRoutineRunMarkers(groupExchangeMarkers(messages.filter((message) => listed(input, message))), stops),
    stops,
  );
}

function listImages(rows: readonly ChatListRow[], viewable: ChatListViewInput["viewableImage"]): AttachmentSummary[] {
  return rows.flatMap((row) => (row.kind === "message" ? (row.attachments ?? []).filter(viewable) : []));
}

function listDayLabels(rows: readonly ChatListRow[], input: ChatListViewInput, now: Date) {
  const placedFiles = answersAbovePlacedFiles(rows);
  const timed = placedFiles.size === 0 ? rows : rows.filter((row) => !placedFiles.has(row.id));
  return chatDayLabels(timed, input.text, { hasOlder: input.hasOlder, now });
}

function fullView(input: ChatListViewInput, now: Date): ChatListView {
  const rows = listRows(input);
  return { rows, dayLabels: listDayLabels(rows, input, now), images: listImages(rows, input.viewableImage) };
}

interface ViewEntry {
  input: ChatListViewInput;
  day: string;
  view: ChatListView;
}

const RECENT_VIEWS = 4;
const recentViews: ViewEntry[] = [];

const UNGROUPED_KINDS: ReadonlySet<ChatMessage["kind"]> = new Set([
  "message",
  "thinking",
  "plan",
  "subagents",
  "memory-changes",
  "question",
  "no-answer",
  "plan-stopped",
  "app-suggestion",
  "proactivity-setting",
  "usage-reading",
  "mcp-sign-in",
  "skill-suggestion",
  "custom-widget",
  "dashboard-page",
  "skill",
  "site",
  "notice",
  "compaction",
]);

function sameSettings(before: ChatListViewInput, after: ChatListViewInput): boolean {
  return (
    before.shown === after.shown &&
    before.focusMessageId === after.focusMessageId &&
    before.focusUnread === after.focusUnread &&
    before.unreadMessageIds === after.unreadMessageIds &&
    before.branchRowId === after.branchRowId &&
    before.text.t === after.text.t &&
    before.text.format === after.text.format &&
    before.hasOlder === after.hasOlder &&
    before.viewableImage === after.viewableImage
  );
}

function rowCreatedAt(row: ChatMessage): string | undefined {
  return "createdAt" in row ? row.createdAt : undefined;
}

function rowAttachments(row: ChatMessage): readonly AttachmentSummary[] | undefined {
  return row.kind === "message" ? row.attachments : undefined;
}

function changedRowIndices(before: readonly ChatMessage[], after: readonly ChatMessage[]): number[] | null {
  if (before.length !== after.length) return null;
  const changed: number[] = [];
  for (let index = 0; index < after.length; index += 1) {
    const previous = before[index];
    const next = after[index];
    if (previous === next) continue;
    if (!previous || !next || previous.id !== next.id || previous.kind !== next.kind) return null;
    if (!UNGROUPED_KINDS.has(next.kind)) return null;
    changed.push(index);
  }
  return changed;
}

function streamedView(entry: ViewEntry, input: ChatListViewInput, now: Date): ChatListView | null {
  const changed = changedRowIndices(entry.input.messages, input.messages);
  if (!changed) return null;
  let rows: ChatListRow[] | undefined;
  let sameTimes = true;
  let sameAttachments = true;
  for (const index of changed) {
    const before = entry.input.messages[index];
    const after = input.messages[index];
    if (!before || !after) return null;
    const shown = listed(input, after);
    if (shown !== listed(entry.input, before)) return null;
    if (!shown) continue;
    rows ??= entry.view.rows.slice();
    const position = rows.lastIndexOf(before);
    if (position < 0) return null;
    rows[position] = after;
    sameTimes &&= rowCreatedAt(before) === rowCreatedAt(after);
    sameAttachments &&= rowAttachments(before) === rowAttachments(after);
  }
  if (!rows) return entry.view;
  return {
    rows,
    dayLabels: sameTimes ? entry.view.dayLabels : listDayLabels(rows, input, now),
    images: sameAttachments ? entry.view.images : listImages(rows, input.viewableImage),
  };
}

export function chatListView(input: ChatListViewInput, now = new Date()): ChatListView {
  const day = `${startOfDay(now)}:${now.getTimezoneOffset()}`;
  const entry = recentViews.find((item) => item.day === day && sameSettings(item.input, input));
  const view = (entry && streamedView(entry, input, now)) ?? fullView(input, now);
  if (entry) recentViews.splice(recentViews.indexOf(entry), 1);
  recentViews.unshift({ input, day, view });
  recentViews.length = Math.min(recentViews.length, RECENT_VIEWS);
  return view;
}
