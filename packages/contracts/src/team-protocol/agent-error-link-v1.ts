import { isAgentErrorLink } from "../ipc-agent-tasks";
import { isDynamicRecord } from "../runtime-values";
import type { AdminDecoder } from "./admin-wire";
import type { TeamProtocolV8BaseJsonValue } from "./v8-base";

export const AGENT_ERROR_LINK_CAPABILITY = "agent-error-link-v1";

export const agentErrorLink: AdminDecoder = (value) => {
  if (!isAgentErrorLink(value)) throw new Error("Invalid agent error link.");
  return value;
};

export function withAgentErrorLink(
  projected: TeamProtocolV8BaseJsonValue,
  source: unknown,
  sending = false,
): TeamProtocolV8BaseJsonValue {
  if (!isDynamicRecord(projected) || projected.type !== "error") return projected;
  if (!isDynamicRecord(source) || source.link === undefined) return projected;
  if (isAgentErrorLink(source.link)) {
    const error = { ...projected, link: source.link };
    return error;
  }
  if (sending) return projected;
  throw new Error("Invalid agent error link.");
}
