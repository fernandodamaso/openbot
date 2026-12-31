import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type { AgentEvent, ConversationMessage, ConversationSnapshot } from "@openbot/contracts/ipc";
import {
  CONVERSATION_CACHE_BYTES_LIMIT,
  CONVERSATION_CACHE_TOTAL_BYTES_LIMIT,
  ConversationRuntime,
} from "../src/backend/agent/conversation-runtime";
import { AgentStore } from "../src/backend/agent-store";
import { runCauseEffect } from "../src/backend/effect-boundary";
import { MAILBOX_CONVERSATION_MESSAGE_LIMIT, MailboxStore } from "../src/backend/mailbox-store";
import { OpenBotDatabase } from "../src/backend/openbot-database";
import { startTestMailboxSync } from "./routine-scheduler-fixture";

const OUT = resolve(import.meta.dirname, "../.openbot-build/conversation-mailbox-rewrite-e2e");
const SEEDED_TURNS = 120;
const ROUNDS = 12;
const TIMED_QUEUE_CHANGES = 50;

type CaseName =
  | "message-limit"
  | "byte-limit"
  | "provider-read"
  | "request-turns"
  | "mailbox-limit"
  | "total-budget"
  | "past-senders";

interface Round {
  round: number;
  changeWrites: string[];
  queueChangeWrites: string[];
  queueChangeConversationEvents: number;
  cachedMessages: number;
  keepsMailboxMessages: boolean;
}

interface CaseReport {
  name: CaseName;
  checks: string[];
  rounds: Round[];
  passed: boolean;
  unchangedQueueChangeMs?: number;
  loopWarnings?: number;
  turnsKept?: string;
  requestsKept?: string;
  idleChatsKept?: string;
  error?: string;
}

const report: { cases: CaseReport[]; passed: boolean } = { cases: [], passed: false };

const LOOP_WARNING = "[conversation-runtime] A chat was sent again with no stored change";
let loopWarnings = 0;
const writeStderr = process.stderr.write;
Object.defineProperty(process.stderr, "write", {
  configurable: true,
  writable: true,
  value: (
    chunk: string | Uint8Array,
    encoding?: BufferEncoding,
    callback?: (error?: Error | null) => void,
  ): boolean => {
    if (String(chunk).includes(LOOP_WARNING)) loopWarnings += 1;
    return writeStderr.call(process.stderr, chunk, encoding, callback);
  },
});

function assistantMessage(turn: string, createdAt: string, text: string): ConversationMessage {
  return {
    id: `${turn}-answer`,
    turnId: turn,
    author: "assistant",
    text,
    createdAt,
    status: "completed",
    reactions: [],
    reaction: null,
  };
}

function after(iso: string): string {
  return new Date(Date.parse(iso) + 1).toISOString();
}

async function startRuntime() {
  const root = await mkdtemp(join(tmpdir(), "openbot-conversation-rewrite-"));
  const database = new OpenBotDatabase(join(root, "state"));
  const store = new AgentStore(join(root, "state"), join(root, "home"), database);
  const mailbox = new MailboxStore(join(root, "state"), store.sharedRoot, database);
  const events: AgentEvent[] = [];
  const conversation = new ConversationRuntime(
    store,
    (event) => events.push(event),
    () => store.list(),
  );
  const { sync, stop } = startTestMailboxSync({ store, mailbox, conversation });

  const writes: string[][] = [];
  const persistConversationChanges = database.persistConversationChanges.bind(database);
  database.persistConversationChanges = (input) => {
    writes.push(input.changedMessages.map((message) => message.id));
    return persistConversationChanges(input);
  };

  const close = async (): Promise<void> => {
    await stop();
    database.close();
    await rm(root, { recursive: true, force: true });
  };
  try {
    await runCauseEffect(store.initialize());
    await runCauseEffect(mailbox.initialize());
  } catch (error) {
    await close();
    throw error;
  }
  return { store, mailbox, conversation, sync, events, writes, close };
}

async function runCase(name: CaseName, result: CaseReport): Promise<void> {
  const firstLoopWarning = loopWarnings;
  const { store, mailbox, conversation, sync, events, writes, close } = await startRuntime();
  try {
    const agent = await runCauseEffect(
      store.createAgent({ name: "Writer", description: "Gets queued work", avatarSeed: "rewrite-a", avatarHue: null }),
    );
    const teammate = await runCauseEffect(
      store.createAgent({ name: "Reviewer", description: "Gets sent work", avatarSeed: "rewrite-b", avatarHue: null }),
    );
    const threadId = store.ensureThreadIdNow(agent.id);

    const queued = await runCauseEffect(
      mailbox.enqueue({ sender: { kind: "user" }, recipientAgentIds: [agent.id], text: "Queued request" }),
    );
    const queuedDeliveryId = queued.deliveries[0]?.id;
    assert.ok(queuedDeliveryId);
    const running = await runCauseEffect(
      mailbox.enqueue({ sender: { kind: "user" }, recipientAgentIds: [agent.id], text: "Old request" }),
    );
    const runningDeliveryId = running.deliveries[0]?.id;
    assert.ok(runningDeliveryId);
    await runCauseEffect(mailbox.markStarting(runningDeliveryId));
    await runCauseEffect(mailbox.markRunning(runningDeliveryId, "turn-0"));
    const runningAt = mailbox
      .conversationMessages(agent.id)
      .find((message) => message.id === runningDeliveryId)?.createdAt;
    assert.ok(runningAt);
    const answeredAt = after(runningAt);
    while (new Date().toISOString() <= answeredAt) await Promise.resolve();

    const sent = await runCauseEffect(
      mailbox.enqueue({
        sender: { kind: "agent", agentId: agent.id },
        recipientAgentIds: [teammate.id],
        text: "Please review",
        idempotencyKey: `send:turn-0:${crypto.randomUUID()}`,
      }),
    );
    const sentDeliveryId = sent.deliveries[0]?.id;
    assert.ok(sentDeliveryId);
    await runCauseEffect(mailbox.markStarting(sentDeliveryId));
    await runCauseEffect(mailbox.markTerminal(sentDeliveryId, "completed"));
    const mailboxIds = [queuedDeliveryId, runningDeliveryId, `outbox-${sent.messageId}`];

    const answerText =
      name === "byte-limit" ? "x".repeat(Math.ceil((CONVERSATION_CACHE_BYTES_LIMIT * 1.5) / SEEDED_TURNS)) : null;
    const seeded: ConversationSnapshot = {
      agentId: agent.id,
      threadId,
      activeTurnId: null,
      revision: 0,
      messages: Array.from({ length: SEEDED_TURNS }, (_, index) =>
        assistantMessage(`turn-${index + 1}`, answeredAt, answerText ?? `Answer ${index + 1}`),
      ),
    };
    conversation.emitConversation(seeded, "e2e.seeded", {});
    result.checks.push(`seeded ${SEEDED_TURNS} answers, a queued and a running request, 1 sent message`);

    for (let round = 0; round < ROUNDS; round += 1) {
      const snapshot = conversation.snapshot(agent.id);
      assert.ok(snapshot);
      let first = writes.length;
      if (name === "provider-read") {
        const read = structuredClone(snapshot);
        read.messages = read.messages.filter((message) => !mailboxIds.includes(message.id));
        const edited = read.messages.at(-1);
        assert.ok(edited);
        edited.text = `Edited ${round}`;
        conversation.setSnapshot(agent.id, read);
      } else {
        snapshot.messages.push(
          assistantMessage(`update-${round}`, new Date().toISOString(), answerText ?? `Update ${round}`),
        );
        conversation.emitConversation(snapshot, "e2e.provider-update", {});
      }
      const changeWrites = writes.slice(first).flat();

      first = writes.length;
      const firstEvent = events.length;
      sync.emitQueue(agent.id);
      const queueChangeWrites = writes.slice(first).flat();
      const cached = conversation.snapshot(agent.id);
      assert.ok(cached);
      const ids = new Set(cached.messages.map((message) => message.id));
      result.rounds.push({
        round,
        changeWrites,
        queueChangeWrites,
        queueChangeConversationEvents: events.slice(firstEvent).filter((event) => event.type === "conversation").length,
        cachedMessages: cached.messages.length,
        keepsMailboxMessages: mailboxIds.every((id) => ids.has(id)),
      });
    }

    for (const round of result.rounds) {
      assert.deepEqual(
        round.changeWrites,
        name === "provider-read" ? [] : [`update-${round.round}-answer`],
        `round ${round.round}: the change writes only its own message`,
      );
      assert.ok(round.keepsMailboxMessages, `round ${round.round}: the chat keeps the mailbox messages`);
    }
    result.checks.push("each change writes only its own message; the chat keeps the mailbox messages");

    const [firstRound, ...laterRounds] = result.rounds;
    assert.ok(firstRound);
    assert.deepEqual(
      [...firstRound.queueChangeWrites].sort(),
      [...mailboxIds].sort(),
      "The first queue change writes the mailbox messages once.",
    );
    for (const round of laterRounds) {
      assert.deepEqual(round.queueChangeWrites, [], `round ${round.round}: a queue change writes no unchanged rows`);
      if (name !== "provider-read")
        assert.equal(round.queueChangeConversationEvents, 0, `round ${round.round}: a queue change sends no chat`);
    }
    result.checks.push(
      name === "provider-read"
        ? "later queue changes write no rows"
        : "later queue changes write no rows and send no chat",
    );
    const started = performance.now();
    for (let index = 0; index < TIMED_QUEUE_CHANGES; index += 1) sync.emitQueue(agent.id);
    result.unchangedQueueChangeMs = Number(((performance.now() - started) / TIMED_QUEUE_CHANGES).toFixed(3));
    result.loopWarnings = loopWarnings - firstLoopWarning;
    if (name !== "provider-read") {
      assert.equal(result.loopWarnings, 0, "No warning that the chat is sent again with no stored change.");
      result.checks.push("no loop warning");
    }
    result.passed = true;
  } finally {
    await close();
  }
}

const REQUEST_TURNS = 40;

async function nextTime(iso: string): Promise<string> {
  while (new Date().toISOString() <= iso) await Promise.resolve();
  return new Date().toISOString();
}

async function runRequestTurnsCase(result: CaseReport): Promise<void> {
  const { store, mailbox, conversation, sync, close } = await startRuntime();
  try {
    const agent = await runCauseEffect(
      store.createAgent({ name: "Answers", description: "Gets requests", avatarSeed: "turns", avatarHue: null }),
    );
    const text = "x".repeat(Math.ceil((CONVERSATION_CACHE_BYTES_LIMIT * 1.5) / REQUEST_TURNS));
    const answers: ConversationMessage[] = [];
    let last = new Date().toISOString();
    for (let index = 0; index < REQUEST_TURNS; index += 1) {
      const turn = `turn-${index}`;
      const request = await runCauseEffect(
        mailbox.enqueue({ sender: { kind: "user" }, recipientAgentIds: [agent.id], text: `Request ${index}` }),
      );
      const deliveryId = request.deliveries[0]?.id;
      assert.ok(deliveryId);
      await runCauseEffect(mailbox.markStarting(deliveryId));
      await runCauseEffect(mailbox.markRunning(deliveryId, turn));
      await runCauseEffect(mailbox.markTerminal(deliveryId, "completed"));
      const requestAt = mailbox.conversationMessages(agent.id).find((message) => message.id === deliveryId)?.createdAt;
      assert.ok(requestAt);
      last = await nextTime(requestAt > last ? requestAt : last);
      answers.push(assistantMessage(turn, last, text));
      last = await nextTime(last);
    }
    const requests = mailbox.conversationMessages(agent.id);
    assert.equal(requests.length, REQUEST_TURNS, "Each request is in the mailbox.");
    conversation.emitConversation(
      {
        agentId: agent.id,
        threadId: store.ensureThreadIdNow(agent.id),
        activeTurnId: null,
        revision: 0,
        messages: [...requests, ...answers].sort((a, b) => a.createdAt.localeCompare(b.createdAt)),
      },
      "e2e.chat-read",
      {},
    );
    sync.emitQueue(agent.id);
    const kept = conversation.loadedSnapshot(agent.id)?.messages ?? [];
    const keptTurns = (author: ConversationMessage["author"]): number[] =>
      kept.flatMap((message) =>
        message.author === author && message.turnId ? [Number(message.turnId.slice("turn-".length))] : [],
      );
    const keptRequests = keptTurns("user");
    const keptAnswers = keptTurns("assistant");
    result.turnsKept = `${keptAnswers.length} answers and ${keptRequests.length} requests of ${REQUEST_TURNS}`;
    assert.ok(keptAnswers.length < REQUEST_TURNS, "The 8 MiB limit removes old answers.");
    assert.deepEqual(
      keptRequests.filter((turn) => !keptAnswers.includes(turn)),
      [],
      "No request stays without its answer.",
    );
    const firstKept = REQUEST_TURNS - keptAnswers.length;
    assert.deepEqual(
      [...keptAnswers].sort((a, b) => a - b),
      Array.from({ length: keptAnswers.length }, (_, index) => firstKept + index),
      "The kept answers are the newest ones, with no gap.",
    );
    result.checks.push("the trim removes old requests with their answers; the kept turns have no gap");
    result.passed = true;
  } finally {
    await close();
  }
}

const LATER_REQUESTS = 130;

async function runMailboxLimitCase(result: CaseReport): Promise<void> {
  const { store, mailbox, conversation, sync, events, writes, close } = await startRuntime();
  try {
    const agent = await runCauseEffect(
      store.createAgent({ name: "Requests", description: "Gets requests", avatarSeed: "limit", avatarHue: null }),
    );
    conversation.emitConversation(
      { agentId: agent.id, threadId: store.ensureThreadIdNow(agent.id), activeTurnId: null, revision: 0, messages: [] },
      "e2e.chat-start",
      {},
    );
    const running = await runCauseEffect(
      mailbox.enqueue({ sender: { kind: "user" }, recipientAgentIds: [agent.id], text: "Old request" }),
    );
    const runningId = running.deliveries[0]?.id;
    assert.ok(runningId);
    await runCauseEffect(mailbox.markStarting(runningId));
    await runCauseEffect(mailbox.markRunning(runningId, "turn-old"));
    sync.emitQueue(agent.id);
    const requestIds: string[] = [];
    for (let index = 0; index < LATER_REQUESTS; index += 1) {
      const request = await runCauseEffect(
        mailbox.enqueue({ sender: { kind: "user" }, recipientAgentIds: [agent.id], text: `Request ${index}` }),
      );
      const deliveryId = request.deliveries[0]?.id;
      assert.ok(deliveryId);
      requestIds.push(deliveryId);
      await runCauseEffect(mailbox.markStarting(deliveryId));
      await runCauseEffect(mailbox.markRunning(deliveryId, `turn-${index}`));
      await runCauseEffect(mailbox.markTerminal(deliveryId, "completed"));
      sync.emitQueue(agent.id);
    }
    const keptIds = new Set(conversation.loadedSnapshot(agent.id)?.messages.map((message) => message.id));
    const keptRequests = requestIds.filter((id) => keptIds.has(id));
    result.requestsKept = `${keptRequests.length} of ${LATER_REQUESTS}`;
    assert.ok(keptIds.has(runningId), "The chat keeps the request that still shows running.");
    assert.deepEqual(
      keptRequests,
      requestIds.slice(-MAILBOX_CONVERSATION_MESSAGE_LIMIT),
      "The chat keeps only the newest completed requests that mailbox sync reads.",
    );
    result.checks.push("the chat keeps the running request and the newest 100 completed requests");
    const firstWrite = writes.length;
    const firstEvent = events.length;
    sync.emitQueue(agent.id);
    assert.deepEqual(writes.slice(firstWrite).flat(), [], "A queue change writes no unchanged rows.");
    assert.equal(
      events.slice(firstEvent).filter((event) => event.type === "conversation").length,
      0,
      "A queue change sends no chat.",
    );
    result.checks.push("a queue change writes no rows and sends no chat");
    result.passed = true;
  } finally {
    await close();
  }
}

const IDLE_CHATS = Math.ceil(CONVERSATION_CACHE_TOTAL_BYTES_LIMIT / (CONVERSATION_CACHE_BYTES_LIMIT * 0.9375)) + 1;

async function runBudgetCase(result: CaseReport): Promise<void> {
  const { store, mailbox, conversation, sync, close } = await startRuntime();
  try {
    const busy = await runCauseEffect(
      store.createAgent({ name: "Busy", description: "Runs a turn", avatarSeed: "budget-busy", avatarHue: null }),
    );
    await runCauseEffect(mailbox.enqueue({ sender: { kind: "user" }, recipientAgentIds: [busy.id], text: "Next" }));
    conversation.emitConversation(
      {
        agentId: busy.id,
        threadId: store.ensureThreadIdNow(busy.id),
        activeTurnId: "turn-busy",
        revision: 0,
        messages: [
          {
            id: "turn-busy-answer",
            turnId: "turn-busy",
            author: "assistant",
            text: "Working",
            createdAt: new Date().toISOString(),
            status: "streaming",
            reactions: [],
            reaction: null,
          },
        ],
      },
      "e2e.turn-started",
      {},
    );
    sync.emitQueue(busy.id);
    const busyIds = conversation.loadedSnapshot(busy.id)?.messages.map((message) => message.id) ?? [];
    assert.equal(busyIds.length, 2, "The busy chat has its turn and the queued message.");
    result.checks.push("the least recently used chat runs a turn and has only a mailbox message to trim");

    const usedAt = Date.now();
    while (Date.now() === usedAt) await Promise.resolve();
    const answersPerChat = 30;
    const text = "x".repeat(Math.floor((CONVERSATION_CACHE_BYTES_LIMIT * 0.9375) / answersPerChat));
    const idle: string[] = [];
    for (let index = 0; index < IDLE_CHATS; index += 1) {
      const agent = await runCauseEffect(
        store.createAgent({
          name: `Idle ${index}`,
          description: "Idle",
          avatarSeed: `budget-${index}`,
          avatarHue: null,
        }),
      );
      idle.push(agent.id);
      const createdAt = new Date().toISOString();
      conversation.emitConversation(
        {
          agentId: agent.id,
          threadId: store.ensureThreadIdNow(agent.id),
          activeTurnId: null,
          revision: 0,
          messages: Array.from({ length: answersPerChat }, (_, turn) =>
            assistantMessage(`idle-${index}-${turn}`, createdAt, text),
          ),
        },
        "e2e.idle-chat",
        {},
      );
    }
    const kept = idle.filter((id) => conversation.loadedSnapshot(id));
    result.idleChatsKept = `${kept.length} of ${IDLE_CHATS}`;
    assert.ok(kept.length < IDLE_CHATS, "The limit of all chats removes idle chats past the busy chat.");
    assert.equal(conversation.loadedSnapshot(idle[0] ?? "")?.messages.length, undefined, "The oldest idle chat goes.");
    assert.deepEqual(
      conversation.loadedSnapshot(busy.id)?.messages.map((message) => message.id),
      busyIds,
      "The busy chat keeps its turn and the queued message.",
    );
    result.checks.push("idle chats are removed; the busy chat keeps its messages");
    result.passed = true;
  } finally {
    await close();
  }
}

async function runPastSendersCase(result: CaseReport): Promise<void> {
  const { store, mailbox, conversation, sync, close } = await startRuntime();
  try {
    const create = async (name: string): Promise<string> => {
      const agent = await runCauseEffect(
        store.createAgent({
          name,
          description: "Sends work",
          avatarSeed: `past-${name.toLowerCase()}`,
          avatarHue: null,
        }),
      );
      const message = assistantMessage(`first-${name}`, new Date().toISOString(), "Ready");
      const threadId = store.ensureThreadIdNow(agent.id);
      conversation.emitConversation(
        { agentId: agent.id, threadId, activeTurnId: null, revision: 0, messages: [message] },
        "e2e.chat-start",
        {},
      );
      return agent.id;
    };
    const worker = await create("Worker");
    const first = await create("First");
    const second = await create("Second");
    const third = await create("Third");
    const senders = [first, second, third, await create("Fourth"), await create("Fifth")];
    const send = async (sender: string): Promise<string> => {
      const receipt = await runCauseEffect(
        mailbox.enqueue({
          sender: { kind: "agent", agentId: sender },
          recipientAgentIds: [worker],
          text: "Please check",
          idempotencyKey: `${sender}:turn:${crypto.randomUUID()}`,
        }),
      );
      const deliveryId = receipt.deliveries[0]?.id;
      assert.ok(deliveryId);
      return deliveryId;
    };
    const finish = async (deliveryId: string): Promise<void> => {
      await runCauseEffect(mailbox.markStarting(deliveryId));
      await runCauseEffect(mailbox.markRunning(deliveryId, `turn-${deliveryId}`));
      await runCauseEffect(mailbox.markTerminal(deliveryId, "completed"));
    };
    let read: string[] = [];
    const conversationMessages = mailbox.conversationMessages.bind(mailbox);
    mailbox.conversationMessages = (agentId, options) => {
      read.push(agentId);
      return conversationMessages(agentId, options);
    };
    const refreshed = (): string[] => {
      read = [];
      sync.emitQueue(worker);
      return read.sort();
    };
    const shown = (sender: string, deliveryId: string) =>
      conversation
        .loadedSnapshot(sender)
        ?.messages.flatMap((message) => message.exchange?.deliveries ?? [])
        .filter(({ id }) => id === deliveryId)
        .map(({ status, position }) => ({ status, position }));

    for (const sender of senders) await finish(await send(sender));
    assert.deepEqual(refreshed(), [worker, ...senders].sort(), "Each finished request shows in the chat that sent it.");
    assert.deepEqual(refreshed(), [worker], "A queue update with no change reads no chat of a past sender.");
    result.checks.push("a queue update with no change reads only the chat of the agent itself");

    const firstRequest = await send(first);
    const secondRequest = await send(second);
    assert.deepEqual(refreshed(), [worker, first, second].sort(), "Only the chats with a new request are read.");
    assert.deepEqual(shown(first, firstRequest), [{ status: "queued", position: 1 }]);
    assert.deepEqual(shown(second, secondRequest), [{ status: "queued", position: 2 }]);
    await finish(firstRequest);
    assert.deepEqual(refreshed(), [worker, first, second].sort(), "The chat of the next request in the queue is read.");
    assert.deepEqual(shown(first, firstRequest), [{ status: "completed", position: null }]);
    assert.deepEqual(shown(second, secondRequest), [{ status: "queued", position: 1 }]);
    result.checks.push("a finished request and the new place of the next one show in the chats that sent them");

    const cancelled = await send(third);
    mailbox.cancelNow(worker, cancelled);
    assert.deepEqual(refreshed(), [worker, third].sort(), "A request that ended before the queue update is read.");
    assert.deepEqual(shown(third, cancelled), [{ status: "cancelled", position: null }]);
    result.checks.push("a request that was sent and cancelled between two queue updates shows as cancelled");

    await runCauseEffect(mailbox.markStarting(secondRequest));
    await runCauseEffect(mailbox.markRunning(secondRequest, "turn-held"));
    const request = mailbox.getDelivery(secondRequest)?.delivery.messageId;
    assert.ok(request);
    const thread = await runCauseEffect(
      mailbox.enqueue({
        sender: { kind: "agent", agentId: worker },
        recipientAgentIds: [worker],
        text: "Continue in a thread",
        taskId: "task-held",
        heldRequestIds: [request],
        idempotencyKey: "hold:task-held",
      }),
    );
    const threadDelivery = thread.deliveries[0]?.id;
    assert.ok(threadDelivery);
    await runCauseEffect(mailbox.markTerminal(secondRequest, "completed"));
    refreshed();
    assert.deepEqual(shown(second, secondRequest), [{ status: "running", position: null }]);
    await finish(threadDelivery);
    assert.deepEqual(refreshed(), [worker, second].sort(), "The end of the thread is read for the chat that waits.");
    assert.deepEqual(shown(second, secondRequest), [{ status: "completed", position: null }]);
    result.checks.push("a request that a thread continues shows as running until the thread ends");

    let title: string | null = "Old title";
    mailbox.useThreads((taskId) => (taskId === "task-renamed" && title ? { title, origin: "agent" } : null));
    const job = await runCauseEffect(
      mailbox.enqueue({
        sender: { kind: "agent", agentId: third },
        recipientAgentIds: [worker],
        text: "Do this in a new thread",
        taskId: "task-renamed",
        idempotencyKey: `${third}:turn:thread`,
      }),
    );
    const jobDelivery = job.deliveries[0]?.id;
    assert.ok(jobDelivery);
    await finish(jobDelivery);
    refreshed();
    const shownTitle = (): string | undefined =>
      conversation.loadedSnapshot(third)?.messages.find((message) => message.exchange?.messageId === job.messageId)
        ?.exchange?.recipientThread?.title;
    assert.equal(shownTitle(), "Old title");
    title = "New title";
    mailbox.threadChanged(worker, "task-renamed");
    assert.deepEqual(refreshed(), [worker, third].sort(), "The chat that started the renamed thread is read.");
    assert.equal(shownTitle(), "New title");
    title = null;
    mailbox.threadChanged(worker, "task-renamed");
    assert.deepEqual(refreshed(), [worker, third].sort(), "The chat that started the deleted thread is read.");
    assert.equal(shownTitle(), undefined);
    result.checks.push("a renamed or deleted thread changes the row in the chat that started it");
    result.passed = true;
  } finally {
    await close();
  }
}

try {
  for (const name of [
    "message-limit",
    "byte-limit",
    "provider-read",
    "request-turns",
    "mailbox-limit",
    "total-budget",
    "past-senders",
  ] as const) {
    const result: CaseReport = { name, checks: [], rounds: [], passed: false };
    report.cases.push(result);
    const run =
      name === "request-turns"
        ? runRequestTurnsCase(result)
        : name === "mailbox-limit"
          ? runMailboxLimitCase(result)
          : name === "total-budget"
            ? runBudgetCase(result)
            : name === "past-senders"
              ? runPastSendersCase(result)
              : runCase(name, result);
    await run.catch((error: unknown) => {
      result.error = error instanceof Error ? error.message : String(error);
    });
    process.stdout.write(`${name}: ${result.passed ? "passed" : `FAILED: ${result.error}`}\n`);
  }
  report.passed = report.cases.every((result) => result.passed);
} finally {
  mkdirSync(OUT, { recursive: true });
  writeFileSync(join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
}
process.stdout.write(`passed: ${report.passed}, report: ${join(OUT, "report.json")}\n`);
if (!report.passed) process.exitCode = 1;
