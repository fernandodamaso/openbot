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
process.on("SIGTERM", () => {
  if (!control().usageOnStop) process.exit(0);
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
      } else setTimeout(end, 50);
      return;
    }
    case "thread/compact/start": {
      const { compactionMs, ignoreInterrupt, compactionStatus, editMemory, estimate, retry } = control();
      const turnId = "compact-turn-" + (++turns);
      const item = { type: "contextCompaction", id: "compact-item-" + turnId };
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
  onMessage: `log({ method: message.method ?? null, id: message.id ?? null, params: message.params ?? null });`,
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
}

interface CaseReport {
  name: string;
  compactionMs: number;
  ignoreInterrupt: boolean;
  threadId: string;
  statusWhileCompacting: string;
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
      agents.createMemory({ agentId: agent.id, text: "A test memory." });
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
  const sizeCase = async (size: number | null) => {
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
    await runCauseEffect(agents.sendMessage({ agentId: sized.id, text: "Second message." }));
    await waitFor(
      "the second message of the sized chat to end",
      () =>
        isIdle(agents, sized.id) &&
        protocol().filter((line) => line.method === "turn/start" && line.threadId === sizedSession).length === 2,
    );
    const usage = agents.getRuntimeSnapshot().contextStates?.find((state) => state.agentId === sized.id)?.usage;
    return {
      size,
      compactStarts: protocol().filter(
        (line) => line.method === "thread/compact/start" && line.threadId === sizedSession,
      ).length,
      usedTokens: usage?.usedTokens ?? null,
      autoCompactAt: usage?.autoCompactAt ?? null,
    };
  };
  const contextSizes = { modelLimit: await sizeCase(null), capped: await sizeCase(100_000) };
  compactionSize = null;
  Object.assign(report, { contextSizes });
  assert.equal(contextSizes.modelLimit.compactStarts, 0, "context size: 11% of the model limit started a compaction");
  assert.equal(contextSizes.modelLimit.autoCompactAt, 0.8, "context size: the model limit share");
  assert.ok(contextSizes.capped.compactStarts > 0, "context size: 110K of a 100K size started no compaction");
  assert.equal(contextSizes.capped.autoCompactAt, 0.1, "context size: the capped share");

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
