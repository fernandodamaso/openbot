import { existsSync, readFileSync } from "node:fs";
import {
  type AcpHandler,
  type AcpParams,
  type AcpRequest,
  logEntry,
  mcpRequest,
  serveFakeAcpAgent,
} from "../acp-agent";

const MODELS = {
  availableModels: [{ modelId: "gemini-3-flash", name: "Gemini 3 Flash" }],
  currentModelId: "gemini-3-flash",
};
const INITIALIZE = {
  protocolVersion: "2025-06-18",
  capabilities: {},
  clientInfo: { name: "fake-agy", version: "1" },
};
const servers = new Map<string, NonNullable<AcpParams["mcpServers"]>>();
let sessions = 0;

function toolCount(text: string): number {
  const answer: { result?: { tools?: readonly object[] } } = JSON.parse(
    text.startsWith("{") ? text : (/^data: (.*)$/mu.exec(text)?.[1] ?? "{}"),
  );
  return answer.result?.tools?.length ?? 0;
}

interface ToolCallOutcome {
  called: boolean | null;
  callContentType: string | null;
}

const NO_CALL: ToolCallOutcome = { called: null, callContentType: null };

async function callOpenBotTool(sessionId: string): Promise<ToolCallOutcome> {
  const server = (servers.get(sessionId) ?? []).find((entry) => entry.type === "http" && entry.name === "openbot");
  if (!server) return NO_CALL;
  await mcpRequest(server, "initialize", INITIALIZE);
  const { text, contentType } = await mcpRequest(
    server,
    "tools/call",
    { name: "list_agents", arguments: {}, _meta: { progressToken: 3 } },
    3,
  );
  const answer: { result?: { isError?: boolean } } = JSON.parse(
    text.startsWith("{") ? text : (/^data: (.*)$/mu.exec(text)?.[1] ?? "{}"),
  );
  return { called: answer.result?.isError === false, callContentType: contentType };
}

async function listOpenBotTools(sessionId: string): Promise<number> {
  let count = 0;
  for (const server of servers.get(sessionId) ?? []) {
    if (server.type !== "http" || !server.name.startsWith("openbot")) continue;
    await mcpRequest(server, "initialize", INITIALIZE);
    count += toolCount((await mcpRequest(server, "tools/list", {}, 2)).text);
  }
  return count;
}

function openedBefore(): boolean {
  const log = process.env.FAKE_LOG ?? "";
  return existsSync(log) && readFileSync(log, "utf8").includes('"opens":true');
}

const open = (sessionId: string, request: AcpRequest, peer: Parameters<AcpHandler>[1]) => {
  servers.set(sessionId, request.params.mcpServers ?? []);
  const mode = process.env.FAKE_OPEN_LIST ?? "now";
  const opens = request.method === "session/new" && (request.params.mcpServers ?? []).length > 0;
  const answer = (listed: number | null) => {
    logEntry({ method: request.method, sessionId, mode, listed, opens });
    peer.reply(request, request.method === "session/new" ? { sessionId, models: MODELS } : { models: MODELS });
  };
  if (mode === "never" || (mode === "second" && !openedBefore())) return answer(null);
  void listOpenBotTools(sessionId).then(answer);
};

serveFakeAcpAgent({
  initialize: (request, peer) => {
    peer.reply(request, {
      protocolVersion: 1,
      authMethods: [],
      agentInfo: { name: "Antigravity ACP Server", version: process.env.FAKE_VERSION ?? "1.5.12" },
      agentCapabilities: { loadSession: true, sessionCapabilities: { resume: {} } },
    });
  },
  "session/new": (request, peer) => {
    sessions += 1;
    open(`s-${process.pid}-${sessions}`, request, peer);
  },
  "session/resume": (request, peer) => open(request.params.sessionId ?? "", request, peer),
  "session/prompt": (request, peer) => {
    const sessionId = request.params.sessionId ?? "";
    const text = (request.params.prompt ?? []).map((block) => block.text ?? "").join("");
    const finish = (listed: number | null, outcome = NO_CALL) => {
      logEntry({ method: request.method, sessionId, listed, ...outcome });
      peer.say(sessionId, "OK");
      peer.reply(request, { stopReason: "end_turn" });
    };
    if (/\bcall\b/u.test(text)) void callOpenBotTool(sessionId).then((outcome) => finish(null, outcome));
    else if (/\blist\b/u.test(text)) void listOpenBotTools(sessionId).then((listed) => finish(listed));
    else finish(null);
  },
});
