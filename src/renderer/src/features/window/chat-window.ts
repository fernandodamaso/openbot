import type { ChatWindowTarget } from "@openbot/contracts/ipc";

export function readAgentWindowTarget(search: string, window: "chat" | "game"): ChatWindowTarget | null {
  const query = new URLSearchParams(search);
  const serverId = query.get("server");
  const agentId = query.get("agent");
  if (query.get("window") !== window || !serverId || !agentId) return null;
  return { serverId, agentId };
}

export function readServerWindowTarget(search: string, window: "email" | "dashboard"): { serverId: string } | null {
  const query = new URLSearchParams(search);
  const serverId = query.get("server");
  if (query.get("window") !== window || !serverId) return null;
  return { serverId };
}
