import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { AGENT_PROVIDERS, decodeUsageTokens, type UsageTokens } from "@openbot/contracts/ipc";
import { mcpServerConfig } from "./mcp-e2e-support";
import { refuseGoogleRequests, writeGeminiSignIn } from "./provider-fakes/gemini-sign-in";
import { idleAgentBrowser as browser, readJsonl } from "./provider-fakes/host";
import { createUsageReader } from "./usage-reader";
import { isIdle, waitFor } from "./wait-for";

const OUT = resolve(import.meta.dirname, "../.openbot-build/antigravity-usage-metering-e2e");
const root = await mkdtemp(join(tmpdir(), "openbot-antigravity-metering-"));
const userData = join(root, "user-data");
const home = join(root, "home");
const install = join(root, "antigravity", "1.5.4");
const fakeAgy = join(install, "bin", "antigravity");
const logPath = join(root, "agy.jsonl");
const geminiHome = join(home, ".gemini");
const ACCESS_TOKEN = "fake-metering-access-token";

process.env.HOME = home;
process.env.GEMINI_HOME = geminiHome;
process.env.OPENBOT_ANTIGRAVITY_PATH = fakeAgy;
process.env.FAKE_AGY_LOG = logPath;
mkdirSync(home, { recursive: true });

const googleRequests: string[] = [];
refuseGoogleRequests((url) => googleRequests.push(url.origin + url.pathname));

const { AgentService } = await import("../src/backend/agent-service");
const { AgentStore } = await import("../src/backend/agent-store");
const { runCauseEffect } = await import("../src/backend/effect-boundary");
const { MailboxStore } = await import("../src/backend/mailbox-store");
const { OpenBotDatabase } = await import("../src/backend/openbot-database");

const FAKE_AGY = `#!/usr/bin/env node
if (process.argv[2] === "--version") {
  process.stdout.write("1.5.4\\n");
  process.exit(0);
}
if (process.argv[2] === "-p") process.exit(0);
const fs = require("node:fs");
const NL = String.fromCharCode(10);
const log = (entry) => fs.appendFileSync(process.env.FAKE_AGY_LOG, JSON.stringify({ pid: process.pid, ...entry }) + NL);
log({ start: true });
const write = (message) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...message }) + NL);
const MODEL = "gemini-3-pro";
const setup = (sessionId) => ({ sessionId, models: { availableModels: [{ modelId: MODEL, name: "Gemini 3 Pro" }], currentModelId: MODEL } });
let sessions = 0;
function handle(message) {
  const params = message.params ?? {};
  if (message.id === undefined) return;
  if (message.method === "initialize")
    return write({ id: message.id, result: { protocolVersion: 1, authMethods: [], agentCapabilities: { loadSession: true, sessionCapabilities: { resume: {} } } } });
  if (message.method === "session/new") return write({ id: message.id, result: setup("agy-" + process.pid + "-" + ++sessions) });
  if (message.method === "session/resume" || message.method === "session/load") return write({ id: message.id, result: setup(params.sessionId) });
  if (message.method === "session/prompt") {
    const text = params.prompt.map((block) => block.text ?? "").join("");
    log({ prompt: text });
    const match = /tokens=(\\d+),(\\d+),(\\d+),(\\d+)/.exec(text);
    write({ method: "session/update", params: { sessionId: params.sessionId, update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: text.includes("Select the channel members") ? JSON.stringify({ agentIds: ["m2"] }) : "Done." } } } });
    if (!match) return write({ id: message.id, result: { stopReason: "end_turn" } });
    const [input, cached, output, thought] = match.slice(1).map(Number);
    return write({ id: message.id, result: { stopReason: "end_turn", usage: {
      inputTokens: input, outputTokens: output, cachedReadTokens: cached, cachedWriteTokens: 0,
      thoughtTokens: thought, totalTokens: input + cached + output,
    } } });
  }
  write({ id: message.id, result: {} });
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

interface Turn {
  input: number;
  cached: number;
  output: number;
  thought: number;
}

interface CaseReport {
  name: string;
  turnId: string;
  sent: Turn;
  recorded: UsageTokens[];
  passed: boolean;
}

const report: {
  model?: string;
  cases: CaseReport[];
  analytics?: { processedTokens: number; turns: number; missingUsageTurns: number };
  channel?: { routing: UsageTokens[]; summary: UsageTokens[]; workerSideRecords: number };
  planUsage?: { windows: number; googleRequests: string[]; prompts: number };
  externalToolFallback?: boolean;
  passed: boolean;
  error?: string;
} = { cases: [], passed: false };

interface LogEntry {
  pid: number;
  start?: boolean;
  prompt?: string;
}

const protocol = () => readJsonl<LogEntry>(logPath);

await mkdir(join(install, "bin"), { recursive: true });
await writeFile(fakeAgy, FAKE_AGY, { mode: 0o755 });
await mkdir(join(geminiHome, "antigravity-acp"), { recursive: true });
await writeGeminiSignIn(join(geminiHome, "antigravity-acp"), ACCESS_TOKEN);
const database = new OpenBotDatabase(userData);
const store = new AgentStore(userData, home, database);
const mailbox = new MailboxStore(userData, store.sharedRoot, store.database);
const agents = new AgentService({
  store,
  mailbox,
  browser,
  preferredProvider: "antigravity",
  offProviders: AGENT_PROVIDERS.filter((provider) => provider !== "antigravity"),
});
const { closeReader, sqlite, tokensOf: records, turnsOf } = createUsageReader(database.path);

const message = (turn: Turn) => `tokens=${turn.input},${turn.cached},${turn.output},${turn.thought}`;

async function check(name: string, threadId: string, index: number, sent: Turn): Promise<void> {
  const turnId = await waitFor(`${name}: usage`, () => {
    const id = turnsOf(threadId)[index];
    return id && records(id).length > 0 && id;
  });
  const recorded = records(turnId);
  const result: CaseReport = { name, turnId, sent, recorded, passed: false };
  report.cases.push(result);
  assert.equal(recorded.length, 1, `${name}: one record for the turn`);
  assert.deepEqual(
    recorded[0],
    {
      uncachedInput: sent.input,
      cachedInput: sent.cached,
      cacheCreation: 0,
      output: sent.output,
    },
    `${name}: the turn's own tokens, with thinking only inside the output`,
  );
  result.passed = true;
}

async function send(agentId: string, turn: Turn, label: string): Promise<void> {
  const receipt = await runCauseEffect(agents.sendMessage({ agentId, text: message(turn) }));
  const deliveryId = receipt.deliveries[0]?.id;
  assert.ok(deliveryId, `${label}: no delivery`);
  const status = await waitFor(label, () => {
    const value = mailbox.getDelivery(deliveryId)?.delivery.status;
    return value === "completed" || value === "failed" || value === "interrupted" ? value : null;
  });
  assert.equal(status, "completed", `${label}: ${mailbox.getDelivery(deliveryId)?.delivery.error ?? status}`);
}

const channelRecords = (agentId: string, kind: "channel-routing" | "channel-summary"): UsageTokens[] =>
  sqlite()
    .prepare("SELECT tokens_json FROM agent_usage_records WHERE agent_id = ? AND session_id LIKE ? ORDER BY rowid")
    .all(agentId, `${kind}:%`)
    .map((row) => decodeUsageTokens(JSON.parse(String(row.tokens_json))));

async function checkChannelUsage(leadId: string): Promise<void> {
  const worker = await runCauseEffect(
    agents.createAgent({
      name: "Channel worker",
      description: "Does the channel work.",
      avatarSeed: "channel-worker",
      avatarHue: null,
      initialMessage: "Hello.",
    }),
  );
  await waitFor("the worker to be idle", () => isIdle(agents, worker.id));
  const channelId = randomUUID();
  const person = { id: "local", name: "Alex" };
  await runCauseEffect(
    agents.channels.command(
      {
        type: "save",
        operationId: randomUUID(),
        channelId,
        draft: {
          name: "metering",
          title: "",
          instructions: "",
          members: [{ agentId: leadId }, { agentId: worker.id }],
          leadAgentId: leadId,
        },
      },
      person,
    ),
  );
  const sent: Turn = { input: 900, cached: 400, output: 30, thought: 10 };
  const requests = 2;
  for (let index = 1; index <= requests; index++) {
    await runCauseEffect(
      agents.channels.command(
        {
          type: "send",
          operationId: randomUUID(),
          channelId,
          text: `${message(sent)} ${"word ".repeat(3_000)}`,
          recipientAgentId: null,
          replyToMessageId: null,
          attachmentDraftIds: [],
        },
        person,
      ),
    );
    await waitFor(`channel request ${index} to end`, () => {
      const tasks = agents.channels.store.tasks(channelId);
      return tasks.length === index && tasks.every((task) => task.state === "completed");
    });
  }
  const summaries = async () =>
    (await protocol()).filter((entry) => entry.prompt?.includes("Summarize shared facts")).length;
  const routing = channelRecords(leadId, "channel-routing");
  await waitFor("a channel summary", async () => (await summaries()) > 0);
  await waitFor("the end of the channel summary", () => agents.channels.store.summary(channelId).text !== "");
  const summary = channelRecords(leadId, "channel-summary");
  const workerSideRecords =
    channelRecords(worker.id, "channel-routing").length + channelRecords(worker.id, "channel-summary").length;
  report.channel = { routing, summary, workerSideRecords };
  const expected = { uncachedInput: sent.input, cachedInput: sent.cached, cacheCreation: 0, output: sent.output };
  assert.deepEqual(routing, Array(requests).fill(expected), "Each routing request has one record under the lead.");
  assert.deepEqual(summary, Array(await summaries()).fill(expected), "Each summary has one record under the lead.");
  assert.equal(workerSideRecords, 0, "A member that did not route has no routing or summary record.");
}

try {
  await runCauseEffect(agents.initialize());
  await runCauseEffect(
    agents.saveMcpServer({ config: mcpServerConfig({ name: "notes", url: "http://127.0.0.1:1/mcp" }) }),
  );
  const first: Turn = { input: 12_000, cached: 4_000, output: 800, thought: 300 };
  const agent = await runCauseEffect(
    agents.createAgent({
      name: "Gemini metering",
      description: "Checks Gemini usage metering.",
      avatarSeed: "gemini-metering",
      avatarHue: null,
      initialMessage: message(first),
    }),
  );
  report.model = agent.model;
  const threadId = await waitFor("the agent's own thread", () => store.list().find((a) => a.id === agent.id)?.threadId);
  await check("first turn", threadId, 0, first);
  await waitFor("the first turn to end", () => isIdle(agents, agent.id));

  await send(agent.id, { input: 6_000, cached: 5_000, output: 200, thought: 0 }, "smaller second turn");
  await check("smaller second turn", threadId, 1, { input: 6_000, cached: 5_000, output: 200, thought: 0 });

  await send(agent.id, { input: 15_000, cached: 6_000, output: 29_306, thought: 12_172 }, "larger third turn");
  await check("larger third turn", threadId, 2, { input: 15_000, cached: 6_000, output: 29_306, thought: 12_172 });

  const cacheRead: Turn = { input: 3_165, cached: 100_717, output: 700, thought: 120 };
  await send(agent.id, cacheRead, "turn with more cache reads than input");
  await check("turn with more cache reads than input", threadId, 3, cacheRead);

  const session = store.activeProviderSession(agent.id)?.externalSessionId;
  assert.ok(session, "the agent has a provider session");
  const killedPid = (await protocol()).find((entry) => entry.start)?.pid ?? 0;
  assert.ok(killedPid, "the fake server logged its start");
  const startsBefore = (await protocol()).filter((entry) => entry.start).length;
  process.kill(killedPid, "SIGTERM");
  await waitFor(
    "Antigravity to start again",
    async () => (await protocol()).filter((entry) => entry.start).length > startsBefore,
  );
  await waitFor("the provider to be ready again", () => agents.getStatus().phase === "ready");
  await send(agent.id, { input: 7_000, cached: 6_500, output: 100, thought: 50 }, "turn after a restart");
  await check("turn after a restart", threadId, 4, { input: 7_000, cached: 6_500, output: 100, thought: 50 });
  assert.equal(
    store.activeProviderSession(agent.id)?.externalSessionId,
    session,
    "the turn after a restart resumes the session",
  );

  const promptsBefore = (await protocol()).filter((entry) => entry.prompt !== undefined).length;
  const plan = await runCauseEffect(agents.getUsage(agent.id));
  const prompts = (await protocol()).flatMap((entry) => (entry.prompt === undefined ? [] : [entry.prompt]));
  const firstPrompt = prompts[0] ?? "";
  report.externalToolFallback =
    firstPrompt.includes("Your MCP servers: notes") &&
    firstPrompt.includes('openbot.tool_call: {"name":"<server>.<tool>"') &&
    !firstPrompt.includes("for built-ins only");
  assert.ok(report.externalToolFallback, "The agent can use tool_call for a missing tool on the notes server.");
  report.planUsage = {
    windows: plan.limits.filter((limit) => limit.primary || limit.secondary).length,
    googleRequests: [...googleRequests],
    prompts: prompts.length,
  };
  assert.equal(report.planUsage.windows, 0, "Gemini shows no plan usage");
  assert.deepEqual(report.planUsage.googleRequests, [], "the usage read sends nothing to Google");
  assert.equal(prompts.length, promptsBefore, "the usage read sends no prompt");
  assert.ok(
    prompts.every((prompt) => !prompt.startsWith("/usage")),
    "no prompt is `/usage`",
  );

  const today = new Date().toISOString().slice(0, 10);
  const analytics = agents.getAnalytics({ agentId: agent.id, startDate: today, endDate: today, timeZone: "UTC" });
  report.analytics = {
    processedTokens: analytics.totals.processedTokens,
    turns: analytics.totals.turns,
    missingUsageTurns: analytics.totals.missingUsageTurns,
  };
  const sent = report.cases.reduce((sum, entry) => sum + entry.sent.input + entry.sent.cached + entry.sent.output, 0);
  assert.equal(analytics.totals.turns, 5, "Analytics count every turn.");
  assert.equal(analytics.totals.missingUsageTurns, 0, "Every turn has usage.");
  assert.equal(analytics.totals.processedTokens, sent, "Analytics count every turn's tokens once.");
  await checkChannelUsage(agent.id);
  report.passed = true;
} catch (error) {
  report.error = error instanceof Error ? (error.stack ?? error.message) : String(error);
  process.exitCode = 1;
} finally {
  await runCauseEffect(agents.stop()).catch(() => {});
  closeReader();
  database.close();
  mkdirSync(OUT, { recursive: true });
  writeFileSync(join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
  await rm(root, { recursive: true, force: true });
  process.stdout.write(`${report.passed ? "PASS" : "FAIL"} ${join(OUT, "report.json")}\n`);
  if (report.error) process.stdout.write(`${report.error}\n`);
}
