import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import {
  AGENT_PROVIDERS,
  isNoAnswerNotice,
  type RoutineRun,
  routineRunConversationEventItemType,
} from "@openbot/contracts/ipc";
import { sourceText } from "@openbot/i18n/source";
import { completeLines, readJsonLines } from "./complete-lines";
import { fakeCodexProgram } from "./provider-fakes/codex-app-server";
import { idleAgentBrowser } from "./provider-fakes/host";
import { waitFor } from "./wait-for";

const OUT = resolve(import.meta.dirname, "../.openbot-build/routine-restart-retry-e2e");
const root = await mkdtemp(join(tmpdir(), "openbot-routine-restart-retry-"));
const userData = join(root, "user-data");
const home = join(root, "home");
const fakeCodex = join(root, "codex");
const fakeLog = join(root, "codex.jsonl");
const fakeHold = join(root, "hold");
const fakeNoStart = join(root, "no-start");
const fakeStartGate = join(root, "start-gate");
const fakeHistoryGate = join(root, "history-gate");

process.env.HOME = home;
process.env.CODEX_HOME = join(home, ".codex");
process.env.OPENBOT_CODEX_PATH = fakeCodex;
mkdirSync(home, { recursive: true });

const { AgentService } = await import("../src/backend/agent-service");
const { AgentStore } = await import("../src/backend/agent-store");
const { runCauseEffect } = await import("../src/backend/effect-boundary");
const { MailboxStore } = await import("../src/backend/mailbox-store");
const { OpenBotDatabase } = await import("../src/backend/openbot-database");

const FAKE_CODEX = fakeCodexProgram({
  version: "0.170.0",
  logPath: fakeLog,
  setup: `
const { existsSync } = require("node:fs");
if (existsSync(${JSON.stringify(fakeNoStart)})) process.exit(1);
const START_GATE = ${JSON.stringify(fakeStartGate)};
const HISTORY_GATE = ${JSON.stringify(fakeHistoryGate)};
const HOLD = ${JSON.stringify(fakeHold)};
const held = new Set();
const afterGate = (gate, message, result) => {
  if (!existsSync(gate)) return reply(message, result);
  log({ method: "gate", gate });
  const poll = setInterval(() => {
    if (existsSync(gate)) return;
    clearInterval(poll);
    reply(message, result);
  }, 20);
};
`,
  cases: `
    case "initialize": return afterGate(START_GATE, message, {});
    case "thread/start": return reply(message, { thread: { id: process.pid + "-thread-" + (++threads), turns: [] } });
    case "thread/archive": return reply(message, {});
    case "thread/turns/list":
    case "thread/items/list": return afterGate(HISTORY_GATE, message, { data: [], nextCursor: null });
    case "thread/read": return afterGate(HISTORY_GATE, message, { thread: { id: params.threadId, turns: [] } });
    case "turn/start": {
      const turnId = process.pid + "-turn-" + (++turns);
      const hold = existsSync(HOLD);
      log({ method: "turn/start", turnId, held: hold, text: inputText(message) });
      startTurn(message, turnId);
      return hold ? held.add(turnId) : finish(params.threadId, turnId, "Report: all good.");
    }
    case "turn/interrupt": {
      if (held.has(params.turnId)) return;
      reply(message, {});
      return write({ method: "turn/completed", params: { threadId: params.threadId, turn: { id: params.turnId, status: "interrupted" } } });
    }
`,
});

const ONCE_INSTRUCTION = "Check the open orders and report.";
const SKIP_INSTRUCTION = "Check the new mail and report.";
const REMINDER_INSTRUCTION = "Send the renewal reminder.";
const RESTART_NOTE = "Do the routine again now.";
const HOUR_MS = 60 * 60_000;

interface TurnEntry {
  text: string;
}

interface FirstRestart {
  onceRunStatus: string;
  onceRuns: number;
  onceTurns: number;
  retryHasNote: boolean;
  onceNextRunAt: string | undefined;
  skipRunStatus: string;
  skipDelivery: string;
  skipTurns: number;
  reminderRunStatus: string;
  reminderTurns: number;
}

interface SecondRestart {
  retriedStatus: string;
  endedStatus: string;
  delivery: string;
  onceTurns: number;
}

interface NewerSlotRestart {
  cutRunStatus: string;
  newerRunStatus: string;
  onceTurns: number;
  newerTurnHasNote: boolean;
}

interface UnrecoveredRestart {
  name: string;
  waitingRunStatus: string;
  cutRunStatus: string;
  newerRunStatus: string;
  turns: number;
}

interface LateRun {
  status: string;
  error: string | null;
  delivery: string;
  turns: number;
}

const report: {
  lateRuns: Record<string, LateRun>;
  firstRestart?: FirstRestart;
  secondRestart?: SecondRestart;
  newerSlotRestart?: NewerSlotRestart;
  unrecoveredRestarts: UnrecoveredRestart[];
  checks: { name: string; passed: boolean; detail?: string }[];
  passed: boolean;
  error?: string;
} = { lateRuns: {}, unrecoveredRestarts: [], checks: [], passed: false };

function turns(instruction: string): TurnEntry[] {
  return readJsonLines<unknown>(fakeLog).filter(
    (entry): entry is TurnEntry => isTurnStart(entry) && entry.text.includes(instruction),
  );
}

function isTurnStart(value: unknown): value is TurnEntry {
  return (
    typeof value === "object" &&
    value !== null &&
    "method" in value &&
    value.method === "turn/start" &&
    "text" in value &&
    typeof value.text === "string"
  );
}

function pass(name: string, condition: boolean, detail?: string) {
  report.checks.push({ name, passed: condition, ...(detail === undefined ? {} : { detail }) });
  assert.ok(condition, detail ? `${name}: ${detail}` : name);
}

function open() {
  const database = new OpenBotDatabase(userData);
  const store = new AgentStore(userData, home, database);
  const mailbox = new MailboxStore(userData, store.sharedRoot, store.database);
  const agents = new AgentService({
    store,
    mailbox,
    browser: idleAgentBrowser,
    preferredProvider: "codex",
    offProviders: AGENT_PROVIDERS.filter((provider) => provider !== "codex"),
  });
  return { database, mailbox, agents };
}

type Service = ReturnType<typeof open>;

async function close(service: Service) {
  await runCauseEffect(service.agents.stop()).catch(() => {});
  service.database.close();
}

function makeDue(service: Service, routineIds: readonly string[]) {
  const due = new Date(Date.now() - 1_000).toISOString();
  const update = service.database.connection.prepare(
    "UPDATE projection_routine_triggers SET next_run_at = ? WHERE routine_id = ?",
  );
  for (const routineId of routineIds) update.run(due, routineId);
  service.agents.armRoutines();
}

function runs(service: Service, agentId: string, routineId: string): RoutineRun[] {
  return service.agents.listRoutineRuns({ agentId, routineId });
}

function idle(service: Service, agentId: string): boolean {
  return service.agents
    .listQueue(agentId)
    .deliveries.every((delivery) => !["queued", "starting", "running"].includes(delivery.status));
}

function gateReached(gate: string): boolean {
  return (
    existsSync(fakeLog) &&
    completeLines(readFileSync(fakeLog, "utf8")).some((line) => line === JSON.stringify({ method: "gate", gate }))
  );
}

function makeDueWhileClosed(databasePath: string, routineId: string) {
  const offline = new DatabaseSync(databasePath);
  offline
    .prepare("UPDATE projection_routine_triggers SET next_run_at = ? WHERE routine_id = ?")
    .run(new Date(Date.now() - 1_000).toISOString(), routineId);
  offline.close();
}

async function closeDuringRun(agentId: string, routineId: string, runTimeoutMs = 30_000): Promise<RoutineRun> {
  const known = new Set(runs(service, agentId, routineId).map((run) => run.id));
  const heldTurns = turns(ONCE_INSTRUCTION).length;
  await writeFile(fakeHold, "");
  makeDue(service, [routineId]);
  const cut = await waitFor(
    "the run to cut off",
    () => runs(service, agentId, routineId).find((run) => !known.has(run.id) && run.status === "running"),
    runTimeoutMs,
  );
  await waitFor("the turn to cut off", () => turns(ONCE_INSTRUCTION).length === heldTurns + 1, 30_000);
  await close(service);
  await rm(fakeHold);
  return cut;
}

function newerRun(agentId: string, routineId: string, cut: RoutineRun): RoutineRun | undefined {
  return runs(service, agentId, routineId).find((run) => run.scheduledFor > cut.scheduledFor);
}

async function checkNewerSlotRuns(
  name: string,
  agentId: string,
  routineId: string,
  cut: RoutineRun,
  waiting: RoutineRun,
  turnsBefore: number,
) {
  const newer = await waitFor(
    `the newer slot to finish (${name})`,
    () => runs(service, agentId, routineId).find((run) => run.id === waiting.id && run.status === "succeeded"),
    30_000,
  );
  const ended = await waitFor(
    `the cut-off run to end (${name})`,
    () => runs(service, agentId, routineId).find((run) => run.id === cut.id && run.status !== "running"),
    30_000,
  );
  await waitFor(`the queue to be idle (${name})`, () => idle(service, agentId), 30_000);
  const added = turns(ONCE_INSTRUCTION).length - turnsBefore;
  report.unrecoveredRestarts.push({
    name,
    waitingRunStatus: waiting.status,
    cutRunStatus: ended.status,
    newerRunStatus: newer.status,
    turns: added,
  });
  pass(`${name}: the newer slot waits for the provider`, waiting.status === "queued", waiting.status);
  pass(`${name}: the cut-off run ends as interrupted`, ended.status === "interrupted", ended.status);
  pass(`${name}: only the newer slot runs, one time`, added === 1, String(added));
}

function deliveryStatus(service: Service, deliveryId: string | null): string {
  return (deliveryId && service.mailbox.getDelivery(deliveryId)?.delivery.status) || "missing";
}

async function queuedRun(agentId: string, routineId: string, lateMs: number): Promise<RoutineRun> {
  makeDue(service, [routineId]);
  const run = await waitFor(
    "a routine run to wait in the queue",
    () => runs(service, agentId, routineId).find((entry) => entry.status === "queued" && entry.deliveryId),
    30_000,
  );
  service.database.connection
    .prepare("UPDATE projection_routine_runs SET scheduled_for = ? WHERE run_id = ?")
    .run(new Date(Date.now() - lateMs).toISOString(), run.id);
  return run;
}

async function lateRunEnd(name: string, run: RoutineRun): Promise<LateRun> {
  const ended = await waitFor(
    `the late run to end (${name})`,
    () =>
      runs(service, run.agentId, run.routineId).find(
        (entry) => entry.id === run.id && !["queued", "running"].includes(entry.status),
      ),
    30_000,
  );
  const result = {
    status: ended.status,
    error: ended.error,
    delivery: deliveryStatus(service, ended.deliveryId),
    turns: turns(run.instruction).length,
  };
  report.lateRuns[name] = result;
  return result;
}

function skippedTooLate({ status, error, delivery, turns: started }: LateRun): boolean {
  return (
    status === "cancelled" &&
    error === sourceText("status.agent.routineSkippedTooLate") &&
    delivery === "cancelled" &&
    started === 0
  );
}

async function checkRunsThatWaitedTooLong(agentId: string) {
  const setThreadLimit = (taskLimit: number) => runCauseEffect(service.agents.updateAgent({ agentId, taskLimit }));
  const schedule = { kind: "daily", time: "09:00" } as const;
  const everyQuarter = {
    kind: "interval",
    amount: 15,
    unit: "minutes",
    anchorAt: "2026-01-01T00:00:00.000Z",
  } as const;
  const create = (
    name: string,
    missedPolicy: "skip" | "run-once" = "skip",
    timing: typeof schedule | typeof everyQuarter = schedule,
  ) =>
    service.agents.createRoutine({
      agentId,
      name,
      instruction: `LATE ${name}.`,
      active: true,
      timezone: "UTC",
      schedule: timing,
      missedPolicy,
    }).id;
  const [blocker, stale, runOnce, sameSlot, minutesLate, beforeUpdate] = [
    create("blocker"),
    create("day before"),
    create("run once", "run-once"),
    create("same slot"),
    create("minutes late", "skip", everyQuarter),
    create("queued before the update"),
  ];
  await setThreadLimit(1);
  await writeFile(fakeHold, "");
  makeDue(service, [blocker]);
  await waitFor("the run that does not end", () => turns("LATE blocker.").length === 1, 30_000);
  await rm(fakeHold);
  const staleRun = await queuedRun(agentId, stale, 26 * HOUR_MS);
  const runOnceRun = await queuedRun(agentId, runOnce, 26 * HOUR_MS);
  const sameSlotRun = await queuedRun(agentId, sameSlot, 2 * HOUR_MS);
  const minutesLateRun = await queuedRun(agentId, minutesLate, HOUR_MS / 3);
  await setThreadLimit(4);
  const skipped = await lateRunEnd("day before", staleRun);
  pass("A queued run whose next slot came does not start", skippedTooLate(skipped), JSON.stringify(skipped));
  const cards = (await runCauseEffect(service.agents.readConversation(agentId))).messages;
  const cancelledCard = routineRunConversationEventItemType("cancelled", stale, staleRun.id);
  pass(
    "The chat shows that the skipped run ended",
    cards.some((message) => message.itemType === cancelledCard),
  );
  for (const [name, run] of [
    ["run once", runOnceRun],
    ["same slot", sameSlotRun],
    ["minutes late", minutesLateRun],
  ] as const) {
    const late = await lateRunEnd(name, run);
    pass(`A late run still starts: ${name}`, late.status === "succeeded" && late.turns === 1, JSON.stringify(late));
  }

  await setThreadLimit(1);
  const beforeRestart = await queuedRun(agentId, stale, 26 * HOUR_MS);
  await close(service);
  service = open();
  await runCauseEffect(service.agents.initialize());
  const afterRestart = await lateRunEnd("day before, after a restart", beforeRestart);
  pass("A restart does not start that run either", skippedTooLate(afterRestart), JSON.stringify(afterRestart));

  await writeFile(fakeHold, "");
  makeDue(service, [blocker]);
  await waitFor("the second run that does not end", () => turns("LATE blocker.").length === 2, 30_000);
  await rm(fakeHold);
  const beforeUpdateRun = await queuedRun(agentId, beforeUpdate, 26 * HOUR_MS);
  await close(service);
  const olderVersion = new DatabaseSync(service.database.path);
  const forgotten = olderVersion
    .prepare("DELETE FROM orchestration_command_receipts WHERE command_id = 'routine:late-run-check'")
    .run();
  olderVersion.prepare("DELETE FROM orchestration_events WHERE command_id = 'routine:late-run-check'").run();
  olderVersion.close();
  assert.equal(forgotten.changes, 1);
  service = open();
  await runCauseEffect(service.agents.initialize());
  const updated = await lateRunEnd("queued before the update", beforeUpdateRun);
  pass(
    "A run that waited before the update still starts",
    updated.status === "succeeded" && updated.turns === 1,
    JSON.stringify(updated),
  );
}

await writeFile(fakeCodex, FAKE_CODEX, { mode: 0o755 });
let service = open();

try {
  await runCauseEffect(service.agents.initialize());
  const createAgent = (name: string) =>
    runCauseEffect(
      service.agents.createAgent({
        name,
        description: "Runs a daily check.",
        avatarSeed: name.toLowerCase(),
        avatarHue: null,
        initialMessage: "Hello.",
      }),
    );
  const orders = await createAgent("Orders");
  const mail = await createAgent("Mail");
  const reminders = await createAgent("Reminders");
  await waitFor(
    "the first chat turns to end",
    () => [orders.id, mail.id, reminders.id].every((agentId) => idle(service, agentId)),
    60_000,
  );
  const once = service.agents.createRoutine({
    agentId: orders.id,
    name: "Orders check",
    instruction: ONCE_INSTRUCTION,
    active: true,
    timezone: "UTC",
    schedule: { kind: "daily", time: "09:00" },
    missedPolicy: "run-once",
  });
  const skip = service.agents.createRoutine({
    agentId: mail.id,
    name: "Mail check",
    instruction: SKIP_INSTRUCTION,
    active: true,
    timezone: "UTC",
    schedule: { kind: "daily", time: "09:00" },
    missedPolicy: "skip",
  });
  const reminder = service.agents.createRoutine({
    agentId: reminders.id,
    name: "Renewal reminder",
    instruction: REMINDER_INSTRUCTION,
    active: true,
    timezone: "UTC",
    schedule: { kind: "once", date: new Date(Date.now() + 86_400_000).toISOString().slice(0, 10), time: "09:00" },
    missedPolicy: "run-once",
  });

  await writeFile(fakeHold, "");
  makeDue(service, [once.id, skip.id, reminder.id]);
  await waitFor(
    "the routine turns to start and hold",
    () =>
      turns(ONCE_INSTRUCTION).length === 1 &&
      turns(SKIP_INSTRUCTION).length === 1 &&
      turns(REMINDER_INSTRUCTION).length === 1,
    90_000,
  );
  const reminderRun = await waitFor(
    "the one-time routine run to run",
    () => runs(service, reminders.id, reminder.id).find((run) => run.status === "running"),
    10_000,
  );
  const onceRun = await waitFor(
    "the run-once routine run to run",
    () => runs(service, orders.id, once.id).find((run) => run.status === "running"),
    10_000,
  );
  const skipRun = await waitFor(
    "the skip routine run to run",
    () => runs(service, mail.id, skip.id).find((run) => run.status === "running"),
    10_000,
  );
  await close(service);

  await rm(fakeHold);
  service = open();
  await runCauseEffect(service.agents.initialize());
  const retried = await waitFor(
    "the run-once routine run to finish after the restart",
    () => runs(service, orders.id, once.id).find((run) => run.id === onceRun.id && run.status === "succeeded"),
    60_000,
  );
  const skipped = await waitFor(
    "the skip routine run to end after the restart",
    () => runs(service, mail.id, skip.id).find((run) => run.id === skipRun.id && run.status !== "running"),
    60_000,
  );
  const reminderDone = await waitFor(
    "the one-time routine run to finish after the restart",
    () => runs(service, reminders.id, reminder.id).find((run) => run.id === reminderRun.id && run.status !== "running"),
    60_000,
  );
  const onceTurns = turns(ONCE_INSTRUCTION);
  const onceRoutine = service.agents.listRoutines(orders.id).find((routine) => routine.id === once.id);
  report.firstRestart = {
    onceRunStatus: retried.status,
    onceRuns: runs(service, orders.id, once.id).length,
    onceTurns: onceTurns.length,
    retryHasNote: onceTurns[1]?.text.includes(RESTART_NOTE) ?? false,
    onceNextRunAt: onceRoutine?.trigger.nextRunAt,
    skipRunStatus: skipped.status,
    skipDelivery: deliveryStatus(service, skipped.deliveryId),
    skipTurns: turns(SKIP_INSTRUCTION).length,
    reminderRunStatus: reminderDone.status,
    reminderTurns: turns(REMINDER_INSTRUCTION).length,
  };
  pass("The cut-off run-once routine run finishes after the restart", retried.status === "succeeded");
  pass("The retry uses the same run, so the slot gets no second run", runs(service, orders.id, once.id).length === 1);
  pass("The run-once routine runs one more time", onceTurns.length === 2, String(onceTurns.length));
  pass("The first run had no restart note", !onceTurns[0]?.text.includes(RESTART_NOTE));
  pass("The retry tells the agent to check what it already did", onceTurns[1]?.text.includes(RESTART_NOTE) === true);
  pass(
    "The next slot of the run-once routine is in the future",
    Date.parse(onceRoutine?.trigger.nextRunAt ?? "") > Date.now(),
    onceRoutine?.trigger.nextRunAt,
  );
  pass("The cut-off skip routine run stays interrupted", skipped.status === "interrupted", skipped.status);
  pass("The skip routine does not run again", turns(SKIP_INSTRUCTION).length === 1);
  pass(
    "The cut-off skip routine run says that OpenBot restarted",
    skipped.error === sourceText("error.agent.routineRestarted"),
    String(skipped.error),
  );
  const skipThread = service.agents.listTasks(mail.id).tasks.find((task) => task.routineId === skip.id);
  assert.ok(skipThread);
  const stopNotices = service.agents.readTask(mail.id, skipThread.id).messages.filter(isNoAnswerNotice);
  const skipTurnId = service.mailbox.getDelivery(skipped.deliveryId ?? "")?.delivery.turnId;
  pass(
    "The thread shows the reason one time, in the turn that stopped",
    stopNotices.length === 1 &&
      stopNotices[0]?.text === skipped.error &&
      !!skipTurnId &&
      stopNotices[0]?.turnId === skipTurnId,
    JSON.stringify(stopNotices.map(({ text, turnId }) => ({ text, turnId }))),
  );
  pass("The cut-off one-time routine run finishes after the restart", reminderDone.status === "succeeded");
  pass(
    "The one-time routine runs one more time, with the note",
    turns(REMINDER_INSTRUCTION).length === 2 && turns(REMINDER_INSTRUCTION)[1]?.text.includes(RESTART_NOTE) === true,
    String(turns(REMINDER_INSTRUCTION).length),
  );

  await writeFile(fakeHold, "");
  makeDue(service, [once.id]);
  const secondRun = await waitFor(
    "the next run-once routine run to run",
    () => runs(service, orders.id, once.id).find((run) => run.id !== onceRun.id && run.status === "running"),
    90_000,
  );
  await waitFor("the next routine turn to hold", () => turns(ONCE_INSTRUCTION).length === 3, 30_000);
  await close(service);

  service = open();
  await runCauseEffect(service.agents.initialize());
  await waitFor("the retry of the next run to start and hold", () => turns(ONCE_INSTRUCTION).length === 4, 60_000);
  const retriedAgain = await waitFor(
    "the retried run to run",
    () => runs(service, orders.id, once.id).find((run) => run.id === secondRun.id && run.status === "running"),
    10_000,
  );
  await close(service);

  await rm(fakeHold);
  service = open();
  await runCauseEffect(service.agents.initialize());
  const ended = await waitFor(
    "the retried run to end after a second restart",
    () => runs(service, orders.id, once.id).find((run) => run.id === secondRun.id && run.status !== "running"),
    60_000,
  );
  await waitFor("the agent queue to be idle", () => idle(service, orders.id), 30_000);
  report.secondRestart = {
    retriedStatus: retriedAgain.status,
    endedStatus: ended.status,
    delivery: deliveryStatus(service, ended.deliveryId),
    onceTurns: turns(ONCE_INSTRUCTION).length,
  };
  pass("A run that a second restart cuts off ends as interrupted", ended.status === "interrupted", ended.status);
  pass("A run is retried only one time", turns(ONCE_INSTRUCTION).length === 4, String(turns(ONCE_INSTRUCTION).length));

  const cutRun = await closeDuringRun(orders.id, once.id, 90_000);
  makeDueWhileClosed(service.database.path, once.id);
  service = open();
  await runCauseEffect(service.agents.initialize());
  const newer = await waitFor(
    "the run of the newer slot to finish",
    () =>
      runs(service, orders.id, once.id).find(
        (run) => run.scheduledFor > cutRun.scheduledFor && run.status === "succeeded",
      ),
    90_000,
  );
  const cutEnded = await waitFor(
    "the cut-off run to end",
    () => runs(service, orders.id, once.id).find((run) => run.id === cutRun.id && run.status !== "running"),
    30_000,
  );
  await waitFor("the agent queue to be idle again", () => idle(service, orders.id), 30_000);
  const newerTurn = turns(ONCE_INSTRUCTION)[5];
  report.newerSlotRestart = {
    cutRunStatus: cutEnded.status,
    newerRunStatus: newer.status,
    onceTurns: turns(ONCE_INSTRUCTION).length,
    newerTurnHasNote: newerTurn?.text.includes(RESTART_NOTE) ?? false,
  };
  pass("A cut-off run is not retried when a newer slot is due", cutEnded.status === "interrupted", cutEnded.status);
  pass(
    "Only the newer slot runs, one time and as a normal run",
    turns(ONCE_INSTRUCTION).length === 6 && newerTurn?.text.includes(RESTART_NOTE) === false,
    String(turns(ONCE_INSTRUCTION).length),
  );

  const cutBeforeNoStart = await closeDuringRun(orders.id, once.id);
  makeDueWhileClosed(service.database.path, once.id);
  await writeFile(fakeNoStart, "");
  service = open();
  await runCauseEffect(service.agents.initialize());
  const waitingForStart = await waitFor(
    "the newer slot to wait while no provider starts",
    () => newerRun(orders.id, once.id, cutBeforeNoStart),
    10_000,
  );
  await close(service);
  const turnsWithoutProvider = turns(ONCE_INSTRUCTION).length;
  await rm(fakeNoStart);
  service = open();
  await runCauseEffect(service.agents.initialize());
  await checkNewerSlotRuns(
    "No provider starts",
    orders.id,
    once.id,
    cutBeforeNoStart,
    waitingForStart,
    turnsWithoutProvider,
  );

  for (const { name, gate } of [
    { name: "Slow provider start", gate: fakeStartGate },
    { name: "Slow recovery", gate: fakeHistoryGate },
  ]) {
    const cut = await closeDuringRun(orders.id, once.id);
    makeDueWhileClosed(service.database.path, once.id);
    await writeFile(gate, "");
    service = open();
    const initialized = runCauseEffect(service.agents.initialize());
    await waitFor(`the gate (${name})`, () => gateReached(gate), 20_000);
    service.agents.armRoutines();
    const waiting = await waitFor(`the newer slot to wait (${name})`, () => newerRun(orders.id, once.id, cut), 10_000);
    const turnsAtGate = turns(ONCE_INSTRUCTION).length;
    await rm(gate);
    await initialized;
    await checkNewerSlotRuns(name, orders.id, once.id, cut, waiting, turnsAtGate);
  }

  await checkRunsThatWaitedTooLong(reminders.id);
  report.passed = true;
} catch (error) {
  report.error = error instanceof Error ? (error.stack ?? error.message) : String(error);
  process.exitCode = 1;
} finally {
  await close(service);
  mkdirSync(OUT, { recursive: true });
  writeFileSync(join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
  await rm(root, { recursive: true, force: true });
  process.stdout.write(`${report.passed ? "PASS" : "FAIL"} ${join(OUT, "report.json")}\n`);
  if (report.error) process.stdout.write(`${report.error}\n`);
}
