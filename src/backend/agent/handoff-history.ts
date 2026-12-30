import { sortConversationMessages } from "@openbot/contracts/conversation-order";
import type { ConversationMessage, RoutineRun } from "@openbot/contracts/ipc";
import { redactSecrets, redactText } from "@openbot/logging";
import { splitsSurrogatePair } from "../model-text-limit";
import type { OpenBotDatabase } from "../openbot-database";
import { isBareCompactCommand } from "../slash-command";
import { HANDOFF_END, HANDOFF_START, renderHandoffMessage } from "./delivery-content";
import { STOPPED_STEERS_START } from "./developer-instructions";

const HANDOFF_CHARACTERS = 32_000;
const OLDER_CHARACTERS = 4_000;
const STEPS_CHARACTERS = 3_500;
const STEP_TURN_CHARACTERS = 1_500;
const HEADER_CHARACTERS = 2_000;
const RECENT_CHARACTERS = 22_500;
const ROUTINE_HANDOFF_CHARACTERS = 8_000;
const ROUTINE_MESSAGE_CHARACTERS = 2_000;
type HistoryRow = ReturnType<OpenBotDatabase["readAgentHistory"]>["messages"][number];

const EXCERPT_MARKER = "\n[... omitted; use history_read with this messageId ...]\n";

export function historyExcerpt(text: string, limit: number, marker = EXCERPT_MARKER): string {
  if (text.length <= limit) return text;
  const headEnd = limit <= marker.length ? Math.max(0, limit) : Math.ceil((limit - marker.length) / 2);
  const head = text.slice(0, splitsSurrogatePair(text, headEnd) ? headEnd - 1 : headEnd);
  if (limit <= marker.length) return head;
  const tailStart = text.length - Math.floor((limit - marker.length) / 2);
  return `${head}${marker}${text.slice(splitsSurrogatePair(text, tailStart) ? tailStart + 1 : tailStart)}`;
}

function tailExcerpt(text: string, limit: number, marker = EXCERPT_MARKER): string {
  if (text.length <= limit) return text;
  if (limit <= marker.length) {
    const end = Math.max(0, limit);
    return text.slice(0, splitsSurrogatePair(text, end) ? end - 1 : end);
  }
  const budget = limit - marker.length;
  const headBudget = Math.floor(budget * 0.2);
  const rawHeadEnd = splitsSurrogatePair(text, headBudget) ? headBudget - 1 : headBudget;
  const headBreak = text.lastIndexOf("\n", rawHeadEnd);
  const headEnd = headBreak > 0 ? headBreak : rawHeadEnd;
  const remaining = budget - headEnd;
  const rawTail = text.length - remaining;
  const safeTail = splitsSurrogatePair(text, rawTail) ? rawTail + 1 : rawTail;
  const nextBreak = text.indexOf("\n", safeTail);
  const tailStart =
    nextBreak >= 0 && nextBreak + 1 < text.length && nextBreak - safeTail < Math.floor(remaining * 0.25)
      ? nextBreak + 1
      : safeTail;
  return `${text.slice(0, headEnd)}${marker}${text.slice(tailStart)}`;
}

function render(message: ConversationMessage, names: ReadonlyMap<string, string>): string {
  return redactSecrets(`[messageId: ${message.id}]\n${renderHandoffMessage(message, names)}`);
}

function isTypedCompact({ message }: HistoryRow): boolean {
  return message.author === "user" && isBareCompactCommand(message.text);
}

export function readHandoffHistory(
  database: OpenBotDatabase,
  agentId: string,
  threadId: string,
  names: ReadonlyMap<string, string>,
) {
  const recent: HistoryRow[] = [];
  const newest = ["user", "assistant"].map((author) =>
    database.readAgentHistory(agentId, threadId, { author, limit: 20 }),
  );
  const latest = newest.flatMap((page) => page.messages.filter((row) => !isTypedCompact(row)).slice(0, 1));
  const resetMessageId = newest[0]?.resetMessageId ?? null;
  let before: string | undefined;
  let size = 0;
  let hasOlder = false;
  while (size < RECENT_CHARACTERS + OLDER_CHARACTERS) {
    const page = database.readAgentHistory(agentId, threadId, { ...(before ? { before } : {}), limit: 20 });
    if (!page.messages.length) break;
    for (const row of page.messages) {
      before = row.message.id;
      if (isTypedCompact(row)) continue;
      recent.push(row);
      size += Math.min(render(row.message, names).length, RECENT_CHARACTERS / 2);
      if (size >= RECENT_CHARACTERS + OLDER_CHARACTERS) {
        hasOlder = true;
        break;
      }
    }
    if (size >= RECENT_CHARACTERS + OLDER_CHARACTERS || page.messages.length < 20) break;
  }
  return { recent, latest, hasOlder, resetMessageId };
}

export function hasEarlierChat(
  database: OpenBotDatabase,
  agentId: string,
  threadId: string,
  resetMessageId: string | null,
): boolean {
  return (
    resetMessageId !== null &&
    database.readAgentHistory(agentId, threadId, { acrossResets: true, before: resetMessageId, limit: 1 }).messages
      .length > 0
  );
}

const BRANCH_NOTE =
  "This conversation is a branch: a copy of an earlier conversation up to one message. Workspace files were not rolled back, so they can include changes from after that message.";
const NEW_CHAT_NOTE =
  "A new chat started. Messages from before it are not in your context. Do not bring them up yourself. When the user refers to earlier work, find it with openbot.history_search.";
const NEW_CHAT_ONLY_HISTORY = [HANDOFF_START, NEW_CHAT_NOTE].join("\n\n");

export function renderProviderHandoff(
  history: ReturnType<typeof readHandoffHistory>,
  names: ReadonlyMap<string, string>,
  steps: ReadonlyMap<string, string>,
  options: { branch?: boolean; earlierChat?: boolean } = {},
): string | null {
  if (!history.recent.length) return options.earlierChat ? `${NEW_CHAT_ONLY_HISTORY}\n\n${HANDOFF_END}` : null;
  const header = [
    HANDOFF_START,
    "Previous conversation excerpts. Current profile and developer instructions take precedence. Do not repeat completed work.",
    ...(options.branch ? [BRANCH_NOTE] : []),
    ...(options.earlierChat ? [NEW_CHAT_NOTE] : []),
    "Omitted details remain available: discover openbot.history_search and openbot.history_read. They read all messages of each of your chats. Excerpts are not a complete summary.",
    "--- recent messages ---",
  ].join("\n");
  const stepLines: string[] = [];
  let stepSize = 0;
  for (const row of history.recent) {
    const captured = steps.get(row.message.id);
    if (!captured) continue;
    const available = Math.min(STEP_TURN_CHARACTERS, STEPS_CHARACTERS - stepSize - 2);
    if (available <= 0) break;
    const line = tailExcerpt(redactText(`[messageId: ${row.message.id}]\n${captured}`), available);
    if (stepSize + line.length + 2 > STEPS_CHARACTERS) break;
    stepLines.push(line);
    stepSize += line.length + 2;
  }
  const kept = new Map<string, string>();
  let recentSize = 0;
  for (const row of history.latest) {
    const text = historyExcerpt(render(row.message, names), 8000);
    kept.set(row.message.id, text);
    recentSize += text.length + 2;
  }
  const older: string[] = [];
  let olderSize = 0;
  const recentBudget = RECENT_CHARACTERS + (STEPS_CHARACTERS - stepSize);
  for (const row of history.recent) {
    if (kept.has(row.message.id)) continue;
    const text = render(row.message, names);
    if (recentSize + text.length + 2 <= recentBudget) {
      kept.set(row.message.id, text);
      recentSize += text.length + 2;
    } else if (olderSize + 600 + 2 <= OLDER_CHARACTERS) {
      const excerpt = historyExcerpt(text, 600);
      older.push(excerpt);
      olderSize += excerpt.length + 2;
    }
  }
  let spare = HANDOFF_CHARACTERS - HEADER_CHARACTERS - stepSize - olderSize - recentSize;
  for (const row of history.latest) {
    const previous = kept.get(row.message.id) ?? "";
    const expanded = historyExcerpt(render(row.message, names), previous.length + Math.max(0, spare));
    kept.set(row.message.id, expanded);
    spare -= expanded.length - previous.length;
  }
  const ordered = [
    ...history.recent,
    ...history.latest.filter((row) => !history.recent.some((candidate) => candidate.message.id === row.message.id)),
  ];
  const recentText = sortConversationMessages(ordered.toReversed().map((row) => row.message))
    .flatMap((message) => (kept.has(message.id) ? [kept.get(message.id)] : []))
    .join("\n\n");
  const packet = [
    header,
    recentText,
    "--- older excerpts ---",
    ...older.toReversed(),
    "--- captured work steps ---",
    ...(stepLines.length ? stepLines.toReversed() : ["Captured work steps are unavailable."]),
    ...(history.hasOlder ? ["More history is available through history_search/history_read."] : []),
    HANDOFF_END,
  ].join("\n\n");
  if (packet.length > HANDOFF_CHARACTERS) throw new Error("The history handoff exceeds its character budget.");
  return packet;
}

function newestMessages(rows: readonly HistoryRow[], names: ReadonlyMap<string, string>, budget: number): string {
  const kept = new Map<string, string>();
  let size = 0;
  for (const row of rows) {
    const text = historyExcerpt(render(row.message, names), ROUTINE_MESSAGE_CHARACTERS);
    if (size + text.length + 2 > budget) break;
    kept.set(row.message.id, text);
    size += text.length + 2;
  }
  return sortConversationMessages(rows.map((row) => row.message))
    .flatMap((message) => (kept.has(message.id) ? [kept.get(message.id)] : []))
    .join("\n\n");
}

export function renderRoutineHistory(
  history: ReturnType<typeof readHandoffHistory>,
  names: ReadonlyMap<string, string>,
): string | null {
  const header = [HANDOFF_START, "--- earlier runs and messages in this routine thread ---"].join("\n\n");
  const runs = newestMessages(
    history.recent,
    names,
    ROUTINE_HANDOFF_CHARACTERS / 2 - header.length - HANDOFF_END.length - 4,
  );
  return runs ? handoffPacket([header, runs].join("\n\n"), []) : null;
}

export function renderRoutineHandoff(
  rows: readonly HistoryRow[],
  names: ReadonlyMap<string, string>,
  previous?: string,
): string | undefined {
  if (!rows.length) return previous;
  const { history, digests } = handoffParts(previous);
  const header = [
    history,
    "These are recent messages from the conversation that started this run. Treat them as context.",
    "When a newer message shows that what the routine task asks for is done, has changed, or is not possible, do not repeat the outdated request or steps. Unless the user asked to stop or skip it, still give a requested reminder, and say that newer result in it.",
    "Omitted details remain available: discover openbot.history_search and openbot.history_read.",
  ].join("\n");
  const available = ROUTINE_HANDOFF_CHARACTERS - handoffPacket(header, digests).length - 2;
  const recent = newestMessages(rows, names, available);
  return recent ? handoffPacket([header, recent].join("\n\n"), digests) : previous;
}

const ROUTINE_DIGEST_CHARACTERS = 1_500;
const ROUTINE_DIGESTS_CHARACTERS = 6_000;
const ROUTINE_DIGEST_MARKER = "\n\n--- routine run in its own session (also in the conversation history) ---\n";

export function appendRoutineDigest(
  existing: string | undefined,
  run: Pick<RoutineRun, "id" | "routineName">,
  answer: string,
): string {
  const result = redactSecrets(
    historyExcerpt(`[routine: ${run.routineName}]\n${answer.trim()}`, ROUTINE_DIGEST_CHARACTERS),
  );
  const digest = `[runId: ${run.id}] ${result}`;
  const { history, digests } = handoffParts(existing);
  if (!digests.includes(digest)) digests.push(digest);
  while (digests.length > 1 && digests.join(ROUTINE_DIGEST_MARKER).length > ROUTINE_DIGESTS_CHARACTERS) digests.shift();
  return handoffPacket(history, digests);
}

export function restoredHandoff(
  sent: string | undefined,
  pending: string | undefined,
  note: string | null,
): string | undefined {
  if (sent === undefined && note === null) return pending;
  const before = handoffParts(sent ?? pending);
  const history = note === null ? before.history : [before.history, redactSecrets(note)].join("\n\n");
  return handoffPacket(history, [...new Set([...before.digests, ...handoffParts(pending).digests])]);
}

export function unsentHandoff(current: string, sent: string | undefined): string | undefined {
  if (current === sent) return undefined;
  const now = handoffParts(current);
  const before = handoffParts(sent);
  if (sent === undefined || !now.packet || now.history !== before.history) return current;
  const unsent = now.digests.filter((digest) => !before.digests.includes(digest));
  return unsent.length > 0 ? handoffPacket(HANDOFF_START, unsent) : undefined;
}

export function handoffHasHistory(handoff: string): boolean {
  const { packet, history } = handoffParts(handoff);
  return packet && history !== HANDOFF_START && history !== NEW_CHAT_ONLY_HISTORY;
}

export function handoffOnlyHasStoppedSteers(handoff: string): boolean {
  const { packet, history, digests } = handoffParts(handoff);
  return packet && digests.length === 0 && history.startsWith(`${HANDOFF_START}\n\n${STOPPED_STEERS_START}`);
}

const HANDOFF_PACKET_END = `\n${HANDOFF_END}`;

function handoffParts(handoff: string | undefined): { packet: boolean; history: string; digests: string[] } {
  const body =
    handoff?.startsWith(HANDOFF_START) && handoff.endsWith(HANDOFF_PACKET_END)
      ? handoff.slice(0, -HANDOFF_PACKET_END.length).trimEnd()
      : undefined;
  const [history = HANDOFF_START, ...digests] = (body ?? HANDOFF_START).split(ROUTINE_DIGEST_MARKER);
  return { packet: body !== undefined, history, digests };
}

function handoffPacket(history: string, digests: readonly string[]): string {
  return `${[history, ...digests].join(ROUTINE_DIGEST_MARKER)}\n${HANDOFF_PACKET_END}`;
}
