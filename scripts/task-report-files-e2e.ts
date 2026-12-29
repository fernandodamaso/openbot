import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import { join, resolve } from "node:path";
import type { AttachmentSummary, ConversationMessage } from "@openbot/contracts/ipc";
import { Effect } from "effect";
import { AttachmentGateway } from "../src/backend/agent/attachment-gateway";
import { runCauseEffect } from "../src/backend/effect-boundary";
import { SHOWN_TASK_REPORT_KEY_PREFIX } from "../src/backend/mailbox-store";
import { type E2eStep, makeStep } from "./e2e-report";
import { taskTestBench, toolValue } from "./task-test-bench";

const ROOT = resolve(import.meta.dirname, "..");
const OUT = join(ROOT, ".openbot-build", "task-report-files-e2e");
const LONG_ANSWER = `DONE ${"x".repeat(6100)}`;

const report: { passed: boolean; steps: E2eStep[] } = { passed: false, steps: [] };
const step = makeStep(report.steps);

let routineReportThread: string | null = null;
const { root, database, store, mailbox, conversation, threads, answers, reportWork, tasks } = await taskTestBench(
  "openbot-task-report-files-",
  { routineReportThread: (_agentId, _deliveryId, runThreadId) => routineReportThread ?? runThreadId },
);

let call = 0;

async function startTask(
  agentId: string,
  mainThread: string,
  title: string,
  routineRun?: { taskId: string; turnId: string },
) {
  call += 1;
  const value = toolValue(
    await runCauseEffect(
      tasks.handleTool(
        {
          threadId: mainThread,
          turnId: routineRun?.turnId ?? `main-turn-${call}`,
          callId: `call-${call}`,
          namespace: "openbot",
          tool: "start_task",
          arguments: { title, brief: `${title}: attach the files.` },
        },
        {
          agentId,
          inExecutionThread: false,
          laneTaskId: routineRun?.taskId ?? null,
          requesterIds: [],
          requestedModel: () => null,
        },
      ),
    ),
  );
  const taskId = String(value.taskId);
  const task = threads.task(taskId);
  assert.ok(task, "The task is stored.");
  const brief = mailbox.queuedTaskMessages(agentId, taskId)[0];
  assert.ok(brief, "The brief waits for the task.");
  return { taskId, threadId: task.threadId, briefId: brief.deliveryId };
}

async function attachInTask(
  agentId: string,
  taskThreadId: string,
  turnId: string,
  groups: readonly number[],
  label: string,
  missing = 0,
  laterMs = 0,
) {
  const snapshot = conversation.ensureSnapshot(agentId, taskThreadId);
  const staged: string[] = [];
  let index = 0;
  for (const [groupIndex, size] of groups.entries()) {
    const attachments: AttachmentSummary[] = [];
    for (let file = 0; file < size; file += 1) {
      index += 1;
      const sourcePath = join(root, `${label}-${index}.txt`);
      writeFileSync(sourcePath, `${label} file ${index}\n`);
      const copy = await runCauseEffect(
        mailbox.stageGenerated({
          sourcePath,
          name: `${label}-${index}.txt`,
          mimeType: "text/plain",
          ownerAgentId: agentId,
          ownerThreadId: taskThreadId,
        }),
      );
      staged.push(copy.id);
      attachments.push(copy);
    }
    for (let file = 0; file < (groupIndex === 0 ? missing : 0); file += 1) {
      const first = attachments[0];
      assert.ok(first, "A group with a missing file also has a stored file.");
      attachments.push({ ...first, id: `${label}-missing-${file}`, name: `${label}-missing-${file}.txt` });
    }
    const message: ConversationMessage = {
      id: `${label}-attachments-${groupIndex}`,
      turnId,
      author: "assistant",
      source: "assistant",
      text: "",
      createdAt: new Date(Date.now() + laterMs + groupIndex).toISOString(),
      status: "completed",
      itemType: "agent_attachment",
      attachments,
    };
    snapshot.messages.push(message);
  }
  snapshot.revision = mailbox.persistGeneratedAttachmentsWithConversation(
    snapshot,
    "e2e.task-files",
    {},
    staged,
  ).revision;
  return index;
}

async function finishTask(
  agentId: string,
  started: { taskId: string; threadId: string; briefId: string },
  turnId: string,
  answer = LONG_ANSWER,
): Promise<void> {
  answers.set(turnId, answer);
  await runCauseEffect(mailbox.markTerminal(started.briefId, "completed"));
  const before = reportWork.length;
  tasks.event({
    type: "turn-completed",
    agentId,
    threadId: started.threadId,
    turnId,
    status: "completed",
    origin: "agent",
  });
  const work = reportWork.slice(before);
  assert.ok(work.length > 0, "The task turn reports.");
  await Promise.all(work);
}

function mainChatFiles(agentId: string, mainThread: string, label: string): string[] {
  return conversation
    .ensureSnapshot(agentId, mainThread)
    .messages.flatMap((message) => (message.attachments ?? []).map((attachment) => attachment.name))
    .filter((name) => name.startsWith(`${label}-`));
}

function noteFor(taskId: string, turnId: string): boolean | undefined {
  const delivery = mailbox.deliveryForKey(`task-report:${turnId}`);
  assert.ok(delivery, "The report is queued for the agent.");
  assert.equal(
    mailbox.isSkippableTaskReport(delivery.delivery.id),
    false,
    "The agent cannot skip a report of a task with files.",
  );
  return tasks.taskReport(taskId, delivery.delivery.messageId)?.resultsShown;
}

try {
  await runCauseEffect(store.initialize());
  await runCauseEffect(mailbox.initialize());
  const agent = await runCauseEffect(
    store.createAgent({ name: "Lead", description: "Starts tasks", avatarSeed: "task-files", avatarHue: null }),
  );
  const mainThread = store.ensureThreadIdNow(agent.id);

  await step("A generated file that OpenBot cannot save is a typed failure and leaves no message", async () => {
    const gateway = new AttachmentGateway({
      conversation,
      mailbox,
      sharedRoot: store.sharedRoot,
      hooks: { emit: () => {}, emitError: () => {} },
    });
    const saved = await Effect.runPromise(
      Effect.result(
        gateway.addGeneratedMessage({
          agentId: agent.id,
          threadId: mainThread,
          turnId: "unsaved-turn",
          messageId: "unsaved-message",
          file: { bytes: new TextEncoder().encode("unsaved"), name: "unsaved.txt", mimeType: "text/plain" },
          text: "",
          itemType: "agent_attachment",
          eventType: "e2e.unsaved-file",
          detail: () => {
            throw new Error("The disk is full.");
          },
        }),
      ),
    );
    assert.equal(saved._tag, "Failure", "The caller can handle the failure.");
    const messages = conversation.ensureSnapshot(agent.id, mainThread).messages;
    assert.ok(!messages.some((message) => message.id === "unsaved-message"), "The chat has no message for the file.");
    return { result: saved._tag };
  });

  await step("A task attaches 3 files: all go to the main chat, and the report has the note", async () => {
    const started = await startTask(agent.id, mainThread, "Three files");
    await runCauseEffect(mailbox.markStarting(started.briefId));
    await runCauseEffect(mailbox.markRunning(started.briefId, "few-turn"));
    const attached = await attachInTask(agent.id, started.threadId, "few-turn", [3], "few");
    await finishTask(agent.id, started, "few-turn");
    const files = mainChatFiles(agent.id, mainThread, "few");
    assert.deepEqual(files, ["few-1.txt", "few-2.txt", "few-3.txt"], "The main chat shows each file once, in order.");
    const note = noteFor(started.taskId, "few-turn");
    assert.equal(note, true, "The report tells the agent that the files are in its chat.");
    return { attached, files, note };
  });

  await step("A task attaches 12 files: the newest 10 go to the main chat, and the report has no note", async () => {
    const started = await startTask(agent.id, mainThread, "Twelve files");
    await runCauseEffect(mailbox.markStarting(started.briefId));
    await runCauseEffect(mailbox.markRunning(started.briefId, "many-turn"));
    const attached = await attachInTask(agent.id, started.threadId, "many-turn", [10, 2], "many");
    await finishTask(agent.id, started, "many-turn");
    const files = mainChatFiles(agent.id, mainThread, "many");
    assert.deepEqual(
      files,
      Array.from({ length: 10 }, (_, index) => `many-${index + 3}.txt`),
      "The main chat shows the newest 10 files, in order.",
    );
    const note = noteFor(started.taskId, "many-turn");
    assert.equal(note, false, "The report does not say that all files are in the chat.");
    const afterRestart = tasks.taskReport(started.taskId, "")?.resultsShown;
    assert.equal(afterRestart, false, "The fallback check also leaves out the note.");
    return { attached, files, note, afterRestart };
  });

  await step("A message waits in a task that attached files: the agent still cannot skip the report", async () => {
    const started = await startTask(agent.id, mainThread, "Waiting message");
    await runCauseEffect(mailbox.markStarting(started.briefId));
    await runCauseEffect(mailbox.markRunning(started.briefId, "waiting-turn"));
    const attached = await attachInTask(agent.id, started.threadId, "waiting-turn", [2], "waiting");
    conversation.ensureSnapshot(agent.id, started.threadId).messages.push({
      id: "waiting-user-message",
      author: "user",
      text: "Also check the second list.",
      createdAt: new Date(Date.now() + 1000).toISOString(),
      status: "completed",
    });
    await finishTask(agent.id, started, "waiting-turn");
    noteFor(started.taskId, "waiting-turn");
    return { attached };
  });

  await step("A message waits between two parts of a turn with files: all files show, and the note stays", async () => {
    const started = await startTask(agent.id, mainThread, "Two parts");
    await runCauseEffect(mailbox.markStarting(started.briefId));
    await runCauseEffect(mailbox.markRunning(started.briefId, "parts-turn"));
    await attachInTask(agent.id, started.threadId, "parts-turn", [1], "parts");
    const person = { author: "user", status: "completed" } as const;
    const after = (ms: number) => new Date(Date.now() + ms).toISOString();
    conversation.ensureSnapshot(agent.id, started.threadId).messages.push(
      {
        ...person,
        id: "parts-waiting",
        text: "Later, check the second list.",
        createdAt: after(1000),
        delivery: { id: "parts-waiting", status: "queued", position: 1 },
      },
      {
        ...person,
        id: "parts-joined",
        turnId: "parts-turn",
        text: "Add a summary.",
        createdAt: after(2000),
        steered: true,
      },
    );
    await attachInTask(agent.id, started.threadId, "parts-turn", [1], "parts-summary", 0, 3000);
    await finishTask(agent.id, started, "parts-turn");
    const files = mainChatFiles(agent.id, mainThread, "parts");
    assert.deepEqual(files, ["parts-1.txt", "parts-summary-1.txt"], "The main chat shows the files of both parts.");
    const note = noteFor(started.taskId, "parts-turn");
    assert.equal(note, true, "The report tells the agent that the files are in its chat.");
    return { files, note };
  });

  await step("A task attaches a file that cannot be read: the report has no note", async () => {
    const started = await startTask(agent.id, mainThread, "One missing file");
    await runCauseEffect(mailbox.markStarting(started.briefId));
    await runCauseEffect(mailbox.markRunning(started.briefId, "missing-turn"));
    const attached = await attachInTask(agent.id, started.threadId, "missing-turn", [1], "gap", 1);
    await finishTask(agent.id, started, "missing-turn");
    const files = mainChatFiles(agent.id, mainThread, "gap");
    assert.deepEqual(files, ["gap-1.txt"], "The main chat shows the file that can be read.");
    const note = noteFor(started.taskId, "missing-turn");
    assert.equal(note, false, "The report does not say that all files are in the chat.");
    return { attached, files, note };
  });

  await step("A short answer with files shows, and the agent can skip only a report with all files shown", async () => {
    const outcomes: { files: string[]; skippable: boolean }[] = [];
    for (const [label, missing] of [
      ["short", 0],
      ["short-gap", 1],
    ] as const) {
      const started = await startTask(agent.id, mainThread, `Task ${label}`);
      const turnId = `${label}-turn`;
      await runCauseEffect(mailbox.markStarting(started.briefId));
      await runCauseEffect(mailbox.markRunning(started.briefId, turnId));
      await attachInTask(agent.id, started.threadId, turnId, [1], label, missing);
      await finishTask(agent.id, started, turnId, "The file is ready.");
      const queued =
        mailbox.deliveryForKey(`${SHOWN_TASK_REPORT_KEY_PREFIX}${turnId}`) ??
        mailbox.deliveryForKey(`task-report:${turnId}`);
      assert.ok(queued, "The report waits for the agent.");
      outcomes.push({
        files: mainChatFiles(agent.id, mainThread, label).filter((name) => name === `${label}-1.txt`),
        skippable: mailbox.isSkippableTaskReport(queued.delivery.id),
      });
    }
    assert.deepEqual(outcomes, [
      { files: ["short-1.txt"], skippable: true },
      { files: ["short-gap-1.txt"], skippable: false },
    ]);
    const noted = tasks
      .shownReports(agent.id, conversation.ensureSnapshot(agent.id, mainThread).messages, new Set())
      .map((entry) => entry.text);
    assert.deepEqual(noted, [], "The note leaves out an answer that its report gives to the agent.");
    return outcomes;
  });

  await step("Files of a task that a routine run started go to the place where the run reports", async () => {
    const routineThread = tasks.routineThread(agent.id, "routine-files", "Files");
    assert.ok(routineThread, "The routine has a thread.");
    const run = await runCauseEffect(
      mailbox.enqueue({
        sender: {
          kind: "routine",
          routineId: "routine-files",
          runId: "run-files",
          routineName: "Files",
          scheduledFor: new Date().toISOString(),
        },
        taskId: routineThread.taskId,
        recipientAgentIds: [agent.id],
        text: "Make the files.",
        idempotencyKey: "routine-run-files",
      }),
    );
    const delivery = run.deliveries[0];
    assert.ok(delivery);
    await runCauseEffect(mailbox.markStarting(delivery.id));
    await runCauseEffect(mailbox.markRunning(delivery.id, "routine-files-turn"));
    const filesFor = async (label: string, reportThread: string | null) => {
      routineReportThread = reportThread;
      const started = await startTask(agent.id, mainThread, label, {
        taskId: routineThread.taskId,
        turnId: "routine-files-turn",
      });
      await attachInTask(agent.id, started.threadId, `${label}-turn`, [2], label);
      await finishTask(agent.id, started, `${label}-turn`);
      return {
        mainChat: mainChatFiles(agent.id, mainThread, label).length,
        routineThread: mainChatFiles(agent.id, routineThread.threadId, label).length,
        note: noteFor(started.taskId, `${label}-turn`),
        noteAgain: () => noteFor(started.taskId, `${label}-turn`),
      };
    };
    const { noteAgain: threadNote, ...reportsInThread } = await filesFor("routine-thread", null);
    const { noteAgain: chatNote, ...reportsInChat } = await filesFor("routine-chat", mainThread);
    assert.deepEqual(reportsInThread, { mainChat: 0, routineThread: 2, note: true });
    assert.deepEqual(reportsInChat, { mainChat: 2, routineThread: 0, note: true });
    await runCauseEffect(mailbox.returnTaskAnswers(agent.id, routineThread.taskId));
    const movedNotes = { reportsInThread: threadNote(), reportsInChat: chatNote() };
    assert.deepEqual(
      movedNotes,
      { reportsInThread: false, reportsInChat: true },
      "A report that moves to the main chat has the note only when the main chat has the files.",
    );
    return { reportsInThread, reportsInChat, movedNotes };
  });

  report.passed = true;
} finally {
  mkdirSync(OUT, { recursive: true });
  writeFileSync(join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
  database.close();
  await rm(root, { recursive: true, force: true });
}

process.stdout.write(`Task report files E2E passed: ${join(OUT, "report.json")}\n`);
