import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import {
  type AgentSummary,
  CHANNEL_PARALLEL_LIMIT,
  type ConversationSnapshot,
  parseChannelCommand,
} from "@openbot/contracts/ipc";
import { Effect } from "effect";
import type { ChannelService } from "../src/backend/channel-service";
import type { ChannelAssignment } from "../src/backend/channel-store";
import { withTransaction } from "../src/backend/database/sqlite-transaction";
import { runCauseEffect } from "../src/backend/effect-boundary";
import { OpenBotDatabase } from "../src/backend/openbot-database";
import { channelWaitsMark, type TeamSyncLogSources } from "../src/main/team-api/sync-logs";
import {
  agentSummary,
  channelAssignment,
  channelTask,
  createChannelService,
  isActiveAssignment,
  untilDefined,
} from "./channel-service-e2e-support";

const OUT = resolve(import.meta.dirname, "../.openbot-build/channel-parallel-limit-e2e");
const PERSON = { id: "member-e2e", name: "Owner" };

const report: {
  defaultActive: number;
  raisedActive: number;
  loweredActive: number;
  limitedActive: number;
  waitReason: string;
  refused: number[];
  finishedWork: { stored: number; shown: number; marks: number };
  otherTurnEnd: { finished: number; finishedReads: number };
  startRules: { started: string[]; startedAfterRelease: string[]; startedLast: string[] };
  passed: boolean;
  failure: string;
} = {
  defaultActive: 0,
  raisedActive: 0,
  loweredActive: 0,
  limitedActive: 0,
  waitReason: "",
  refused: [],
  finishedWork: { stored: 0, shown: 0, marks: 0 },
  otherTurnEnd: { finished: 0, finishedReads: 0 },
  startRules: { started: [], startedAfterRelease: [], startedLast: [] },
  passed: false,
  failure: "",
};

const agent = (id: string) => agentSummary({ id });
const wide = ["wide-1", "wide-2", "wide-3", "wide-4"].map(agent);
const narrow = ["narrow-1", "narrow-2", "narrow-3"].map(agent);
const solo = ["solo-1", "solo-2"].map(agent);
const rules = ["done-part", "open-part", "stopped-root", "folder-first", "folder-second", "folder-holder"].map(agent);
const agents = [...wide, ...narrow, ...solo, ...rules];

const directory = await mkdtemp(join(tmpdir(), "openbot-channel-parallel-limit-"));
const database = new OpenBotDatabase(directory);
const loaded = new Map<string, ConversationSnapshot>();
let channels: ChannelService | null = null;

async function steps(): Promise<void> {
  for (let step = 0; step < 50; step += 1) await new Promise((resolve) => setImmediate(resolve));
}

async function startRules(service: ChannelService, create: (members: AgentSummary[]) => Promise<string>) {
  const { store } = service;
  const main = await create(rules);
  const other = await create(rules);
  await runCauseEffect(
    service.command(
      parseChannelCommand({ type: "set-parallel-limit", channelId: main, operationId: randomUUID(), limit: 8 }),
      PERSON,
    ),
  );
  const folder = join(directory, "rules");
  const queued = (channelId: string, ownerAgentId: string, fields: Partial<ReturnType<typeof channelTask>> = {}) =>
    channelTask({ id: `task-${ownerAgentId}`, channelId, ownerAgentId, state: "queued", ...fields });
  const done = queued(main, "done-part", { id: "part-done", state: "completed" });
  const open = queued(main, "open-part", { id: "part-open", state: "waiting" });
  const root = queued(main, "stopped-root", { id: "root-paused", state: "paused" });
  const held = queued(main, "folder-holder", { state: "running", resources: [`workspace:${folder}`] });
  const holding = channelAssignment(held, { resources: held.resources });
  store.update(store.get(main), { tasks: [held], assignments: [holding] });
  store.update(store.get(other), {
    tasks: [queued(other, "folder-first", { resources: [`workspace:${join(folder, "drafts")}`] })],
  });
  store.update(store.get(main), {
    tasks: [
      done,
      open,
      root,
      queued(main, "done-part", { dependencies: [done.id] }),
      queued(main, "open-part", { dependencies: [done.id, open.id] }),
      queued(main, "stopped-root", { rootTaskId: root.id }),
    ],
  });
  const started = () =>
    [main, other]
      .flatMap((id) => store.assignments(id))
      .filter((item) => isActiveAssignment(item) && item.id !== holding.id)
      .map((item) => item.taskId)
      .sort();
  const wake = async () => {
    await Effect.runPromise(service.wake());
    await steps();
    return started();
  };
  report.startRules.started = await wake();
  assert.deepEqual(report.startRules.started, ["task-done-part"]);
  const waits = service.taskWaits(other, store.tasks(other));
  assert.deepEqual(waits, [
    {
      taskId: "task-folder-first",
      agentId: "folder-first",
      reason: "resource",
      resource: "folder",
      folderName: "drafts",
      holderAgentId: "folder-holder",
    },
  ]);
  store.update(store.get(main), {
    tasks: [queued(main, "folder-second", { resources: [`workspace:${folder}`] })],
  });
  assert.deepEqual(await wake(), ["task-done-part"]);
  store.update(store.get(main), {
    tasks: [{ ...held, state: "completed" }],
    assignments: [{ ...holding, state: "completed" }],
  });
  report.startRules.startedAfterRelease = await wake();
  assert.deepEqual(report.startRules.startedAfterRelease, ["task-done-part", "task-folder-first"]);
  store.update(store.get(main), { tasks: [{ ...open, state: "completed" }] });
  report.startRules.startedLast = await wake();
  assert.deepEqual(report.startRules.startedLast, ["task-done-part", "task-folder-first", "task-open-part"]);
}

async function otherTurnEnd(service: ChannelService, channelId: string): Promise<void> {
  const { store } = service;
  const [task] = store.tasks(channelId);
  assert(task);
  const queued = store.tasksInStates(channelId, ["queued"]).map((item) => item.id);
  assert(queued.length > 0);
  const finished = Array.from({ length: 300 }, (_, index) => `finished-${index}`);
  store.update(store.get(channelId), {
    tasks: finished.map((id) => ({
      ...task,
      id,
      rootTaskId: id,
      requestMessageId: `request-${id}`,
      state: "completed",
    })),
  });
  const single: string[] = [];
  const readTask = store.task.bind(store);
  const readTasks = store.tasks.bind(store);
  const readTaskById = store.taskById.bind(store);
  store.taskById = (taskId) => {
    single.push(taskId);
    return readTaskById(taskId);
  };
  store.tasks = (id) => {
    const tasks = readTasks(id);
    single.push(...tasks.map((item) => item.id));
    return tasks;
  };
  store.task = (id, taskId) => {
    if (id === channelId) single.push(taskId);
    return readTask(id, taskId);
  };
  service.event({
    type: "turn-completed",
    agentId: "outside",
    threadId: "thread-outside",
    turnId: "turn-outside",
    status: "completed",
  });
  await untilDefined(() => queued.every((id) => single.includes(id)) || undefined, "check of the queued tasks");
  await steps();
  store.task = readTask;
  store.tasks = readTasks;
  store.taskById = readTaskById;
  report.otherTurnEnd = {
    finished: finished.length,
    finishedReads: single.filter((id) => finished.includes(id)).length,
  };
  assert.equal(report.otherTurnEnd.finishedReads, 0);
  assert.equal(store.assignments(channelId).filter(isActiveAssignment).length, 1);
}

async function finishedWork(
  service: ChannelService,
  channelId: string,
  send: (channelId: string, recipientAgentId: string) => Promise<unknown>,
): Promise<void> {
  const { store } = service;
  const sources: TeamSyncLogSources = {
    database: () => database,
    channels: () => service,
    agents: () => {
      throw new Error("No agent read runs in this test.");
    },
    response: (_viewer, _method, _path, value) => value,
  };
  const marks = new Set<string>();
  const mark = () => {
    const value = channelWaitsMark(sources, channelId);
    assert(value);
    marks.add(value);
    return value;
  };
  const stream = (assignment: ChannelAssignment, messageId: string, text: string) => {
    const { agentId, turnId } = assignment;
    assert(turnId);
    const { threadId } = store.context(channelId, agentId);
    const createdAt = "2026-01-01T10:00:00.000Z";
    const message = {
      id: messageId,
      author: "assistant" as const,
      text,
      createdAt,
      status: "streaming" as const,
      turnId,
    };
    loaded.set(threadId, { agentId, threadId, activeTurnId: turnId, revision: 1, messages: [message] });
    service.event({
      type: "conversation-delta",
      agentId,
      threadId,
      turnId,
      messageId,
      delta: text,
      createdAt,
      revision: 1,
    });
  };
  const start = async (recipient: string, turnId: string) => {
    await send(channelId, recipient);
    const { id, deliveryId } = await untilDefined(() => {
      const item = store.assignments(channelId).find((entry) => isActiveAssignment(entry) && entry.deliveryId);
      return item?.deliveryId ? { id: item.id, deliveryId: item.deliveryId } : undefined;
    }, "started work");
    await Effect.runPromise(service.accepted(deliveryId, `session-${recipient}`, turnId));
    const running = store.assignment(channelId, id);
    assert(running);
    return running;
  };

  const before = mark();
  const first = await start("solo-1", "turn-first");
  const started = mark();
  assert.notEqual(started, before);
  stream(first, "answer-first", "The first");
  stream(first, "answer-first", "The first report is ready.");
  assert.equal(store.message(channelId, "answer-first")?.message.text, "The first report is ready.");
  assert.equal(mark(), started);
  service.event({
    type: "turn-completed",
    agentId: first.agentId,
    threadId: store.context(channelId, first.agentId).threadId,
    turnId: "turn-first",
    status: "completed",
  });
  await untilDefined(() => store.assignment(channelId, first.id)?.state === "completed" || undefined, "completed work");
  assert.notEqual(mark(), started);
  stream(first, "answer-first", "The first report is ready. It has two pages.");
  stream(first, "answer-late", "A message after the end of the work.");
  assert.equal(store.message(channelId, "answer-first")?.message.text, "The first report is ready. It has two pages.");
  assert.equal(store.message(channelId, "answer-late"), null);

  const task = store.task(channelId, first.taskId);
  assert(task);
  store.update(store.get(channelId), {
    tasks: ["unlinked", "retried"].map((id) => ({
      ...task,
      id,
      rootTaskId: id,
      requestMessageId: `request-${id}`,
      sourceMessageIds: [],
      error: id === "retried" ? "The first attempt failed." : null,
    })),
  });
  const second = await start("solo-2", "turn-second");
  const shownIds = () => service.page(channelId).tasks.map((item) => item.id);
  const kept = [task.id, "retried", second.taskId];
  assert.deepEqual(shownIds(), kept);
  const steady = mark();
  assert.throws(
    () =>
      withTransaction(database.connection, () => {
        store.update(store.get(channelId), { tasks: [{ ...task, id: "rolled-back", state: "running" }] });
        assert.equal(channelWaitsMark(sources, channelId), null);
        assert(shownIds().includes("rolled-back"));
        throw new Error("Roll back");
      }),
    /Roll back/u,
  );
  assert.deepEqual(shownIds(), kept);
  report.finishedWork.stored = store.tasks(channelId).length;
  report.finishedWork.shown = shownIds().length;
  store.update({ ...store.get(channelId), name: "Renamed" });
  const renamed = mark();
  assert.notEqual(renamed, steady);
  store.delete(channelId);
  assert.notEqual(mark(), renamed);
  report.finishedWork.marks = marks.size;
}

try {
  await Effect.runPromise(database.initialize());
  const { service } = createChannelService(database, directory, {
    agents: () => agents,
    loadedSnapshot: (threadId) => loaded.get(threadId),
  });
  channels = service;
  const create = async (members: AgentSummary[]) => {
    const channelId = randomUUID();
    await runCauseEffect(
      service.command(
        {
          type: "save",
          operationId: randomUUID(),
          channelId,
          draft: {
            name: `Team ${channelId.slice(0, 8)}`,
            title: "",
            instructions: "",
            members: members.map((item) => ({ agentId: item.id })),
            leadAgentId: members[0]?.id ?? null,
          },
        },
        PERSON,
      ),
    );
    return channelId;
  };
  const send = (channelId: string, recipientAgentId: string) =>
    runCauseEffect(
      service.command(
        {
          type: "send",
          operationId: randomUUID(),
          channelId,
          text: `Work for ${recipientAgentId}.`,
          recipientAgentId,
          replyToMessageId: null,
          attachmentDraftIds: [],
        },
        PERSON,
      ),
    );
  const setLimit = (channelId: string, limit: number) =>
    runCauseEffect(
      service.command(
        parseChannelCommand({ type: "set-parallel-limit", channelId, operationId: randomUUID(), limit }),
        PERSON,
      ),
    );
  const activeCount = (channelId: string) => service.store.assignments(channelId).filter(isActiveAssignment).length;
  const steady = async (channelId: string, expected: number, what: string) => {
    await untilDefined(() => activeCount(channelId) >= expected || undefined, what);
    await new Promise((resolve) => setImmediate(resolve));
    return activeCount(channelId);
  };

  for (const limit of [0, 9, 1.5]) {
    assert.throws(() => parseChannelCommand({ type: "set-parallel-limit", channelId: "c", operationId: "o", limit }));
    report.refused.push(limit);
  }

  const wideId = await create(wide);
  assert.equal(service.store.get(wideId).parallelLimit, undefined);
  for (const member of wide) await send(wideId, member.id);
  report.defaultActive = await steady(wideId, CHANNEL_PARALLEL_LIMIT, "default limit work");
  assert.equal(report.defaultActive, CHANNEL_PARALLEL_LIMIT);
  const waits = service.taskWaits(wideId, service.store.tasks(wideId));
  report.waitReason = waits[0]?.reason ?? "";
  assert.equal(report.waitReason, "channel-full");

  const raised = await setLimit(wideId, 4);
  assert.equal(raised.parallelLimit, 4);
  assert.equal(service.store.get(wideId).parallelLimit, 4);
  report.raisedActive = await steady(wideId, 4, "raised limit work");
  assert.equal(report.raisedActive, 4);

  await setLimit(wideId, 1);
  report.loweredActive = activeCount(wideId);
  assert.equal(report.loweredActive, 4);

  const narrowId = await create(narrow);
  await setLimit(narrowId, 1);
  for (const member of narrow) await send(narrowId, member.id);
  report.limitedActive = await steady(narrowId, 1, "limit of one");
  assert.equal(report.limitedActive, 1);
  assert.deepEqual(
    service.taskWaits(narrowId, service.store.tasks(narrowId)).map((wait) => wait.reason),
    Array.from({ length: narrow.length - 1 }, () => "channel-full"),
  );

  await runCauseEffect(
    service.command(
      {
        type: "save",
        operationId: randomUUID(),
        channelId: narrowId,
        update: true,
        draft: {
          name: "Renamed",
          title: "",
          instructions: "",
          members: narrow.map((item) => ({ agentId: item.id })),
          leadAgentId: narrow[0]?.id ?? null,
        },
      },
      PERSON,
    ),
  );
  assert.equal(service.store.get(narrowId).parallelLimit, 1);
  await otherTurnEnd(service, narrowId);
  await finishedWork(service, await create(solo), send);
  await startRules(service, create);
  report.passed = true;
} catch (error) {
  report.failure = error instanceof Error ? error.message : String(error);
  process.exitCode = 1;
} finally {
  if (channels) await Effect.runPromise(channels.stop());
  database.close();
  await rm(directory, { recursive: true, force: true });
  mkdirSync(OUT, { recursive: true });
  writeFileSync(join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
}
