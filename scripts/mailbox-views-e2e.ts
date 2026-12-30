import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { Effect } from "effect";
import { withDatabaseTransaction } from "../src/backend/agent/conversation-runtime";
import type { MailboxProjectionState } from "../src/backend/database/mailbox-projection";
import { runCauseEffect } from "../src/backend/effect-boundary";
import { MailboxStore, TEAMMATE_QUESTION_KEY_PREFIX } from "../src/backend/mailbox-store";
import { OpenBotDatabase } from "../src/backend/openbot-database";

const OUT = resolve(import.meta.dirname, "../.openbot-build/mailbox-views-e2e");
const AGENTS = 85;
const MESSAGES = 70_000;
const QUEUED_PER_AGENT = 3;
const BASE = Date.parse("2026-10-01T00:00:00.000Z");
const ROUNDS = 20;
const MIN_SPEEDUP_AFTER_APPEND = 3;

type SeedDelivery = MailboxProjectionState["deliveries"][number] & { queueOrder: number };

const agentId = (index: number) => `agent-${String(index).padStart(3, "0")}`;
const time = (offset: number) => new Date(BASE + offset * 1_000).toISOString();

function seedState(): MailboxProjectionState {
  const messages: MailboxProjectionState["messages"] = [];
  const deliveries: SeedDelivery[] = [];
  const idempotency: Record<string, string> = {};
  let order = 0;
  for (let index = 0; index < MESSAGES; index++) {
    const recipient = agentId(index % AGENTS);
    const id = `message-${index}`;
    const kind = index % 10;
    const sender =
      kind < 6
        ? { kind: "user" }
        : kind < 9
          ? { kind: "agent", agentId: agentId((index * 7 + 3) % AGENTS) }
          : {
              kind: "routine",
              routineId: `routine-${index % 52}`,
              runId: `run-${index}`,
              routineName: "Check",
              scheduledFor: time(index),
            };
    messages.push({
      id,
      sender,
      text: `Message ${index}`,
      replyToMessageId: null,
      createdAt: time(index),
      attachments: [],
    });
    const recipients = index % 25 === 0 ? [recipient, agentId((index + 1) % AGENTS)] : [recipient];
    for (const to of recipients)
      deliveries.push({
        id: `delivery-${deliveries.length}`,
        messageId: id,
        recipientAgentId: to,
        status: "completed",
        turnId: `turn-${index}`,
        error: null,
        createdAt: time(index),
        queueOrder: order++,
      });
    if (sender.kind === "agent") idempotency[`reply:${sender.agentId}:turn-${index}:0`] = id;
  }
  for (let agent = 0; agent < AGENTS; agent++)
    for (let index = 0; index < QUEUED_PER_AGENT; index++) {
      const id = `queued-${agent}-${index}`;
      messages.push({
        id,
        sender: { kind: "user" },
        text: `Queued ${index}`,
        replyToMessageId: null,
        createdAt: time(MESSAGES + agent * 10 + index),
        attachments: [],
      });
      deliveries.push({
        id: `delivery-${deliveries.length}`,
        messageId: id,
        recipientAgentId: agentId(agent),
        status: "queued",
        turnId: null,
        error: null,
        createdAt: time(MESSAGES + agent * 10 + index),
        queueOrder: order++,
      });
    }
  return { messages, deliveries, drafts: [], generatedAttachments: [], pausedAgentIds: [], idempotency, reactions: [] };
}

interface Timing {
  p50: number;
  p99: number;
  max: number;
  total: number;
}

function timing(samples: number[]): Timing {
  const sorted = samples.toSorted((left, right) => left - right);
  const at = (share: number) => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * share))] ?? 0;
  return {
    p50: at(0.5),
    p99: at(0.99),
    max: sorted.at(-1) ?? 0,
    total: samples.reduce((sum, value) => sum + value, 0),
  };
}

function measure(work: () => void): number {
  const started = performance.now();
  work();
  return performance.now() - started;
}

type ConversationView = ReturnType<MailboxStore["conversationMessages"]>;

interface AgentViews {
  conversation: ConversationView;
  recent: ConversationView;
  queue: ReturnType<MailboxStore["listQueue"]>;
  routines: ReturnType<MailboxStore["taskRoutineDeliveries"]>;
  senders: string[];
}

interface Report {
  agents: number;
  messages: number;
  seedMs?: number;
  initializeMs?: number;
  timings: Record<string, Timing>;
  checks?: { sameAsFullRebuild: boolean; appendKeepsIndex: boolean; indexInvariants: boolean };
  passed: boolean;
  error?: string;
}

function inRecipientOrder(messages: ConversationView): ConversationView {
  return messages.map((message) =>
    message.exchange
      ? {
          ...message,
          exchange: {
            ...message.exchange,
            recipientAgentIds: message.exchange.recipientAgentIds.toSorted(),
            deliveries: message.exchange.deliveries.toSorted((left, right) =>
              left.recipientAgentId.localeCompare(right.recipientAgentId),
            ),
          },
        }
      : message,
  );
}

function views(mailbox: MailboxStore): AgentViews[] {
  return Array.from({ length: AGENTS }, (_, index) => {
    const agent = agentId(index);
    return {
      conversation: inRecipientOrder(mailbox.conversationMessages(agent)),
      recent: inRecipientOrder(mailbox.conversationMessages(agent, { fromCreatedAt: time(MESSAGES - 2_000) })),
      queue: mailbox.listQueue(agent),
      routines: mailbox.taskRoutineDeliveries(agent),
      senders: mailbox.senderAgentIdsForRecipient(agent),
    };
  });
}

function emitQueueReads(mailbox: MailboxStore, agent: string): void {
  mailbox.listQueue(agent);
  mailbox.taskRoutineDeliveries(agent);
  for (const affected of new Set([agent, ...mailbox.senderAgentIdsForRecipient(agent)]))
    mailbox.conversationMessages(affected);
}

async function verifyIndexInvariants(rootDir: string): Promise<boolean> {
  const dir = join(rootDir, "invariants");
  const db = new OpenBotDatabase(dir);
  await runCauseEffect(db.initialize());
  const mailbox = new MailboxStore(dir, join(rootDir, "invariants-shared"), db);
  await runCauseEffect(mailbox.initialize());

  const alpha = "agent-alpha";
  const beta = "agent-beta";
  const gamma = "agent-gamma";
  const taskId = "task-1";

  const req1 = await runCauseEffect(
    mailbox.enqueue({
      sender: { kind: "agent", agentId: alpha },
      recipientAgentIds: [beta],
      text: "Check status",
      senderTaskId: taskId,
      idempotencyKey: `req:${alpha}:turn-a1:0`,
    }),
  );
  const del1 = req1.deliveries[0]?.id ?? "";
  assert.equal(mailbox.awaitsTeammate(alpha, taskId, null), true);
  assert.equal(mailbox.awaitsTeammate(alpha, taskId, new Set(["turn-a1"])), true);
  assert.equal(mailbox.awaitsTeammate(alpha, taskId, new Set(["turn-other"])), false);
  assert.equal(mailbox.teammateStillWorks(alpha, taskId), false);
  assert.equal(mailbox.sideThreadWaitsFor(beta, req1.messageId), true);
  assert.equal(mailbox.hasRequestFromTurn(alpha, "turn-a1"), true);
  assert.equal(mailbox.sentFromTurn(alpha, "turn-a1").length, 1);

  await runCauseEffect(mailbox.markStarting(del1));
  assert.equal(mailbox.startingDeliveryForAgent(beta)?.delivery.id, del1);
  assert.equal(mailbox.startingDeliveriesForAgent(beta).length, 1);
  assert.equal(mailbox.teammateStillWorks(alpha, taskId), true);

  await runCauseEffect(mailbox.markRunning(del1, "turn-b1"));
  assert.equal(mailbox.findDeliveryByTurn("turn-b1")?.delivery.id, del1);
  assert.equal(mailbox.startingDeliveryForAgent(beta), null);
  assert.equal(mailbox.teammateStillWorks(alpha, taskId), true);

  const handedOnReq = await runCauseEffect(
    mailbox.enqueue({
      sender: { kind: "agent", agentId: beta },
      recipientAgentIds: [gamma],
      text: "Sub-check",
      idempotencyKey: `req:${beta}:turn-b1:0`,
    }),
  );
  const handedOnDel = handedOnReq.deliveries[0]?.id ?? "";
  await runCauseEffect(mailbox.markStarting(handedOnDel));
  await runCauseEffect(mailbox.markRunning(handedOnDel, "turn-c1"));
  await runCauseEffect(mailbox.markTerminal(del1, "completed"));
  assert.equal(mailbox.completedDeliveriesOfTurn(beta, "turn-b1").length, 1);
  assert.equal(mailbox.awaitsTeammate(alpha, taskId, null), true);
  assert.equal(mailbox.teammateStillWorks(alpha, taskId), true);

  await runCauseEffect(mailbox.markTerminal(handedOnDel, "completed"));
  assert.equal(mailbox.awaitsTeammate(alpha, taskId, null), false);
  assert.equal(mailbox.teammateStillWorks(alpha, taskId), false);

  const heldReq = await runCauseEffect(
    mailbox.enqueue({
      sender: { kind: "agent", agentId: alpha },
      recipientAgentIds: [beta],
      text: "Held request",
      idempotencyKey: `req:${alpha}:turn-a2:0`,
    }),
  );
  const heldDel = heldReq.deliveries[0]?.id ?? "";
  await runCauseEffect(mailbox.markStarting(heldDel));
  await runCauseEffect(mailbox.markRunning(heldDel, "turn-b2"));
  const holdMsg = await runCauseEffect(
    mailbox.enqueue({
      sender: { kind: "agent", agentId: beta },
      recipientAgentIds: [beta],
      taskId: "beta-task-1",
      heldRequestIds: [heldReq.messageId],
      text: "Working on held request",
      expectsReply: false,
    }),
  );
  const holdDel = holdMsg.deliveries[0]?.id ?? "";
  await runCauseEffect(mailbox.markTerminal(heldDel, "completed"));
  assert.equal(mailbox.awaitsTeammate(alpha, null, null), true);
  assert.equal(mailbox.teammateStillWorks(alpha, null), true);
  assert.equal(mailbox.taskWork(beta).get("beta-task-1")?.queuedMessages.length, 1);
  assert.equal(mailbox.queuedExecutionDeliveryIds(beta).includes(holdDel), true);

  const ackReply = await runCauseEffect(
    mailbox.enqueue({
      sender: { kind: "agent", agentId: beta },
      recipientAgentIds: [alpha],
      replyToMessageId: heldReq.messageId,
      expectsReply: false,
      text: "On it.",
      idempotencyKey: `reply:${beta}:turn-b2:0`,
    }),
  );
  assert.equal(mailbox.onlyAcknowledged(beta, heldReq.messageId), true);
  assert.equal(mailbox.hasReplyFromTurn(beta, "turn-b2", heldReq.messageId, alpha), true);
  assert.equal(mailbox.hasOwnReplyFrom(heldDel), true);
  assert.equal(mailbox.lastReplyId(beta, heldReq.messageId), ackReply.messageId);

  const ackDel = ackReply.deliveries[0]?.id ?? "";
  await runCauseEffect(mailbox.markStarting(ackDel));
  await runCauseEffect(mailbox.markTerminal(ackDel, "failed", "provider down"));
  assert.equal(mailbox.unreadReplies(alpha, null).length, 1);
  assert.equal(mailbox.unreadRepliesSince(new Date(0).toISOString()).length, 1);
  await runCauseEffect(mailbox.requeueUnreadReply(ackDel));
  assert.equal(mailbox.unreadReplies(alpha, null).length, 0);
  await runCauseEffect(mailbox.cancel(alpha, ackDel));

  const failReq = await runCauseEffect(
    mailbox.enqueue({
      sender: { kind: "agent", agentId: alpha },
      recipientAgentIds: [beta, gamma],
      text: "Multi-recipient",
    }),
  );
  const betaFail = failReq.deliveries.find((d) => d.recipientAgentId === beta)?.id ?? "";
  const gammaWait = failReq.deliveries.find((d) => d.recipientAgentId === gamma)?.id ?? "";
  await runCauseEffect(mailbox.markStarting(betaFail));
  await runCauseEffect(mailbox.markRunning(betaFail, "turn-fail-1"));
  await runCauseEffect(mailbox.markTerminal(betaFail, "failed", "boom"));
  assert.equal(mailbox.failedDeliveriesOfTurn(beta, "turn-fail-1").length, 1);
  assert.deepEqual(mailbox.unansweredRecipients(failReq.messageId), [beta]);
  assert.deepEqual(mailbox.stillWorkingRecipients(alpha, failReq.messageId), [gamma]);

  await runCauseEffect(mailbox.requeueFailed(betaFail));
  assert.equal(mailbox.failedDeliveriesOfTurn(beta, "turn-fail-1").length, 0);
  await runCauseEffect(mailbox.markStarting(betaFail));
  await runCauseEffect(mailbox.markRunning(betaFail, "turn-plan-1"));
  await runCauseEffect(mailbox.requeueForPlan(betaFail, "turn-plan-1"));
  const settled = await runCauseEffect(mailbox.settlePlanContinuations(beta, null));
  assert.deepEqual(settled, [betaFail]);
  assert.equal(mailbox.completedDeliveriesOfTurn(beta, "turn-plan-1").length, 1);

  await runCauseEffect(mailbox.cancel(gamma, gammaWait));
  await runCauseEffect(mailbox.cancel(beta, holdDel));
  assert.equal(mailbox.awaitsTeammate(alpha, null, null), false);

  const welcome = await runCauseEffect(
    mailbox.enqueue({
      sender: { kind: "user" },
      recipientAgentIds: [gamma],
      text: "Welcome",
      welcome: true,
    }),
  );
  assert.equal(mailbox.openWelcomeDelivery(gamma)?.id, welcome.deliveries[0]?.id);

  const question = await runCauseEffect(
    mailbox.enqueue({
      sender: { kind: "agent", agentId: beta },
      recipientAgentIds: [alpha],
      text: "Forwarded question",
      expectsReply: false,
      idempotencyKey: `${TEAMMATE_QUESTION_KEY_PREFIX}q1`,
    }),
  );
  assert.equal(
    mailbox.teammateQuestionsWithoutTurn().some((entry) => entry.deliveryId === question.deliveries[0]?.id),
    true,
  );

  const movable = await runCauseEffect(
    mailbox.enqueue({
      sender: { kind: "user" },
      recipientAgentIds: [alpha],
      text: "Move me",
    }),
  );
  const movableDel = movable.deliveries[0]?.id ?? "";
  await runCauseEffect(mailbox.moveToTask(alpha, movableDel, "moved-task"));
  assert.equal(mailbox.taskIdForDelivery(movableDel), "moved-task");

  const originalApply = db.applyMailboxChanges.bind(db);
  db.applyMailboxChanges = () => {
    throw new Error("Simulated write failure");
  };
  let failedAsExpected = false;
  try {
    await runCauseEffect(mailbox.markStarting(movableDel));
  } catch {
    failedAsExpected = true;
  }
  db.applyMailboxChanges = originalApply;
  assert.equal(failedAsExpected, true);
  assert.equal(mailbox.startingDeliveryForAgent(alpha), null);
  assert.equal(mailbox.getDelivery(movableDel)?.delivery.status, "queued");

  const rebuilt = new MailboxStore(dir, join(rootDir, "invariants-shared"), db);
  await runCauseEffect(rebuilt.initialize());
  for (const agent of [alpha, beta, gamma]) {
    assert.equal(mailbox.awaitsTeammate(agent, null, null), rebuilt.awaitsTeammate(agent, null, null));
    assert.equal(mailbox.teammateStillWorks(agent, null), rebuilt.teammateStillWorks(agent, null));
    assert.deepEqual(mailbox.taskWork(agent), rebuilt.taskWork(agent));
    assert.deepEqual(mailbox.queuedExecutionDeliveryIds(agent), rebuilt.queuedExecutionDeliveryIds(agent));
    assert.deepEqual(mailbox.openWelcomeDelivery(agent), rebuilt.openWelcomeDelivery(agent));
    assert.deepEqual(mailbox.unreadReplies(agent, null), rebuilt.unreadReplies(agent, null));
  }
  assert.deepEqual(mailbox.teammateQuestionsWithoutTurn(), rebuilt.teammateQuestionsWithoutTurn());
  assert.deepEqual(mailbox.findDeliveryByTurn("turn-plan-1"), rebuilt.findDeliveryByTurn("turn-plan-1"));
  assert.deepEqual(
    mailbox.completedDeliveriesOfTurn(beta, "turn-plan-1"),
    rebuilt.completedDeliveriesOfTurn(beta, "turn-plan-1"),
  );
  assert.deepEqual(mailbox.unansweredRecipients(failReq.messageId), rebuilt.unansweredRecipients(failReq.messageId));
  assert.equal(mailbox.onlyAcknowledged(beta, heldReq.messageId), rebuilt.onlyAcknowledged(beta, heldReq.messageId));
  assert.equal(mailbox.hasOwnReplyFrom(heldDel), rebuilt.hasOwnReplyFrom(heldDel));
  assert.equal(mailbox.sideThreadWaitsFor(beta, req1.messageId), rebuilt.sideThreadWaitsFor(beta, req1.messageId));

  db.close();
  return true;
}

const report: Report = { agents: AGENTS, messages: MESSAGES, timings: {}, passed: false };
const root = await mkdtemp(join(tmpdir(), "openbot-mailbox-views-"));
try {
  const path = join(root, "profile");
  const database = new OpenBotDatabase(path);
  await runCauseEffect(database.initialize());
  const seeded = seedState();
  report.seedMs = measure(() => database.replaceMailboxState("seed", seeded, "mailbox.seeded"));
  const mailbox = new MailboxStore(path, join(root, "shared"), database);
  report.initializeMs = await (async () => {
    const started = performance.now();
    await runCauseEffect(mailbox.initialize());
    return performance.now() - started;
  })();

  const cold: number[] = [];
  const warm: number[] = [];
  for (let agent = 0; agent < AGENTS; agent++) cold.push(measure(() => mailbox.conversationMessages(agentId(agent))));
  for (let agent = 0; agent < AGENTS; agent++) warm.push(measure(() => mailbox.conversationMessages(agentId(agent))));
  report.timings.conversationMessagesCold = timing(cold);
  report.timings.conversationMessagesWarm = timing(warm);

  const afterStatus: number[] = [];
  const afterStatusEmit: number[] = [];
  const afterEnqueue: number[] = [];
  const afterEnqueueEmit: number[] = [];
  const afterAgentReply: number[] = [];
  const inTransaction: number[] = [];
  const writeInTransaction: number[] = [];
  const write: number[] = [];
  for (let round = 0; round < ROUNDS; round++) {
    const agent = agentId(round % AGENTS);
    const queued = mailbox.listQueue(agent).deliveries.find((delivery) => delivery.status === "queued");
    if (!queued) throw new Error(`No queued delivery for ${agent}`);
    const delivery = queued.id;
    write.push(
      await (async () => {
        const started = performance.now();
        await runCauseEffect(mailbox.markStarting(delivery));
        return performance.now() - started;
      })(),
    );
    afterStatus.push(measure(() => mailbox.conversationMessages(agent)));
    await runCauseEffect(mailbox.markRunning(delivery, `live-turn-${round}`));
    afterStatusEmit.push(measure(() => emitQueueReads(mailbox, agent)));
    await runCauseEffect(mailbox.markTerminal(delivery, "completed"));
    await runCauseEffect(
      mailbox.enqueue({ sender: { kind: "user" }, recipientAgentIds: [agent], text: `Live ${round}` }),
    );
    afterEnqueue.push(measure(() => mailbox.conversationMessages(agent)));
    await runCauseEffect(
      mailbox.enqueue({ sender: { kind: "user" }, recipientAgentIds: [agent], text: `Live b ${round}` }),
    );
    afterEnqueueEmit.push(measure(() => emitQueueReads(mailbox, agent)));
    const replier = agentId((round + 1) % AGENTS);
    await runCauseEffect(
      mailbox.enqueue({
        sender: { kind: "agent", agentId: replier },
        recipientAgentIds: [agent, agentId((round + 2) % AGENTS)],
        text: `Live reply ${round}`,
        idempotencyKey: `reply:${replier}:live-reply-turn-${round}:0`,
      }),
    );
    afterAgentReply.push(measure(() => mailbox.conversationMessages(agent)));
    inTransaction.push(
      measure(() =>
        withDatabaseTransaction(database, () => {
          for (let read = 0; read < 5; read++) mailbox.conversationMessages(agent);
        }),
      ),
    );
    const next = mailbox.listQueue(agent).deliveries.find((delivery) => delivery.status === "queued");
    if (!next) throw new Error(`No queued delivery for ${agent}`);
    writeInTransaction.push(
      measure(() =>
        withDatabaseTransaction(database, () => {
          Effect.runSync(mailbox.markStarting(next.id));
          for (let read = 0; read < 5; read++) emitQueueReads(mailbox, agent);
        }),
      ),
    );
    await runCauseEffect(mailbox.markRunning(next.id, `live-next-turn-${round}`));
    await runCauseEffect(mailbox.markTerminal(next.id, "completed"));
  }
  report.timings.markStarting = timing(write);
  report.timings.conversationMessagesAfterStatus = timing(afterStatus);
  report.timings.emitQueueAfterStatus = timing(afterStatusEmit);
  report.timings.conversationMessagesAfterEnqueue = timing(afterEnqueue);
  report.timings.emitQueueAfterEnqueue = timing(afterEnqueueEmit);
  report.timings.conversationMessagesAfterAgentReply = timing(afterAgentReply);
  report.timings.fiveReadsInTransaction = timing(inTransaction);
  report.timings.writeAndFiveEmitsInTransaction = timing(writeInTransaction);
  const awaitsSamples: number[] = [];
  const stillWorksSamples: number[] = [];
  mailbox.awaitsTeammate(agentId(0), null, null);
  mailbox.awaitsTeammate(agentId(50), null, null);
  for (let agent = 0; agent < AGENTS; agent++) {
    awaitsSamples.push(measure(() => mailbox.awaitsTeammate(agentId(agent), null, null)));
    stillWorksSamples.push(measure(() => mailbox.teammateStillWorks(agentId(agent), null)));
  }
  report.timings.awaitsTeammate = timing(awaitsSamples);
  report.timings.teammateStillWorks = timing(stillWorksSamples);
  const live = views(mailbox);
  const fresh = new MailboxStore(path, join(root, "shared"), database);
  await runCauseEffect(fresh.initialize());
  const rebuilt = views(fresh);
  const sameAsFullRebuild = isDeepStrictEqual(live, rebuilt);
  const slowestAppend = Math.max(timing(afterEnqueue).p50, timing(afterAgentReply).p50);
  const appendKeepsIndex = slowestAppend * MIN_SPEEDUP_AFTER_APPEND < (cold[0] ?? 0);
  const indexInvariants = await verifyIndexInvariants(root);
  report.checks = { sameAsFullRebuild, appendKeepsIndex, indexInvariants };
  database.close();
  report.passed = sameAsFullRebuild && appendKeepsIndex && indexInvariants;
} catch (error) {
  report.passed = false;
  report.error = error instanceof Error ? (error.stack ?? error.message) : String(error);
} finally {
  await rm(root, { recursive: true, force: true });
  mkdirSync(OUT, { recursive: true });
  writeFileSync(join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  if (!report.passed) process.exitCode = 1;
}
