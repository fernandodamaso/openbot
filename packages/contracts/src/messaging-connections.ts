import type { MessagingConnection } from "./ipc-messaging";

export type ConnectionKind = "live" | "setup" | "paused" | "attention";

export function connectionKind(connection: MessagingConnection): ConnectionKind {
  switch (connection.state) {
    case "connected":
      return "live";
    case "paused":
      return "paused";
    case "connecting":
    case "reconnecting":
    case "rate_limited":
      return "setup";
    default:
      return "attention";
  }
}

export function workspaceOrchestrator<Agent extends { id: string }>(
  connection: MessagingConnection,
  agents: readonly Agent[],
): Agent | null {
  return agents.find((agent) => agent.id === connection.orchestratorAgentId) ?? null;
}

export function sharedOrchestrator<Agent extends { id: string }>(
  connections: readonly MessagingConnection[],
  agents: readonly Agent[],
): Agent | null {
  for (const connection of connections) {
    const agent = workspaceOrchestrator(connection, agents);
    if (agent) return agent;
  }
  return null;
}

export function maskedWhatsAppNumber(digits: string): string {
  return `+${digits.slice(0, 2)} ••• ${digits.slice(-3)}`;
}

export function groupedPairingCode(code: string): string {
  return `${code.slice(0, 4)}-${code.slice(4)}`;
}
