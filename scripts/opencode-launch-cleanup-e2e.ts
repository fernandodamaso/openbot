import assert from "node:assert/strict";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { setTimeout as delay } from "node:timers/promises";
import { AGENT_PROVIDERS, type AgentProviderId } from "@openbot/contracts/ipc";
import { Effect } from "effect";
import type { AgentBrowserHost } from "../src/backend/agent/turn-lifecycle";
import { installFakeAgent, readJsonl, waitForProvider, writeProviderReport } from "./provider-fakes/host";

const OUT = resolve(import.meta.dirname, "../.openbot-build/opencode-launch-cleanup");
const root = await mkdtemp(join(tmpdir(), "openbot-opencode-launch-cleanup-"));
const executable = join(root, "opencode/bin/opencode");
const logPath = join(root, "fake.jsonl");
const databasePath = join(root, "data/opencode/opencode.db");
const OLD_LISTS = 400;
const LOCK_MS = 6_500;
process.env.HOME = join(root, "home");
process.env.XDG_DATA_HOME = join(root, "data");
process.env.OPENBOT_OPENCODE_PATH = executable;
for (const folder of ["home", "control", "data/opencode"]) mkdirSync(join(root, folder), { recursive: true });

const { AgentService } = await import("../src/backend/agent-service");
const { AgentStore } = await import("../src/backend/agent-store");
const { AgentThreadStore } = await import("../src/backend/agent-threads/agent-thread-store");
const { runCauseEffect } = await import("../src/backend/effect-boundary");
const { MailboxStore } = await import("../src/backend/mailbox-store");
const { OpenBotDatabase } = await import("../src/backend/openbot-database");

interface LaunchReport {
  name: string;
  initializeMs: number;
  sendMs: number;
  phase: string;
  openCodeState: string | undefined;
  startsWhileLocked: number;
  databaseLocked: boolean;
}

interface Report {
  passed: boolean;
  launches: LaunchReport[];
  fewListsStartedWhileLocked?: boolean;
  duringWait?: { refreshedWhileLocked: boolean; newAgentProvider: string; lostThreadState: string | undefined };
  failedStart?: { outcomeDuringWait: string | null | undefined; outcome: string | null | undefined; phase: string };
  connect?: { connected: boolean; ms: number; databaseLocked: boolean };
  onlyAgentProvider?: string;
  stopMs?: number;
  error?: string;
}

const report: Report = {
  passed: false,
  launches: [],
};
const unused = () => Effect.die(new Error("Not used by this check."));
const browser: AgentBrowserHost = {
  listTabs: () => [],
  toolCanUseTab: () => false,
  beginTakeover: unused,
  endTakeover: () => {},
  userControlTabFor: () => null,
  awaitUserControlRelease: unused,
  resolveUploadTarget: unused,
  handleDynamicTool: unused,
  onChanged: () => () => {},
  onControlChanged: () => () => {},
  onDocumentChanged: () => () => {},
  clearControls: () => {},
  endControl: () => {},
  close: () => Effect.void,
  clearAgentSession: () => Effect.void,
  shareTab: () => undefined,
  unshareThread: () => undefined,
  agentTab: () => null,
};

const starts = async () =>
  (await readJsonl<{ event: string }>(logPath)).filter((line) => line.event === "start").length;
const listsLeft = (database: DatabaseSync) =>
  Number(database.prepare("SELECT count(*) AS total FROM kv WHERE key LIKE 'mcp/tools/%'").get()?.total);

function addOldLists(database: DatabaseSync, total = OLD_LISTS) {
  const old = Date.now() - 2 * 24 * 60 * 60_000;
  const insert = database.prepare("INSERT OR REPLACE INTO kv (key, value, time_updated) VALUES (?, '{}', ?)");
  for (let index = 0; index < total; index += 1) insert.run(`mcp/tools/${index}`, old);
}

function openService(on: readonly AgentProviderId[]) {
  const userData = join(root, "user-data");
  const database = new OpenBotDatabase(userData);
  const store = new AgentStore(userData, join(root, "home"), database);
  const mailbox = new MailboxStore(userData, store.sharedRoot, store.database);
  const agents = new AgentService({
    store,
    mailbox,
    browser,
    preferredProvider: "opencode",
    offProviders: AGENT_PROVIDERS.filter((provider) => !on.includes(provider)),
  });
  const close = async () => {
    await runCauseEffect(agents.stop());
    database.close();
  };
  const loadStores = async () => {
    await runCauseEffect(store.initialize());
    await runCauseEffect(mailbox.initialize());
  };
  return { agents, mailbox, threads: new AgentThreadStore(database), close, loadStores };
}

const createAgent = (service: ReturnType<typeof openService>, name: string) =>
  runCauseEffect(
    service.agents.createAgent({
      name,
      description: "Made while OpenCode waits.",
      avatarSeed: "new",
      avatarHue: null,
      initialMessage: "Hello.",
    }),
  );

const lock = new DatabaseSync(databasePath);
try {
  lock.exec(
    "PRAGMA journal_mode = WAL; CREATE TABLE kv (key TEXT PRIMARY KEY, value TEXT, time_created INTEGER, time_updated INTEGER)",
  );
  await installFakeAgent(executable, "opencode-idle-wake", { FAKE_LOG: logPath, FAKE_CONTROL: join(root, "control") });
  const first = openService(["opencode"]);
  await runCauseEffect(first.agents.initialize());
  const agent = await runCauseEffect(
    first.agents.createAgent({
      name: "Launch",
      description: "Checks a launch during the cleanup.",
      avatarSeed: "launch",
      avatarHue: null,
      initialMessage: "First message.",
    }),
  );
  const completed = (service: typeof first, text: string) =>
    waitForProvider(`the answer to "${text}"`, () =>
      service.agents.listQueue(agent.id).deliveries.some((item) => item.text === text && item.status === "completed"),
    );
  await completed(first, "First message.");
  await first.close();

  const launches: ReadonlyArray<{ name: string; on: readonly AgentProviderId[]; sends?: "early" | "first" }> = [
    { name: "OpenCode only", on: ["opencode"] },
    { name: "with a provider that cannot start", on: ["opencode", "cursor"] },
    { name: "message before the launch step", on: ["opencode"], sends: "early" },
    { name: "message before the initialization", on: ["opencode"], sends: "first" },
  ];
  for (const { name, on, sends } of launches) {
    addOldLists(lock);
    const startsBefore = await starts();
    lock.exec("BEGIN IMMEDIATE");
    const lockedAt = Date.now();
    const service = openService(on);
    let sendMs = 0;
    const send = async () => {
      const sentAt = Date.now();
      await runCauseEffect(service.agents.sendMessage({ agentId: agent.id, text: name }));
      sendMs = Date.now() - sentAt;
    };
    if (sends === "first") {
      await service.loadStores();
      await send();
    }
    await runCauseEffect(
      service.agents.initialize(sends === "early" ? { beforeProviderStart: Effect.promise(send) } : undefined),
    );
    const initializeMs = Date.now() - lockedAt;
    if (!sends) await send();
    await delay(Math.max(0, LOCK_MS - (Date.now() - lockedAt)));
    const status = service.agents.getStatus();
    const launch = {
      name,
      initializeMs,
      sendMs,
      phase: status.phase,
      openCodeState: status.providers?.find((provider) => provider.id === "opencode")?.state,
      startsWhileLocked: (await starts()) - startsBefore,
      databaseLocked: lock.isTransaction,
    };
    report.launches.push(launch);
    assert.equal(launch.startsWhileLocked, 0, "OpenCode must wait for the cleanup.");
    assert.equal(launch.phase, "starting", "The app must not show that no provider works.");
    assert.equal(launch.openCodeState, "checking");
    assert.equal(launch.databaseLocked, true, "The launch and the message must not wait for the cleanup.");
    lock.exec("ROLLBACK");
    await completed(service, name);
    assert.equal(listsLeft(lock), 0, "All old lists must go away after a long lock.");
    assert.equal(await starts(), startsBefore + 1, "OpenCode must start one time.");
    await service.close();
  }

  addOldLists(lock, 5);
  lock.exec("BEGIN IMMEDIATE");
  const few = openService(["opencode"]);
  await runCauseEffect(few.agents.initialize());
  await runCauseEffect(few.agents.sendMessage({ agentId: agent.id, text: "Few lists." }));
  await completed(few, "Few lists.");
  report.fewListsStartedWhileLocked = lock.isTransaction;
  lock.exec("ROLLBACK");
  const hang = join(root, "control/hang");
  writeFileSync(hang, "");
  const lost = await runCauseEffect(few.agents.startTask({ agentId: agent.id, text: "Lost work." }));
  const threadState = (service: typeof first, id: string) =>
    service.agents.listTasks(agent.id).tasks.find((task) => task.id === id)?.state;
  await waitForProvider("the lost work to run", () => threadState(few, lost.id) === "running");
  await few.close();
  rmSync(hang);

  addOldLists(lock);
  lock.exec("BEGIN IMMEDIATE");
  const waiting = openService(["opencode", "cursor"]);
  let early = "";
  await runCauseEffect(
    waiting.agents.initialize({
      beforeProviderStart: Effect.promise(async () => {
        early = (await runCauseEffect(waiting.agents.startTask({ agentId: agent.id, text: "Early thread." }))).id;
      }),
    }),
  );
  await runCauseEffect(waiting.agents.refreshProviders({ automatic: false }));
  const refreshedWhileLocked = lock.isTransaction;
  const created = createAgent(waiting, "New");
  await delay(LOCK_MS);
  lock.exec("ROLLBACK");
  const newAgent = await created;
  await waitForProvider("the answer in the early thread", () => threadState(waiting, early) === "idle");
  await waitForProvider("the end of the lost work", () => threadState(waiting, lost.id) !== "running");
  report.duringWait = {
    refreshedWhileLocked,
    newAgentProvider: newAgent.provider ?? "",
    lostThreadState: threadState(waiting, lost.id),
  };
  assert.equal(refreshedWhileLocked, true, "A refresh must not wait for the cleanup.");
  assert.equal(newAgent.provider, "opencode", "A new agent must wait for its provider.");
  await waiting.close();

  addOldLists(lock);
  lock.exec("BEGIN IMMEDIATE");
  const settings = openService(["opencode"]);
  await runCauseEffect(settings.agents.initialize());
  await runCauseEffect(settings.agents.sendMessage({ agentId: agent.id, text: "Before connect." }));
  const startsBeforeConnect = await starts();
  const connectAt = Date.now();
  const connected = await Promise.race([
    runCauseEffect(settings.agents.connectProvider("opencode", async () => {})).then(() => true),
    delay(10_000, false, { ref: false }),
  ]);
  report.connect = { connected, ms: Date.now() - connectAt, databaseLocked: lock.isTransaction };
  lock.exec("ROLLBACK");
  assert.equal(connected, true, "Connect must not wait for the cleanup.");
  await completed(settings, "Before connect.");
  assert.equal(await starts(), startsBeforeConnect + 1, "Connect must use the start that it did not let wait.");
  await settings.close();

  const stores = openService(["opencode"]);
  await stores.loadStores();
  const owing = stores.threads.create({
    agentId: agent.id,
    title: "Owes an answer",
    origin: "user",
    titleSource: "auto",
  }).taskId;
  stores.threads.setOutcome(owing, "completed");
  const finished = async (message: Parameters<typeof stores.mailbox.enqueue>[0]) => {
    const { messageId, deliveries } = await runCauseEffect(stores.mailbox.enqueue(message));
    const [delivery] = deliveries;
    assert.ok(delivery);
    const at = new Date().toISOString();
    await runCauseEffect(stores.mailbox.markStarting(delivery.id, { takenAt: at }));
    await runCauseEffect(stores.mailbox.markRunning(delivery.id, `turn-${messageId}`, at));
    await runCauseEffect(stores.mailbox.markTerminal(delivery.id, "completed"));
    return messageId;
  };
  const request = await finished({
    sender: { kind: "agent", agentId: newAgent.id },
    recipientAgentIds: [agent.id],
    text: "Check the order.",
    expectsReply: true,
  });
  await finished({
    sender: { kind: "agent", agentId: agent.id },
    recipientAgentIds: [agent.id],
    taskId: owing,
    heldRequestIds: [request],
    text: "Check the order in a thread.",
  });
  await stores.close();
  addOldLists(lock);
  lock.exec("BEGIN IMMEDIATE");
  const failing = openService(["opencode"]);
  await runCauseEffect(failing.agents.initialize());
  const outcome = () => failing.agents.listTasks(agent.id).tasks.find((task) => task.id === owing)?.outcome;
  const outcomeDuringWait = outcome();
  const works = await readFile(executable, "utf8");
  await writeFile(executable, "#!/bin/sh\nexit 1\n");
  lock.exec("ROLLBACK");
  await waitForProvider("the release of the thread after a failed start", () => outcome() === "interrupted");
  report.failedStart = { outcomeDuringWait, outcome: outcome(), phase: failing.agents.getStatus().phase };
  await failing.close();
  await writeFile(executable, works);

  addOldLists(lock);
  lock.exec("BEGIN IMMEDIATE");
  const quiet = openService(["opencode"]);
  await runCauseEffect(quiet.agents.initialize());
  const only = createAgent(quiet, "Only");
  await delay(1_000);
  lock.exec("ROLLBACK");
  report.onlyAgentProvider = (await only).provider ?? "";
  assert.equal(report.onlyAgentProvider, "opencode", "A new agent must get a model of the late provider.");
  await quiet.close();

  addOldLists(lock);
  lock.exec("BEGIN IMMEDIATE");
  const stopped = openService(["opencode"]);
  await runCauseEffect(stopped.agents.initialize());
  const agentsBefore = stopped.agents.listAgents().length;
  const abandoned = createAgent(stopped, "Abandoned").catch(() => null);
  await delay(300);
  const stopAt = Date.now();
  await stopped.close();
  report.stopMs = Date.now() - stopAt;
  await abandoned;
  lock.exec("ROLLBACK");
  const reopened = openService(["opencode"]);
  await reopened.loadStores();
  assert.equal(reopened.agents.listAgents().length, agentsBefore, "A stop must not leave a half-made agent.");
  await reopened.close();
  assert.ok(report.stopMs < 5_000, "A stop must end the wait.");
  assert.equal(report.fewListsStartedWhileLocked, true, "With few lists, OpenCode must start as before.");
  report.passed = true;
} catch (error) {
  report.error = error instanceof Error ? (error.stack ?? error.message) : String(error);
  process.exitCode = 1;
} finally {
  lock.close();
  await rm(root, { recursive: true, force: true });
  await writeProviderReport(OUT, report);
  process.stdout.write(`${report.passed ? "passed" : "failed"}: ${join(OUT, "report.json")}\n`);
  process.exit();
}
