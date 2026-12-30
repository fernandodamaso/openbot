import { isAgentProvider } from "@openbot/contracts/agent-providers";
import { isStudioProject } from "@openbot/contracts/game-studio";
import type { AgentSummary } from "@openbot/contracts/ipc";
import { type DynamicRecord, isDynamicRecord } from "@openbot/contracts/runtime-values";
import { STUDIO_HISTORY_CAPABILITY } from "@openbot/contracts/team-protocol/studio-history-v1";
import type { TeamProtocolV1JsonObject, TeamProtocolV1JsonValue } from "@openbot/contracts/team-protocol/v1";

const FROZEN_PROVIDERS: ReadonlyMap<number, readonly string[]> = (() => {
  const v1 = ["codex", "claude", "grok"];
  const v4 = [...v1, "opencode"];
  const v5 = [...v4, "antigravity", "acp"];
  const v6 = [...v5, "cursor", "cline"];
  const v7 = [...v6, "pi", "muse"];
  return new Map([
    [1, v1],
    [2, v1],
    [3, v1],
    [4, v4],
    [5, v5],
    [6, v6],
    [7, v7],
  ]);
})();

export function isPeerHiddenProvider(value: unknown, protocol: number): boolean {
  const known = FROZEN_PROVIDERS.get(Math.max(1, Math.min(protocol, 8)));
  return known !== undefined && isAgentProvider(value) && !known.includes(value);
}

function isPeerHiddenId(value: DynamicRecord, protocol: number, listKey: string): boolean {
  if (value.id === "opencode" || value.id === "antigravity") return isPeerHiddenProvider(value.id, protocol);
  const statusRow = listKey === "providers" && typeof value.state === "string";
  return statusRow && isPeerHiddenProvider(value.id, protocol);
}

export function showsStudioProjects(capabilities: ReadonlySet<string>): boolean {
  return capabilities.has(STUDIO_HISTORY_CAPABILITY);
}

export function clientHiddenAgentIds(
  agents: readonly AgentSummary[],
  protocol: number,
  capabilities: ReadonlySet<string>,
): Set<string> {
  const hidesProjects = !showsStudioProjects(capabilities);
  if (protocol >= 8 && !hidesProjects) return new Set();
  const hidden = new Set<string>();
  for (const agent of agents) {
    if (isPeerHiddenProvider(agent.provider, protocol) || (hidesProjects && isStudioProject(agent))) {
      hidden.add(agent.id);
    }
  }
  return hidden;
}

export function legacyProviderView(value: unknown, hiddenIds: ReadonlySet<string>): TeamProtocolV1JsonValue {
  return projectUnknown(value, hiddenIds, 1);
}

export function hiddenAgentView(
  value: unknown,
  hiddenIds: ReadonlySet<string>,
  protocol: 4 | 5 | 6 | 7 | 8,
): TeamProtocolV1JsonValue {
  return projectUnknown(value, hiddenIds, protocol);
}

const nullableAgentReferences: ReadonlySet<string> = new Set(["typingAgentId", "leadAgentId"]);

function projectUnknown(
  raw: unknown,
  hiddenIds: ReadonlySet<string>,
  protocol: number,
  key = "",
  listKey = "",
  unwrapped = false,
): TeamProtocolV1JsonValue {
  const value =
    !unwrapped && typeof raw === "object" && raw !== null && "toJSON" in raw && typeof raw.toJSON === "function"
      ? raw.toJSON()
      : raw;
  if (typeof value === "bigint") throw new TypeError("Do not know how to serialize a BigInt");
  if (value === null || value === undefined || typeof value === "function" || typeof value === "symbol") return null;
  if (typeof value === "boolean" || typeof value === "string") return value;
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (Array.isArray(value)) {
    const projected: TeamProtocolV1JsonValue[] = [];
    for (const item of value) {
      if ((key === "agentOrder" || key === "agentIds") && typeof item === "string" && hiddenIds.has(item)) continue;
      const itemValue =
        typeof item === "object" && item !== null && "toJSON" in item && typeof item.toJSON === "function"
          ? item.toJSON()
          : item;
      if (typeof itemValue === "bigint") throw new TypeError("Do not know how to serialize a BigInt");
      if (
        itemValue === null ||
        itemValue === undefined ||
        typeof itemValue === "function" ||
        typeof itemValue === "symbol" ||
        (typeof itemValue === "number" && !Number.isFinite(itemValue))
      ) {
        projected.push(null);
        continue;
      }
      const visible = projectUnknown(itemValue, hiddenIds, protocol, "", key, true);
      if (visible === null) continue;
      projected.push(visible);
    }
    return projected;
  }
  if (!isDynamicRecord(value)) return null;
  const hiddenSubagentProvider = listKey === "subagents" && isPeerHiddenProvider(value.provider, protocol);
  if (
    (!hiddenSubagentProvider && isPeerHiddenProvider(value.provider, protocol)) ||
    isPeerHiddenId(value, protocol, listKey) ||
    (typeof value.id === "string" && hiddenIds.has(value.id)) ||
    (value.kind !== "agent" && typeof value.agentId === "string" && hiddenIds.has(value.agentId))
  )
    return null;
  if (key === "auth" && isPeerHiddenProvider(value.kind, protocol)) return { kind: "unknown" };
  const rawAuth = value.auth;
  const auth =
    typeof rawAuth === "object" && rawAuth !== null && "toJSON" in rawAuth && typeof rawAuth.toJSON === "function"
      ? rawAuth.toJSON()
      : rawAuth;
  const hiddenStatusProvider =
    "cliVersion" in value && isDynamicRecord(auth) && isPeerHiddenProvider(auth.kind, protocol);
  const result: TeamProtocolV1JsonObject = {};
  for (const [field, child] of Object.entries(value)) {
    if (child === undefined || typeof child === "function" || typeof child === "symbol") continue;
    if (hiddenSubagentProvider && field === "provider") continue;
    if ((key === "agentAssignments" || key === "agents") && hiddenIds.has(field)) continue;
    if (hiddenStatusProvider && (field === "cliVersion" || field === "message")) {
      result[field] = null;
      continue;
    }
    if (nullableAgentReferences.has(field) && typeof child === "string" && hiddenIds.has(child)) {
      result[field] = null;
      continue;
    }
    const childValue =
      field === "auth"
        ? auth
        : typeof child === "object" && child !== null && "toJSON" in child && typeof child.toJSON === "function"
          ? child.toJSON()
          : child;
    if (childValue === undefined || typeof childValue === "function" || typeof childValue === "symbol") continue;
    const visible = projectUnknown(childValue, hiddenIds, protocol, field, "", true);
    if (visible === null && childValue !== null && ["snapshot", "page", "approval", "request"].includes(field))
      return null;
    result[field] = visible;
  }
  return result;
}
