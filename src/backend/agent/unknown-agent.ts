import type { AgentSummary } from "@openbot/contracts/ipc";
import { isGeneratedAgentId, isUuidV4 } from "@openbot/contracts/validation";
import { sourceText } from "@openbot/i18n/source";
import { isNearId } from "./near-id";

export function unknownAgentMessage(id: string, candidates: readonly AgentSummary[]): string {
  const prefixed = isUuidV4(id) ? `agent-${id}` : null;
  const [near, ...others] = candidates.filter(
    (agent) => isGeneratedAgentId(agent.id) && (agent.id === prefixed || isNearId(id, agent.id)),
  );
  if (!near || others.length > 0) return sourceText("error.backend.agentIdUnknown", { id });
  return sourceText("error.backend.agentIdNear", { id, name: JSON.stringify(near.name), nearId: near.id });
}
