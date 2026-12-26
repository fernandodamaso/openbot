import { getString, isRecord } from "../../src/backend/protocol";
import { readJsonLines } from "../complete-lines";

export interface CodexRequestEntry {
  method: string | null;
  threadId: string | null;
  input: string;
}

export const readCodexRequests = (logPath: string): CodexRequestEntry[] =>
  readJsonLines<unknown>(logPath).map((value) => {
    const entry = isRecord(value) ? value : {};
    const params = isRecord(entry.params) ? entry.params : {};
    return {
      method: getString(entry, "method"),
      threadId: getString(params, "threadId"),
      input: JSON.stringify(params.input ?? ""),
    };
  });

export interface FakeCodexOptions {
  version?: string;
  models?: readonly { model: string; displayName: string }[];
  logPath?: string;
  callMark?: string;
  setup?: string;
  cases?: string;
  onMessage?: string;
}

const NEWLINE = String.raw`"\n"`;

export function fakeCodexProgram({
  version = "0.160.1",
  models = [{ model: "gpt-6-luna", displayName: "GPT-6 Luna" }],
  logPath,
  callMark,
  setup = "",
  cases = "",
  onMessage = "",
}: FakeCodexOptions = {}): string {
  return `#!/usr/bin/env node
if (process.argv.includes("--version")) {
  process.stdout.write("codex-cli ${version}" + ${NEWLINE});
  process.exit(0);
}
const LOG = ${JSON.stringify(logPath ?? null)};
const CALL_MARK = ${JSON.stringify(callMark ?? null)};
const config = { config: { mcp_servers: {} }, layers: [{ name: { type: "user", file: "/fake/.codex/config.toml", profile: null }, version: "1", config: { mcp_servers: {} } }] };
let buffer = "";
let threads = 0;
let turns = 0;
const waiting = new Map();
process.stdout.on("error", (error) => {
  if (error.code === "EPIPE") process.exit(0);
  throw error;
});
const log = (entry) => {
  if (LOG) require("node:fs").appendFileSync(LOG, JSON.stringify(entry) + ${NEWLINE});
};
const write = (message) => process.stdout.write(JSON.stringify(message) + ${NEWLINE});
const reply = (message, result) => write({ id: message.id, result });
const refuse = (message) => write({ id: message.id, error: { code: -32601, message: "Method not found: " + message.method } });
const inputText = (message) => (message.params.input || []).map((item) => item.text || "").join(${NEWLINE});
const startTurn = (message, turnId = "turn-" + (++turns)) => {
  reply(message, { turn: { id: turnId, status: "inProgress", items: [] } });
  write({ method: "turn/started", params: { threadId: message.params.threadId, turn: { id: turnId } } });
  return turnId;
};
const finish = (threadId, turnId, text = "Done.") => {
  const item = { type: "agentMessage", id: "message-" + turnId, text, phase: "final_answer" };
  write({ method: "item/completed", params: { threadId, turnId, item } });
  write({ method: "turn/completed", params: { threadId, turn: { id: turnId, status: "completed" } } });
};
const callTool = (threadId, turnId, name, args, id = "tool-" + turnId) => {
  waiting.set(id, { threadId, turnId });
  write({
    id,
    method: "item/tool/call",
    params: { threadId, turnId, callId: "call-" + turnId, namespace: "openbot", tool: "tool_call", arguments: { name: "openbot." + name, arguments: args } },
  });
};
const markedCall = (text) => {
  if (!CALL_MARK || !text.includes(CALL_MARK)) return null;
  const match = [...text.matchAll(${String.raw`/<<ARGS([\s\S]*?)ARGS>>/g`})].at(-1);
  return match ? JSON.parse(match[1].replace(${String.raw`/\\"/g`}, '"')) : null;
};
${setup}
const answer = (message) => {
  const params = message.params || {};
  switch (message.method) {
${cases}
    case "initialize": return reply(message, {});
    case "account/read": return reply(message, { account: { type: "chatgpt", email: "codex@example.com" } });
    case "account/rateLimits/read": return reply(message, { rateLimits: { limitId: "codex", primary: null, secondary: null }, rateLimitsByLimitId: null });
    case "model/list": return reply(message, { data: ${JSON.stringify(models)} });
    case "plugin/list": return reply(message, { marketplaces: [] });
    case "config/read": return reply(message, config);
    case "config/batchWrite": return reply(message, {});
    case "thread/start": return reply(message, { thread: { id: "thread-" + (++threads), turns: [] } });
    case "thread/resume":
    case "thread/read": return reply(message, { thread: { id: params.threadId, turns: [] } });
    case "thread/unsubscribe": return reply(message, { status: "Unsubscribed" });
    case "thread/turns/list":
    case "thread/items/list": return reply(message, { data: [], nextCursor: null });
    case "turn/start": {
      const turnId = startTurn(message);
      const call = markedCall(inputText(message));
      if (!call) return setTimeout(() => finish(params.threadId, turnId), 20);
      const { __tool, ...args } = call;
      return callTool(params.threadId, turnId, __tool, args);
    }
    case "turn/interrupt": {
      reply(message, {});
      return write({ method: "turn/completed", params: { threadId: params.threadId, turn: { id: params.turnId, status: "interrupted" } } });
    }
    default: return refuse(message);
  }
};
process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk) => {
  buffer += chunk;
  let newline = buffer.indexOf(${NEWLINE});
  while (newline >= 0) {
    const line = buffer.slice(0, newline);
    buffer = buffer.slice(newline + 1);
    newline = buffer.indexOf(${NEWLINE});
    if (!line) continue;
    const message = JSON.parse(line);
    ${onMessage}
    if (message.method && message.id !== undefined) answer(message);
    else if (!message.method && waiting.has(message.id)) {
      const turn = waiting.get(message.id);
      waiting.delete(message.id);
      log({ turnId: turn.turnId, result: message.result ?? null, error: message.error ?? null });
      finish(turn.threadId, turn.turnId);
    }
  }
});
`;
}
