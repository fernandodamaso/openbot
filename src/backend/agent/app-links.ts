import { chatLinkFromParts, createWebAppChatUrl } from "@openbot/contracts/chat-links";

export interface AgentAppLinks {
  serverId: string;
  webOrigin: string;
}

export function agentChatUrl(target: AgentAppLinks | null, agentId: string, taskId: string): string | null {
  const link = target && chatLinkFromParts(target.serverId, agentId, taskId);
  return link && target ? createWebAppChatUrl(link, target.webOrigin) : null;
}

export function agentChatUrlPattern(target: AgentAppLinks | null): string | null {
  return agentChatUrl(target, "AGENT_ID", "TASK_ID");
}
