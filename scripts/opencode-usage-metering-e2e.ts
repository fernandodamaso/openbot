import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { AGENT_PROVIDERS, decodeUsageTokens, type UsageTokens } from "@openbot/contracts/ipc";
import { readJsonLines } from "./complete-lines";
import { idleAgentBrowser } from "./provider-fakes/host";
import { createUsageReader } from "./usage-reader";
import { isIdle, waitFor } from "./wait-for";

const OUT = resolve(import.meta.dirname, "../.openbot-build/opencode-usage-metering-e2e");
const root = await mkdtemp(join(tmpdir(), "openbot-opencode-metering-"));
const userData = join(root, "user-data");
const home = join(root, "home");
const fakeOpenCode = join(root, "opencode");
const logPath = join(root, "opencode.jsonl");
const skillFolder = join(root, "own-skills", "release-notes");

process.env.HOME = home;
process.env.XDG_DATA_HOME = join(home, ".local/share");
delete process.env.OPENCODE_DB;
process.env.OPENBOT_OPENCODE_PATH = fakeOpenCode;
process.env.FAKE_OPENCODE_LOG = logPath;
process.env.FAKE_SKILL_FOLDER = skillFolder;
mkdirSync(home, { recursive: true });
mkdirSync(skillFolder, { recursive: true });
writeFileSync(join(skillFolder, "SKILL.md"), "x".repeat(400));

const { AgentService } = await import("../src/backend/agent-service");
const { AgentStore } = await import("../src/backend/agent-store");
const { runCauseEffect } = await import("../src/backend/effect-boundary");
const { MailboxStore } = await import("../src/backend/mailbox-store");
const { OpenBotDatabase } = await import("../src/backend/openbot-database");

const FAKE_OPENCODE = `#!/usr/bin/env node
const fs = require("node:fs");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");
const NL = String.fromCharCode(10);
if (process.argv.includes("--version")) { process.stdout.write("2.6.7" + NL); process.exit(0); }
const log = (entry) => fs.appendFileSync(process.env.FAKE_OPENCODE_LOG, JSON.stringify({ pid: process.pid, ...entry }) + NL);
log({ start: true });
const write = (message) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...message }) + NL);
const MODEL = "opencode/big-pickle";
const setup = (sessionId) => ({ sessionId, models: { availableModels: [{ modelId: MODEL, name: "Big Pickle" }, { modelId: "opencode-go/plan-model", name: "Plan model" }], currentModelId: MODEL } });
let sessions = 0;
let compactions = 0;
function saveRequests(sessionId, sessionCost, steps, compacted, subagents = []) {
  const file = path.join(process.env.XDG_DATA_HOME, "opencode", "opencode.db");
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const database = new DatabaseSync(file);
  database.exec("CREATE TABLE IF NOT EXISTS session_v2 (id TEXT PRIMARY KEY, parent_id TEXT, cost REAL NOT NULL, model TEXT, time_updated INTEGER, tokens_input INTEGER, tokens_output INTEGER, tokens_reasoning INTEGER, tokens_cache_read INTEGER, tokens_cache_write INTEGER)");
  database.exec("CREATE TABLE IF NOT EXISTS session_message (seq INTEGER PRIMARY KEY, session_id TEXT NOT NULL, type TEXT NOT NULL, time_created INTEGER NOT NULL, data TEXT NOT NULL)");
  const saveSession = (id, parent, cost, model, updated, [input, cached, written, output, thought]) =>
    database.prepare("INSERT OR REPLACE INTO session_v2 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)").run(id, parent, cost, model && JSON.stringify(model), updated, input, output, thought, cached, written);
  for (const child of subagents) {
    const [providerID, id] = child.model.split("/");
    saveSession(child.id, child.parent ?? sessionId, child.cost, { providerID, id, variant: "default" }, child.old ? 1000 : Date.now(), child.tokens);
  }
  const saved = database.prepare("WITH RECURSIVE tree(id) AS (SELECT id FROM session_v2 WHERE parent_id = ? UNION SELECT child.id FROM session_v2 child JOIN tree ON child.parent_id = tree.id) SELECT coalesce(sum(cost), 0) AS cost FROM session_v2 WHERE id IN (SELECT id FROM tree)").get(sessionId);
  saveSession(sessionId, null, sessionCost - saved.cost, null, Date.now(), [0, 0, 0, 0, 0]);
  saveSession("another-session", null, 7, { providerID: "opencode", id: "unrelated" }, Date.now(), [1, 1, 1, 1, 1]);
  const save = (type, data) => database.prepare("INSERT INTO session_message (session_id, type, time_created, data) VALUES (?, ?, ?, ?)").run(sessionId, type, Date.now(), JSON.stringify(data));
  for (const [input, cached, written, output, thought] of steps)
    save("assistant", { finish: "tool-calls", tokens: { input, output, reasoning: thought, cache: { read: cached, write: written } } });
  if (compacted) save("compaction", { status: "completed", tokens: { input: 9000, output: 600, reasoning: 0, cache: { read: 0, write: 0 } } });
  return { save, close: () => database.close() };
}
function lock(hidden) {
  const file = path.join(process.env.XDG_DATA_HOME, "opencode", "opencode.db");
  if (hidden) fs.renameSync(file, file + ".hidden");
  else if (fs.existsSync(file + ".hidden")) fs.renameSync(file + ".hidden", file);
}
function saveFailedTurn(sessionId, sessionCost, steps) {
  const saved = saveRequests(sessionId, sessionCost, steps, steps.length > 0);
  saved.save("assistant", { finish: "error" });
  saved.save("idle", { outcome: "failed" });
  saved.close();
}
function handle(message) {
  const params = message.params ?? {};
  if (message.method) log({ method: message.method, sessionId: params.sessionId ?? null });
  if (message.id === undefined) return;
  if (message.method === "initialize")
    return write({ id: message.id, result: { protocolVersion: 1, agentInfo: { name: "OpenCode", version: "2.6.7" }, authMethods: [], agentCapabilities: { loadSession: true, sessionCapabilities: { list: {}, resume: {} } } } });
  if (message.method === "session/new") return write({ id: message.id, result: setup("ses-" + process.pid + "-" + ++sessions) });
  if (message.method === "session/list") return write({ id: message.id, result: { sessions: [] } });
  if (message.method === "session/resume" || message.method === "session/load") return write({ id: message.id, result: setup(params.sessionId) });
  if (message.method === "session/prompt") {
    const text = params.prompt.map((block) => block.text ?? "").join("");
    if (text.trim() === "/compact") {
      compactions += 1;
      saveRequests(params.sessionId, 0.43 + compactions * 0.02, [], true).close();
      write({ method: "session/update", params: { sessionId: params.sessionId, update: { sessionUpdate: "session_info_update", _meta: { "opencode/compaction": { status: "completed", messageId: "msg-compaction", reason: "manual" } } } } });
      write({ method: "session/update", params: { sessionId: params.sessionId, update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "Compacted." } } } });
      return write({ id: message.id, result: { stopReason: "end_turn" } });
    }
    lock(false);
    const failed = /failed steps=([\\d,;]*) cost=([\\d.]+)/.exec(text);
    if (failed) {
      saveFailedTurn(params.sessionId, Number(failed[2]), failed[1].split(";").filter(Boolean).map((step) => step.split(",").map(Number)));
      return write({ id: message.id, error: { code: -32603, message: "Internal error: The model server failed.", data: { errorName: "provider.unknown" } } });
    }
    const match = /tokens=(\\d+),(\\d+),(\\d+),(\\d+),(\\d+)/.exec(text);
    if (text.includes("loadSkills")) {
      const update = (value) => write({ method: "session/update", params: { sessionId: params.sessionId, update: value } });
      const load = (toolCallId, rawInput, end) => {
        update({ sessionUpdate: "tool_call", toolCallId, title: "skill", kind: "other", status: "pending", rawInput, ...(rawInput.id ? { name: "skill" } : {}) });
        update({ sessionUpdate: "tool_call_update", toolCallId, ...end });
      };
      load("skill-2", { id: "release-notes" }, { status: "completed", rawOutput: { metadata: { name: "release-notes", directory: process.env.FAKE_SKILL_FOLDER } } });
      load("skill-2-failed", { id: "unknown-skill" }, { status: "failed", rawOutput: { error: "Unable to load skill unknown-skill" } });
      load("skill-1", { name: "old-notes" }, { status: "completed", title: "Loaded skill: old-notes" });
    }
    write({ method: "session/update", params: { sessionId: params.sessionId, update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "Done." } } } });
    if (!match) return write({ id: message.id, result: { stopReason: "end_turn" } });
    const [input, cached, written, output, thought] = match.slice(1).map(Number);
    const cost = /cost=([\\d.]+)/.exec(text);
    const savedStep = /savedStep=([\\d,]+)/.exec(text);
    const work = /subagents=([\\w-]+);/.exec(text);
    const { subagents, locked, wake } = work ? JSON.parse(Buffer.from(work[1], "base64url").toString()) : {};
    if (savedStep) saveRequests(params.sessionId, Number(cost[1]), [savedStep[1].split(",").map(Number)], !work, subagents).close();
    lock(locked === true);
    if (wake) {
      const update = (value) => write({ method: "session/update", params: { sessionId: params.sessionId, update: value } });
      const toolCallId = "subagent-" + wake.subagent.id;
      update({ sessionUpdate: "tool_call", toolCallId, title: "subagent", kind: "other", status: "in_progress", rawInput: { description: "Index", prompt: "Index every file.", agent: "general" } });
      update({ sessionUpdate: "tool_call_update", toolCallId, status: "completed", rawOutput: { metadata: { status: "running", sessionID: wake.subagent.id } } });
      update({ sessionUpdate: "agent_message_chunk", messageId: "started-" + wake.subagent.id, content: { type: "text", text: "The subagent works." } });
      setTimeout(() => {
        lock(false);
        saveRequests(params.sessionId, wake.sessionCost, [wake.step], false, [wake.subagent]).close();
        update({ sessionUpdate: "agent_message_chunk", messageId: "reply-" + wake.subagent.id, content: { type: "text", text: "The subagent is done." } });
      }, 1500);
    }
    if (cost)
      write({ method: "session/update", params: { sessionId: params.sessionId, update: { sessionUpdate: "usage_update", used: input + cached + written + output + thought, size: 200000, cost: { amount: Number(cost[1]), currency: "USD" } } } });
    return write({ id: message.id, result: { stopReason: "end_turn", usage: {
      inputTokens: input, outputTokens: output, totalTokens: input + output + thought + cached + written,
      ...(thought > 0 ? { thoughtTokens: thought } : {}),
      ...(cached > 0 ? { cachedReadTokens: cached } : {}),
      ...(written > 0 ? { cachedWriteTokens: written } : {}),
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
  written: number;
  output: number;
  thought: number;
  sessionCost?: number;
  savedStep?: Turn;
}

interface CaseReport {
  name: string;
  turnId: string;
  sent: Turn;
  recorded: UsageTokens[];
  expectedCost: number | null;
  recordedCost: number | null;
  passed: boolean;
}

interface ModelReport {
  name: string;
  expected: ModelRecord[];
  recorded: ModelRecord[];
  passed: boolean;
}

const report: {
  model?: string;
  cases: CaseReport[];
  models: ModelReport[];
  analytics?: { processedTokens: number; turns: number; missingUsageTurns: number };
  passed: boolean;
  error?: string;
} = { cases: [], models: [], passed: false };

interface LogEntry {
  pid: number;
  start?: boolean;
  method?: string;
  sessionId?: string | null;
}

const protocol = () => readJsonLines<LogEntry>(logPath);

await writeFile(fakeOpenCode, FAKE_OPENCODE, { mode: 0o755 });
const database = new OpenBotDatabase(userData);
const store = new AgentStore(userData, home, database);
const mailbox = new MailboxStore(userData, store.sharedRoot, store.database);
const agents = new AgentService({
  store,
  mailbox,
  browser: idleAgentBrowser,
  preferredProvider: "opencode",
  offProviders: AGENT_PROVIDERS.filter((provider) => provider !== "opencode"),
});
const { closeReader, tokensOf: records, sqlite, turnsOf } = createUsageReader(database.path);

function costOf(turnId: string): number | null {
  const value = sqlite()
    .prepare("SELECT estimated_cost_usd FROM agent_usage_records WHERE turn_id = ?")
    .get(turnId)?.estimated_cost_usd;
  return typeof value === "number" ? value : null;
}

const counts = (turn: Turn) => [turn.input, turn.cached, turn.written, turn.output, turn.thought].join(",");

const message = (turn: Turn) =>
  `tokens=${counts(turn)}` +
  (turn.sessionCost === undefined ? "" : ` cost=${turn.sessionCost}`) +
  (turn.savedStep === undefined ? "" : ` savedStep=${counts(turn.savedStep)}`);

async function check(
  name: string,
  threadId: string,
  index: number,
  sent: Turn,
  expectedCost: number | null,
): Promise<void> {
  const turnId = await waitFor(`${name}: usage`, () => {
    const id = turnsOf(threadId)[index];
    return id && records(id).length > 0 && id;
  });
  const recorded = records(turnId);
  const recordedCost = costOf(turnId);
  const result: CaseReport = { name, turnId, sent, recorded, expectedCost, recordedCost, passed: false };
  report.cases.push(result);
  assert.equal(recorded.length, 1, `${name}: one record for the turn`);
  assert.deepEqual(
    recorded[0],
    {
      uncachedInput: sent.input,
      cachedInput: sent.cached,
      cacheCreation: sent.written,
      output: sent.output + sent.thought,
    },
    `${name}: the turn's own tokens, with thinking as output`,
  );
  if (expectedCost === null) assert.equal(recordedCost, null, `${name}: no cost`);
  else
    assert.ok(
      recordedCost !== null && Math.abs(recordedCost - expectedCost) < 1e-9,
      `${name}: cost ${recordedCost}, expected ${expectedCost}`,
    );
  result.passed = true;
}

const COMPACTION: Turn = { input: 9_000, cached: 0, written: 0, output: 600, thought: 0 };

const failedMessage = (steps: Turn[], sessionCost: number) =>
  `failed steps=${steps.map(counts).join(";")} cost=${sessionCost}`;

const sum = (steps: Turn[]): Turn => ({
  input: steps.reduce((total, step) => total + step.input, 0),
  cached: steps.reduce((total, step) => total + step.cached, 0),
  written: steps.reduce((total, step) => total + step.written, 0),
  output: steps.reduce((total, step) => total + step.output, 0),
  thought: steps.reduce((total, step) => total + step.thought, 0),
});

const send = (agentId: string, turn: Turn, label: string) => sendText(agentId, message(turn), label, "completed");

async function sendText(agentId: string, text: string, label: string, expected: "completed" | "failed"): Promise<void> {
  const receipt = await runCauseEffect(agents.sendMessage({ agentId, text }));
  const deliveryId = receipt.deliveries[0]?.id;
  assert.ok(deliveryId, `${label}: no delivery`);
  const status = await waitFor(label, () => {
    const value = mailbox.getDelivery(deliveryId)?.delivery.status;
    return value === "completed" || value === "failed" || value === "interrupted" ? value : null;
  });
  assert.equal(status, expected, `${label}: ${mailbox.getDelivery(deliveryId)?.delivery.error ?? status}`);
}

interface Subagent {
  id: string;
  parent?: string;
  model: string;
  tokens: number[];
  cost: number;
  old?: boolean;
}

interface SubagentWork {
  subagents?: Subagent[];
  locked?: boolean;
  wake?: { subagent: Subagent; step: number[]; sessionCost: number };
}

type ModelRecord = [model: string, tokens: number[], cost: number | null];

const PARENT_STEP: Turn = { input: 1_000, cached: 100, written: 0, output: 20, thought: 5 };
const PARENT_TOKENS = [1_000, 100, 0, 25];
const OWN_TURN_QUIET_MS = 17_000;
let subagentTurnTokens = 0;

async function checkModels(name: string, threadId: string, index: number, expected: ModelRecord[]): Promise<void> {
  const recorded = await waitFor(
    `${name}: usage`,
    () => {
      const turnId = turnsOf(threadId)[index];
      if (!turnId) return null;
      const rows = sqlite()
        .prepare("SELECT model, tokens_json, estimated_cost_usd AS cost FROM agent_usage_records WHERE turn_id = ?")
        .all(turnId);
      return rows.length >= expected.length && rows;
    },
    OWN_TURN_QUIET_MS + 5_000,
  );
  const models = recorded.map((row): ModelRecord => {
    const tokens = decodeUsageTokens(JSON.parse(String(row.tokens_json)));
    return [
      String(row.model),
      [tokens.uncachedInput ?? -1, tokens.cachedInput ?? -1, tokens.cacheCreation ?? -1, tokens.output ?? -1],
      typeof row.cost === "number" ? Math.round(row.cost * 1e6) / 1e6 : null,
    ];
  });
  const result: ModelReport = { name, expected, recorded: models, passed: false };
  report.models.push(result);
  assert.deepEqual(models, expected, `${name}: each model has its own tokens and cost`);
  subagentTurnTokens += models.reduce((sum, [, tokens]) => sum + tokens.reduce((total, value) => total + value, 0), 0);
  result.passed = true;
}

const sendWork = (agentId: string, sessionCost: number, work: SubagentWork, label: string) =>
  sendText(
    agentId,
    `${message({ ...PARENT_STEP, sessionCost, savedStep: PARENT_STEP })} subagents=${Buffer.from(JSON.stringify(work)).toString("base64url")};`,
    label,
    "completed",
  );

const compactionStatus = (agentId: string) =>
  agents.getRuntimeSnapshot().contextStates?.find((state) => state.agentId === agentId)?.compaction?.status;

try {
  await runCauseEffect(agents.initialize());
  const first: Turn = { input: 12_000, cached: 0, written: 0, output: 800, thought: 0, sessionCost: 0.05 };
  const agent = await runCauseEffect(
    agents.createAgent({
      name: "OpenCode metering",
      description: "Checks OpenCode usage metering.",
      avatarSeed: "opencode-metering",
      avatarHue: null,
      initialMessage: message(first),
    }),
  );
  report.model = agent.model;
  const threadId = await waitFor("the agent's own thread", () => store.list().find((a) => a.id === agent.id)?.threadId);
  await check("first turn", threadId, 0, first, 0.05);
  await waitFor("the first turn to end", () => isIdle(agents, agent.id));

  const second: Turn = { input: 1_000, cached: 9_000, written: 0, output: 200, thought: 0 };
  await sendText(agent.id, `${message(second)} loadSkills`, "smaller second turn", "completed");
  await check("smaller second turn", threadId, 1, second, null);
  const skillLoads = () =>
    sqlite()
      .prepare("SELECT skill, tokens FROM agent_usage_skill_loads WHERE agent_id = ? ORDER BY skill")
      .all(agent.id);
  const loadedSkills = [
    { skill: "old-notes", tokens: null },
    { skill: "release-notes", tokens: 100 },
  ];
  await waitFor("the skill loads", () => skillLoads().length >= loadedSkills.length);
  assert.deepEqual(
    skillLoads().map((row) => ({ ...row })),
    loadedSkills,
    "The skill tool of OpenCode 1 and 2 counts, a failed call does not.",
  );

  const third: Turn = { input: 15_000, cached: 6_000, written: 2_000, output: 900, thought: 400, sessionCost: 0.2 };
  await send(agent.id, third, "larger third turn");
  await check("larger third turn", threadId, 2, third, 0.15);

  const session = store.activeProviderSession(agent.id)?.externalSessionId;
  assert.ok(session, "the agent has a provider session");
  const killedPid = protocol().find((entry) => entry.start)?.pid ?? 0;
  assert.ok(killedPid, "the fake server logged its start");
  process.kill(killedPid, "SIGTERM");
  await waitFor("OpenCode to start again", () => protocol().find((entry) => entry.start && entry.pid !== killedPid));
  await waitFor("the provider to be ready again", () => agents.getStatus().phase === "ready");
  const fourth: Turn = { input: 500, cached: 6_500, written: 0, output: 100, thought: 50, sessionCost: 0.26 };
  await sendText(agent.id, `${message(fourth)} loadSkills`, "turn after a restart", "completed");
  await check("turn after a restart", threadId, 3, fourth, 0.06);
  assert.equal(skillLoads().length, loadedSkills.length, "A call that comes again after a restart counts once.");
  assert.equal(
    store.activeProviderSession(agent.id)?.externalSessionId,
    session,
    "the turn after a restart resumes the session",
  );

  const sessionId = store.activeProviderSession(agent.id)?.id;
  assert.ok(sessionId, "the agent has an active provider session");
  sqlite()
    .prepare("DELETE FROM agent_usage_checkpoints WHERE agent_id = ? AND counter_id = ?")
    .run(agent.id, `${sessionId}:opencode:cost`);
  const fifth: Turn = { input: 700, cached: 7_000, written: 0, output: 120, thought: 0, sessionCost: 0.3 };
  await send(agent.id, fifth, "first cost of an older session");
  await check("first cost of an older session", threadId, 4, fifth, null);
  const sixth: Turn = { input: 300, cached: 7_500, written: 0, output: 80, thought: 0, sessionCost: 0.31 };
  await send(agent.id, sixth, "next cost of an older session");
  await check("next cost of an older session", threadId, 5, sixth, 0.01);

  const savedSteps: Turn[] = [
    { input: 20_000, cached: 4_000, written: 1_000, output: 300, thought: 50 },
    { input: 3_000, cached: 2_000, written: 0, output: 10, thought: 0 },
  ];
  await sendText(agent.id, failedMessage(savedSteps, 0.34), "failed turn with saved steps", "failed");
  await check("failed turn with saved steps", threadId, 6, sum([...savedSteps, COMPACTION]), 0.03);
  await sendText(agent.id, failedMessage([], 0.34), "failed turn with no saved step", "failed");
  const emptyTurn = await waitFor("the failed turn with no saved step", () => turnsOf(threadId)[7]);
  assert.equal(records(emptyTurn).length, 0, "A failed turn does not count the steps of an earlier turn.");
  const ninth: Turn = { input: 400, cached: 8_000, written: 0, output: 90, thought: 0, sessionCost: 0.36 };
  await send(agent.id, ninth, "turn after the failed turns");
  await check("turn after the failed turns", threadId, 8, ninth, 0.02);

  const step: Turn = { input: 30_000, cached: 1_000, written: 0, output: 200, thought: 30 };
  await send(agent.id, { ...step, sessionCost: 0.4, savedStep: step }, "finished turn with a compaction");
  await check("finished turn with a compaction", threadId, 9, sum([step, COMPACTION]), 0.04);
  const reportedInFull = sum([step, COMPACTION]);
  await send(
    agent.id,
    { ...reportedInFull, sessionCost: 0.43, savedStep: step },
    "reply that already counts the compaction",
  );
  await check("reply that already counts the compaction", threadId, 10, reportedInFull, 0.03);
  await waitFor("the agent to be idle", () => isIdle(agents, agent.id));
  await runCauseEffect(agents.compactAgentContext(agent.id));
  await check("compaction that the user started", threadId, 11, COMPACTION, 0.02);
  await waitFor("the compaction to end", () => compactionStatus(agent.id) === "completed");
  await sendText(agent.id, "/compact", "typed /compact", "completed");
  await check("typed /compact", threadId, 12, COMPACTION, 0.02);

  const helper: Subagent = { id: "helper", model: "opencode/helper-model", tokens: [5_000, 400, 0, 60, 7], cost: 0.1 };
  const nested: Subagent = {
    id: "nested",
    parent: "helper",
    model: "opencode/nested-model",
    tokens: [700, 0, 0, 8, 0],
    cost: 0.05,
  };
  const old: Subagent = { id: "old", model: "opencode/helper-model", tokens: [9_999, 0, 0, 99, 0], cost: 0, old: true };
  await sendWork(agent.id, 0.63, { subagents: [helper, nested, old] }, "turn with subagents");
  await checkModels("turn with subagents", threadId, 13, [
    ["opencode/big-pickle", PARENT_TOKENS, 0.01],
    ["opencode/helper-model", [5_000, 400, 0, 67], 0.1],
    ["opencode/nested-model", [700, 0, 0, 8], 0.05],
  ]);
  const resumed: Subagent = { ...helper, tokens: [6_000, 400, 0, 70, 7], cost: 0.12 };
  await sendWork(agent.id, 0.66, { subagents: [resumed] }, "subagent that works again");
  await checkModels("subagent that works again", threadId, 14, [
    ["opencode/big-pickle", PARENT_TOKENS, 0.01],
    ["opencode/helper-model", [1_000, 0, 0, 10], 0.02],
  ]);
  const unread: Subagent = { ...resumed, tokens: [8_000, 400, 0, 80, 7], cost: 0.15 };
  await sendWork(agent.id, 0.7, { subagents: [unread], locked: true }, "database that cannot be read");
  await checkModels("database that cannot be read", threadId, 15, [["opencode/big-pickle", PARENT_TOKENS, 0.04]]);
  await sendWork(agent.id, 0.71, { subagents: [] }, "database that can be read again");
  await checkModels("database that can be read again", threadId, 16, [
    ["opencode/big-pickle", PARENT_TOKENS, 0],
    ["opencode/helper-model", [2_000, 0, 0, 10], 0.01],
  ]);
  await runCauseEffect(agents.updateAgent({ agentId: agent.id, model: "opencode-go/plan-model" }));
  const paid: Subagent = { ...unread, tokens: [9_000, 400, 0, 90, 7], cost: 0.17 };
  await sendWork(agent.id, 1.23, { subagents: [paid] }, "subagent of a plan model");
  await checkModels("subagent of a plan model", threadId, 17, [
    ["opencode-go/plan-model", PARENT_TOKENS, null],
    ["opencode/helper-model", [1_000, 0, 0, 10], 0.02],
  ]);
  await runCauseEffect(agents.updateAgent({ agentId: agent.id, model: "opencode/big-pickle" }));
  await sendWork(agent.id, 1.24, { subagents: [] }, "paid model after a plan model");
  await checkModels("paid model after a plan model", threadId, 18, [["opencode/big-pickle", PARENT_TOKENS, 0.01]]);
  const late: Subagent = { id: "late", model: "opencode/helper-model", tokens: [3_000, 0, 0, 30, 0], cost: 0.05 };
  await sendWork(
    agent.id,
    1.25,
    { wake: { subagent: late, step: [1_000, 100, 0, 20, 5], sessionCost: 1.31 } },
    "turn that starts a background subagent",
  );
  await checkModels("turn that starts a background subagent", threadId, 19, [
    ["opencode/big-pickle", PARENT_TOKENS, 0.01],
  ]);
  await checkModels("turn that OpenCode starts itself", threadId, 20, [
    ["opencode/big-pickle", PARENT_TOKENS, 0.01],
    ["opencode/helper-model", [3_000, 0, 0, 30], 0.05],
  ]);
  const unreadLate: Subagent = { ...late, id: "unread-late" };
  await sendWork(
    agent.id,
    1.32,
    { locked: true, wake: { subagent: unreadLate, step: [7, 0, 0, 3, 0], sessionCost: 1.38 } },
    "background subagent while the database cannot be read",
  );
  await checkModels("background subagent while the database cannot be read", threadId, 21, [
    ["opencode/big-pickle", PARENT_TOKENS, 0.01],
  ]);
  await checkModels("own turn after a failed read", threadId, 22, [
    ["opencode/big-pickle", [7, 0, 0, 3], 0.01],
    ["opencode/helper-model", [3_000, 0, 0, 30], 0.05],
  ]);

  const today = new Date().toISOString().slice(0, 10);
  const analytics = agents.getAnalytics({ agentId: agent.id, startDate: today, endDate: today, timeZone: "UTC" });
  report.analytics = {
    processedTokens: analytics.totals.processedTokens,
    turns: analytics.totals.turns,
    missingUsageTurns: analytics.totals.missingUsageTurns,
  };
  const sent = report.cases.reduce(
    (sum, { sent: turn }) => sum + turn.input + turn.cached + turn.written + turn.output + turn.thought,
    subagentTurnTokens,
  );
  assert.equal(analytics.totals.turns, 23, "Analytics count every turn.");
  assert.equal(analytics.totals.missingUsageTurns, 1, "Only the failed turn with no saved step has no usage.");
  assert.equal(analytics.totals.processedTokens, sent, "Analytics count every turn's tokens once.");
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
