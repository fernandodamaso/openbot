import type { AgentProviderRef } from "@openbot/contracts/agent-providers";
import {
  claudeAsideNotesWithLaterNote,
  isAcpNoteItemId,
  isChatProgressItemId,
  isNarrationItemId,
  isProgressBubbleItemId,
  type NarrationItem,
  showsNarration,
  steerAnswerNoteIds,
  type TurnTimelineEntry,
} from "@openbot/contracts/conversation-narration";
import type { AgentMessage } from "@openbot/ui/data";
import { placeFilesBelowAnswers } from "@openbot/ui/features/conversation/file-rows";
import { formatMessageTime } from "../../app-message-projection";
import { withoutWaitWakes } from "./routine-run-timeline";
import {
  liftedVisualIds,
  mayLiftVisual,
  sameList,
  type TurnAnswer,
  type TurnAnswerLookup,
  turnAnswers,
} from "./turn-steps";

export type NarrationItemFilter = (
  item: NarrationItem,
  provider: AgentProviderRef | undefined,
  lifted: ReadonlySet<string>,
  asidesWithLaterNote: ReadonlySet<string>,
) => boolean;

const progressNote: NarrationItemFilter = (item, provider) => isProgressBubbleItemId(item.id, provider);

const visualUpdate: NarrationItemFilter = (item, _provider, lifted) => lifted.has(item.id);

export function visualUpdateOrSteerAnswer(steerAnswers: ReadonlySet<string>): NarrationItemFilter {
  if (steerAnswers.size === 0) return visualUpdate;
  return (item, provider, lifted, asidesWithLaterNote) =>
    steerAnswers.has(item.id) || visualUpdate(item, provider, lifted, asidesWithLaterNote);
}

function turnTimelineEntries(message: AgentMessage): TurnTimelineEntry[] {
  const turnId = message.turnId;
  if (turnId === undefined) return [];
  if (message.kind === "thinking")
    return (message.items ?? []).flatMap((text, index): TurnTimelineEntry[] => {
      const id = message.itemIds?.[index];
      const createdAt = message.itemCreatedAt?.[index];
      if (!id || !createdAt) return [];
      return [{ kind: "note", turnId, createdAt, id, text, streaming: message.itemStreaming?.[index] === true }];
    });
  const { id, createdAt, turnStartedAt } = message;
  if ((message.author !== "you" && message.exchange?.direction !== "incoming") || !createdAt) return [];
  const fromPerson = !message.exchange && !message.routine;
  return [{ kind: "input", turnId, id, createdAt, turnStartedAt, steered: message.steered === true, fromPerson }];
}

export function steerAnswerIds(messages: readonly AgentMessage[]): ReadonlySet<string> {
  return steerAnswerNoteIds(messages.flatMap(turnTimelineEntries));
}

export const progressOrVisualUpdate: NarrationItemFilter = (item, provider, lifted, asidesWithLaterNote) =>
  progressNote(item, provider, lifted, asidesWithLaterNote) ||
  visualUpdate(item, provider, lifted, asidesWithLaterNote);

const chatProgressOrVisualUpdate: NarrationItemFilter = (item, provider, lifted, asidesWithLaterNote) =>
  isChatProgressItemId(item.id, provider, asidesWithLaterNote) ||
  visualUpdate(item, provider, lifted, asidesWithLaterNote);

const chatProgressAcpNoteOrVisualUpdate: NarrationItemFilter = (item, provider, lifted, asidesWithLaterNote) =>
  (!item.streaming && isAcpNoteItemId(item.id, provider)) ||
  chatProgressOrVisualUpdate(item, provider, lifted, asidesWithLaterNote);

export function agentChatUpdate(showAcpNotes: boolean): NarrationItemFilter {
  return showAcpNotes ? chatProgressAcpNoteOrVisualUpdate : chatProgressOrVisualUpdate;
}

interface NarrationInputs {
  readonly items: readonly string[];
  readonly itemIds: readonly (string | undefined)[];
  readonly itemCreatedAt: readonly (string | undefined)[];
  readonly itemStreaming: readonly (boolean | undefined)[];
  readonly turnId: string | undefined;
  readonly senderAgentId: string | undefined;
  readonly time: string;
  readonly animate: boolean | undefined;
  readonly provider: AgentProviderRef | undefined;
  readonly shownItem: NarrationItemFilter;
  readonly answerTexts: readonly string[];
  readonly answerAt: string | undefined;
}

const EMPTY_NARRATION_ROWS: AgentMessage[] = [];
const knownNarration = new WeakMap<AgentMessage, { inputs: NarrationInputs; rows: AgentMessage[] }>();

function narrationInputs(
  thinking: AgentMessage,
  provider: AgentProviderRef | undefined,
  shownItem: NarrationItemFilter,
  answer: TurnAnswer | undefined,
): NarrationInputs {
  const items = thinking.items ?? [];
  return {
    items: [...items],
    itemIds: items.map((_, index) => thinking.itemIds?.[index]),
    itemCreatedAt: items.map((_, index) => thinking.itemCreatedAt?.[index]),
    itemStreaming: items.map((_, index) => thinking.itemStreaming?.[index]),
    turnId: thinking.turnId,
    senderAgentId: thinking.senderAgentId,
    time: thinking.time,
    animate: thinking.animate,
    provider,
    shownItem,
    answerTexts: [...(answer?.texts ?? [])],
    answerAt: answer?.at,
  };
}

function sameNarrationInputs(left: NarrationInputs, right: NarrationInputs): boolean {
  return (
    left.turnId === right.turnId &&
    left.senderAgentId === right.senderAgentId &&
    left.time === right.time &&
    left.animate === right.animate &&
    left.provider === right.provider &&
    left.shownItem === right.shownItem &&
    left.answerAt === right.answerAt &&
    sameList(left.items, right.items) &&
    sameList(left.itemIds, right.itemIds) &&
    sameList(left.itemCreatedAt, right.itemCreatedAt) &&
    sameList(left.itemStreaming, right.itemStreaming) &&
    sameList(left.answerTexts, right.answerTexts)
  );
}

export function narrationRows(
  thinking: AgentMessage,
  provider: AgentProviderRef | undefined,
  shownItem: NarrationItemFilter = progressNote,
  answers?: TurnAnswerLookup,
): AgentMessage[] {
  if (!thinking.items?.length) return EMPTY_NARRATION_ROWS;
  if (shownItem === visualUpdate && !mayLiftVisual(thinking)) return EMPTY_NARRATION_ROWS;
  if (answers === undefined) return freshNarrationRows(thinking, provider, shownItem, answers);
  const answer = thinking.turnId === undefined ? undefined : answers.get(thinking.turnId);
  const inputs = narrationInputs(thinking, provider, shownItem, answer);
  const known = knownNarration.get(thinking);
  if (known && sameNarrationInputs(known.inputs, inputs)) return known.rows;
  const fresh = freshNarrationRows(thinking, provider, shownItem, answers);
  const rows = known && sameRows(known.rows, fresh) ? known.rows : fresh;
  knownNarration.set(thinking, { inputs, rows });
  return rows;
}

export function sameRow(left: AgentMessage, right: AgentMessage | undefined): boolean {
  return (
    right !== undefined &&
    left.id === right.id &&
    left.turnId === right.turnId &&
    left.senderAgentId === right.senderAgentId &&
    left.body === right.body &&
    left.time === right.time &&
    left.createdAt === right.createdAt &&
    left.streaming === right.streaming &&
    left.animate === right.animate
  );
}

function sameRows(left: readonly AgentMessage[], right: readonly AgentMessage[]): boolean {
  return left.length === right.length && left.every((row, index) => sameRow(row, right[index]));
}

function freshNarrationRows(
  thinking: AgentMessage,
  provider: AgentProviderRef | undefined,
  shownItem: NarrationItemFilter,
  answers: TurnAnswerLookup | undefined,
): AgentMessage[] {
  const items = thinking.items ?? [];
  const rows: AgentMessage[] = [];
  const answer = thinking.turnId === undefined ? undefined : answers?.get(thinking.turnId);
  const shown = new Set<string>(answer?.texts);
  const lifted = answers === undefined ? new Set<string>() : liftedVisualIds(thinking, answer);
  const asidesWithLaterNote = claudeAsideNotesWithLaterNote(thinking.itemIds ?? []);
  for (const [index, body] of items.entries()) {
    const id = thinking.itemIds?.[index];
    if (!id) continue;
    const item = { id, text: body, streaming: thinking.itemStreaming?.[index] === true };
    if (!shownItem(item, provider, lifted, asidesWithLaterNote) || !showsNarration(body, shown)) continue;
    const createdAt = thinking.itemCreatedAt?.[index];
    rows.push({
      id,
      ...(thinking.turnId === undefined ? {} : { turnId: thinking.turnId }),
      author: "agent",
      ...(thinking.senderAgentId === undefined ? {} : { senderAgentId: thinking.senderAgentId }),
      body,
      time: createdAt ? formatMessageTime(createdAt) : thinking.time,
      ...(createdAt ? { createdAt } : {}),
      streaming: thinking.itemStreaming?.[index] === true,
      itemType: "commentary",
      kind: "text",
      animate: thinking.animate,
    });
  }
  return rows;
}

const questionContextNote: NarrationItemFilter = (item, provider, _lifted, asidesWithLaterNote) =>
  isNarrationItemId(item.id, provider) || asidesWithLaterNote.has(item.id);

export function questionContextRows(thinking: AgentMessage, provider: AgentProviderRef | undefined): AgentMessage[] {
  return narrationRows(thinking, provider, questionContextNote);
}

function threadRows(
  messages: readonly AgentMessage[],
  provider: AgentProviderRef | undefined,
  shownItem: NarrationItemFilter,
  answersLookup?: TurnAnswerLookup,
): AgentMessage[] {
  const turns: AgentMessage[][] = [];
  const answers = answersLookup ?? turnAnswers(messages);
  const listed = messages.flatMap((message) => {
    if (message.kind !== "thinking") return [message];
    const rows = [...narrationRows(message, provider, shownItem, answers), message];
    turns.push(rows);
    return rows;
  });
  return placeUpdatesAfterSteers(listed, turns);
}

export function naturalThreadRows(
  messages: readonly AgentMessage[],
  provider: AgentProviderRef | undefined,
  held: (message: AgentMessage, provider: AgentProviderRef | undefined) => boolean,
  showAcpNotes: boolean,
  channel = false,
  answers?: TurnAnswerLookup,
): AgentMessage[] {
  const rows = threadRows(withoutWaitWakes(messages), provider, agentChatUpdate(showAcpNotes), answers).filter(
    (message) => !held(message, provider),
  );
  return channel ? rows : placeFilesBelowAnswers(rows);
}

export function classicThreadRows(
  messages: readonly AgentMessage[],
  provider: AgentProviderRef | undefined,
  channel = false,
  answers?: TurnAnswerLookup,
): AgentMessage[] {
  const shown = withoutWaitWakes(messages);
  const rows = threadRows(shown, provider, visualUpdateOrSteerAnswer(steerAnswerIds(shown)), answers);
  return channel ? rows : placeFilesBelowAnswers(rows);
}

export function placeTurnRowsByTime(rows: readonly AgentMessage[], turns: readonly AgentMessage[][]): AgentMessage[] {
  const timed = turns.flatMap((turn) => {
    let at = "";
    return turn.map((row) => {
      if (row.kind !== "thinking" || !at) at = row.createdAt ?? at;
      return { row, at };
    });
  });
  if (timed.length === 0) return [...rows];
  timed.sort((left, right) => (left.at < right.at ? -1 : left.at > right.at ? 1 : 0));
  const placed: AgentMessage[] = [];
  let next = 0;
  for (const row of rows) {
    const at = row.createdAt;
    for (let update = timed[next]; at && update && update.at < at; update = timed[++next]) placed.push(update.row);
    placed.push(row);
  }
  for (const { row } of timed.slice(next)) placed.push(row);
  return placed;
}

export function placeUpdatesAfterSteers(rows: AgentMessage[], turns: readonly AgentMessage[][]): AgentMessage[] {
  const steerTimes = turnSteerTimes(rows);
  const moved = new Map<string, { row: AgentMessage; at: string }[]>();
  for (const turn of turns) {
    const turnId = turn[0]?.turnId;
    const steerAt = turnId ? steerTimes.get(turnId) : undefined;
    if (!turnId || steerAt === undefined) continue;
    const later = turn.flatMap((row) =>
      row.kind !== "thinking" && row.createdAt && row.createdAt >= steerAt ? [{ row, at: row.createdAt }] : [],
    );
    const last = later.at(-1);
    if (!last) continue;
    const steps = turn.at(-1);
    if (steps?.kind === "thinking") later.push({ row: steps, at: last.at });
    moved.set(turnId, later);
  }
  if (moved.size === 0) return rows;
  const movedRows = new Set([...moved.values()].flat().map(({ row }) => row));
  const kept = rows.filter((row) => !movedRows.has(row));
  const nextTimes = nextTurnRowTimes(kept);
  const placed: AgentMessage[] = [];
  for (const [index, row] of kept.entries()) {
    const waiting = row.turnId ? moved.get(row.turnId) : undefined;
    const createdAt = row.createdAt;
    if (waiting && createdAt) {
      const newer = waiting.findIndex(({ at }) => at >= createdAt);
      placed.push(...waiting.splice(0, newer < 0 ? waiting.length : newer).map((update) => update.row));
    }
    placed.push(row);
    if (!waiting || kept[index + 1]?.turnId === row.turnId) continue;
    const nextAt = nextTimes[index];
    const newer = nextAt === undefined ? -1 : waiting.findIndex(({ at }) => at >= nextAt);
    placed.push(...waiting.splice(0, newer < 0 ? waiting.length : newer).map((update) => update.row));
  }
  return placed;
}

function nextTurnRowTimes(rows: readonly AgentMessage[]): (string | undefined)[] {
  const nextOfTurn = new Map<string, string>();
  return rows
    .map((_, index) => rows[rows.length - 1 - index])
    .map((row) => {
      if (!row?.turnId) return undefined;
      const next = nextOfTurn.get(row.turnId);
      if (row.createdAt) nextOfTurn.set(row.turnId, row.createdAt);
      return next;
    })
    .reverse();
}

function turnSteerTimes(rows: readonly AgentMessage[]): Map<string, string> {
  const inputs = new Map<string, AgentMessage[]>();
  const questions = new Map<string, string>();
  for (const row of rows) {
    if (!row.turnId || !row.createdAt) continue;
    const asked = questions.get(row.turnId);
    if (row.questionPrompt && (asked === undefined || row.createdAt < asked)) questions.set(row.turnId, row.createdAt);
    if (row.author !== "you" && row.exchange?.direction !== "incoming") continue;
    inputs.set(row.turnId, [...(inputs.get(row.turnId) ?? []), row]);
  }
  const steerTimes = new Map(questions);
  for (const [turnId, turnInputs] of inputs) {
    const second = turnInputs.map((row) => row.createdAt ?? "").sort()[1];
    const steers = turnInputs.flatMap((row) => (row.steered && row.createdAt ? [row.createdAt] : []));
    const asked = questions.get(turnId);
    const steerAt = [
      ...(second === undefined ? [] : [second]),
      ...steers,
      ...(asked === undefined ? [] : [asked]),
    ].sort()[0];
    if (steerAt !== undefined) steerTimes.set(turnId, steerAt);
  }
  return steerTimes;
}
