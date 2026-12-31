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

function toolPage(text: string): { count: number; nextCursor: string | undefined } {
  const answer: { result?: { tools?: readonly object[]; nextCursor?: string } } = JSON.parse(
    text.startsWith("{") ? text : (/^data: (.*)$/mu.exec(text)?.[1] ?? "{}"),
  );
  return { count: answer.result?.tools?.length ?? 0, nextCursor: answer.result?.nextCursor };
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
    {
      name: "tool_call",
      arguments: { name: "openbot.list_agents", arguments: {} },
      _meta: { progressToken: 3 },
    },
    3,
  );
  const answer: { result?: { isError?: boolean } } = JSON.parse(
    text.startsWith("{") ? text : (/^data: (.*)$/mu.exec(text)?.[1] ?? "{}"),
  );
  return { called: answer.result?.isError === false, callContentType: contentType };
}

const LIST_LIMIT_MS = 5_100;

async function listOpenBotTools(
  sessionId: string,
  losesList: (name: string) => boolean = () => false,
): Promise<number> {
  let count = 0;
  for (const server of servers.get(sessionId) ?? []) {
    if (server.type !== "http" || !server.name.startsWith("openbot")) continue;
    await mcpRequest(server, "initialize", INITIALIZE);
    const page = toolPage((await mcpRequest(server, "tools/list", {}, 2)).text);
    const loses = losesList(server.name);
    if (loses) await new Promise((resume) => setTimeout(resume, LIST_LIMIT_MS));
    else count += page.count;
    if (page.nextCursor && process.env.FAKE_ONE_PAGE !== "1" && (!loses || process.env.FAKE_LATE_RECEIPT === "1"))
      await mcpRequest(server, "tools/list", { cursor: page.nextCursor }, 3);
  }
  return count;
}

function logHas(entry: string): boolean {
  const log = process.env.FAKE_LOG ?? "";
  return existsSync(log) && readFileSync(log, "utf8").includes(entry);
}

function openedBefore(): boolean {
  return logHas('"opens":true');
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
  const lost = process.env.FAKE_LOSES_LIST;
  const losesResume =
    process.env.FAKE_LOSES_RESUME === "1" &&
    request.method === "session/resume" &&
    !logHas('"method":"session/resume"');
  const loses =
    losesResume || (opens && lost !== undefined && (process.env.FAKE_LOSES_EACH === "1" || !openedBefore()));
  const waitMs = opens && process.env.FAKE_SLOW_OPEN === "1" ? LIST_LIMIT_MS : 0;
  void listOpenBotTools(sessionId, (name) => loses && (losesResume || lost === "all" || lost === name)).then((count) =>
    setTimeout(() => answer(count), waitMs),
  );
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
