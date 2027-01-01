import { setSystemTime } from "bun:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type {
  AgentEvent,
  ConversationMessage,
  Routine,
  RoutineMissedPolicy,
  RoutineRun,
  RoutineSchedule,
  UpdateRoutineInput,
} from "@openbot/contracts/ipc";
import { sourceText } from "@openbot/i18n/source";
import { Effect } from "effect";
import { ConversationRuntime } from "../src/backend/agent/conversation-runtime";
import type { RoutineScheduler } from "../src/backend/agent/routine-scheduler";
import { COMPLETE_ROUTINE_TOOL } from "../src/backend/agent/routine-tools";
import { AgentRoutineStore } from "../src/backend/agent-routine-store";
import { AgentStore } from "../src/backend/agent-store";
import { runCauseEffect } from "../src/backend/effect-boundary";
import { MailboxStore } from "../src/backend/mailbox-store";
import { OpenBotDatabase } from "../src/backend/openbot-database";
import { parseLocalCreateRoutine, parseLocalUpdateRoutine } from "../src/main/ipc/agent-inputs";
import {
  FIRST_MORNING_DAYS,
  FIRST_MORNING_WEEKS,
  type FirstMorningPlan,
  firstMorningPlan,
  lastMorning,
  weeklyMorningPlan,
} from "../src/renderer/src/features/first-morning/first-morning-plan";
import { saveWeeklyMorning } from "../src/renderer/src/features/first-morning/first-morning-weekly";
import { type E2eStep, makeStep } from "./e2e-report";
import { startTestScheduler } from "./routine-scheduler-fixture";
import { routineTestThreads } from "./routine-test-threads";

const ROOT = resolve(import.meta.dirname, "..");
const OUT = join(ROOT, ".openbot-build", "routine-end-time-e2e");
const STEP_DEADLINE_MS = 15_000;
const DAY = "2031-03-03";
const at = (time: string) => new Date(`${DAY}T${time}:00.000Z`);

interface Fixture {
  database: OpenBotDatabase;
  mailbox: MailboxStore;
  scheduler: RoutineScheduler;
  agentId: string;
  threadId: string;
  endNotices(): ConversationMessage[];
  events: AgentEvent[];
  errors: string[];
  shownNotices: string[];
  close(): void;
}

let usageLimited = false;
let checkScriptGate: Promise<boolean> = Promise.resolve(false);
const forkedRuns: Promise<void>[] = [];
let onRoutineThread: (() => void) | null = null;

async function openFixture(root: string): Promise<Fixture> {
  const database = new OpenBotDatabase(join(root, "state"));
  const store = new AgentStore(join(root, "state"), join(root, "home"), database);
  const mailbox = new MailboxStore(join(root, "state"), store.sharedRoot, database);
  let conversation: ConversationRuntime | undefined;
  try {
    await runCauseEffect(store.initialize());
    await runCauseEffect(mailbox.initialize());
    const agent =
      store.list()[0] ??
      (await runCauseEffect(
        store.createAgent({
          name: "End time fixture",
          description: "Synthetic end time fixture",
          avatarSeed: "routine-end-time",
          avatarHue: null,
        }),
      ));
    const events: AgentEvent[] = [];
    const errors: string[] = [];
    const shownNotices: string[] = [];
    conversation = new ConversationRuntime(
      store,
      () => {},
      () => store.list(),
    );
    const runtime = conversation;
    const threads = routineTestThreads(store, mailbox, runtime);
    const { scheduler, timer } = startTestScheduler(
      { store, mailbox, conversation: runtime },
      {
        emit: (event) => events.push(event),
        emitError: (code) => errors.push(code),
        usageLimited: () => usageLimited,
        routineThread: (agentId, routineId, routineName) => {
          onRoutineThread?.();
          return threads(agentId, routineId, routineName);
        },
        runCheckScript: (_run, checkScript) =>
          Effect.promise(() => checkScriptGate).pipe(
            Effect.map((skips) =>
              skips ? { kind: "skip" as const } : { kind: "wake" as const, scriptName: checkScript },
            ),
          ),
        endNoticeShown: (report) => Effect.sync(() => shownNotices.push(report.messageId)),
        forkRun: (run) => {
          forkedRuns.push(Effect.runPromise(run));
        },
      },
    );
    const threadId = store.get(agent.id)?.threadId ?? "";
    return {
      database,
      mailbox,
      scheduler,
      agentId: agent.id,
      threadId,
      endNotices: () =>
        database
          .readConversation(agent.id, store.get(agent.id)?.threadId ?? null)
          .messages.filter((message) => message.id.startsWith("routine-end:")),
      events,
      errors,
      shownNotices,
      close() {
        timer.dispose();
        runtime.dispose();
        database.close();
      },
    };
  } catch (error) {
    conversation?.dispose();
    database.close();
    throw error;
  }
}

const report: { passed: boolean; steps: E2eStep[] } = { passed: false, steps: [] };
const step = makeStep(report.steps, { deadlineMs: STEP_DEADLINE_MS });

const root = await mkdtemp(join(tmpdir(), "openbot-routine-end-time-"));
let fixture: Fixture | undefined;

function current(): Fixture {
  assert.ok(fixture, "The fixture is open.");
  return fixture;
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

function queuedOf(id: string): number {
  const { mailbox, agentId } = current();
  return mailbox.queuedDeliveryIds(agentId).filter((deliveryId) => {
    const sender = mailbox.getDelivery(deliveryId)?.delivery.sender;
    return sender?.kind === "routine" && sender.routineId === id;
  }).length;
}

function create(
  name: string,
  endsAt?: string,
  schedule?: RoutineSchedule,
  extra: { missedPolicy?: RoutineMissedPolicy; checkScript?: string } = {},
): Routine {
  return current().scheduler.create(
    {
      ...parseLocalCreateRoutine({
        agentId: current().agentId,
        name,
        instruction: `Watch for the reply to ${name}.`,
        active: true,
        timezone: "UTC",
        schedule: schedule ?? { kind: "custom", expression: "*/15 * * * *" },
        ...(endsAt ? { endsAt } : {}),
        ...(extra.missedPolicy ? { missedPolicy: extra.missedPolicy } : {}),
      }),
      ...(extra.checkScript ? { checkScript: extra.checkScript } : {}),
    },
    { recordConversationEvent: false },
  );
}

function runsOf(id: string): RoutineRun[] {
  return current().scheduler.listRuns({ agentId: current().agentId, routineId: id, limit: 50 }, true);
}

function personUpdate(fields: Omit<UpdateRoutineInput, "agentId">): Routine {
  return current().scheduler.update(parseLocalUpdateRoutine({ agentId: current().agentId, ...fields }), {
    recordConversationEvent: false,
  });
}

interface ToolArguments {
  routineId?: string;
  name?: string;
  instruction?: string;
  limitPolicy?: "wait" | "skip";
  endsAt?: string | null;
  active?: boolean;
  schedule?: RoutineSchedule;
}

async function agentTool(tool: string, args: ToolArguments): Promise<{ success: boolean; text: string }> {
  const result = await runCauseEffect(
    current().scheduler.handleTool(
      {
        threadId: current().threadId,
        turnId: `turn-${tool}`,
        callId: `call-${tool}`,
        namespace: null,
        tool,
        arguments: args,
      },
      current().agentId,
      () => false,
      () => "not_person",
      () => false,
    ),
  );
  assert.ok(result, `The scheduler handles ${tool}.`);
  const item = result.contentItems[0];
  return { success: result.success, text: item?.type === "inputText" ? item.text : "" };
}

async function cancelQueued(): Promise<void> {
  const { mailbox, agentId } = current();
  for (const deliveryId of mailbox.queuedDeliveryIds(agentId))
    await runCauseEffect(mailbox.cancel(agentId, deliveryId));
}

async function pass(now: Date): Promise<void> {
  setSystemTime(now);
  await runCauseEffect(current().scheduler.processDue(now));
}

async function finishRuns(id: string): Promise<void> {
  const { agentId, mailbox, scheduler } = current();
  for (const run of runsOf(id)) {
    if (run.status !== "queued" || !run.deliveryId) continue;
    await runCauseEffect(mailbox.markStarting(run.deliveryId));
    await runCauseEffect(mailbox.markRunning(run.deliveryId, `turn-${run.id}`));
    await runCauseEffect(mailbox.markTerminal(run.deliveryId, "completed", null));
    const delivery = mailbox.getDelivery(run.deliveryId)?.delivery;
    assert.ok(delivery);
    assert.equal(scheduler.reconcileDeliveries(agentId, [delivery]), true, "A finished run reports a routine change.");
  }
}

function acceptMorning(name: string, plan: FirstMorningPlan, missedPolicy: RoutineMissedPolicy = "run-once"): Routine {
  const { agentId, scheduler } = current();
  return scheduler.create(
    parseLocalCreateRoutine({
      agentId,
      name,
      instruction: "Repeat the task from our chat.",
      active: true,
      timezone: plan.timezone,
      schedule: plan.schedule,
      missedPolicy,
      runIn: "chat",
      endsAt: plan.endsAt,
    }),
    { recordConversationEvent: false },
  );
}

const finished = (id: string) => runsOf(id).filter((run) => run.status === "succeeded").length;

async function restartAt(closed: Date, opened: Date): Promise<void> {
  setSystemTime(closed);
  current().close();
  fixture = undefined;
  setSystemTime(opened);
  fixture = await openFixture(root);
  current().scheduler.skipMissed(opened);
  await runCauseEffect(current().scheduler.resumePendingRuns());
  await pass(opened);
}

try {
  let followUpId = "";

  await step("A follow-up with an end time runs until the end time", async () => {
    setSystemTime(at("10:01"));
    fixture = await openFixture(root);
    const created = create("Invoice follow-up", at("11:00").toISOString());
    followUpId = created.id;
    assert.equal(created.endsAt, at("11:00").toISOString());
    assert.equal(current().scheduler.nextDueAt(), at("10:15").toISOString());
    await pass(at("10:15"));
    assert.equal(deliveries(followUpId), 1);
    await cancelQueued();
    return { endsAt: routine(followUpId).endsAt, deliveries: deliveries(followUpId) };
  });

  await step("The agent cannot move the end time later or remove it, but can move it earlier", async () => {
    const later = await agentTool("update_routine", { routineId: followUpId, endsAt: at("13:00").toISOString() });
    const removed = await agentTool("update_routine", { routineId: followUpId, endsAt: null });
    const once = await agentTool("update_routine", {
      routineId: followUpId,
      schedule: { kind: "once", date: DAY, time: "12:00" },
    });
    assert.equal(later.success, false);
    assert.equal(removed.success, false);
    assert.equal(once.success, false, "The agent cannot drop the end time with a once schedule.");
    assert.match(later.text, /Only a person's message/);
    assert.equal(routine(followUpId).endsAt, at("11:00").toISOString());
    const earlier = await agentTool("update_routine", { routineId: followUpId, endsAt: at("10:50").toISOString() });
    assert.equal(earlier.success, true);
    assert.equal(routine(followUpId).endsAt, at("10:50").toISOString());
    return { later: later.success, removed: removed.success, earlier: routine(followUpId).endsAt };
  });

  await step("The agent hears that a one-time routine does not keep limitPolicy skip", async () => {
    const save = async (tool: string, args: ToolArguments) => {
      const result = await agentTool(tool, args);
      assert.equal(result.success, true, result.text);
      const saved: { id: string; limitPolicy: string; limitPolicyNote?: string } = JSON.parse(result.text);
      return saved;
    };
    const define = (name: string, schedule: RoutineSchedule, limitPolicy?: "wait" | "skip") =>
      save("create_routine", {
        name,
        instruction: "Send the report.",
        schedule,
        active: false,
        ...(limitPolicy ? { limitPolicy } : {}),
      });
    const onceSchedule = { kind: "once", date: DAY, time: "18:00" } as const;
    const once = await define("One report", onceSchedule, "skip");
    const updated = await save("update_routine", { routineId: once.id, limitPolicy: "skip" });
    for (const saved of [once, updated]) {
      assert.equal(saved.limitPolicy, "wait");
      assert.match(saved.limitPolicyNote ?? "", /always uses "wait"/);
    }
    const renamed = await save("update_routine", { routineId: once.id, name: "One late report" });
    const waits = await define("One waiting report", onceSchedule, "wait");
    const unset = await define("One plain report", onceSchedule);
    for (const saved of [renamed, waits, unset]) {
      assert.equal(saved.limitPolicy, "wait");
      assert.equal(saved.limitPolicyNote, undefined);
    }
    const daily = await define("Daily report", { kind: "daily", time: "18:00" }, "skip");
    const dailyUpdated = await save("update_routine", { routineId: daily.id, limitPolicy: "skip" });
    for (const saved of [daily, dailyUpdated]) {
      assert.equal(saved.limitPolicy, "skip");
      assert.equal(saved.limitPolicyNote, undefined);
    }
    const listed = await agentTool("list_routines", {});
    assert.equal(listed.text.includes("limitPolicyNote"), false);
    for (const { id } of [once, waits, unset, daily]) await agentTool("delete_routine", { routineId: id });
    return { note: once.limitPolicyNote, daily: daily.limitPolicy };
  });

  await step("At the end time the scheduler posts one notice with no model run, also at the usage limit", async () => {
    usageLimited = true;
    await pass(at("10:45"));
    assert.equal(deliveries(followUpId), 2);
    assert.equal(queuedOf(followUpId), 1);
    await pass(at("10:50"));
    assert.equal(queuedOf(followUpId), 0, "The end cancels the run that waits in the queue.");
    const ended = routine(followUpId);
    assert.equal(ended.active, false);
    assert.deepEqual(ended.ended, { at: at("10:50").toISOString(), reason: "cutoff" });
    const notices = current().endNotices();
    assert.equal(notices.length, 1);
    assert.match(notices[0]?.text ?? "", /Invoice follow-up/);
    assert.deepEqual(current().shownNotices, [notices[0]?.id]);
    assert.equal(deliveries(followUpId), 2, "The end time queues no model turn.");
    return { ended: ended.ended, notice: notices[0]?.text, deliveries: deliveries(followUpId) };
  });

  await step("A late or repeated pass does not repeat the notice or run the routine", async () => {
    await pass(at("10:50"));
    await pass(at("11:00"));
    await pass(at("12:00"));
    assert.equal(current().endNotices().length, 1);
    assert.equal(current().shownNotices.length, 1);
    assert.equal(deliveries(followUpId), 2);
    assert.equal(current().scheduler.nextDueAt(), null);
    return { notices: current().endNotices().length, deliveries: deliveries(followUpId) };
  });

  await step("A restart keeps the end and does not repeat the notice", async () => {
    current().close();
    fixture = undefined;
    fixture = await openFixture(root);
    current().scheduler.skipMissed(new Date());
    await runCauseEffect(current().scheduler.resumePendingRuns());
    await pass(at("12:15"));
    assert.equal(routine(followUpId).active, false);
    assert.equal(routine(followUpId).ended?.reason, "cutoff");
    assert.equal(current().endNotices().length, 1);
    assert.equal(deliveries(followUpId), 2);
    return { ended: routine(followUpId).ended, notices: current().endNotices().length };
  });

  await step("Only a person can resume the ended follow-up, with an end time in the future", async () => {
    const byAgent = await agentTool("update_routine", { routineId: followUpId, active: true });
    assert.equal(byAgent.success, false);
    assert.equal(routine(followUpId).active, false);
    assert.throws(
      () => personUpdate({ routineId: followUpId, active: true }),
      (error: unknown) => error instanceof Error && error.message === sourceText("error.backend.routineEndTimePassed"),
    );
    const resumed = personUpdate({ routineId: followUpId, active: true, endsAt: at("14:00").toISOString() });
    assert.equal(resumed.active, true);
    assert.equal(resumed.ended, undefined);
    assert.equal(resumed.endsAt, at("14:00").toISOString());
    usageLimited = false;
    await pass(at("12:30"));
    assert.equal(deliveries(followUpId), 3);
    await cancelQueued();
    return { active: resumed.active, endsAt: resumed.endsAt, deliveries: deliveries(followUpId) };
  });

  await step("complete_routine ends the follow-up once, and its end time then posts no notice", async () => {
    const noEnd = create("Open-ended report");
    const refused = await agentTool(COMPLETE_ROUTINE_TOOL, { routineId: noEnd.id });
    assert.equal(refused.success, false);
    assert.equal(routine(noEnd.id).active, true);
    const doneId = create("Reply watch", at("13:30").toISOString()).id;
    const first = await agentTool(COMPLETE_ROUTINE_TOOL, { routineId: doneId });
    const second = await agentTool(COMPLETE_ROUTINE_TOOL, { routineId: doneId });
    assert.equal(first.success, true);
    assert.equal(JSON.parse(first.text).completed, true);
    assert.equal(JSON.parse(second.text).completed, false);
    assert.equal(routine(doneId).ended?.reason, "done");
    assert.equal(routine(doneId).active, false);
    const noticesBefore = current().endNotices().length;
    await pass(at("13:30"));
    assert.equal(current().endNotices().length, noticesBefore);
    assert.equal(routine(doneId).ended?.reason, "done");
    assert.equal(deliveries(doneId), 0);
    await cancelQueued();
    return { first: JSON.parse(first.text), second: JSON.parse(second.text), notices: current().endNotices().length };
  });

  await step("A person removes the end time and the follow-up keeps running", async () => {
    const removed = personUpdate({ routineId: followUpId, endsAt: null });
    assert.equal(removed.endsAt, undefined);
    await pass(at("14:00"));
    await pass(at("14:15"));
    assert.equal(routine(followUpId).active, true);
    assert.equal(routine(followUpId).ended, undefined);
    assert.deepEqual(current().errors, []);
    await cancelQueued();
    return { active: routine(followUpId).active, deliveries: deliveries(followUpId) };
  });

  await step("A paused follow-up ends at its end time with no notice", async () => {
    const paused = create("Paused watch", at("15:00").toISOString());
    personUpdate({ routineId: paused.id, active: false });
    const notices = current().endNotices().length;
    const shown = current().shownNotices.length;
    await pass(at("15:00"));
    assert.deepEqual(routine(paused.id).ended, { at: at("15:00").toISOString(), reason: "cutoff" });
    assert.equal(current().endNotices().length, notices);
    assert.equal(current().shownNotices.length, shown);
    assert.equal(deliveries(paused.id), 0);
    return { ended: routine(paused.id).ended, notices: current().endNotices().length };
  });

  await step("A once routine keeps no end time", async () => {
    const once = create("One reminder", at("17:00").toISOString(), { kind: "once", date: DAY, time: "16:00" });
    assert.equal(once.endsAt, undefined);
    const withEnd = create("Later once", at("17:00").toISOString());
    assert.equal(withEnd.endsAt, at("17:00").toISOString());
    const changed = personUpdate({ routineId: withEnd.id, schedule: { kind: "once", date: DAY, time: "16:30" } });
    assert.equal(changed.endsAt, undefined);
    assert.deepEqual(current().errors, []);
    return { created: once.endsAt ?? null, changed: changed.endsAt ?? null };
  });

  await step("The agent hears that a one-time routine does not keep its end time", async () => {
    const save = async (tool: string, args: ToolArguments) => {
      const result = await agentTool(tool, args);
      assert.equal(result.success, true, result.text);
      const saved: { id: string; endsAt?: string; endsAtNote?: string; limitPolicyNote?: string } = JSON.parse(
        result.text,
      );
      return saved;
    };
    const onceSchedule = { kind: "once", date: DAY, time: "18:00" } as const;
    const endsAt = at("19:00").toISOString();
    const define = { instruction: "Send the reminder.", active: false };
    const once = await save("create_routine", { ...define, name: "Cutoff reminder", schedule: onceSchedule, endsAt });
    const updated = await save("update_routine", { routineId: once.id, endsAt });
    const both = await save("update_routine", { routineId: once.id, endsAt, limitPolicy: "skip" });
    for (const saved of [once, updated, both]) {
      assert.equal(saved.endsAt, undefined);
      assert.match(saved.endsAtNote ?? "", /endsAt was not saved/);
    }
    assert.match(both.limitPolicyNote ?? "", /always uses "wait"/);
    const cleared = await save("update_routine", { routineId: once.id, endsAt: null });
    const empty = await save("update_routine", { routineId: once.id, endsAt: "" });
    const renamed = await save("update_routine", { routineId: once.id, name: "Later reminder" });
    for (const saved of [cleared, empty, renamed]) assert.equal(saved.endsAtNote, undefined);
    const daily = await save("create_routine", {
      ...define,
      name: "Daily cutoff",
      schedule: { kind: "daily", time: "18:00" },
      endsAt,
    });
    const becameOnce = await save("create_routine", {
      ...define,
      name: "Daily without cutoff",
      schedule: { kind: "daily", time: "18:00" },
    });
    const changed = await save("update_routine", { routineId: becameOnce.id, schedule: onceSchedule, endsAt });
    assert.equal(daily.endsAt, endsAt);
    assert.equal(daily.endsAtNote, undefined);
    assert.equal(changed.endsAt, undefined);
    assert.match(changed.endsAtNote ?? "", /endsAt was not saved/);
    const listed = await agentTool("list_routines", {});
    assert.equal(listed.text.includes("endsAtNote"), false);
    for (const { id } of [once, daily, becameOnce]) await agentTool("delete_routine", { routineId: id });
    return { note: once.endsAtNote, daily: daily.endsAt };
  });

  await step("A routine that changes to a webhook keeps no end time", async () => {
    setSystemTime(at("16:50"));
    const watch = create("Webhook watch", at("17:00").toISOString());
    const routines = new AgentRoutineStore(current().database);
    routines.saveRecord(current().agentId, watch.id, {
      name: watch.name,
      instruction: watch.instruction,
      active: true,
      timezone: "UTC",
      trigger: { kind: "webhook", eventType: null, filters: [], secretCiphertext: "e2e-sealed-secret" },
    });
    const record = () => {
      const found = routines.getRecord(current().agentId, watch.id);
      assert.ok(found, "The webhook routine exists.");
      return found;
    };
    assert.equal(record().endsAt, undefined);
    await pass(at("17:05"));
    assert.equal(record().ended, undefined);
    assert.equal(record().active, true);
    return { endsAt: record().endsAt ?? null, active: record().active };
  });

  await step("A routine that ends during its check script starts no model turn", async () => {
    setSystemTime(at("17:00"));
    const checked = create("Checked watch", at("18:00").toISOString(), undefined, { checkScript: "check.sh" });
    let releaseCheck: (skips: boolean) => void = () => {};
    checkScriptGate = new Promise((resolve) => {
      releaseCheck = resolve;
    });
    forkedRuns.length = 0;
    await pass(at("17:15"));
    assert.ok(forkedRuns.length > 0, "The check script runs in a forked dispatch.");
    const completed = await agentTool(COMPLETE_ROUTINE_TOOL, { routineId: checked.id });
    assert.equal(JSON.parse(completed.text).completed, true);
    releaseCheck(false);
    await Promise.all(forkedRuns);
    checkScriptGate = Promise.resolve(false);
    assert.equal(deliveries(checked.id), 0, "The ended routine queues no model turn after its check script.");
    assert.deepEqual(
      runsOf(checked.id).map((run) => run.status),
      ["cancelled"],
    );
    return { ended: routine(checked.id).ended, runs: runsOf(checked.id).map((run) => run.status) };
  });

  await step("A run whose check script ends after the end time starts no model turn", async () => {
    setSystemTime(at("17:30"));
    const slow = create("Slow check watch", at("17:50").toISOString(), undefined, { checkScript: "check.sh" });
    let releaseCheck: (skips: boolean) => void = () => {};
    checkScriptGate = new Promise((resolve) => {
      releaseCheck = resolve;
    });
    forkedRuns.length = 0;
    await pass(at("17:45"));
    assert.ok(forkedRuns.length > 0, "The check script runs in a forked dispatch.");
    setSystemTime(at("17:55"));
    releaseCheck(false);
    await Promise.all(forkedRuns);
    checkScriptGate = Promise.resolve(false);
    assert.equal(queuedOf(slow.id), 0, "A run past the end time queues no model turn.");
    assert.deepEqual(
      runsOf(slow.id).map((run) => run.status),
      ["cancelled"],
    );
    return { runs: runsOf(slow.id).map((run) => run.status) };
  });

  await step("A routine that ends while its delivery is made starts no model turn", async () => {
    setSystemTime(at("17:00"));
    const late = create("Late end watch", at("18:00").toISOString());
    const routines = new AgentRoutineStore(current().database);
    onRoutineThread = () => {
      onRoutineThread = null;
      routines.endRoutine(current().agentId, late.id, "done");
    };
    await pass(at("17:15"));
    await Promise.all(forkedRuns);
    onRoutineThread = null;
    assert.equal(routine(late.id).ended?.reason, "done");
    assert.equal(queuedOf(late.id), 0, "The ended routine keeps no queued model turn.");
    assert.deepEqual(
      runsOf(late.id).map((run) => run.status),
      ["cancelled"],
    );
    return { ended: routine(late.id).ended, runs: runsOf(late.id).map((run) => run.status) };
  });

  await step("A restart after the end time records no missed run at or after the end time", async () => {
    setSystemTime(at("17:20"));
    const watch = create("Restart watch", at("18:00").toISOString(), undefined, { missedPolicy: "run-once" });
    current().close();
    fixture = undefined;
    setSystemTime(at("19:10"));
    fixture = await openFixture(root);
    current().scheduler.skipMissed(at("19:10"));
    await runCauseEffect(current().scheduler.resumePendingRuns());
    const missed = runsOf(watch.id);
    assert.ok(missed.length > 0, "The restart records the runs it missed before the end time.");
    assert.ok(
      missed.every((run) => Date.parse(run.missed?.until ?? run.scheduledFor) < at("18:00").getTime()),
      "No missed run is at or after the end time.",
    );
    await pass(at("19:10"));
    assert.equal(deliveries(watch.id), 0, "The restart starts no catch-up model turn after the end time.");
    assert.equal(routine(watch.id).ended?.reason, "cutoff");
    return { missed: missed.map((run) => ({ from: run.scheduledFor, ...run.missed })), ended: routine(watch.id).ended };
  });

  await step("A first task repeats at 09:00 local time for 5 mornings over a clock change, then stops", async () => {
    const accepted = new Date("2031-03-06T20:00:00.000Z");
    setSystemTime(accepted);
    const plan = firstMorningPlan(accepted, "America/New_York");
    const morning = acceptMorning("New York morning", plan);
    assert.equal(morning.trigger.nextRunAt, plan.firstRunAt, "The shown first time is the scheduled time.");
    const expected = ["07T14", "08T14", "09T13", "10T13", "11T13"].map((time) => `2031-03-${time}:00:00.000Z`);
    assert.equal(expected.length, FIRST_MORNING_DAYS);
    assert.equal(
      lastMorning(plan.schedule, plan.timezone, accepted, plan.endsAt)?.toISOString(),
      expected.at(-1),
      "The shown last time is the last run.",
    );
    for (const [index, time] of expected.entries()) {
      assert.equal(routine(morning.id).trigger.nextRunAt, time);
      await pass(new Date(Date.parse(time) - 60_000));
      assert.equal(finished(morning.id), index);
      await pass(new Date(time));
      await finishRuns(morning.id);
      assert.equal(finished(morning.id), index + 1);
    }
    const notices = current().endNotices().length;
    await pass(new Date(plan.endsAt));
    await pass(new Date("2031-03-14T13:00:00.000Z"));
    assert.equal(runsOf(morning.id).length, FIRST_MORNING_DAYS);
    assert.equal(routine(morning.id).ended?.reason, "cutoff");
    assert.equal(current().endNotices().length, notices + 1);
    return { runs: expected, ended: routine(morning.id).ended };
  });

  await step("A morning missed while the computer sleeps runs once when it wakes", async () => {
    const accepted = new Date("2031-04-01T15:00:00.000Z");
    setSystemTime(accepted);
    const plan = firstMorningPlan(accepted, "Europe/Warsaw");
    assert.equal(plan.firstRunAt, "2031-04-02T07:00:00.000Z");
    const morning = acceptMorning("Warsaw morning", plan);
    await pass(new Date("2031-04-02T09:40:00.000Z"));
    await finishRuns(morning.id);
    assert.equal(finished(morning.id), 1);
    assert.equal(routine(morning.id).trigger.nextRunAt, "2031-04-03T07:00:00.000Z");
    await pass(new Date("2031-04-05T06:00:00.000Z"));
    await finishRuns(morning.id);
    assert.equal(finished(morning.id), 2, "Two missed mornings give one run.");
    assert.equal(routine(morning.id).trigger.nextRunAt, "2031-04-05T07:00:00.000Z");
    return { runs: finished(morning.id), next: routine(morning.id).trigger.nextRunAt };
  });

  await step("A morning missed while OpenBot is closed runs once at the next start", async () => {
    const accepted = new Date("2031-05-01T15:00:00.000Z");
    setSystemTime(accepted);
    const plan = firstMorningPlan(accepted, "Europe/Warsaw");
    const kept = acceptMorning("Closed morning", plan);
    const skipped = acceptMorning("Closed morning with no catch-up", plan, "skip");
    await restartAt(new Date("2031-05-01T21:00:00.000Z"), new Date("2031-05-02T10:00:00.000Z"));
    await finishRuns(kept.id);
    assert.equal(finished(kept.id), 1);
    assert.equal(finished(skipped.id), 0, "Without the run-once policy the user gets no result.");
    assert.equal(routine(kept.id).trigger.nextRunAt, "2031-05-03T07:00:00.000Z");
    await pass(new Date("2031-05-02T10:05:00.000Z"));
    assert.equal(finished(kept.id), 1);
    return { runOnce: finished(kept.id), skip: finished(skipped.id) };
  });

  await step("Undo before the first morning starts no run", async () => {
    const accepted = new Date("2031-06-01T15:00:00.000Z");
    setSystemTime(accepted);
    const { agentId, scheduler } = current();
    const plan = firstMorningPlan(accepted, "Europe/Warsaw");
    const morning = acceptMorning("Undone morning", plan);
    await runCauseEffect(scheduler.delete({ agentId, routineId: morning.id }));
    await pass(new Date(plan.firstRunAt));
    assert.equal(
      scheduler.list(agentId).some((row) => row.id === morning.id),
      false,
    );
    assert.equal(deliveries(morning.id), 0);
    return { deliveries: deliveries(morning.id) };
  });

  await step("The first time follows the user's time zone and early hours", async () => {
    const first = (now: string, timezone: string) => firstMorningPlan(new Date(now), timezone).firstRunAt;
    const times = {
      tokyoEvening: first("2031-06-02T10:00:00.000Z", "Asia/Tokyo"),
      losAngelesEvening: first("2031-06-03T03:00:00.000Z", "America/Los_Angeles"),
      warsawNight: first("2031-06-02T23:30:00.000Z", "Europe/Warsaw"),
      warsawEarly: first("2031-06-03T04:30:00.000Z", "Europe/Warsaw"),
    };
    assert.deepEqual(times, {
      tokyoEvening: "2031-06-03T00:00:00.000Z",
      losAngelesEvening: "2031-06-03T16:00:00.000Z",
      warsawNight: "2031-06-03T07:00:00.000Z",
      warsawEarly: "2031-06-04T04:00:00.000Z",
    });
    return times;
  });

  await step("Once a week keeps the day of the next morning and stops after 4 runs", async () => {
    const accepted = new Date("2031-07-02T15:00:00.000Z");
    setSystemTime(accepted);
    const plan = firstMorningPlan(accepted, "Europe/Warsaw");
    const morning = acceptMorning("Weekly morning", plan);
    const weekly = weeklyMorningPlan(plan.schedule, plan.timezone, accepted);
    assert.equal(weekly.firstRunAt, plan.firstRunAt);
    personUpdate({ routineId: morning.id, schedule: weekly.schedule, endsAt: weekly.endsAt });
    for (let day = 0; day < 40; day += 1) {
      await pass(new Date(Date.parse(plan.firstRunAt) + day * 86_400_000));
      await finishRuns(morning.id);
    }
    assert.equal(finished(morning.id), FIRST_MORNING_WEEKS);
    assert.equal(routine(morning.id).ended?.reason, "cutoff");
    return { runs: runsOf(morning.id).map((run) => run.scheduledFor) };
  });

  await step("On a joined server an ended or a running morning changes to once a week", async () => {
    const accepted = new Date("2031-09-01T15:00:00.000Z");
    const plan = firstMorningPlan(accepted, "Europe/Warsaw");
    const afterEnd = new Date(Date.parse(plan.endsAt) + 3_600_000);
    const change = async (name: string, now: Date) => {
      setSystemTime(accepted);
      const morning = acceptMorning(name, plan);
      if (now === afterEnd) await pass(afterEnd);
      setSystemTime(now);
      const before = routine(morning.id);
      const writes: string[] = [];
      const saved = await saveWeeklyMorning(
        {
          saveActive: async (weekly) => {
            writes.push("save");
            return personUpdate({ routineId: morning.id, active: true, ...weekly });
          },
          setEndTime: async (routineId, endsAt) => {
            writes.push("end");
            personUpdate({ routineId, endsAt });
          },
        },
        before,
        before.trigger.schedule,
        now,
        () => writes.push("noted"),
      );
      const { active, endsAt, trigger } = routine(morning.id);
      assert.equal(endsAt, saved.endsAt);
      personUpdate({ routineId: morning.id, active: false });
      return { wasActive: before.active, active, kind: trigger.schedule.kind, writes };
    };
    const running = await change("Running morning", accepted);
    const ended = await change("Ended morning", afterEnd);
    assert.deepEqual(running, { wasActive: true, active: true, kind: "weekly", writes: ["save", "noted", "end"] });
    assert.deepEqual(ended, { wasActive: false, active: true, kind: "weekly", writes: ["end", "save"] });
    return { running, ended };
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
