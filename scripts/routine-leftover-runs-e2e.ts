import assert from "node:assert/strict";
import { mkdir, mkdtemp, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import type { Routine, RoutineMissedPolicy, RoutineSchedule } from "@openbot/contracts/ipc";
import { sourceText } from "@openbot/i18n/source";
import { Deferred, Effect } from "effect";
import { AgentRoutineStore } from "../src/backend/agent-routine-store";
import { runCauseEffect } from "../src/backend/effect-boundary";
import { StoredStateFailure } from "../src/backend/stored-state-effects";
import { openFixture } from "./routine-scheduler-fixture";

const OUT = resolve(import.meta.dirname, "..", ".openbot-build", "routine-leftover-runs-e2e");
const LEFTOVERS = 41;
const FAILURES_BEFORE_SLOWER_RUNS = 3;
const MINUTE = 60_000;
const FOLDER_RETRY_DELAYS_MS = [40, 40, 40];

interface CaseResult {
  name: string;
  sent: Array<{ text: string; scheduledFor: string }>;
  unsentQueued: number;
  statuses: Record<string, number>;
}

interface Report {
  passed: boolean;
  error?: string;
  failedSends?: { unsentQueued: number; statuses: Record<string, number>; errors: Array<string | null> };
  turnedOff?: CaseResult;
  skip?: CaseResult;
  runOnce?: CaseResult;
  oneTime?: CaseResult;
  testRun?: CaseResult;
  busyRetry?: CaseResult;
  madeDuringStart?: CaseResult[];
  folder?: Record<string, FolderCase>;
  savedDelivery?: { waiting: string[]; started: string[] };
}

interface FolderCase {
  sent: number;
  statuses: Record<string, number>;
  errors: Array<string | null>;
  checkScriptRuns: number;
}

type Fixture = Awaited<ReturnType<typeof openFixture>>;

function createRoutine(
  fixture: Fixture,
  name: string,
  schedule: RoutineSchedule,
  missedPolicy: RoutineMissedPolicy,
): Routine {
  return fixture.scheduler.create(
    {
      agentId: fixture.agentId,
      name,
      instruction: `${name} old instruction`,
      active: true,
      timezone: "UTC",
      schedule,
      limitPolicy: "wait",
      missedPolicy,
    },
    { recordConversationEvent: false },
  );
}

function everyThreeMinutes(): RoutineSchedule {
  const anchor = new Date(Math.ceil(Date.now() / MINUTE) * MINUTE + 30 * MINUTE);
  return { kind: "interval", amount: 3, unit: "minutes", anchorAt: anchor.toISOString() };
}

function seedLeftovers(fixture: Fixture, routine: Routine, count: number): string[] {
  const first = Date.now() - (count + 1) * 3 * MINUTE;
  return Array.from({ length: count }, (_, index) => {
    const scheduledFor = new Date(first + index * 3 * MINUTE).toISOString();
    fixture.runs.createRun(routine, routine.trigger.id, "scheduled", scheduledFor);
    return scheduledFor;
  });
}

function sent(fixture: Fixture, routine: Routine) {
  return fixture.mailbox
    .taskRoutineDeliveries(fixture.agentId)
    .flatMap(({ sender, text }) =>
      sender.kind === "routine" && sender.routineId === routine.id ? [{ text, scheduledFor: sender.scheduledFor }] : [],
    );
}

function statuses(fixture: Fixture, routine: Routine): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const run of fixture.runs.listRuns(fixture.agentId, routine.id, 100)) {
    counts[run.status] = (counts[run.status] ?? 0) + 1;
  }
  return counts;
}

function unsentQueued(fixture: Fixture, routine: Routine): number {
  return fixture.runs.pendingRuns().filter((run) => run.routineId === routine.id).length;
}

async function startRoutines({ scheduler }: Fixture): Promise<void> {
  scheduler.skipMissed(new Date());
  await runCauseEffect(scheduler.resumePendingRuns());
}

async function settleFolderRetries(fixture: Fixture, routine: Routine, now: Date): Promise<void> {
  const deadline = Date.now() + 5_000;
  while (unsentQueued(fixture, routine) > 0) {
    assert.ok(Date.now() < deadline, "The folder retries ended.");
    await delay(10);
    await runCauseEffect(fixture.scheduler.processDue(now));
  }
}

async function failedSendsDoNotPileUp(fixture: Fixture) {
  const routine = createRoutine(fixture, "Failing sends", everyThreeMinutes(), "skip");
  const original = fixture.store.getOrCreate;
  fixture.store.getOrCreate = () => Effect.fail(new StoredStateFailure({ cause: new Error("workspace unavailable") }));
  try {
    let at = Date.parse(routine.trigger.nextRunAt);
    for (let tick = 0; tick < 5; tick += 1) {
      await runCauseEffect(fixture.scheduler.processDue(new Date(at + 1_000)));
      await settleFolderRetries(fixture, routine, new Date(at + 1_000));
      at += 3 * MINUTE;
    }
  } finally {
    fixture.store.getOrCreate = original;
  }
  const errors = [...new Set(fixture.runs.listRuns(fixture.agentId, routine.id, 100).map((run) => run.error))];
  const result = { unsentQueued: unsentQueued(fixture, routine), statuses: statuses(fixture, routine), errors };
  assert.equal(result.unsentQueued, 0);
  assert.equal(result.statuses.failed, FAILURES_BEFORE_SLOWER_RUNS);
  assert.deepEqual(errors, [sourceText("error.backend.scheduledRunFolderUnavailable")]);
  fixture.scheduler.update(
    { agentId: fixture.agentId, routineId: routine.id, active: false },
    { recordConversationEvent: false },
  );
  return result;
}

async function folderCase(
  fixture: Fixture,
  name: string,
  whileClosed: (routine: Routine, reopen: () => Promise<void>, now: Date) => Promise<void>,
): Promise<FolderCase> {
  const { agentId, runs, scheduler, store } = fixture;
  const routine = createRoutine(fixture, name, everyThreeMinutes(), "skip");
  scheduler.update({ agentId, routineId: routine.id, checkScript: "check.sh" }, { recordConversationEvent: false });
  const agent = store.get(agentId);
  assert.ok(agent);
  const agentsFolder = dirname(agent.workspacePath);
  const away = `${agentsFolder}-away`;
  let closed = true;
  await rename(agentsFolder, away);
  await writeFile(agentsFolder, "");
  const reopen = async () => {
    if (!closed) return;
    closed = false;
    await rm(agentsFolder);
    await rename(away, agentsFolder);
  };
  const scriptsBefore = checkScriptRuns;
  const now = new Date(Date.parse(routine.trigger.nextRunAt) + 1_000);
  const jobs: Promise<void>[] = [];
  try {
    await runCauseEffect(
      scheduler.processDue(
        now,
        () => true,
        (job) => jobs.push(Effect.runPromise(job)),
      ),
    );
    await Promise.all(jobs);
    assert.deepEqual(statuses(fixture, routine), { queued: 1 }, `${name}: the run waits`);
    assert.equal(sent(fixture, routine).length, 0, name);
    const nextTry = scheduler.nextDueAt();
    assert.ok(nextTry && Date.parse(nextTry) <= Date.now() + 40, `${name}: the timer has the next try`);
    await whileClosed(routine, reopen, now);
    await settleFolderRetries(fixture, routine, now);
  } finally {
    await reopen();
  }
  await delay(60);
  await runCauseEffect(scheduler.processDue(now));
  const result = {
    sent: sent(fixture, routine).length,
    statuses: statuses(fixture, routine),
    errors: runs.listRuns(agentId, routine.id).map((run) => run.error),
    checkScriptRuns: checkScriptRuns - scriptsBefore,
  };
  if (runs.getRecord(agentId, routine.id))
    scheduler.update({ agentId, routineId: routine.id, active: false }, { recordConversationEvent: false });
  return result;
}

async function folderRetries(fixture: Fixture): Promise<Record<string, FolderCase>> {
  const { agentId, scheduler } = fixture;
  const opened = await folderCase(fixture, "Folder opens again", async (_routine, reopen) => reopen());
  assert.deepEqual(opened, { sent: 1, statuses: { queued: 1 }, errors: [null], checkScriptRuns: 1 });

  const lost = await folderCase(fixture, "Folder stays away", async () => {});
  assert.deepEqual(lost, {
    sent: 0,
    statuses: { failed: 1 },
    errors: [sourceText("error.backend.scheduledRunFolderUnavailable")],
    checkScriptRuns: 1,
  });

  const nextSlot = await folderCase(fixture, "Next time slot comes", async (routine, reopen, now) => {
    const later = new Date(now.getTime() + 3 * MINUTE);
    await runCauseEffect(scheduler.processDue(later));
    const nextRunAt = fixture.runs.get(agentId, routine.id)?.trigger.nextRunAt ?? "";
    assert.ok(Date.parse(nextRunAt) > later.getTime(), "The next time slot is done.");
    await reopen();
  });
  assert.deepEqual(nextSlot, { sent: 1, statuses: { queued: 1 }, errors: [null], checkScriptRuns: 1 });

  const stopped = await folderCase(fixture, "Stopped by the user", async (routine, reopen) => {
    const [run] = fixture.runs.activeRuns(agentId, routine.id);
    assert.ok(run);
    await runCauseEffect(scheduler.stopRun({ agentId, routineId: routine.id, runId: run.id }));
    await reopen();
  });
  assert.equal(stopped.sent, 0);
  assert.deepEqual(stopped.statuses, { cancelled: 1 });

  const deleted = await folderCase(fixture, "Deleted by the user", async (routine, reopen) => {
    await runCauseEffect(scheduler.delete({ agentId, routineId: routine.id }, { recordConversationEvent: false }));
    await reopen();
  });
  assert.equal(deleted.sent, 0);

  const paused = await folderCase(fixture, "Turned off by the user", async (routine, reopen) => {
    scheduler.update({ agentId, routineId: routine.id, active: false }, { recordConversationEvent: false });
    await reopen();
  });
  assert.equal(paused.sent, 0);
  assert.deepEqual(paused.statuses, { cancelled: 1 });

  const ended = await folderCase(fixture, "Routine ends", async (routine, reopen, now) => {
    const endsAt = new Date(now.getTime() + MINUTE);
    scheduler.update(
      { agentId, routineId: routine.id, endsAt: endsAt.toISOString() },
      { recordConversationEvent: false },
    );
    await runCauseEffect(scheduler.processDue(new Date(endsAt.getTime() + 1_000)));
    await reopen();
  });
  assert.equal(ended.sent, 0);
  assert.deepEqual(ended.statuses, { cancelled: 1 });
  assert.deepEqual(ended.errors, [sourceText("error.backend.routineRunNotStarted")]);

  const testRun = await folderCase(fixture, "Test run", async (routine, reopen) => {
    await assert.rejects(
      runCauseEffect(scheduler.test({ agentId, routineId: routine.id })),
      new Error(sourceText("error.backend.routineRunNotStarted")),
    );
    assert.deepEqual(statuses(fixture, routine), { queued: 1, failed: 1 }, "A test run fails at once.");
    await reopen();
  });
  assert.equal(testRun.sent, 1);
  return { opened, lost, nextSlot, stopped, deleted, paused, ended, testRun };
}

async function resumeCase(fixture: Fixture, name: string, setup: () => Routine, expectSent: number) {
  const routine = setup();
  await startRoutines(fixture);
  const result: CaseResult = {
    name,
    sent: sent(fixture, routine),
    unsentQueued: unsentQueued(fixture, routine),
    statuses: statuses(fixture, routine),
  };
  assert.equal(result.sent.length, expectSent, name);
  assert.equal(result.unsentQueued, 0, name);
  return { routine, result };
}

async function busyRetryKeepsTheCurrentInstruction(fixture: Fixture) {
  const routine = createRoutine(fixture, "Busy", everyThreeMinutes(), "run-once");
  seedLeftovers(fixture, routine, 2);
  fixture.scheduler.update(
    { agentId: fixture.agentId, routineId: routine.id, instruction: "Busy new instruction" },
    { recordConversationEvent: false },
  );
  const errorsBefore = fixture.errors.length;
  const original = fixture.store.getOrCreate;
  const busy = Object.assign(new Error("database is locked"), { code: "ERR_SQLITE_ERROR", errcode: 5 });
  fixture.store.getOrCreate = () => Effect.fail(new StoredStateFailure({ cause: busy }));
  try {
    await startRoutines(fixture);
  } finally {
    fixture.store.getOrCreate = original;
  }
  assert.deepEqual(statuses(fixture, routine), { queued: 1, cancelled: 1 }, "The newest run waits for the database.");
  assert.equal(fixture.errors.length, errorsBefore, "A short lock shows no error.");
  await runCauseEffect(fixture.scheduler.processDue(new Date()));
  const result: CaseResult = {
    name: "busy database at start",
    sent: sent(fixture, routine),
    unsentQueued: unsentQueued(fixture, routine),
    statuses: statuses(fixture, routine),
  };
  assert.deepEqual(
    result.sent.map(({ text }) => text),
    ["Busy new instruction"],
  );
  assert.equal(result.unsentQueued, 0);
  return result;
}

async function stopBeforeAttach(fixture: Fixture, deliveryStarted: boolean): Promise<string[]> {
  const { agentId, mailbox, runs } = fixture;
  const routine = createRoutine(fixture, `Stopped ${deliveryStarted}`, everyThreeMinutes(), "skip");
  const [scheduledFor = ""] = seedLeftovers(fixture, routine, 1);
  const [run] = runs.listRuns(agentId, routine.id);
  assert.ok(run);
  const receipt = await runCauseEffect(
    mailbox.enqueue({
      sender: { kind: "routine", routineId: routine.id, runId: run.id, routineName: routine.name, scheduledFor },
      recipientAgentIds: [agentId],
      text: run.instruction,
      draftIds: [],
      replyToMessageId: null,
      idempotencyKey: `routine:${routine.trigger.id}:${scheduledFor}`,
    }),
  );
  const deliveryId = receipt.deliveries[0]?.id;
  assert.ok(deliveryId);
  if (deliveryStarted) await runCauseEffect(mailbox.markStarting(deliveryId));
  await startRoutines(fixture);
  const [after] = runs.listRuns(agentId, routine.id);
  assert.equal(after?.deliveryId ?? null, deliveryStarted ? deliveryId : null);
  return [after?.status ?? "", mailbox.getDelivery(deliveryId)?.delivery.status ?? ""];
}

async function runMadeDuringStart(fixture: Fixture, afterDispatch: boolean): Promise<CaseResult> {
  const { mailbox, runs, scheduler } = fixture;
  const name = afterDispatch ? "live run sent while old runs are cancelled" : "live run still in its first step";
  const routine = createRoutine(fixture, name, everyThreeMinutes(), "skip");
  seedLeftovers(fixture, routine, 1);
  scheduler.skipMissed(new Date());
  const release = Deferred.makeUnsafe<void>();
  const enqueue = mailbox.enqueue;
  const pendingRuns = AgentRoutineStore.prototype.pendingRuns;
  const jobs: Promise<void>[] = [];
  mailbox.enqueue = Effect.fn("LeftoverRuns.holdEnqueue")(function* (input: Parameters<typeof enqueue>[0]) {
    yield* Deferred.await(release);
    return yield* enqueue.call(mailbox, input);
  });
  const finishLiveRun = async () => {
    await Effect.runPromise(Deferred.succeed(release, undefined));
    await Promise.all(jobs);
  };
  try {
    await runCauseEffect(
      scheduler.processDue(
        new Date(Date.parse(routine.trigger.nextRunAt) + 1_000),
        () => true,
        (job) => jobs.push(Effect.runPromise(job)),
      ),
    );
    const listed = runs.pendingRuns();
    if (afterDispatch) {
      await finishLiveRun();
      AgentRoutineStore.prototype.pendingRuns = () => listed;
    }
    await runCauseEffect(scheduler.resumePendingRuns());
    await finishLiveRun();
  } finally {
    mailbox.enqueue = enqueue;
    AgentRoutineStore.prototype.pendingRuns = pendingRuns;
  }
  const result: CaseResult = {
    name,
    sent: sent(fixture, routine),
    unsentQueued: unsentQueued(fixture, routine),
    statuses: statuses(fixture, routine),
  };
  assert.deepEqual(result.statuses, { queued: 1, cancelled: 1 }, name);
  assert.equal(result.sent.length, 1, name);
  assert.equal(result.unsentQueued, 0, name);
  return result;
}

const root = await mkdtemp(join(tmpdir(), "openbot-routine-leftover-runs-"));
let checkScriptRuns = 0;
const fixture = await openFixture(root, {
  folderRetryDelaysMs: FOLDER_RETRY_DELAYS_MS,
  hooks: {
    runCheckScript: (_run, scriptName) =>
      Effect.sync(() => {
        checkScriptRuns += 1;
        return { kind: "wake", scriptName };
      }),
  },
});
const report: Report = { passed: false };
try {
  report.failedSends = await failedSendsDoNotPileUp(fixture);
  report.folder = await folderRetries(fixture);

  const disabled = await resumeCase(
    fixture,
    "turned off after its instruction changed",
    () => {
      const routine = createRoutine(fixture, "Turned off", everyThreeMinutes(), "skip");
      fixture.scheduler.update(
        { agentId: fixture.agentId, routineId: routine.id, instruction: "Turned off new instruction" },
        { recordConversationEvent: false },
      );
      fixture.scheduler.update(
        { agentId: fixture.agentId, routineId: routine.id, active: false },
        { recordConversationEvent: false },
      );
      seedLeftovers(fixture, routine, LEFTOVERS);
      return routine;
    },
    0,
  );
  assert.equal(disabled.result.statuses.cancelled, LEFTOVERS);
  report.turnedOff = disabled.result;

  const skip = await resumeCase(
    fixture,
    "on with Skip",
    () => {
      const routine = createRoutine(fixture, "Skip", everyThreeMinutes(), "skip");
      seedLeftovers(fixture, routine, LEFTOVERS);
      return routine;
    },
    0,
  );
  report.skip = skip.result;

  let newest = "";
  const runOnce = await resumeCase(
    fixture,
    "on with Run once",
    () => {
      const routine = createRoutine(fixture, "Run once", everyThreeMinutes(), "run-once");
      newest = seedLeftovers(fixture, routine, LEFTOVERS).at(-1) ?? "";
      fixture.scheduler.update(
        { agentId: fixture.agentId, routineId: routine.id, instruction: "Run once new instruction" },
        { recordConversationEvent: false },
      );
      return routine;
    },
    1,
  );
  assert.equal(runOnce.result.sent[0]?.scheduledFor, newest);
  assert.equal(runOnce.result.sent[0]?.text, "Run once new instruction");
  assert.equal(runOnce.result.statuses.cancelled, LEFTOVERS - 1);
  report.runOnce = runOnce.result;

  const once = await resumeCase(
    fixture,
    "one-time reminder made before a stop",
    () => {
      const at = new Date(Math.ceil(Date.now() / MINUTE) * MINUTE + 30 * MINUTE);
      const routine = createRoutine(
        fixture,
        "One time",
        { kind: "once", date: at.toISOString().slice(0, 10), time: at.toISOString().slice(11, 16) },
        "run-once",
      );
      fixture.runs.createRun(routine, routine.trigger.id, "scheduled", routine.trigger.nextRunAt);
      fixture.runs.completeTrigger(routine.id, routine.trigger.id, new Date(Date.now() - 1_000));
      return routine;
    },
    1,
  );
  report.oneTime = once.result;

  const manual = await resumeCase(
    fixture,
    "test run of a routine that is off",
    () => {
      const routine = createRoutine(fixture, "Test run", everyThreeMinutes(), "skip");
      fixture.scheduler.update(
        { agentId: fixture.agentId, routineId: routine.id, active: false },
        { recordConversationEvent: false },
      );
      fixture.runs.createRun(routine, null, "test", new Date().toISOString());
      return routine;
    },
    1,
  );
  report.testRun = manual.result;
  report.busyRetry = await busyRetryKeepsTheCurrentInstruction(fixture);
  report.madeDuringStart = [await runMadeDuringStart(fixture, false), await runMadeDuringStart(fixture, true)];
  report.savedDelivery = {
    waiting: await stopBeforeAttach(fixture, false),
    started: await stopBeforeAttach(fixture, true),
  };
  assert.deepEqual(report.savedDelivery, { waiting: ["cancelled", "cancelled"], started: ["queued", "starting"] });
  report.passed = true;
} catch (error) {
  report.error = error instanceof Error ? error.message : String(error);
  process.exitCode = 1;
} finally {
  fixture.close();
  await rm(root, { recursive: true, force: true });
  await mkdir(OUT, { recursive: true });
  await writeFile(join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
  process.stdout.write(`${report.passed ? "PASS" : "FAIL"}: report in ${join(OUT, "report.json")}\n`);
}
