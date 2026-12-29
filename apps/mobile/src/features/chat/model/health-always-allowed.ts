import { createAlwaysAllowedStore } from "./always-allowed-store";

export type HealthAccess = "read" | "write";

const AGENT_KEY_PARTS = 3;

const store = createAlwaysAllowedStore(
  "openbot.mobile.health-always-allowed.v1",
  (entry) => entry.split("\n").length > AGENT_KEY_PARTS,
);

function choiceKey(serverId: string, agentId: string, access: HealthAccess, routineId: string | undefined): string {
  const agentKey = `${serverId}\n${agentId}\n${access}`;
  return routineId ? `${agentKey}\n${routineId}` : agentKey;
}

export function useHealthAlwaysAllowed(
  serverId: string,
  agentId: string | undefined,
  access: HealthAccess,
  routineId: string | undefined,
): boolean {
  return store.useAllowed(agentId ? choiceKey(serverId, agentId, access, routineId) : undefined);
}

export function setHealthAlwaysAllowed(
  serverId: string,
  agentId: string,
  access: HealthAccess,
  routineId: string | undefined,
  allowed: boolean,
): void {
  store.set(choiceKey(serverId, agentId, access, routineId), allowed);
}

export function forgetHealthAlwaysAllowed(serverIds: ReadonlySet<string>): void {
  store.forget(serverIds);
}

export function retainHealthAlwaysAllowed(serverIds: readonly string[]): void {
  store.retain(serverIds);
}

export function deleteHealthAlwaysAllowed(): void {
  store.clear();
}
