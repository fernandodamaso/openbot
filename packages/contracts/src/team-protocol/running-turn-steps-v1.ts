import { INPUT_LIMITS } from "../input-limits";
import { isBoundedString, isIdentifier } from "../ipc-bounded-values";
import { CONVERSATION_TRACE_TEXT_LIMIT } from "../ipc-conversation-trace";
import { isDynamicRecord } from "../runtime-values";

export const RUNNING_TURN_STEP_LIMIT = 200;

export interface RunningTurnStep {
  callId: string;
  detail: string;
  startedAt: string;
  error?: string;
}

export interface RunningTurnStepsEvent {
  type: "running-turn-steps";
  agentId: string;
  threadId: string;
  turnId: string;
  steps: RunningTurnStep[];
}

function isRunningTurnStep(value: unknown): value is RunningTurnStep {
  return (
    isDynamicRecord(value) &&
    isIdentifier(value.callId) &&
    isBoundedString(value.detail, INPUT_LIMITS.agentTaskProgress) &&
    isBoundedString(value.startedAt, INPUT_LIMITS.identifier) &&
    (value.error === undefined || isBoundedString(value.error, CONVERSATION_TRACE_TEXT_LIMIT))
  );
}

export function isRunningTurnStepsEvent(value: unknown): value is RunningTurnStepsEvent {
  return (
    isDynamicRecord(value) &&
    value.type === "running-turn-steps" &&
    isIdentifier(value.agentId) &&
    isIdentifier(value.threadId) &&
    isIdentifier(value.turnId) &&
    Array.isArray(value.steps) &&
    value.steps.length <= RUNNING_TURN_STEP_LIMIT &&
    value.steps.every(isRunningTurnStep)
  );
}

export function runningTurnStepsEvent(value: unknown): RunningTurnStepsEvent | null {
  if (!isDynamicRecord(value) || value.type !== "running-turn-steps") return null;
  if (!isRunningTurnStepsEvent(value)) throw new Error("Invalid running turn steps.");
  const { type, agentId, threadId, turnId } = value;
  const steps = value.steps.map(({ callId, detail, startedAt, error }) => ({
    callId,
    detail,
    startedAt,
    ...(error ? { error } : {}),
  }));
  return { type, agentId, threadId, turnId, steps };
}
