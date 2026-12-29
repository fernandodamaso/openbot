import { agentAccessRank, isWorkflowBuilderAgentId } from "@openbot/contracts/ipc";
import {
  ATTENTION_QUEUE_CAPABILITY,
  ATTENTION_QUEUE_ROUTES,
  type AttentionQueueItem,
} from "@openbot/contracts/team-protocol/attention-queue-v1";
import { WORK_RECOVERY_CAPABILITY } from "@openbot/contracts/team-protocol/work-recovery-v1";
import { sourceText } from "@openbot/i18n/source";
import type { TeamApiAgents } from "./dependencies";
import { HttpError } from "./http-error";
import type { RouteOutcome, TeamApiRequestContext } from "./request-context";
import { markerExclusionsForCapabilities, WEBRTC_FRAME_BODY_BUDGET } from "./request-helpers";

export async function routeAttentionQueue(
  context: TeamApiRequestContext,
  agents: Pick<TeamApiAgents, "attentionQueue" | "listAgents">,
  hiddenAgentIds: ReadonlySet<string>,
): Promise<RouteOutcome> {
  const { method, url, capabilities, member, json } = context;
  if (method !== "POST" || url.pathname !== ATTENTION_QUEUE_ROUTES.list) return "unmatched";
  if (!capabilities.has(ATTENTION_QUEUE_CAPABILITY))
    throw new HttpError(400, sourceText("error.team.attentionQueueUnsupported"));
  const shownAgentIds = new Set(
    agents
      .listAgents()
      .map((agent) => agent.id)
      .filter(
        (agentId) =>
          !hiddenAgentIds.has(agentId) &&
          !isWorkflowBuilderAgentId(agentId) &&
          agentAccessRank(context.agentLevel(agentId)) > 0,
      ),
  );
  const items = agents.attentionQueue(shownAgentIds, member.id, markerExclusionsForCapabilities(capabilities));
  return json(200, {
    items: inFrame(capabilities.has(WORK_RECOVERY_CAPABILITY) ? items : items.map(withoutRequestDetails)),
  });
}

function withoutRequestDetails({
  askedAt: _askedAt,
  chatOnly: _chatOnly,
  ...item
}: AttentionQueueItem): AttentionQueueItem {
  return item;
}

function inFrame(items: readonly AttentionQueueItem[]): AttentionQueueItem[] {
  let bytes = Buffer.byteLength(JSON.stringify({ items: [] }));
  const kept: AttentionQueueItem[] = [];
  for (const item of items) {
    bytes += Buffer.byteLength(JSON.stringify(item)) + 1;
    if (bytes > WEBRTC_FRAME_BODY_BUDGET) break;
    kept.push(item);
  }
  return kept;
}
