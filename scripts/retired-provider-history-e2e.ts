import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { AGENT_PROVIDERS } from "@openbot/contracts/ipc";
import { isDynamicRecord } from "@openbot/contracts/runtime-values";
import { Effect } from "effect";
import {
  idleAgentBrowser as browser,
  installFakeAgent,
  readJsonl,
  waitForProvider,
  writeProviderReport,
} from "./provider-fakes/host";

const OUT = resolve(import.meta.dirname, "../.openbot-build/retired-provider-history-e2e");
const CLEANUP_LIMIT_MS = 90_000;
const SEEDED_ROWS = 600;
const GEMINI = { provider: "antigravity", model: "gemini-4-neon", reasoningEffort: "medium" } as const;
const OPENCODE = { provider: "opencode", model: "opencode/model-one", reasoningEffort: "medium" } as const;
const root = await mkdtemp(join(tmpdir(), "openbot-retired-history-"));
const home = join(root, "home");
const userData = join(root, "user-data");
const log = join(root, "agents.jsonl");
const opencode = join(root, "opencode", "bin", "opencode");
const gemini = join(root, "agy", "1.5.11", "bin", "antigravity");

process.env.HOME = home;
process.env.GEMINI_HOME = join(home, ".gemini");
process.env.OPENBOT_OPENCODE_PATH = opencode;
process.env.OPENBOT_ANTIGRAVITY_PATH = gemini;
mkdirSync(home, { recursive: true });

const { AgentService } = await import("../src/backend/agent-service");
const { AgentStore } = await import("../src/backend/agent-store");
const { HistoryTools } = await import("../src/backend/agent/history-tools");
const { decodeCapturedSteps } = await import("../src/backend/agent/handoff-tool-steps");
const { runCauseEffect } = await import("../src/backend/effect-boundary");
const { MailboxStore } = await import("../src/backend/mailbox-store");
const { OpenBotDatabase } = await import("../src/backend/openbot-database");
const { retiredSessionNeedsHistoryRead } = await import("../src/backend/provider-history-import");

interface Prompt {
  event: string;
  provider: string;
  text: string;
  workSteps: string[];
}

interface Staged {
  rows: number;
  bytes: number;
  hash: string;
}

const report: {
  passed: boolean;
  checks: { name: string; passed: boolean }[];
  before: Record<string, Staged>;
  after: Record<string, Staged>;
  error?: string;
} = { passed: false, checks: [], before: {}, after: {} };

function check(name: string, passed: boolean): void {
  report.checks.push({ name, passed });
}

await installFakeAgent(opencode, "provider-switch", { FAKE_LOG: log });
await installFakeAgent(gemini, "provider-switch", { FAKE_LOG: log, FAKE_FLAVOR: "antigravity" });

function open() {
  const database = new OpenBotDatabase(userData);
  const store = new AgentStore(userData, home, database);
  const mailbox = new MailboxStore(userData, store.sharedRoot, store.database);
  const agents = new AgentService({
    store,
    mailbox,
    browser,
    preferredProvider: "opencode",
    offProviders: AGENT_PROVIDERS.filter((provider) => provider !== "opencode" && provider !== "antigravity"),
  });
  return { database, store, agents };
}

type Host = ReturnType<typeof open>;

const promptsWith = async (text: string) =>
  (await readJsonl<Prompt>(log)).filter((entry) => entry.event === "prompt" && entry.text.includes(text));

async function idle(host: Host, agentId: string, text: string): Promise<void> {
  await waitForProvider(`the prompt "${text}"`, async () => (await promptsWith(text)).length > 0);
  await waitForProvider("the agent to be idle", () =>
    host.agents
      .listQueue(agentId)
      .deliveries.every((delivery) => !["queued", "starting", "running"].includes(delivery.status)),
  );
}

async function send(host: Host, agentId: string, text: string): Promise<void> {
  await runCauseEffect(host.agents.sendMessage({ agentId, text }));
  await idle(host, agentId, text);
}

async function createAgent(host: Host, name: string, initialMessage: string): Promise<string> {
  const { id } = await runCauseEffect(
    host.agents.createAgent({
      name,
      description: "Checks the history copy of ended sessions.",
      avatarSeed: "retired-history",
      avatarHue: null,
      initialMessage,
    }),
  );
  await idle(host, id, initialMessage);
  return id;
}

function staged(host: Host, sessionId: string): Staged {
  const rows = host.database.connection
    .prepare("SELECT item_key, item_json FROM provider_history_staging WHERE session_id = ? ORDER BY turn_id, item_key")
    .all(sessionId);
  const json = JSON.stringify(rows);
  return { rows: rows.length, bytes: json.length, hash: createHash("sha256").update(json).digest("hex") };
}

function messagesHash(host: Host): string {
  const rows = host.database.connection
    .prepare(
      "SELECT thread_id, message_id, message_json FROM projection_thread_messages ORDER BY thread_id, message_id",
    )
    .all();
  return createHash("sha256").update(JSON.stringify(rows)).digest("hex");
}

const stepsFile = (sessionId: string) =>
  join(userData, "provider-work-steps", "v2", createHash("sha256").update(sessionId).digest("hex"));

async function workSteps(host: Host, agentId: string, threadId: string): Promise<string> {
  const history = new HistoryTools({
    store: host.store,
    redact: (text) => text,
    capturedSteps: (session) =>
      Effect.promise(() => readFile(stepsFile(session.id), "utf8").then(decodeCapturedSteps, () => null)),
    pageText: () => Effect.succeed(null),
    recentThreads: () => [],
  });
  const newest = await runCauseEffect(history.call(agentId, threadId, "history_read", { limit: 20 }));
  const first = newest.contentItems[0];
  assert.ok(first?.type === "inputText");
  const page = JSON.parse(first.text);
  assert.ok(isDynamicRecord(page) && Array.isArray(page.messages));
  const pages: string[] = [];
  for (const message of page.messages) {
    if (!isDynamicRecord(message) || typeof message.messageId !== "string") continue;
    const read = await runCauseEffect(
      history.call(agentId, threadId, "history_read", { messageId: message.messageId, includeWorkSteps: true }),
    );
    pages.push(JSON.stringify(read.contentItems));
  }
  return pages.join("\n");
}

const SEEDED = {
  replaced: { provider: "grok", state: "complete", replaced: true, imported: 0 },
  failedImport: { provider: "grok", state: "failed", replaced: true, imported: 0 },
  codex: { provider: "codex", state: "complete", replaced: true, imported: 0 },
  damagedSteps: { provider: "grok", state: "complete", replaced: false, imported: 0 },
} as const;

function seed(host: Host, agentId: string): Record<keyof typeof SEEDED, string> {
  const db = host.database.connection;
  const now = new Date().toISOString();
  const ids = { replaced: "", failedImport: "", codex: "", damagedSteps: "" };
  for (const name of ["replaced", "failedImport", "codex", "damagedSteps"] as const) {
    const { provider, state, replaced, imported } = SEEDED[name];
    const threadId = `thread-${name}`;
    const external = `external-${name}`;
    db.prepare("INSERT INTO projection_threads VALUES (?, ?, ?, NULL, ?, ?, ?)").run(
      threadId,
      agentId,
      name,
      now,
      now,
      0,
    );
    const bind = (externalSessionId: string) =>
      host.database.bindProviderSession({ threadId, provider, externalSessionId, model: "m", effort: "medium" }).id;
    ids[name] = bind(external);
    host.database.deactivateProviderSessions(threadId);
    db.prepare("UPDATE projection_provider_sessions SET created_at = ? WHERE id = ?").run(
      "2026-01-01T00:00:00.000Z",
      ids[name],
    );
    if (replaced) bind(`${external}-newer`);
    const later = new Date(Date.now() + 1_000).toISOString();
    db.prepare(
      `INSERT INTO provider_history_imports
         (session_id, thread_id, provider, external_session_id, cursor_json, state, created_at, updated_at)
       VALUES (?, ?, ?, ?, NULL, ?, ?, ?)`,
    ).run(ids[name], threadId, provider, external, state, now, later);
    db.prepare(
      `INSERT INTO provider_history_turns (session_id, turn_id, turn_status, turn_started_at, complete, imported, updated_at)
       VALUES (?, 'turn', 'completed', 1, 1, 0, ?)`,
    ).run(ids[name], now);
    const add = db.prepare(
      `INSERT INTO provider_history_staging (session_id, turn_id, item_key, item_index, item_json, imported, updated_at)
       VALUES (?, 'turn', ?, ?, ?, ?, ?)`,
    );
    for (let index = 0; index < SEEDED_ROWS; index += 1)
      add.run(
        ids[name],
        `item-${index}`,
        index,
        JSON.stringify({ type: "agentMessage", id: `item-${index}`, text: "x" }),
        imported,
        now,
      );
  }
  mkdirSync(resolve(stepsFile(ids.damagedSteps), ".."), { recursive: true });
  writeFileSync(stepsFile(ids.damagedSteps), "{damaged");
  return ids;
}

let host = open();
try {
  await runCauseEffect(host.agents.initialize());
  const switched = await createAgent(host, "Switched", "please read-report-1 now");
  const cleared = await createAgent(host, "Cleared", "please read-report-2 now");
  const active = await createAgent(host, "Active", "please read-report-3 now");
  const threadOf = (agentId: string) => host.store.ensureThreadIdNow(agentId);
  const firstSession = (agentId: string) => {
    const session = host.database.listProviderSessions(threadOf(agentId))[0];
    assert.ok(session, "The agent has no provider session.");
    return session;
  };
  await runCauseEffect(host.agents.updateAgent({ agentId: switched, ...GEMINI }));
  await send(host, switched, "message after the first switch");
  await runCauseEffect(host.agents.clearAgentContext(cleared));
  const sessions = {
    switched: firstSession(switched).id,
    cleared: firstSession(cleared).id,
    active: firstSession(active).id,
    ...seed(host, active),
  };
  const all = () => Object.fromEntries(Object.entries(sessions).map(([name, id]) => [name, staged(host, id)]));
  const messages = messagesHash(host);
  const stepsBefore = await workSteps(host, switched, threadOf(switched));
  report.before = all();
  assert.ok((report.before.switched?.bytes ?? 0) > 200_000, "The ended session must hold the large tool result.");
  await runCauseEffect(host.agents.stop());
  host.database.close();

  host = open();
  await runCauseEffect(host.agents.initialize());
  const cleaned = () => staged(host, sessions.switched).rows === 0 && staged(host, sessions.replaced).rows === 0;
  await waitForProvider("the cleanup", cleaned, CLEANUP_LIMIT_MS, 250).catch(() => {});
  report.after = all();
  const same = (name: keyof typeof sessions) => report.after[name]?.hash === report.before[name]?.hash;
  check("the copy of an ended session is deleted after a provider switch", report.after.switched?.rows === 0);
  check("the copy of a replaced session is deleted over several batches", report.after.replaced?.rows === 0);
  check("an active session keeps its rows", same("active"));
  check("the last session of a chat without saved work steps keeps its rows", same("cleared"));
  check("the last session with a damaged work steps file keeps its rows", same("damagedSteps"));
  check("an import that is not complete keeps its rows", same("failedImport"));
  check("the Codex rows are not deleted", same("codex"));
  check("the chat messages do not change", messagesHash(host) === messages);
  const turns = host.database.stagedProviderHistoryTurnPage(sessions.switched).turns.length;
  check(
    "the turn and import records stay",
    turns > 0 && host.database.providerHistoryImport(sessions.switched)?.state === "complete",
  );
  const ended = firstSession(switched);
  check(
    "the next start does not read the ended session again",
    !retiredSessionNeedsHistoryRead(host.database.providerHistoryImport(ended.id), ended.updatedAt),
  );
  const stepsAfter = await workSteps(host, switched, threadOf(switched));
  check("history_read gives the same work steps", stepsAfter === stepsBefore && stepsBefore.includes("read-report-1"));
  await runCauseEffect(host.agents.updateAgent({ agentId: switched, ...OPENCODE }));
  await send(host, switched, "message after the second switch");
  const [handoff] = await promptsWith("message after the second switch");
  check(
    "the handoff still names the work step of the deleted copy",
    handoff?.workSteps.includes("tool read-report-1") === true,
  );
  const failed = report.checks.filter((entry) => !entry.passed).map((entry) => entry.name);
  assert.deepEqual(failed, [], "Some checks failed.");
  report.passed = true;
} catch (error) {
  report.error = error instanceof Error ? error.message : String(error);
  process.exitCode = 1;
} finally {
  await runCauseEffect(host.agents.stop());
  host.database.close();
  await rm(root, { recursive: true, force: true });
  process.stdout.write(await writeProviderReport(OUT, report));
}
process.exit();
