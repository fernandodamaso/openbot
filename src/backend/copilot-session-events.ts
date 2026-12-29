import { type DynamicRecord, isString } from "@openbot/contracts/runtime-values";
import { getRecord, getString, isRecord } from "./protocol";

const COPILOT_META = "github.com/copilot";
const COPILOT_SESSION_EVENT = `${COPILOT_META}/sessionEvent`;
const SEARCH_TOOLS: ReadonlySet<string> = new Set(["glob", "grep", "rg"]);

export const COPILOT_CLIENT_META = {
  [COPILOT_META]: {
    events: [
      "session.error",
      "session.info",
      "assistant.turn_start",
      "assistant.idle",
      "subagent.started",
      "subagent.completed",
      "subagent.failed",
      "system.notification",
      "tool.execution_start",
    ],
  },
};

export const COPILOT_CANCELLED_REPLY = "Info: Operation cancelled by user";

export interface AcpSubagentStart {
  readonly agentId: string;
  readonly toolCallId: string | null;
  readonly title: string;
  readonly agentType: string | null;
  readonly background: boolean;
}

export type AcpSessionWork = { readonly sessionId: string } & (
  | { readonly type: "reply-idle" | "reply-starts" }
  | ({ readonly type: "subagent-started" } & AcpSubagentStart)
  | { readonly type: "subagent-works"; readonly agentId: string }
  | {
      readonly type: "subagent-ended";
      readonly agentId: string;
      readonly status: "completed" | "failed" | "stopped";
      readonly error: string | null;
    }
  | { readonly type: "app-tool"; readonly toolCallId: string; readonly server: string; readonly tool: string }
  | { readonly type: "search-tool"; readonly toolCallId: string }
);

export interface CopilotSessionEvent {
  readonly sessionId: string;
  readonly type: string;
  readonly data: DynamicRecord;
  readonly agentId: string | null;
}

export function copilotSessionEvent(method: string, params: DynamicRecord): CopilotSessionEvent | null {
  if (method.replace(/^_/u, "") !== COPILOT_SESSION_EVENT) return null;
  const { sessionId, type, data } = params;
  if (!isString(sessionId) || !isString(type) || !isRecord(data)) return null;
  return { sessionId, type, data, agentId: getString(params, "agentId") };
}

export function copilotSessionWork(method: string, params: DynamicRecord): AcpSessionWork | null {
  const event = copilotSessionEvent(method, params);
  if (!event) return null;
  const { sessionId, type, data, agentId } = event;
  if (type === "tool.execution_start") return toolWork(sessionId, data);
  if (type === "system.notification") return finishedAgent(sessionId, data);
  if (agentId === null) {
    if (type === "assistant.idle") return { type: "reply-idle", sessionId };
    return type === "assistant.turn_start" ? { type: "reply-starts", sessionId } : null;
  }
  switch (type) {
    case "assistant.turn_start":
      return { type: "subagent-works", sessionId, agentId };
    case "subagent.started":
      return {
        type: "subagent-started",
        sessionId,
        agentId,
        toolCallId: getString(data, "toolCallId"),
        title: getString(data, "agentDescription") ?? getString(data, "agentDisplayName") ?? "",
        agentType: getString(data, "agentType") ?? getString(data, "agentName"),
        background: data.executionMode === "background",
      };
    case "subagent.completed":
      return {
        type: "subagent-ended",
        sessionId,
        agentId,
        status: data.cancelled === true ? "stopped" : "completed",
        error: null,
      };
    case "subagent.failed":
      return { type: "subagent-ended", sessionId, agentId, status: "failed", error: getString(data, "error") };
    default:
      return null;
  }
}

export function copilotUpdateAgentId(update: unknown): string | null {
  return getString(getRecord(getRecord(update, "_meta"), COPILOT_META), "agentId");
}

function toolWork(sessionId: string, data: DynamicRecord): AcpSessionWork | null {
  const toolCallId = getString(data, "toolCallId");
  if (toolCallId === null) return null;
  const server = getString(data, "mcpServerName");
  const tool = getString(data, "mcpToolName");
  if (server !== null && tool !== null) return { type: "app-tool", sessionId, toolCallId, server, tool };
  return SEARCH_TOOLS.has(getString(data, "toolName") ?? "") ? { type: "search-tool", sessionId, toolCallId } : null;
}

function finishedAgent(sessionId: string, data: DynamicRecord): AcpSessionWork | null {
  const kind = getRecord(data, "kind");
  const agentId = getString(kind, "agentId");
  if (kind?.type !== "agent_idle" || agentId === null) return null;
  return { type: "subagent-ended", sessionId, agentId, status: "completed", error: null };
}
