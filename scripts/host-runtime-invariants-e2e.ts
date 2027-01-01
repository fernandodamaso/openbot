import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { chmodSync, mkdirSync, writeFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import {
  AGENT_PROVIDERS,
  type AgentEvent,
  CONVERSATION_SNAPSHOT_MESSAGE_LIMIT,
  type ConversationMessage,
  type ConversationSnapshot,
  type QueueDelivery,
} from "@openbot/contracts/ipc";
import { isDynamicRecord } from "@openbot/contracts/runtime-values";
import { Effect } from "effect";
import { AttachmentGateway } from "../src/backend/agent/attachment-gateway";
import {
  CONVERSATION_CACHE_BYTES_LIMIT,
  CONVERSATION_CACHE_TOTAL_BYTES_LIMIT,
  ConversationRuntime,
} from "../src/backend/agent/conversation-runtime";
import { conversationMessageDigest } from "../src/backend/agent/delivery-content";
import { moveAnnouncementsToSteps } from "../src/backend/agent/next-step-note";
import { ProviderAccountStore } from "../src/backend/agent/provider-account-store";
import { addReportToAnswer } from "../src/backend/agent/routine-report-check";
import { setChannelFolderSource } from "../src/backend/agent/workspace-sandbox";
import type { AgentClient, AgentProvider } from "../src/backend/agent-client";
import { AgentService } from "../src/backend/agent-service";
import { AgentStore } from "../src/backend/agent-store";
import { AgentThreadStore } from "../src/backend/agent-threads/agent-thread-store";
import { runCauseEffect } from "../src/backend/effect-boundary";
import type { HostMemory, HostMemoryLevel } from "../src/backend/host-memory";
import { MailboxStore } from "../src/backend/mailbox-store";
import { OpenBotDatabase } from "../src/backend/openbot-database";
import type { ResponseDecoder } from "../src/backend/protocol";
import { providerSync } from "../src/backend/provider-client-effects";
import { NO_PROVIDER_CREDENTIALS } from "../src/backend/provider-drivers";
import { DesktopMemory, freeMemoryPressure } from "../src/main/desktop-memory";
import { type E2eStep, makeStep } from "./e2e-report";
import type { AgentClientEvents } from "./provider-fakes/agent-stand-in";
import { idleAgentBrowser } from "./provider-fakes/host";
import { waitFor } from "./wait-for";

const ROOT = resolve(import.meta.dirname, "..");
const OUT = join(ROOT, ".openbot-build", "host-runtime-invariants-e2e");
const CUSTOM_MODEL = "bridge/deep";

interface OpenTurn {
  readonly provider: AgentProvider;
  readonly client: FakeProviderClient;
  readonly threadId: string;
  readonly turnId: string;
  readonly prompt: string;
}

class FakeProviderHub {
  readonly open = new Map<string, OpenTurn>();
  readonly startedByPrompt: OpenTurn[] = [];
  #threads = 0;
  #turns = 0;
  readonly #onTurnStart: (turn: OpenTurn) => void;

  constructor(onTurnStart: (turn: OpenTurn) => void = () => {}) {
    this.#onTurnStart = onTurnStart;
  }

  threadId(provider: AgentProvider): string {
    this.#threads += 1;
    return `${provider}-ext-thread-${this.#threads}`;
  }

  startTurn(client: FakeProviderClient, threadId: string, prompt: string): string {
    this.#turns += 1;
    const turnId = `${client.provider}-ext-turn-${this.#turns}`;
    const turn: OpenTurn = { provider: client.provider, client, threadId, turnId, prompt };
    this.open.set(`${threadId}/${turnId}`, turn);
    this.startedByPrompt.push(turn);
    setImmediate(() => {
      client.emit("notification", { method: "turn/started", params: { threadId, turn: { id: turnId } } });
      this.#onTurnStart(turn);
    });
    return turnId;
  }

  complete(turn: OpenTurn, text: string, withTool = false): void {
    this.open.delete(`${turn.threadId}/${turn.turnId}`);
    const { client, threadId, turnId } = turn;
    if (withTool) {
      const callId = `cmd-${turnId}`;
      client.emit("notification", {
        method: "item/started",
        params: {
          threadId,
          turnId,
          item: { id: callId, type: "commandExecution", command: "ls report.txt", status: "inProgress" },
        },
      });
      client.emit("notification", {
        method: "item/completed",
        params: {
          threadId,
          turnId,
          item: {
            id: callId,
            type: "commandExecution",
            command: "ls report.txt",
            status: "completed",
            exitCode: 0,
            aggregatedOutput: "report.txt\n",
          },
        },
      });
    }
    const itemId = `item-${turnId}`;
    client.emit("notification", {
      method: "item/started",
      params: { threadId, turnId, item: { id: itemId, type: "agentMessage", phase: "final_answer" } },
    });
    client.emit("notification", {
      method: "item/completed",
      params: {
        threadId,
        turnId,
        item: { type: "agentMessage", id: itemId, text, phase: "final_answer" },
      },
    });
    client.emit("notification", {
      method: "turn/completed",
      params: { threadId, turn: { id: turnId, status: "completed" } },
    });
  }
}

function promptText(params: unknown): string {
  if (!isDynamicRecord(params) || !Array.isArray(params.input)) return "";
  return params.input
    .map((part) => (isDynamicRecord(part) && typeof part.text === "string" ? part.text : ""))
    .join("\n");
}

class FakeProviderClient extends EventEmitter<AgentClientEvents> implements AgentClient {
  readonly provider: AgentProvider;
  readonly contextCompaction = "events" as const;
  readonly turnContext = true;
  readonly cliVersion: string;
  readonly imageInput = (): boolean => true;
  readonly #hub: FakeProviderHub;
  #running = false;

  constructor(provider: AgentProvider, cliVersion: string, hub: FakeProviderHub) {
    super();
    this.provider = provider;
    this.cliVersion = cliVersion;
    this.#hub = hub;
  }

  get running(): boolean {
    return this.#running;
  }

  start(): void {
    this.#running = true;
  }

  stop() {
    return Effect.sync(() => {
      this.#running = false;
    });
  }

  request<T>(method: string, params: unknown, decoder: ResponseDecoder<T>) {
    return providerSync(() => decoder(this.#answer(method, params)));
  }

  notify(): void {}

  respond(): void {}

  respondError(): void {}

  #answer(method: string, params: unknown): unknown {
    const input = isDynamicRecord(params) ? params : {};
    const threadId = typeof input.threadId === "string" ? input.threadId : "";
    switch (method) {
      case "initialize":
      case "config/batchWrite":
        return {};
      case "account/read":
        return { account: { type: "chatgpt", email: `${this.provider}@invariants.invalid` } };
      case "account/rateLimits/read":
        return { rateLimits: { limitId: this.provider, primary: null, secondary: null }, rateLimitsByLimitId: null };
      case "model/list":
        return {
          data: [
            {
              model:
                this.provider === "claude"
                  ? "claude-sonnet-5-5"
                  : this.provider === "acp"
                    ? CUSTOM_MODEL
                    : "gpt-6.3-astra",
              displayName:
                this.provider === "claude" ? "Claude Sonnet" : this.provider === "acp" ? "Bridge Deep" : "GPT Astra",
            },
          ],
        };
      case "plugin/list":
        return { marketplaces: [] };
      case "config/read":
        return {
          config: { mcp_servers: {} },
          layers: [
            {
              name: { type: "user", file: "/fake/config.toml", profile: null },
              version: "1",
              config: { mcp_servers: {} },
            },
          ],
        };
      case "thread/start":
        return { thread: { id: this.#hub.threadId(this.provider), turns: [] } };
      case "thread/resume":
      case "thread/read":
        return { thread: { id: threadId, turns: [] } };
      case "thread/unsubscribe":
        return { status: "Unsubscribed" };
      case "thread/turns/list":
      case "thread/items/list":
        return { data: [], nextCursor: null };
      case "turn/start":
        return {
          turn: { id: this.#hub.startTurn(this, threadId, promptText(params)), status: "inProgress", items: [] },
        };
      case "turn/interrupt": {
        const turnId = typeof input.turnId === "string" ? input.turnId : "";
        this.#hub.open.delete(`${threadId}/${turnId}`);
        setImmediate(() =>
          this.emit("notification", {
            method: "turn/completed",
            params: { threadId, turn: { id: turnId, status: "interrupted" } },
          }),
        );
        return {};
      }
      default:
        return {};
    }
  }
}

function writeFakeCli(path: string, versionLine: string): void {
  writeFileSync(path, `#!/bin/sh\necho "${versionLine}"\n`);
  chmodSync(path, 0o755);
}

async function withFakeEnv<T>(run: (env: { dir: string; codex: string; claude: string }) => Promise<T>): Promise<T> {
  const dir = await mkdtemp(join(tmpdir(), "openbot-host-invariants-"));
  const previous = {
    HOME: process.env.HOME,
    CODEX_HOME: process.env.CODEX_HOME,
    OPENBOT_CODEX_PATH: process.env.OPENBOT_CODEX_PATH,
    OPENBOT_CLAUDE_PATH: process.env.OPENBOT_CLAUDE_PATH,
    OPENBOT_LOG_LEVEL: process.env.OPENBOT_LOG_LEVEL,
  };
  const home = join(dir, "home");
  mkdirSync(home, { recursive: true });
  const codex = join(dir, "codex");
  const claude = join(dir, "claude");
  writeFakeCli(codex, "codex-cli 0.160.1");
  writeFakeCli(claude, "2.1.304 (Claude Code)");
  process.env.HOME = home;
  process.env.CODEX_HOME = join(home, ".codex");
  process.env.OPENBOT_CODEX_PATH = codex;
  process.env.OPENBOT_CLAUDE_PATH = claude;
  process.env.OPENBOT_LOG_LEVEL = "error";
  try {
    return await run({ dir, codex, claude });
  } finally {
    setChannelFolderSource(() => []);
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    await rm(dir, { recursive: true, force: true });
  }
}

async function testDoneBeforeCheckTraceAndAttachments(): Promise<void> {
  await withFakeEnv(async ({ dir }) => {
    const userData = join(dir, "u");
    const home = join(dir, "home");
    const database = new OpenBotDatabase(userData);
    const store = new AgentStore(userData, home, database);
    const mailbox = new MailboxStore(userData, store.sharedRoot, database);
    const accounts = new ProviderAccountStore(join(userData, "accounts.json"), join(userData, "accounts"));
    await runCauseEffect(store.initialize());
    await runCauseEffect(mailbox.initialize());
    await runCauseEffect(accounts.load());
    const finishChecks: OpenTurn[] = [];
    let reportPath = "";
    const hub = new FakeProviderHub((turn) => {
      if (turn.prompt.includes('"verdict"')) {
        finishChecks.push(turn);
        setTimeout(() => hub.complete(turn, '{"verdict":"done"}'), 25);
        return;
      }
      setImmediate(() => hub.complete(turn, `Saved the output in \`${reportPath}\`.`, true));
    });
    const service = new AgentService({
      store,
      mailbox,
      browser: idleAgentBrowser,
      providerAccounts: accounts,
      preferredProvider: "codex",
      offProviders: AGENT_PROVIDERS.filter((provider) => provider !== "codex"),
      credentials: { ...NO_PROVIDER_CREDENTIALS },
      finishCheck: true,
      clientFactory: (provider) => new FakeProviderClient(provider, "0.160.1", hub),
    });
    const emitted: ConversationSnapshot[] = [];
    service.on("event", (event: AgentEvent) => {
      if (event.type === "conversation") emitted.push(event.snapshot);
    });
    try {
      await runCauseEffect(service.initialize());
      const agent = await runCauseEffect(
        store.createAgent({
          name: "Reporter",
          description: "Writes files",
          avatarSeed: "reporter",
          avatarHue: null,
        }),
      );
      await runCauseEffect(
        store.updateAgent({
          agentId: agent.id,
          provider: "codex",
          model: "gpt-6.3-astra",
          reasoningEffort: "medium",
          autoContinue: true,
        }),
      );
      reportPath = join(agent.workspacePath, "report.txt");
      writeFileSync(reportPath, "Quarterly numbers\n");
      await runCauseEffect(service.sendMessage({ agentId: agent.id, text: "Create report.txt and check it." }));
      await waitFor(
        "doneBeforeCheck turn persists both trace and attachment",
        async () => {
          const latest = await runCauseEffect(service.readConversation(agent.id));
          const answer = latest.messages.findLast((message) => message.author === "assistant");
          return (
            finishChecks.length > 0 &&
            latest.activeTurnId === null &&
            Boolean(answer?.trace) &&
            Boolean(answer?.attachments?.some((attachment) => attachment.name === "report.txt"))
          );
        },
        15_000,
      );
      const storedAgent = store.get(agent.id);
      assert.ok(storedAgent?.threadId, "agent has threadId");
      const persisted = database.readLatestConversation(agent.id, storedAgent.threadId);
      const persistedAnswer = persisted.messages.findLast((message) => message.author === "assistant");
      assert.ok(persistedAnswer, "persisted answer exists");
      assert.ok(persistedAnswer.trace, "persisted answer keeps trace");
      assert.equal(
        persistedAnswer.attachments?.some((attachment) => attachment.name === "report.txt"),
        true,
        "persisted answer keeps report.txt attachment",
      );
      const doneBeforeCheckEvent = emitted.find((snapshot) => {
        if (snapshot.agentId !== agent.id) return false;
        const answer = snapshot.messages.find((message) => message.id === persistedAnswer.id);
        return Boolean(answer?.trace) && answer?.attachments === undefined;
      });
      assert.ok(doneBeforeCheckEvent, "captured doneBeforeCheck snapshot before attachAnswerFiles");
      const earlierAnswer = doneBeforeCheckEvent.messages.find((message) => message.id === persistedAnswer.id);
      assert.equal(
        earlierAnswer?.attachments,
        undefined,
        "prior doneBeforeCheck published snapshot was not mutated in place when attachments were added",
      );
    } finally {
      await runCauseEffect(service.stop()).catch(() => undefined);
      database.close();
    }
  });
}

async function testCowCompletedMessageMutations(): Promise<void> {
  await withFakeEnv(async ({ dir }) => {
    const userData = join(dir, "u");
    const home = join(dir, "home");
    const database = new OpenBotDatabase(userData);
    const store = new AgentStore(userData, home, database);
    const mailbox = new MailboxStore(userData, store.sharedRoot, database);
    const published: ConversationSnapshot[] = [];
    const conversation = new ConversationRuntime(
      store,
      (event) => {
        if (event.type === "conversation") published.push(event.snapshot);
      },
      () => store.list(),
      (agentId) => store.get(agentId),
    );
    try {
      await runCauseEffect(store.initialize());
      await runCauseEffect(mailbox.initialize());
      const agent = await runCauseEffect(
        store.createAgent({ name: "CoW", description: "Checks CoW", avatarSeed: "cow", avatarHue: null }),
      );
      const threadId = store.ensureThreadIdNow(agent.id);
      const now = Date.UTC(2026, 5, 1, 12, 0, 0);
      const announcement: ConversationMessage = {
        id: "turn-1:assistant",
        turnId: "turn-1",
        author: "assistant",
        text: "Let me check that file next.",
        createdAt: new Date(now).toISOString(),
        status: "completed",
        itemType: "final_answer",
      };
      const reportNote: ConversationMessage = {
        id: "assistant:turn-2:note-1",
        turnId: "turn-2",
        author: "assistant",
        text: "Full report body with all details.",
        createdAt: new Date(now + 1000).toISOString(),
        status: "completed",
        itemType: "commentary",
      };
      const shortAnswer: ConversationMessage = {
        id: "assistant:turn-2:answer-1",
        turnId: "turn-2",
        author: "assistant",
        text: "See above (`notes.txt`).",
        createdAt: new Date(now + 2000).toISOString(),
        status: "completed",
        itemType: "final_answer",
      };
      const snapshot: ConversationSnapshot = {
        agentId: agent.id,
        threadId,
        activeTurnId: null,
        revision: 0,
        messages: [announcement, reportNote, shortAnswer],
      };
      conversation.emitConversation(snapshot, "e2e.seed", {});
      const beforeAnnounce = published.at(-1);
      assert.ok(beforeAnnounce, "seed snapshot published");

      moveAnnouncementsToSteps(snapshot.messages, ["turn-1"], "codex");
      conversation.emitConversation(snapshot, "e2e.move-announcements", {});
      assert.equal(
        beforeAnnounce.messages.find((message) => message.id === announcement.id)?.itemType,
        "final_answer",
        "moveAnnouncementsToSteps did not mutate prior published snapshot",
      );
      assert.equal(
        snapshot.messages.find((message) => message.id === announcement.id)?.itemType,
        "commentary",
        "moveAnnouncementsToSteps updated live snapshot",
      );

      const beforeReport = published.at(-1);
      assert.ok(beforeReport, "pre-report snapshot published");
      const merged = addReportToAnswer(snapshot.messages, shortAnswer.id, new Set([reportNote.id]));
      assert.equal(merged, true, "addReportToAnswer merged report");
      conversation.emitConversation(snapshot, "routine.report-added", {});
      assert.equal(
        beforeReport.messages.find((message) => message.id === shortAnswer.id)?.text,
        "See above (`notes.txt`).",
        "addReportToAnswer did not mutate prior published snapshot",
      );
      assert.ok(
        snapshot.messages
          .find((message) => message.id === shortAnswer.id)
          ?.text.includes("Full report body with all details."),
        "addReportToAnswer updated live snapshot",
      );

      writeFileSync(join(agent.workspacePath, "notes.txt"), "Attached notes\n");
      const attachments = new AttachmentGateway({
        conversation,
        mailbox,
        sharedRoot: store.sharedRoot,
        hooks: { emit: () => {}, emitError: () => {} },
      });
      const beforeAttach = published.at(-1);
      assert.ok(beforeAttach, "pre-attach snapshot published");
      const detachedAnswer: ConversationMessage = { ...shortAnswer };
      await runCauseEffect(attachments.attachAnswerFiles(agent.id, snapshot, detachedAnswer, ["notes.txt"]));
      conversation.publishConversation(snapshot);
      assert.equal(
        beforeAttach.messages.find((message) => message.id === shortAnswer.id)?.attachments,
        undefined,
        "attachAnswerFiles did not mutate prior published snapshot",
      );
      assert.equal(
        snapshot.messages
          .find((message) => message.id === shortAnswer.id)
          ?.attachments?.some((file) => file.name === "notes.txt"),
        true,
        "attachAnswerFiles replaced message by id even when given a detached answer object",
      );
      const persistedAfterAttach = database.readLatestConversation(agent.id, threadId);
      assert.equal(
        persistedAfterAttach.messages
          .find((message) => message.id === shortAnswer.id)
          ?.attachments?.some((file) => file.name === "notes.txt"),
        true,
        "attachAnswerFiles persisted attachments to SQLite",
      );
    } finally {
      conversation.dispose();
      database.close();
    }
  });

  await withFakeEnv(async ({ dir }) => {
    const userData = join(dir, "u-stop");
    const home = join(dir, "home");
    const database = new OpenBotDatabase(userData);
    const store = new AgentStore(userData, home, database);
    const mailbox = new MailboxStore(userData, store.sharedRoot, database);
    const accounts = new ProviderAccountStore(join(userData, "accounts.json"), join(userData, "accounts"));
    await runCauseEffect(store.initialize());
    await runCauseEffect(mailbox.initialize());
    await runCauseEffect(accounts.load());
    const hub = new FakeProviderHub();
    const service = new AgentService({
      store,
      mailbox,
      browser: idleAgentBrowser,
      providerAccounts: accounts,
      preferredProvider: "codex",
      offProviders: AGENT_PROVIDERS.filter((provider) => provider !== "codex"),
      credentials: { ...NO_PROVIDER_CREDENTIALS },
      hostTurnLimits: { turnLimit: () => 1, agentTaskLimit: () => 3 },
      clientFactory: (provider) => new FakeProviderClient(provider, "0.160.1", hub),
    });
    const taskSnapshots: ConversationSnapshot[] = [];
    service.on("event", (event: AgentEvent) => {
      if (event.type === "agent-task-conversation") taskSnapshots.push(event.snapshot);
    });
    try {
      await runCauseEffect(service.initialize());
      const blocker = await runCauseEffect(
        store.createAgent({ name: "Blocker", description: "Holds slot", avatarSeed: "blk", avatarHue: null }),
      );
      await runCauseEffect(store.updateAgent({ agentId: blocker.id, provider: "codex", model: "gpt-6.3-astra" }));
      const worker = await runCauseEffect(
        store.createAgent({ name: "Worker", description: "Task stop CoW", avatarSeed: "wrk", avatarHue: null }),
      );
      await runCauseEffect(store.updateAgent({ agentId: worker.id, provider: "codex", model: "gpt-6.3-astra" }));
      await runCauseEffect(service.sendMessage({ agentId: blocker.id, text: "Hold the single slot" }));
      await waitFor("blocker holds slot", () => hub.startedByPrompt.length === 1, 10_000);

      const threads = new AgentThreadStore(database);
      const taskRecord = threads.create({
        agentId: worker.id,
        origin: "user",
        title: "Stopped task",
        titleSource: "auto",
      });
      const receipt = await runCauseEffect(
        service.sendMessage(
          {
            agentId: worker.id,
            taskId: taskRecord.taskId,
            text: "Queued for stopped task",
          },
          { id: "member-1", name: "Alice" },
        ),
      );
      const deliveryId = receipt.deliveries[0]?.id;
      assert.ok(deliveryId, "task delivery created");
      await runCauseEffect(service.stopTask({ agentId: worker.id, taskId: taskRecord.taskId }));
      const snapshotsWithDelivery = taskSnapshots.filter((snapshot) =>
        snapshot.messages.some((message) => message.id === deliveryId),
      );
      assert.ok(snapshotsWithDelivery.length >= 2, "keepStoppedMessages published before and after senderMember");
      const firstPublished = snapshotsWithDelivery[0]?.messages.find((message) => message.id === deliveryId);
      const lastPublished = snapshotsWithDelivery.at(-1)?.messages.find((message) => message.id === deliveryId);
      assert.equal(
        firstPublished?.senderMember,
        undefined,
        "keepStoppedMessages did not mutate prior published snapshot in place",
      );
      assert.equal(lastPublished?.senderMember?.name, "Alice", "keepStoppedMessages set senderMember on new snapshot");
    } finally {
      await runCauseEffect(service.stop()).catch(() => undefined);
      database.close();
    }
  });
}

async function testProviderHoldWaiterStarvation(): Promise<void> {
  await withFakeEnv(async ({ dir }) => {
    const userData = join(dir, "u");
    const home = join(dir, "home");
    const database = new OpenBotDatabase(userData);
    const store = new AgentStore(userData, home, database);
    const mailbox = new MailboxStore(userData, store.sharedRoot, database);
    const accounts = new ProviderAccountStore(join(userData, "accounts.json"), join(userData, "accounts"));
    await runCauseEffect(store.initialize());
    await runCauseEffect(mailbox.initialize());
    await runCauseEffect(accounts.load());
    const hub = new FakeProviderHub();
    const service = new AgentService({
      store,
      mailbox,
      browser: idleAgentBrowser,
      providerAccounts: accounts,
      preferredProvider: "codex",
      offProviders: AGENT_PROVIDERS.filter((provider) => provider !== "codex" && provider !== "claude"),
      credentials: { ...NO_PROVIDER_CREDENTIALS },
      hostTurnLimits: { turnLimit: () => 2, agentTaskLimit: () => 3 },
      clientFactory: (provider) => new FakeProviderClient(provider, provider === "claude" ? "2.1.304" : "0.160.1", hub),
    });
    try {
      await runCauseEffect(service.initialize());
      const blockerClaude = await runCauseEffect(
        store.createAgent({ name: "Blocker Claude", description: "Holds slot 1", avatarSeed: "bc", avatarHue: null }),
      );
      await runCauseEffect(
        store.updateAgent({ agentId: blockerClaude.id, provider: "claude", model: "claude-sonnet-5-5" }),
      );
      const blockerCodex = await runCauseEffect(
        store.createAgent({ name: "Blocker Codex", description: "Holds slot 2", avatarSeed: "bx", avatarHue: null }),
      );
      await runCauseEffect(store.updateAgent({ agentId: blockerCodex.id, provider: "codex", model: "gpt-6.3-astra" }));
      const waiterClaude = await runCauseEffect(
        store.createAgent({ name: "Waiter 1", description: "Held by CLI replace", avatarSeed: "w1", avatarHue: null }),
      );
      await runCauseEffect(
        store.updateAgent({ agentId: waiterClaude.id, provider: "claude", model: "claude-sonnet-5-5" }),
      );
      const waiterCodex = await runCauseEffect(
        store.createAgent({ name: "Waiter 2", description: "Ready behind W1", avatarSeed: "w2", avatarHue: null }),
      );
      await runCauseEffect(store.updateAgent({ agentId: waiterCodex.id, provider: "codex", model: "gpt-6.3-astra" }));

      await runCauseEffect(service.sendMessage({ agentId: blockerClaude.id, text: "Hold claude slot" }));
      await runCauseEffect(service.sendMessage({ agentId: blockerCodex.id, text: "Hold codex slot" }));
      await waitFor("both blockers occupy the 2 slots", () => hub.startedByPrompt.length === 2, 10_000);

      await runCauseEffect(service.sendMessage({ agentId: waiterClaude.id, text: "WAIT-CLAUDE-OLDER" }));
      await new Promise((done) => setTimeout(done, 10));
      await runCauseEffect(service.sendMessage({ agentId: waiterCodex.id, text: "WAIT-CODEX-NEWER" }));

      await runCauseEffect(service.restartProvider("claude"));
      const codexBlockerTurn = hub.startedByPrompt.find((turn) => turn.provider === "codex");
      assert.ok(codexBlockerTurn, "codex blocker turn exists");
      hub.complete(codexBlockerTurn, "Done blocking");

      await waitFor(
        "waiterCodex starts when slot frees despite older waiterClaude holding provider-cli-replaced",
        () => hub.startedByPrompt.some((turn) => turn.prompt.includes("WAIT-CODEX-NEWER")),
        10_000,
      );
      assert.equal(
        hub.startedByPrompt.some((turn) => turn.prompt.includes("WAIT-CLAUDE-OLDER")),
        false,
        "waiterClaude stayed held while claude restarts when idle",
      );
    } finally {
      await runCauseEffect(service.stop()).catch(() => undefined);
      database.close();
    }
  });
}

async function testOneTurnMultiLaneWaiterStarvation(): Promise<void> {
  await withFakeEnv(async ({ dir, codex }) => {
    const userData = join(dir, "u");
    const home = join(dir, "home");
    const database = new OpenBotDatabase(userData);
    const store = new AgentStore(userData, home, database);
    const mailbox = new MailboxStore(userData, store.sharedRoot, database);
    const accounts = new ProviderAccountStore(join(userData, "accounts.json"), join(userData, "accounts"));
    await runCauseEffect(store.initialize());
    await runCauseEffect(mailbox.initialize());
    await runCauseEffect(accounts.load());
    const hub = new FakeProviderHub();
    let limit = 2;
    const service = new AgentService({
      store,
      mailbox,
      browser: idleAgentBrowser,
      providerAccounts: accounts,
      preferredProvider: "codex",
      offProviders: AGENT_PROVIDERS.filter((provider) => provider !== "codex" && provider !== "acp"),
      credentials: {
        ...NO_PROVIDER_CREDENTIALS,
        customAgents: () => [{ id: "bridge", name: "Bridge", command: codex, args: [], env: [], usagePrompt: null }],
      },
      hostTurnLimits: { turnLimit: () => limit, agentTaskLimit: () => 3 },
      clientFactory: (provider) => new FakeProviderClient(provider, "0.160.1", hub),
    });
    try {
      await runCauseEffect(service.initialize());
      await waitFor(
        "custom acp model is listed",
        () => service.listModels().some((model) => model.provider === "acp" && model.id === CUSTOM_MODEL),
        10_000,
      );
      const blocker1 = await runCauseEffect(
        store.createAgent({ name: "Blocker 1", description: "Slot 1", avatarSeed: "b1", avatarHue: null }),
      );
      await runCauseEffect(store.updateAgent({ agentId: blocker1.id, provider: "codex", model: "gpt-6.3-astra" }));
      const blocker2 = await runCauseEffect(
        store.createAgent({ name: "Blocker 2", description: "Slot 2", avatarSeed: "b2", avatarHue: null }),
      );
      await runCauseEffect(store.updateAgent({ agentId: blocker2.id, provider: "codex", model: "gpt-6.3-astra" }));
      const agentA = await runCauseEffect(
        store.createAgent({ name: "Agent A", description: "One turn at a time", avatarSeed: "aa", avatarHue: null }),
      );
      await runCauseEffect(store.updateAgent({ agentId: agentA.id, provider: "acp", model: CUSTOM_MODEL }));
      const agentB = await runCauseEffect(
        store.createAgent({ name: "Agent B", description: "Waiter behind A", avatarSeed: "ab", avatarHue: null }),
      );
      await runCauseEffect(store.updateAgent({ agentId: agentB.id, provider: "codex", model: "gpt-6.3-astra" }));

      const threads = new AgentThreadStore(database);
      const task1 = threads.create({ agentId: agentA.id, origin: "user", title: "Task 1", titleSource: "auto" });

      await runCauseEffect(service.sendMessage({ agentId: blocker1.id, text: "HOLD-SLOT-1" }));
      await runCauseEffect(service.sendMessage({ agentId: blocker2.id, text: "HOLD-SLOT-2" }));
      await waitFor("both blockers occupy slots", () => hub.startedByPrompt.length === 2, 10_000);

      await runCauseEffect(service.sendMessage({ agentId: agentA.id, text: "WAIT-A-MAIN" }));
      await new Promise((done) => setTimeout(done, 10));
      await runCauseEffect(service.sendMessage({ agentId: agentA.id, taskId: task1.taskId, text: "WAIT-A-TASK" }));
      await new Promise((done) => setTimeout(done, 10));
      await runCauseEffect(service.sendMessage({ agentId: agentB.id, text: "WAIT-B-MAIN" }));

      limit = 4;
      service.turnLimitsChanged();

      await waitFor(
        "agentB:main starts after agentA:task1 hits one-turn hold instead of starving",
        () =>
          hub.startedByPrompt.some((turn) => turn.prompt.includes("WAIT-A-MAIN")) &&
          hub.startedByPrompt.some((turn) => turn.prompt.includes("WAIT-B-MAIN")),
        10_000,
      );
      assert.equal(
        hub.startedByPrompt.some((turn) => turn.prompt.includes("WAIT-A-TASK")),
        false,
        "agentA:task1 stayed held under one-turn while agentA:main runs",
      );
    } finally {
      await runCauseEffect(service.stop()).catch(() => undefined);
      database.close();
    }
  });
}

async function testCachedSnapshotCompletedToActiveTransition(): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), "openbot-cache-active-transition-"));
  const userData = join(dir, "u");
  const home = join(dir, "home");
  const database = new OpenBotDatabase(userData);
  const store = new AgentStore(userData, home, database);
  const conversation = new ConversationRuntime(
    store,
    () => {},
    () => store.list(),
    (agentId) => store.get(agentId),
  );
  try {
    await runCauseEffect(store.initialize());
    const activeAgent = await runCauseEffect(
      store.createAgent({ name: "Active", description: "Transitions message", avatarSeed: "act", avatarHue: null }),
    );
    const activeThreadId = store.ensureThreadIdNow(activeAgent.id);
    const baseMs = Date.UTC(2026, 5, 1, 10, 0, 0);
    const largePayload = "L".repeat(5 * 1024 * 1024);
    const queuedDelivery: Pick<QueueDelivery, "id" | "status" | "position"> = {
      id: "queued-old",
      status: "queued",
      position: 1,
    };
    const oldCompleted: ConversationMessage = {
      id: "queued-old",
      author: "user",
      source: "user",
      text: largePayload,
      createdAt: new Date(baseMs).toISOString(),
      status: "completed",
      delivery: queuedDelivery,
    };
    const newerCompleted: ConversationMessage[] = Array.from(
      { length: CONVERSATION_SNAPSHOT_MESSAGE_LIMIT + 5 },
      (_, index) => ({
        id: `newer-${index}`,
        turnId: `turn-${index}`,
        author: "assistant",
        text: `msg ${index}`,
        createdAt: new Date(baseMs + 1000 + index).toISOString(),
        status: "completed",
      }),
    );
    const liveStreaming: ConversationMessage = {
      id: "live-streaming",
      turnId: "turn-live",
      author: "assistant",
      text: "Working...",
      createdAt: new Date(baseMs + 100_000).toISOString(),
      status: "streaming",
    };
    const snapshot: ConversationSnapshot = {
      agentId: activeAgent.id,
      threadId: activeThreadId,
      activeTurnId: "turn-live",
      revision: 0,
      messages: [oldCompleted, ...newerCompleted, liveStreaming],
    };
    conversation.emitConversation(snapshot, "e2e.seed-active", {});
    const live = conversation.loadedSnapshot(activeAgent.id);
    assert.ok(live, "live snapshot is cached");
    assert.equal(
      conversation.publishedWindow(live).messages.some((message) => message.id === oldCompleted.id),
      false,
      "old completed queued message starts outside the published window",
    );

    const oldIndex = live.messages.findIndex((message) => message.id === oldCompleted.id);
    assert.notEqual(oldIndex, -1);
    live.messages[oldIndex] = {
      ...oldCompleted,
      turnId: "turn-live",
      delivery: { id: "queued-old", status: "running", position: null },
    };
    conversation.emitConversation(live, "e2e.steered-into-active-turn", {});
    assert.equal(
      conversation.publishedWindow(live).messages.some((message) => message.id === oldCompleted.id),
      true,
      "transitioned active message is included in publishedWindow",
    );

    const idlePayload = "I".repeat(Math.min(7 * 1024 * 1024, CONVERSATION_CACHE_BYTES_LIMIT - 256 * 1024));
    const idleCount = Math.floor((CONVERSATION_CACHE_TOTAL_BYTES_LIMIT - 1024 * 1024) / idlePayload.length);
    assert.ok(idleCount >= 8, "idle count leaves < 5 MB headroom under total cache budget");
    const idleAgentIds: string[] = [];
    for (let index = 0; index < idleCount; index += 1) {
      const idle = await runCauseEffect(
        store.createAgent({
          name: `Idle ${index}`,
          description: "Fills cache budget",
          avatarSeed: `idle-${index}`,
          avatarHue: null,
        }),
      );
      const idleThreadId = store.ensureThreadIdNow(idle.id);
      idleAgentIds.push(idle.id);
      conversation.emitConversation(
        {
          agentId: idle.id,
          threadId: idleThreadId,
          activeTurnId: null,
          revision: 0,
          messages: [
            {
              id: `idle-msg-${index}`,
              author: "assistant",
              text: idlePayload,
              createdAt: new Date(baseMs + 200_000 + index).toISOString(),
              status: "completed",
            },
          ],
        },
        "e2e.idle-fill",
        {},
      );
    }
    const firstIdleId = idleAgentIds[0];
    assert.ok(firstIdleId);
    assert.equal(
      conversation.loadedSnapshot(firstIdleId),
      undefined,
      "active message bytes count toward total cache budget so idle snapshots evict instead of bypassing the limit",
    );

    const streamingGrowth = "S".repeat(CONVERSATION_CACHE_BYTES_LIMIT);
    const liveIndex = live.messages.findIndex((message) => message.id === liveStreaming.id);
    assert.notEqual(liveIndex, -1);
    live.messages[liveIndex] = { ...liveStreaming, text: streamingGrowth };
    conversation.emitConversation(live, "e2e.streaming-growth", {});
    const afterGrowth = conversation.loadedSnapshot(activeAgent.id);
    assert.ok(afterGrowth, "active snapshot remains loaded after streaming growth");
    assert.ok(
      afterGrowth.messages.length < snapshot.messages.length,
      "huge streaming message trims completed messages to respect CONVERSATION_CACHE_BYTES_LIMIT",
    );
    assert.ok(
      afterGrowth.messages.some((message) => message.id === liveStreaming.id),
      "active streaming message stays retained after completed messages trim",
    );
  } finally {
    conversation.dispose();
    database.close();
    await rm(dir, { recursive: true, force: true });
  }
}

async function testSlotWaiterRegistersMemoryHold(): Promise<void> {
  await withFakeEnv(async ({ dir }) => {
    const userData = join(dir, "u-mem");
    const home = join(dir, "home");
    const database = new OpenBotDatabase(userData);
    const store = new AgentStore(userData, home, database);
    const mailbox = new MailboxStore(userData, store.sharedRoot, database);
    const accounts = new ProviderAccountStore(join(userData, "accounts.json"), join(userData, "accounts"));
    await runCauseEffect(store.initialize());
    await runCauseEffect(mailbox.initialize());
    await runCauseEffect(accounts.load());
    const hub = new FakeProviderHub();
    let memoryLevel: HostMemoryLevel = "ok";
    const listeners = new Set<() => void>();
    const fakeMemory: HostMemory = {
      host: "computer",
      level: () => memoryLevel,
      recentShortage: () => memoryLevel !== "ok",
      turnLimit: () => 1,
      reserveTurn: () => () => {},
      subscribe: (listener) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    };
    const triggerMemory = (next: HostMemoryLevel) => {
      memoryLevel = next;
      for (const listener of listeners) listener();
    };
    const service = new AgentService({
      store,
      mailbox,
      browser: idleAgentBrowser,
      providerAccounts: accounts,
      preferredProvider: "codex",
      offProviders: AGENT_PROVIDERS.filter((provider) => provider !== "codex"),
      credentials: { ...NO_PROVIDER_CREDENTIALS },
      hostMemory: fakeMemory,
      clientFactory: (provider) => new FakeProviderClient(provider, "0.160.1", hub),
    });
    const lowMemoryAgents: string[] = [];
    service.on("event", (event: AgentEvent) => {
      if (event.type === "error" && event.code === "host_memory_low" && event.agentId)
        lowMemoryAgents.push(event.agentId);
    });
    try {
      await runCauseEffect(service.initialize());
      const blocker = await runCauseEffect(
        store.createAgent({ name: "Blocker", description: "Holds slot", avatarSeed: "mb", avatarHue: null }),
      );
      await runCauseEffect(store.updateAgent({ agentId: blocker.id, provider: "codex", model: "gpt-6.3-astra" }));
      const waiter = await runCauseEffect(
        store.createAgent({ name: "Waiter", description: "Slot waiter", avatarSeed: "mw", avatarHue: null }),
      );
      await runCauseEffect(store.updateAgent({ agentId: waiter.id, provider: "codex", model: "gpt-6.3-astra" }));

      await runCauseEffect(service.sendMessage({ agentId: blocker.id, text: "HOLD-SINGLE-SLOT" }));
      await waitFor("blocker starts first turn", () => hub.startedByPrompt.length === 1, 10_000);

      await runCauseEffect(service.sendMessage({ agentId: waiter.id, text: "WAIT-ON-SLOT" }));
      await new Promise((done) => setTimeout(done, 50));
      assert.equal(hub.startedByPrompt.length, 1, "waiter waits on the single slot");

      triggerMemory("low");
      await waitFor("slot waiter emits host_memory_low", () => lowMemoryAgents.includes(waiter.id), 5_000);

      const blockerTurn = hub.startedByPrompt[0];
      assert.ok(blockerTurn);
      hub.complete(blockerTurn, "Blocker done");
      await new Promise((done) => setTimeout(done, 50));
      assert.equal(hub.startedByPrompt.length, 1, "waiter stays held while memory is low");

      triggerMemory("ok");
      await waitFor(
        "waiter wakes via MemoryHold scheduleAll when memory recovers",
        () => hub.startedByPrompt.some((turn) => turn.prompt.includes("WAIT-ON-SLOT")),
        10_000,
      );
      const waiterTurn = hub.startedByPrompt.find((turn) => turn.prompt.includes("WAIT-ON-SLOT"));
      assert.ok(waiterTurn);
      hub.complete(waiterTurn, "Waiter done");
    } finally {
      await runCauseEffect(service.stop()).catch(() => undefined);
      database.close();
    }
  });
}

async function testDesktopPacesAgentStarts(): Promise<void> {
  await withFakeEnv(async ({ dir }) => {
    const GIB = 1024 ** 3;
    const MIB = 1024 ** 2;
    const NORMAL = 1;
    const MAC_WARNING = 2;
    const userData = join(dir, "u-pace");
    const database = new OpenBotDatabase(userData);
    const store = new AgentStore(userData, join(dir, "home"), database);
    const mailbox = new MailboxStore(userData, store.sharedRoot, database);
    const accounts = new ProviderAccountStore(join(userData, "accounts.json"), join(userData, "accounts"));
    await runCauseEffect(store.initialize());
    await runCauseEffect(mailbox.initialize());
    await runCauseEffect(accounts.load());
    const hub = new FakeProviderHub();
    let pressure: number | null = NORMAL;
    let clock = 0;
    let chosen: number | "unlimited" | null = null;
    const memoryErrors: string[] = [];
    const memoryOf = (totalBytes: number) =>
      new DesktopMemory({
        onError: (message) => memoryErrors.push(message),
        readPressure: Effect.suspend(() =>
          pressure === null ? Effect.fail(new Error("No reading.")) : Effect.succeed(pressure),
        ),
        totalBytes,
        now: () => clock,
      });
    assert.deepEqual(
      [4, 8, 16, 48, 512].map((gib) => memoryOf(gib * GIB).turnLimit()),
      [4, 8, 16, 48, 128],
      "more memory lets more turns run",
    );
    const memory = memoryOf(8 * GIB);
    const read = async (next: number | null, secondsLater = 5) => {
      pressure = next;
      clock += secondsLater * 1_000;
      await Effect.runPromise(memory.tick());
    };
    const service = new AgentService({
      store,
      mailbox,
      browser: idleAgentBrowser,
      providerAccounts: accounts,
      preferredProvider: "codex",
      offProviders: AGENT_PROVIDERS.filter((provider) => provider !== "codex"),
      credentials: { ...NO_PROVIDER_CREDENTIALS },
      hostMemory: memory,
      hostTurnLimits: { turnLimit: () => chosen, agentTaskLimit: () => 3 },
      clientFactory: (provider) => new FakeProviderClient(provider, "0.160.1", hub),
    });
    const agentIds: string[] = [];
    const ask = async (number: number) => {
      const asker = agentIds[0];
      const recipient = agentIds[number];
      assert.ok(asker && recipient);
      await runCauseEffect(
        mailbox.enqueue({
          sender: { kind: "agent", agentId: asker },
          recipientAgentIds: [recipient],
          text: `ASK-${number}.`,
          replyToMessageId: null,
          expectsReply: false,
        }),
      );
    };
    const started = () =>
      hub.startedByPrompt.map((turn) => /(?:ASK|PERSON)-\d+/u.exec(turn.prompt)?.[0] ?? turn.prompt);
    const settledAt = async (label: string, count: number) => {
      await waitFor(label, () => hub.startedByPrompt.length >= count, 10_000);
      await new Promise((done) => setTimeout(done, 150));
      assert.equal(hub.startedByPrompt.length, count, `${label}: ${started().join(", ")}`);
    };
    const waitingHolds = () => {
      const queues = agentIds.map((agentId) => service.listQueue(agentId));
      return queues
        .filter((queue) => queue.deliveries.some((delivery) => delivery.status === "queued"))
        .map((queue) => queue.hold?.reason ?? null);
    };
    try {
      await runCauseEffect(service.initialize());
      for (let index = 0; index < 14; index += 1) {
        const agent = await runCauseEffect(
          store.createAgent({ name: `Pace ${index}`, description: "Works", avatarSeed: `p${index}`, avatarHue: null }),
        );
        await runCauseEffect(store.updateAgent({ agentId: agent.id, provider: "codex", model: "gpt-6.3-astra" }));
        agentIds.push(agent.id);
      }
      for (let number = 1; number <= 6; number += 1) {
        await ask(number);
        await new Promise((done) => setTimeout(done, 5));
      }
      service.turnLimitsChanged();
      await settledAt("four agents start before the next memory reading", 4);
      assert.deepEqual(waitingHolds(), [null, null], "a wait for the next memory reading shows no limit");

      const announced: string[] = [];
      service.on("event", (event) => {
        if (event.type === "queue-changed" && event.snapshot.hold) announced.push(event.snapshot.hold.reason);
      });
      chosen = 5;
      await runCauseEffect(service.sendMessage({ agentId: agentIds[7] ?? "", text: "PERSON-7" }));
      await settledAt("the message of a person does not wait for a memory reading", 5);
      await read(NORMAL);
      await settledAt("a chosen limit stays full after a memory reading", 5);
      assert.deepEqual(announced, ["turn-limit", "turn-limit"], "each waiting chat gets the reason one time");
      chosen = null;

      await read(freeMemoryPressure(300 * MIB));
      await settledAt("no agent starts after a reading of critical memory", 5);
      assert.deepEqual(waitingHolds(), ["server-busy", "server-busy"]);
      await read(null);
      await settledAt("one failed reading does not end critical memory", 5);

      await read(null, 40);
      await settledAt("the next agents start when readings fail for 30 seconds after critical memory", 7);
      await read(NORMAL);

      await ask(8);
      await ask(9);
      service.turnLimitsChanged();
      await settledAt("the eighth turn fills a computer with 8 GB", 8);
      await read(MAC_WARNING);
      await settledAt("a memory reading does not go above the automatic limit", 8);
      assert.deepEqual(waitingHolds(), ["server-busy"]);

      chosen = "unlimited";
      service.turnLimitsChanged();
      await settledAt("a chosen limit replaces the automatic limit, also on a macOS memory warning", 9);

      await ask(10);
      await ask(11);
      await ask(12);
      await ask(13);
      service.turnLimitsChanged();
      await settledAt("no chosen limit still starts four agents for each reading", 12);
      await read(null);
      await settledAt("a failed reading holds no work", 13);
      assert.deepEqual(memoryErrors, ["This computer could not read its memory pressure."]);
      assert.equal(new Set(started()).size, 13, "each message starts one turn");
    } finally {
      await runCauseEffect(service.stop()).catch(() => undefined);
      database.close();
    }
  });
}

async function testLateItemCompletedCopyOnWriteDigest(): Promise<void> {
  await withFakeEnv(async ({ dir }) => {
    const userData = join(dir, "u-late");
    const home = join(dir, "home");
    const database = new OpenBotDatabase(userData);
    const store = new AgentStore(userData, home, database);
    const mailbox = new MailboxStore(userData, store.sharedRoot, database);
    const accounts = new ProviderAccountStore(join(userData, "accounts.json"), join(userData, "accounts"));
    await runCauseEffect(store.initialize());
    await runCauseEffect(mailbox.initialize());
    await runCauseEffect(accounts.load());
    const hub = new FakeProviderHub();
    const service = new AgentService({
      store,
      mailbox,
      browser: idleAgentBrowser,
      providerAccounts: accounts,
      preferredProvider: "codex",
      offProviders: AGENT_PROVIDERS.filter((provider) => provider !== "codex"),
      credentials: { ...NO_PROVIDER_CREDENTIALS },
      clientFactory: (provider) => new FakeProviderClient(provider, "0.160.1", hub),
    });
    const publishedSnapshots: ConversationSnapshot[] = [];
    service.on("event", (event: AgentEvent) => {
      if (event.type === "conversation") publishedSnapshots.push(event.snapshot);
    });
    try {
      await runCauseEffect(service.initialize());
      const agent = await runCauseEffect(
        store.createAgent({ name: "Late Item", description: "Late item/completed", avatarSeed: "li", avatarHue: null }),
      );
      await runCauseEffect(store.updateAgent({ agentId: agent.id, provider: "codex", model: "gpt-6.3-astra" }));
      await runCauseEffect(service.sendMessage({ agentId: agent.id, text: "Say initial answer" }));
      await waitFor("turn started", () => hub.startedByPrompt.length === 1, 10_000);
      const turn = hub.startedByPrompt[0];
      assert.ok(turn);
      hub.complete(turn, "Initial answer");
      const itemId = `item-${turn.turnId}`;
      await waitFor(
        "completed snapshot published",
        () =>
          publishedSnapshots.some(
            (snapshot) =>
              snapshot.agentId === agent.id &&
              snapshot.activeTurnId === null &&
              snapshot.messages.some(
                (message) =>
                  message.id === itemId && message.status === "completed" && message.text === "Initial answer",
              ),
          ),
        10_000,
      );
      const completedSnapshot = publishedSnapshots.findLast(
        (snapshot) =>
          snapshot.agentId === agent.id &&
          snapshot.activeTurnId === null &&
          snapshot.messages.some((message) => message.id === itemId && message.status === "completed"),
      );
      assert.ok(completedSnapshot);
      const beforeMessage = completedSnapshot.messages.find((message) => message.id === itemId);
      assert.ok(beforeMessage);
      const beforeDigest = conversationMessageDigest(beforeMessage).hash;

      turn.client.emit("notification", {
        method: "item/completed",
        params: {
          threadId: turn.threadId,
          turnId: turn.turnId,
          item: { type: "agentMessage", id: itemId, text: "Corrected late answer", phase: "final_answer" },
        },
      });
      await waitFor(
        "corrected late item published",
        () =>
          publishedSnapshots.some(
            (snapshot) =>
              snapshot.agentId === agent.id &&
              snapshot.messages.some((message) => message.id === itemId && message.text === "Corrected late answer"),
          ),
        10_000,
      );
      assert.equal(
        beforeMessage.text,
        "Initial answer",
        "late item/completed did not mutate previously published completed message in place",
      );
      const afterSnapshot = publishedSnapshots.findLast(
        (snapshot) =>
          snapshot.agentId === agent.id &&
          snapshot.messages.some((message) => message.id === itemId && message.text === "Corrected late answer"),
      );
      assert.ok(afterSnapshot);
      const afterMessage = afterSnapshot.messages.find((message) => message.id === itemId);
      assert.ok(afterMessage);
      assert.notEqual(afterMessage, beforeMessage, "late item/completed replaced message with a new object");
      assert.notEqual(
        conversationMessageDigest(afterMessage).hash,
        beforeDigest,
        "message digest changed for late item/completed update",
      );
    } finally {
      await runCauseEffect(service.stop()).catch(() => undefined);
      database.close();
    }
  });
}

const report: { passed: boolean; steps: E2eStep[] } = { passed: false, steps: [] };
const step = makeStep(report.steps);

try {
  await step("done-before-check-trace-attachments", testDoneBeforeCheckTraceAndAttachments);
  await step("cow-completed-message-mutations", testCowCompletedMessageMutations);
  await step("drain-slot-waiter-provider-hold", testProviderHoldWaiterStarvation);
  await step("drain-slot-waiter-one-turn-multilane", testOneTurnMultiLaneWaiterStarvation);
  await step("drain-slot-waiter-memory-hold", testSlotWaiterRegistersMemoryHold);
  await step("desktop-paces-agent-starts", testDesktopPacesAgentStarts);
  await step("late-item-completed-cow-digest", testLateItemCompletedCopyOnWriteDigest);
  await step("cached-snapshot-completed-to-active", testCachedSnapshotCompletedToActiveTransition);
  report.passed = true;
} finally {
  mkdirSync(OUT, { recursive: true });
  writeFileSync(join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
  for (const entry of report.steps) {
    process.stdout.write(`${entry.passed ? "PASS" : "FAIL"} ${entry.name}${entry.error ? `: ${entry.error}` : ""}\n`);
  }
  process.stdout.write(`passed: ${report.passed}, report: ${join(OUT, "report.json")}\n`);
}
if (!report.passed) process.exit(1);
