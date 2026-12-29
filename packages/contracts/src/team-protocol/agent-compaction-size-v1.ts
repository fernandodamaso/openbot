import { isAgentCompactionSize } from "../ipc-agents";
import { type AdminDecoder, adminRoute, fields, identifier, nullable, type OptionalRouteCodec } from "./admin-wire";

export const AGENT_COMPACTION_SIZE_CAPABILITY = "agent-compaction-size-v1";

export const AGENT_COMPACTION_SIZE_ROUTES = {
  settings: "/v1/admin/agents/compaction-size",
  update: "/v1/admin/agents/compaction-size/update",
} as const;

const compactionSize: AdminDecoder = (value) => {
  if (!isAgentCompactionSize(value)) throw new Error("Invalid agent compaction size.");
  return value;
};
const compactChatsAt = nullable(compactionSize);
const settings: AdminDecoder = fields({ compactChatsAt });

export const AGENT_COMPACTION_SIZE_CODECS: ReadonlyMap<string, OptionalRouteCodec> = new Map([
  [AGENT_COMPACTION_SIZE_ROUTES.settings, adminRoute(fields({ agentId: identifier }), settings)],
  [AGENT_COMPACTION_SIZE_ROUTES.update, adminRoute(fields({ agentId: identifier, compactChatsAt }), settings)],
]);
