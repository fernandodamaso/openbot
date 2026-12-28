import type { AgentAccessLevel } from "@openbot/contracts/ipc";
import type { AppTextKey } from "@openbot/i18n";

export const AGENT_ACCESS_LEVEL_LABELS = {
  none: "server.agentAccess.level.none",
  view: "server.agentAccess.level.view",
  chat: "server.agentAccess.level.chat",
  manage: "server.agentAccess.level.manage",
} as const satisfies Record<AgentAccessLevel, AppTextKey>;

export const SERVER_ROLE_LABELS = {
  admin: "server.role.admin",
  member: "server.role.member",
} as const satisfies Record<"admin" | "member", AppTextKey>;
