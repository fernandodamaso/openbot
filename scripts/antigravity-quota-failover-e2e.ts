import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { AGENT_PROVIDERS, type AgentEvent, MODEL_SWITCH_ITEM_TYPES } from "@openbot/contracts/ipc";
import { isDynamicRecord } from "@openbot/contracts/runtime-values";
import { sourceText } from "@openbot/i18n/source";
import { Effect } from "effect";
import { THREAD_TITLE_MARKER } from "../src/backend/agent/thread-title";
import { readJsonLines } from "./complete-lines";
import { idleAgentBrowser } from "./provider-fakes/host";
import { isIdle, waitFor } from "./wait-for";

const OUT = resolve(import.meta.dirname, "../.openbot-build/antigravity-quota-failover-e2e");
const root = await mkdtemp(join(tmpdir(), "openbot-antigravity-quota-failover-"));
const userData = join(root, "user-data");
const home = join(root, "home");
const install = join(root, "antigravity");
const fakeAgy = join(install, "1.5.4", "bin", "antigravity");
const logPath = join(root, "agy.jsonl");
const BACKUP = "gemini-flash";
const CONTINUATION =
  "The previous provider stopped after starting this task: it reached its usage limit, failed with an error, or the user left its account out of the account pool.";

process.env.HOME = home;
process.env.GEMINI_HOME = join(home, ".gemini");
process.env.OPENBOT_ANTIGRAVITY_PATH = fakeAgy;
process.env.FAKE_AGY_LOG = logPath;
mkdirSync(home, { recursive: true });

const { AgentService } = await import("../src/backend/agent-service");
const { AgentStore } = await import("../src/backend/agent-store");
const { runCauseEffect } = await import("../src/backend/effect-boundary");
const { MailboxStore } = await import("../src/backend/mailbox-store");
const { OpenBotDatabase } = await import("../src/backend/openbot-database");
const { providerResetDelayMs } = await import("../src/backend/agent/provider-diagnostics");
const { NO_PROVIDER_CREDENTIALS } = await import("../src/backend/provider-drivers");

const FAKE_AGY = `#!/usr/bin/env node
const fs = require("node:fs");
const NL = String.fromCharCode(10);
if (process.argv[2] === "--version") {
  process.stdout.write("1.5.4" + NL);
  process.exit(0);
}
const log = (entry) => fs.appendFileSync(process.env.FAKE_AGY_LOG, JSON.stringify(entry) + NL);
const write = (message) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...message }) + NL);
const MODELS = ["gemini-quota-a", "gemini-quota-b", "gemini-quota-c", "gemini-quota-d", "gemini-quota-e", "gemini-quota-pool", "gemini-quota-reason", "gemini-quota-reason-b", "gemini-spent", "gemini-rate", "gemini-rate-b", "gemini-net", "gemini-gone", "gemini-gone-b", "gemini-gone-c", "gemini-gone-d", "gemini-license", "gemini-license-long", "gemini-credits-a", "gemini-credits-b", "gemini-lost", "gemini-lost-b", "gemini-lost-c", "gemini-reset", "gemini-locked-a", "gemini-locked-b", "gemini-parallel", "gemini-asker", "gemini-reply-a", "gemini-reply-b", "gemini-reply-c", "gemini-reply-q", "gemini-open-a", "gemini-open-b", "gemini-open-c", "gemini-open-d", "gemini-open-e", "gemini-open-f", "gemini-open-g", "gemini-open-h", "gemini-forbidden", "gemini-forbidden-page", "gemini-location-a", "gemini-location-b", "gemini-location-c", "gemini-location-d", "gemini-location-e", "gemini-location-f", "gemini-location-g", "gemini-location-h", "gemini-location-i", "gemini-flash", "gemini-quota-held", "gemini-rate-held", "gemini-rate-act", "gemini-key", "gemini-key-b", "gemini-key-c", "gemini-key-d", "gemini-key-held", "gemini-short-hold"];
const servers = new Map();
const models = { availableModels: MODELS.map((modelId) => ({ modelId, name: modelId })) };
const current = new Map();
const setup = (sessionId) => ({ sessionId, models: { ...models, currentModelId: current.get(sessionId) ?? MODELS[0] } });
const update = (sessionId, value) => write({ method: "session/update", params: { sessionId, update: value } });
let sessions = 0;
function handle(message) {
  const params = message.params ?? {};
  if (message.id === undefined) return;
  if (message.method === "initialize")
    return write({ id: message.id, result: { protocolVersion: 1, authMethods: [], agentInfo: { name: "antigravity", version: "1.5.4" }, agentCapabilities: { loadSession: true, sessionCapabilities: { resume: {} } } } });
  if (message.method === "session/new") {
    const sessionId = "agy-" + process.pid + "-" + ++sessions;
    servers.set(sessionId, params.mcpServers ?? []);
    return write({ id: message.id, result: setup(sessionId) });
  }
  if (message.method === "session/resume" || message.method === "session/load") {
    servers.set(params.sessionId, params.mcpServers ?? []);
    return write({ id: message.id, result: setup(params.sessionId) });
  }
  if (message.method === "session/set_model") {
    current.set(params.sessionId, params.modelId);
    return write({ id: message.id, result: {} });
  }
  if (message.method === "session/prompt") {
    const text = params.prompt.map((block) => block.text ?? "").join("");
    if (text.includes(${JSON.stringify(THREAD_TITLE_MARKER)})) {
      update(params.sessionId, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: '{"title":"Work"}' } });
      return write({ id: message.id, result: { stopReason: "end_turn" } });
    }
    if (teammateTurn(message, params, text)) return;
    const model = current.get(params.sessionId) ?? MODELS[0];
    const quota = (model.startsWith("gemini-quota-") || model === "gemini-spent") && text.includes("QUOTA-NOW");
    const rate = model.startsWith("gemini-rate") && text.includes("RATE-NOW");
    const net = model === "gemini-net" && text.includes("NET-NOW");
    const gone = model.startsWith("gemini-gone") && text.includes("GONE-NOW");
    const license = model === "gemini-license" && text.includes("LICENSE-NOW");
    const licenseLong = model === "gemini-license-long" && text.includes("LICENSE-NOW");
    const credits = model.startsWith("gemini-credits-") && text.includes("CREDITS-NOW");
    const lost = model.startsWith("gemini-lost") && text.includes("LOST-NOW");
    const reset = model === "gemini-reset" && text.includes("RESET-NOW");
    const locked = model.startsWith("gemini-locked-") && text.includes("LOCK-NOW");
    const open = model.startsWith("gemini-open-") && text.includes("OPEN-NOW");
    const forbidden = model.startsWith("gemini-forbidden") && text.includes("FORBIDDEN-NOW");
    const location = model.startsWith("gemini-location-") && /LOCATION-NOW|PING-NOW gemini-location-/.test(text);
    log({ model, quota: quota || credits || reset || locked || open, rate: rate || net || gone || license || licenseLong || lost || forbidden || location, text });
    if (location) {
      if (text.includes("ACT-FIRST"))
        update(params.sessionId, { sessionUpdate: "tool_call", toolCallId: "read-" + Date.now(), title: "Read notes.txt", kind: "read", status: "completed", rawInput: { path: "notes.txt" } });
      update(params.sessionId, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: NL + "\u26A0 FAILED_PRECONDITION (code 400): User location is not supported for the API use." } });
      return write({ id: message.id, result: { stopReason: "end_turn" } });
    }
    if (licenseLong)
      return write({ id: message.id, error: { code: -32603, message: "Internal error: " + JSON.stringify({ request: "x".repeat(260), error: { code: 403, message: "You do not have a valid license of this product.", status: "PERMISSION_DENIED" } }) } });
    if (lost || reset) {
      if (text.includes("ACT-FIRST"))
        update(params.sessionId, { sessionUpdate: "tool_call", toolCallId: "read-" + Date.now(), title: "Read notes.txt", kind: "read", status: "completed", rawInput: { path: "notes.txt" } });
      const failure = lost
        ? model === "gemini-lost"
          ? "\u26A0 Agent execution error: agent executor error: Error 404, Message: Requested entity was not found., Status: NOT_FOUND, Details: []"
          : "\u26A0 NOT_FOUND (code 404): Requested entity was not found."
        : "\u26A0 Agent execution error: agent executor error: Error 429, Message: Quota exhausted for this model., Status: RESOURCE_EXHAUSTED, Details: [map[@type:type.googleapis.com/google.rpc.RetryInfo retryDelay:42s] map[@type:type.googleapis.com/google.rpc.ErrorInfo domain:cloudcode-pa.googleapis.com metadata:map[model:gemini-reset quotaResetDelay:1h0m0s] reason:QUOTA_EXHAUSTED]]";
      update(params.sessionId, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: NL + failure } });
      return write({ id: message.id, result: { stopReason: "end_turn" } });
    }
    if (open) {
      if (text.includes("ACT-FIRST"))
        update(params.sessionId, { sessionUpdate: "tool_call", toolCallId: "read-" + Date.now(), title: "Read notes.txt", kind: "read", status: "completed", rawInput: { path: "notes.txt" } });
      const lock = "Individual quota reached. Please upgrade your subscription to increase your limits. Resets in 166h57m22s.";
      if (text.includes("SAY-FIRST"))
        update(params.sessionId, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "I will check the notes." } });
      const headed = model === "gemini-open-a" || model === "gemini-open-b";
      const notice = headed ? "\u26A0 Usage Limit Reached" + NL + NL + lock : model === "gemini-open-e" ? "\u26A0 Agent execution error: " + lock : model === "gemini-open-g" ? "\u26A0 Agent execution error: agent executor error: generating and executing: RESOURCE_EXHAUSTED (code 429): " + lock : "\u26A0 " + lock;
      if (model === "gemini-open-h")
        update(params.sessionId, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: NL + "\u26A0 API error (attempt 1): Error 503, Message: The service is busy., Status: UNAVAILABLE" } });
      update(params.sessionId, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: NL + notice } });
      if (model === "gemini-open-h") return write({ id: message.id, result: { stopReason: "end_turn" } });
      return;
    }
    if (locked) {
      const lock = "Individual quota reached. Please upgrade your subscription to increase your limits. Resets in 89h21m";
      const failure = model === "gemini-locked-a" ? "\u26A0 Usage Limit Reached" + NL + NL + lock : "\u26A0 Agent execution error: " + lock;
      update(params.sessionId, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: NL + failure } });
      return write({ id: message.id, result: { stopReason: "end_turn" } });
    }
    if (model === "gemini-short-hold" && text.includes("HOLD-NOW")) {
      update(params.sessionId, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: NL + "\u26A0 Agent execution error: Individual quota reached. Please upgrade your subscription to increase your limits. Resets in 1s" } });
      return write({ id: message.id, result: { stopReason: "end_turn" } });
    }
    if (model.startsWith("gemini-key") && text.includes("KEY-RATE")) {
      update(params.sessionId, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: NL + "\u26A0 Agent execution error: agent executor error: Error 429, Message: Resource has been exhausted (e.g. check quota)., Status: RESOURCE_EXHAUSTED, Details: []" } });
      return write({ id: message.id, result: { stopReason: "end_turn" } });
    }
    if (model.startsWith("gemini-key") && text.includes("KEY-NOW") && process.env.GEMINI_API_KEY) {
      update(params.sessionId, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: NL + "\u26A0 Agent execution error: agent executor error: Error 402, Message: Your prepayment credits are depleted. Please go to AI Studio at https://ai.studio/projects to manage your project and billing., Status: RESOURCE_EXHAUSTED, Details: []" } });
      return write({ id: message.id, result: { stopReason: "end_turn" } });
    }
    if (credits) {
      if (text.includes("ACT-FIRST"))
        update(params.sessionId, { sessionUpdate: "tool_call", toolCallId: "read-" + Date.now(), title: "Read notes.txt", kind: "read", status: "completed", rawInput: { path: "notes.txt" } });
      update(params.sessionId, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: NL + "\u26A0 Your AI credits balance is too low to continue." } });
      return write({ id: message.id, result: { stopReason: "end_turn" } });
    }
    if (net || gone || license || forbidden) {
      const failure = forbidden
        ? model === "gemini-forbidden"
          ? "\u26A0 Agent execution error: agent executor error: HTTP 403 Forbidden: Your client does not have permission to get URL /v1beta/models/gemini-forbidden:streamGenerateContent from this server."
          : "\u26A0 Agent execution error: agent executor error: 403. That\u2019s an error. Your client does not have permission to get URL /v1beta/models/gemini-forbidden-page:streamGenerateContent from this server. That\u2019s all we know."
        : license
        ? "\u26A0 Agent execution error: agent executor error: Error 403, Message: You do not have a valid license of this product., Status: PERMISSION_DENIED, Details: []"
        : net
        ? "\u26A0 Agent execution terminated due to error: Post https://cloudcode-pa.googleapis.com/v1internal:streamGenerateContent: read tcp 192.0.2.5:5555->198.51.100.1:443: read: connection reset by peer"
        : model === "gemini-gone"
          ? "\u26A0 Unknown model ID: " + model
          : model === "gemini-gone-c"
            ? "\u26A0 Agent execution error: request failed with code 410 Gone"
            : model === "gemini-gone-d"
              ? "\u26A0 The model " + model + " has been retired"
              : "\u26A0 Model " + model + " is unavailable for this account";
      update(params.sessionId, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: NL + failure } });
      return write({ id: message.id, result: { stopReason: "end_turn" } });
    }
    if (rate) {
      if (text.includes("ACT-FIRST"))
        update(params.sessionId, { sessionUpdate: "tool_call", toolCallId: "read-" + Date.now(), title: "Read notes.txt", kind: "read", status: "completed", rawInput: { path: "notes.txt" } });
      update(params.sessionId, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: NL + "\u26A0 Agent execution error: request failed with code 429" } });
      return write({ id: message.id, result: { stopReason: "end_turn" } });
    }
    const gate = model === "gemini-parallel" ? /GATE-[A-Z]+/.exec(text)?.[0] : undefined;
    if (gate) {
      update(params.sessionId, { sessionUpdate: "tool_call", toolCallId: "read-" + gate, title: "Read notes.txt", kind: "read", status: "completed", rawInput: { path: "notes.txt" } });
      const timer = setInterval(() => {
        if (!fs.existsSync(process.env.FAKE_AGY_LOG + "." + gate)) return;
        clearInterval(timer);
        update(params.sessionId, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: NL + "\u26A0 Usage Limit Reached" + NL + NL + "You have reached your current quota for this period. Your limit will reset in 6 days, 22 hours." } });
        write({ id: message.id, result: { stopReason: "end_turn" } });
      }, 25);
      return;
    }
    if (quota) {
      if (text.includes("ACT-FIRST") && model !== "gemini-spent")
        update(params.sessionId, { sessionUpdate: "tool_call", toolCallId: "read-" + Date.now(), title: "Read notes.txt", kind: "read", status: "completed", rawInput: { path: "notes.txt" } });
      const notice = model === "gemini-quota-pool"
        ? "\u26A0 RESOURCE_EXHAUSTED (code 429): Quota pool exhausted. Contact your administrator to enable overages."
        : model.startsWith("gemini-quota-reason")
          ? "\u26A0 Agent execution error: agent executor error: Error 429, Message: You have no more requests for this model., Status: RESOURCE_EXHAUSTED, Details: [map[@type:type.googleapis.com/google.rpc.ErrorInfo domain:cloudcode-pa.googleapis.com reason:QUOTA_EXHAUSTED]]"
          : "\u26A0 Usage Limit Reached" + NL + NL + "You have reached your current quota for this period. Your limit will reset in 6 days, 22 hours.";
      update(params.sessionId, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: NL + notice } });
      return write({ id: message.id, result: { stopReason: "end_turn" } });
    }
    update(params.sessionId, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "Done." } });
    return write({ id: message.id, result: { stopReason: "end_turn" } });
  }
  write({ id: message.id, result: {} });
}
async function bridge(server, session, body) {
  const headers = { "content-type": "application/json", accept: "application/json, text/event-stream" };
  for (const header of server.headers ?? []) headers[header.name] = header.value;
  if (session.id) headers["mcp-session-id"] = session.id;
  const response = await fetch(server.url, { method: "POST", headers, body: JSON.stringify({ jsonrpc: "2.0", ...body }) });
  session.id = response.headers.get("mcp-session-id") ?? session.id;
  return response.text();
}
async function sendMessage(sessionId, args) {
  const server = (servers.get(sessionId) ?? []).find((entry) => entry.name === "openbot");
  const session = { id: null };
  await bridge(server, session, { id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "fake-agy", version: "1" } } });
  await bridge(server, session, { method: "notifications/initialized" });
  await bridge(server, session, { id: 2, method: "tools/call", params: { name: "tool_call", arguments: { name: "openbot.send_message", arguments: args } } });
}
const after = (text, prefix) => {
  const start = text.lastIndexOf(prefix);
  if (start < 0) return undefined;
  const from = start + prefix.length;
  return text.slice(from, text.indexOf('"', from));
};
function teammateTurn(message, params, text) {
  const sessionId = params.sessionId;
  const model = current.get(sessionId) ?? MODELS[0];
  const marker = text.lastIndexOf("--- current message ---");
  const latest = marker < 0 ? text : text.slice(marker);
  const done = (answer) => {
    update(sessionId, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: answer } });
    write({ id: message.id, result: { stopReason: "end_turn" } });
  };
  if (model === "gemini-asker" && latest.includes("ASK-TEAMMATE ")) {
    const [, recipient, word] = latest.slice(latest.lastIndexOf("ASK-TEAMMATE ")).split(NL)[0].split(" ");
    log({ model, quota: false, rate: false, text });
    sendMessage(sessionId, { recipientAgentIds: [recipient], text: "PING-NOW " + word, expectsReply: true }).then(() => done("Asked."));
    return true;
  }
  if (!latest.includes("PING-NOW") || !(model.startsWith("gemini-reply-") || model === "gemini-flash")) return false;
  log({ model, quota: false, rate: false, text });
  const sender = after(latest, 'recipientAgentIds ["');
  const replyTo = after(latest, 'replyToMessageId "');
  if (model === "gemini-flash") {
    sendMessage(sessionId, { recipientAgentIds: [sender], text: "BACKUP-REPLY", replyToMessageId: replyTo, expectsReply: false }).then(() => done("Status: done"));
    return true;
  }
  const args = model === "gemini-reply-c"
    ? { recipientAgentIds: [sender], text: "PROGRESS-NOTE", expectsReply: false }
    : { recipientAgentIds: [sender], text: "TEAMMATE-REPLY", replyToMessageId: replyTo, expectsReply: false };
  const callId = "send-" + Date.now();
  const shown = model !== "gemini-reply-b";
  if (shown) update(sessionId, { sessionUpdate: "tool_call", toolCallId: callId, title: "openbot / tool_call", kind: "other", status: "in_progress", rawInput: { name: "openbot.send_message" } });
  sendMessage(sessionId, args).then(() => {
    if (shown) update(sessionId, { sessionUpdate: "tool_call_update", toolCallId: callId, status: "completed", rawOutput: { ok: true } });
    done(model === "gemini-reply-q"
      ? NL + "\u26A0 Usage Limit Reached" + NL + NL + "Individual quota reached. Please upgrade your subscription to increase your limits. Resets in 89h21m"
      : NL + "\u26A0 Agent execution terminated due to error: Post https://cloudcode-pa.googleapis.com/v1internal:streamGenerateContent: read tcp 192.0.2.5:5555->198.51.100.1:443: read: connection reset by peer");
  });
  return true;
}
let buffer = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk) => {
  buffer += chunk;
  let index;
  while ((index = buffer.indexOf(NL)) >= 0) {
    const line = buffer.slice(0, index);
    buffer = buffer.slice(index + 1);
    if (line.trim()) handle(JSON.parse(line));
  }
});
setInterval(() => {}, 1000);
`;

interface Prompt {
  model: string;
  quota: boolean;
  rate: boolean;
  text: string;
}

interface CaseReport {
  name: string;
  status: string;
  model: string | undefined;
  prompts: { model: string; quota: boolean; rate: boolean; continuation: boolean; workSteps: boolean }[];
  errors: number;
  passed: boolean;
}

const report: { cases: CaseReport[]; passed: boolean; error?: string } = { cases: [], passed: false };

const prompts = () => readJsonLines<Prompt>(logPath);

await mkdir(join(install, "1.5.4", "bin"), { recursive: true });
await writeFile(fakeAgy, FAKE_AGY, { mode: 0o755 });
const database = new OpenBotDatabase(userData);
const store = new AgentStore(userData, home, database);
const mailbox = new MailboxStore(userData, store.sharedRoot, store.database);
let savedKey: string | null = null;
const saveKey = async (key: string | null) => {
  const change = agents.changeProviderCredential("antigravity", () =>
    Effect.sync(() => {
      savedKey = key;
    }),
  );
  const busy = sourceText("error.provider.cliBusyRetry", { provider: "Gemini" });
  const deadline = Date.now() + 20_000;
  for (;;) {
    const failure = await runCauseEffect(change).then(
      () => null,
      (error: unknown) => error,
    );
    if (failure === null) return;
    if (!(failure instanceof Error && failure.message === busy) || Date.now() > deadline) throw failure;
    await new Promise((done) => setTimeout(done, 100));
  }
};
const agents = new AgentService({
  store,
  mailbox,
  browser: idleAgentBrowser,
  preferredProvider: "antigravity",
  offProviders: AGENT_PROVIDERS.filter((provider) => provider !== "antigravity"),
  credentials: {
    ...NO_PROVIDER_CREDENTIALS,
    apiKey: (provider) => (provider === "antigravity" ? savedKey : null),
  },
});
const events: AgentEvent[] = [];
agents.on("event", (event) => events.push(event));

const skipRoutine = (agentId: string) =>
  agents.createRoutine({
    agentId,
    name: "Daily check",
    instruction: "Say hello.",
    active: true,
    timezone: "UTC",
    schedule: { kind: "daily", time: "09:00" },
    limitPolicy: "skip",
  });

const idle = (agentId: string) => isIdle(agents, agentId);

function endedStatus(deliveryId: string | undefined) {
  const status = deliveryId ? mailbox.getDelivery(deliveryId)?.delivery.status : undefined;
  return status === "completed" || status === "failed" || status === "interrupted" ? status : null;
}

const promptReport = ({ model, quota, rate, text }: Prompt): CaseReport["prompts"][number] => ({
  model,
  quota,
  rate,
  continuation: text.includes(CONTINUATION),
  workSteps: text.includes("Read notes.txt"),
});

async function createIdleAgent(options: {
  name: string;
  model: string;
  description: string;
  label?: string;
  automatic?: boolean;
  order?: readonly string[];
}) {
  const { name, model, description, label = name, automatic = true, order } = options;
  const agent = await runCauseEffect(
    agents.createAgent({
      name,
      description,
      avatarSeed: model,
      avatarHue: null,
      provider: "antigravity",
      model,
      initialMessage: "Hello.",
    }),
  );
  await waitFor(`${label}: the first turn`, () => idle(agent.id));
  if (order)
    await runCauseEffect(
      agents.updateAgent({
        agentId: agent.id,
        backupModels: { automatic, order: order.map((backup) => ({ provider: "antigravity", model: backup })) },
      }),
    );
  return agent;
}

async function runCase(
  name: string,
  model: string,
  automatic: boolean,
  text: string,
  order: readonly string[] = [BACKUP],
): Promise<CaseReport> {
  const agent = await createIdleAgent({ name, model, description: "Checks a spent Gemini quota.", automatic, order });
  const since = events.length;
  const before = prompts().length;
  const receipt = await runCauseEffect(agents.sendMessage({ agentId: agent.id, text }));
  const deliveryId = receipt.deliveries[0]?.id;
  assert.ok(deliveryId, `${name}: the message has a delivery`);
  const status = await waitFor(`${name}: the message to end`, () => endedStatus(deliveryId));
  const result: CaseReport = {
    name,
    status,
    model: store.list().find((candidate) => candidate.id === agent.id)?.model,
    prompts: prompts().slice(before).map(promptReport),
    errors: events.slice(since).filter((event) => event.type === "error" && event.agentId === agent.id).length,
    passed: false,
  };
  report.cases.push(result);
  assert.equal(status, "completed", `${name}: ${mailbox.getDelivery(deliveryId)?.delivery.error ?? status}`);
  assert.equal(result.model, BACKUP, `${name}: the agent is on the backup model`);
  assert.equal(result.errors, 0, `${name}: no error shows`);
  return result;
}

try {
  await runCauseEffect(agents.initialize());

  const before = await runCase("quota before work", "gemini-quota-a", true, "QUOTA-NOW");
  assert.deepEqual(
    before.prompts.map((prompt) => [prompt.model, prompt.continuation]),
    [
      ["gemini-quota-a", false],
      [BACKUP, false],
    ],
    "The message runs again on the backup, as a new message.",
  );
  before.passed = true;

  for (const [name, model, automatic] of [
    ["quota after work, switch without asking", "gemini-quota-b", true],
    ["quota after work, ask before switching", "gemini-quota-c", false],
    ["exhausted quota pool after work, switch without asking", "gemini-quota-pool", true],
    ["429 with an exhausted quota after work, ask before switching", "gemini-quota-reason", false],
  ] as const) {
    const after = await runCase(name, model, automatic, "ACT-FIRST QUOTA-NOW");
    assert.deepEqual(
      after.prompts.map((prompt) => [prompt.model, prompt.continuation]),
      [
        [model, false],
        [BACKUP, true],
      ],
      `${name}: the backup continues the started work.`,
    );
    const moved = store.list().find((candidate) => candidate.name === name);
    assert.ok(moved, `${name}: the agent exists`);
    const backupName =
      agents.listModels().find((option) => option.provider === "antigravity" && option.id === BACKUP)?.name ?? BACKUP;
    const notes = (await runCauseEffect(agents.readConversation(moved.id))).messages
      .filter((message) => message.itemType === MODEL_SWITCH_ITEM_TYPES["usage-limit"])
      .map((message) => message.text);
    assert.deepEqual(
      notes,
      [
        sourceText(automatic ? "status.agent.modelSwitchedForLimit" : "status.agent.modelSwitchedForLimitStartedWork", {
          model: backupName,
        }),
      ],
      `${name}: the note says why the agent switched.`,
    );
    after.passed = true;
  }

  const chained = await runCase(
    "quota after work, first backup spent too, ask before switching",
    "gemini-quota-d",
    false,
    "ACT-FIRST QUOTA-NOW",
    ["gemini-spent", BACKUP],
  );
  assert.deepEqual(
    chained.prompts.map((prompt) => [prompt.model, prompt.continuation, prompt.workSteps]),
    [
      ["gemini-quota-d", false, false],
      ["gemini-spent", true, true],
      [BACKUP, true, true],
    ],
    "The next backup continues the work that the first provider started.",
  );
  chained.passed = true;

  const rate = await runCase("rate limit before work", "gemini-rate", true, "RATE-NOW");
  assert.deepEqual(
    rate.prompts.map((prompt) => [prompt.model, prompt.continuation]),
    [
      ["gemini-rate", false],
      [BACKUP, false],
    ],
    "The message runs again on the backup after a rate limit.",
  );
  rate.passed = true;

  const rateAfter = await runCase(
    "rate limit after work, switch without asking",
    "gemini-rate-b",
    true,
    "ACT-FIRST RATE-NOW",
  );
  assert.deepEqual(
    rateAfter.prompts.map((prompt) => [prompt.model, prompt.continuation, prompt.workSteps]),
    [
      ["gemini-rate-b", false, false],
      [BACKUP, true, true],
    ],
    "The backup continues the work that a rate limit stopped.",
  );
  rateAfter.passed = true;

  const lostAfter = await runCase("404 after work", "gemini-lost", true, "ACT-FIRST LOST-NOW");
  assert.deepEqual(
    lostAfter.prompts.map((prompt) => [prompt.model, prompt.continuation, prompt.workSteps]),
    [
      ["gemini-lost", false, false],
      [BACKUP, true, true],
    ],
    "The backup continues the work that a 404 after the first answer stopped.",
  );
  lostAfter.passed = true;

  const lostBefore = await runCase("404 before work on a model that answered", "gemini-lost-b", true, "LOST-NOW");
  assert.deepEqual(
    lostBefore.prompts.map((prompt) => [prompt.model, prompt.continuation]),
    [
      ["gemini-lost-b", false],
      [BACKUP, false],
    ],
    "The backup runs the message again after a 404 on a model that already answered in this session.",
  );
  lostBefore.passed = true;

  {
    const name = "404 before work, no backup";
    const agent = await createIdleAgent({
      name,
      model: "gemini-lost-c",
      description: "Checks the text of a Gemini 404.",
    });
    const before = prompts().length;
    const receipt = await runCauseEffect(agents.sendMessage({ agentId: agent.id, text: "LOST-NOW" }));
    const deliveryId = receipt.deliveries[0]?.id;
    assert.ok(deliveryId, `${name}: the message has a delivery`);
    const status = await waitFor(`${name}: the message to end`, () => endedStatus(deliveryId));
    await waitFor(`${name}: the queue to settle`, () => idle(agent.id));
    const error = mailbox.getDelivery(deliveryId)?.delivery.error ?? "";
    const sent = prompts()
      .slice(before)
      .map((prompt) => prompt.model);
    const plain = sourceText("error.provider.antigravityServiceFailure", { detail: "" }).trim();
    report.cases.push({
      name,
      status,
      model: "gemini-lost-c",
      prompts: [],
      errors: 0,
      passed: status === "failed" && sent.length === 1 && error.includes(plain),
    });
    assert.equal(status, "failed", `${name}: the message fails`);
    assert.deepEqual(sent, ["gemini-lost-c"], `${name}: OpenBot sends the message one time only`);
    assert.ok(
      error.includes(plain),
      `${name}: the error says that the Gemini service did not complete the request: ${error}`,
    );
  }

  for (const [name, model, text, order] of [
    ["location refused before work", "gemini-location-a", "LOCATION-NOW", [BACKUP]],
    ["location refused after work", "gemini-location-b", "ACT-FIRST LOCATION-NOW", [BACKUP]],
    ["location refused, first backup refused too", "gemini-location-c", "LOCATION-NOW", ["gemini-location-d", BACKUP]],
  ] as const) {
    const refused = await runCase(name, model, true, text, order);
    const continues = text.includes("ACT-FIRST");
    assert.deepEqual(
      refused.prompts.map((prompt) => [prompt.model, prompt.continuation]),
      [model, ...order].map((expected, index) => [expected, continues && index > 0]),
      `${name}: each model gets the message one time, and the last backup answers.`,
    );
    const agentId = store.list().find((candidate) => candidate.name === name)?.id;
    assert.ok(agentId, `${name}: the agent exists`);
    const notes = (await runCauseEffect(agents.readConversation(agentId))).messages
      .filter((message) => message.itemType === MODEL_SWITCH_ITEM_TYPES["provider-error"])
      .map((message) => message.text);
    assert.deepEqual(
      notes,
      order.map((backup) =>
        sourceText("status.agent.modelSwitchedForErrorReason", {
          model: agents.listModels().find((option) => option.id === backup)?.name ?? backup,
          reason: sourceText("status.agent.modelSwitchCauseGeminiLocation"),
        }),
      ),
      `${name}: each note says that the location is the reason.`,
    );
    refused.passed = true;
  }

  {
    const name = "location refused, all backups refused";
    const order = ["gemini-location-f"];
    const agent = await createIdleAgent({
      name,
      model: "gemini-location-e",
      description: "Checks the text of a refused location.",
      order,
    });
    const before = prompts().length;
    const receipt = await runCauseEffect(agents.sendMessage({ agentId: agent.id, text: "LOCATION-NOW" }));
    const deliveryId = receipt.deliveries[0]?.id;
    assert.ok(deliveryId, `${name}: the message has a delivery`);
    const status = await waitFor(`${name}: the message to end`, () => endedStatus(deliveryId));
    await waitFor(`${name}: the queue to settle`, () => idle(agent.id));
    const error = mailbox.getDelivery(deliveryId)?.delivery.error ?? "";
    const sent = prompts().slice(before);
    const plain = sourceText("error.provider.antigravityLocationUnsupported", { detail: "" }).trim();
    const passed = status === "failed" && sent.length === 2 && error.includes(plain);
    report.cases.push({
      name,
      status,
      model: store.list().find((candidate) => candidate.id === agent.id)?.model,
      prompts: sent.map(promptReport),
      errors: 0,
      passed,
    });
    assert.equal(status, "failed", `${name}: the message fails`);
    assert.deepEqual(
      sent.map((prompt) => prompt.model),
      ["gemini-location-e", ...order],
      `${name}: each model gets the message one time`,
    );
    assert.ok(error.includes(plain), `${name}: the error says that the location is the reason: ${error}`);
  }

  {
    const name = "quota with a Google reset delay, no backup";
    const agent = await createIdleAgent({ name, model: "gemini-reset", description: "Checks a Google reset delay." });
    const receipt = await runCauseEffect(agents.sendMessage({ agentId: agent.id, text: "RESET-NOW" }));
    const deliveryId = receipt.deliveries[0]?.id;
    assert.ok(deliveryId, `${name}: the message has a delivery`);
    const error = await waitFor(`${name}: the error`, () => mailbox.getDelivery(deliveryId)?.delivery.error);
    const resetDelayMs = providerResetDelayMs(error);
    report.cases.push({
      name,
      status: mailbox.getDelivery(deliveryId)?.delivery.status ?? "unknown",
      model: "gemini-reset",
      prompts: [],
      errors: 0,
      passed: resetDelayMs === 3_600_000,
    });
    assert.ok(error.includes("quotaResetDelay:1h0m0s"), `${name}: the error keeps Google's reset delay: ${error}`);
    assert.equal(resetDelayMs, 3_600_000, `${name}: the hold uses quotaResetDelay, not retryDelay`);
  }

  const locked = await runCase(
    "Google plan lock before work, switch without asking",
    "gemini-locked-a",
    true,
    "LOCK-NOW",
  );
  assert.deepEqual(
    locked.prompts.map((prompt) => [prompt.model, prompt.continuation]),
    [
      ["gemini-locked-a", false],
      [BACKUP, false],
    ],
    "The message runs again on the backup after Google locks the plan.",
  );
  locked.passed = true;

  for (const [name, model, text] of [
    ["quota notice with the prompt left open, before work", "gemini-open-a", "OPEN-NOW"],
    ["quota notice with the prompt left open, after work", "gemini-open-b", "ACT-FIRST OPEN-NOW"],
    ["bare quota line with the prompt left open, before work", "gemini-open-d", "OPEN-NOW"],
    ["bare quota line with the prompt left open, after work", "gemini-open-c", "ACT-FIRST OPEN-NOW"],
    ["execution error quota line with the prompt left open, before work", "gemini-open-e", "OPEN-NOW"],
    ["executor 429 quota line with the prompt left open, before work", "gemini-open-g", "OPEN-NOW"],
    ["retry notice before the bare quota line, after work", "gemini-open-h", "ACT-FIRST OPEN-NOW"],
  ] as const) {
    const open = await runCase(name, model, true, text);
    const worked = text.includes("ACT-FIRST");
    assert.deepEqual(
      open.prompts.map((prompt) => [prompt.model, prompt.continuation, prompt.workSteps]),
      [
        [model, false, false],
        [BACKUP, worked, worked],
      ],
      `${name}: the backup takes over without waiting for the open prompt.`,
    );
    assert.ok(
      prompts()
        .filter((prompt) => prompt.model === BACKUP)
        .every((prompt) => !prompt.text.includes("API error (attempt")),
      `${name}: the backup gets no retry notice`,
    );
    open.passed = true;
  }

  {
    const name = "message sent while the quota stop waits for the open prompt";
    const agent = await createIdleAgent({
      name,
      model: "gemini-open-f",
      description: "Checks a message during a quota stop.",
      order: [BACKUP],
    });
    const before = prompts().length;
    const first = await runCauseEffect(agents.sendMessage({ agentId: agent.id, text: "SAY-FIRST OPEN-NOW" }));
    await waitFor(`${name}: the quota notice`, () =>
      prompts()
        .slice(before)
        .some((prompt) => prompt.model === "gemini-open-f" && prompt.quota),
    );
    const second = await runCauseEffect(agents.sendMessage({ agentId: agent.id, text: "FOLLOW-UP-NOTE" }));
    const turnId = agents.getRuntimeSnapshot().activeTurns.find((turn) => turn.agentId === agent.id)?.turnId;
    const secondId = second.deliveries[0]?.id;
    if (turnId && secondId)
      await runCauseEffect(
        agents.steerQueuedMessage({ agentId: agent.id, deliveryId: secondId, expectedTurnId: turnId }),
      ).catch(() => undefined);
    const statuses = await waitFor(`${name}: both messages to end`, () => {
      const a = endedStatus(first.deliveries[0]?.id);
      const b = endedStatus(second.deliveries[0]?.id);
      return a && b ? [a, b] : null;
    });
    const sent = prompts().slice(before);
    assert.deepEqual(statuses, ["completed", "completed"], `${name}: both messages complete`);
    assert.ok(
      sent.every((prompt) => prompt.model !== "gemini-open-f" || !prompt.text.includes("FOLLOW-UP-NOTE")),
      `${name}: the message does not go to the session at its quota`,
    );
    assert.ok(
      sent.some((prompt) => prompt.model === BACKUP && prompt.text.includes("FOLLOW-UP-NOTE")),
      `${name}: the backup gets the message`,
    );
    report.cases.push({
      name,
      status: statuses.join(", "),
      model: store.list().find((candidate) => candidate.id === agent.id)?.model,
      prompts: sent.map(promptReport),
      errors: 0,
      passed: true,
    });
  }

  {
    const name = "Google plan lock, no backup";
    const lockMs = (89 * 60 + 21) * 60_000;
    const agent = await createIdleAgent({ name, model: "gemini-locked-b", description: "Checks a Google plan lock." });
    const since = events.length;
    const before = prompts().length;
    const sentAt = Date.now();
    const receipt = await runCauseEffect(agents.sendMessage({ agentId: agent.id, text: "LOCK-NOW" }));
    const deliveryId = receipt.deliveries[0]?.id;
    assert.ok(deliveryId, `${name}: the message has a delivery`);
    const limit = await waitFor(
      `${name}: the limit to hold the message`,
      () =>
        mailbox.getDelivery(deliveryId)?.delivery.status === "queued" &&
        prompts().length > before &&
        agents.getRuntimeSnapshot().usageLimits?.find((entry) => entry.agentId === agent.id),
    );
    const result: CaseReport = {
      name,
      status: "queued",
      model: store.list().find((candidate) => candidate.id === agent.id)?.model,
      prompts: prompts().slice(before).map(promptReport),
      errors: events.slice(since).filter((event) => event.type === "error" && event.agentId === agent.id).length,
      passed: false,
    };
    report.cases.push(result);
    assert.deepEqual(
      result.prompts.map((prompt) => prompt.model),
      ["gemini-locked-b"],
      `${name}: the message runs once`,
    );
    assert.ok(limit.resetsAt !== null, `${name}: the limit has a reset time`);
    assert.ok(
      Math.abs(limit.resetsAt * 1_000 - sentAt - lockMs) < 120_000,
      `${name}: the limit resets in 89 h 21 min, not in ${limit.resetsAt * 1_000 - sentAt} ms`,
    );
    assert.equal(result.errors, 0, `${name}: work that waits for the reset shows no error`);
    const skipped = await runCauseEffect(
      agents.testRoutine({ agentId: agent.id, routineId: skipRoutine(agent.id).id }),
    );
    assert.equal(skipped.status, "cancelled", `${name}: a routine that skips at the limit skips its run`);
    await runCauseEffect(agents.cancelQueuedMessage(agent.id, deliveryId));
    result.passed = true;
  }

  const heldBackup = await runCase("quota on a backup model", "gemini-quota-held", true, "QUOTA-NOW");
  heldBackup.passed = true;

  for (const [name, model, text] of [
    ["rate limit while the backup model is held", "gemini-rate-held", "RATE-NOW"],
    ["exhausted quota while the backup model is held", "gemini-quota-reason-b", "QUOTA-NOW"],
  ] as const) {
    const agent = await createIdleAgent({
      name,
      model,
      description: "Checks a limit while the backup is held.",
      order: ["gemini-quota-held"],
    });
    const since = events.length;
    const receipt = await runCauseEffect(agents.sendMessage({ agentId: agent.id, text }));
    const deliveryId = receipt.deliveries[0]?.id;
    assert.ok(deliveryId, `${name}: the message has a delivery`);
    await waitFor(
      `${name}: the message to wait for the backup`,
      () =>
        mailbox.getDelivery(deliveryId)?.delivery.status === "queued" &&
        agents.getRuntimeSnapshot().usageLimits?.some((entry) => entry.agentId === agent.id),
    );
    const run = await runCauseEffect(agents.testRoutine({ agentId: agent.id, routineId: skipRoutine(agent.id).id }));
    const result: CaseReport = {
      name,
      status: run.status,
      model: store.list().find((candidate) => candidate.id === agent.id)?.model,
      prompts: [],
      errors: events.slice(since).filter((event) => event.type === "usage-limit-reached").length,
      passed: false,
    };
    report.cases.push(result);
    assert.notEqual(run.status, "cancelled", `${name}: a routine that skips at a usage limit still runs`);
    assert.equal(result.errors, 0, `${name}: no usage limit notice shows while the message waits`);
    await runCauseEffect(agents.cancelQueuedMessage(agent.id, deliveryId));
    result.passed = true;
  }

  {
    const name = "channel routine turn that acts before a rate limit while the backup model is held";
    const agent = await createIdleAgent({
      name: "Channel lead",
      model: "gemini-rate-act",
      description: "Checks a channel routine at a rate limit while the backup is held.",
      label: name,
      order: ["gemini-quota-held"],
    });
    const channelId = randomUUID();
    await runCauseEffect(
      agents.channels.command(
        {
          type: "save",
          operationId: randomUUID(),
          channelId,
          draft: {
            name: "rate limit room",
            title: "",
            instructions: "",
            members: [{ agentId: agent.id }],
            leadAgentId: agent.id,
          },
        },
        { id: "local", name: "Alex" },
      ),
    );
    const routine = agents.createChannelRoutine({
      channelId,
      name: "Daily check",
      instruction: "ACT-FIRST RATE-NOW",
      active: false,
      timezone: "UTC",
      schedule: { kind: "daily", time: "09:00" },
      limitPolicy: "skip",
    });
    const before = prompts().length;
    await runCauseEffect(agents.testChannelRoutine({ channelId, routineId: routine.id }));
    await waitFor(
      `${name}: the turn to wait for the backup`,
      () =>
        prompts()
          .slice(before)
          .some((prompt) => prompt.rate) &&
        agents.getRuntimeSnapshot().usageLimits?.some((entry) => entry.agentId === agent.id),
    );
    const task = agents.channels.store
      .tasks(channelId)
      .find((item) => item.ownerAgentId === agent.id || item.ownerAgentId === null);
    const result: CaseReport = {
      name,
      status: task?.state ?? "missing",
      model: store.list().find((candidate) => candidate.id === agent.id)?.model,
      prompts: [],
      errors: 0,
      passed: false,
    };
    report.cases.push(result);
    assert.ok(
      task && (task.state === "queued" || task.state === "running"),
      `${name}: the channel task waits for the backup and is not skipped (state ${task?.state ?? "missing"})`,
    );
    result.passed = true;
  }

  const connectionLost = sourceText("status.agent.modelSwitchCauseConnectionLost", { provider: "Gemini" });
  const modelUnavailable = sourceText("status.agent.modelSwitchCauseGeminiModelUnavailable");
  for (const [name, model, text, cause] of [
    ["dropped connection before work", "gemini-net", "NET-NOW", connectionLost],
    ["unknown model before work", "gemini-gone", "GONE-NOW", modelUnavailable],
    ["unavailable model before work", "gemini-gone-b", "GONE-NOW", modelUnavailable],
    ["410 Gone model before work", "gemini-gone-c", "GONE-NOW", modelUnavailable],
    ["retired model before work", "gemini-gone-d", "GONE-NOW", modelUnavailable],
    ["403 Forbidden before work", "gemini-forbidden", "FORBIDDEN-NOW", null],
    ["Google 403 page before work", "gemini-forbidden-page", "FORBIDDEN-NOW", null],
  ] as const) {
    const moved = await runCase(name, model, true, text);
    assert.deepEqual(
      moved.prompts.map((prompt) => [prompt.model, prompt.continuation]),
      [
        [model, false],
        [BACKUP, false],
      ],
      `${name}: the message runs again on the backup.`,
    );
    const agent = store.list().find((candidate) => candidate.name === name);
    assert.ok(agent, `${name}: the agent exists`);
    const backup =
      agents.listModels().find((option) => option.provider === "antigravity" && option.id === BACKUP)?.name ?? BACKUP;
    assert.deepEqual(
      (await runCauseEffect(agents.readConversation(agent.id))).messages
        .filter((message) => message.itemType === MODEL_SWITCH_ITEM_TYPES["provider-error"])
        .map((message) => message.text),
      [
        cause === null
          ? sourceText("status.agent.modelSwitchedForError", { model: backup })
          : sourceText("status.agent.modelSwitchedForErrorReason", { model: backup, reason: cause }),
      ],
      `${name}: the note gives the cause when OpenBot knows it, and no provider text.`,
    );
    moved.passed = true;
  }

  const license = await runCase("license refusal before work", "gemini-license", true, "LICENSE-NOW");
  assert.deepEqual(
    license.prompts.map((prompt) => [prompt.model, prompt.continuation]),
    [
      ["gemini-license", false],
      [BACKUP, false],
    ],
    "license refusal before work: the message runs again on the backup.",
  );
  const unlicensed = store.list().find((candidate) => candidate.name === license.name);
  assert.ok(unlicensed, "license refusal before work: the agent exists");
  assert.equal(
    unlicensed.usageLimitReturn ?? null,
    null,
    "license refusal before work: the agent does not go back by itself to a model that Google does not license.",
  );
  const modelName = (model: string) =>
    agents.listModels().find((option) => option.provider === "antigravity" && option.id === model)?.name ?? model;
  const licenseNotes = (await runCauseEffect(agents.readConversation(unlicensed.id))).messages
    .filter((message) => message.itemType === MODEL_SWITCH_ITEM_TYPES["provider-error"])
    .map((message) => message.text);
  assert.deepEqual(
    licenseNotes,
    [
      sourceText("status.agent.modelSwitchedForNoLicense", {
        previous: modelName("gemini-license"),
        model: modelName(BACKUP),
      }),
    ],
    "license refusal before work: the note names the refused model, the backup, and what to do.",
  );
  await runCauseEffect(agents.updateAgent({ agentId: unlicensed.id, model: "gemini-license" }));
  const beforeRetry = prompts().length;
  const retry = await runCauseEffect(agents.sendMessage({ agentId: unlicensed.id, text: "LICENSE-NOW" }));
  const retryId = retry.deliveries[0]?.id;
  assert.ok(retryId, "license refusal, chosen again: the message has a delivery");
  const retryStatus = await waitFor("license refusal, chosen again: the message to end", () => endedStatus(retryId));
  assert.equal(retryStatus, "completed", "license refusal, chosen again: the backup completes the message");
  assert.equal(
    store.list().find((candidate) => candidate.id === unlicensed.id)?.model,
    BACKUP,
    "license refusal, chosen again: the agent is on the backup model",
  );
  assert.deepEqual(
    prompts()
      .slice(beforeRetry)
      .map((prompt) => prompt.model),
    ["gemini-license", BACKUP],
    "license refusal, chosen again: the agent tries the chosen model once, then moves to the backup.",
  );
  license.passed = true;

  const longLicense = await runCase("long license refusal before work", "gemini-license-long", true, "LICENSE-NOW");
  assert.deepEqual(
    longLicense.prompts.map((prompt) => [prompt.model, prompt.continuation]),
    [
      ["gemini-license-long", false],
      [BACKUP, false],
    ],
    "long license refusal before work: the message runs again on the backup.",
  );
  assert.equal(
    store.list().find((candidate) => candidate.name === longLicense.name)?.usageLimitReturn ?? null,
    null,
    "long license refusal before work: a refusal after a long error text also keeps the agent on the backup.",
  );
  longLicense.passed = true;

  for (const [name, model, automatic, text, continuation] of [
    ["spent credits balance before work", "gemini-credits-a", true, "CREDITS-NOW", false],
    [
      "spent credits balance after work, ask before switching",
      "gemini-credits-b",
      false,
      "ACT-FIRST CREDITS-NOW",
      true,
    ],
  ] as const) {
    const credits = await runCase(name, model, automatic, text);
    assert.deepEqual(
      credits.prompts.map((prompt) => [prompt.model, prompt.continuation]),
      [
        [model, false],
        [BACKUP, continuation],
      ],
      `${name}: the message moves to the backup.`,
    );
    credits.passed = true;
  }

  const channelCase: CaseReport = {
    name: "quota on a channel task, switch without asking",
    status: "",
    model: undefined,
    prompts: [],
    errors: 0,
    passed: false,
  };
  report.cases.push(channelCase);
  const member = await createIdleAgent({
    name: channelCase.name,
    model: "gemini-quota-e",
    description: "Checks a spent Gemini quota.",
    order: [BACKUP],
  });
  const channelId = randomUUID();
  const actor = { id: "local", name: "Alex" };
  await runCauseEffect(
    agents.channels.command(
      {
        type: "save",
        operationId: randomUUID(),
        channelId,
        draft: {
          name: "Quota",
          title: "",
          instructions: "Finish the assigned work.",
          members: [{ agentId: member.id }],
          leadAgentId: member.id,
        },
      },
      actor,
    ),
  );
  const channelBefore = prompts().length;
  const ended = new Set<string>();
  for (const text of ["QUOTA-NOW first", "QUOTA-NOW second"]) {
    await runCauseEffect(
      agents.channels.command(
        {
          type: "send",
          operationId: randomUUID(),
          channelId,
          text,
          recipientAgentId: member.id,
          replyToMessageId: null,
          attachmentDraftIds: [],
        },
        actor,
      ),
    );
    const task = await waitFor(`${channelCase.name}: the channel task "${text}" to end`, () =>
      agents.channels.store
        .tasks(channelId)
        .find((item) => !ended.has(item.id) && ["completed", "failed", "paused"].includes(item.state)),
    );
    ended.add(task.id);
    channelCase.status = task.state;
  }
  channelCase.model = store.list().find((candidate) => candidate.id === member.id)?.model;
  channelCase.prompts = prompts().slice(channelBefore).map(promptReport);
  assert.deepEqual(
    channelCase.prompts.map((prompt) => prompt.model),
    ["gemini-quota-e", BACKUP],
    "The next channel task runs on the backup, not on the spent model.",
  );
  assert.equal(channelCase.status, "completed", `${channelCase.name}: the next channel task completes`);
  assert.equal(channelCase.model, BACKUP, `${channelCase.name}: the agent is on the backup model`);
  channelCase.passed = true;

  const asker = await createIdleAgent({
    name: "Asker",
    model: "gemini-asker",
    description: "Asks a teammate.",
    label: "asker",
  });
  const askTeammate = async (name: string, model: string, hasBackup = true) => {
    const teammate = await createIdleAgent({
      name,
      model,
      description: "Answers a teammate.",
      ...(hasBackup ? { order: [BACKUP] } : {}),
    });
    const before = prompts().length;
    await runCauseEffect(agents.sendMessage({ agentId: asker.id, text: `ASK-TEAMMATE ${teammate.id} ${model}` }));
    const request = await waitFor(`${name}: the request`, () =>
      agents
        .listQueue(teammate.id)
        .deliveries.find((delivery) => delivery.sender.kind === "agent" && delivery.sender.agentId === asker.id),
    );
    const status = await waitFor(`${name}: the request to end`, () => {
      const value = mailbox.getDelivery(request.id)?.delivery.status;
      return value === "completed" || value === "failed" ? value : null;
    });
    await waitFor(`${name}: both agents idle`, () => idle(asker.id) && idle(teammate.id));
    const replies = agents
      .listQueue(asker.id)
      .deliveries.filter((delivery) => delivery.sender.kind === "agent" && delivery.sender.agentId === teammate.id)
      .map((delivery) => delivery.text);
    const runs = prompts()
      .slice(before)
      .filter((prompt) => prompt.text.includes("PING-NOW") && prompt.model !== "gemini-asker");
    const result: CaseReport = {
      name,
      status,
      model: store.list().find((candidate) => candidate.id === teammate.id)?.model,
      prompts: runs.map((prompt) => ({
        model: prompt.model,
        quota: false,
        rate: false,
        continuation: prompt.text.includes(CONTINUATION),
        workSteps: prompt.text.includes("PROGRESS-NOTE"),
      })),
      errors: 0,
      passed: false,
    };
    report.cases.push(result);
    return { teammate, result, replies };
  };

  {
    const name = "location refused for a teammate, no backup";
    const { result, replies } = await askTeammate(name, "gemini-location-g", false);
    result.passed = result.status === "failed" && replies.length === 1 && !replies[0]?.includes("can be temporary");
    assert.equal(result.status, "failed", `${name}: the request fails`);
    assert.equal(replies.length, 1, `${name}: the asker gets one note`);
    assert.ok(
      !replies[0]?.includes("can be temporary"),
      `${name}: the note does not tell the asker to send it again: ${replies[0]}`,
    );
  }

  {
    const name = "location refused for a scheduled routine, no backup";
    const agent = await createIdleAgent({ name, model: "gemini-location-i", description: "Runs a routine." });
    const routine = agents.createRoutine({
      agentId: agent.id,
      name: "City check",
      instruction: "LOCATION-NOW Name one city.",
      active: true,
      timezone: "UTC",
      schedule: { kind: "daily", time: "09:00" },
    });
    database.connection
      .prepare("UPDATE projection_routine_triggers SET next_run_at = ? WHERE routine_id = ?")
      .run(new Date(Date.now() - 1_000).toISOString(), routine.id);
    agents.armRoutines();
    const streak = await waitFor(`${name}: the failed run`, () => {
      const saved = database.commandResult(`routine:failure-streak:${routine.id}`);
      return isDynamicRecord(saved) ? saved : null;
    });
    report.cases.push({
      name,
      status: String(streak.kind),
      model: "gemini-location-i",
      prompts: [],
      errors: 0,
      passed: streak.kind === "other",
    });
    assert.equal(streak.kind, "other", `${name}: the routine does not handle the refusal as a temporary failure`);
  }

  {
    const name = "location refused for a channel lead, no backup";
    const lead = await createIdleAgent({ name, model: "gemini-location-h", description: "Leads a channel." });
    const leadChannelId = randomUUID();
    const step = () => ({ channelId: leadChannelId, operationId: randomUUID() });
    const author = { id: "local", name: "Alex" };
    const members = [{ agentId: lead.id }, { agentId: asker.id }];
    const draft = { name: "Location", title: "", instructions: "Answer.", leadAgentId: lead.id, members };
    await runCauseEffect(agents.channels.command({ ...step(), type: "save", draft }, author));
    const target = { recipientAgentId: null, replyToMessageId: null, attachmentDraftIds: [] };
    await runCauseEffect(
      agents.channels.command({ ...step(), type: "send", text: "LOCATION-NOW Prepare the notes.", ...target }, author),
    );
    const task = await waitFor(`${name}: the routing to end`, () =>
      agents.channels.store.tasks(leadChannelId).find((item) => ["completed", "failed", "paused"].includes(item.state)),
    );
    const plain = sourceText("error.provider.antigravityLocationUnsupported", { detail: "" }).trim();
    const saysWhy = task.error?.includes(plain) === true;
    report.cases.push({
      name,
      status: task.state,
      model: store.list().find((candidate) => candidate.id === lead.id)?.model,
      prompts: [],
      errors: 0,
      passed: saysWhy,
    });
    assert.ok(saysWhy, `${name}: the channel says that the location is the reason: ${task.error}`);
  }

  for (const [name, model] of [
    ["teammate replied, then a network error, tool call shown", "gemini-reply-a"],
    ["teammate replied, then a network error, tool call hidden", "gemini-reply-b"],
  ] as const) {
    const { teammate, result, replies } = await askTeammate(name, model);
    assert.deepEqual(replies, ["TEAMMATE-REPLY"], `${name}: the asker gets exactly one reply`);
    assert.deepEqual(
      result.prompts.map((prompt) => prompt.model),
      [model],
      `${name}: the answered request does not run again on the backup`,
    );
    const next = await runCauseEffect(agents.sendMessage({ agentId: teammate.id, text: "Hello again." }));
    const nextId = next.deliveries[0]?.id ?? "";
    await waitFor(
      `${name}: the next message to end`,
      () => mailbox.getDelivery(nextId)?.delivery.status === "completed",
    );
    result.model = store.list().find((candidate) => candidate.id === teammate.id)?.model;
    assert.equal(result.model, BACKUP, `${name}: the next message uses the backup model`);
    result.passed = true;
  }

  const lockedTeammate = await askTeammate("teammate replied, then Google locked the plan", "gemini-reply-q");
  assert.deepEqual(lockedTeammate.replies, ["TEAMMATE-REPLY"], "After a plan lock, the asker gets exactly one reply.");
  assert.deepEqual(
    lockedTeammate.result.prompts.map((prompt) => prompt.model),
    ["gemini-reply-q"],
    "After a plan lock, the answered request does not run again.",
  );
  lockedTeammate.result.passed = true;

  const unanswered = await askTeammate("teammate sent a note but no reply, then a network error", "gemini-reply-c");
  assert.deepEqual(
    unanswered.result.prompts.map((prompt) => [prompt.model, prompt.continuation, prompt.workSteps]),
    [
      ["gemini-reply-c", false, false],
      [BACKUP, true, true],
    ],
    "The backup continues the unanswered request and sees the message that the turn already sent.",
  );
  assert.equal(unanswered.result.status, "completed", "The backup finishes the unanswered request.");
  unanswered.result.passed = true;

  const parallelCase: CaseReport = {
    name: "quota on two chats at once, switch without asking",
    status: "",
    model: undefined,
    prompts: [],
    errors: 0,
    passed: false,
  };
  report.cases.push(parallelCase);
  const parallel = await createIdleAgent({
    name: parallelCase.name,
    model: "gemini-parallel",
    description: "Checks a spent Gemini quota in two chats at once.",
    order: [BACKUP],
  });
  const parallelSince = events.length;
  const parallelBefore = prompts().length;
  const googlePrompts = () =>
    prompts()
      .slice(parallelBefore)
      .filter((prompt) => prompt.model === "gemini-parallel").length;
  const mainReceipt = await runCauseEffect(
    agents.sendMessage({ agentId: parallel.id, text: "QUOTA-NOW GATE-MAIN main chat work" }),
  );
  const mainDeliveryId = mainReceipt.deliveries[0]?.id;
  assert.ok(mainDeliveryId, `${parallelCase.name}: the main chat message has a delivery`);
  const parallelTask = await runCauseEffect(
    agents.startTask({ agentId: parallel.id, text: "QUOTA-NOW GATE-TASK task work" }),
  );
  await waitFor(`${parallelCase.name}: both chats run on Google`, () => googlePrompts() >= 2);
  writeFileSync(`${logPath}.GATE-MAIN`, "");
  await waitFor(
    `${parallelCase.name}: the main chat stops while the task runs`,
    () => mailbox.getDelivery(mainDeliveryId)?.delivery.status === "queued" || googlePrompts() > 2,
  );
  writeFileSync(`${logPath}.GATE-TASK`, "");
  const mainStatus = await waitFor(`${parallelCase.name}: the main chat message to end`, () => {
    const value = mailbox.getDelivery(mainDeliveryId)?.delivery.status;
    return value === "completed" || value === "failed" ? value : null;
  });
  const taskOutcome = await waitFor(`${parallelCase.name}: the task to end`, () => {
    const task = agents.listTasks(parallel.id).tasks.find((candidate) => candidate.id === parallelTask.id);
    return task?.activeTurnId === null && task.outcome !== "interrupted" ? task.outcome : null;
  });
  parallelCase.status = `${mainStatus}, task ${taskOutcome}`;
  parallelCase.model = store.list().find((candidate) => candidate.id === parallel.id)?.model;
  parallelCase.errors = events
    .slice(parallelSince)
    .filter((event) => event.type === "error" && event.agentId === parallel.id).length;
  parallelCase.prompts = prompts().slice(parallelBefore).map(promptReport);
  assert.equal(googlePrompts(), 2, "Each chat runs once on the spent model and does not run there again.");
  assert.equal(mainStatus, "completed", `${parallelCase.name}: the main chat message completes`);
  assert.equal(taskOutcome, "completed", `${parallelCase.name}: the task completes`);
  assert.equal(parallelCase.model, BACKUP, `${parallelCase.name}: the agent is on the backup model`);
  assert.equal(parallelCase.errors, 0, `${parallelCase.name}: no error shows`);
  assert.ok(
    parallelCase.prompts
      .filter((prompt) => prompt.model === BACKUP)
      .every((prompt) => prompt.continuation && prompt.workSteps),
    "The backup continues the work that each chat started.",
  );
  parallelCase.passed = true;

  {
    const createKeyAgent = async (name: string, model: string, backup: string) => {
      const agent = await runCauseEffect(
        agents.createAgent({
          name,
          description: "Checks a saved key with no credits.",
          avatarSeed: model,
          avatarHue: null,
          provider: "antigravity",
          model,
          initialMessage: "Hello.",
        }),
      );
      await waitFor(`${name}: the first turn`, () => idle(agent.id));
      await runCauseEffect(
        agents.updateAgent({
          agentId: agent.id,
          backupModels: { automatic: true, order: [{ provider: "antigravity", model: backup }] },
        }),
      );
      return agent.id;
    };
    const outcome = async (name: string, agentId: string, text: string, timeoutMs = 20_000) => {
      const receipt = await runCauseEffect(agents.sendMessage({ agentId, text }));
      const deliveryId = receipt.deliveries[0]?.id;
      assert.ok(deliveryId, `${name}: the message has a delivery`);
      await waitFor(
        `${name}: the message to complete`,
        () => mailbox.getDelivery(deliveryId)?.delivery.status === "completed",
        timeoutMs,
      );
      const agent = store.list().find((candidate) => candidate.id === agentId);
      const notes = (await runCauseEffect(agents.readConversation(agentId))).messages
        .filter((message) => message.itemType === MODEL_SWITCH_ITEM_TYPES["provider-error"])
        .map((message) => message.text);
      report.cases.push({ name, status: "completed", model: agent?.model, prompts: [], errors: 0, passed: false });
      return { model: agent?.model, returnTo: agent?.usageLimitReturn ?? null, notes };
    };
    const pass = () => {
      const last = report.cases.at(-1);
      if (last) last.passed = true;
    };
    const keyNote = sourceText("status.agent.modelSwitchedForSpentKey", {
      previous: modelName("gemini-key"),
      model: modelName(BACKUP),
    });
    const stays = { model: BACKUP, returnTo: null, notes: [keyNote] };
    const limitNote = (backup: string, key: "geminiKeyRateLimited" | "antigravityRateLimited") =>
      sourceText("status.agent.modelSwitchedForErrorReason", {
        model: modelName(backup),
        reason: `${sourceText(`error.provider.${key}`, { detail: "" }).split(". ")[0]}.`,
      });

    await saveKey("AIzaSyFakeKeyForTheFailoverCheck0000000");
    const first = await createKeyAgent("Key agent one", "gemini-key", BACKUP);
    const second = await createKeyAgent("Key agent two", "gemini-key", BACKUP);
    const third = await createKeyAgent("Key agent three", "gemini-key", BACKUP);
    const waiting = await createKeyAgent("Key agent that waits", "gemini-key-held", "gemini-quota-held");

    assert.deepEqual(await outcome("saved key with no credits", first, "KEY-NOW"), stays);
    pass();
    assert.deepEqual(
      await outcome("saved key with no credits, second agent on the model", second, "Hello again."),
      stays,
    );
    pass();

    const toppedUp = await createKeyAgent("Key agent with new credits", "gemini-key-b", BACKUP);
    await outcome("saved key with no credits, before the user adds credits", toppedUp, "KEY-NOW");
    pass();
    await runCauseEffect(agents.updateAgent({ agentId: toppedUp, model: "gemini-key-b" }));
    const keyLimit = await outcome("rate limit of the saved key after the user added credits", toppedUp, "KEY-RATE");
    assert.equal(keyLimit.notes.at(-1), limitNote(BACKUP, "geminiKeyRateLimited"));
    assert.equal(keyLimit.returnTo?.model, "gemini-key-b", "The agent goes back by itself after a rate limit.");
    pass();

    const heldName = "saved key with no credits while the backup model is held";
    const heldBefore = prompts().length;
    const since = events.length;
    const receipt = await runCauseEffect(agents.sendMessage({ agentId: waiting, text: "KEY-NOW" }));
    const heldId = receipt.deliveries[0]?.id;
    assert.ok(heldId, `${heldName}: the message has a delivery`);
    await waitFor(
      `${heldName}: the message to wait for the backup`,
      () =>
        prompts().length > heldBefore &&
        mailbox.getDelivery(heldId)?.delivery.status === "queued" &&
        agents.getRuntimeSnapshot().usageLimits?.some((entry) => entry.agentId === waiting),
    );
    const heldErrors = events
      .slice(since)
      .filter((event) => event.type === "error" && event.agentId === waiting).length;
    report.cases.push({
      name: heldName,
      status: "queued",
      model: "gemini-key-held",
      prompts: [],
      errors: heldErrors,
      passed: heldErrors === 0,
    });
    assert.equal(heldErrors, 0, `${heldName}: no error shows`);
    await runCauseEffect(agents.cancelQueuedMessage(waiting, heldId));

    const SHORT_HOLD = "gemini-short-hold";
    const holder = await createKeyAgent("Agent that holds the backup", SHORT_HOLD, BACKUP);
    const emptied = await createKeyAgent("Agent that empties the key", "gemini-key-c", BACKUP);
    const limitedLater = await createKeyAgent("Agent with a later rate limit", "gemini-key-c", SHORT_HOLD);
    const emptyWhileHeld = await createKeyAgent("Agent with an empty key", "gemini-key-d", SHORT_HOLD);
    await outcome("saved key with no credits, before a rate limit of a different agent", emptied, "KEY-NOW");
    pass();
    await runCauseEffect(agents.sendMessage({ agentId: holder, text: "HOLD-NOW" }));
    await waitFor("the short hold of the backup model", () =>
      agents.getRuntimeSnapshot().usageLimitedModels?.some((entry) => entry.model === SHORT_HOLD),
    );
    const [lateLimit, lateEmpty] = await Promise.all([
      outcome("rate limit of the saved key after its credits, backup model held", limitedLater, "KEY-RATE", 180_000),
      outcome("saved key with no credits, after the hold of the backup model", emptyWhileHeld, "KEY-NOW", 180_000),
    ]);
    assert.equal(
      lateLimit.notes[0],
      limitNote(SHORT_HOLD, "geminiKeyRateLimited"),
      "A rate limit after the wait does not say that the key has no credits.",
    );
    assert.deepEqual(lateEmpty, {
      model: SHORT_HOLD,
      returnTo: null,
      notes: [
        sourceText("status.agent.modelSwitchedForSpentKey", {
          previous: modelName("gemini-key-d"),
          model: modelName(SHORT_HOLD),
        }),
      ],
    });
    for (const heldCase of report.cases.slice(-2)) heldCase.passed = true;

    await saveKey(null);
    assert.deepEqual(await outcome("saved key removed, third agent on the model", third, "KEY-NOW"), {
      model: "gemini-key",
      returnTo: null,
      notes: [],
    });
    pass();
    const planLimit = await outcome("rate limit of the Google plan after the key is removed", third, "KEY-RATE");
    assert.deepEqual(planLimit.notes, [limitNote(BACKUP, "antigravityRateLimited")]);
    assert.equal(planLimit.returnTo?.model, "gemini-key", "The agent goes back by itself after a plan rate limit.");
    pass();
  }
  report.passed = true;
} catch (error) {
  report.error = error instanceof Error ? (error.stack ?? error.message) : String(error);
  process.exitCode = 1;
} finally {
  await runCauseEffect(agents.stop()).catch(() => {});
  database.close();
  mkdirSync(OUT, { recursive: true });
  writeFileSync(join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
  await rm(root, { recursive: true, force: true });
  process.stdout.write(`${report.passed ? "PASS" : "FAIL"} ${join(OUT, "report.json")}\n`);
  if (report.error) process.stdout.write(`${report.error}\n`);
}
