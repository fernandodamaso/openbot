import { z } from "zod";

export const AGENT_SELECTION_STORAGE_KEY = "openbot:selected-agent:v1";

const selectionSchema = z.record(z.string().min(1), z.string().min(1).nullable().catch(null));

export function readAgentSelection(key: string): Record<string, string> {
  try {
    const value = window.localStorage.getItem(key);
    const parsed = selectionSchema.safeParse(JSON.parse(value ?? "{}"));
    if (!parsed.success) return {};
    return Object.fromEntries(
      Object.entries(parsed.data).flatMap(([serverId, agentId]) => (agentId ? [[serverId, agentId]] : [])),
    );
  } catch {
    return {};
  }
}

export function writeAgentSelection(key: string, serverId: string, agentId: string): void {
  try {
    const selections = readAgentSelection(key);
    if (agentId) selections[serverId] = agentId;
    else delete selections[serverId];
    window.localStorage.setItem(key, JSON.stringify(selections));
  } catch {}
}
