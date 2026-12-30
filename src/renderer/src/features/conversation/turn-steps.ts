import { liftedVisualItemIds, mayLiftVisualItem, narrationKey } from "@openbot/contracts/conversation-narration";
import { analyticsTokens, type ConversationTurnTrace, failedConnectedApps } from "@openbot/contracts/ipc";
import { markdownPreviewSource, markdownPreviewText } from "@openbot/contracts/markdown-preview-text";
import type { AgentMessage, AgentStep, AgentStepsFacts, TraceSpan } from "@openbot/ui/data";
import { silentAgentAnswer } from "@openbot/ui/features/conversation/new-message-tally";
import { createMemo, createRoot, getOwner, onCleanup, runWithOwner, untrack } from "solid-js";
import type { TurnStepLines } from "./turn-step-lines";

const NO_STEPS: AgentStep[] = [];
const NO_IDS: ReadonlySet<string> = new Set();
const PREVIEW_TEXT_CACHE_LIMIT = 500;
const PREVIEW_TEXT_CACHE_CHARACTERS = 200_000;
const previewTextCache = new Map<string, boolean>();
let previewTextCacheCharacters = 0;

function hasMarkdownPreviewText(text: string, streaming: boolean): boolean {
  if (streaming) return markdownPreviewText(text).length > 0;
  const known = previewTextCache.get(text);
  if (known !== undefined) return known;
  const result = markdownPreviewText(text).length > 0;
  if (text.length <= PREVIEW_TEXT_CACHE_CHARACTERS) {
    previewTextCache.set(text, result);
    previewTextCacheCharacters += text.length;
    while (
      previewTextCache.size > PREVIEW_TEXT_CACHE_LIMIT ||
      previewTextCacheCharacters > PREVIEW_TEXT_CACHE_CHARACTERS
    ) {
      const oldest = previewTextCache.keys().next().value;
      if (oldest === undefined) break;
      previewTextCache.delete(oldest);
      previewTextCacheCharacters -= oldest.length;
    }
  }
  return result;
}

export function mayLiftVisual(thinking: AgentMessage | undefined): boolean {
  const items = thinking?.items;
  if (!thinking || !items?.length) return false;
  for (let index = 0; index < items.length; index += 1) {
    const item = items[index];
    if (item !== undefined && mayLiftVisualItem(thinking.itemIds?.[index], item)) return true;
  }
  return false;
}

function progressBubbleIds(rows: readonly AgentMessage[]): ReadonlySet<string> {
  return new Set(rows.flatMap((row) => (row.itemType === "commentary" && row.kind !== "thinking" ? [row.id] : [])));
}

export function sameIds<T = string>(left: ReadonlySet<T>, right: ReadonlySet<T>): boolean {
  if (left === right) return true;
  if (left.size !== right.size) return false;
  for (const id of left) if (!right.has(id)) return false;
  return true;
}

export function sameMap<K, V>(left: ReadonlyMap<K, V>, right: ReadonlyMap<K, V>): boolean {
  if (left === right) return true;
  if (left.size !== right.size) return false;
  for (const [key, value] of left) if (!right.has(key) || right.get(key) !== value) return false;
  return true;
}

export const SUBAGENT_SPAN_PREFIX = "subagent:";
const REPLY_SPAN_PREFIX = "reply:";

function sameSteps(left: readonly AgentStep[], right: readonly AgentStep[]): boolean {
  return (
    left.length === right.length &&
    left.every((step, index) => {
      const other = right[index];
      if (other?.id !== step.id || other.kind !== step.kind) return false;
      if (step.kind === "memory" && other.kind === "memory" && other.change.action !== step.change.action) return false;
      if (stepText(other) !== stepText(step)) return false;
      if (step.kind !== "progress") return true;
      return other.kind === "progress" && step.error === other.error;
    })
  );
}

function stepText(step: AgentStep): string {
  return step.kind === "memory" ? step.change.text : step.text;
}

function thoughtTitle(text: string): string {
  const line = text.trim().split("\n", 1)[0] ?? "";
  return line
    .replace(/^#+\s*/, "")
    .replaceAll("**", "")
    .slice(0, 120);
}

export interface TraceLabels {
  agent: string;
  thinking: string;
  answer: string;
  waiting: string;
  progress: (text: string) => string;
  message: (names: string) => string;
  subagent: (title: string) => string;
  reply: string;
  agentNames: (ids: readonly string[]) => string;
}

type TimedStep = { step: AgentStep; at: number };

type StepField = string | number | undefined;

interface TimedStepInputs {
  readonly thoughts: AgentMessage | undefined;
  readonly items: readonly string[];
  readonly itemIds: readonly (string | undefined)[];
  readonly itemCreatedAt: readonly (string | undefined)[];
  readonly itemStreaming: readonly (boolean | undefined)[];
  readonly answerTexts: readonly string[];
  readonly answerAt: string | undefined;
  readonly lines: readonly StepField[];
  readonly traceSteps: readonly StepField[];
}

export const sameList = <T>(left: readonly T[], right: readonly T[]): boolean =>
  left.length === right.length && left.every((value, index) => value === right[index]);

function matchesTimedStepInputs(
  known: TimedStepInputs,
  thoughts: AgentMessage | undefined,
  items: readonly string[],
  itemIds: readonly (string | undefined)[] | undefined,
  itemCreatedAt: readonly (string | undefined)[] | undefined,
  itemStreaming: readonly (boolean | undefined)[] | undefined,
  answer: TurnAnswer | undefined,
  lines: TurnStepLines[string] | undefined,
  traceSteps: ConversationTurnTrace["steps"] | undefined,
): boolean {
  const lineCount = lines?.length ?? 0;
  const traceCount = traceSteps?.length ?? 0;
  if (
    known.thoughts !== thoughts ||
    known.answerAt !== answer?.at ||
    known.items.length !== items.length ||
    known.lines.length !== lineCount * 4 ||
    known.traceSteps.length !== traceCount * 5
  )
    return false;
  const answerTexts = answer?.texts;
  if (known.answerTexts.length !== (answerTexts?.size ?? 0)) return false;
  for (let index = 0; index < items.length; index += 1) {
    if (
      known.items[index] !== items[index] ||
      known.itemIds[index] !== itemIds?.[index] ||
      known.itemCreatedAt[index] !== itemCreatedAt?.[index] ||
      known.itemStreaming[index] !== itemStreaming?.[index]
    )
      return false;
  }
  if (answerTexts) {
    let index = 0;
    for (const text of answerTexts) {
      if (known.answerTexts[index] !== text) return false;
      index += 1;
    }
  }
  if (lines) {
    for (let index = 0; index < lineCount; index += 1) {
      const line = lines[index];
      const offset = index * 4;
      if (
        !line ||
        known.lines[offset] !== line.id ||
        known.lines[offset + 1] !== line.text ||
        known.lines[offset + 2] !== line.error ||
        known.lines[offset + 3] !== line.at
      )
        return false;
    }
  }
  if (traceSteps) {
    for (let index = 0; index < traceCount; index += 1) {
      const step = traceSteps[index];
      const offset = index * 5;
      if (
        !step ||
        known.traceSteps[offset] !== step.id ||
        known.traceSteps[offset + 1] !== step.kind ||
        known.traceSteps[offset + 2] !== step.text ||
        known.traceSteps[offset + 3] !== step.startedAt ||
        known.traceSteps[offset + 4] !== step.error
      )
        return false;
    }
  }
  return true;
}

function storedSpans(
  trace: ConversationTurnTrace,
  timed: readonly TimedStep[],
  turnEnd: number,
  subagentTitles: ReadonlyMap<string, string>,
  labels: TraceLabels,
): TraceSpan[] {
  const thoughts = new Map<string, string>();
  const lines: AgentStep[] = [];
  for (const { step } of timed) {
    if (step.kind === "thinking") thoughts.set(step.id, step.text);
    else if (step.kind === "progress") lines.push(step);
  }
  const spans: TraceSpan[] = [];
  const traceStart = Date.parse(trace.startedAt);
  let previousEnd = Number.isFinite(traceStart) ? traceStart : Number.NEGATIVE_INFINITY;
  for (const step of trace.steps) {
    const started = Date.parse(step.startedAt);
    if (!Number.isFinite(started)) continue;
    const ended = Date.parse(step.endedAt ?? "");
    const recordedEnd = Math.max(started, Number.isFinite(ended) ? ended : turnEnd);
    const end = Math.min(recordedEnd, started + (step.durationMs ?? Number.POSITIVE_INFINITY));
    const whole = step.kind !== "tool" && end === started;
    const start = whole && Number.isFinite(previousEnd) ? Math.min(previousEnd, started) : started;
    previousEnd = Math.max(previousEnd, end);
    const failed = step.failed === true;
    if (step.kind === "reasoning") {
      const title = thoughtTitle(thoughts.get(step.id) ?? "");
      spans.push({
        id: step.id,
        parentId: "turn",
        name: title || labels.thinking,
        kind: "model",
        icon: "thinking",
        failed,
        start,
        end,
      });
    } else if (step.kind === "tool") {
      const text = step.text ?? "";
      const line = lines.findIndex((candidate) => candidate.kind === "progress" && candidate.text === text);
      const id = line === -1 ? step.id : (lines.splice(line, 1)[0]?.id ?? step.id);
      const subagent = subagentTitles.get(step.id);
      const command = step.command?.trim().split("\n", 1)[0];
      const span: TraceSpan = { id, parentId: "turn", name: labels.progress(text), kind: "tool", failed, start, end };
      if (!Number.isFinite(ended) || ended < start || (ended === start && step.durationMs === undefined)) {
        span.end = start;
        span.durationMs = null;
      } else if (step.durationMs !== undefined) {
        span.durationMs = step.durationMs;
      }
      if (failed && step.error) span.error = step.error;
      if (step.recipientAgentIds?.length) {
        span.kind = "handoff";
        span.name = labels.message(labels.agentNames(step.recipientAgentIds));
      } else if (subagent !== undefined) {
        span.kind = "handoff";
        span.name = labels.subagent(subagent);
      } else if (command) {
        span.icon = "command";
        span.name = command;
      }
      spans.push(span);
    } else {
      spans.push({
        id: step.id,
        parentId: "turn",
        name: labels.answer,
        kind: "model",
        icon: "text",
        failed,
        start,
        end,
      });
    }
  }
  return spans;
}

function guessedSpans(timed: readonly TimedStep[], lastEnd: number, labels: TraceLabels): TraceSpan[] {
  const spans: TraceSpan[] = [];
  for (const [index, { step, at }] of timed.entries()) {
    const end = Math.max(at, timed[index + 1]?.at ?? lastEnd);
    if (step.kind === "thinking") {
      spans.push({
        id: step.id,
        parentId: "turn",
        name: thoughtTitle(step.text),
        kind: "model",
        icon: "thinking",
        start: at,
        end,
      });
    } else if (step.kind === "progress") {
      const span: TraceSpan = {
        id: step.id,
        parentId: "turn",
        name: labels.progress(step.text),
        kind: "tool",
        start: at,
        end: at,
        durationMs: null,
      };
      if (step.error) {
        span.failed = true;
        span.error = step.error;
      }
      spans.push(span);
    }
  }
  return spans;
}

function addToolWaits(spans: TraceSpan[], lastRecordedStart: number, name: string): void {
  const steps = spans.filter((span) => span.parentId === "turn").sort((a, b) => a.start - b.start);
  let covered = Number.NEGATIVE_INFINITY;
  let toolEndUnknown = false;
  for (const [index, span] of steps.entries()) {
    covered = Math.max(covered, span.end ?? lastRecordedStart);
    if (span.kind !== "tool" && span.kind !== "handoff") {
      if (span.kind === "model" && span.icon !== "agent") toolEndUnknown = false;
      continue;
    }
    if (span.durationMs === null) toolEndUnknown = true;
    if (toolEndUnknown) continue;
    const end = steps[index + 1]?.start;
    if (end !== undefined && end > covered && end <= lastRecordedStart)
      spans.push({ id: `wait:${span.id}`, parentId: "turn", name, kind: "waiting", start: covered, end });
  }
}

export function isTurnAnswer(message: AgentMessage): boolean {
  return message.author === "agent" && message.kind === "text" && !silentAgentAnswer(message);
}

export interface TurnAnswer {
  readonly texts: ReadonlySet<string>;
  readonly at: string | undefined;
}

const answerNarrationKeys = new WeakMap<AgentMessage, { body: string; key: string }>();

function answerNarrationKey(message: AgentMessage): string {
  const known = answerNarrationKeys.get(message);
  if (known?.body === message.body) return known.key;
  const key = narrationKey(message.body);
  answerNarrationKeys.set(message, { body: message.body, key });
  return key;
}

export function turnAnswers(messages: readonly AgentMessage[]): Map<string, TurnAnswer> {
  const answers = new Map<string, { texts: Set<string>; at: string | undefined }>();
  for (const message of messages) {
    if (message.turnId === undefined || !isTurnAnswer(message)) continue;
    const answer = answers.get(message.turnId);
    const key = answerNarrationKey(message);
    if (answer) answer.texts.add(key);
    else answers.set(message.turnId, { texts: new Set([key]), at: message.createdAt });
  }
  return answers;
}

export interface TurnAnswerLookup {
  get(turnId: string): TurnAnswer | undefined;
}

export function createTurnAnswers(messages: () => readonly AgentMessage[]): TurnAnswerLookup {
  const known = new Map<string, { keys: readonly string[]; answer: TurnAnswer }>();
  const answerMessages = createMemo(() => {
    const turns = new Map<string, AgentMessage[]>();
    for (const message of messages()) {
      if (message.turnId === undefined || !isTurnAnswer(message)) continue;
      const turn = turns.get(message.turnId);
      if (turn) turn.push(message);
      else turns.set(message.turnId, [message]);
    }
    for (const turnId of known.keys()) if (!turns.has(turnId)) known.delete(turnId);
    return turns;
  });
  return {
    get(turnId) {
      const turn = answerMessages().get(turnId);
      if (!turn) return undefined;
      const keys = turn.map(answerNarrationKey);
      const at = turn[0]?.createdAt;
      const previous = known.get(turnId);
      if (previous && previous.answer.at === at && sameList(previous.keys, keys)) return previous.answer;
      const answer = { texts: new Set(keys), at };
      known.set(turnId, { keys, answer });
      return answer;
    },
  };
}

export function liftedVisualIds(thinking: AgentMessage, answer: TurnAnswer | undefined): Set<string> {
  const items = (thinking.items ?? []).flatMap((text, index) => {
    const id = thinking.itemIds?.[index];
    if (!id) return [];
    const streaming = thinking.itemStreaming?.[index] === true;
    return [{ id, text, streaming, createdAt: thinking.itemCreatedAt?.[index] }];
  });
  return liftedVisualItemIds(items, answer?.texts ?? [], answer?.at);
}

function createSharedByTurn<T>(read: (turnId: string) => T, equals: (left: T, right: T) => boolean = Object.is) {
  const owner = getOwner();
  const turns = new Map<string, { read: () => T; dispose: () => void }>();
  if (owner) {
    onCleanup(() => {
      for (const entry of turns.values()) entry.dispose();
      turns.clear();
    });
  }
  return {
    get(turnId: string): T {
      let shared = turns.get(turnId);
      if (!shared) {
        shared = runWithOwner(owner, () =>
          createRoot((dispose) => ({
            read: createMemo(() => read(turnId), { equals, lazy: true }),
            dispose,
          })),
        );
        turns.set(turnId, shared);
      }
      return shared.read();
    },
    keep(held: (turnId: string) => boolean): void {
      for (const [turnId, shared] of turns) {
        if (held(turnId)) continue;
        turns.delete(turnId);
        shared.dispose();
      }
    },
  };
}

type TurnFacts = Omit<AgentStepsFacts, "closesTurn">;

const sameFacts = (left: TurnFacts | undefined, right: TurnFacts | undefined): boolean =>
  left?.durationMs === right?.durationMs &&
  left?.failed === right?.failed &&
  sameList(left?.failedApps ?? [], right?.failedApps ?? []);

const sameListedSteps = (left: AgentStep[] | undefined, right: AgentStep[] | undefined): boolean =>
  left === right || (left !== undefined && right !== undefined && sameSteps(left, right));

export function createTurnSteps(deps: {
  messages: () => readonly AgentMessage[];
  lines: () => TurnStepLines | undefined;
  activeTurnId: () => string | null | undefined;
  answerShown?: (messageId: string) => boolean;
  pagePlaced?: (messageId: string) => boolean;
  drawnAsPage?: (message: AgentMessage) => boolean;
  shownRows?: () => readonly AgentMessage[];
}) {
  const seenAt = new Map<string, number>();
  const lists = new Map<string, AgentStep[]>();
  const fullLists = new Map<string, AgentStep[]>();
  const bubbleIds = createMemo(() => progressBubbleIds(deps.shownRows?.() ?? []), { equals: sameIds });
  const knownTimed = new Map<string, { inputs: TimedStepInputs; timed: TimedStep[] }>();
  const seenReplies = new Map<string, { length: number; stepsBefore: ReadonlySet<string> }>();
  const turnAnswerLookup = createTurnAnswers(deps.messages);
  const sharedTimed = createSharedByTurn(readTimedSteps);
  const sharedStepsAbove = createSharedByTurn(readStepsAbove, sameListedSteps);
  const sharedFacts = createSharedByTurn(readFacts, sameFacts);
  const sources = createMemo(() => {
    const thinking = new Map<string, AgentMessage>();
    const memory = new Map<string, AgentMessage>();
    const subagents = new Map<string, AgentMessage>();
    const turnReplies = new Map<string, AgentMessage[]>();
    const turnOfReply = new Map<string, string>();
    const silent = new Set<string>();
    const startTimes = new Map<string, string>();
    const traces = new Map<string, ConversationTurnTrace>();
    const sent = new Map<string, AgentMessage[]>();
    const replies = new Map<string, AgentMessage[]>();
    for (const message of deps.messages()) {
      const replyTo = message.exchange?.direction === "incoming" ? message.exchange.replyToMessageId : null;
      if (replyTo) replies.set(replyTo, [...(replies.get(replyTo) ?? []), message]);
      const turnId = message.turnId;
      if (!turnId) continue;
      if (message.exchange?.direction === "outgoing" && message.exchange.expectsReply !== false)
        sent.set(turnId, [...(sent.get(turnId) ?? []), message]);
      if (message.createdAt && !startTimes.has(turnId)) startTimes.set(turnId, message.createdAt);
      if (message.trace) traces.set(turnId, message.trace);
      if (message.kind === "thinking") thinking.set(turnId, message);
      else if (message.kind === "memory-changes") memory.set(turnId, message);
      else if (message.kind === "subagents") subagents.set(turnId, message);
      else if (isTurnAnswer(message) && deps.pagePlaced?.(message.id)) continue;
      else if (isTurnAnswer(message)) {
        const turn = turnReplies.get(turnId);
        if (turn) turn.push(message);
        else turnReplies.set(turnId, [message]);
        turnOfReply.set(message.id, turnId);
      } else if (silentAgentAnswer(message)) silent.add(turnId);
    }
    const thoughtIds = new Set([...thinking.values()].flatMap((message) => message.itemIds ?? []));
    for (const id of seenAt.keys()) if (!thoughtIds.has(id)) seenAt.delete(id);
    for (const id of seenReplies.keys()) if (!turnOfReply.has(id)) seenReplies.delete(id);
    const lines = untrack(() => deps.lines()) ?? {};
    for (const cache of [lists, fullLists])
      for (const turnId of cache.keys())
        if (!thinking.has(turnId) && !memory.has(turnId) && !lines[turnId] && !traces.has(turnId)) cache.delete(turnId);
    for (const turnId of knownTimed.keys())
      if (!thinking.has(turnId) && !lines[turnId] && !traces.has(turnId)) knownTimed.delete(turnId);
    const heldTurn = (turnId: string) => startTimes.has(turnId) || traces.has(turnId) || lines[turnId] !== undefined;
    for (const shared of [sharedTimed, sharedStepsAbove, sharedFacts]) shared.keep(heldTurn);
    return {
      thinking,
      memory,
      subagents,
      turnReplies,
      turnOfReply,
      silent,
      startTimes,
      traces,
      sent,
      replies,
    };
  });

  function timedSteps(turnId: string): TimedStep[] {
    return sharedTimed.get(turnId);
  }

  function readTimedSteps(turnId: string): TimedStep[] {
    const { thinking, traces } = sources();
    const thoughts = thinking.get(turnId);
    const items = thoughts?.items ?? [];
    const rawItemIds = thoughts?.itemIds;
    const rawItemCreatedAt = thoughts?.itemCreatedAt;
    const rawItemStreaming = thoughts?.itemStreaming;
    const rawLines = deps.lines()?.[turnId];
    const rawTraceSteps = traces.get(turnId)?.steps;
    const liftable = mayLiftVisual(thoughts);
    const answer = liftable ? turnAnswerLookup.get(turnId) : undefined;
    const known = knownTimed.get(turnId);
    if (
      known &&
      matchesTimedStepInputs(
        known.inputs,
        thoughts,
        items,
        rawItemIds,
        rawItemCreatedAt,
        rawItemStreaming,
        answer,
        rawLines,
        rawTraceSteps,
      )
    ) {
      return known.timed;
    }
    const inputs: TimedStepInputs = {
      thoughts,
      items: [...items],
      itemIds: items.map((_, index) => rawItemIds?.[index]),
      itemCreatedAt: items.map((_, index) => rawItemCreatedAt?.[index]),
      itemStreaming: items.map((_, index) => rawItemStreaming?.[index]),
      answerTexts: [...(answer?.texts ?? [])],
      answerAt: answer?.at,
      lines: (rawLines ?? []).flatMap((line) => [line.id, line.text, line.error, line.at]),
      traceSteps: (rawTraceSteps ?? []).flatMap((step) => [step.id, step.kind, step.text, step.startedAt, step.error]),
    };
    const timed = freshTimedSteps(turnId, thoughts, answer, liftable);
    knownTimed.set(turnId, { inputs, timed });
    return timed;
  }

  function freshTimedSteps(
    turnId: string,
    thoughts: AgentMessage | undefined,
    answer: TurnAnswer | undefined,
    liftable: boolean,
  ): TimedStep[] {
    const now = Date.now();
    const timed: TimedStep[] = [];
    const lifted = thoughts && liftable ? liftedVisualIds(thoughts, answer) : NO_IDS;
    for (const [index, item] of (thoughts?.items ?? []).entries()) {
      const text = markdownPreviewSource(item);
      if (!hasMarkdownPreviewText(text, thoughts?.itemStreaming?.[index] === true)) continue;
      const id = thoughts?.itemIds?.[index] ?? `${thoughts?.id}:${index}`;
      if (lifted.has(id)) continue;
      const written = Date.parse(thoughts?.itemCreatedAt?.[index] ?? "");
      const at = Number.isFinite(written) ? written : (seenAt.get(id) ?? now);
      seenAt.set(id, at);
      timed.push({ step: { id, kind: "thinking", text }, at });
    }
    function progress(at: number, id: string, text: string, error?: string): void {
      timed.push({ at, step: { kind: "progress", id, text, error } });
    }
    const lines = deps.lines()?.[turnId];
    if (lines?.length) {
      for (const { id, text, at, error } of lines) progress(at, id, text, error);
    } else {
      const trace = sources().traces.get(turnId);
      for (const { kind, text, startedAt, id, error } of trace?.steps ?? []) {
        if (kind !== "tool" || !text?.trim()) continue;
        const time = Date.parse(startedAt);
        if (Number.isFinite(time)) progress(time, `${turnId}:trace:${id}`, text, error);
      }
    }
    return timed.sort((left, right) => left.at - right.at);
  }

  function stepsOf(turnId: string | null | undefined, withBubbles = false): AgentStep[] {
    if (!turnId) return [];
    const { memory } = sources();
    const bubbles = withBubbles ? NO_IDS : bubbleIds();
    const steps = timedSteps(turnId).flatMap(({ step }) => (bubbles.has(step.id) ? [] : [step]));
    const changes = memory.get(turnId);
    if (changes?.memoryChanges) {
      for (const [index, change] of changes.memoryChanges.entries())
        steps.push({ id: `${changes.id}:${index}`, kind: "memory", change });
    } else if (changes) {
      steps.push({ id: changes.id, kind: "memory-summary", text: changes.body });
    }
    const cache = withBubbles ? fullLists : lists;
    const previous = cache.get(turnId);
    if (previous && sameSteps(previous, steps)) return previous;
    cache.set(turnId, steps);
    return steps;
  }

  function listedSteps(turnId: string | undefined): AgentStep[] {
    const steps = stepsOf(turnId);
    return steps.length > 0 ? steps : stepsOf(turnId, true);
  }

  function readStepsAbove(turnId: string): AgentStep[] | undefined {
    const listed = listedSteps(turnId);
    const live = new Set(turnId === deps.activeTurnId() ? liveSteps(turnId).map(({ id }) => id) : []);
    const steps = live.size > 0 ? listed.filter(({ id }) => !live.has(id)) : listed;
    return steps.length > 0 ? steps : undefined;
  }

  function readFacts(turnId: string): TurnFacts | undefined {
    if (listedSteps(turnId).length === 0) return undefined;
    const turn = turnBounds(turnId);
    if (!turn) return undefined;
    const failedSteps = turn.stored?.steps.filter((step) => step.failed === true).length ?? 0;
    const failedSubagents = turn.ran.filter(({ subagent }) => subagent.status === "failed").length;
    return {
      durationMs: turn.turnEnd - turn.turnStart,
      failed: failedSteps + failedSubagents,
      failedApps: failedConnectedApps(turn.stored?.steps ?? []),
    };
  }

  function lastReply(replies: readonly AgentMessage[]): AgentMessage | undefined {
    return replies.findLast((reply) => !deps.drawnAsPage?.(reply));
  }

  function replyWithSteps(turnId: string): AgentMessage | undefined {
    const replies = sources().turnReplies.get(turnId) ?? [];
    const shown = turnId === deps.activeTurnId() ? replies.filter(({ id }) => deps.answerShown?.(id)) : replies;
    return lastReply(shown) ?? shown[0];
  }

  function stepsAfter(turnId: string, reply: AgentMessage): AgentStep[] {
    const steps = stepsOf(turnId).filter(({ kind }) => kind === "thinking" || kind === "progress");
    const { length } = reply.body;
    let seen = seenReplies.get(reply.id);
    if (!seen || (reply.streaming && length > seen.length)) {
      const later = reply.streaming ? NO_IDS : thoughtsAfter(turnId, reply);
      seen = { length, stepsBefore: new Set(steps.flatMap(({ id }) => (later.has(id) ? [] : [id]))) };
      seenReplies.set(reply.id, seen);
    }
    const { stepsBefore } = seen;
    return reply.streaming ? [] : steps.filter(({ id }) => !stepsBefore.has(id));
  }

  function thoughtsAfter(turnId: string, reply: AgentMessage): ReadonlySet<string> {
    const thoughts = sources().thinking.get(turnId);
    const repliedAt = Date.parse(reply.createdAt ?? "");
    return new Set(
      (thoughts?.itemIds ?? []).filter((_, index) => Date.parse(thoughts?.itemCreatedAt?.[index] ?? "") > repliedAt),
    );
  }

  function liveSteps(turnId: string): AgentStep[] {
    const replies = sources().turnReplies.get(turnId) ?? [];
    const afterReply = new Map(replies.map((reply) => [reply.id, stepsAfter(turnId, reply)]));
    const shown = replies.findLast(({ id }) => deps.answerShown?.(id) ?? true);
    const steps = shown ? afterReply.get(shown.id) : stepsOf(turnId);
    return steps?.length ? steps : NO_STEPS;
  }

  function turnBounds(turnId: string) {
    const { subagents, turnReplies, startTimes, traces } = sources();
    const timed = timedSteps(turnId);
    const stored = traces.get(turnId);
    const answerAt = Date.parse(turnReplies.get(turnId)?.findLast(({ createdAt }) => createdAt)?.createdAt ?? "");
    const startAt = Date.parse(startTimes.get(turnId) ?? "");
    const ran = (subagents.get(turnId)?.subagents ?? []).map((subagent) => ({
      subagent,
      start: Date.parse(subagent.startedAt),
      end: subagent.endedAt === null ? null : Date.parse(subagent.endedAt),
    }));
    const starts = [startAt, ...timed.map(({ at }) => at), ...ran.map(({ start }) => start)].filter(Number.isFinite);
    if (starts.length === 0) return undefined;
    const lastStepAt = timed.at(-1)?.at ?? Number.NaN;
    const ends = [answerAt, lastStepAt, ...ran.map(({ end }) => end ?? Number.NaN)].filter(Number.isFinite);
    const storedStart = Date.parse(stored?.startedAt ?? "");
    const storedEnd = Date.parse(stored?.endedAt ?? "");
    const turnStart = Number.isFinite(storedStart)
      ? Math.min(storedStart, ...starts.filter((at) => at !== startAt))
      : Math.min(...starts);
    const turnEnd = Math.max(turnStart, ...ends, ...(Number.isFinite(storedEnd) ? [storedEnd] : []));
    return { timed, stored, ran, answerAt, turnStart, turnEnd };
  }

  const turnOfStepsRow = createMemo(() => {
    const active = deps.activeTurnId();
    const { turnReplies, silent, thinking } = sources();
    const turns = new Map<string, string>();
    for (const turnId of turnReplies.keys()) {
      const reply = replyWithSteps(turnId);
      if (reply) turns.set(reply.id, turnId);
    }
    for (const [turnId, message] of thinking)
      if (turnId !== active && !turnReplies.has(turnId) && !silent.has(turnId)) turns.set(message.id, turnId);
    return turns;
  });

  function turnBehind(messageId: string | undefined): string | undefined {
    if (messageId === undefined) return undefined;
    const withSteps = turnOfStepsRow().get(messageId);
    if (withSteps !== undefined) return withSteps;
    const turnId = sources().turnOfReply.get(messageId);
    return turnId !== deps.activeTurnId() || deps.answerShown?.(messageId) ? turnId : undefined;
  }

  function closesTurn(messageId: string | undefined, turnId: string): boolean {
    if (turnId === deps.activeTurnId()) return false;
    return (lastReply(sources().turnReplies.get(turnId) ?? [])?.id ?? messageId) === messageId;
  }

  return {
    activeSteps: createMemo(() => {
      const turnId = deps.activeTurnId();
      return turnId ? liveSteps(turnId) : NO_STEPS;
    }),
    latestStepInChat: createMemo(() => {
      const turnId = deps.activeTurnId();
      const latest = turnId ? timedSteps(turnId).at(-1) : undefined;
      return latest !== undefined && bubbleIds().has(latest.step.id);
    }),
    workingSteps(turnIds: readonly string[]): AgentStep[] {
      const { turnReplies } = sources();
      const steps = turnIds.flatMap((turnId) => {
        const reply = turnReplies.get(turnId)?.at(-1);
        return reply ? stepsAfter(turnId, reply) : stepsOf(turnId);
      });
      return steps.length > 0 ? steps : NO_STEPS;
    },
    stepsAbove(messageId: string | undefined): AgentStep[] | undefined {
      const turnId = messageId === undefined ? undefined : turnOfStepsRow().get(messageId);
      return turnId === undefined ? undefined : sharedStepsAbove.get(turnId);
    },
    factsAbove(messageId: string | undefined): AgentStepsFacts | undefined {
      const turnId = turnBehind(messageId);
      const facts = turnId === undefined ? undefined : sharedFacts.get(turnId);
      return turnId && facts ? { ...facts, closesTurn: closesTurn(messageId, turnId) } : undefined;
    },
    traceAbove(messageId: string | undefined, labels: TraceLabels): TraceSpan[] {
      const turnId = turnBehind(messageId);
      const turn = turnId === undefined ? undefined : turnBounds(turnId);
      if (!turnId || !turn) return [];
      const { sent, replies } = sources();
      const { timed, stored, ran, answerAt, turnStart, turnEnd } = turn;
      const spans: TraceSpan[] = [
        {
          id: "turn",
          parentId: null,
          name: labels.agent,
          kind: "model",
          icon: "agent",
          start: turnStart,
          end: turnEnd,
          ...(stored?.modelRequests === undefined ? {} : { modelRequests: stored.modelRequests }),
          ...(stored?.tokens === undefined
            ? {}
            : {
                tokens: analyticsTokens({ processedTokens: stored.tokens, cachedInput: stored.cachedInput ?? null }),
                ...(stored.cachedInput === undefined ? {} : { cachedInput: stored.cachedInput }),
              }),
          ...(typeof stored?.costUsd === "number" ? { costUsd: stored.costUsd } : {}),
        },
      ];
      const titles = new Map(ran.map(({ subagent }) => [subagent.id, subagent.title]));
      const recorded = stored ? storedSpans(stored, timed, turnEnd, titles, labels) : [];
      if (stored) spans.push(...recorded);
      else spans.push(...guessedSpans(timed, Number.isFinite(answerAt) ? answerAt : turnEnd, labels));
      for (const { subagent, start, end } of ran) {
        if (!Number.isFinite(start)) continue;
        const running = subagent.status === "running" && !stored;
        spans.push({
          id: `${SUBAGENT_SPAN_PREFIX}${subagent.id}`,
          parentId: "turn",
          name: subagent.title,
          ...(subagent.agentType ? { detail: subagent.agentType } : {}),
          kind: "model",
          icon: "agent",
          failed: subagent.status === "failed",
          start,
          end: end !== null && Number.isFinite(end) ? end : running ? null : turnEnd,
        });
      }
      for (const message of sent.get(turnId) ?? []) {
        const asked = Date.parse(message.createdAt ?? "");
        if (!message.exchange || !Number.isFinite(asked)) continue;
        for (const reply of replies.get(message.exchange.messageId) ?? []) {
          const answered = Date.parse(reply.createdAt ?? "");
          if (!reply.exchange || !Number.isFinite(answered)) continue;
          spans.push({
            id: `${REPLY_SPAN_PREFIX}${reply.id}`,
            parentId: "turn",
            name: labels.agentNames([reply.exchange.senderAgentId]),
            detail: labels.reply,
            kind: "waiting",
            icon: "agent",
            start: Math.min(asked, answered, turnEnd),
            end: Math.min(answered, turnEnd),
          });
        }
      }
      const lastRecordedStart = recorded.reduce((last, span) => Math.max(last, span.start), Number.NEGATIVE_INFINITY);
      addToolWaits(spans, lastRecordedStart, labels.waiting);
      return spans;
    },
    stepsOfTurn: listedSteps,
  };
}
