import { type AgentModelChoice, type AgentPendingRuntime, sameAgentModelChoice } from "@openbot/contracts/ipc";
import type { AgentUsageLimits } from "@openbot/contracts/team-protocol/agent-usage-limit-v1";

export type HeldModels = Pick<AgentUsageLimits, "usageLimitedModels" | "failedModels" | "agentFailedModels">;

export function modelAfterOtherWork(
  agent: { id: string; pendingRuntime?: AgentPendingRuntime | undefined } | null | undefined,
  held: HeldModels,
): AgentPendingRuntime | undefined {
  const next = agent?.pendingRuntime;
  if (!next) return undefined;
  const isNext = (choice: AgentModelChoice) => sameAgentModelChoice(choice, next);
  const cannotStart =
    held.usageLimitedModels.some(isNext) ||
    held.failedModels.some(isNext) ||
    (held.agentFailedModels ?? []).some((failed) => failed.agentId === agent.id && isNext(failed));
  return cannotStart ? undefined : next;
}
