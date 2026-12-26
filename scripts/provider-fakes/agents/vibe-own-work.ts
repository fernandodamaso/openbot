import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { type AcpPeer, logEntry, serveFakeAcpAgent } from "../acp-agent";

const CHILD = "child-0a1b2c";
const FIRST_COMMAND = "process-3d4e5f";
const SECOND_COMMAND = "process-6a7b8c";
const finishDir = process.env.FAKE_FINISH_DIR ?? "";
const savedSessions = join(process.env.VIBE_HOME ?? "", "logs", "session", "unified");
const MODELS = { availableModels: [{ modelId: "vibe-fake", name: "Vibe Fake" }], currentModelId: "vibe-fake" };
let opened = 0;
let childTokens = 0;
const running = new Set<string>();

function save(json: string, ...path: string[]): void {
  const file = join(savedSessions, ...path);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, json);
}

function saveChild(parentSessionId: string, type: string, tokenUsage: object | null): void {
  const session = { parentSessionId, status: { type }, updatedAt: Date.now(), tokenUsage };
  save(JSON.stringify({ entry: { session } }), CHILD, "listing-summary.json");
}

function saveCommand(sessionId: string, id: string, finalized: boolean): void {
  save(JSON.stringify({ process_id: id, finalized }), sessionId, "processes", id, "output-state.json");
}

function finishWork(sessionId: string): void {
  for (const work of running) {
    const finish = join(finishDir, work);
    if (!existsSync(finish)) continue;
    rmSync(finish);
    running.delete(work);
    childTokens += 15;
    if (work === CHILD) saveChild(sessionId, "idle", { totalTokens: childTokens });
    else saveCommand(sessionId, work, true);
    logEntry({ event: "work-finished", text: work });
  }
}

function runChildLater(sessionId: string, tokenUsage: object | null): void {
  setTimeout(() => {
    if (running.has(CHILD)) saveChild(sessionId, "running", tokenUsage);
  }, 200);
}

function followUp(peer: AcpPeer, sessionId: string): void {
  running.add(CHILD);
  const step = { toolCallId: "effect-follow-up", _meta: { tool_name: "agents.send_message", effect_kind: "tool" } };
  peer.update(sessionId, { sessionUpdate: "tool_call", ...step, title: "Send message", status: "in_progress" });
  peer.update(sessionId, { sessionUpdate: "tool_call_update", ...step, status: "completed" });
  saveChild(sessionId, "idle", { totalTokens: 15 });
  runChildLater(sessionId, { totalTokens: 15 });
}

function start(peer: AcpPeer, sessionId: string, work: string): void {
  running.add(work);
  const toolCallId = `effect-${work}`;
  peer.update(sessionId, { sessionUpdate: "tool_call", toolCallId, title: "Starting", status: "in_progress" });
  if (work === CHILD) saveChild(sessionId, "idle", null);
  else saveCommand(sessionId, work, false);
  peer.update(sessionId, {
    sessionUpdate: "tool_call_update",
    toolCallId,
    status: "completed",
    ...(work === CHILD
      ? { _meta: { tool_name: "agents.spawn", effect_kind: "subagent", child_session_id: CHILD } }
      : {
          _meta: { tool_name: "process.start", effect_kind: "process" },
          rawOutput: { processId: work, status: "running" },
        }),
  });
  if (work === CHILD) runChildLater(sessionId, null);
  setInterval(() => finishWork(sessionId), 50);
}

logEntry({ event: "started", text: process.env.VIBE_DISABLED_TOOLS ?? "" });
serveFakeAcpAgent({
  initialize: (request, peer) =>
    peer.reply(request, {
      protocolVersion: 1,
      agentInfo: { name: "@mistralai/mistral-vibe", version: "3.2.9" },
      agentCapabilities: { loadSession: true, sessionCapabilities: { list: {}, resume: {}, close: {} } },
    }),
  "session/new": (request, peer) => {
    opened += 1;
    const sessionId = `vibe-${process.pid}-${opened}`;
    peer.reply(request, { sessionId, models: MODELS });
  },
  "session/prompt": (request, peer) => {
    const sessionId = request.params.sessionId ?? "";
    const text = (request.params.prompt ?? []).map((block) => block.text ?? "").join("");
    const wake = text.includes("openbot_background_wake");
    logEntry({ event: wake ? "wake" : "prompt", sessionId, text });
    if (text.includes("start subagent")) start(peer, sessionId, CHILD);
    if (text.includes("follow up")) followUp(peer, sessionId);
    if (text.includes("start commands")) for (const id of [FIRST_COMMAND, SECOND_COMMAND]) start(peer, sessionId, id);
    peer.say(sessionId, wake ? "The work is done." : "Started it.");
    peer.reply(request, { stopReason: "end_turn" });
  },
});
