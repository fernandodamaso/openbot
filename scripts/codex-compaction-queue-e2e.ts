import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { AGENT_PROVIDERS, type AgentEvent } from "@openbot/contracts/ipc";
import { Effect } from "effect";
import { getString, isRecord } from "../src/backend/protocol";
import { readJsonLines } from "./complete-lines";
import { fakeCodexProgram } from "./provider-fakes/codex-app-server";
import { idleAgentBrowser as browser } from "./provider-fakes/host";
import { isIdle, waitFor } from "./wait-for";

const OUT = resolve(import.meta.dirname, "../.openbot-build/codex-compaction-queue-e2e");
const root = await mkdtemp(join(tmpdir(), "openbot-compaction-queue-"));
const userData = join(root, "user-data");
const home = join(root, "home");
const logPath = join(root, "protocol.jsonl");
const controlPath = join(root, "control.json");
const memorySaved = join(root, "memory-saved");
const fakeCodex = join(root, "codex");
const COMPACTION_TIMEOUT_MS = 1_000;

process.env.HOME = home;
process.env.CODEX_HOME = join(home, ".codex");
process.env.OPENBOT_CODEX_PATH = fakeCodex;
process.env.OPENBOT_FAKE_CODEX_CONTROL = controlPath;
mkdirSync(home, { recursive: true });

const { AgentService } = await import("../src/backend/agent-service");
const { USAGE_CHANGE_DELAY_MS } = await import("../src/backend/agent/context-compaction");
const { AgentStore } = await import("../src/backend/agent-store");
const { ProviderAccountStore } = await import("../src/backend/agent/provider-account-store");
const { runCauseEffect } = await import("../src/backend/effect-boundary");
const { MailboxStore } = await import("../src/backend/mailbox-store");
const { OpenBotDatabase } = await import("../src/backend/openbot-database");
const { StoredStateFailure } = await import("../src/backend/stored-state-effects");

const FAKE_CODEX = fakeCodexProgram({
  models: [{ model: "gpt-5.5", displayName: "GPT-5.5" }],
  logPath,
  setup: `const fs = require("node:fs");
const control = () => JSON.parse(fs.readFileSync(process.env.OPENBOT_FAKE_CODEX_CONTROL, "utf8"));
const memorySaved = ${JSON.stringify(memorySaved)};
const threadTurns = new Map();
const compacting = new Map();
const onAddedAccount = process.env.CODEX_HOME.includes("provider-accounts");
if (onAddedAccount) threads = turns = process.pid * 1000;
process.on("SIGTERM", () => {
  if (onAddedAccount || !control().usageOnStop) process.exit(0);
  for (let thread = 1; thread <= threads; thread++) {
    const tokenUsage = { total: { totalTokens: 95000 }, last: { totalTokens: 95000 }, modelContextWindow: 100000 };
    write({ method: "thread/tokenUsage/updated", params: { threadId: "thread-" + thread, turnId: "turn-stop", tokenUsage } });
  }
  log({ usageOnStop: threads });
  process.stdout.write("", () => process.exit(0));
});`,
  cases: `    case "turn/start": {
      if (compacting.has(params.threadId)) {
        log({ refused: params.threadId });
        return write({ id: message.id, error: { code: -32603, message: "failed to submit turn input: ActiveTurnNotSteerable { turn_kind: Compact }" } });
      }
      const turnId = "turn-" + (++turns);
      const { editMemory } = control();
      const memoryWasEdited = editMemory && fs.existsSync(memorySaved);
      const usedTokens = memoryWasEdited ? 16000 : (control().usedTokens ?? 90000);
      startTurn(message, turnId);
      const count = (threadTurns.get(params.threadId) ?? 0) + 1;
      threadTurns.set(params.threadId, count);
      const used = control().growUsage ? 84000 + 6000 * (count - 1) : usedTokens;
      write({ method: "thread/tokenUsage/updated", params: { threadId: params.threadId, turnId, tokenUsage: { total: { totalTokens: used }, last: { totalTokens: used }, modelContextWindow: control().contextWindow ?? 100000 } } });
      const end = () => finish(params.threadId, turnId);
      if (editMemory && !memoryWasEdited) {
        const deadline = Date.now() + 10_000;
        const timer = setInterval(() => {
          if (fs.existsSync(memorySaved)) {
            clearInterval(timer);
            end();
          } else if (Date.now() >= deadline) {
            clearInterval(timer);
            log({ fixtureError: "Fake Codex timed out waiting for the test to save agent memory." });
          }
        }, 20);
      } else setTimeout(end, control().turnMs ?? 50);
      return;
    }
    case "thread/compact/start": {
      const { compactionMs, startDelayMs, ignoreInterrupt, compactionStatus, editMemory, estimate, retry } = control();
      const turnId = "compact-turn-" + (++turns);
      const item = { type: "contextCompaction", id: "compact-item-" + turnId };
      const begin = () => {
        reply(message, {});
        write({ method: "turn/started", params: { threadId: params.threadId, turn: { id: turnId } } });
        write({ method: "item/started", params: { threadId: params.threadId, turnId, item } });
        if (retry) write({ method: "error", params: { threadId: params.threadId, turnId, willRetry: true, error: { message: "Reconnecting... 1/5" } } });
        const finish = (status) => {
          if (compacting.get(params.threadId)?.turnId !== turnId) return;
          compacting.delete(params.threadId);
          clearTimeout(timer);
          log({ compactionEnded: turnId, threadId: params.threadId, status });
          if (status === "completed" && editMemory) {
            const last = { totalTokens: 16000, inputTokens: 0, cachedInputTokens: 0, outputTokens: 0, reasoningOutputTokens: 0 };
            const tokenUsage = { total: { totalTokens: 90000 }, last, modelContextWindow: 100000 };
            write({ method: "thread/tokenUsage/updated", params: { threadId: params.threadId, turnId, tokenUsage } });
          }
          if (status === "completed" && estimate) {
            const last = { totalTokens: 6000, inputTokens: 0, cachedInputTokens: 0, outputTokens: 0, reasoningOutputTokens: 0 };
            const tokenUsage = { total: { totalTokens: 90000 }, last, modelContextWindow: 100000 };
            write({ method: "thread/tokenUsage/updated", params: { threadId: params.threadId, turnId, tokenUsage } });
          }
          if (status === "completed") write({ method: "item/completed", params: { threadId: params.threadId, turnId, item } });
          write({ method: "turn/completed", params: { threadId: params.threadId, turn: { id: turnId, status } } });
        };
        const timer = setTimeout(() => finish(compactionStatus ?? "completed"), compactionMs);
        compacting.set(params.threadId, { turnId, finish, ignoreInterrupt });
      };
      if (startDelayMs) setTimeout(begin, startDelayMs);
      else begin();
      return;
    }
    case "turn/interrupt": {
      reply(message, {});
      const compaction = compacting.get(params.threadId);
      if (compaction?.turnId === params.turnId) {
        if (!compaction.ignoreInterrupt) compaction.finish("interrupted");
        return;
      }
      return write({ method: "turn/completed", params: { threadId: params.threadId, turn: { id: params.turnId, status: "interrupted" } } });
    }`,
  onMessage: `log({ method: message.method ?? null, id: message.id ?? null, params: message.params ?? null, home: process.env.CODEX_HOME, pid: process.pid });`,
});

interface ProtocolEntry {
  method: string | null;
  threadId: string | null;
  turnId: string | null;
  refused: string | null;
  compactionEnded: string | null;
  fixtureError: string | null;
  status: string | null;
  usageOnStop: number | null;
  home: string | null;
  pid: number | null;
}

interface CaseReport {
  name: string;
  compactionMs: number;
  ignoreInterrupt: boolean;
  threadId: string;
  statusWhileCompacting: string;
  holdWhileCompacting: string | null;
  finalStatus: string;
  finalError: string | null;
  compactionEnd: string | null;
  interruptSent: boolean;
  refusedStarts: number;
  passed: boolean;
}

const errors: { code: string; agentId?: string }[] = [];
const report: { compactionTimeoutMs: number; cases: CaseReport[]; passed: boolean; error?: string } = {
  compactionTimeoutMs: COMPACTION_TIMEOUT_MS,
  cases: [],
  passed: false,
};

function protocol(): ProtocolEntry[] {
  return readJsonLines<unknown>(logPath).map(protocolEntry);
}

function protocolEntry(value: unknown): ProtocolEntry {
  const entry = isRecord(value) ? value : {};
  const params = isRecord(entry.params) ? entry.params : {};
  return {
    method: getString(entry, "method"),
    threadId: getString(params, "threadId") ?? getString(entry, "threadId"),
    turnId: getString(params, "turnId"),
    refused: getString(entry, "refused"),
    compactionEnded: getString(entry, "compactionEnded"),
    fixtureError: getString(entry, "fixtureError"),
    status: getString(entry, "status"),
    usageOnStop: typeof entry.usageOnStop === "number" ? entry.usageOnStop : null,
    home: getString(entry, "home"),
    pid: typeof entry.pid === "number" ? entry.pid : null,
  };
}

await writeFile(fakeCodex, FAKE_CODEX, { mode: 0o755 });
const database = new OpenBotDatabase(userData);
const store = new AgentStore(userData, home, database);
const mailbox = new MailboxStore(userData, store.sharedRoot, store.database);
let compactionSize: number | null = null;
const agents = new AgentService({
  store,
  mailbox,
  browser,
  preferredProvider: "codex",
  offProviders: AGENT_PROVIDERS.filter((provider) => provider !== "codex"),
  contextCompactionTimeoutMs: COMPACTION_TIMEOUT_MS,
  contextCompactionSize: () => compactionSize,
});
let stopped = false;
const compactionTimeline: string[] = [];
let timelineAgentId: string | null = null;
function recordCompaction(event: AgentEvent): void {
  if (timelineAgentId === null) return;
  if (event.type === "error" && event.agentId === timelineAgentId) compactionTimeline.push(event.code);
  if (event.type !== "runtime-snapshot") return;
  const running = event.snapshot.threadContextStates?.some(
    (state) => state.agentId === timelineAgentId && state.compaction?.status === "running",
  );
  const step = running ? "running" : "not running";
  if (compactionTimeline.at(-1) !== step) compactionTimeline.push(step);
}
agents.on("event", (event: AgentEvent) => {
  recordCompaction(event);
  if (event.type === "error") errors.push({ code: event.code, ...(event.agentId ? { agentId: event.agentId } : {}) });
});

async function compactOnThreadAccount() {
  const data = join(root, "two-accounts");
  const accounts = new ProviderAccountStore(
    join(data, "openbot-provider-accounts-v1.json"),
    join(root, "provider-accounts"),
  );
  await runCauseEffect(accounts.load());
  const agentAccount = await runCauseEffect(accounts.create("codex"));
  const threadAccount = await runCauseEffect(accounts.create("codex"));
  assert.ok(agentAccount && threadAccount, "The Codex accounts were not created.");
  const threadHome = accounts.home(threadAccount);
  const ownDatabase = new OpenBotDatabase(data);
  const lost: string[] = [];
  const start = async () => {
    const ownStore = new AgentStore(data, home, ownDatabase);
    const service = new AgentService({
      store: ownStore,
      mailbox: new MailboxStore(data, ownStore.sharedRoot, ownDatabase),
      browser,
      preferredProvider: "codex",
      providerAccounts: accounts,
      offProviders: AGENT_PROVIDERS.filter((provider) => provider !== "codex"),
    });
    service.on("event", (event: AgentEvent) => {
      if (event.type === "error") lost.push(event.code);
    });
    await runCauseEffect(service.initialize());
    return service;
  };
  const compactions = () => protocol().filter((line) => line.method === "thread/compact/start");
  const compact = async (service: Awaited<ReturnType<typeof start>>, agentId: string, taskId: string) => {
    const before = compactions().length;
    const refusal = await runCauseEffect(service.compactTaskContext({ agentId, taskId })).then(
      () => null,
      (error: unknown) => (error instanceof Error ? error.message : String(error)),
    );
    if (refusal === null) await waitFor("the compaction of the thread", () => compactions().length > before);
    return { refusal, onThreadAccount: compactions().length > before && compactions().at(-1)?.home === threadHome };
  };
  let service = await start();
  try {
    const agent = await runCauseEffect(
      service.createAgent({
        name: "Two accounts",
        description: "Compacts a thread on another account.",
        avatarSeed: "two-accounts",
        avatarHue: null,
        initialMessage: "First message.",
      }),
    );
    await waitFor("the first turn of the agent", () => isIdle(service, agent.id));
    await runCauseEffect(service.updateAgent({ agentId: agent.id, providerAccountId: agentAccount.id }));
    const { provider, model } = service.listAgents().find((listed) => listed.id === agent.id) ?? agent;
    const side = await runCauseEffect(
      service.startTask({
        agentId: agent.id,
        text: "Work on the other account.",
        model: { provider, model, providerAccountId: threadAccount.id },
      }),
    );
    await waitFor("the thread to end its turn", () =>
      service.listTasks(agent.id).tasks.some((task) => task.id === side.id && task.outcome === "completed"),
    );
    const threadProcess = protocol().findLast((line) => line.method === "turn/start" && line.home === threadHome)?.pid;
    assert.ok(threadProcess, "two accounts: the thread did not run on its account");
    process.kill(threadProcess, "SIGKILL");
    await waitFor("the end of that process", () => lost.includes("codex_exited"));
    await runCauseEffect(service.sendMessage({ agentId: agent.id, text: "Main chat on the agent's account." }));
    await waitFor("the main chat to end its turn", () => isIdle(service, agent.id));
    const stoppedProcess = await compact(service, agent.id, side.id);
    await runCauseEffect(service.stop());
    service = await start();
    const afterRestart = await compact(service, agent.id, side.id);
    return { stoppedProcess, afterRestart };
  } finally {
    await runCauseEffect(service.stop()).catch(() => {});
    ownDatabase.close();
  }
}

async function runtimeSwitchCancelsStuckCompaction() {
  const data = join(root, "runtime-switch");
  const accounts = new ProviderAccountStore(
    join(data, "openbot-provider-accounts-v1.json"),
    join(root, "provider-accounts-switch"),
  );
  await runCauseEffect(accounts.load());
  const firstAccount = await runCauseEffect(accounts.create("codex"));
  const secondAccount = await runCauseEffect(accounts.create("codex"));
  assert.ok(firstAccount && secondAccount, "runtime switch: the Codex accounts were not created");
  const firstHome = accounts.home(firstAccount);
  const secondHome = accounts.home(secondAccount);
  const ownDatabase = new OpenBotDatabase(data);
  const ownStore = new AgentStore(data, home, ownDatabase);
  const ownMailbox = new MailboxStore(data, ownStore.sharedRoot, ownDatabase);
  const switchErrors: { code: string; agentId?: string }[] = [];
  const service = new AgentService({
    store: ownStore,
    mailbox: ownMailbox,
    browser,
    preferredProvider: "codex",
    providerAccounts: accounts,
    offProviders: AGENT_PROVIDERS.filter((provider) => provider !== "codex"),
    contextCompactionTimeoutMs: 5_000,
  });
  service.on("event", (event: AgentEvent) => {
    if (event.type === "error")
      switchErrors.push({ code: event.code, ...(event.agentId ? { agentId: event.agentId } : {}) });
  });
  try {
    await runCauseEffect(service.initialize());

    const runMainSwitchCase = async (options: {
      label: string;
      name: string;
      description: string;
      avatarSeed: string;
      control: { compactionMs: number; startDelayMs?: number; ignoreInterrupt: boolean; usedTokens: number };
      targetAccountId: string;
      targetHome: string;
      messageText: string;
      waitForRunningCompaction: boolean;
      requireQueued: boolean;
    }) => {
      await writeFile(controlPath, JSON.stringify(options.control));
      const agent = await runCauseEffect(
        service.createAgent({
          name: options.name,
          description: options.description,
          avatarSeed: options.avatarSeed,
          avatarHue: null,
          initialMessage: "First message.",
        }),
      );
      const threadId = await waitFor(`${options.label} compaction readiness`, () => {
        const session = ownStore.activeProviderSession(agent.id)?.externalSessionId;
        const compacted = session
          ? protocol().some((line) => line.method === "thread/compact/start" && line.threadId === session)
          : false;
        const running = options.waitForRunningCompaction
          ? service
              .getRuntimeSnapshot()
              .contextStates?.some((state) => state.agentId === agent.id && state.compaction?.status === "running")
          : true;
        return session && compacted && running && isIdle(service, agent.id) ? session : null;
      });
      const receipt = await runCauseEffect(service.sendMessage({ agentId: agent.id, text: options.messageText }));
      const deliveryId = receipt.deliveries[0]?.id;
      assert.ok(deliveryId, `runtime switch ${options.label}: no delivery`);
      if (options.requireQueued)
        assert.equal(
          ownMailbox.getDelivery(deliveryId)?.delivery.status,
          "queued",
          `runtime switch ${options.label}: message did not queue during compaction`,
        );
      const switchAt = Date.now();
      const protocolMark = protocol().length;
      const updated = await runCauseEffect(
        service.updateAgent({ agentId: agent.id, providerAccountId: options.targetAccountId }),
      );
      assert.equal(
        updated.pendingRuntime?.providerAccountId,
        options.targetAccountId,
        `runtime switch ${options.label}: pendingRuntime was not queued`,
      );
      const finalStatus = await waitFor(`the switched ${options.label} message to complete`, () => {
        const status = ownMailbox.getDelivery(deliveryId)?.delivery.status;
        const current = service.listAgents().find((candidate) => candidate.id === agent.id);
        return status &&
          ["completed", "failed", "interrupted"].includes(status) &&
          current?.providerAccountId === options.targetAccountId &&
          current.pendingRuntime === undefined
          ? status
          : null;
      });
      const durationMs = Date.now() - switchAt;
      const after = protocol().slice(protocolMark);
      return {
        durationMs,
        finalStatus,
        interruptSent: after.some(
          (line) =>
            line.method === "turn/interrupt" && line.threadId === threadId && line.turnId?.startsWith("compact-turn-"),
        ),
        compactionEnd: after.find((line) => line.compactionEnded && line.threadId === threadId)?.status ?? null,
        ranOnSwitchedAccount: after.some((line) => line.method === "turn/start" && line.home === options.targetHome),
        errors: switchErrors.filter((error) => error.agentId === agent.id).map((error) => error.code),
      };
    };

    const mainResult = await runMainSwitchCase({
      label: "main",
      name: "Switch during main compaction",
      description: "Checks that pendingRuntime cancels a stuck main-thread compaction.",
      avatarSeed: "switch-main-compaction",
      control: { compactionMs: 60_000, ignoreInterrupt: false, usedTokens: 90_000 },
      targetAccountId: firstAccount.id,
      targetHome: firstHome,
      messageText: "Second message.",
      waitForRunningCompaction: true,
      requireQueued: true,
    });

    await writeFile(controlPath, JSON.stringify({ compactionMs: 200, ignoreInterrupt: false, usedTokens: 1_000 }));
    const sideAgent = await runCauseEffect(
      service.createAgent({
        name: "Switch during side compaction",
        description: "Checks that pendingRuntime cancels a stuck side-thread compaction.",
        avatarSeed: "switch-side-compaction",
        avatarHue: null,
        initialMessage: "Main hello.",
      }),
    );
    await waitFor("the side agent's first turn", () => isIdle(service, sideAgent.id));
    await writeFile(controlPath, JSON.stringify({ compactionMs: 60_000, ignoreInterrupt: false, usedTokens: 90_000 }));
    const sideTask = await runCauseEffect(service.startTask({ agentId: sideAgent.id, text: "Side work." }));
    const sideSession = await waitFor("the side thread to start stuck compaction", () => {
      const session = ownStore.database.activeProviderSession(sideTask.threadId, "codex")?.externalSessionId;
      const compacted = session
        ? protocol().some((line) => line.method === "thread/compact/start" && line.threadId === session)
        : false;
      const taskIdle =
        service.listTasks(sideAgent.id).tasks.find((candidate) => candidate.id === sideTask.id)?.state === "idle";
      return session && compacted && taskIdle ? session : null;
    });
    const sideMainReceipt = await runCauseEffect(
      service.sendMessage({
        agentId: sideAgent.id,
        taskId: sideTask.id,
        text: "Follow-up during side compaction.",
      }),
    );
    const sideMainDeliveryId = sideMainReceipt.deliveries[0]?.id;
    assert.ok(sideMainDeliveryId, "runtime switch side: no delivery");
    assert.equal(
      ownMailbox.getDelivery(sideMainDeliveryId)?.delivery.status,
      "queued",
      "runtime switch side: message did not queue during side compaction",
    );
    const sideSwitchAt = Date.now();
    const sideProtocolMark = protocol().length;
    const sideUpdated = await runCauseEffect(
      service.updateAgent({ agentId: sideAgent.id, providerAccountId: secondAccount.id }),
    );
    assert.equal(
      sideUpdated.pendingRuntime?.providerAccountId,
      secondAccount.id,
      "runtime switch side: pendingRuntime was not queued",
    );
    const sideFinalStatus = await waitFor("the switched side-compaction message to complete", () => {
      const status = ownMailbox.getDelivery(sideMainDeliveryId)?.delivery.status;
      const current = service.listAgents().find((candidate) => candidate.id === sideAgent.id);
      return status &&
        ["completed", "failed", "interrupted"].includes(status) &&
        current?.providerAccountId === secondAccount.id &&
        current.pendingRuntime === undefined
        ? status
        : null;
    });
    const sideDurationMs = Date.now() - sideSwitchAt;
    const sideAfter = protocol().slice(sideProtocolMark);
    const sideResult = {
      durationMs: sideDurationMs,
      finalStatus: sideFinalStatus,
      interruptSent: sideAfter.some(
        (line) =>
          line.method === "turn/interrupt" && line.threadId === sideSession && line.turnId?.startsWith("compact-turn-"),
      ),
      compactionEnd: sideAfter.find((line) => line.compactionEnded && line.threadId === sideSession)?.status ?? null,
      ranOnSwitchedAccount: sideAfter.some((line) => line.method === "turn/start" && line.home === secondHome),
      errors: switchErrors.filter((error) => error.agentId === sideAgent.id).map((error) => error.code),
    };

    const graceResult = await runMainSwitchCase({
      label: "grace",
      name: "Switch with ignored interrupt",
      description: "Checks that the grace timer abandons an uninterruptible compaction on runtime switch.",
      avatarSeed: "switch-grace-compaction",
      control: { compactionMs: 60_000, ignoreInterrupt: true, usedTokens: 90_000 },
      targetAccountId: secondAccount.id,
      targetHome: secondHome,
      messageText: "Second message.",
      waitForRunningCompaction: true,
      requireQueued: false,
    });

    await writeFile(controlPath, JSON.stringify({ compactionMs: 200, ignoreInterrupt: false, usedTokens: 1_000 }));
    const idleAgent = await runCauseEffect(
      service.createAgent({
        name: "Switch while idle with stuck compaction",
        description: "Checks that pendingRuntime cancels a stuck compaction even when no messages are queued.",
        avatarSeed: "switch-idle-compaction",
        avatarHue: null,
        initialMessage: "Main hello.",
      }),
    );
    await waitFor("the idle agent's first turn", () => isIdle(service, idleAgent.id));
    await writeFile(controlPath, JSON.stringify({ compactionMs: 60_000, ignoreInterrupt: false, usedTokens: 90_000 }));
    const idleSideTask = await runCauseEffect(service.startTask({ agentId: idleAgent.id, text: "Side work." }));
    const idleSideSession = await waitFor("the idle agent's side thread to start stuck compaction", () => {
      const session = ownStore.database.activeProviderSession(idleSideTask.threadId, "codex")?.externalSessionId;
      const compacted = session
        ? protocol().some((line) => line.method === "thread/compact/start" && line.threadId === session)
        : false;
      const taskIdle =
        service.listTasks(idleAgent.id).tasks.find((candidate) => candidate.id === idleSideTask.id)?.state === "idle";
      return session && compacted && taskIdle ? session : null;
    });
    await writeFile(
      controlPath,
      JSON.stringify({ compactionMs: 60_000, ignoreInterrupt: false, usedTokens: 1_000, turnMs: 300 }),
    );
    const activeReceipt = await runCauseEffect(
      service.sendMessage({ agentId: idleAgent.id, text: "Brief main turn." }),
    );
    const activeDeliveryId = activeReceipt.deliveries[0]?.id;
    assert.ok(activeDeliveryId, "runtime switch idle: no active delivery");
    await waitFor(
      "the brief main turn to start running",
      () => ownMailbox.getDelivery(activeDeliveryId)?.delivery.status === "running",
    );
    const idleSwitchAt = Date.now();
    const idleProtocolMark = protocol().length;
    const idleUpdated = await runCauseEffect(
      service.updateAgent({ agentId: idleAgent.id, providerAccountId: firstAccount.id }),
    );
    assert.equal(
      idleUpdated.pendingRuntime?.providerAccountId,
      firstAccount.id,
      "runtime switch idle: pendingRuntime was not queued",
    );
    await waitFor(
      "the brief main turn to finish with zero queued messages",
      () =>
        ownMailbox.getDelivery(activeDeliveryId)?.delivery.status === "completed" &&
        service.listQueue(idleAgent.id).deliveries.every((delivery) => delivery.status === "completed"),
    );
    const idleSwitched = await waitFor("the idle agent to complete its pendingRuntime switch", () => {
      const current = service.listAgents().find((candidate) => candidate.id === idleAgent.id);
      return current?.providerAccountId === firstAccount.id && current.pendingRuntime === undefined ? current : null;
    });
    const idleDurationMs = Date.now() - idleSwitchAt;
    const idleAfter = protocol().slice(idleProtocolMark);
    const idleResult = {
      durationMs: idleDurationMs,
      providerAccountId: idleSwitched.providerAccountId ?? null,
      queuedDeliveries: service.listQueue(idleAgent.id).deliveries.filter((delivery) => delivery.status === "queued")
        .length,
      interruptSent: idleAfter.some(
        (line) =>
          line.method === "turn/interrupt" &&
          line.threadId === idleSideSession &&
          line.turnId?.startsWith("compact-turn-"),
      ),
      compactionEnd:
        idleAfter.find((line) => line.compactionEnded && line.threadId === idleSideSession)?.status ?? null,
      errors: switchErrors.filter((error) => error.agentId === idleAgent.id).map((error) => error.code),
    };

    const raceResult = await runMainSwitchCase({
      label: "requested race",
      name: "Switch before compaction turn starts",
      description: "Checks that cancelling after thread/compact/start claims and stops a late turn/started.",
      avatarSeed: "switch-requested-race",
      control: { compactionMs: 60_000, startDelayMs: 400, ignoreInterrupt: false, usedTokens: 90_000 },
      targetAccountId: firstAccount.id,
      targetHome: firstHome,
      messageText: "Queued during requested phase.",
      waitForRunningCompaction: false,
      requireQueued: true,
    });

    return { main: mainResult, side: sideResult, grace: graceResult, idle: idleResult, requestedRace: raceResult };
  } finally {
    await runCauseEffect(service.stop()).catch(() => {});
    ownDatabase.close();
  }
}

try {
  await runCauseEffect(agents.initialize());

  const cases = [
    {
      name: "compaction ends after a memory edit",
      compactionMs: 400,
      ignoreInterrupt: false,
      editMemory: true,
      end: "completed",
      interrupt: false,
    },
    {
      name: "compaction runs past the start deadline",
      compactionMs: 3_000,
      ignoreInterrupt: false,
      end: "completed",
      interrupt: false,
    },
    {
      name: "deadline stops the compaction",
      compactionMs: 60_000,
      ignoreInterrupt: false,
      end: "interrupted",
      interrupt: true,
    },
    {
      name: "refused start waits for the compaction",
      compactionMs: 12_000,
      ignoreInterrupt: true,
      end: "completed",
      interrupt: true,
    },
  ] as const;

  for (const [index, entry] of cases.entries()) {
    await writeFile(controlPath, JSON.stringify(entry));
    const agent = await runCauseEffect(
      agents.createAgent({
        name: `Compaction ${index + 1}`,
        description: "Checks the queue during a compaction.",
        avatarSeed: `compaction-${index}`,
        avatarHue: null,
        initialMessage: "First message.",
      }),
    );
    if ("editMemory" in entry) {
      await waitFor("the first usage report", () =>
        agents
          .getRuntimeSnapshot()
          .contextStates?.some((state) => state.agentId === agent.id && state.usage?.usedTokens === 90000),
      );
      const memory = agents.createMemory({ agentId: agent.id, text: "A test memory." });
      const selection = agents.getMemorySelection(agent.id).selections.find((item) => item.memoryId === memory.id);
      agents.setMemoryInclusion({
        agentId: agent.id,
        changes: [{ memoryId: memory.id, inclusion: "essential", expectedRevision: selection?.revision ?? 0 }],
      });
      await writeFile(memorySaved, "");
    }
    const threadId = await waitFor("the first turn to end", () => {
      const session = store.activeProviderSession(agent.id)?.externalSessionId;
      const entries = protocol();
      const fixtureError = entries.find((line) => line.fixtureError)?.fixtureError;
      if (fixtureError) throw new Error(fixtureError);
      const started = entries.some((line) => line.method === "turn/start" && line.threadId === session);
      const busy = agents
        .listQueue(agent.id)
        .deliveries.some((delivery) => ["queued", "starting", "running"].includes(delivery.status));
      return session && started && !busy ? session : null;
    });

    const receipt = await runCauseEffect(agents.sendMessage({ agentId: agent.id, text: "Second message." }));
    const deliveryId = receipt.deliveries[0]?.id;
    assert.ok(deliveryId, `${entry.name}: no delivery`);
    await waitFor("the compaction to start", () =>
      protocol().find((line) => line.method === "thread/compact/start" && line.threadId === threadId),
    );
    const statusWhileCompacting = mailbox.getDelivery(deliveryId)?.delivery.status ?? "missing";
    const holdWhileCompacting = agents.listQueue(agent.id).hold?.reason ?? null;
    if ("editMemory" in entry) {
      const next = await waitFor(
        "the next turn after compaction",
        () =>
          protocol().filter(
            (line) =>
              line.threadId === threadId && (line.method === "turn/start" || line.method === "thread/compact/start"),
          )[2],
      );
      assert.equal(
        next.method,
        "turn/start",
        "memory edit: the queue started another compaction instead of the message",
      );
      assert.ok(
        protocol().some((line) => line.method === "thread/resume" && line.threadId === threadId),
        "memory edit: the session was not marked for reload",
      );
    }

    const finalStatus = await waitFor("the second message to end", () => {
      const status = mailbox.getDelivery(deliveryId)?.delivery.status;
      return status === "completed" || status === "failed" || status === "interrupted" ? status : null;
    });
    const entries = protocol();
    const threadEntries = entries.filter((line) => line.threadId === threadId || line.refused === threadId);
    const result: CaseReport = {
      name: entry.name,
      compactionMs: entry.compactionMs,
      ignoreInterrupt: entry.ignoreInterrupt,
      threadId,
      statusWhileCompacting,
      holdWhileCompacting,
      finalStatus,
      finalError: mailbox.getDelivery(deliveryId)?.delivery.error ?? null,
      compactionEnd: entries.find((line) => line.compactionEnded && line.threadId === threadId)?.status ?? null,
      interruptSent: threadEntries.some(
        (line) => line.method === "turn/interrupt" && line.turnId?.startsWith("compact-turn-"),
      ),
      refusedStarts: threadEntries.filter((line) => line.refused === threadId).length,
      passed: false,
    };
    report.cases.push(result);
    assert.equal(result.statusWhileCompacting, "queued", `${entry.name}: the message did not wait`);
    assert.equal(result.holdWhileCompacting, null, `${entry.name}: the queue named other work of the agent`);
    assert.equal(result.finalStatus, "completed", `${entry.name}: ${result.finalError ?? result.finalStatus}`);
    assert.equal(result.compactionEnd, entry.end, `${entry.name}: the compaction did not end as expected`);
    assert.equal(result.interruptSent, entry.interrupt, `${entry.name}: turn/interrupt`);
    if (entry.ignoreInterrupt) assert.ok(result.refusedStarts > 0, "Codex refused no start");
    else assert.equal(result.refusedStarts, 0, `${entry.name}: Codex refused a start`);
    result.passed = true;
  }

  await writeFile(controlPath, JSON.stringify({ compactionMs: 200, ignoreInterrupt: false }));
  const updatePreview = store.updatePreview;
  let previewFailures = 0;
  store.updatePreview = (id, preview) => {
    if (preview !== "Done." || previewFailures > 0) return updatePreview(id, preview);
    previewFailures += 1;
    return Effect.fail(new StoredStateFailure({ cause: new Error("disk I/O error") }));
  };
  const held = await runCauseEffect(
    agents.createAgent({
      name: "Failed turn end",
      description: "Checks the queue after a turn end that failed.",
      avatarSeed: "compaction-failed-end",
      avatarHue: null,
      initialMessage: "First message.",
    }),
  );
  await waitFor("the failed turn end", () => {
    const busy = agents
      .listQueue(held.id)
      .deliveries.some((delivery) => ["queued", "starting", "running"].includes(delivery.status));
    return previewFailures === 1 && !busy;
  });
  store.updatePreview = updatePreview;
  const heldReceipt = await runCauseEffect(agents.sendMessage({ agentId: held.id, text: "Second message." }));
  const heldDeliveryId = heldReceipt.deliveries[0]?.id;
  assert.ok(heldDeliveryId, "failed turn end: no delivery");
  const heldStatus = () => mailbox.getDelivery(heldDeliveryId)?.delivery.status ?? "missing";
  const failedTurnEnd = {
    previewFailures,
    nextMessageStatus: await waitFor(
      "the next message after the failed turn end",
      () => (["completed", "failed", "interrupted"].includes(heldStatus()) ? heldStatus() : null),
      30_000,
    ).catch(() => heldStatus()),
  };
  Object.assign(report, { failedTurnEnd });
  assert.equal(failedTurnEnd.nextMessageStatus, "completed", "failed turn end: the compaction hold stayed");

  await writeFile(controlPath, JSON.stringify({ compactionMs: 200, ignoreInterrupt: false }));
  const owner = await runCauseEffect(
    agents.createAgent({
      name: "Side thread",
      description: "Checks the context of a side thread.",
      avatarSeed: "compaction-thread",
      avatarHue: null,
      initialMessage: "First message.",
    }),
  );
  const mainSession = await waitFor("the agent's first turn to end", () => {
    const session = store.activeProviderSession(owner.id)?.externalSessionId;
    const busy = agents.listQueue(owner.id).deliveries.some((delivery) => delivery.status !== "completed");
    return session && !busy ? session : null;
  });
  const mainContext = () =>
    agents.getRuntimeSnapshot().contextStates?.find((state) => state.agentId === owner.id) ?? null;
  const mainCompactStarts = () =>
    protocol().filter((line) => line.method === "thread/compact/start" && line.threadId === mainSession).length;
  const mainBefore = await waitFor(
    "the agent's own compaction",
    () => mainContext()?.compaction?.status === "completed" && mainContext(),
  );
  const mainStartsBefore = mainCompactStarts();
  const task = await runCauseEffect(agents.startTask({ agentId: owner.id, text: "Thread message." }));
  const taskSession = await waitFor(
    "the thread session",
    () => store.database.activeProviderSession(task.threadId, "codex")?.externalSessionId,
  );
  const threadContext = () =>
    agents.getRuntimeSnapshot().threadContextStates?.find((state) => state.threadId === task.threadId) ?? null;
  const compactions = () => protocol().filter((line) => line.compactionEnded && line.threadId === taskSession);
  const automatic = await waitFor("the thread's automatic compaction", () => {
    const state = threadContext();
    const idle = agents.listTasks(owner.id).tasks.find((candidate) => candidate.id === task.id)?.state === "idle";
    return idle && compactions().length === 1 && state?.compaction?.status === "completed" ? state : null;
  });
  await runCauseEffect(agents.compactTaskContext({ agentId: owner.id, taskId: task.id }));
  const manual = await waitFor("the thread's manual compaction", () => {
    const state = threadContext();
    return compactions().length === 2 && state?.compaction?.status === "completed" ? state : null;
  });
  const mainAfter = mainContext();
  const sideThread = {
    threadUsage: automatic.usage,
    automaticCompaction: automatic.compaction?.id ?? null,
    manualCompaction: manual.compaction?.id ?? null,
    threadCompactions: compactions().map((line) => line.status),
    mainCompactStarts: mainCompactStarts() - mainStartsBefore,
    mainContextUnchanged: JSON.stringify(mainAfter) === JSON.stringify(mainBefore),
  };
  Object.assign(report, { sideThread });
  assert.equal(sideThread.threadUsage?.usedTokens, 90_000, "side thread: no usage");
  assert.notEqual(sideThread.manualCompaction, sideThread.automaticCompaction, "side thread: no new compaction");
  assert.deepEqual(sideThread.threadCompactions, ["completed", "completed"], "side thread: compactions");
  assert.equal(sideThread.mainCompactStarts, 0, "side thread: the agent's own chat compacted");
  assert.ok(sideThread.mainContextUnchanged, "side thread: the agent's own context changed");

  async function deleteDuringCompaction(agentId: string) {
    const timing = { ignoreInterrupt: false, compactionMs: 5000 };
    await writeFile(controlPath, JSON.stringify(timing));
    const { id: taskId, threadId } = await runCauseEffect(agents.startTask({ agentId, text: "Thread message." }));
    const session = await waitFor(
      "a side thread with an active session",
      () => store.database.activeProviderSession(threadId, "codex")?.externalSessionId,
    );
    await waitFor("the side thread to start compaction", () =>
      protocol().find((entry) => entry.threadId === session && entry.method === "thread/compact/start"),
    );
    await runCauseEffect(agents.deleteTask({ taskId, agentId }));
    const receipt = await runCauseEffect(agents.sendMessage({ text: "Own chat message.", agentId }));
    const delivery = receipt.deliveries[0];
    assert.ok(delivery, "The main chat must accept the message.");
    const status = () => mailbox.getDelivery(delivery.id)?.delivery.status ?? "missing";
    const terminal = new Set(["completed", "interrupted", "failed"]);
    const ownChatStatus = await waitFor(
      "the main chat after thread deletion",
      () => {
        const current = status();
        return terminal.has(current) ? current : null;
      },
      30_000,
    ).catch(status);
    return { ownChatStatus };
  }
  const afterDeletion = await deleteDuringCompaction(owner.id);
  Object.assign(report, { deletedThread: afterDeletion });
  assert.equal(afterDeletion.ownChatStatus, "completed", "Deleting the side thread must release the main chat.");

  const runFourMessages = async (label: string, name: string, description: string) => {
    const agent = await runCauseEffect(
      agents.createAgent({
        name,
        description,
        avatarSeed: `compaction-${label}`,
        avatarHue: null,
        initialMessage: "First message.",
      }),
    );
    const session = await waitFor(`the first turn of the ${label} chat`, () => {
      const current = store.activeProviderSession(agent.id)?.externalSessionId;
      return current && isIdle(agents, agent.id) ? current : null;
    });
    for (const text of ["Second message.", "Third message.", "Fourth message."]) {
      await waitFor(
        `the ${label} chat to settle`,
        () =>
          isIdle(agents, agent.id) &&
          !agents
            .getRuntimeSnapshot()
            .contextStates?.some((state) => state.agentId === agent.id && state.compaction?.status === "running"),
      );
      await runCauseEffect(agents.sendMessage({ agentId: agent.id, text }));
      await waitFor("the message to end", () => isIdle(agents, agent.id));
    }
    return { agent, session };
  };

  await writeFile(
    controlPath,
    JSON.stringify({ compactionMs: 200, ignoreInterrupt: false, compactionStatus: "failed", growUsage: true }),
  );
  const { agent: failing, session: failingSession } = await runFourMessages(
    "failing",
    "Failed compactions",
    "Checks that failed compactions stop.",
  );
  const failedCompactions = {
    compactStarts: protocol().filter(
      (line) => line.method === "thread/compact/start" && line.threadId === failingSession,
    ).length,
    failedEnds: protocol().filter(
      (line) => line.compactionEnded && line.threadId === failingSession && line.status === "failed",
    ).length,
    turns: protocol().filter((line) => line.method === "turn/start" && line.threadId === failingSession).length,
    stoppedNotices: errors.filter(
      (error) => error.code === "context_compaction_stopped" && error.agentId === failing.id,
    ).length,
    deliveries: agents.listQueue(failing.id).deliveries.map((delivery) => delivery.status),
  };
  Object.assign(report, { failedCompactions });
  assert.equal(failedCompactions.turns, 4, "failed compactions: not every message ran");
  assert.equal(failedCompactions.compactStarts, 2, "failed compactions: OpenBot did not stop after 2 failures");
  assert.equal(failedCompactions.failedEnds, 2, "failed compactions: the compactions did not fail");
  assert.equal(failedCompactions.stoppedNotices, 1, "failed compactions: one notice");

  await writeFile(
    controlPath,
    JSON.stringify({ compactionMs: 200, ignoreInterrupt: false, growUsage: true, estimate: true }),
  );
  const { agent: full, session: fullSession } = await runFourMessages(
    "full",
    "Full after compaction",
    "Checks that compactions that free no space stop.",
  );
  const ineffectiveCompactions = {
    compactStarts: protocol().filter((line) => line.method === "thread/compact/start" && line.threadId === fullSession)
      .length,
    turns: protocol().filter((line) => line.method === "turn/start" && line.threadId === fullSession).length,
    notices: errors.filter((error) => error.code === "context_compaction_ineffective" && error.agentId === full.id)
      .length,
    deliveries: agents.listQueue(full.id).deliveries.map((delivery) => delivery.status),
  };
  Object.assign(report, { ineffectiveCompactions });
  assert.equal(ineffectiveCompactions.turns, 4, "ineffective compactions: not every message ran");
  assert.equal(ineffectiveCompactions.compactStarts, 2, "ineffective compactions: OpenBot did not stop after 2");
  assert.equal(ineffectiveCompactions.notices, 1, "ineffective compactions: one notice");

  await writeFile(
    controlPath,
    JSON.stringify({ compactionMs: 200, ignoreInterrupt: false, contextWindow: 1_000_000, usedTokens: 110_000 }),
  );
  const shownUsage = (agentId: string) =>
    agents.getRuntimeSnapshot().contextStates?.find((state) => state.agentId === agentId)?.usage;
  const sizeCase = async (size: number | null, ownSize?: number, secondMessage = "Second message.") => {
    compactionSize = size;
    const sized = await runCauseEffect(
      agents.createAgent({
        name: `Context size ${size ?? "model limit"}`,
        description: "Checks the OpenBot context size.",
        avatarSeed: `compaction-size-${size ?? "model"}`,
        avatarHue: null,
        initialMessage: "First message.",
      }),
    );
    const sizedSession = await waitFor("the first turn of the sized chat", () => {
      const session = store.activeProviderSession(sized.id)?.externalSessionId;
      return session && isIdle(agents, sized.id) ? session : null;
    });
    if (ownSize !== undefined) await runCauseEffect(agents.updateAgent({ agentId: sized.id, compactChatsAt: ownSize }));
    for (const [index, text] of [secondMessage, "Third message."].entries()) {
      await runCauseEffect(agents.sendMessage({ agentId: sized.id, text }));
      await waitFor(
        `message ${index + 2} of the sized chat to end`,
        () =>
          isIdle(agents, sized.id) &&
          protocol().filter((line) => line.method === "turn/start" && line.threadId === sizedSession).length ===
            index + 2,
      );
    }
    const usage = shownUsage(sized.id);
    const steps = protocol()
      .filter((line) => line.threadId === sizedSession)
      .map((line) => line.method);
    return {
      agentId: sized.id,
      size,
      compactedBeforeSecondTurn:
        steps.includes("thread/compact/start") &&
        steps.indexOf("thread/compact/start") < steps.indexOf("turn/start", steps.indexOf("turn/start") + 1),
      compactStarts: protocol().filter(
        (line) => line.method === "thread/compact/start" && line.threadId === sizedSession,
      ).length,
      usedTokens: usage?.usedTokens ?? null,
      autoCompactAt: usage?.autoCompactAt ?? null,
    };
  };
  const contextSizes = {
    modelLimit: await sizeCase(null),
    capped: await sizeCase(100_000),
    ownSmaller: await sizeCase(null, 100_000),
    ownLarger: await sizeCase(120_000, 600_000, "x".repeat(60_000)),
  };
  Object.assign(report, { contextSizes });
  assert.equal(contextSizes.modelLimit.compactStarts, 0, "context size: 11% of the model limit started a compaction");
  assert.equal(contextSizes.modelLimit.autoCompactAt, 0.8, "context size: the model limit share");
  assert.ok(contextSizes.capped.compactStarts > 0, "context size: 110K of a 100K size started no compaction");
  assert.equal(contextSizes.capped.autoCompactAt, 0.1, "context size: the capped share");
  assert.ok(contextSizes.ownSmaller.compactStarts > 0, "agent size: 110K of its own 100K size started no compaction");
  assert.ok(
    contextSizes.ownSmaller.compactedBeforeSecondTurn,
    "agent size: the next message ran before the compaction",
  );
  assert.equal(contextSizes.ownLarger.compactStarts, 0, "agent size: the old smaller size still started a compaction");
  assert.equal(contextSizes.ownSmaller.autoCompactAt, 0.1, "agent size: the share of the smaller size");
  assert.equal(contextSizes.ownLarger.autoCompactAt, 0.6, "agent size: the share of the larger size");
  const sizedCopy = await runCauseEffect(agents.duplicateAgent(contextSizes.ownLarger.agentId));
  assert.equal(sizedCopy.compactChatsAt, 600_000, "agent size: a copy of the agent keeps its size");
  const cleared = await runCauseEffect(
    agents.updateAgent({ agentId: contextSizes.ownLarger.agentId, compactChatsAt: null }),
  );
  assert.equal(cleared.compactChatsAt, undefined, "agent size: the size is cleared");
  assert.equal(shownUsage(cleared.id)?.autoCompactAt, 0.12, "agent size: the provider size applies again");
  for (const invalid of [99_999, 1_000_001, 150_000.5])
    await assert.rejects(
      runCauseEffect(agents.updateAgent({ agentId: cleared.id, compactChatsAt: invalid })),
      `agent size: ${invalid} was accepted`,
    );
  compactionSize = null;

  await writeFile(
    controlPath,
    JSON.stringify({ compactionMs: 400, ignoreInterrupt: false, usedTokens: 30_000, retry: true }),
  );
  const member = await runCauseEffect(
    agents.createAgent({
      name: "Channel member",
      description: "Checks the retry warning of a channel compaction.",
      avatarSeed: "compaction-channel",
      avatarHue: null,
      initialMessage: "First message.",
    }),
  );
  const channelId = randomUUID();
  const channelActor = { id: "local", name: "Alex" };
  const draft = {
    name: "compaction",
    title: "",
    instructions: "Answer each request.",
    members: [{ agentId: member.id }],
    leadAgentId: member.id,
  };
  await runCauseEffect(
    agents.channels.command({ type: "save", operationId: randomUUID(), channelId, draft }, channelActor),
  );
  await runCauseEffect(
    agents.channels.command(
      {
        type: "send",
        operationId: randomUUID(),
        channelId,
        text: "Channel message.",
        recipientAgentId: member.id,
        replyToMessageId: null,
        attachmentDraftIds: [],
      },
      channelActor,
    ),
  );
  await waitFor("the channel turn to end", () => {
    const tasks = agents.channels.store.tasks(channelId);
    return tasks.length > 0 && tasks.every((task) => !["queued", "running", "waiting"].includes(task.state));
  });
  timelineAgentId = member.id;
  await runCauseEffect(agents.compactChannelContext(channelId));
  await waitFor("the channel compaction to end", () => compactionTimeline.at(-1) === "not running", 5_000).catch(
    () => null,
  );
  timelineAgentId = null;
  Object.assign(report, { channelCompaction: compactionTimeline });
  assert.deepEqual(
    compactionTimeline,
    ["running", "context_compaction_retrying", "not running"],
    "channel compaction: the clients cannot see when the compaction of the retry warning ends",
  );

  await writeFile(controlPath, JSON.stringify({ compactionMs: 200, ignoreInterrupt: false, usedTokens: 1_000 }));
  const twoAccounts = await compactOnThreadAccount();
  Object.assign(report, { twoAccounts });
  assert.deepEqual(
    twoAccounts,
    {
      stoppedProcess: { refusal: null, onThreadAccount: true },
      afterRestart: { refusal: null, onThreadAccount: true },
    },
    "two accounts: a thread does not compact on its own account",
  );

  const runtimeSwitch = await runtimeSwitchCancelsStuckCompaction();
  Object.assign(report, { runtimeSwitch });
  assert.equal(runtimeSwitch.main.finalStatus, "completed", "runtime switch main: message did not complete");
  assert.ok(runtimeSwitch.main.durationMs < 5_000, `runtime switch main: took ${runtimeSwitch.main.durationMs}ms`);
  assert.equal(runtimeSwitch.main.interruptSent, true, "runtime switch main: compaction was not interrupted");
  assert.equal(
    runtimeSwitch.main.compactionEnd,
    "interrupted",
    "runtime switch main: compaction did not end interrupted",
  );
  assert.equal(
    runtimeSwitch.main.ranOnSwitchedAccount,
    true,
    "runtime switch main: turn did not run on switched account",
  );
  assert.deepEqual(runtimeSwitch.main.errors, [], "runtime switch main: unexpected error");
  assert.equal(runtimeSwitch.side.finalStatus, "completed", "runtime switch side: message did not complete");
  assert.ok(runtimeSwitch.side.durationMs < 5_000, `runtime switch side: took ${runtimeSwitch.side.durationMs}ms`);
  assert.equal(runtimeSwitch.side.interruptSent, true, "runtime switch side: side compaction was not interrupted");
  assert.equal(
    runtimeSwitch.side.compactionEnd,
    "interrupted",
    "runtime switch side: side compaction did not end interrupted",
  );
  assert.equal(
    runtimeSwitch.side.ranOnSwitchedAccount,
    true,
    "runtime switch side: turn did not run on switched account",
  );
  assert.deepEqual(runtimeSwitch.side.errors, [], "runtime switch side: unexpected error");
  assert.equal(runtimeSwitch.grace.finalStatus, "completed", "runtime switch grace: message did not complete");
  assert.ok(runtimeSwitch.grace.durationMs < 10_000, `runtime switch grace: took ${runtimeSwitch.grace.durationMs}ms`);
  assert.equal(runtimeSwitch.grace.interruptSent, true, "runtime switch grace: compaction was not interrupted");
  assert.equal(
    runtimeSwitch.grace.ranOnSwitchedAccount,
    true,
    "runtime switch grace: turn did not run on switched account",
  );
  assert.deepEqual(runtimeSwitch.grace.errors, [], "runtime switch grace: unexpected error");
  assert.ok(runtimeSwitch.idle.durationMs < 5_000, `runtime switch idle: took ${runtimeSwitch.idle.durationMs}ms`);
  assert.equal(runtimeSwitch.idle.queuedDeliveries, 0, "runtime switch idle: unexpected queued delivery");
  assert.equal(runtimeSwitch.idle.interruptSent, true, "runtime switch idle: compaction was not interrupted");
  assert.equal(
    runtimeSwitch.idle.compactionEnd,
    "interrupted",
    "runtime switch idle: compaction did not end interrupted",
  );
  assert.deepEqual(runtimeSwitch.idle.errors, [], "runtime switch idle: unexpected error");
  assert.equal(
    runtimeSwitch.requestedRace.finalStatus,
    "completed",
    "runtime switch requested race: message did not complete",
  );
  assert.ok(
    runtimeSwitch.requestedRace.durationMs < 5_000,
    `runtime switch requested race: took ${runtimeSwitch.requestedRace.durationMs}ms`,
  );
  assert.equal(
    runtimeSwitch.requestedRace.interruptSent,
    true,
    "runtime switch requested race: late compaction turn was not interrupted",
  );
  assert.equal(
    runtimeSwitch.requestedRace.compactionEnd,
    "interrupted",
    "runtime switch requested race: late compaction turn did not end interrupted",
  );
  assert.equal(
    runtimeSwitch.requestedRace.ranOnSwitchedAccount,
    true,
    "runtime switch requested race: turn did not run on switched account",
  );
  assert.deepEqual(runtimeSwitch.requestedRace.errors, [], "runtime switch requested race: unexpected error");

  await writeFile(controlPath, JSON.stringify({ compactionMs: 200, ignoreInterrupt: false, usageOnStop: true }));
  const lateErrors: string[] = [];
  const collect = (error: unknown) => lateErrors.push(error instanceof Error ? error.message : String(error));
  process.on("uncaughtException", collect);
  await runCauseEffect(agents.stop());
  database.close();
  stopped = true;
  await new Promise((done) => setTimeout(done, USAGE_CHANGE_DELAY_MS));
  process.off("uncaughtException", collect);
  const usageOnStop = {
    reportedThreads: protocol().find((line) => line.usageOnStop !== null)?.usageOnStop ?? 0,
    lateErrors,
  };
  Object.assign(report, { usageOnStop });
  assert.ok(usageOnStop.reportedThreads > 0, "stop: Codex reported no usage");
  assert.deepEqual(usageOnStop.lateErrors, [], "stop: a late usage report used the closed database");
  report.passed = true;
} catch (error) {
  report.error = error instanceof Error ? (error.stack ?? error.message) : String(error);
  process.exitCode = 1;
} finally {
  if (!stopped) {
    await runCauseEffect(agents.stop()).catch(() => {});
    database.close();
  }
  mkdirSync(OUT, { recursive: true });
  writeFileSync(join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
  await rm(root, { recursive: true, force: true });
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
}
