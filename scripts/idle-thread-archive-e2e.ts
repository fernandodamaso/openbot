import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { INPUT_LIMITS } from "@openbot/contracts/input-limits";
import { finishedThreads, threadsOlderThan } from "@openbot/team-client/agent-tasks";
import { Effect } from "effect";
import { ConversationRuntime } from "../src/backend/agent/conversation-runtime";
import { AgentStore } from "../src/backend/agent-store";
import { AgentTasks, AgentThreadLimitError, IDLE_THREAD_ARCHIVE_MS } from "../src/backend/agent-tasks/agent-tasks";
import { archiveThreadsCardSpec } from "../src/backend/agent-tasks/archive-threads-card";
import { type AgentThreadRecord, AgentThreadStore } from "../src/backend/agent-threads/agent-thread-store";
import { runCauseEffect } from "../src/backend/effect-boundary";
import { MailboxStore } from "../src/backend/mailbox-store";
import { OpenBotDatabase } from "../src/backend/openbot-database";
import { agentThreadModels } from "./agent-thread-models";
import { type E2eStep, makeStep } from "./e2e-report";

const ROOT = resolve(import.meta.dirname, "..");
const OUT = join(ROOT, ".openbot-build", "idle-thread-archive-e2e");
const DAY_MS = 24 * 60 * 60_000;

const report: { passed: boolean; steps: E2eStep[] } = { passed: false, steps: [] };

const step = makeStep(report.steps);

const root = await mkdtemp(join(tmpdir(), "openbot-idle-thread-archive-"));
const database = new OpenBotDatabase(join(root, "state"));
const store = new AgentStore(join(root, "state"), join(root, "home"), database);
const mailbox = new MailboxStore(join(root, "state"), store.sharedRoot, database);
const conversation = new ConversationRuntime(
  store,
  () => {},
  () => store.list(),
);
const threads = new AgentThreadStore(database);
const busyThreads = new Set<string>();
const backgroundThreads = new Set<string>();
const threadsWaitingForUser = new Set<string>();
const archivedByHook: string[] = [];
const tasks = new AgentTasks({
  store: threads,
  mailbox,
  conversation,
  models: agentThreadModels(store),
  hooks: {
    emit: () => {},
    agent: (agentId) => store.list().find((agent) => agent.id === agentId),
    defaultTaskLimit: () => 4,
    hold: () => null,
    queued: () => {},
    messagedTask: () => {},
    reportShown: () => Effect.void,
    turnActive: (_agentId, threadId) => busyThreads.has(threadId),
    backgroundWork: (_agentId, threadId) => backgroundThreads.has(threadId),
    waitsForUser: (_agentId, threadId) => threadsWaitingForUser.has(threadId),
    activeRoutineIds: () => new Set(),
    archived: (_agentId, archived) =>
      Effect.sync(() => {
        archivedByHook.push(...archived.map((task) => task.taskId));
      }),
    turnAnswer: () => null,
    closeTask: () => Effect.void,
    fork: (work) => {
      Effect.runFork(work);
    },
  },
});

function lastActivity(task: AgentThreadRecord, at: number): void {
  database.connection
    .prepare("UPDATE projection_agent_threads SET updated_at = ? WHERE thread_id = ?")
    .run(new Date(at).toISOString(), task.threadId);
}

function isOpen(task: AgentThreadRecord): boolean {
  return threads.task(task.taskId)?.closedAt === null;
}

function openOrdinary(agentId: string): number {
  return threads.openTaskIds(agentId, "ordinary").length;
}

async function newAgent(name: string) {
  return runCauseEffect(
    store.createAgent({ name, description: "Keeps many threads", avatarSeed: name.toLowerCase(), avatarHue: null }),
  );
}

async function holdRequest(requesterId: string, agentId: string, task: AgentThreadRecord): Promise<void> {
  const request = await runCauseEffect(
    mailbox.enqueue({
      sender: { kind: "agent", agentId: requesterId },
      recipientAgentIds: [agentId],
      text: "Send me the numbers.",
      replyToMessageId: null,
    }),
  );
  const brief = await runCauseEffect(
    mailbox.enqueue({
      sender: { kind: "agent", agentId },
      recipientAgentIds: [agentId],
      text: "Get the numbers.",
      taskId: task.taskId,
      heldRequestIds: [request.messageId],
      replyToMessageId: null,
    }),
  );
  for (const { id } of [...request.deliveries, ...brief.deliveries]) {
    await runCauseEffect(mailbox.markStarting(id));
    await runCauseEffect(mailbox.markTerminal(id, "completed"));
  }
}

try {
  await runCauseEffect(store.initialize());
  await runCauseEffect(mailbox.initialize());
  const now = Date.now();
  const longAgo = now - IDLE_THREAD_ARCHIVE_MS - DAY_MS;

  await step("The sweep archives only finished threads with no activity for 14 days", async () => {
    const agent = await newAgent("Sweeper");
    const oldIdle = tasks.create(agent.id, "Old finished question", "user");
    const oldAgentStarted = tasks.create(agent.id, "Old finished job", "agent");
    const recent = tasks.create(agent.id, "Recent question", "user");
    const almostOld = tasks.create(agent.id, "Thirteen days quiet", "user");
    const oldWaiting = tasks.create(agent.id, "Old question waiting for me", "user");
    const oldRunning = tasks.create(agent.id, "Old long job", "user");
    const oldBackground = tasks.create(agent.id, "Old job with a background shell", "user");
    const routine = tasks.routineThread(agent.id, "daily-report", "Daily report");
    assert.ok(routine);
    for (const task of [oldIdle, oldAgentStarted, oldWaiting, oldRunning, oldBackground, routine])
      lastActivity(task, longAgo);
    lastActivity(almostOld, now - IDLE_THREAD_ARCHIVE_MS + DAY_MS);
    threadsWaitingForUser.add(oldWaiting.threadId);
    busyThreads.add(oldRunning.threadId);
    backgroundThreads.add(oldBackground.threadId);

    tasks.archiveIdleThreads([agent.id], now);

    assert.equal(isOpen(oldIdle), false, "An old finished user thread is archived.");
    assert.equal(isOpen(oldAgentStarted), false, "An old finished agent thread is archived.");
    assert.equal(isOpen(recent), true, "A recent thread stays open.");
    assert.equal(isOpen(almostOld), true, "A thread quiet for 13 days stays open.");
    assert.equal(isOpen(oldWaiting), true, "A thread that waits for the user stays open.");
    assert.equal(isOpen(oldRunning), true, "A running thread stays open.");
    assert.equal(isOpen(oldBackground), true, "A thread with background work stays open.");
    assert.equal(isOpen(routine), true, "A routine thread is not part of the sweep.");
    assert.deepEqual(archivedByHook.sort(), [oldIdle.taskId, oldAgentStarted.taskId].sort());
    const snapshot = tasks.snapshot(agent.id);
    assert.equal(snapshot.tasks.find((task) => task.id === oldIdle.taskId)?.state, "closed");

    tasks.reopen(threads.task(oldIdle.taskId) ?? oldIdle);
    assert.equal(isOpen(oldIdle), true, "An archived thread can be restored.");
    tasks.archiveIdleThreads([agent.id], Date.now());
    assert.equal(isOpen(oldIdle), true, "A restored thread counts as new activity.");
    threadsWaitingForUser.clear();
    busyThreads.clear();
    backgroundThreads.clear();
    return { archived: archivedByHook.length };
  });

  await step("A new thread at the limit archives the oldest finished thread", async () => {
    archivedByHook.length = 0;
    const agent = await newAgent("Busy");
    const open = Array.from({ length: INPUT_LIMITS.agentTasks }, (_, index) => {
      const task = tasks.create(agent.id, `Topic ${index}`, "user");
      lastActivity(task, now - (INPUT_LIMITS.agentTasks - index) * 60_000);
      return task;
    });
    const [oldest, secondOldest, thirdOldest] = open;
    assert.ok(oldest && secondOldest && thirdOldest);
    threadsWaitingForUser.add(oldest.threadId);
    busyThreads.add(secondOldest.threadId);

    const created = tasks.create(agent.id, "One more topic", "user");

    assert.equal(isOpen(created), true);
    assert.equal(openOrdinary(agent.id), INPUT_LIMITS.agentTasks, "The agent keeps the limit.");
    assert.equal(isOpen(oldest), true, "A thread that waits for the user is not archived.");
    assert.equal(isOpen(secondOldest), true, "A running thread is not archived.");
    assert.equal(isOpen(thirdOldest), false, "The oldest finished thread is archived.");
    assert.deepEqual(archivedByHook, [thirdOldest.taskId]);

    const fourthOldest = open[3];
    assert.ok(fourthOldest);
    tasks.restore(threads.task(thirdOldest.taskId) ?? thirdOldest);
    assert.equal(isOpen(thirdOldest), true, "The user can restore an archived thread at the limit.");
    assert.equal(isOpen(fourthOldest), false, "Restore archives the next oldest finished thread.");
    assert.equal(openOrdinary(agent.id), INPUT_LIMITS.agentTasks, "The agent keeps the limit after a restore.");
    busyThreads.clear();
    threadsWaitingForUser.clear();
    return { archived: thirdOldest.title, archivedOnRestore: fourthOldest.title };
  });

  await step("A new thread still fails when no open thread is finished", async () => {
    const agent = await newAgent("Waiting");
    const open = Array.from({ length: INPUT_LIMITS.agentTasks }, (_, index) =>
      tasks.create(agent.id, `Question ${index}`, "user"),
    );
    for (const task of open) threadsWaitingForUser.add(task.threadId);
    assert.throws(() => tasks.create(agent.id, "No room", "user"), AgentThreadLimitError);
    assert.ok(open.every(isOpen), "No thread that waits for the user is archived.");
    threadsWaitingForUser.clear();
    return { open: openOrdinary(agent.id) };
  });

  await step("A thread that a teammate starts keeps a started thread that waits for the user", async () => {
    const agent = await newAgent("Helper");
    const open = Array.from({ length: INPUT_LIMITS.agentTasks - 1 }, (_, index) => {
      const task = tasks.create(agent.id, `Job ${index}`, "agent");
      lastActivity(task, now - (INPUT_LIMITS.agentTasks - index) * 60_000);
      return task;
    });
    const [oldest, secondOldest] = open;
    assert.ok(oldest && secondOldest);
    threadsWaitingForUser.add(oldest.threadId);
    const started = await Effect.runPromise(
      tasks.startForTeammate(
        agent.id,
        "One more job",
        () => null,
        () => Effect.void,
      ),
    );
    assert.equal(started.status, "started");
    assert.equal(isOpen(oldest), true, "A started thread that waits for the user is not archived.");
    assert.equal(isOpen(secondOldest), false, "The next oldest finished thread is archived.");
    threadsWaitingForUser.clear();
    return { kept: oldest.title, archived: secondOldest.title };
  });

  await step(
    "An agent archives its finished threads after approval, also user and routine threads (#20455)",
    async () => {
      archivedByHook.length = 0;
      const agent = await newAgent("Tidy");
      const other = await newAgent("Neighbour");
      const byUser = tasks.create(agent.id, "Fix the *login* [redirect]", "user");
      const byAgent = tasks.create(agent.id, "Compare tools", "agent");
      const routine = tasks.routineThread(agent.id, "morning-brief", "Morning brief");
      const running = tasks.create(agent.id, "Still running", "user");
      const waiting = tasks.create(agent.id, "Waits for the user", "user");
      const background = tasks.create(agent.id, "Background shell", "user");
      const archived = tasks.create(agent.id, "Archived before", "user");
      const foreign = tasks.create(other.id, "Thread of another agent", "user");
      assert.ok(routine);
      tasks.close(archived);
      busyThreads.add(running.threadId);
      threadsWaitingForUser.add(waiting.threadId);
      backgroundThreads.add(background.threadId);
      const asked = [byUser, byAgent, routine, running, waiting, background, archived, foreign, byUser];
      const ids = [...asked.map((task) => task.taskId), "main", "unknown"];

      const shown = tasks.idleThreads(agent.id, ids);
      const finished = [byUser, byAgent, routine].map((task) => task.taskId);
      assert.deepEqual(shown.map((task) => task.taskId).sort(), [...finished].sort(), "Only finished threads show.");
      assert.ok([byUser, byAgent, routine].every(isOpen), "The card alone archives nothing.");
      const card = archiveThreadsCardSpec(shown);
      assert.ok(card?.type === "confirm");
      assert.equal(card.title, "Archive 3 finished threads?");
      assert.equal(
        tasks.whyNotArchivable(agent.id, ids),
        [
          `${running.taskId}: still works, or has a message that waits to start.`,
          `${waiting.taskId}: waits for an answer from the user.`,
          `${background.taskId}: has background work that still runs.`,
          `${archived.taskId}: already archived.`,
          `${foreign.taskId}, unknown: not one of your threads, use a taskId from history_search.`,
          "main: your main chat, which cannot be archived.",
        ].join(" "),
        "Each thread that is not on the card has its own reason (#40293).",
      );
      assert.ok(card.preview?.includes("- Fix the \\*login\\* \\[redirect\\]"), "A title shows as plain text.");

      busyThreads.add(byUser.threadId);
      const done = tasks.archiveIdle(agent.id, finished);
      assert.deepEqual(done.map((task) => task.taskId).sort(), [byAgent.taskId, routine.taskId].sort());
      assert.equal(isOpen(byUser), true, "A thread that started again after the card stays open.");
      assert.equal(isOpen(byAgent), false);
      assert.equal(isOpen(routine), false);
      assert.ok([running, waiting, background, foreign].every(isOpen), "Other threads stay open.");
      assert.deepEqual([...archivedByHook].sort(), done.map((task) => task.taskId).sort());
      assert.deepEqual(tasks.archiveIdle(agent.id, finished), [], "A second approval archives nothing.");

      for (const task of done) tasks.restore(threads.task(task.taskId) ?? task);
      assert.ok([byAgent, routine].every(isOpen), "Undo opens the threads again.");
      busyThreads.clear();
      threadsWaitingForUser.clear();
      backgroundThreads.clear();
      return { shown: shown.length, archived: done.length };
    },
  );

  await step("A finished routine thread that waits for a teammate says so (#40293)", async () => {
    const agent = await newAgent("Asker");
    const teammate = await newAgent("Ann");
    const routine = tasks.routineThread(agent.id, "ask-ann", "Ask Ann");
    assert.ok(routine);
    assert.equal(tasks.threadWork(routine.threadId)?.openWork, null);
    await runCauseEffect(
      mailbox.enqueue({
        sender: { kind: "agent", agentId: agent.id },
        senderTaskId: routine.taskId,
        recipientAgentIds: [teammate.id],
        text: "Send me the numbers.",
        replyToMessageId: null,
      }),
    );
    const openWork = "waits for a reply from Ann";
    assert.equal(tasks.threadWork(routine.threadId)?.openWork, openWork);
    assert.deepEqual(tasks.idleThreads(agent.id, [routine.taskId]), [], "The thread stays off the card.");
    assert.equal(tasks.whyNotArchivable(agent.id, [routine.taskId]), `${routine.taskId}: ${openWork}.`);
    tasks.close(routine);
    assert.equal(tasks.threadWork(routine.threadId)?.openWork, null, "An archived thread has no open work.");
    return { openWork };
  });

  await step("A finished thread that owes only a deleted agent an answer is archived (#41741)", async () => {
    const worker = await newAgent("Worker");
    const deleted = await newAgent("Deleted");
    const kept = await newAgent("Kept");
    const openHeldThreads = async (requesterId: string) => {
      const swept = tasks.create(worker.id, "Swept", "user");
      const routine = tasks.routineThread(worker.id, `routine-${requesterId}`, "Routine");
      const workflow = await Effect.runPromise(tasks.workflowThread(worker.id, `workflow-${requesterId}`, "Workflow"));
      const started = tasks.create(worker.id, "Started", "agent");
      assert.ok(routine);
      const held = { swept, routine, workflow, started };
      for (const task of Object.values(held)) await holdRequest(requesterId, worker.id, task);
      return held;
    };
    const owedToDeleted = await openHeldThreads(deleted.id);
    const owedToKept = await openHeldThreads(kept.id);
    assert.deepEqual(tasks.idleThreads(worker.id, [owedToDeleted.swept.taskId]), [], "The requester still exists.");
    await runCauseEffect(mailbox.deleteAgentData(deleted.id));
    await runCauseEffect(store.deleteAgent(deleted.id));

    for (const { swept } of [owedToDeleted, owedToKept]) lastActivity(swept, longAgo);
    tasks.archiveIdleThreads([worker.id], now);
    for (const { routine } of [owedToDeleted, owedToKept]) tasks.archiveFinishedRoutine(worker.id, routine.taskId);
    for (const { workflow, started } of [owedToDeleted, owedToKept])
      for (const task of [workflow, started]) lastActivity(task, now - (task === owedToKept.workflow ? 2 : 1) * DAY_MS);
    while (openOrdinary(worker.id) < INPUT_LIMITS.agentTasks)
      threadsWaitingForUser.add(tasks.create(worker.id, "Waits for the user", "user").threadId);
    await Effect.runPromise(Effect.exit(tasks.workflowThread(worker.id, "workflow-new", "New workflow")));
    await Effect.runPromise(
      tasks.startForTeammate(
        worker.id,
        "New job",
        () => null,
        () => Effect.void,
      ),
    );
    const open = (held: typeof owedToDeleted) =>
      Object.entries(held).flatMap(([name, task]) => (isOpen(task) ? [name] : []));
    const stillOpen = { owedToDeleted: open(owedToDeleted), owedToKept: open(owedToKept) };
    assert.deepEqual(stillOpen, {
      owedToDeleted: [],
      owedToKept: ["swept", "routine", "workflow", "started"],
    });
    assert.equal(
      tasks.whyNotArchivable(worker.id, [owedToKept.swept.taskId]),
      `${owedToKept.swept.taskId}: still owes a teammate an answer.`,
    );
    threadsWaitingForUser.clear();
    return stillOpen;
  });

  await step("The user archives finished threads by age, and Undo opens them again (#21328)", async () => {
    archivedByHook.length = 0;
    const agent = await newAgent("Gardener");
    const today = tasks.create(agent.id, "Asked today", "user");
    const twoDays = tasks.create(agent.id, "Two days quiet", "user");
    const tenDays = tasks.create(agent.id, "Ten days quiet", "agent");
    const unread = tasks.create(agent.id, "Unread reply", "user");
    const running = tasks.create(agent.id, "Runs again", "user");
    const routine = tasks.routineThread(agent.id, "weekly-report", "Weekly report");
    assert.ok(routine);
    lastActivity(twoDays, now - 2 * DAY_MS);
    for (const task of [tenDays, unread, running, routine]) lastActivity(task, now - 10 * DAY_MS);
    const shown = finishedThreads(tasks.snapshot(agent.id).tasks, (task) => (task.id === unread.taskId ? 1 : 0));
    const ids = (days: 0 | 1 | 3 | 7) =>
      threadsOlderThan(shown, days, now + 1_000)
        .map((task) => task.id)
        .sort();
    const sorted = (...expected: AgentThreadRecord[]) => expected.map((task) => task.taskId).sort();
    assert.deepEqual(ids(7), sorted(tenDays, running), "Unread and routine threads are not offered.");
    assert.deepEqual(ids(3), sorted(tenDays, running));
    assert.deepEqual(ids(1), sorted(twoDays, tenDays, running));
    assert.deepEqual(ids(0), sorted(today, twoDays, tenDays, running));

    busyThreads.add(running.threadId);
    const done = tasks.archiveIdle(agent.id, ids(1));
    assert.deepEqual(sorted(...done), sorted(twoDays, tenDays));
    assert.ok([today, unread, running, routine].every(isOpen), "A thread that runs again is not stopped.");
    for (const task of done) tasks.restore(threads.task(task.taskId) ?? task);
    assert.ok([twoDays, tenDays].every(isOpen), "Undo opens the threads again.");
    busyThreads.clear();
    return { offered: ids(0).length, archived: done.length };
  });

  await step("Lost work and a failed or stopped turn keep the thread time (#29937)", async () => {
    const agent = await newAgent("Tickets");
    const requester = await newAgent("Lead");
    const task = tasks.create(agent.id, "Ticket", "user");
    await holdRequest(requester.id, agent.id, task);
    const earlier = now - DAY_MS;
    const stored = () => {
      const record = threads.task(task.taskId);
      assert.ok(record);
      return { outcome: record.outcome, moved: Date.parse(record.updatedAt) !== earlier };
    };
    const endTurn = (status: "completed" | "failed" | "interrupted") => {
      lastActivity(task, earlier);
      const event = { agentId: agent.id, threadId: task.threadId, turnId: `turn-${status}`, origin: "user" } as const;
      assert.ok(tasks.event({ type: "turn-completed", ...event, status, quiet: true }));
      return stored();
    };

    lastActivity(task, earlier);
    await runCauseEffect(tasks.releaseAfterLostWork(task.taskId));
    const hostStart = stored();
    assert.deepEqual(hostStart, { outcome: "interrupted", moved: false }, "A host start keeps the time.");
    const failed = endTurn("failed");
    assert.deepEqual(failed, { outcome: "failed", moved: false });
    const stopped = endTurn("interrupted");
    assert.deepEqual(stopped, { outcome: "interrupted", moved: false });

    const listed = (after: number) =>
      threads.recent(agent.id, new Date(after).toISOString(), 10).some((record) => record.taskId === task.taskId);
    assert.equal(listed(earlier + 1_000), false, "A window with no message leaves the thread out.");
    database.persistConversation(
      {
        agentId: agent.id,
        threadId: task.threadId,
        activeTurnId: null,
        revision: 0,
        messages: [
          {
            id: "partial-answer",
            turnId: "turn-interrupted",
            author: "assistant",
            source: "assistant",
            text: "Half of the ticket is done.",
            createdAt: new Date(earlier + 60_000).toISOString(),
            status: "completed",
          },
        ],
      },
      "conversation.seeded",
    );
    assert.equal(stored().moved, false);
    assert.equal(listed(earlier + 1_000), true, "history_search finds a message of a stopped turn in its window.");
    assert.equal(listed(earlier + 120_000), false, "The message is before the window.");

    const completed = endTurn("completed");
    assert.deepEqual(completed, { outcome: "completed", moved: true }, "An answer moves the thread up.");
    lastActivity(task, earlier);
    assert.ok(tasks.event({ type: "turn-started", agentId: agent.id, threadId: task.threadId, turnId: "turn-next" }));
    assert.equal(stored().moved, true, "A new turn moves the thread up.");
    return { hostStart, failed, stopped, completed };
  });

  report.passed = true;
} finally {
  conversation.dispose();
  database.close();
  await rm(root, { recursive: true, force: true });
  mkdirSync(OUT, { recursive: true });
  writeFileSync(join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
  process.stdout.write(`Report: ${join(OUT, "report.json")}\n`);
}
