import { type AgentEvent, isAgentEvent } from "../ipc-agent-events";
import { ROUTINE_FAILURE_KINDS } from "../ipc-routines";
import { isDynamicRecord, isOneOf, isString } from "../runtime-values";

export type RoutinePausedEvent = Extract<AgentEvent, { type: "routine-paused" }>;

export function routinePausedEvent(input: unknown): RoutinePausedEvent | null {
  if (!isDynamicRecord(input) || input.type !== "routine-paused") return null;
  const laterReason = isString(input.reason) && !isOneOf(ROUTINE_FAILURE_KINDS, input.reason);
  const event = laterReason ? { ...input, reason: "other" } : input;
  if (!isAgentEvent(event) || event.type !== "routine-paused") throw new Error("Invalid routine paused event.");
  const { agentId, routineId, name, reason } = event;
  return { type: "routine-paused", agentId, routineId, name, reason };
}
