import type { AgentProviderId } from "@openbot/contracts/agent-providers";
import { INPUT_LIMITS } from "@openbot/contracts/input-limits";
import {
  CONVERSATION_MEMORY_CHANGES_ITEM_TYPE,
  CONVERSATION_PLAN_ITEM_TYPE,
  CONVERSATION_SUBAGENTS_ITEM_TYPE,
  CONVERSATION_TRACE_STEP_LIMIT,
  CONVERSATION_TRACE_TEXT_LIMIT,
  type ConversationMessage,
  type ConversationTraceStep,
  type ConversationTraceStepKind,
  type ConversationTurnTrace,
} from "@openbot/contracts/ipc";
import { redactText } from "@openbot/logging";

export interface ToolOutcome {
  tool: string | null;
  input: string | null;
  result: string | null;
  evidence: string | null;
  folder: string | null;
  picture: boolean;
}

interface RunningTrace {
  provider: AgentProviderId;
  startedAt: string;
  steps: Map<string, ConversationTraceStep>;
  toolStepsPastLimit: Map<string, ConversationTraceStep>;
  outcomes: Map<string, ToolOutcome>;
  outcomeChars: number;
  commands: Set<string>;
  startedTools: Set<string>;
  limited: boolean;
  modelRequests: number | null;
}

const TOOL_STEPS_PAST_LIMIT = 30;
const TRACE_OUTCOME_TEXT_LIMIT = CONVERSATION_TRACE_TEXT_LIMIT;
const TURN_OUTCOME_CHARS_LIMIT = 128 * 1024;

function clipPreservingEdges(value: string, limit: number, keepTail: boolean): string {
  if (value.length <= limit) return value;
  if (!keepTail) return `${value.slice(0, limit - 1).replace(/[\uD800-\uDBFF]$/u, "")}…`;
  const head = Math.floor((limit - 1) / 2);
  const tail = limit - 1 - head;
  const start = value.slice(0, head).replace(/[\uD800-\uDBFF]$/u, "");
  const end = value.slice(-tail).replace(/^[\uDC00-\uDFFF]/u, "");
  return `${start}…${end}`;
}

function boundTraceText(value: string, limit = TRACE_OUTCOME_TEXT_LIMIT, keepTail = false): string {
  return clipPreservingEdges(redactText(value), limit, keepTail);
}

function outcomePayloadChars(outcome: ToolOutcome): number {
  return (outcome.input?.length ?? 0) + (outcome.result?.length ?? 0);
}

function trimOutcomeBudget(trace: RunningTrace, keepItemId: string): void {
  if (trace.outcomeChars <= TURN_OUTCOME_CHARS_LIMIT) return;
  for (const [id, outcome] of trace.outcomes) {
    if (trace.outcomeChars <= TURN_OUTCOME_CHARS_LIMIT) return;
    if (id === keepItemId || outcome.input === null) continue;
    trace.outcomeChars -= outcome.input.length;
    outcome.input = null;
  }
  for (const [id, outcome] of trace.outcomes) {
    if (trace.outcomeChars <= TURN_OUTCOME_CHARS_LIMIT) return;
    if (id === keepItemId || outcome.result === null) continue;
    trace.outcomeChars -= outcome.result.length;
    outcome.result = null;
  }
}

function keepNewest(steps: Map<string, ConversationTraceStep>, step: ConversationTraceStep): void {
  steps.set(step.id, step);
  for (const oldest of steps.keys()) {
    if (steps.size <= TOOL_STEPS_PAST_LIMIT) break;
    steps.delete(oldest);
  }
}

function measuredSteps(trace: RunningTrace, end: string) {
  const start = Date.parse(trace.startedAt);
  const finish = Date.parse(end);
  let commandMs = 0;
  let toolMs = 0;
  let lastToolEnd = start;
  let lastCommandEnd = start;
  let timedCommands = 0;
  for (const step of trace.steps.values()) {
    if (!trace.startedTools.has(step.id) || !step.endedAt) continue;
    const from = Date.parse(step.startedAt);
    const to = Math.min(finish, Date.parse(step.endedAt));
    toolMs += Math.max(0, to - Math.max(from, lastToolEnd));
    lastToolEnd = Math.max(lastToolEnd, to);
    if (!trace.commands.has(step.id)) continue;
    timedCommands += 1;
    commandMs += Math.max(0, to - Math.max(from, lastCommandEnd));
    lastCommandEnd = Math.max(lastCommandEnd, to);
  }
  return {
    provider: trace.provider,
    turnMs: Math.max(0, finish - start),
    toolMs,
    commands: trace.commands.size,
    timedCommands,
    commandMs,
    modelRequests: trace.modelRequests,
    stepsLimited: trace.limited,
  };
}

export class TurnTraces {
  readonly #turns = new Map<string, RunningTrace>();

  begin(turnId: string, startedAt: string, provider: AgentProviderId): void {
    this.#turns.set(turnId, {
      provider,
      startedAt,
      steps: new Map(),
      toolStepsPastLimit: new Map(),
      outcomes: new Map(),
      outcomeChars: 0,
      commands: new Set(),
      startedTools: new Set(),
      limited: false,
      modelRequests: null,
    });
  }

  observeModelRequests(turnId: string, count: unknown): void {
    const trace = this.#turns.get(turnId);
    if (trace && typeof count === "number" && Number.isSafeInteger(count) && count > 0)
      trace.modelRequests = (trace.modelRequests ?? 0) + count;
  }

  observe(
    turnId: string,
    itemId: string,
    kind: ConversationTraceStepKind,
    event: {
      completed: boolean;
      durationMs?: unknown;
      failed?: boolean;
      text?: string | null;
      toolName?: string | null;
      command?: string | null;
      shell?: boolean;
      recipientAgentIds?: string[] | null;
      error?: string | null;
      tool?: string | null;
      result?: string | null;
      input?: string | null;
      evidence?: string | null;
      folder?: string | null;
      picture?: boolean;
    },
  ): void {
    const trace = this.#turns.get(turnId);
    if (!trace || !itemId || itemId.length > INPUT_LIMITS.identifier) return;
    let step = trace.steps.get(itemId) ?? trace.toolStepsPastLimit.get(itemId);
    let now: string | undefined;
    const timestamp = () => (now ??= new Date().toISOString());
    if (!step) {
      step = { id: itemId, kind, startedAt: timestamp(), endedAt: null };
      if (trace.steps.size < CONVERSATION_TRACE_STEP_LIMIT) trace.steps.set(itemId, step);
      else {
        trace.limited = true;
        if (kind !== "tool") return;
        keepNewest(trace.toolStepsPastLimit, step);
      }
    }
    if (step.kind !== "tool") step.kind = kind;
    if (kind === "tool" && event.text && (step.text === undefined || (!event.completed && step.endedAt === null)))
      step.text = event.text.slice(0, CONVERSATION_TRACE_TEXT_LIMIT);
    if (kind === "tool" && step.toolName === undefined && event.toolName)
      step.toolName = event.toolName.slice(0, CONVERSATION_TRACE_TEXT_LIMIT);
    const command = event.command?.trim();
    if (kind === "tool" && step.command === undefined && command)
      step.command = redactText(command).slice(0, CONVERSATION_TRACE_TEXT_LIMIT);
    if (kind === "tool" && step.recipientAgentIds === undefined && event.recipientAgentIds?.length)
      step.recipientAgentIds = [...event.recipientAgentIds];
    if (kind === "tool" && step.error === undefined && event.error)
      step.error = boundTraceText(event.error, CONVERSATION_TRACE_TEXT_LIMIT, true);
    if (event.completed && step.endedAt === null) {
      step.endedAt = timestamp();
      if (kind === "tool" && trace.startedTools.has(itemId)) {
        const duration = event.durationMs;
        if (typeof duration === "number" && Number.isSafeInteger(duration) && duration >= 0) step.durationMs = duration;
        else if (step.startedAt === step.endedAt) step.durationMs = 0;
      }
    }
    if (event.completed && event.failed) step.failed = true;
    if (!trace.steps.has(itemId)) return;
    if (kind === "tool" && !event.completed) trace.startedTools.add(itemId);
    if (event.shell) trace.commands.add(itemId);
    if (
      step.kind === "tool" &&
      (event.tool || event.input || event.result || event.evidence || event.folder || event.picture)
    ) {
      const outcome = trace.outcomes.get(itemId);
      const next: ToolOutcome = {
        tool: outcome?.tool ?? (event.tool ? event.tool.slice(0, TRACE_OUTCOME_TEXT_LIMIT) : null),
        result: event.result ? boundTraceText(event.result, TRACE_OUTCOME_TEXT_LIMIT, true) : (outcome?.result ?? null),
        input: event.input ? boundTraceText(event.input, TRACE_OUTCOME_TEXT_LIMIT, false) : (outcome?.input ?? null),
        evidence: event.evidence ?? outcome?.evidence ?? null,
        folder: outcome?.folder ?? (event.folder ? event.folder.slice(0, TRACE_OUTCOME_TEXT_LIMIT) : null),
        picture: event.picture === true || outcome?.picture === true,
      };
      trace.outcomeChars += outcomePayloadChars(next) - (outcome ? outcomePayloadChars(outcome) : 0);
      trace.outcomes.set(itemId, next);
      trimOutcomeBudget(trace, itemId);
    }
  }

  toolOutcomes(turnId: string): ReadonlyMap<string, ToolOutcome> {
    return this.#turns.get(turnId)?.outcomes ?? new Map();
  }

  newestToolSteps(turnId: string, limit: number): readonly ConversationTraceStep[] {
    const trace = this.#turns.get(turnId);
    if (!trace) return [];
    return [...trace.steps.values(), ...trace.toolStepsPastLimit.values()]
      .filter((step) => step.kind === "tool")
      .slice(-limit);
  }

  take(turnId: string, endedAt: string) {
    const trace = this.#turns.get(turnId);
    this.#turns.delete(turnId);
    if (!trace) return null;
    const result: ConversationTurnTrace = { startedAt: trace.startedAt, endedAt, steps: [...trace.steps.values()] };
    return { trace: result, metrics: measuredSteps(trace, endedAt) };
  }

  drop(turnId: string): void {
    this.#turns.delete(turnId);
  }

  clear(): void {
    this.#turns.clear();
  }
}

export function traceMessage(
  messages: readonly ConversationMessage[],
  turnId: string,
): ConversationMessage | undefined {
  let thinking: ConversationMessage | undefined;
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (message?.author !== "assistant" || message.turnId !== turnId) continue;
    if (message.itemType === "commentary") {
      thinking ??= message;
      continue;
    }
    if (
      message.itemType === "question_prompt" ||
      message.itemType === CONVERSATION_PLAN_ITEM_TYPE ||
      message.itemType === CONVERSATION_SUBAGENTS_ITEM_TYPE ||
      message.itemType === CONVERSATION_MEMORY_CHANGES_ITEM_TYPE
    )
      continue;
    if (message.text.trim()) return message;
  }
  return thinking;
}
