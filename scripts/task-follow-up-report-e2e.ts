import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import { join, resolve } from "node:path";
import type { AgentTurnOrigin } from "@openbot/contracts/ipc";
import { type DynamicRecord, isDynamicRecord } from "@openbot/contracts/runtime-values";
import { Effect } from "effect";
import { deliveryPromptInput } from "../src/backend/agent/delivery-content";
import { HistoryTools } from "../src/backend/agent/history-tools";
import { mcpTaskSenderId } from "../src/backend/agent/mcp-task-access";
import type { ShownTaskReport } from "../src/backend/agent-tasks/agent-tasks";
import { runCauseEffect } from "../src/backend/effect-boundary";
import {
  MailboxStore,
  SHOWN_TASK_REPORT_KEY_PREFIX,
  SKIPPABLE_TASK_REPORT_KEY_PREFIX,
} from "../src/backend/mailbox-store";
import { type E2eStep, makeStep } from "./e2e-report";
import { taskTestBench, toolValue } from "./task-test-bench";

const ROOT = resolve(import.meta.dirname, "..");
const OUT = join(ROOT, ".openbot-build", "task-follow-up-report-e2e");

const report: { passed: boolean; steps: E2eStep[] } = { passed: false, steps: [] };
const step = makeStep(report.steps);

const shown: ShownTaskReport[] = [];
const selfStartedTurns = new Set<string>();
const stoppedRuns = new Set<string>();
let taskHold: string | null = null;
const { root, database, store, mailbox, conversation, threads, answers, reportWork, tasks, tasksWith } =
  await taskTestBench("openbot-task-follow-up-report-", {
    hold: () => taskHold,
    reportShown: (shownReport) =>
      Effect.sync(() => {
        shown.push(shownReport);
      }),
    selfStartedTurn: (turnId) => selfStartedTurns.has(turnId),
    routineReportThread: (_agentId, deliveryId, runThreadId) => (stoppedRuns.has(deliveryId) ? null : runThreadId),
  });

let call = 0;

async function callTaskTool(
  agentId: string,
  threadId: string,
  tool: string,
  input: DynamicRecord,
  requesterIds: readonly string[] = [],
  turnId?: string,
) {
  call += 1;
  return toolValue(
    await runCauseEffect(
      tasks.handleTool(
        {
          threadId,
          turnId: turnId ?? `main-turn-${call}`,
          callId: `call-${call}`,
          namespace: "openbot",
          tool,
          arguments: input,
        },
        {
          agentId,
          inExecutionThread: false,
          laneTaskId: null,
          requesterIds: [...requesterIds],
          requestedModel: () => null,
        },
      ),
    ),
  );
}

async function runTurn(deliveryId: string, turnId: string): Promise<void> {
  await runCauseEffect(mailbox.markStarting(deliveryId));
  await runCauseEffect(mailbox.markRunning(deliveryId, turnId));
}

async function endTurn(
  agentId: string,
  threadId: string,
  turnId: string,
  status: string,
  origin: AgentTurnOrigin = "agent",
): Promise<boolean> {
  const before = reportWork.length;
  conversation.ensureSnapshot(agentId, threadId).messages.push({
    id: `answer-${turnId}`,
    turnId,
    author: "assistant",
    source: "assistant",
    text: answers.get(turnId) ?? "",
    createdAt: new Date().toISOString(),
    status: "completed",
    itemType: "final_answer",
  });
  tasks.event({ type: "turn-completed", agentId, threadId, turnId, status, origin });
  const started = reportWork.slice(before);
  await Promise.all(started);
  return started.length > 0;
}

function queuedReport(turnId: string) {
  return [SHOWN_TASK_REPORT_KEY_PREFIX, SKIPPABLE_TASK_REPORT_KEY_PREFIX, "task-report:"]
    .map((prefix) => mailbox.deliveryForKey(`${prefix}${turnId}`))
    .find((entry) => entry !== null);
}

function reportMessageId(turnId: string): string {
  const queued = queuedReport(turnId);
  assert.ok(queued, "The report waits for the agent.");
  return queued.delivery.messageId;
}

function reportFor(turnId: string): { shown: string | null; queued: boolean } {
  return {
    shown: shown.find((entry) => entry.turnId === turnId)?.text ?? null,
    queued: queuedReport(turnId) !== undefined,
  };
}

try {
  await runCauseEffect(store.initialize());
  await runCauseEffect(mailbox.initialize());
  const agent = await runCauseEffect(
    store.createAgent({ name: "Lead", description: "Starts tasks", avatarSeed: "task-follow-up", avatarHue: null }),
  );
  const mainThread = store.ensureThreadIdNow(agent.id);

  const started = await step("The agent starts a task, and the task turn runs", async () => {
    const value = await callTaskTool(agent.id, mainThread, "start_task", {
      title: "Check the build",
      brief: "Check the build and report the result.",
    });
    const taskId = String(value.taskId);
    const task = threads.task(taskId);
    assert.ok(task, "The task is stored.");
    const brief = mailbox.queuedTaskMessages(agent.id, taskId)[0];
    assert.ok(brief, "The brief waits for the task.");
    await runTurn(brief.deliveryId, "task-turn-1");
    return { taskId, threadId: task.threadId, briefId: brief.deliveryId };
  });

  const followUp = await step("A follow-up from the agent waits while the task turn runs", async () => {
    await callTaskTool(agent.id, mainThread, "message_task", {
      taskId: started.taskId,
      text: "Also check the release notes.",
    });
    const queued = mailbox.queuedTaskMessages(agent.id, started.taskId);
    assert.equal(queued.length, 1, "The follow-up is the one queued task message.");
    const first = queued[0];
    assert.ok(first);
    return { deliveryId: first.deliveryId };
  });

  await step("The first answer comes back to the main chat while the follow-up waits", async () => {
    answers.set("task-turn-1", "FIRST ANSWER: the build passed.");
    await runCauseEffect(mailbox.markTerminal(started.briefId, "completed"));
    const reported = await endTurn(agent.id, started.threadId, "task-turn-1", "completed");
    const result = reportFor("task-turn-1");
    assert.equal(reported, true, "The first task turn reports.");
    assert.equal(result.shown, "FIRST ANSWER: the build passed.", "The main chat shows the first answer.");
    assert.equal(result.queued, true, "The report also wakes the agent.");
    assert.equal(
      tasks.reportBriefs(agent.id).turnOfReport(reportMessageId("task-turn-1")),
      null,
      "A report that comes before a waiting follow-up does not link to the turn of the follow-up.",
    );
    const stillRunning = tasks.taskReport(started.taskId, "")?.stillRunning.map((entry) => entry.taskId);
    assert.deepEqual(stillRunning, [started.taskId], "The report says that the task still has the follow-up.");
    return { ...result, stillRunning };
  });

  await step("A follow-up turn that goes back to the queue sends no report", async () => {
    await runTurn(followUp.deliveryId, "task-turn-2");
    answers.set("task-turn-2", "PARTIAL");
    await runCauseEffect(mailbox.requeueRefused(followUp.deliveryId));
    const reported = await endTurn(agent.id, started.threadId, "task-turn-2", "interrupted");
    const result = reportFor("task-turn-2");
    assert.equal(reported, false, "The requeued attempt does not report.");
    assert.deepEqual(result, { shown: null, queued: false });
    return result;
  });

  await step("The answer to the follow-up also comes back", async () => {
    await runTurn(followUp.deliveryId, "task-turn-3");
    answers.set("task-turn-3", "SECOND ANSWER: the release notes are ready.");
    await runCauseEffect(mailbox.markTerminal(followUp.deliveryId, "completed"));
    const reported = await endTurn(agent.id, started.threadId, "task-turn-3", "completed");
    const result = reportFor("task-turn-3");
    assert.equal(reported, true, "The follow-up turn reports.");
    assert.equal(result.shown, "SECOND ANSWER: the release notes are ready.");
    assert.equal(result.queued, true, "The follow-up report also wakes the agent.");
    assert.equal(
      tasks.reportBriefs(agent.id).turnOfReport(reportMessageId("task-turn-3")),
      "main-turn-2",
      "The report links to the turn that sent the follow-up.",
    );
    assert.deepEqual(
      shown.map((entry) => entry.text),
      ["FIRST ANSWER: the build passed.", "SECOND ANSWER: the release notes are ready."],
      "The main chat shows both answers in order.",
    );
    const stillRunning = tasks.taskReport(started.taskId, "")?.stillRunning.map((entry) => entry.taskId);
    assert.deepEqual(stillRunning, [], "The last report does not list the finished task.");
    return { ...result, stillRunning };
  });

  const notedTexts = () =>
    tasks
      .shownReports(agent.id, conversation.ensureSnapshot(agent.id, mainThread).messages, new Set())
      .map((entry) => entry.text);

  await step("Only the answer of a cancelled report goes to the agent in the note", async () => {
    const waiting = notedTexts();
    assert.deepEqual(waiting, [], "A queued report gives the agent the answer itself.");
    const first = mailbox.deliveryForKey(`${SHOWN_TASK_REPORT_KEY_PREFIX}task-turn-1`);
    assert.ok(first);
    mailbox.cancelNow(agent.id, first.delivery.id);
    const cancelled = notedTexts();
    assert.deepEqual(cancelled, ["FIRST ANSWER: the build passed."]);
    return { waiting, cancelled };
  });

  await step("The note keeps the answer of a report that failed before the agent got it", async () => {
    const second = mailbox.deliveryForKey(`${SHOWN_TASK_REPORT_KEY_PREFIX}task-turn-3`);
    assert.ok(second);
    await runCauseEffect(mailbox.markStarting(second.delivery.id));
    assert.deepEqual(notedTexts(), ["FIRST ANSWER: the build passed."]);
    await runCauseEffect(mailbox.markTerminal(second.delivery.id, "failed"));
    const row = mailbox.getDelivery(second.delivery.id)?.delivery;
    assert.ok(row);
    conversation.ensureSnapshot(agent.id, mainThread).messages.push({
      id: row.id,
      author: "agent",
      text: row.text,
      createdAt: new Date().toISOString(),
      status: "failed",
      delivery: { ...row },
    });
    const noted = notedTexts();
    assert.deepEqual(noted, ["FIRST ANSWER: the build passed.", "SECOND ANSWER: the release notes are ready."]);
    return { status: row.status, turnId: row.turnId, noted };
  });

  await step("The shown answer has a mark only while the task works in a turn that it started itself", async () => {
    const value = await callTaskTool(agent.id, mainThread, "start_task", {
      title: "Self turn",
      brief: "Reply, then continue.",
    });
    const taskId = String(value.taskId);
    const task = threads.task(taskId);
    const brief = mailbox.queuedTaskMessages(agent.id, taskId)[0];
    assert.ok(task && brief);
    const state = () => {
      const open = tasks.snapshot(agent.id).tasks.find((entry) => entry.id === taskId);
      return {
        mark: open?.continuedAnswerId ?? null,
        works: tasks.threadWork(task.threadId)?.state === "running",
        reportSaysContinues: tasks.taskReport(taskId, "")?.continues,
      };
    };
    const startTurn = (turnId: string) => {
      conversation.ensureSnapshot(agent.id, task.threadId).activeTurnId = turnId;
      tasks.event({ type: "turn-started", agentId: agent.id, threadId: task.threadId, turnId, origin: "unknown" });
    };
    const stopTurn = async (turnId: string, status: string, origin: AgentTurnOrigin = "unknown") => {
      conversation.ensureSnapshot(agent.id, task.threadId).activeTurnId = null;
      await endTurn(agent.id, task.threadId, turnId, status, origin);
    };
    const shownId = (turnId: string) => shown.find((entry) => entry.turnId === turnId)?.messageId ?? null;
    const idle = { mark: null, works: false, reportSaysContinues: false };

    await runTurn(brief.deliveryId, "self-1");
    answers.set("self-1", "FIRST SELF ANSWER");
    await runCauseEffect(mailbox.markTerminal(brief.deliveryId, "completed"));
    await stopTurn("self-1", "completed");
    assert.ok(shownId("self-1"), "The main chat shows the first answer.");
    assert.deepEqual(state(), idle, "An idle task has no mark.");

    selfStartedTurns.add("self-2");
    startTurn("self-2");
    const during = state();
    assert.deepEqual(during, { mark: shownId("self-1"), works: true, reportSaysContinues: true });
    await stopTurn("self-2", "failed");
    assert.deepEqual(state(), idle, "A failed turn removes the mark and keeps the first answer.");

    selfStartedTurns.add("self-3");
    startTurn("self-3");
    assert.equal(state().mark, shownId("self-1"), "The next self-started turn marks the same answer.");
    answers.set("self-3", "NEWER SELF ANSWER");
    await stopTurn("self-3", "completed");
    assert.deepEqual(state(), idle, "The new answer removes the mark.");
    assert.ok(shownId("self-3"), "The new answer is a second message.");

    selfStartedTurns.add("self-4");
    startTurn("self-4");
    assert.equal(state().mark, shownId("self-3"), "Only the newest shown answer has the mark.");
    await stopTurn("self-4", "interrupted");
    startTurn("prompted-turn");
    const prompted = state();
    assert.deepEqual(prompted, { mark: null, works: true, reportSaysContinues: false });
    answers.set("prompted-turn", "ANSWER FOR THE USER");
    await stopTurn("prompted-turn", "completed", "user");
    assert.equal(shownId("prompted-turn"), null, "The answer to the user stays in the thread.");
    selfStartedTurns.add("self-5");
    startTurn("self-5");
    assert.equal(state().mark, null, "An answer from before the user's turn gets no mark again.");
    answers.set("self-5", "THIRD SELF ANSWER");
    await stopTurn("self-5", "completed");
    selfStartedTurns.add("self-6");
    startTurn("self-6");
    assert.equal(state().mark, shownId("self-5"));
    selfStartedTurns.delete("self-6");
    assert.equal(state().mark, null, "A message that joins the turn removes the mark.");
    await stopTurn("self-6", "completed", "user");
    selfStartedTurns.add("self-7");
    startTurn("self-7");
    assert.equal(state().mark, null, "The mark does not come back after a turn that took a message.");
    await stopTurn("self-7", "interrupted");
    return { during, prompted };
  });

  await step("The history tools show that a task runs or waits for a follow-up", async () => {
    const history = new HistoryTools({
      store,
      redact: (text) => text,
      capturedSteps: () => Effect.succeed(null),
      pageText: () => Effect.succeed(null),
      recentThreads: (agentId, after, limit, last) => tasks.recent(agentId, after, limit, last),
      threadWork: (threadId) => tasks.threadWork(threadId),
    });
    const value = await callTaskTool(agent.id, mainThread, "start_task", { title: "History", brief: "Do part one." });
    const taskId = String(value.taskId);
    const task = threads.task(taskId);
    const brief = mailbox.queuedTaskMessages(agent.id, taskId)[0];
    assert.ok(task && brief);
    const look = async (readerThread = mainThread) => {
      const list = toolValue(await runCauseEffect(history.threads(agent.id, readerThread, {})));
      const pages = await Promise.all(
        [
          { tool: "history_read", input: {} },
          { tool: "history_search", input: { query: "part" } },
        ].map(async ({ tool, input }) =>
          toolValue(await runCauseEffect(history.call(agent.id, task.threadId, tool, input, readerThread))),
        ),
      );
      const listed = Array.isArray(list.threads) ? list.threads.filter(isDynamicRecord) : [];
      const entry = listed.find((thread) => thread.taskId === taskId);
      assert.ok(entry, "The list has the task.");
      const stateOf = ({ running, waitingAgentMessages, outcome, previousOutcome }: DynamicRecord) => ({
        running,
        waitingAgentMessages,
        outcome,
        previousOutcome,
      });
      return {
        list: stateOf(entry),
        pages: pages.map((page) => ({ ...stateOf(page), noted: typeof page.stateNote === "string" })),
      };
    };
    const state = (known: DynamicRecord) => ({
      running: undefined,
      waitingAgentMessages: undefined,
      outcome: undefined,
      previousOutcome: undefined,
      ...known,
    });
    const both = (known: DynamicRecord) => ({
      list: state(known),
      pages: [
        { ...state(known), noted: true },
        { ...state(known), noted: true },
      ],
    });

    await runTurn(brief.deliveryId, "history-1");
    const firstTurn = await look();
    assert.deepEqual(firstTurn, both({ running: true }));
    answers.set("history-1", "Part one is done.");
    await runCauseEffect(mailbox.markTerminal(brief.deliveryId, "completed"));
    await endTurn(agent.id, task.threadId, "history-1", "completed");
    const idlePage = { ...state({}), noted: false };
    const idle = await look();
    assert.deepEqual(idle, { list: state({ outcome: "completed" }), pages: [idlePage, idlePage] });

    await callTaskTool(agent.id, mainThread, "message_task", { taskId, text: "Do part two." });
    const waits = await look();
    assert.deepEqual(waits, both({ waitingAgentMessages: 1, previousOutcome: "completed" }));
    taskHold = "task-limit";
    const held = toolValue(
      await runCauseEffect(history.call(agent.id, task.threadId, "history_read", {}, mainThread)),
    ).stateNote;
    taskHold = null;
    assert.match(String(held), /waits for a free thread/, "The note gives the reason of a wait.");
    const followUp = mailbox.queuedTaskMessages(agent.id, taskId)[0];
    assert.ok(followUp);
    await runTurn(followUp.deliveryId, "history-2");
    const runs = await look();
    assert.deepEqual(runs, both({ running: true, previousOutcome: "completed" }));
    assert.deepEqual((await look(task.threadId)).pages, [idlePage, idlePage], "The task gets no note about itself.");
    await callTaskTool(agent.id, mainThread, "message_task", { taskId, text: "Do part three." });
    const runsAndWaits = await look();
    assert.deepEqual(runsAndWaits, both({ running: true, waitingAgentMessages: 1, previousOutcome: "completed" }));

    const third = mailbox.queuedTaskMessages(agent.id, taskId)[0];
    assert.ok(third);
    mailbox.cancelNow(agent.id, third.deliveryId);
    await runCauseEffect(mailbox.markTerminal(followUp.deliveryId, "interrupted"));
    await endTurn(agent.id, task.threadId, "history-2", "interrupted");
    tasks.close(threads.task(taskId) ?? task);
    const closed = await look();
    assert.deepEqual(closed, { list: state({ outcome: "interrupted" }), pages: [idlePage, idlePage] });
    return { firstTurn, idle, waits, held, runs, runsAndWaits, closed };
  });

  await step("A shown answer for a member's request keeps the member and can end quietly", async () => {
    const value = await callTaskTool(
      agent.id,
      mainThread,
      "start_task",
      { title: "Member task", brief: "Do the member task." },
      ["member-1"],
    );
    const taskId = String(value.taskId);
    const task = threads.task(taskId);
    const brief = mailbox.queuedTaskMessages(agent.id, taskId)[0];
    assert.ok(task && brief);
    await runTurn(brief.deliveryId, "member-turn");
    answers.set("member-turn", "MEMBER ANSWER");
    await runCauseEffect(mailbox.markTerminal(brief.deliveryId, "completed"));
    await endTurn(agent.id, task.threadId, "member-turn", "completed");
    const queued = mailbox.deliveryForKey(`${SHOWN_TASK_REPORT_KEY_PREFIX}member-turn`);
    assert.ok(queued, "The report waits for the agent.");
    const result = {
      requesters: mailbox.requesterIds(queued.delivery.messageId),
      skippable: mailbox.isSkippableTaskReport(queued.delivery.id),
    };
    assert.deepEqual(result, { requesters: ["member-1"], skippable: true });
    return result;
  });

  await step("After the user stops a task of a request, its other reports do not link to the request", async () => {
    const receipt = await runCauseEffect(
      mailbox.enqueue({
        sender: { kind: "user" },
        recipientAgentIds: [agent.id],
        text: "Do both parts.",
        replyToMessageId: null,
      }),
    );
    const requestId = receipt.deliveries[0]?.id;
    assert.ok(requestId);
    await runTurn(requestId, "request-turn");
    const startTask = async (title: string, turnId: string) => {
      const value = await callTaskTool(agent.id, mainThread, "start_task", { title, brief: title }, [], turnId);
      const task = threads.task(String(value.taskId));
      const brief = mailbox.queuedTaskMessages(agent.id, String(value.taskId))[0];
      assert.ok(task && brief);
      await runTurn(brief.deliveryId, `${title}-turn`);
      return { task, deliveryId: brief.deliveryId, turnId: `${title}-turn` };
    };
    type RunningTask = Awaited<ReturnType<typeof startTask>>;
    const endTask = async ({ task, deliveryId, turnId }: RunningTask, status: "completed" | "interrupted") => {
      answers.set(turnId, "TASK ANSWER");
      await runCauseEffect(mailbox.markTerminal(deliveryId, status));
      assert.equal(await endTurn(agent.id, task.threadId, turnId, status), true, "The task reports.");
      return reportMessageId(turnId);
    };
    const linkedRequest = (messageId: string) =>
      mailbox.userRequestThroughReport(agent.id, messageId, tasks.reportBriefs(agent.id))?.delivery.id ?? null;
    const first = await startTask("part-1", "request-turn");
    const second = await startTask("part-2", "request-turn");
    await runCauseEffect(mailbox.markTerminal(requestId, "completed"));
    const firstReport = await endTask(first, "completed");
    assert.equal(linkedRequest(firstReport), requestId, "A report links to the request before any stop.");
    const firstReportDelivery = mailbox.deliveryForKey(`${SKIPPABLE_TASK_REPORT_KEY_PREFIX}part-1-turn`);
    assert.ok(firstReportDelivery);
    await runTurn(firstReportDelivery.delivery.id, "report-turn");
    const nested = await startTask("part-3", "report-turn");
    const unneeded = await startTask("part-4", "report-turn");
    await runCauseEffect(mailbox.markTerminal(firstReportDelivery.delivery.id, "completed"));
    tasks.markStopped(unneeded.task.taskId, unneeded.turnId, { byUser: false, byPerson: false });
    await runCauseEffect(mailbox.markTerminal(unneeded.deliveryId, "interrupted"));
    assert.equal(linkedRequest(firstReport), requestId, "The link stays when the agent closes a task.");
    tasks.stoppedByUser(nested.task);
    tasks.markStopped(nested.task.taskId, nested.turnId, { byUser: true, byPerson: true });
    const nestedReport = await endTask(nested, "interrupted");
    tasks.close(nested.task);
    const secondReport = await endTask(second, "completed");
    const links = [nestedReport, secondReport].map(linkedRequest);
    assert.deepEqual(
      links,
      [null, null],
      "No report links to the request after the stop, also when the task is archived.",
    );
    return { requestId, links };
  });

  await step("The report of a routine's task goes to the routine thread, also after a restart", async () => {
    const routineThread = tasks.routineThread(agent.id, "routine-1", "Batches");
    assert.ok(routineThread, "The routine has a thread.");
    const run = await runCauseEffect(
      mailbox.enqueue({
        sender: {
          kind: "routine",
          routineId: "routine-1",
          runId: "run-1",
          routineName: "Batches",
          scheduledFor: new Date().toISOString(),
        },
        taskId: routineThread.taskId,
        recipientAgentIds: [agent.id],
        text: "Do the batches.",
        idempotencyKey: "routine-run-1",
      }),
    );
    const runDelivery = run.deliveries[0];
    assert.ok(runDelivery);
    await runTurn(runDelivery.id, "routine-turn");
    const start = async (title: string) => {
      const value = toolValue(
        await runCauseEffect(
          tasks.handleTool(
            {
              threadId: routineThread.threadId,
              turnId: "routine-turn",
              callId: title,
              namespace: "openbot",
              tool: "start_task",
              arguments: { title, brief: title },
            },
            {
              agentId: agent.id,
              inExecutionThread: false,
              laneTaskId: routineThread.taskId,
              requesterIds: [],
              requestedModel: () => null,
            },
          ),
        ),
      );
      const task = threads.task(String(value.taskId));
      assert.ok(task, "The task is stored.");
      return task;
    };
    const restarted = await start("batch-1");
    const followedUp = await start("batch-2");
    await runCauseEffect(mailbox.markTerminal(runDelivery.id, "completed"));
    tasks.archiveFinishedRoutine(agent.id, routineThread.taskId);
    assert.equal(threads.task(routineThread.taskId)?.closedAt, null, "The routine thread waits for the reports.");

    const savedMailbox = new MailboxStore(join(root, "state"), store.sharedRoot, database);
    await runCauseEffect(savedMailbox.initialize());
    const savedTasks = tasksWith(savedMailbox);
    const finish = async (task: { taskId: string; threadId: string }, turnId: string) => {
      for (const { deliveryId } of savedMailbox.queuedTaskMessages(agent.id, task.taskId)) {
        await runCauseEffect(savedMailbox.markStarting(deliveryId));
        await runCauseEffect(savedMailbox.markRunning(deliveryId, turnId));
        savedTasks.event({ type: "turn-started", agentId: agent.id, threadId: task.threadId, turnId });
        await runCauseEffect(savedMailbox.markTerminal(deliveryId, "completed"));
      }
      answers.set(turnId, `${turnId} is done.`);
      savedTasks.archiveFinishedRoutine(agent.id, routineThread.taskId);
      const before = reportWork.length;
      savedTasks.event({
        type: "turn-completed",
        agentId: agent.id,
        threadId: task.threadId,
        turnId,
        status: "completed",
        origin: "agent",
      });
      await Promise.all(reportWork.slice(before));
      const delivery = [SHOWN_TASK_REPORT_KEY_PREFIX, SKIPPABLE_TASK_REPORT_KEY_PREFIX, "task-report:"]
        .map((prefix) => savedMailbox.deliveryForKey(`${prefix}${turnId}`))
        .find((entry) => entry !== null);
      assert.ok(delivery, "The task reports.");
      return {
        lane: savedMailbox.taskIdForDelivery(delivery.delivery.id),
        run: savedMailbox.routineDeliveryOfAnswer(delivery.delivery)?.delivery.id ?? null,
        shownInMainChat: shown.some((entry) => entry.turnId === turnId),
      };
    };
    const afterRestart = await finish(restarted, "batch-turn-1");
    assert.deepEqual(afterRestart, { lane: routineThread.taskId, run: runDelivery.id, shownInMainChat: false });

    toolValue(
      await runCauseEffect(
        savedTasks.handleTool(
          {
            threadId: mainThread,
            turnId: "main-follow-up",
            callId: "main-follow-up",
            namespace: "openbot",
            tool: "message_task",
            arguments: { taskId: followedUp.taskId, text: "Tell me in the main chat." },
          },
          {
            agentId: agent.id,
            inExecutionThread: false,
            laneTaskId: null,
            requesterIds: [],
            requestedModel: () => null,
          },
        ),
      ),
    );
    const afterMainFollowUp = await finish(followedUp, "batch-turn-2");
    assert.deepEqual(afterMainFollowUp, { lane: null, run: null, shownInMainChat: true });
    return { afterRestart, afterMainFollowUp };
  });

  await step("The reports of two routine runs, a stopped run and a closed thread go to the right place", async () => {
    const routineThread = tasks.routineThread(agent.id, "routine-2", "Several runs");
    assert.ok(routineThread, "The routine has a thread.");
    const runOf = async (name: string) => {
      const run = await runCauseEffect(
        mailbox.enqueue({
          sender: {
            kind: "routine",
            routineId: "routine-2",
            runId: name,
            routineName: "Several runs",
            scheduledFor: new Date().toISOString(),
          },
          taskId: routineThread.taskId,
          recipientAgentIds: [agent.id],
          text: "Do the work.",
          idempotencyKey: `several-${name}`,
        }),
      );
      const delivery = run.deliveries[0];
      assert.ok(delivery);
      await runTurn(delivery.id, `${name}-turn`);
      return delivery.id;
    };
    const start = async (title: string, turnId: string) => {
      const response = await runCauseEffect(
        tasks.handleTool(
          {
            threadId: routineThread.threadId,
            turnId,
            callId: title,
            namespace: "openbot",
            tool: "start_task",
            arguments: { title, brief: title },
          },
          {
            agentId: agent.id,
            inExecutionThread: false,
            laneTaskId: routineThread.taskId,
            requesterIds: [],
            requestedModel: () => null,
          },
        ),
      );
      const value = toolValue(response);
      const task = threads.task(String(value.taskId));
      assert.ok(task, "The task is stored.");
      return { task, note: String(value.note) };
    };
    const teammate = await runCauseEffect(
      store.createAgent({ name: "Helper", description: "Asks back", avatarSeed: "task-helper", avatarHue: null }),
    );
    const finish = async ({ task }: Awaited<ReturnType<typeof start>>) => {
      const turnId = `${task.title}-turn`;
      for (const { deliveryId } of mailbox.queuedTaskMessages(agent.id, task.taskId)) {
        await runTurn(deliveryId, turnId);
        await runCauseEffect(mailbox.markTerminal(deliveryId, "completed"));
      }
      answers.set(turnId, `${task.title} is done.`);
      await endTurn(agent.id, task.threadId, turnId, "completed");
      const queued = queuedReport(turnId);
      assert.ok(queued, "The task reports.");
      return { id: queued.delivery.id, shown: shown.some((entry) => entry.turnId === turnId) };
    };
    const laneOf = (id: string) => mailbox.taskIdForDelivery(id);

    const firstRun = await runOf("run-a");
    const first = await start("part-a1", "run-a-turn");
    const second = await start("part-a2", "run-a-turn");
    await runCauseEffect(mailbox.markTerminal(firstRun, "completed"));
    await runOf("run-b");
    const other = await start("part-b1", "run-b-turn");
    const question = await runCauseEffect(
      mailbox.enqueue({
        sender: { kind: "agent", agentId: teammate.id },
        taskId: first.task.taskId,
        recipientAgentIds: [agent.id],
        text: "Which file do you mean?",
        idempotencyKey: "teammate-question",
      }),
    );
    const questionDelivery = question.deliveries[0];
    assert.ok(questionDelivery);
    assert.equal(
      mailbox.routineRunOfBrief(agent.id, first.task.taskId)?.deliveryId,
      firstRun,
      "A question of a teammate in the task keeps the link to the run.",
    );
    await runTurn(questionDelivery.id, "question-turn");
    await runCauseEffect(mailbox.markTerminal(questionDelivery.id, "completed"));
    const reports = [await finish(first), await finish(second), await finish(other)] as const;
    const together = mailbox.ownTaskReportsToStartWith(reports[0].id).map(({ delivery }) => delivery.id);
    assert.deepEqual(together, [reports[1].id], "Only the reports of one run start in one turn.");
    assert.ok(first.note.includes("give the result in your answer to the report"), "The tool result is true here.");

    await runTurn(reports[0].id, "interrupted-report-turn");
    const later = await start("part-a3", "interrupted-report-turn");
    assert.equal(
      await runCauseEffect(mailbox.requeueAfterRestart(reports[0].id, false)),
      true,
      "The report runs again.",
    );
    const afterInterruption = await finish(later);
    const linkedRun = mailbox.routineRunOfBrief(agent.id, later.task.taskId)?.deliveryId;
    assert.equal(linkedRun, firstRun, "A task of the stopped report turn still belongs to the run.");
    assert.equal(laneOf(afterInterruption.id), routineThread.taskId);

    const stoppedRun = await runOf("run-c");
    const stopped = await start("part-c1", "run-c-turn");
    stoppedRuns.add(stoppedRun);
    const afterStop = await finish(stopped);
    assert.deepEqual({ lane: laneOf(afterStop.id), shown: afterStop.shown }, { lane: null, shown: true });

    await runCauseEffect(mailbox.returnTaskAnswers(agent.id, routineThread.taskId));
    const waiting = [reports[0], reports[1], reports[2], afterInterruption].map(({ id }) => id);
    assert.deepEqual(
      waiting.map(laneOf),
      [null, null, null, null],
      "A closed thread gives its reports to the main chat.",
    );
    const runs = waiting.map((id) => {
      const context = mailbox.getDelivery(id);
      return context && mailbox.routineDeliveryOfAnswer(context.delivery);
    });
    assert.deepEqual(runs, [null, null, null, null], "The main chat does not continue the routine.");
    return { together: together.length, afterStop };
  });

  await step("The main chat continues a thread that the user opened and gets only its own answers", async () => {
    const lead = await runCauseEffect(
      store.createAgent({ name: "Topics", description: "Has topics", avatarSeed: "user-topics", avatarHue: null }),
    );
    const chat = store.ensureThreadIdNow(lead.id);
    const topic = tasks.create(lead.id, "Garden plan", "user");
    const say = async (text: string, turnId: string, taskId = topic.taskId, memberId?: string) => {
      const receipt = await runCauseEffect(
        mailbox.enqueue({
          sender: { kind: "user" },
          taskId,
          recipientAgentIds: [lead.id],
          text,
          replyToMessageId: null,
          ...(memberId ? { senderMember: { id: memberId, name: "App" } } : {}),
        }),
      );
      const deliveryId = receipt.deliveries[0]?.id;
      assert.ok(deliveryId);
      await runTurn(deliveryId, turnId);
      return deliveryId;
    };
    const finish = async (deliveryId: string | null, turnId: string, origin: AgentTurnOrigin, status = "completed") => {
      answers.set(turnId, `${turnId} answer`);
      if (deliveryId)
        await runCauseEffect(mailbox.markTerminal(deliveryId, status === "completed" ? "completed" : "interrupted"));
      const reported = await endTurn(lead.id, topic.threadId, turnId, status, origin);
      return { reported, ...reportFor(turnId) };
    };
    const quiet = { reported: false, shown: null, queued: false };
    const answered = (turnId: string) => ({ reported: true, shown: `${turnId} answer`, queued: true });
    const refused = async (tool: string, taskId: string) => {
      const response = await runCauseEffect(
        tasks.handleTool(
          {
            threadId: chat,
            turnId: "refused",
            callId: `${tool}-${taskId}`,
            namespace: "openbot",
            tool,
            arguments: tool === "message_task" ? { taskId, text: "Continue." } : { taskId },
          },
          {
            agentId: lead.id,
            inExecutionThread: false,
            laneTaskId: null,
            requesterIds: [],
            requestedModel: () => null,
          },
        ),
      );
      return response?.success === false;
    };
    const send = async (text: string, expectsReply?: boolean) => {
      await callTaskTool(lead.id, chat, "message_task", {
        taskId: topic.taskId,
        text,
        ...(expectsReply === undefined ? {} : { expectsReply }),
      });
      const queued = mailbox.queuedTaskMessages(lead.id, topic.taskId).at(-1);
      assert.ok(queued, "The message waits for the thread.");
      return queued.deliveryId;
    };
    const promptOf = (
      deliveryId: string,
      sources: Pick<Parameters<typeof deliveryPromptInput>[1], "openThreads" | "continuesUserThread" | "taskReport">,
    ) => {
      const context = mailbox.getDelivery(deliveryId);
      assert.ok(context);
      return JSON.stringify(
        deliveryPromptInput(context, {
          agentNames: new Map([[lead.id, lead.name]]),
          snapshot: conversation.ensureSnapshot(lead.id, chat),
          routineRun: null,
          referencedMessage: undefined,
          ...sources,
        }),
      );
    };

    const own = await say("Plan the garden.", "topic-user-1");
    assert.deepEqual(await finish(own, "topic-user-1", "user"), quiet, "The user's own turn stays in the thread.");
    selfStartedTurns.add("topic-self-1");
    assert.deepEqual(await finish(null, "topic-self-1", "unknown"), quiet, "So does its background work.");

    const started = await callTaskTool(lead.id, chat, "start_task", { title: "Own task", brief: "Do it." });
    const teammateThread = await runCauseEffect(
      tasks.startForTeammate(
        lead.id,
        "From a teammate",
        () => null,
        (taskId) =>
          mailbox.enqueue({
            sender: { kind: "agent", agentId: agent.id },
            taskId,
            recipientAgentIds: [lead.id],
            text: "Please help.",
            replyToMessageId: null,
          }),
      ),
    );
    assert.equal(teammateThread.status, "started");
    const teammateTaskId = teammateThread.status === "started" ? teammateThread.taskId : "";
    const workflow = await Effect.runPromise(tasks.workflowThread(lead.id, "workflow-1", "Nightly"));
    const mcp = tasks.create(lead.id, "From an app", "user");
    await say("Work for the app.", "topic-mcp-1", mcp.taskId, mcpTaskSenderId("app-1"));
    const listed = new Map(tasks.openThreads(lead.id).map((thread) => [thread.taskId, thread.openedByUser]));
    assert.deepEqual(
      listed,
      new Map([
        [String(started.taskId), false],
        [topic.taskId, true],
      ]),
      "The note lists the agent's own task and the user's thread only.",
    );
    for (const taskId of [teammateTaskId, workflow.taskId, mcp.taskId])
      assert.equal(await refused("message_task", taskId), true, "Threads of others stay closed to the main chat.");
    assert.equal(await refused("close_task", topic.taskId), true, "The agent does not close the user's thread.");

    const edited = tasks.create(lead.id, "Edited", "user");
    const appSender = mcpTaskSenderId("app-1");
    const waiting = await runCauseEffect(
      mailbox.enqueue({
        sender: { kind: "user" },
        taskId: edited.taskId,
        recipientAgentIds: [lead.id],
        text: "From the app.",
        replyToMessageId: null,
        senderMember: { id: appSender, name: "App" },
      }),
    );
    const sentBy = (memberId: string) => mailbox.taskSender(edited.taskId, (id) => id === memberId);
    assert.equal(sentBy(appSender), appSender);
    await runCauseEffect(
      mailbox.updateQueuedMessage(lead.id, waiting.deliveries[0]?.id ?? "", "From a person.", [], [], undefined, {
        id: "person-1",
        name: "Person",
      }),
    );
    assert.equal(sentBy(appSender), null, "An edit by a person replaces the sender of a waiting message.");
    assert.equal(sentBy("person-1"), "person-1");
    tasks.close(edited);

    const request = await runCauseEffect(
      mailbox.enqueue({
        sender: { kind: "user" },
        recipientAgentIds: [lead.id],
        text: "Add roses to the garden.",
        replyToMessageId: null,
      }),
    );
    const note = promptOf(request.deliveries[0]?.id ?? "", { openThreads: tasks.openThreads(lead.id) });
    assert.match(note, /Garden plan[^;]*opened by the user/, "The note marks the thread of the user.");

    const first = await send("Add roses.");
    const brief = promptOf(first, { continuesUserThread: tasks.openedByUser(topic.taskId) });
    assert.match(brief, /The user opened this thread/);
    assert.doesNotMatch(brief, /start_task/);
    await runTurn(first, "topic-follow-1");
    assert.deepEqual(await finish(first, "topic-follow-1", "agent"), answered("topic-follow-1"));
    const reportText = promptOf(queuedReport("topic-follow-1")?.delivery.id ?? "", {
      taskReport: tasks.taskReport(topic.taskId, reportMessageId("topic-follow-1")),
    });
    assert.match(reportText, /a thread that the user opened/);
    assert.doesNotMatch(reportText, /start_task|close_task/);

    selfStartedTurns.add("topic-self-2");
    const continued = await finish(null, "topic-self-2", "unknown");
    assert.deepEqual(continued, answered("topic-self-2"), "The background work of a follow-up reports too.");

    const onlyInformation = await send("The shop moved.", false);
    await runTurn(onlyInformation, "topic-info-only");
    assert.deepEqual(
      await finish(onlyInformation, "topic-info-only", "agent"),
      quiet,
      "Information after an answered follow-up asks for no report.",
    );

    const later = await say("Show me the plan.", "topic-user-2");
    const working = () => tasks.taskReport(String(started.taskId), "")?.stillRunning.map(({ taskId }) => taskId);
    assert.ok(!working()?.includes(topic.taskId), "The user's own work does not count for the main chat.");
    const second = await send("Add tulips.");
    assert.ok(working()?.includes(topic.taskId), "A follow-up that waits counts for the main chat.");
    assert.deepEqual(await finish(later, "topic-user-2", "user"), quiet);
    await runTurn(second, "topic-follow-2");
    const steered = await say("Red ones, please.", "topic-follow-2");
    await runCauseEffect(mailbox.markTerminal(steered, "completed"));
    assert.deepEqual(
      await finish(second, "topic-follow-2", "agent"),
      answered("topic-follow-2"),
      "A message of the user in the same turn keeps the report.",
    );

    const information = await send("The shop is closed on Friday.", false);
    await runTurn(information, "topic-info");
    const informed = await say("Thanks.", "topic-info");
    await runCauseEffect(mailbox.markTerminal(informed, "completed"));
    assert.deepEqual(await finish(information, "topic-info", "agent"), quiet, "Information asks for no report.");

    tasks.close(threads.task(topic.taskId) ?? topic);
    const reopened = await send("Add a bench.");
    assert.equal(threads.task(topic.taskId)?.closedAt, null, "A message opens the archived thread again.");
    await runTurn(reopened, "topic-follow-3");
    assert.deepEqual(await finish(reopened, "topic-follow-3", "agent"), answered("topic-follow-3"));
    return { listed: [...listed], continued };
  });

  report.passed = true;
} finally {
  mkdirSync(OUT, { recursive: true });
  writeFileSync(join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
  database.close();
  await rm(root, { recursive: true, force: true });
}

process.stdout.write(`Task follow-up report E2E passed: ${join(OUT, "report.json")}\n`);
