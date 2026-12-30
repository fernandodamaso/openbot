import { INPUT_LIMITS } from "./input-limits";
import { isBoundedString, isCount, isIdentifier, isNullableBoundedString } from "./ipc-bounded-values";
import { COMPUTER_USE_MCP_SERVER_NAME, RESERVED_MCP_SERVER_NAMES } from "./ipc-mcp-servers";
import { isDynamicRecord, isNumber, isOneOf } from "./runtime-values";

export const CONVERSATION_TRACE_STEP_KINDS = ["reasoning", "tool", "message"] as const;
export type ConversationTraceStepKind = (typeof CONVERSATION_TRACE_STEP_KINDS)[number];

export interface ConversationTraceStep {
  id: string;
  kind: ConversationTraceStepKind;
  text?: string | undefined;
  toolName?: string | undefined;
  command?: string | undefined;
  recipientAgentIds?: string[] | undefined;
  startedAt: string;
  endedAt: string | null;
  durationMs?: number | undefined;
  failed?: true | undefined;
  error?: string | undefined;
}

export interface ConversationTurnTrace {
  startedAt: string;
  endedAt: string | null;
  steps: ConversationTraceStep[];
  modelRequests?: number | undefined;
  tokens?: number | undefined;
  cachedInput?: number | undefined;
  costUsd?: number | null | undefined;
}

export const CONVERSATION_TRACE_STEP_LIMIT = 500;
export const CONVERSATION_TRACE_TEXT_LIMIT = 500;
const TIME_LIMIT = 160;

const BUILT_IN_TOOL_SERVERS: ReadonlySet<string> = new Set([
  ...RESERVED_MCP_SERVER_NAMES,
  COMPUTER_USE_MCP_SERVER_NAME,
]);
const TOOL_SERVER = /^(?:mcp__(.+?)__|([^.]+)\.)./u;
const PI_SERVER_HASH = /^openbot_[0-9a-f]{8}$/u;
const REFUSED_BY_USER = /\buser (?:rejected|cancelled|declined|denied|did not allow|doesn't want)\b/iu;

export function connectedAppOf(toolName: string | undefined): string | null {
  const match = TOOL_SERVER.exec(toolName ?? "");
  const server = match?.[1] ?? match?.[2];
  return server && !BUILT_IN_TOOL_SERVERS.has(server) && !PI_SERVER_HASH.test(server) ? server : null;
}

export function failedConnectedApps(steps: readonly ConversationTraceStep[]): string[] {
  const apps = steps.flatMap((step) => {
    const app = connectedAppOf(step.toolName);
    const { endedAt } = step;
    if (!app || !step.failed || !step.error || endedAt === null || REFUSED_BY_USER.test(step.error)) return [];
    const recovered = steps.some(
      (later) =>
        later.toolName === step.toolName && !later.failed && later.endedAt !== null && later.startedAt >= endedAt,
    );
    return recovered ? [] : [app];
  });
  return [...new Set(apps)];
}

export function isConversationTurnTrace(value: unknown): value is ConversationTurnTrace {
  return (
    isDynamicRecord(value) &&
    isBoundedString(value.startedAt, TIME_LIMIT) &&
    isNullableBoundedString(value.endedAt, TIME_LIMIT) &&
    Array.isArray(value.steps) &&
    value.steps.length <= CONVERSATION_TRACE_STEP_LIMIT &&
    value.steps.every(isConversationTraceStep) &&
    (value.modelRequests === undefined || isCount(value.modelRequests)) &&
    (value.tokens === undefined || isCount(value.tokens)) &&
    (value.cachedInput === undefined || isCount(value.cachedInput)) &&
    (value.costUsd === undefined || value.costUsd === null || isCost(value.costUsd))
  );
}

function isConversationTraceStep(value: unknown): value is ConversationTraceStep {
  return (
    isDynamicRecord(value) &&
    isIdentifier(value.id) &&
    isOneOf(CONVERSATION_TRACE_STEP_KINDS, value.kind) &&
    [value.text, value.toolName, value.command, value.error].every(
      (field) => field === undefined || isBoundedString(field, CONVERSATION_TRACE_TEXT_LIMIT),
    ) &&
    (value.durationMs === undefined || isCount(value.durationMs)) &&
    (value.recipientAgentIds === undefined ||
      (Array.isArray(value.recipientAgentIds) &&
        value.recipientAgentIds.length <= INPUT_LIMITS.messageRecipients &&
        value.recipientAgentIds.every(isIdentifier))) &&
    isBoundedString(value.startedAt, TIME_LIMIT) &&
    isNullableBoundedString(value.endedAt, TIME_LIMIT) &&
    (value.failed === undefined || value.failed === true)
  );
}

function isCost(value: unknown): value is number {
  return isNumber(value) && Number.isFinite(value) && value >= 0;
}
