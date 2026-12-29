import { type AdminDecoder, adminRoute, boolean, fields, identifier, type OptionalRouteCodec } from "./admin-wire";

export const AGENT_AUTO_CONTINUE_CAPABILITY = "agent-auto-continue-v1";

export const AGENT_AUTO_CONTINUE_ROUTES = {
  settings: "/v1/admin/agents/auto-continue",
  update: "/v1/admin/agents/auto-continue/update",
} as const;

const settings: AdminDecoder = fields({ autoContinue: boolean });

export const AGENT_AUTO_CONTINUE_CODECS: ReadonlyMap<string, OptionalRouteCodec> = new Map([
  [AGENT_AUTO_CONTINUE_ROUTES.settings, adminRoute(fields({ agentId: identifier }), settings)],
  [AGENT_AUTO_CONTINUE_ROUTES.update, adminRoute(fields({ agentId: identifier, autoContinue: boolean }), settings)],
]);
