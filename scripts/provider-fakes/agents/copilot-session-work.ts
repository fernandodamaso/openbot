import type { SessionUpdate } from "@agentclientprotocol/sdk";
import { type AcpPeer, type AcpRequest, promptText, serveFakeAcpAgent } from "../acp-agent";

const META = "github.com/copilot";
const LOST_SESSION = "Request session.send failed with message: session event delivery failed: session not found: ";

interface SessionEventData {
  toolCallId?: string;
  toolName?: string;
  mcpServerName?: string;
  mcpToolName?: string;
  agentDescription?: string;
  agentName?: string;
  executionMode?: "sync" | "background";
  errorType?: string;
  infoType?: string;
  message?: string;
}

const MODEL_OPTION = {
  id: "model",
  name: "Model",
  category: "model",
  type: "select",
  currentValue: "auto",
  options: [
    { value: "auto", name: "Auto" },
    { value: "refused", name: "Refused" },
  ],
} as const;

const loaded = new Set<string>();
const held = new Map<string, AcpRequest>();
let sessions = 0;
let running: AcpRequest | null = null;
let prompts = 0;
let lostSession = false;

function tell(peer: AcpPeer, sessionId: string, type: string, data: SessionEventData, agentId?: string): void {
  peer.notify(`${META}/sessionEvent`, { sessionId, type, data, ...(agentId ? { agentId } : {}) });
}

function send(peer: AcpPeer, sessionId: string, update: SessionUpdate, agentId?: string): void {
  peer.update(sessionId, agentId ? { ...update, _meta: { [META]: { agentId } } } : update);
}

function say(peer: AcpPeer, sessionId: string, messageId: string, text: string, agentId?: string): void {
  send(peer, sessionId, { sessionUpdate: "agent_message_chunk", messageId, content: { type: "text", text } }, agentId);
}

function startTask(peer: AcpPeer, sessionId: string, name: string, executionMode: "sync" | "background"): void {
  const rawInput = { description: `Task ${name}`, prompt: `Do ${name}.`, agent_type: "general-purpose" };
  send(peer, sessionId, { sessionUpdate: "tool_call", toolCallId: `task-${name}`, title: `Task ${name}`, rawInput });
  const data = { toolCallId: `task-${name}`, agentDescription: `Task ${name}`, agentName: "general-purpose" };
  tell(peer, sessionId, "subagent.started", { ...data, executionMode }, name);
}

function finishTask(peer: AcpPeer, sessionId: string, name: string): void {
  tell(peer, sessionId, "subagent.completed", { toolCallId: `task-${name}` }, name);
  send(peer, sessionId, { sessionUpdate: "tool_call_update", toolCallId: `task-${name}`, status: "completed" });
}

function end(peer: AcpPeer, sessionId: string, request: AcpRequest): void {
  tell(peer, sessionId, "assistant.idle", {});
  peer.reply(request, { stopReason: "end_turn" });
}

function wake(peer: AcpPeer, sessionId: string, text: string): void {
  const toolCallId = `read-${prompts}`;
  send(peer, sessionId, { sessionUpdate: "tool_call", toolCallId, title: "read_agent", kind: "read" });
  send(peer, sessionId, { sessionUpdate: "tool_call_update", toolCallId, status: "completed" });
  tell(peer, sessionId, "assistant.turn_start", {});
  say(peer, sessionId, `wake-${prompts}`, text);
  const request = held.get(sessionId);
  held.delete(sessionId);
  if (request) end(peer, sessionId, request);
}

async function askToWrite(peer: AcpPeer, sessionId: string, request: AcpRequest): Promise<void> {
  const toolCall = { toolCallId: "write-1", title: "Create file", kind: "edit" } as const;
  send(peer, sessionId, { sessionUpdate: "tool_call", ...toolCall });
  await peer.ask("session/request_permission", {
    sessionId,
    toolCall,
    options: [
      { optionId: "allow_once", kind: "allow_once", name: "Allow once" },
      { optionId: "reject_once", kind: "reject_once", name: "Deny" },
    ],
  });
  send(peer, sessionId, { sessionUpdate: "tool_call_update", toolCallId: "write-1", status: "failed" });
  tell(peer, sessionId, "session.info", { infoType: "cancellation", message: "Operation cancelled by user" });
  say(peer, sessionId, "declined", "Info: Operation cancelled by user");
  end(peer, sessionId, request);
}

function answer(request: AcpRequest, peer: AcpPeer, sessionId: string, text: string): void {
  const reply = `reply-${prompts}`;
  tell(peer, sessionId, "assistant.turn_start", {});
  if (text.includes("openbot_declined_action")) {
    say(peer, sessionId, reply, "I went on without the file.");
    end(peer, sessionId, request);
  } else if (text.includes("PARALLEL")) {
    startTask(peer, sessionId, "alpha", "sync");
    startTask(peer, sessionId, "beta", "sync");
    for (const word of ["Two ", "agents ", "write."])
      for (const name of ["alpha", "beta"]) say(peer, sessionId, `text-${name}`, word, name);
    finishTask(peer, sessionId, "alpha");
    finishTask(peer, sessionId, "beta");
    say(peer, sessionId, reply, "Both agents are done.");
    end(peer, sessionId, request);
  } else if (text.includes("BACKGROUND")) {
    held.set(sessionId, request);
    startTask(peer, sessionId, "gamma", "background");
    if (text.includes("FAILS")) {
      tell(peer, sessionId, "session.error", { errorType: "query", message: "The model failed." });
      say(peer, sessionId, reply, "Error: The model failed.");
    } else say(peer, sessionId, reply, "The agent works.");
    tell(peer, sessionId, "assistant.idle", {});
  } else if (text.includes("SERVER")) {
    held.set(sessionId, request);
    say(peer, sessionId, reply, "The server runs.");
    tell(peer, sessionId, "assistant.idle", {});
  } else if (text.includes("SLOW")) {
    running = request;
    send(peer, sessionId, { sessionUpdate: "tool_call", toolCallId: "slow-1", title: "sleep 60", kind: "execute" });
  } else if (text.includes("WRITE")) void askToWrite(peer, sessionId, request);
  else if (text.includes("APP")) {
    tell(peer, sessionId, "tool.execution_start", {
      toolCallId: "app-1",
      toolName: "books-lookup",
      mcpServerName: "books",
      mcpToolName: "lookup",
    });
    send(peer, sessionId, { sessionUpdate: "tool_call", toolCallId: "app-1", title: "books-lookup", kind: "other" });
    send(peer, sessionId, { sessionUpdate: "tool_call_update", toolCallId: "app-1", status: "completed" });
    say(peer, sessionId, reply, "I found the book.");
    end(peer, sessionId, request);
  } else if (lostSession || text.includes("LOST")) {
    lostSession = true;
    peer.fail(request, { code: -32603, message: `${LOST_SESSION}${sessionId}` });
  } else {
    say(peer, sessionId, reply, "A plain answer.");
    if (held.has(sessionId)) {
      held.set(sessionId, request);
      tell(peer, sessionId, "assistant.idle", {});
    } else end(peer, sessionId, request);
  }
}

serveFakeAcpAgent({
  initialize: (request, peer) =>
    peer.reply(request, {
      protocolVersion: 1,
      agentInfo: { name: "Copilot", version: "1.0.129" },
      agentCapabilities: { loadSession: true, sessionCapabilities: { close: {}, list: {} } },
      _meta: { steering: { supported: true } },
    }),
  "session/new": (request, peer) => {
    sessions += 1;
    const sessionId = `s-${process.pid}-${sessions}`;
    loaded.add(sessionId);
    peer.reply(request, {
      sessionId,
      models: { availableModels: [{ modelId: "auto", name: "Auto" }], currentModelId: "auto" },
    });
  },
  "session/load": (request, peer) => {
    const { sessionId = "" } = request.params;
    if (loaded.has(sessionId)) {
      peer.fail(request, { code: -32602, message: `Session ${sessionId} is already loaded` });
      return;
    }
    loaded.add(sessionId);
    peer.reply(request, { configOptions: [MODEL_OPTION] });
  },
  "session/set_config_option": (request, peer) => {
    if (request.params.value === "refused") peer.fail(request, { code: -32603, message: "fetch failed" });
    else peer.reply(request, { configOptions: [MODEL_OPTION] });
  },
  "session/close": (request, peer) => {
    const { sessionId = "" } = request.params;
    const open = held.get(sessionId);
    held.delete(sessionId);
    loaded.delete(sessionId);
    if (open) peer.reply(open, { stopReason: "cancelled" });
    peer.reply(request, {});
  },
  "_session/steering": (request, peer) => {
    const { sessionId = "" } = request.params;
    peer.reply(request, { outcome: running ? "injected" : "promptRequired" });
    if (!running) return;
    send(peer, sessionId, { sessionUpdate: "tool_call_update", toolCallId: "slow-1", status: "completed" });
    tell(peer, sessionId, "assistant.turn_start", {});
    say(peer, sessionId, "steered", `I read: ${promptText(request)}`);
    end(peer, sessionId, running);
    running = null;
  },
  "session/prompt": (request, peer) => {
    prompts += 1;
    const { sessionId = "" } = request.params;
    const text = promptText(request);
    const open = held.get(sessionId);
    if (open) peer.reply(open, { stopReason: "cancelled" });
    answer(request, peer, sessionId, text);
    const delay = /FINISHES (\d+)/u.exec(text)?.[1];
    if (!held.has(sessionId) || delay === undefined) return;
    setTimeout(() => {
      say(peer, sessionId, "text-gamma", "The result is 42.", "gamma");
      finishTask(peer, sessionId, "gamma");
      wake(peer, sessionId, "The agent found 42.");
    }, Number(delay));
  },
});
