import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type { Routine, RoutineSchedule } from "@openbot/contracts/ipc";
import { isDynamicRecord, isString } from "@openbot/contracts/runtime-values";
import { sourceText } from "@openbot/i18n/source";
import { Deferred, Effect } from "effect";
import type { RoutineScheduler } from "../src/backend/agent/routine-scheduler";
import { ChannelImages } from "../src/backend/channel-images";
import { ChannelRoutineScheduler } from "../src/backend/channel-routine-scheduler";
import { ChannelRoutineStore } from "../src/backend/channel-routine-store";
import { ChannelService } from "../src/backend/channel-service";
import { runCauseEffect } from "../src/backend/effect-boundary";
import { RoutineTimer } from "../src/backend/routine-timer";
import { WorkflowStore } from "../src/backend/workflows/workflow-store";
import { WorkflowTriggers, workflowScheduleDueAt } from "../src/backend/workflows/workflow-triggers";
import { fixtureText, openFixture } from "./routine-scheduler-fixture";

const ROOT = resolve(import.meta.dirname, "..");
const OUT = join(ROOT, ".openbot-build", "routine-due-revalidation-e2e");
const DEADLINE_MS = 10_000;
const OUTPUT_BYTES = 256 * 1024;
const CRASH_EXIT = 86;

type ScheduleKind = "cron" | "once";
type Mutation = "pause" | "resume" | "delete" | "reschedule" | "replace" | "edit" | "skip" | "wait" | "unchanged";
type Fixture = Awaited<ReturnType<typeof openFixture>>;
type Seed = ReturnType<typeof seed>;

function both(mutation: Mutation, name: string) {
  return [
    { kind: "cron", mutation, name: `cron ${name}` },
    { kind: "once", mutation, name: `one-time ${name}` },
  ] as const;
}

const races = [
  ...both("pause", "pause"),
  { kind: "cron", mutation: "resume", name: "cron pause and resume" },
  ...both("delete", "delete"),
  ...both("reschedule", "future schedule"),
  ...both("replace", "replaced trigger at the same time"),
  ...both("edit", "current instruction and name"),
  { kind: "cron", mutation: "skip", name: "cron current skip policy" },
  { kind: "cron", mutation: "wait", name: "cron current wait policy" },
  { kind: "cron", mutation: "unchanged", name: "cron unchanged and overlap" },
  { kind: "once", mutation: "unchanged", name: "one-time unchanged and replay" },
] as const;

function within<T>(operation: Promise<T>, name: string) {
  return new Promise<T>((resolve, reject) => {
    const alarm = setTimeout(() => reject(new Error(`Fixture deadline: ${name}.`)), DEADLINE_MS);
    operation.then(resolve, reject).finally(() => clearTimeout(alarm));
  });
}

function schedule(kind: ScheduleKind, at: Date): RoutineSchedule {
  if (kind === "cron") return { kind: "custom", expression: [at.getUTCMinutes(), at.getUTCHours(), "* * *"].join(" ") };
  const instant = at.toISOString();
  return { kind, date: instant.substring(0, 10), time: instant.substring(11, 16) };
}

const silent = { recordConversationEvent: false };
function seed({ agentId, scheduler }: Fixture, kind: ScheduleKind, mutation: Mutation) {
  const minute = Math.ceil(Date.now() / 60_000) + 10;
  const at = (offset: number) => new Date((minute + offset) * 60_000);
  function add(name: string, offset: number, type: ScheduleKind, limitPolicy: "skip" | "wait" = "wait") {
    return scheduler.create(
      {
        agentId,
        name,
        limitPolicy,
        active: true,
        timezone: "UTC",
        instruction: `Synthetic ${name}`,
        schedule: schedule(type, at(offset)),
      },
      silent,
    );
  }
  const first = add("First", 0, "once");
  const changed = add("Changed", 1, kind, mutation === "wait" ? "skip" : "wait");
  const last = add("Last", 2, "once");
  return { first, changed, last, now: at(3), future: at(10) };
}

function deliveries({ agentId, mailbox }: Fixture, { id }: Routine) {
  return mailbox
    .taskRoutineDeliveries(agentId)
    .filter(({ sender }) => sender.kind === "routine" && sender.routineId === id);
}

const deliveryCount = (fixture: Fixture, routine: Routine) => deliveries(fixture, routine).length;
const runCount = ({ runs, agentId }: Fixture, { id }: Routine) => runs.listRuns(agentId, id, 50, true).length;

async function modifyDuringPass(fixture: Fixture, saved: Seed, kind: ScheduleKind, mutation: Mutation) {
  const { agentId, scheduler, limited } = fixture;
  const { changed, future, now } = saved;
  const target = { agentId, routineId: changed.id };
  const update = (patch: Omit<Parameters<RoutineScheduler["update"]>[0], "routineId" | "agentId">) =>
    scheduler.update({ ...target, ...patch }, silent);
  switch (mutation) {
    case "pause":
    case "resume":
      update({ active: false });
      if (mutation === "resume") update({ active: true });
      break;
    case "delete":
      await runCauseEffect(scheduler.delete(target, silent));
      break;
    case "replace":
      update({ schedule: schedule(kind, new Date(changed.trigger.nextRunAt)) });
      break;
    case "reschedule": {
      const { trigger } = update({ schedule: schedule(kind, future) });
      assert.notDeepEqual(
        trigger.schedule,
        changed.trigger.schedule,
        "The future schedule changes the stored clock time.",
      );
      assert.equal(trigger.nextRunAt, future.toISOString(), "The stored next occurrence is the requested future time.");
      assert.ok(trigger.nextRunAt > now.toISOString(), "The replacement occurrence is later than this pass.");
      break;
    }
    case "edit":
      update({ name: "Current name", instruction: "Current instruction" });
      break;
    case "skip":
    case "wait":
      update({ limitPolicy: mutation });
      limited.add(agentId);
      break;
    case "unchanged":
      break;
  }
}

async function holdFirst(fixture: Fixture, saved: Seed, change: () => Promise<void>) {
  const { mailbox, scheduler } = fixture;
  const arrival = Deferred.makeUnsafe<void>();
  const resume = Deferred.makeUnsafe<void>();
  const enqueue = mailbox.enqueue;
  let visits = 0;
  mailbox.enqueue = Effect.fn("RoutineDueFixture.enqueueGate")(function* (input: Parameters<typeof enqueue>[0]) {
    const { sender } = input;
    if (sender.kind === "routine" && sender.routineId === saved.first.id) {
      visits++;
      yield* Deferred.succeed(arrival, undefined);
      yield* Deferred.await(resume);
    }
    return yield* enqueue.call(mailbox, input);
  });
  try {
    const running = runCauseEffect(scheduler.processDue(saved.now));
    const stopped = running.then(() => assert.fail("The pass ended before it reached the enqueue gate."));
    try {
      await within(Promise.race([stopped, Effect.runPromise(Deferred.await(arrival))]), "first enqueue gate");
      const counts = [saved.first, saved.changed, saved.last].map((item) => runCount(fixture, item));
      assert.deepEqual(counts, [1, 0, 0]);
      await change();
    } finally {
      await Effect.runPromise(Deferred.succeed(resume, undefined));
      await within(running, "scheduler pass");
    }
  } finally {
    mailbox.enqueue = enqueue;
  }
  assert.equal(visits, 1);
}

function checkDelivery(fixture: Fixture, { first, changed, last }: Seed, mutation: Mutation) {
  assert.deepEqual(fixture.errors, []);
  assert.equal(deliveryCount(fixture, first), 1);
  assert.equal(deliveryCount(fixture, last), 1, "An unchanged later routine still fires.");
  const suppressed = new Set<Mutation>(["pause", "delete", "reschedule", "replace"]);
  const messages = deliveries(fixture, changed);
  const registered = !suppressed.has(mutation);
  assert.equal(messages.length, Number(registered && mutation !== "skip"), "The pass honors the current routine.");
  assert.equal(
    runCount(fixture, changed),
    Number(registered),
    "The current occurrence creates exactly the expected run rows.",
  );
  const { agentId, runs } = fixture;
  if (mutation === "skip") {
    const [run] = runs.listRuns(agentId, changed.id, 50, true);
    assert.ok(run);
    assert.deepEqual(
      [run.status, run.deliveryId, run.missed?.count, run.error],
      ["cancelled", null, 1, sourceText("status.agent.routineSkippedUsageLimit")],
    );
  }
  if (mutation === "edit") {
    const [run] = runs.listRuns(agentId, changed.id);
    assert.equal(run?.instruction, "Current instruction");
    assert.equal(run?.routineName, "Current name");
    assert.equal(messages[0]?.text, "Current instruction");
  }
}

async function raceCase(fixture: Fixture, kind: ScheduleKind, mutation: Mutation) {
  const saved = seed(fixture, kind, mutation);
  await holdFirst(fixture, saved, () => modifyDuringPass(fixture, saved, kind, mutation));
  checkDelivery(fixture, saved, mutation);
  const { changed, now, future } = saved;
  const { agentId, runs, scheduler } = fixture;
  const pass = (at = now) => runCauseEffect(scheduler.processDue(at));
  const count = () => deliveryCount(fixture, changed);
  const next = () => {
    const stored = runs.get(agentId, changed.id);
    assert.ok(stored);
    return new Date(stored.trigger.nextRunAt);
  };
  const current = () => scheduler.list(agentId).find(({ id }) => id === changed.id);
  if (mutation === "delete") {
    assert.equal(current(), undefined);
    await pass();
    assert.deepEqual(fixture.errors, []);
    return;
  }
  if (mutation === "pause") {
    assert.equal(current()?.active, false);
    const time = kind === "once" ? { schedule: schedule(kind, future) } : {};
    scheduler.update({ agentId, routineId: changed.id, active: true, ...time }, silent);
  }
  switch (mutation) {
    case "pause":
    case "reschedule":
      await pass();
      if (kind === "once" || mutation === "reschedule")
        assert.equal(count(), 0, "Another pass before the changed due time queues no delivery.");
      await pass(next());
      assert.equal(count(), 1, "The changed schedule fires at its current due time.");
      break;
    case "replace":
      assert.notEqual(runs.get(agentId, changed.id)?.trigger.id, changed.trigger.id);
      await pass();
      assert.equal(count(), 1, "The next pass reads the replacement trigger.");
      break;
    case "skip":
      fixture.limited.clear();
      await pass(next());
      assert.equal(count(), 1, "A skipped occurrence does not disable later work.");
      break;
  }
  const before = count();
  await pass();
  assert.equal(count(), before, "Repeated processing creates no duplicate delivery.");
  if (kind === "cron" && ["wait", "resume", "edit", "unchanged"].includes(mutation)) {
    await pass(next());
    assert.equal(count(), before, "An unfinished run prevents a second queued run.");
  }
  assert.deepEqual(fixture.errors, []);
}

async function clockCorrection(): Promise<void> {
  const root = await newRoot();
  const start = new Date("2026-09-11T00:00:00Z");
  const input = {
    name: "Hourly",
    instruction: "Report the time.",
    active: true,
    timezone: "UTC",
    schedule: { kind: "hourly", minute: 1 },
    missedPolicy: "skip",
  } as const;
  const first = await openFixture(root);
  const routine = first.runs.create({ ...input, agentId: first.agentId }, start);
  first.scheduler.skipMissed(new Date("2026-09-11T15:00:00Z"));
  const history = first.runs.listRuns(first.agentId, routine.id, 50, true);
  assert.equal(history[0]?.missed?.count, 15);
  first.close();
  const fixture = await openFixture(root);
  try {
    const { runs, agentId, scheduler } = fixture;
    scheduler.skipMissed(start);
    const other = runs.create(
      { ...input, agentId, name: "Another routine", schedule: { kind: "hourly", minute: 2 } },
      start,
    );
    const now = new Date("2026-09-11T00:02:00Z");
    await runCauseEffect(scheduler.processDue(now));
    assert.deepEqual(fixture.errors, []);
    assert.deepEqual(runs.listRuns(agentId, routine.id, 50, true), history);
    assert.equal(runs.get(agentId, routine.id)?.trigger.nextRunAt, "2026-09-11T01:01:00.000Z");
    assert.equal(deliveryCount(fixture, other), 1);
    await runCauseEffect(scheduler.processDue(new Date("2026-09-11T01:01:00Z")));
    assert.equal(deliveryCount(fixture, routine), 1);
    scheduler.skipMissed(start);
    await runCauseEffect(scheduler.processDue(new Date("2026-09-11T01:01:00Z")));
    assert.equal(deliveryCount(fixture, routine), 1);
    assert.equal(runs.get(agentId, routine.id)?.trigger.nextRunAt, "2026-09-11T02:01:00.000Z");
    assert.deepEqual(fixture.errors, []);
  } finally {
    fixture.close();
  }
}

async function reactivatedOnce(): Promise<void> {
  const fixture = await openFixture(await newRoot());
  try {
    const { runs, agentId, scheduler } = fixture;
    const { first } = seed(fixture, "once", "unchanged");
    const due = new Date(first.trigger.nextRunAt);
    await runCauseEffect(scheduler.processDue(due));
    const saved = runs.listRuns(agentId, first.id);
    assert.equal(saved.length, 1);
    const enabled = runs.update({ agentId, routineId: first.id, active: true }, new Date(due.getTime() - 60_000));
    assert.equal(enabled.trigger.id, first.trigger.id);
    await runCauseEffect(scheduler.processDue(due));
    assert.equal(runs.get(agentId, first.id)?.active, false);
    assert.deepEqual(runs.listRuns(agentId, first.id), saved);
    assert.equal(deliveryCount(fixture, first), 1);
    assert.deepEqual(fixture.errors, []);
  } finally {
    fixture.close();
  }
}

async function groupedSkips(missedPolicy: "skip" | "run-once"): Promise<void> {
  const fixture = await openFixture(await newRoot());
  try {
    const { runs, agentId, scheduler, limited } = fixture;
    const start = new Date("2026-09-11T00:00:00Z");
    const at = (hour: number) => new Date(start.getTime() + hour * 3_600_000 + 60_000);
    const routine = runs.create(
      {
        agentId,
        name: "Limited",
        instruction: "Confirm the scheduled run.",
        active: true,
        timezone: "UTC",
        schedule: { kind: "hourly", minute: 1 },
        limitPolicy: "skip",
        missedPolicy,
      },
      start,
    );
    limited.add(agentId);
    for (const hour of [0, 1, 2, 3]) await runCauseEffect(scheduler.processDue(at(hour)));
    const history = runs.listRuns(agentId, routine.id, 50, true);
    assert.equal(history[0]?.missed?.count, 4);
    scheduler.skipMissed(start);
    for (const hour of [0, 1, 2, 3]) {
      await runCauseEffect(scheduler.processDue(at(hour)));
      assert.equal(runs.get(agentId, routine.id)?.trigger.nextRunAt, at(hour + 1).toISOString());
      assert.deepEqual(runs.listRuns(agentId, routine.id, 50, true), history);
    }
    limited.clear();
    await runCauseEffect(scheduler.processDue(at(4)));
    assert.equal(deliveryCount(fixture, routine), 1);
    const [active] = runs.listRuns(agentId, routine.id);
    assert.ok(active);
    runs.updateRunStatus(active.id, "succeeded");
    scheduler.skipMissed(start);
    await runCauseEffect(scheduler.processDue(at(1)));
    assert.equal(deliveryCount(fixture, routine), 2);
    if (missedPolicy === "run-once") {
      const current = runs.activeRuns(agentId, routine.id);
      assert.equal(current.length, 1);
      assert.ok(current[0]);
      runs.updateRunStatus(current[0].id, "succeeded");
      scheduler.skipMissed(at(3));
    } else await runCauseEffect(scheduler.processDue(at(2)));
    const skips = runs.listRuns(agentId, routine.id, 50, true).filter((run) => run.missed);
    assert.deepEqual(skips, history);
    assert.equal(runs.get(agentId, routine.id)?.trigger.nextRunAt, at(3).toISOString());
    if (missedPolicy === "run-once") {
      await runCauseEffect(scheduler.processDue(at(3)));
      assert.equal(deliveryCount(fixture, routine), 3);
    }
    assert.deepEqual(fixture.errors, []);
  } finally {
    fixture.close();
  }
}

async function failedRunWrite(boundary: "insert" | "advance"): Promise<void> {
  const fixture = await openFixture(await newRoot());
  try {
    const saved = seed(fixture, "cron", "unchanged");
    const operation =
      boundary === "insert"
        ? "BEFORE INSERT ON projection_routine_runs WHEN NEW.routine_name = 'First'"
        : "BEFORE UPDATE OF active ON projection_agent_routines WHEN OLD.name = 'First'";
    fixture.database.connection.exec(
      `CREATE TEMP TRIGGER reject_first ${operation} BEGIN SELECT RAISE(ABORT, 'The fixture rejected one run.'); END`,
    );
    await runCauseEffect(fixture.scheduler.processDue(saved.now));
    assert.deepEqual(fixture.errors, ["routine_scheduler_failed"]);
    assert.equal(runCount(fixture, saved.first), 0);
    assert.equal(deliveryCount(fixture, saved.changed), 1);
    assert.equal(deliveryCount(fixture, saved.last), 1);
    fixture.database.connection.exec("DROP TRIGGER reject_first");
    await runCauseEffect(fixture.scheduler.processDue(saved.now));
    for (const routine of [saved.first, saved.changed, saved.last]) assert.equal(deliveryCount(fixture, routine), 1);
  } finally {
    fixture.close();
  }
}

async function blockedDelivery(recovery: boolean): Promise<void> {
  const root = await newRoot();
  const now = Math.floor(Date.now() / 60_000) * 60_000;
  const at = (before: number) => new Date(now - before * 60_000);
  const input = {
    name: "Slow delivery",
    instruction: "Confirm the scheduled run.",
    active: true,
    timezone: "UTC",
    schedule: { kind: "hourly", minute: at(4).getUTCMinutes() },
  } as const;
  if (recovery) {
    const previous = await openFixture(root);
    try {
      const routine = previous.runs.create({ ...input, agentId: previous.agentId }, at(5));
      assert.ok(previous.runs.recordDue(routine, at(4), null));
    } finally {
      previous.close();
    }
  }
  const fixture = await openFixture(root);
  const { database, mailbox, agentId, store, scheduler, runs, errors } = fixture;
  const other = await runCauseEffect(
    store.createAgent({ name: "Other", description: "Second owner", avatarSeed: "second", avatarHue: null }),
  );
  const channels = new ChannelService(database, mailbox, new ChannelImages(join(root, "images")), {
    agents: () => store.list(),
    generate: () => Effect.die(new Error("No routing model runs in this test.")),
    schedule: () => {},
    interrupt: () => Effect.void,
    busy: () => false,
    changed: () => {},
    error: () => errors.push("channel"),
  });
  const channelId = randomUUID();
  const channelStates: string[] = [];
  const channelRuns = new ChannelRoutineStore(database);
  const webhookIssues: Effect.Effect<void>[] = [];
  const channelScheduler = new ChannelRoutineScheduler({
    channels,
    hooks: {
      changed: (id) => {
        for (const routine of channelRuns.list(id)) {
          const [latest] = channelRuns.listRuns(id, routine.id);
          if (latest) channelStates.push(latest.status);
        }
      },
      emitError: (code) => errors.push(code),
      excludedChannels: () => new Set(),
      usageLimited: () => false,
      forkRun: (run) => {
        webhookIssues.push(run);
      },
    },
  });
  const workflows = new WorkflowStore({ database, nextDueAt: workflowScheduleDueAt(() => "UTC") });
  const starts: string[] = [];
  const workflowStarted = Deferred.makeUnsafe<void>();
  const triggers = new WorkflowTriggers({
    store: workflows,
    timezone: () => "UTC",
    start: ({ claim }) =>
      Effect.gen(function* () {
        const scheduledFor = claim();
        if (!scheduledFor) return;
        starts.push(scheduledFor);
        yield* Deferred.succeed(workflowStarted, undefined);
      }),
    changed: () => {},
  });
  const jobs: Promise<void>[] = [];
  const fork = (job: Effect.Effect<void>) => {
    jobs.push(Effect.runPromise(job));
  };
  const timer = new RoutineTimer(
    () => [scheduler, channelScheduler, triggers],
    () => true,
    (code) => errors.push(code),
    fork,
  );
  const release = Deferred.makeUnsafe<void>();
  const entered = Deferred.makeUnsafe<void>();
  const secondPass = Deferred.makeUnsafe<void>();
  let insertedId: string | undefined;
  const original = mailbox.enqueue;
  try {
    await runCauseEffect(
      channels.command(
        {
          type: "save",
          operationId: randomUUID(),
          channelId,
          draft: {
            name: "Scheduled checks",
            title: "Check the schedule",
            instructions: "",
            members: [{ agentId: other.id }],
            leadAgentId: other.id,
          },
        },
        { id: "owner", name: "Owner" },
      ),
    );
    const first = recovery ? runs.list(agentId)[0] : runs.create({ ...input, agentId }, at(5));
    assert.ok(first);
    const later = runs.create(
      { ...input, agentId: other.id, name: "Independent", schedule: schedule("once", at(3)) },
      at(5),
    );
    const channel = channelRuns.create({ ...input, channelId, schedule: schedule("once", at(2)) }, at(5));
    workflows.create(
      {
        title: "Independent workflow",
        graph: {
          nodes: [
            {
              id: "start",
              kind: "trigger",
              at: { x: 0, y: 0 },
              fields: { trigger: "schedule" },
              schedule: schedule("once", at(1)),
            },
            { id: "end", kind: "output", at: { x: 300, y: 0 }, fields: { target: "notify" } },
          ],
          edges: [{ id: "edge", from: "start", to: "end", type: "text" }],
          strokes: [],
        },
      },
      at(5),
    );
    let attempts = 0;
    mailbox.enqueue = Effect.fn("RoutineDueFixture.holdDelivery")(function* (input: Parameters<typeof original>[0]) {
      if (input.sender.kind === "routine" && input.sender.routineId === first.id) {
        attempts += 1;
        yield* Deferred.succeed(entered, undefined);
        yield* Deferred.await(release);
      }
      const receipt = yield* original.call(mailbox, input);
      if (input.sender.kind === "routine" && input.sender.routineId === insertedId)
        yield* Deferred.succeed(secondPass, undefined);
      return receipt;
    });
    if (recovery) {
      await within(runCauseEffect(scheduler.resumePendingRuns(fork)), "start recovery");
      await within(runCauseEffect(scheduler.resumePendingRuns(fork)), "repeat recovery");
    }
    timer.arm();
    await within(Effect.runPromise(Deferred.await(entered)), "blocked delivery");
    await within(Effect.runPromise(Deferred.await(workflowStarted)), "workflow start");
    await within(Promise.all(jobs.slice(1)), "independent deliveries");
    assert.deepEqual(errors, []);
    assert.equal(runs.listRuns(other.id, later.id).filter((run) => run.deliveryId).length, 1);
    assert.equal(channels.store.tasks(channelId).length, 1);
    assert.ok(channelRuns.listRuns(channelId, channel.id)[0]?.requestMessageId);
    assert.deepEqual(starts, [at(1).toISOString()]);
    assert.equal(deliveryCount(fixture, first), 0);
    const next = new Date(at(4).getTime() + 3_600_000);
    assert.equal(timer.nextDueAt(), next.toISOString());
    const inserted = runs.create({ ...input, agentId, name: "Added later", schedule: schedule("once", at(1)) }, at(5));
    insertedId = inserted.id;
    timer.arm();
    await within(Effect.runPromise(Deferred.await(secondPass)), "second timer pass");
    assert.equal(deliveryCount(fixture, inserted), 1);
    assert.equal(deliveryCount(fixture, first), 0);
    await runCauseEffect(scheduler.processDue(next, () => true, fork));
    assert.equal(runs.listRuns(agentId, first.id).length, 1, "The pending delivery excludes another run.");
    await Effect.runPromise(Deferred.succeed(release, undefined));
    await within(Promise.all(jobs), "the first delivery");
    assert.equal(attempts, 1);
    assert.equal(deliveryCount(fixture, first), 1);
    assert.deepEqual(errors, []);
    if (!recovery) {
      const hook = channelScheduler.saveRecord(channelId, undefined, {
        name: "Webhook check",
        instruction: "Read the event.",
        active: true,
        timezone: "UTC",
        trigger: { kind: "webhook", eventType: null, filters: [], secretCiphertext: "sealed" },
      });
      const tasksBefore = channels.store.tasks(channelId).length;
      const received = await runCauseEffect(
        channelScheduler.receiveWebhook(channelId, hook.id, {
          deliveryId: "channel-webhook-1",
          eventType: "check",
          data: null,
          occurredAt: at(5).toISOString(),
          receivedAt: at(5).toISOString(),
        }),
      );
      assert.equal(received.kind, "started", "The channel webhook run was not stored.");
      assert.equal(channels.store.tasks(channelId).length, tasksBefore, "The request went out before the answer.");
      const [webhookIssue] = webhookIssues.splice(0);
      assert.ok(webhookIssue, "The channel request was not queued after the answer.");
      await Effect.runPromise(webhookIssue);
      assert.ok(channelRuns.listRuns(channelId, hook.id)[0]?.requestMessageId);
      assert.equal(channels.store.tasks(channelId).length, tasksBefore + 1, "The channel request did not go out.");
      const rejected = channelRuns.create({ ...input, channelId, schedule: schedule("once", at(1)) }, at(5));
      const requests: Effect.Effect<void>[] = [];
      await runCauseEffect(
        channelScheduler.processDue(
          at(0),
          () => true,
          (job) => requests.push(job),
        ),
      );
      const [issue] = requests;
      assert.ok(issue);
      assert.equal(channelRuns.listRuns(channelId, rejected.id)[0]?.status, "queued");
      database.connection.exec(
        `CREATE TEMP TRIGGER reject_request BEFORE INSERT ON projection_channel_messages
         BEGIN SELECT RAISE(ABORT, 'The fixture rejected the channel request.'); END`,
      );
      await Effect.runPromise(issue);
      assert.equal(channelRuns.listRuns(channelId, rejected.id)[0]?.status, "failed");
      assert.ok(channelStates.includes("failed"), "A client can see the failure after it read the queued run.");
      assert.deepEqual(errors, ["channel_routine_fire_failed"]);
    }
  } finally {
    timer.dispose();
    await Effect.runPromise(Deferred.succeed(release, undefined));
    await within(Promise.allSettled(jobs), "delivery cleanup");
    mailbox.enqueue = original;
    await Effect.runPromise(channels.stop());
    fixture.close();
  }
}

const ownedRoots = new Set<string>();
async function newRoot() {
  const path = await mkdtemp(join(tmpdir(), "openbot-routine-due-"));
  ownedRoots.add(path);
  return path;
}

async function crashChild(root: string, kind: ScheduleKind) {
  const host = await openFixture(root);
  const { agentId, mailbox, scheduler } = host;
  const { first, changed, last, now } = seed(host, kind, "unchanged");
  for (const { id } of [first, last]) {
    await runCauseEffect(scheduler.delete({ agentId, routineId: id }, silent));
  }
  const restart = { routineId: changed.id, agentId, due: changed.trigger.nextRunAt };
  await writeFile(join(root, "seed.json"), JSON.stringify(restart), { mode: 0o600 });
  mailbox.enqueue = () => Effect.sync(() => process.exit(CRASH_EXIT));
  await runCauseEffect(scheduler.processDue(now));
  assert.fail("The crash fixture did not reach the real enqueue boundary.");
}

async function createPendingRun(root: string, kind: ScheduleKind) {
  const args = [import.meta.filename, "--crash-child", root, kind];
  const child = spawn(process.execPath, args, {
    cwd: ROOT,
    stdio: ["ignore", "pipe", "pipe"],
    env: { TMPDIR: tmpdir(), PATH: process.env.PATH },
  });
  const chunks: Buffer[] = [];
  let length = 0;
  const collect = (data: Buffer) => {
    length += data.byteLength;
    if (length <= OUTPUT_BYTES) chunks.push(data);
    else child.kill("SIGKILL");
  };
  child.stdout.on("data", collect);
  child.stderr.on("data", collect);
  try {
    const [exit] = await within(once(child, "close"), "owned crash child");
    assert.ok(length <= OUTPUT_BYTES, "Crash child output exceeded its bound.");
    assert.equal(exit, CRASH_EXIT, fixtureText(Buffer.concat(chunks).toString("utf8"), ownedRoots).slice(0, 8192));
  } finally {
    if (child.exitCode === null && child.signalCode === null && child.pid) child.kill("SIGKILL");
  }
  const metadata = JSON.parse(await readFile(join(root, "seed.json"), "utf8"));
  assert.ok(isDynamicRecord(metadata));
  const { agentId, routineId, due } = metadata;
  assert.ok(isString(agentId) && isString(routineId) && isString(due));
  return { agentId, routineId, due };
}

async function recoverCrash(kind: ScheduleKind) {
  const root = await newRoot();
  const { agentId, routineId, due } = await createPendingRun(root, kind);
  const fixture = await openFixture(root);
  const { runs, scheduler, mailbox, database } = fixture;
  try {
    const read = () => runs.listRuns(agentId, routineId);
    const routine = runs.get(agentId, routineId);
    assert.ok(routine);
    const [pending] = read();
    assert.ok(pending);
    assert.equal(runs.pendingRuns().length, 1);
    assert.deepEqual(
      { delivery: pending.deliveryId, scheduledFor: pending.scheduledFor, active: routine.active },
      { delivery: null, scheduledFor: due, active: kind === "cron" },
    );
    if (kind === "cron") assert.ok(routine.trigger.nextRunAt > due);

    const now = new Date(due);
    scheduler.skipMissed(now);
    for (let attempt = 0; attempt < 2; attempt++) await runCauseEffect(scheduler.resumePendingRuns());
    await runCauseEffect(scheduler.processDue(now));
    const resumed = read();
    assert.deepEqual(
      resumed.map(({ id }) => id),
      [pending.id],
    );
    const delivery = resumed[0]?.deliveryId;
    assert.ok(delivery);
    assert.equal(scheduler.quietRunForDelivery(delivery), true);
    assert.deepEqual(mailbox.queuedDeliveryIds(agentId), [delivery]);
    assert.deepEqual(fixture.errors, []);
    assert.equal(database.connection.prepare("PRAGMA quick_check").get()?.quick_check, "ok");
  } finally {
    fixture.close();
  }
}

async function verify() {
  const cases: { name: string; passed: boolean; error?: string }[] = [];
  async function runCase(name: string, work: () => Promise<void>) {
    try {
      await work();
      cases.push({ name, passed: true });
      process.stdout.write(`PASS ${name}\n`);
    } catch (reason) {
      const error = fixtureText(reason instanceof Error ? reason.message : String(reason), ownedRoots).slice(0, 8192);
      cases.push({ name, passed: false, error });
      process.stdout.write(`FAIL ${name}: ${error}\n`);
    }
  }
  try {
    await runCase("clock correction after a restart", clockCorrection);
    await runCase("a reactivated one-time trigger finishes at its recorded time", reactivatedOnce);
    await runCase("clock correction with grouped skips", () => groupedSkips("skip"));
    await runCase("one catch-up run after grouped skips", () => groupedSkips("run-once"));
    await runCase("a failed run write does not block later routines", () => failedRunWrite("insert"));
    await runCase("a failed trigger completion leaves the run ready to retry", () => failedRunWrite("advance"));
    await runCase("a blocked delivery allows another agent, a channel and a workflow to start", () =>
      blockedDelivery(false),
    );
    await runCase("a blocked recovery allows new work after a restart", () => blockedDelivery(true));
    for (const { name, kind, mutation } of races) {
      await runCase(name, async () => {
        const fixture = await openFixture(await newRoot());
        try {
          await raceCase(fixture, kind, mutation);
        } finally {
          fixture.close();
        }
      });
    }
    for (const type of ["cron", "once"] as const) {
      await runCase(`${type} crash and restart`, () => recoverCrash(type));
    }
  } finally {
    for (const path of ownedRoots) await rm(path, { force: true, recursive: true });
    const passed = cases.length === 25 && cases.every(({ passed }) => passed);
    const path = join(OUT, "report.json");
    await mkdir(OUT, { recursive: true });
    const json = fixtureText(JSON.stringify({ passed, cases }, null, 2), ownedRoots);
    await writeFile(path, json.concat("\n"), { mode: 0o600 });
    process.stdout.write(`${passed ? "PASS" : "FAIL"}: report in ${path}\n`);
    if (!passed) process.exitCode = 1;
  }
}

if (import.meta.main) {
  const flag = process.argv.indexOf("--crash-child");
  if (flag < 0) await verify();
  else {
    const [root, kind] = process.argv.slice(flag + 1);
    assert.ok(root && (kind === "once" || kind === "cron"));
    await crashChild(root, kind);
  }
}
