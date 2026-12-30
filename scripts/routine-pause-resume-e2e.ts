import { setSystemTime } from "bun:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import {
  type AgentEvent,
  type ConversationMessage,
  isTurnFailureNotice,
  type Routine,
  routinePausedNotice,
  type UpdateRoutineInput,
} from "@openbot/contracts/ipc";
import { isDynamicRecord } from "@openbot/contracts/runtime-values";
import { sourceText } from "@openbot/i18n/source";
import type { CauseCode } from "@openbot/telemetry";
import { Deferred, Effect, Fiber } from "effect";
import { projectChatMessages } from "../apps/mobile/src/features/chat/model/chat-messages";
import type { RoutineRunsOn } from "../src/backend/agent/routine-failure-streak";
import { AgentThreadStore } from "../src/backend/agent-threads/agent-thread-store";
import { runCauseEffect } from "../src/backend/effect-boundary";
import { parseCreateRoutine, parseUpdateRoutine } from "../src/main/ipc/agent-inputs";
import { type E2eStep, makeStep } from "./e2e-report";
import { openFixture as openRoutineFixture } from "./routine-scheduler-fixture";

const ROOT = resolve(import.meta.dirname, "..");
const OUT = join(ROOT, ".openbot-build", "routine-pause-resume-e2e");
const STEP_DEADLINE_MS = 15_000;
const DAY = "2031-03-03";
const at = (time: string) => new Date(`${DAY}T${time}:00.000Z`);
const DESKTOP_PROJECTION_MODULE = "../src/renderer/src/app-message-projection";
const {
  toAgentMessages,
}: {
  toAgentMessages(messages: readonly ConversationMessage[]): { actionMarker?: { kind: string; text?: string } }[];
} = await import(DESKTOP_PROJECTION_MODULE);

type Fixture = Awaited<ReturnType<typeof openFixture>>;

async function openFixture(root: string, checkScriptSkips = () => Effect.succeed(false)) {
  const events: AgentEvent[] = [];
  const failedSignIns: Pick<RoutineRunsOn, "provider" | "accountId">[] = [];
  const runsOn: RoutineRunsOn = {
    provider: "codex",
    accountId: null,
    choice: "codex/first-model",
    limitEndsAt: null,
  };
  const host = await openRoutineFixture(root, {
    profile: { name: "Pause fixture", description: "Synthetic pause fixture", avatarSeed: "routine-pause" },
    hooks: {
      emit: (event) => events.push(event),
      runCheckScript: (_run, checkScript) =>
        checkScriptSkips().pipe(
          Effect.map((skips) =>
            skips ? { kind: "skip" as const } : { kind: "wake" as const, scriptName: checkScript },
          ),
        ),
      routineRunsOn: () => ({ ...runsOn }),
      signInFailed: (account) => failedSignIns.push(account),
      redactMcp: (text) => text.replace("test-private-value", "[redacted]"),
    },
  });
  const { database, store, agentId } = host;
  function notices() {
    const thread = store.get(agentId)?.threadId ?? null;
    return database.readConversation(agentId, thread).messages.filter(isTurnFailureNotice);
  }
  function pauseNotices() {
    const thread = store.get(agentId)?.threadId ?? null;
    return database.readConversation(agentId, thread).messages.filter((message) => routinePausedNotice(message));
  }
  return { ...host, events, notices, pauseNotices, runsOn, failedSignIns };
}

const report: { passed: boolean; steps: E2eStep[] } = { passed: false, steps: [] };
const step = makeStep(report.steps, { deadlineMs: STEP_DEADLINE_MS });

const root = await mkdtemp(join(tmpdir(), "openbot-routine-pause-"));
let fixture: Fixture | undefined;

function current(): Fixture {
  assert.ok(fixture, "The fixture is open.");
  return fixture;
}

async function reopen(folder: string, checkScriptSkips?: Parameters<typeof openFixture>[1]) {
  current().close();
  fixture = undefined;
  fixture = await openFixture(folder, checkScriptSkips);
}

function routine(id: string): Routine {
  const found = current()
    .scheduler.list(current().agentId)
    .find((row) => row.id === id);
  assert.ok(found, "The routine exists.");
  return found;
}

function deliveries(id: string): number {
  return current()
    .mailbox.taskRoutineDeliveries(current().agentId)
    .filter((message) => message.sender.kind === "routine" && message.sender.routineId === id).length;
}

function runs(id: string): Array<{ scheduledFor: string }> {
  return current().runs.listRuns(current().agentId, id, 50, true);
}

function update(fields: Omit<UpdateRoutineInput, "agentId">): Routine {
  return current().scheduler.update(parseUpdateRoutine({ agentId: current().agentId, ...fields }), {
    recordConversationEvent: false,
  });
}

async function cancelQueued(): Promise<void> {
  const { mailbox, agentId } = current();
  for (const deliveryId of mailbox.queuedDeliveryIds(agentId))
    await runCauseEffect(mailbox.cancel(agentId, deliveryId));
}

async function pass(now: Date): Promise<void> {
  await runCauseEffect(current().scheduler.processDue(now));
}

async function settleDelivery(
  deliveryId: string,
  turnId: string,
  status: "failed" | "completed" | "interrupted",
  error: string | null,
) {
  const { agentId, mailbox, scheduler } = current();
  await runCauseEffect(mailbox.markStarting(deliveryId));
  await runCauseEffect(mailbox.markRunning(deliveryId, turnId));
  await runCauseEffect(mailbox.markTerminal(deliveryId, status, error));
  const delivery = mailbox.getDelivery(deliveryId)?.delivery;
  assert.ok(delivery);
  assert.equal(scheduler.reconcileDeliveries(agentId, [delivery]), true);
  assert.equal(scheduler.reconcileDeliveries(agentId, [delivery]), false);
}

async function passHeld(id: string) {
  const { agentId, runs } = current();
  const nextAt = routine(id).failureHold?.nextAt;
  const before = runs.listRuns(agentId, id, 1)[0]?.id;
  let skipped = 0;
  while (nextAt && routine(id).trigger.nextRunAt < nextAt) {
    const due = new Date(routine(id).trigger.nextRunAt);
    setSystemTime(due);
    await pass(due);
    skipped += 1;
    assert.equal(runs.listRuns(agentId, id, 1)[0]?.id, before, "A held time starts no run.");
  }
  return skipped;
}

async function settleScheduled(
  id: string,
  outcome: "failed" | "completed" | "reported" | "interrupted" | "test",
  cause?: CauseCode,
  everyMinutes = 15,
) {
  const { agentId, runs, scheduler } = current();
  if (outcome !== "test") await passHeld(id);
  const next = new Date(routine(id).trigger.nextRunAt);
  setSystemTime(outcome === "test" ? new Date(next.getTime() - 60_000) : next);
  if (outcome === "test") await runCauseEffect(scheduler.test({ agentId, routineId: id }));
  else await pass(next);
  const run = runs.listRuns(agentId, id, 50).find(({ status }) => status === "queued");
  assert.ok(run?.deliveryId);
  const status = outcome === "test" ? "failed" : outcome === "reported" ? "completed" : outcome;
  const error = status === "failed" ? "Provider error." : outcome === "reported" ? "Task failed." : null;
  if (cause) scheduler.noteFailureCause(run.deliveryId, cause);
  await settleDelivery(run.deliveryId, `turn-${run.id}`, status, error);
  assert.equal(runs.run(run.id)?.error, error);
  if (!routine(id).active) return run.deliveryId;
  const after = new Date(routine(id).trigger.nextRunAt);
  assert.equal(after.getTime() - next.getTime(), outcome === "test" ? 0 : everyMinutes * 60_000);
  return run.deliveryId;
}

function createEvery(name: string, minutes: number): string {
  return current().scheduler.create(
    parseCreateRoutine({
      agentId: current().agentId,
      name,
      instruction: "Prepare the scheduled report.",
      active: true,
      timezone: "UTC",
      schedule: { kind: "interval", amount: minutes, unit: "minutes", anchorAt: new Date().toISOString() },
    }),
    { recordConversationEvent: false },
  ).id;
}

async function failUntilPaused(id: string, cause: CauseCode, minutes: number) {
  const startedAt = Date.parse(routine(id).trigger.nextRunAt);
  const gaps: number[] = [];
  let last = startedAt;
  while (routine(id).active) {
    assert.ok(gaps.length < 500, "The routine must pause.");
    await settleScheduled(id, "failed", cause, minutes);
    gaps.push((Date.now() - last) / 60_000);
    last = Date.now();
  }
  return { failures: gaps.length, gaps: gaps.slice(1), days: (last - startedAt) / 86_400_000 };
}

const pausedEvents = () => current().events.filter((event) => event.type === "routine-paused");

try {
  let cronId = "";

  await step("Create a recurring routine that queues work when it is due", async () => {
    setSystemTime(at("10:01"));
    fixture = await openFixture(root);
    const created = current().scheduler.create(
      parseCreateRoutine({
        agentId: current().agentId,
        name: "Quarter-hour report",
        instruction: "Write the quarter-hour report.",
        active: true,
        timezone: "UTC",
        schedule: { kind: "custom", expression: "*/15 * * * *" },
        missedPolicy: "run-once",
      }),
      { recordConversationEvent: false },
    );
    cronId = created.id;
    assert.equal(created.trigger.nextRunAt, at("10:15").toISOString());
    await pass(at("10:15"));
    assert.equal(deliveries(cronId), 1);
    assert.equal(runs(cronId).length, 1);
    assert.equal(routine(cronId).trigger.nextRunAt, at("10:30").toISOString());
    await cancelQueued();
    return { nextRunAt: routine(cronId).trigger.nextRunAt, deliveries: deliveries(cronId) };
  });

  await step("The decoder refuses a pause that is not a boolean", async () => {
    assert.throws(
      () => parseUpdateRoutine({ agentId: current().agentId, routineId: cronId, active: "false" }),
      /active must be a boolean/,
    );
    assert.equal(routine(cronId).active, true);
    return { active: routine(cronId).active };
  });

  await step("Pause stops due occurrences", async () => {
    setSystemTime(at("10:16"));
    const before = current().events.length;
    const paused = update({ routineId: cronId, active: false });
    assert.equal(paused.active, false);
    assert.ok(
      current()
        .events.slice(before)
        .some((event) => event.type === "routines-changed" && event.agentId === current().agentId),
      "Pause reports the change to the renderer.",
    );
    setSystemTime(at("11:20"));
    await pass(at("11:20"));
    assert.equal(deliveries(cronId), 1);
    assert.equal(runs(cronId).length, 1);
    assert.deepEqual(current().errors, []);
    return { active: routine(cronId).active, deliveries: deliveries(cronId), runs: runs(cronId).length };
  });

  await step("The pause survives a restart", async () => {
    await reopen(root);
    current().scheduler.skipMissed(new Date());
    await runCauseEffect(current().scheduler.resumePendingRuns());
    await pass(at("11:20"));
    assert.equal(routine(cronId).active, false);
    assert.equal(deliveries(cronId), 1);
    assert.equal(runs(cronId).length, 1);
    return { active: routine(cronId).active, deliveries: deliveries(cronId) };
  });

  await step("Resume runs at the next occurrence and does not replay the paused time", async () => {
    const before = current().events.length;
    const resumed = update({ routineId: cronId, active: true });
    assert.equal(resumed.active, true);
    assert.equal(resumed.missedPolicy, "run-once", "The routine asks to replay one missed run.");
    assert.equal(resumed.trigger.nextRunAt, at("11:30").toISOString());
    assert.ok(
      current()
        .events.slice(before)
        .some((event) => event.type === "routines-changed"),
    );
    await pass(at("11:20"));
    assert.equal(deliveries(cronId), 1, "The paused time is not replayed.");
    assert.equal(runs(cronId).length, 1);
    setSystemTime(at("11:30"));
    await pass(at("11:30"));
    assert.equal(deliveries(cronId), 2);
    const scheduled = runs(cronId).map((run) => run.scheduledFor);
    assert.ok(scheduled.includes(at("11:30").toISOString()));
    assert.equal(routine(cronId).trigger.nextRunAt, at("11:45").toISOString());
    await cancelQueued();
    assert.deepEqual(current().errors, []);
    return { nextRunAt: routine(cronId).trigger.nextRunAt, scheduled };
  });

  await step("A paused one-time routine past its time needs a new time to resume", async () => {
    setSystemTime(at("11:31"));
    const once = current().scheduler.create(
      parseCreateRoutine({
        agentId: current().agentId,
        name: "One reminder",
        instruction: "Send the one reminder.",
        active: true,
        timezone: "UTC",
        schedule: { kind: "once", date: DAY, time: "11:40" },
      }),
      { recordConversationEvent: false },
    );
    update({ routineId: once.id, active: false });
    setSystemTime(at("12:00"));
    await pass(at("12:00"));
    assert.equal(deliveries(once.id), 0, "A paused one-time routine does not run at its time.");
    const refusal = (() => {
      try {
        update({ routineId: once.id, active: true });
      } catch (error) {
        return error instanceof Error ? error.message : String(error);
      }
      return undefined;
    })();
    assert.ok(refusal, "Resume without a new time is refused.");
    assert.equal(routine(once.id).active, false);
    const resumed = update({ routineId: once.id, active: true, schedule: { kind: "once", date: DAY, time: "12:15" } });
    assert.equal(resumed.trigger.nextRunAt, at("12:15").toISOString());
    setSystemTime(at("12:15"));
    await pass(at("12:15"));
    assert.equal(deliveries(once.id), 1);
    await pass(at("12:15"));
    assert.equal(deliveries(once.id), 1, "A second pass does not repeat the one-time run.");
    assert.equal(routine(once.id).active, false, "A one-time routine ends after its run.");
    assert.deepEqual(current().errors, []);
    return { refusal, deliveries: deliveries(once.id), activeAfterRun: routine(once.id).active };
  });

  await step("Pause cancels the runs that did not start", async () => {
    const checkStarted = Deferred.makeUnsafe<void>();
    const checkEnds = Deferred.makeUnsafe<void>();
    setSystemTime(at("20:01"));
    await reopen(join(root, "waiting-runs"), () =>
      Deferred.succeed(checkStarted, undefined).pipe(Effect.andThen(Deferred.await(checkEnds)), Effect.as(false)),
    );
    const { agentId, conversation, database, mailbox, runs: store, scheduler } = current();
    const create = (name: string, legacyChat: boolean, checkScript?: string) =>
      scheduler.create(
        {
          ...parseCreateRoutine({
            agentId,
            name,
            instruction: `Prepare ${name}.`,
            active: true,
            ...(legacyChat ? { runIn: "chat" } : {}),
            timezone: "UTC",
            schedule: { kind: "custom", expression: "*/15 * * * *" },
          }),
          ...(checkScript ? { checkScript } : {}),
        },
        { legacyChat },
      );
    const statusOf = (runId: string) => {
      const run = store.run(runId);
      const delivery = run?.deliveryId ? mailbox.getDelivery(run.deliveryId)?.delivery.status : null;
      return `${run?.status}/${delivery}`;
    };
    const queueTest = (routineId: string) => runCauseEffect(scheduler.test({ agentId, routineId }));
    const assertLiveChatIsStored = () => {
      const live = conversation.ensureSnapshot(agentId, null).messages.map((message) => message.id);
      const stored = database.readConversation(agentId, current().store.get(agentId)?.threadId ?? null).messages;
      assert.deepEqual([...live].sort(), stored.map((message) => message.id).sort(), "The open chat shows each event.");
    };
    const pauses = {
      update: (routineId: string) => {
        scheduler.update({ agentId, routineId, active: false });
      },
      save: (routineId: string) => {
        const record = scheduler.getRecord(agentId, routineId);
        assert.ok(record && record.trigger.kind === "schedule");
        const { name, instruction, timezone, trigger } = record;
        scheduler.saveRecord(agentId, routineId, { name, instruction, timezone, active: false, trigger });
      },
    };
    const outcomes: Record<string, string[]> = {};
    for (const [path, pause] of Object.entries(pauses)) {
      for (const legacyChat of [true, false]) {
        const label = `${path} ${legacyChat ? "chat" : "thread"}`;
        const { id } = create(label, legacyChat);
        const started = await queueTest(id);
        assert.ok(started.deliveryId);
        await runCauseEffect(mailbox.markStarting(started.deliveryId));
        const waiting = [await queueTest(id), await queueTest(id)];
        const wake = await runCauseEffect(
          mailbox.enqueue({
            sender: {
              kind: "routine",
              routineId: id,
              runId: waiting[0]?.id ?? "",
              routineName: label,
              scheduledFor: at("20:00").toISOString(),
            },
            recipientAgentIds: [agentId],
            text: "Continue the open wait.",
            draftIds: [],
            replyToMessageId: null,
            idempotencyKey: `wake:${id}`,
          }),
        );
        const wakeId = wake.deliveries[0]?.id;
        assert.ok(wakeId);
        scheduler.update({ agentId, routineId: id, instruction: "Prepare it again." });
        assert.deepEqual(
          waiting.map((run) => statusOf(run.id)),
          ["queued/queued", "queued/queued"],
          `${label}: an edit keeps the waiting runs`,
        );
        pause(id);
        outcomes[label] = waiting.map((run) => statusOf(run.id));
        assert.deepEqual(outcomes[label], ["cancelled/cancelled", "cancelled/cancelled"], label);
        assert.equal(mailbox.getDelivery(wakeId)?.delivery.status, "cancelled", `${label}: the wake is cancelled`);
        assert.equal(statusOf(started.id), "queued/starting", `${label}: a started run continues`);
        assertLiveChatIsStored();
        const later = await queueTest(id);
        pause(id);
        assert.equal(statusOf(later.id), "queued/queued", `${label}: a test run of a paused routine stays`);
        scheduler.update({ agentId, routineId: id, active: true });
        assert.equal(statusOf(waiting[0]?.id ?? ""), "cancelled/cancelled", `${label}: resume brings nothing back`);
        scheduler.update({ agentId, routineId: id, active: false });
      }
    }
    const own = create("own run", false);
    const ownRun = await queueTest(own.id);
    assert.ok(ownRun.deliveryId);
    await runCauseEffect(mailbox.markStarting(ownRun.deliveryId));
    await runCauseEffect(mailbox.markRunning(ownRun.deliveryId, "own-turn"));
    const besideOwn = await queueTest(own.id);
    scheduler.update({ agentId, routineId: own.id, active: false }, { turnId: "own-turn" });
    outcomes["own run"] = [statusOf(besideOwn.id)];
    assert.deepEqual(outcomes["own run"], ["queued/queued"], "A run that pauses its own routine cancels nothing.");
    const checked = create("checked", false, "check.sh");
    setSystemTime(at("20:15"));
    const dispatched: Fiber.Fiber<void>[] = [];
    await runCauseEffect(
      scheduler.processDue(at("20:15"), undefined, (work) => {
        dispatched.push(Effect.runFork(work));
      }),
    );
    await runCauseEffect(Deferred.await(checkStarted));
    scheduler.update({ agentId, routineId: checked.id, active: false });
    await runCauseEffect(Deferred.succeed(checkEnds, undefined));
    for (const fiber of dispatched) await runCauseEffect(Fiber.join(fiber));
    const checkedRun = store.listRuns(agentId, checked.id, 1)[0];
    assert.ok(checkedRun);
    outcomes.checked = [statusOf(checkedRun.id)];
    assert.deepEqual(outcomes.checked, ["cancelled/null"], "A pause during the check script stops the run.");
    assert.deepEqual(current().errors, []);
    return outcomes;
  });

  await step("Three failed provider turns give one warning in chat and leave the schedule active", async () => {
    const warningRoot = join(root, "failures");
    setSystemTime(at("13:01"));
    await reopen(warningRoot);
    const { id } = current().scheduler.create(
      parseCreateRoutine({
        agentId: current().agentId,
        name: "Report test-private-value",
        instruction: "Prepare the scheduled report.",
        active: true,
        timezone: "UTC",
        schedule: { kind: "custom", expression: "*/15 * * * *" },
      }),
      { recordConversationEvent: false },
    );
    await settleScheduled(id, "failed");
    await settleScheduled(id, "failed");
    assert.equal(current().notices().length, 0);
    await reopen(warningRoot);
    await settleScheduled(id, "failed");
    const warnings = current().notices();
    assert.equal(warnings.length, 1);
    const expected = sourceText("error.backend.routineProviderFailuresSlowed", { name: "Report [redacted]" });
    assert.equal(warnings[0]?.text, expected);
    const desktop = toAgentMessages(warnings);
    assert.equal(desktop[0]?.actionMarker?.kind, "no-answer");
    assert.equal(desktop[0]?.actionMarker?.text, expected);
    const mobile = projectChatMessages(warnings);
    assert.ok(mobile[0]?.kind === "no-answer" && mobile[0].text === expected);
    await reopen(warningRoot);
    await settleScheduled(id, "failed");
    assert.equal(current().notices().length, 1);
    for (const reset of ["completed", "reported", "interrupted", "test"] as const) {
      await settleScheduled(id, reset);
      await settleScheduled(id, "failed");
      await settleScheduled(id, "failed");
      assert.equal(current().notices().length, 1, reset);
    }
    update({ routineId: id, active: false });
    setSystemTime(new Date(Date.now() + 60_000));
    update({ routineId: id, active: true });
    await settleScheduled(id, "failed");
    await settleScheduled(id, "failed");
    assert.equal(current().notices().length, 1);
    setSystemTime(new Date(Date.now() + 60_000));
    update({ routineId: id, name: "Edited report" });
    await settleScheduled(id, "failed");
    await settleScheduled(id, "failed");
    assert.equal(current().notices().length, 1);
    await settleScheduled(id, "failed");
    assert.equal(current().notices().length, 2);
    assert.equal(
      current().notices().at(-1)?.text,
      sourceText("error.backend.routineProviderFailuresSlowed", { name: "Edited report" }),
    );
    assert.deepEqual(current().errors, []);
    return { warnings: current().notices().length, runs: runs(id).length, active: routine(id).active };
  });

  await step("A routine that runs in the main chat keeps its schedule and warns once", async () => {
    const folder = join(root, "main-chat");
    await reopen(folder);
    const { id } = current().scheduler.create(
      parseCreateRoutine({
        agentId: current().agentId,
        name: "Main chat",
        instruction: "Prepare the scheduled report.",
        active: true,
        runIn: "chat",
        timezone: "UTC",
        schedule: { kind: "custom", expression: "*/15 * * * *" },
      }),
      { recordConversationEvent: false, legacyChat: true },
    );
    assert.ok(current().runs.mainChatRoutineIds(current().agentId, id).has(id));
    for (let run = 1; run <= 4; run++) {
      const deliveryId = await settleScheduled(id, "failed");
      if (run === 3) {
        const { agentId, conversation, mailbox, scheduler } = current();
        await runCauseEffect(mailbox.requeueFailed(deliveryId));
        const queued = mailbox.getDelivery(deliveryId)?.delivery;
        assert.ok(queued);
        assert.equal(scheduler.reconcileDeliveries(agentId, [queued]), true);
        await settleDelivery(deliveryId, "retry-turn", "failed", "The retry failed.");
        const live = conversation.ensureSnapshot(agentId, null).messages.filter(isTurnFailureNotice);
        assert.equal(live.length, 1, "The retry must not duplicate the warning in the open chat.");
        assert.equal(live[0]?.id, current().notices()[0]?.id);
      }
      assert.equal(current().notices().length, run < 3 ? 0 : 1);
    }
    await reopen(folder);
    assert.equal(current().notices().length, 1);
    await settleScheduled(id, "completed");
    for (let run = 1; run <= 3; run++) {
      await settleScheduled(id, "failed");
      assert.equal(current().notices().length, run < 3 ? 1 : 2);
    }
    assert.deepEqual(current().errors, []);
    return { warnings: current().notices().length, runs: runs(id).length, active: routine(id).active };
  });

  await step("After source deletion the warning stays in the routine thread", async () => {
    await reopen(join(root, "deleted-source"));
    const { agentId, conversation, database, scheduler } = current();
    const threads = new AgentThreadStore(database);
    const source = threads.create({ agentId, origin: "user", title: "Reports", titleSource: "auto" });
    conversation.registerTaskThread(agentId, source.threadId);
    const { id } = scheduler.create(
      parseCreateRoutine({
        agentId,
        name: "Side report",
        instruction: "Prepare the scheduled report.",
        active: true,
        timezone: "UTC",
        schedule: { kind: "custom", expression: "*/15 * * * *" },
      }),
      { sideThreadId: source.threadId },
    );
    await settleScheduled(id, "failed");
    await settleScheduled(id, "failed");
    conversation.forgetExecutionThread(source.threadId);
    threads.delete(source.taskId);
    const worker = threads.threadForRoutine(agentId, id);
    assert.ok(worker);
    const messages = () => database.readConversation(agentId, worker.threadId).messages;
    const warnings = () => messages().filter(isTurnFailureNotice);
    assert.equal(warnings().length, 0);
    await settleScheduled(id, "failed");
    assert.equal(warnings().length, 1, "The routine thread must keep the warning.");
    const firstWarning = warnings()[0]?.id;
    await settleScheduled(id, "failed");
    assert.deepEqual(
      warnings().map((message) => message.id),
      [firstWarning],
    );
    assert.equal(
      messages().some((message) => message.routine),
      false,
    );
    assert.equal(threads.task(source.taskId), null);
    assert.equal(current().notices().length, 0);
    assert.deepEqual(current().errors, []);
    return { warnings: warnings().length, active: routine(id).active };
  });

  await step("Sign-in failures slow a frequent routine step by step, then pause it with one alert", async () => {
    setSystemTime(at("08:01"));
    await reopen(join(root, "sign-in"));
    const id = createEvery("Report test-private-value", 5);
    const { failures, gaps, days } = await failUntilPaused(id, "authentication", 5);
    assert.deepEqual(gaps, [5, 5, 30, 60, 120, 240, 480, 720], "The wait grows and never passes its cap.");
    assert.ok(days >= 1 && days < 1.5, "The pause comes after one day.");
    const paused = routine(id);
    assert.equal(paused.active, false);
    assert.deepEqual(paused.failureHold, { state: "paused", kind: "sign-in", failures, nextAt: null });
    assert.equal(current().failedSignIns.length, failures);
    for (const account of current().failedSignIns)
      assert.deepEqual(
        account,
        { provider: "codex", accountId: null },
        "Each failed sign-in clears the last good answer of its account.",
      );
    assert.equal(paused.ended, undefined, "Old clients read a normal pause.");
    assert.deepEqual(pausedEvents(), [
      {
        type: "routine-paused",
        agentId: current().agentId,
        routineId: id,
        name: "Report [redacted]",
        reason: "sign-in",
      },
    ]);
    const [notice, ...others] = current().pauseNotices();
    assert.ok(notice && others.length === 0);
    assert.deepEqual(routinePausedNotice(notice), { action: "sign-in", provider: "codex", routineId: id });
    assert.ok(notice.text.includes("Report [redacted]") && !notice.text.includes("test-private-value"));
    await pass(new Date(Date.now() + 3 * 86_400_000));
    assert.equal(pausedEvents().length, 1);

    await reopen(join(root, "sign-in"));
    assert.deepEqual(routine(id).failureHold, paused.failureHold, "The reason stays after a restart.");
    assert.equal(current().pauseNotices().length, 1);
    current().scheduler.resumeFixed(current().agentId, { provider: "claude", accountId: null });
    assert.equal(routine(id).active, false, "A sign-in to another provider fixes nothing.");
    setSystemTime(new Date(Date.now() + 60_000));
    current().scheduler.resumeFixed(current().agentId, { provider: "codex", accountId: null });
    const resumed = routine(id);
    assert.equal(resumed.active, true);
    assert.equal(resumed.failureHold, undefined);
    assert.ok(Date.parse(resumed.trigger.nextRunAt) > Date.now());
    const runsBefore = runs(id).length;
    await pass(new Date());
    assert.equal(runs(id).length, runsBefore, "Resume does not start a run at once.");
    await settleScheduled(id, "failed", "authentication", 5);
    assert.equal(routine(id).failureHold, undefined, "Resume starts a new count.");
    assert.deepEqual(current().errors, []);
    return { failures, gaps, days, text: notice.text };
  });

  await step("Only a sign-in on the account that failed ends the wait or the pause of a routine", async () => {
    setSystemTime(at("08:01"));
    await reopen(join(root, "sign-in-account"));
    const own = { provider: "codex", accountId: null } as const;
    const second = { provider: "codex", accountId: "second-account" } as const;
    const signIn = (account: typeof own | typeof second) => {
      setSystemTime(new Date(Date.now() + 60_000));
      current().scheduler.resumeFixed(current().agentId, account);
    };
    Object.assign(current().runsOn, second);
    const id = createEvery("Second account report", 5);
    for (let run = 0; run < 3; run++) await settleScheduled(id, "failed", "authentication", 5);
    const hold = routine(id).failureHold;
    assert.equal(hold?.state, "slowed");
    signIn(own);
    assert.deepEqual(routine(id).failureHold, hold, "A sign-in on another account ended the wait.");
    signIn(second);
    assert.notDeepEqual(routine(id).failureHold, hold, "A sign-in on the failed account did not end the wait.");

    await reopen(join(root, "sign-in-account-paused"));
    Object.assign(current().runsOn, second);
    const pausedId = createEvery("Paused second account report", 1_440);
    await failUntilPaused(pausedId, "authentication", 1_440);
    assert.deepEqual(current().failedSignIns.at(-1), second);
    signIn(own);
    assert.equal(routine(pausedId).active, false, "A sign-in on another account turned the routine on.");
    signIn(second);
    assert.equal(routine(pausedId).active, true, "A sign-in on the failed account did not turn the routine on.");

    await reopen(join(root, "sign-in-account-earlier-record"));
    const savedBefore = createEvery("Report with an earlier record", 1_440);
    await failUntilPaused(savedBefore, "authentication", 1_440);
    const key = `routine:failure-streak:${savedBefore}`;
    const { database } = current();
    const saved = database.commandResult(key);
    assert.ok(isDynamicRecord(saved) && saved.accountId === null);
    const { accountId: _account, ...earlier } = saved;
    database.deleteEventsAndReceipt(key);
    database.dispatch(
      key,
      [
        {
          aggregateType: "routine-run",
          aggregateId: savedBefore,
          eventType: "routine.failure-streak",
          payload: earlier,
        },
      ],
      () => earlier,
    );
    assert.equal(routine(savedBefore).failureHold?.state, "paused", "A record with no account was not read.");
    signIn(second);
    assert.equal(routine(savedBefore).active, false, "A record with no account followed another account.");
    signIn(own);
    assert.equal(routine(savedBefore).active, true, "A record with no account did not follow the own sign-in.");
    assert.deepEqual(current().errors, []);
    return { hold };
  });

  await step("Failed retries of one scheduled run count as one failure", async () => {
    setSystemTime(at("08:01"));
    await reopen(join(root, "retried-run"));
    const { agentId, mailbox, scheduler } = current();
    const id = createEvery("Retried report", 5);
    const failRetry = async (deliveryId: string, turnId: string, cause: CauseCode) => {
      await runCauseEffect(mailbox.requeueFailed(deliveryId));
      const queued = mailbox.getDelivery(deliveryId)?.delivery;
      assert.ok(queued);
      scheduler.reconcileDeliveries(agentId, [queued]);
      scheduler.noteFailureCause(deliveryId, cause);
      await settleDelivery(deliveryId, turnId, "failed", "The retry failed.");
    };
    const count = () => {
      const saved = current().database.commandResult(`routine:failure-streak:${id}`);
      assert.ok(isDynamicRecord(saved));
      return { count: saved.count, kindCount: saved.kindCount, kind: saved.kind };
    };
    const first = await settleScheduled(id, "failed", "billing", 5);
    const before = count();
    for (let retry = 1; retry <= 4; retry++) await failRetry(first, `retry-${retry}`, "billing");
    assert.deepEqual(count(), before, "A retry added a failure.");
    assert.equal(routine(id).failureHold ?? null, null, "Retries of one run slowed the routine.");
    assert.equal(current().notices().length, 0, "Retries of one run warned the user.");
    await failRetry(first, "retry-sign-in", "authentication");
    assert.deepEqual(count(), { count: 1, kindCount: 1, kind: "sign-in" });
    const second = await settleScheduled(id, "failed", "authentication", 5);
    assert.deepEqual(count(), { count: 2, kindCount: 2, kind: "sign-in" });
    await failRetry(first, "retry-late", "authentication");
    await failRetry(second, "retry-second", "authentication");
    assert.deepEqual(count(), { count: 2, kindCount: 2, kind: "sign-in" }, "A late retry added a failure.");
    await settleScheduled(id, "failed", "authentication", 5);
    assert.equal(routine(id).failureHold?.state, "slowed");
    assert.deepEqual(current().errors, []);
    return count();
  });

  await step("Failures of a daily routine do not say that it runs less often", async () => {
    setSystemTime(at("08:01"));
    await reopen(join(root, "daily-failures"));
    const id = createEvery("Daily failing report", 1_440);
    for (let run = 0; run < 3; run++) await settleScheduled(id, "failed", "provider_unavailable", 1_440);
    assert.equal(routine(id).active, true);
    assert.equal(routine(id).failureHold ?? null, null, "The wait delays no run, so the routine is not slowed.");
    const text = current().notices().at(-1)?.text;
    assert.equal(text, sourceText("error.backend.routineProviderFailures", { name: "Daily failing report" }));
    assert.deepEqual(current().errors, []);
    return { text };
  });

  await step("The deletion of an agent deletes the failure records of its routines", async () => {
    setSystemTime(at("08:01"));
    await reopen(join(root, "deleted-agent"));
    const id = createEvery("Report of a deleted agent", 5);
    for (let run = 0; run < 3; run++) await settleScheduled(id, "failed", "authentication", 5);
    const key = `routine:failure-streak:${id}`;
    const { agentId, database, store } = current();
    const before = database.commandResult(key);
    assert.ok(isDynamicRecord(before), "The failures left no record.");
    await runCauseEffect(store.deleteAgent(agentId));
    assert.equal(database.commandResult(key) ?? null, null, "The deleted agent left a failure record.");
    return { recordDeleted: true };
  });

  await step("A restart keeps the slow rate, and a success ends it", async () => {
    setSystemTime(at("08:01"));
    await reopen(join(root, "restart"));
    const id = createEvery("Slow report", 5);
    for (let run = 0; run < 4; run++) await settleScheduled(id, "failed", "billing", 5);
    const hold = routine(id).failureHold;
    assert.equal(hold?.state, "slowed");
    assert.equal(Date.parse(hold.nextAt ?? "") - Date.now(), 60 * 60_000);
    await reopen(join(root, "restart"));
    assert.deepEqual(routine(id).failureHold, hold);
    await runCauseEffect(current().scheduler.test({ agentId: current().agentId, routineId: id }));
    const manual = current()
      .runs.listRuns(current().agentId, id)
      .find((run) => run.status === "queued");
    assert.ok(manual?.deliveryId, "A manual run is never held.");
    await settleDelivery(manual.deliveryId, "manual-turn", "failed", "Provider error.");
    assert.deepEqual(routine(id).failureHold, hold, "A failed manual run does not count.");
    assert.equal(await passHeld(id), 11);
    await settleScheduled(id, "completed", undefined, 5);
    assert.equal(routine(id).failureHold, undefined);
    const last = Date.now();
    await settleScheduled(id, "failed", "billing", 5);
    assert.equal(Date.now() - last, 5 * 60_000, "The normal rate returns at once.");
    assert.equal(pausedEvents().length, 0);
    return { hold };
  });

  for (const repair of ["restart", "clock check"] as const)
    await step(`Failures under a wrong future clock end with the correction: ${repair}`, async () => {
      const folder = join(root, `wrong-clock-${repair.replace(" ", "-")}`);
      setSystemTime(at("08:01"));
      await reopen(folder);
      const id = createEvery("Report under a wrong clock", 5);
      const wrong = new Date(at("08:01").getTime() + 30 * 86_400_000);
      setSystemTime(wrong);
      current().scheduler.skipMissed(wrong);
      for (let run = 0; run < 3; run++) await settleScheduled(id, "failed", "billing", 5);
      assert.equal(routine(id).failureHold?.state, "slowed");
      const corrected = at("08:32");
      setSystemTime(corrected);
      assert.equal(
        routine(id).failureHold?.nextAt,
        routine(id).trigger.nextRunAt,
        "The wait of a wrong clock moved the next run.",
      );
      if (repair === "restart") {
        await reopen(folder);
        current().scheduler.skipMissed(corrected);
      } else current().scheduler.clockMovedBack(corrected);
      assert.equal(routine(id).failureHold, undefined, "The wait of a wrong clock stayed.");
      const nextRunAt = routine(id).trigger.nextRunAt;
      assert.ok(Date.parse(nextRunAt) - corrected.getTime() <= 5 * 60_000, `The next run is at ${nextRunAt}.`);
      const { failures } = await failUntilPaused(id, "billing", 5);
      assert.ok(failures > 3, "The failures of a wrong clock paused the routine.");
      assert.deepEqual(current().errors, []);
      return { nextRunAt, failures };
    });

  await step("A slow schedule is never made faster, and another model ends the wait", async () => {
    setSystemTime(at("08:01"));
    await reopen(join(root, "daily"));
    const id = createEvery("Daily report", 1_440);
    const { failures, gaps, days } = await failUntilPaused(id, "model_not_found", 1_440);
    assert.deepEqual([failures, gaps, days], [3, [1_440, 1_440], 2]);
    const notice = current().pauseNotices()[0];
    assert.equal(notice && routinePausedNotice(notice)?.action, "change-model");
    current().scheduler.resumeFixed(current().agentId);
    assert.equal(routine(id).active, false, "The same model fixes nothing.");
    current().runsOn.choice = "codex/second-model";
    setSystemTime(new Date(Date.now() + 60_000));
    current().scheduler.resumeFixed(current().agentId);
    assert.equal(routine(id).active, true);
    return { failures, days };
  });

  await step("Network failures and usage limits do not pause a good routine early", async () => {
    setSystemTime(at("08:01"));
    await reopen(join(root, "temporary"));
    const id = createEvery("Network report", 5);
    for (let run = 0; run < 12; run++) await settleScheduled(id, "failed", "network", 5);
    assert.equal(routine(id).active, true);
    assert.equal(Date.parse(routine(id).failureHold?.nextAt ?? "") - Date.now(), 60 * 60_000);
    await settleScheduled(id, "completed", undefined, 5);
    assert.equal(routine(id).failureHold, undefined);
    const limitEndsAt = Date.now() + 25 * 60_000;
    current().runsOn.limitEndsAt = limitEndsAt;
    for (let run = 0; run < 3; run++) await settleScheduled(id, "failed", "usage_limit", 5);
    const nextAt = Date.parse(routine(id).failureHold?.nextAt ?? "");
    assert.ok(nextAt >= limitEndsAt && nextAt < limitEndsAt + 5 * 60_000);
    await settleScheduled(id, "completed", undefined, 5);
    const long = createEvery("Network report each six hours", 360);
    const { failures, days } = await failUntilPaused(long, "network", 360);
    assert.deepEqual([failures, days], [57, 14]);
    const notice = current().pauseNotices()[0];
    assert.equal(notice && routinePausedNotice(notice)?.action, "resume");
    return { failures, days };
  });

  await step("An agent that reports failures gets the longest time before the pause", async () => {
    setSystemTime(at("08:01"));
    await reopen(join(root, "reported"));
    const id = createEvery("Reported failures", 360);
    let count = 0;
    while (routine(id).active) {
      await settleScheduled(id, "reported", undefined, 360);
      count += 1;
    }
    assert.equal(count, 29);
    const notice = current().pauseNotices()[0];
    assert.equal(notice && routinePausedNotice(notice)?.action, "open");
    return { failures: count };
  });

  await step("A routine that the store cannot save does not run in a loop", async () => {
    setSystemTime(at("08:01"));
    await reopen(join(root, "broken"));
    const id = createEvery("Broken report", 5);
    const healthy = createEvery("Healthy report", 5);
    current().database.connection.exec(
      `CREATE TRIGGER broken_routine BEFORE INSERT ON projection_routine_runs
       WHEN NEW.routine_id = '${id}' BEGIN SELECT RAISE(ABORT, 'broken'); END`,
    );
    const start = Date.parse(routine(id).trigger.nextRunAt);
    const tries: number[] = [];
    for (let now = start; now < start + 60 * 60_000; ) {
      setSystemTime(new Date(now));
      await pass(new Date(now));
      await cancelQueued();
      const next = Date.parse(current().scheduler.nextDueAt() ?? "");
      assert.ok(next > now, "The timer must not start again at once.");
      tries.push((next - now) / 1_000);
      now = next;
    }
    assert.ok(tries.length < 40, `${tries.length} passes in one hour`);
    assert.equal(current().errors.length, 1, "One report for one broken routine.");
    assert.ok(runs(healthy).length >= 10, "The other routine keeps its times.");
    current().database.connection.exec("DROP TRIGGER broken_routine");
    const repairedAt = new Date(Date.now() + 15 * 60_000);
    setSystemTime(repairedAt);
    await pass(repairedAt);
    assert.equal(runs(id).length, 1, "The routine continues after the repair.");
    return { passes: tries.length };
  });

  report.passed = true;
} finally {
  setSystemTime();
  fixture?.close();
  await rm(root, { recursive: true, force: true });
  mkdirSync(OUT, { recursive: true });
  writeFileSync(join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
  process.stdout.write(`Report: ${join(OUT, "report.json")}\n`);
}
