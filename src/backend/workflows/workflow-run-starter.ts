import { Option, Schema } from "effect";

const WorkflowRunStarter = Schema.Struct({
  agentId: Schema.NonEmptyString,
  taskId: Schema.NullOr(Schema.NonEmptyString),
  turnId: Schema.NonEmptyString,
  requesterIds: Schema.Array(Schema.NonEmptyString),
  requestId: Schema.optionalKey(Schema.NonEmptyString),
});
export type WorkflowRunStarter = typeof WorkflowRunStarter.Type;

export const MAX_RUNS_IN_REQUEST = 10;

export const AGENT_RUN_KEY_PREFIX = "agent:";
const decodeAgentRunKey = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Struct({ requestId: Schema.String, starter: WorkflowRunStarter })),
);

export function agentRunKey(requestId: string, starter: WorkflowRunStarter): string {
  return `${AGENT_RUN_KEY_PREFIX}${JSON.stringify({ requestId, starter })}`;
}

export function agentRunStarter(idempotencyKey: string): WorkflowRunStarter | null {
  if (!idempotencyKey.startsWith(AGENT_RUN_KEY_PREFIX)) return null;
  const key = decodeAgentRunKey(idempotencyKey.slice(AGENT_RUN_KEY_PREFIX.length));
  return Option.isSome(key) ? key.value.starter : null;
}
