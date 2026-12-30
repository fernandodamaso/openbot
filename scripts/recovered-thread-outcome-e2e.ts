import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import {
  AGENT_PROVIDERS,
  type AgentEvent,
  type AgentTaskOutcome,
  type ConversationMessage,
  type QueueDeliveryStatus,
} from "@openbot/contracts/ipc";
import { isDynamicRecord } from "@openbot/contracts/runtime-values";
import { Effect } from "effect";
import type { AgentBrowserHost } from "../src/backend/agent/turn-lifecycle";

const out = resolve(import.meta.dirname, "../.openbot-build/recovered-thread-outcome-e2e");
const root = await mkdtemp(join(tmpdir(), "openbot-recovered-thread-"));
const home = join(root, "home");
const data = join(root, "data");
mkdirSync(home);
process.env.HOME = home;
process.env.CODEX_HOME = join(home, ".codex");
process.env.OPENBOT_CODEX_PATH = join(root, "codex");

const { AgentService } = await import("../src/backend/agent-service");
const { AgentStore } = await import("../src/backend/agent-store");
const { AgentThreadStore } = await import("../src/backend/agent-threads/agent-thread-store");
const { ConversationRuntime } = await import("../src/backend/agent/conversation-runtime");
const { HistoryTools } = await import("../src/backend/agent/history-tools");
const { runCauseEffect } = await import("../src/backend/effect-boundary");
const { MailboxStore } = await import("../src/backend/mailbox-store");
const { OpenBotDatabase } = await import("../src/backend/openbot-database");

writeFileSync(
  process.env.OPENBOT_CODEX_PATH,
  `#!/usr/bin/env node
if (process.argv.includes("--version")) {
  console.log("codex-cli 0.178.0");
  process.exit(0);
}
require("node:readline").createInterface({ input: process.stdin }).on("line", line => {
  const { id, method, params } = JSON.parse(line);
  if (id === undefined) return;
  const answers = {
    "account/read": { account: { type: "chatgpt", email: "test@example.com" } },
    "account/rateLimits/read": { rateLimits: { limitId: "codex", primary: null, secondary: null }, rateLimitsByLimitId: null },
    "model/list": { data: [{ model: "gpt-5.5", displayName: "GPT-5.5" }] },
    "plugin/list": { marketplaces: [] },
    "config/read": { config: { mcp_servers: {} }, layers: [] },
    "thread/turns/list": { data: [{ id: params?.threadId, status: params?.threadId === "completed" ? "completed" : "failed" }], nextCursor: null },
    "thread/items/list": { data: params?.threadId?.startsWith("starting:") ? [{
      turnId: params.turnId, item: { type: "userMessage", id: "prompt", clientId: params.threadId.slice("starting:".length), content: [] }
    }] : [], nextCursor: null }
  };
  console.log(JSON.stringify({ id, result: answers[method] ?? {} }));
});
`,
  { mode: 0o755 },
);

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

function open() {
  const database = new OpenBotDatabase(data);
  const store = new AgentStore(data, home, database);
  const mailbox = new MailboxStore(data, store.sharedRoot, database);
  return { database, store, mailbox, threads: new AgentThreadStore(database) };
}

function userMessage(id: string, turnId: string, status: QueueDeliveryStatus, createdAt: string): ConversationMessage {
  return {
    id,
    turnId,
    author: "user",
    source: "user",
    text: "Check work",
    createdAt,
    status: "completed",
    delivery: { id, status, position: null },
  };
}

async function seed() {
  const { database, store, mailbox, threads } = open();
  try {
    await runCauseEffect(store.initialize());
    await runCauseEffect(mailbox.initialize());
    const { id: agentId } = await runCauseEffect(
      store.createAgent({
        name: "Recovery",
        description: "",
        avatarSeed: "recovery",
        avatarHue: null,
        provider: "codex",
      }),
    );
    const main = store.ensureThreadIdNow(agentId);
    const cases = [];
    const expectedOutcomes = {
      failed: "failed",
      completed: "completed",
      interrupted: "interrupted",
      background: "completed",
      older: "completed",
      late: "completed",
      starting: "failed",
      waited: "failed",
      retried: "failed",
      unrecorded: "failed",
      superseded: "completed",
    } satisfies Record<string, AgentTaskOutcome>;
    for (const [turnId, expected] of Object.entries(expectedOutcomes)) {
      const { threadId, taskId } = threads.create({ agentId, title: turnId, origin: "user", titleSource: "auto" });
      threads.setOutcome(taskId, turnId === "completed" ? "failed" : "completed");
      const startLost = turnId === "starting" || turnId === "waited" || turnId === "retried";
      const missing = startLost || turnId === "unrecorded" || turnId === "superseded";
      const active = !missing && turnId !== "background" && turnId !== "older";
      const createdAt = new Date().toISOString();
      const message: ConversationMessage = {
        id: `${turnId}:plan`,
        turnId,
        author: "assistant",
        source: "assistant",
        text: "Check work",
        itemType: "plan",
        createdAt,
        status: active ? "streaming" : "failed",
      };
      if (turnId === "background") {
        message.itemType = "subagents";
        message.status = "completed";
        message.subagents = [
          {
            id: "child",
            title: "Work",
            agentType: null,
            prompt: null,
            status: "running",
            startedAt: createdAt,
            endedAt: null,
            steps: [],
            error: null,
            background: true,
          },
        ];
      }
      database.persistConversation(
        { agentId, threadId, revision: 0, activeTurnId: active ? turnId : null, messages: missing ? [] : [message] },
        "conversation.snapshot-updated",
      );
      const recordOtherTurn = () => {
        const otherTurnId = `${turnId}:recorded`;
        database.persistConversationChanges({
          agentId,
          threadId,
          activeTurnId: otherTurnId,
          changedMessages: [],
          eventType: "turn.started",
        });
        database.persistConversationChanges({
          agentId,
          threadId,
          activeTurnId: null,
          changedMessages: [],
          eventType: "turn.completed",
          detail: { turnId: otherTurnId, status: "completed" },
        });
      };
      if (turnId === "late" || turnId === "superseded" || turnId === "unrecorded") recordOtherTurn();
      if (turnId === "failed" || turnId === "completed" || turnId === "late" || missing) {
        const receipt = await runCauseEffect(
          mailbox.enqueue({ sender: { kind: "user" }, recipientAgentIds: [agentId], taskId, text: "Check work" }),
        );
        const delivery = receipt.deliveries[0];
        assert.ok(delivery);
        database.bindProviderSession({
          threadId,
          provider: "codex",
          externalSessionId: startLost ? `starting:${delivery.id}` : turnId,
          model: "gpt-5.5",
          effort: "high",
        });
        if (turnId === "waited") recordOtherTurn();
        if (turnId === "retried") {
          const takenAt = new Date(Date.now() - 1_000).toISOString();
          await runCauseEffect(mailbox.markStarting(delivery.id, { takenAt }));
          recordOtherTurn();
          await runCauseEffect(mailbox.markRunning(delivery.id, "retried:recorded", takenAt));
          await runCauseEffect(mailbox.markTerminal(delivery.id, "failed"));
          await runCauseEffect(mailbox.requeueFailed(delivery.id));
        }
        database.persistConversationChanges({
          agentId,
          threadId,
          activeTurnId: active ? turnId : null,
          changedMessages: [userMessage(delivery.id, turnId, "running", createdAt)],
          eventType: "conversation.snapshot-updated",
        });
        await runCauseEffect(mailbox.markStarting(delivery.id, { takenAt: new Date(Date.now() + 1).toISOString() }));
        if (!startLost) {
          const startedAt = new Date(Date.now() + (turnId === "superseded" ? -10_000 : 1)).toISOString();
          await runCauseEffect(mailbox.markRunning(delivery.id, turnId, startedAt));
        }
      }
      cases.push({ turnId, taskId, expected, updatedAt: threads.task(taskId)?.updatedAt });
    }
    return { agentId, main, cases };
  } finally {
    database.close();
  }
}

async function check() {
  const { agentId, main, cases } = await seed();
  const { database, store, mailbox, threads } = open();
  const service = new AgentService({
    store,
    mailbox,
    browser,
    preferredProvider: "codex",
    offProviders: AGENT_PROVIDERS.filter((p) => p !== "codex"),
  });
  let completions = 0;
  const published = new Map<string, AgentTaskOutcome | null>();
  service.on("event", (event) => {
    if (event.type === "thread-turn-completed") completions++;
    if (event.type === "agent-tasks-changed" && event.snapshot.agentId === agentId)
      for (const task of event.snapshot.tasks) published.set(task.id, task.outcome);
  });
  try {
    await runCauseEffect(service.initialize());
    const history = new HistoryTools({
      store,
      recentThreads: threads.recent.bind(threads),
      threadWork: (threadId) => {
        const task = service.listTasks(agentId).tasks.find((candidate) => candidate.threadId === threadId);
        return task
          ? { state: task.state, outcome: task.outcome, hold: task.hold, waitingAgentMessages: 0, openWork: null }
          : null;
      },
      redact: (text) => text,
      capturedSteps: () => Effect.succeed(null),
      pageText: () => Effect.succeed(null),
    });
    const outcomes = new Map<unknown, unknown>();
    let cursor: string | undefined;
    do {
      const result = await runCauseEffect(history.threads(agentId, main, { limit: 10, ...(cursor ? { cursor } : {}) }));
      const item = result.contentItems[0];
      assert.ok(item?.type === "inputText");
      const page = JSON.parse(item.text);
      assert.ok(isDynamicRecord(page) && Array.isArray(page.threads));
      for (const row of page.threads.filter(isDynamicRecord)) outcomes.set(row.taskId, row.outcome);
      cursor = typeof page.nextCursor === "string" ? page.nextCursor : undefined;
    } while (cursor);
    const tasks = service.listTasks(agentId).tasks;
    const checks = cases.map(({ turnId, taskId, expected, updatedAt }) => {
      const task = tasks.find((t) => t.id === taskId);
      const outcome = outcomes.get(taskId);
      assert.equal(outcome, expected, `${turnId} history`);
      assert.equal(task?.outcome, expected, `${turnId} task`);
      assert.equal(published.get(taskId), expected, `${turnId} published`);
      assert.equal(task?.state, "idle");
      assert.equal(task?.updatedAt, updatedAt);
      return { turnId, outcome };
    });
    const userMessages = cases.flatMap(({ turnId, taskId }) =>
      service
        .readTask(agentId, taskId)
        .messages.flatMap(({ delivery }) => (delivery ? [{ turnId, id: delivery.id, status: delivery.status }] : [])),
    );
    assert.ok(userMessages.length > 0);
    for (const { turnId, id, status } of userMessages) {
      assert.equal(status, mailbox.getDelivery(id)?.delivery.status, `${turnId} message status`);
      assert.ok(status === "completed" || status === "failed", `${turnId} message ended`);
    }
    assert.equal(completions, 0);
    assert.equal(mailbox.unresolvedDeliveries().length, 0);
    assert.equal(outcomes.get("main"), undefined);
    return { checks, completions, userMessages: userMessages.length };
  } finally {
    await runCauseEffect(service.stop());
    database.close();
  }
}

async function checkLongThread() {
  const { database, store, threads } = open();
  const events: AgentEvent[] = [];
  const conversation = new ConversationRuntime(
    store,
    (event) => events.push(event),
    () => store.list(),
  );
  try {
    await runCauseEffect(store.initialize());
    const agentId = store.list()[0]?.id;
    assert.ok(agentId);
    const { threadId } = threads.create({ agentId, title: "Long", origin: "user", titleSource: "auto" });
    conversation.registerTaskThread(agentId, threadId);
    const turns = 80;
    for (let turn = 0; turn < turns; turn += 1) {
      const turnId = `long-${turn}`;
      const createdAt = (offset: number) => new Date(Date.UTC(2026, 0, 1, 0, turn, offset)).toISOString();
      const snapshot = structuredClone(conversation.ensureSnapshot(agentId, threadId));
      snapshot.messages.push(
        userMessage(`${turnId}:user`, turnId, turn === 0 ? "running" : "completed", createdAt(0)),
        {
          id: `${turnId}:assistant`,
          turnId,
          author: "assistant",
          source: "assistant",
          text: "Done",
          itemType: "agentMessage",
          createdAt: createdAt(1),
          status: "completed",
        },
      );
      conversation.emitConversation(snapshot);
    }
    const saved = database.readConversation(agentId, threadId).messages.map(({ id }) => id);
    assert.equal(saved.length, turns * 2);
    const live = events.at(-1);
    assert.ok(live?.type === "conversation");
    const shown = {
      read: conversation.publishedWindow(conversation.ensureSnapshot(agentId, threadId)).messages,
      live: live.snapshot.messages,
    };
    for (const [name, messages] of Object.entries(shown)) {
      const ids = messages.map(({ id }) => id);
      assert.ok(ids.length >= 100, `${name} keeps the newest messages`);
      assert.deepEqual(ids, saved.slice(-ids.length), `${name} has no gap`);
    }
    return { read: shown.read.length, live: shown.live.length };
  } finally {
    conversation.dispose();
    database.close();
  }
}

try {
  const report = { ...(await check()), longThread: await checkLongThread() };
  mkdirSync(out, { recursive: true });
  const json = `${JSON.stringify(report, null, 2)}\n`;
  writeFileSync(join(out, "report.json"), json);
  process.stdout.write(json);
} finally {
  await rm(root, { recursive: true, force: true });
}
