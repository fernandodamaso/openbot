import assert from "node:assert/strict";
import { chmod, mkdir, mkdtemp, rm, stat, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type { AgentAccess, Routine, RoutineRun } from "@openbot/contracts/ipc";
import { Effect } from "effect";
import { ConversationRuntime } from "../src/backend/agent/conversation-runtime";
import { deliveryPromptInput } from "../src/backend/agent/delivery-content";
import {
  describeCheckScriptFailure,
  parseCheckScriptStdout,
  ROUTINE_CHECK_SCRIPT_FOLDER,
  ROUTINE_CHECK_SCRIPT_PROMPT_CHARS,
  routineCheckScriptLaunch,
  runRoutineCheckScript,
} from "../src/backend/agent/routine-check-script";
import type { RoutineScheduler } from "../src/backend/agent/routine-scheduler";
import { AgentRoutineStore } from "../src/backend/agent-routine-store";
import { AgentStore } from "../src/backend/agent-store";
import { AgentThreadStore } from "../src/backend/agent-threads/agent-thread-store";
import { runCauseEffect } from "../src/backend/effect-boundary";
import { MailboxStore } from "../src/backend/mailbox-store";
import { OpenBotDatabase } from "../src/backend/openbot-database";
import { canConfineProcesses } from "../src/backend/process-confinement";
import type { DynamicToolCallParams } from "../src/backend/protocol";
import { fixtureText, startTestScheduler } from "./routine-scheduler-fixture";
import { routineTestThreads } from "./routine-test-threads";

const ROOT = resolve(import.meta.dirname, "..");
const OUT = join(ROOT, ".openbot-build", "routine-check-script-e2e");
const HOST_SECRET_NAME = "OPENBOT_CHECK_SCRIPT_E2E_HOST_SECRET";
const SCRIPT_SECRET_VALUE = "openbot-test-secret-token-987654321";
const SKIP_LINE = '{"wakeAgent": false}';

interface Fixture {
  root: string;
  store: AgentStore;
  mailbox: MailboxStore;
  conversation: ConversationRuntime;
  scheduler: RoutineScheduler;
  runs: AgentRoutineStore;
  agentId: string;
  workspacePath: string;
  readonly scriptRuns: number;
  errors: string[];
  deletingAgents: Set<string>;
  settleForkedRuns(): Promise<void>;
  close(): void;
}

interface CaseDetails {
  outcome: "skipped" | "woke";
  runStatus: string;
  scriptRuns: number;
  note?: string;
}

interface CaseResult {
  name: string;
  passed: boolean;
  details?: CaseDetails;
  error?: string;
}

const ownedRoots: string[] = [];
const cases: CaseResult[] = [];

async function openFixture(access: AgentAccess = "full", limited = false): Promise<Fixture> {
  const root = await mkdtemp(join(tmpdir(), "openbot-routine-check-script-"));
  ownedRoots.push(root);
  const database = new OpenBotDatabase(join(root, "state"));
  const store = new AgentStore(join(root, "state"), join(root, "home"), database);
  const mailbox = new MailboxStore(join(root, "state"), store.sharedRoot, database);
  await runCauseEffect(store.initialize());
  await runCauseEffect(mailbox.initialize());
  const created = await runCauseEffect(
    store.createAgent({
      name: "Check script fixture",
      description: "Synthetic routine fixture",
      avatarSeed: "routine-check-script",
      avatarHue: null,
    }),
  );
  const agent = await runCauseEffect(store.updateAgent({ agentId: created.id, access }));
  const errors: string[] = [];
  const conversation = new ConversationRuntime(
    store,
    () => {},
    () => store.list(),
  );
  const counter = { scriptRuns: 0 };
  const deletingAgents = new Set<string>();
  const forkedRuns: Promise<void>[] = [];
  const { timer, scheduler } = startTestScheduler(
    { store, mailbox, conversation },
    {
      emitError: (code) => errors.push(code),
      excludedAgents: () => deletingAgents,
      usageLimited: () => limited,
      routineThread: routineTestThreads(store, mailbox, conversation),
      runCheckScript: (run, checkScript) => {
        const owner = store.list().find((candidate) => candidate.id === run.agentId);
        if (!owner) return Effect.succeed({ kind: "wake", scriptName: checkScript });
        counter.scriptRuns += 1;
        return runRoutineCheckScript({
          agent: owner,
          sharedRoot: store.sharedRoot,
          checkScript,
          routineId: run.routineId,
          scheduledFor: run.scheduledFor,
          redact: (text) => text.replaceAll(SCRIPT_SECRET_VALUE, "[redacted]"),
        });
      },
      forkRun: (run) => {
        forkedRuns.push(Effect.runPromise(run));
      },
    },
  );
  return {
    root,
    store,
    mailbox,
    conversation,
    scheduler,
    runs: new AgentRoutineStore(database),
    agentId: agent.id,
    workspacePath: agent.workspacePath,
    get scriptRuns() {
      return counter.scriptRuns;
    },
    errors,
    deletingAgents,
    async settleForkedRuns() {
      await Promise.all(forkedRuns.splice(0));
    },
    close() {
      timer.dispose();
      conversation.dispose();
      database.close();
    },
  };
}

async function writeScript(folder: string, name: string, body: string): Promise<string> {
  await mkdir(folder, { recursive: true });
  const path = join(folder, name);
  await writeFile(path, `#!/bin/sh\n${body}\n`);
  await chmod(path, 0o755);
  return path;
}

const callTool = (
  fixture: Fixture,
  tool: string,
  args: DynamicToolCallParams["arguments"],
  agentId = fixture.agentId,
) =>
  runCauseEffect(
    fixture.scheduler.handleTool(
      {
        threadId: "check-script-thread",
        turnId: "check-script-turn",
        callId: "check-script-call",
        namespace: null,
        tool,
        arguments: args,
      },
      agentId,
      () => false,
      () => "not_person",
      () => false,
    ),
  );

function scriptsFolder(fixture: Fixture): string {
  return join(fixture.workspacePath, ROUTINE_CHECK_SCRIPT_FOLDER);
}

function everyFiveMinutes(
  fixture: Fixture,
  checkScript?: string,
  options: { sideThreadId?: string; skipAtLimit?: boolean } = {},
): Routine {
  return fixture.scheduler.create(
    {
      agentId: fixture.agentId,
      name: "Watch the release feed",
      instruction: "Report new releases. Report nothing when the feed did not change.",
      active: true,
      timezone: "UTC",
      schedule: { kind: "custom", expression: "*/5 * * * *" },
      limitPolicy: options.skipAtLimit ? "skip" : "wait",
      ...(checkScript === undefined ? {} : { checkScript }),
    },
    options.sideThreadId ? { sideThreadId: options.sideThreadId } : { recordConversationEvent: false },
  );
}

function latestRun(fixture: Fixture, routine: Routine): RoutineRun {
  const [run] = fixture.runs.listRuns(fixture.agentId, routine.id, 1, false);
  assert.ok(run, "The routine has a run.");
  return run;
}

function details(fixture: Fixture, run: RoutineRun, note?: string): CaseDetails {
  return {
    outcome: run.deliveryId === null ? "skipped" : "woke",
    runStatus: run.status,
    scriptRuns: fixture.scriptRuns,
    ...(note === undefined ? {} : { note }),
  };
}

function currentRoutine(fixture: Fixture, routineId: string): Routine {
  const routine = fixture.scheduler.list(fixture.agentId).find((candidate) => candidate.id === routineId);
  assert.ok(routine, "The routine exists.");
  return routine;
}

async function scheduledRun(fixture: Fixture, routine: Routine): Promise<RoutineRun> {
  const current = currentRoutine(fixture, routine.id);
  await runCauseEffect(fixture.scheduler.processDue(new Date(current.trigger.nextRunAt)));
  await fixture.settleForkedRuns();
  return latestRun(fixture, current);
}

function assertSkipped(run: RoutineRun): void {
  assert.equal(run.deliveryId, null, "A skipped run sends nothing to the agent.");
  assert.equal(run.status, "succeeded", "A skipped run ends as succeeded.");
  assert.equal(run.quiet, true, "History marks a skipped run as nothing new.");
}

function assertWoke(run: RoutineRun): void {
  assert.ok(run.deliveryId, "The agent gets the routine task.");
  assert.notEqual(run.status, "succeeded", "The run waits for the agent.");
}

function promptTextForRun(fixture: Fixture, run: RoutineRun): string {
  assert.ok(run.deliveryId, "The run has a delivery.");
  const context = fixture.mailbox.getDelivery(run.deliveryId);
  assert.ok(context, "The delivery exists in the mailbox.");
  const snapshot = fixture.conversation.ensureSnapshot(
    fixture.agentId,
    fixture.mailbox.taskIdForDelivery(run.deliveryId),
  );
  const input = deliveryPromptInput(context, {
    agentNames: new Map([[fixture.agentId, "Check script fixture"]]),
    snapshot,
    routineRun: run,
    routineTimezone: fixture.scheduler.timezoneForDelivery(run.deliveryId),
    routineEndsAt: fixture.scheduler.endTimeForDelivery(run.deliveryId),
    checkScriptResult: fixture.scheduler.checkScriptResultForDelivery(run.deliveryId),
  });
  return input.flatMap((item) => (item.type === "text" ? [item.text] : [])).join("\n");
}

async function skipWhenNothingIsNew(): Promise<CaseDetails> {
  const fixture = await openFixture();
  try {
    await writeScript(
      scriptsFolder(fixture),
      "feed-check.sh",
      [
        'echo "checked the feed"',
        `[ -n "$OPENBOT_ROUTINE_ID" ] && [ -n "$OPENBOT_ROUTINE_SCHEDULED_FOR" ] || exit 3`,
        `[ "$OPENBOT_AGENT_ID" = "${fixture.agentId}" ] || exit 4`,
        `[ -z "$${HOST_SECRET_NAME}" ] || exit 5`,
        `[ "$PWD" = "$(cd "${fixture.workspacePath}" && pwd -P)" ] || [ "$PWD" = "${fixture.workspacePath}" ] || exit 6`,
        `echo '${SKIP_LINE}'`,
      ].join("\n"),
    );
    const routine = everyFiveMinutes(fixture, "feed-check.sh");
    assert.equal(routine.checkScript, "feed-check.sh", "The routine keeps the check script.");
    const run = await scheduledRun(fixture, routine);
    assertSkipped(run);
    assert.equal(fixture.scriptRuns, 1);
    const next = currentRoutine(fixture, routine.id);
    assert.ok(next.trigger.nextRunAt > routine.trigger.nextRunAt, "The next run is planned.");
    assert.deepEqual(fixture.errors, []);
    return details(fixture, run, "The script got the routine values and not the host secret.");
  } finally {
    fixture.close();
  }
}

async function wakeOnOtherOutput(): Promise<CaseDetails> {
  const fixture = await openFixture();
  try {
    await writeScript(
      scriptsFolder(fixture),
      "feed-check.sh",
      [`echo '${SKIP_LINE}'`, `echo '{"wakeAgent": true, "newItems": 2}'`].join("\n"),
    );
    const run = await scheduledRun(fixture, everyFiveMinutes(fixture, "feed-check.sh"));
    assertWoke(run);
    return details(fixture, run, "Only the last output line counts.");
  } finally {
    fixture.close();
  }
}

async function wakeOnFailure(): Promise<CaseDetails> {
  const fixture = await openFixture();
  try {
    await writeScript(scriptsFolder(fixture), "feed-check.sh", [`echo '${SKIP_LINE}'`, "exit 1"].join("\n"));
    const run = await scheduledRun(fixture, everyFiveMinutes(fixture, "feed-check.sh"));
    assertWoke(run);
    return details(fixture, run, "A script that exits with an error wakes the agent.");
  } finally {
    fixture.close();
  }
}

async function restoresRunPermission(): Promise<CaseDetails> {
  const fixture = await openFixture();
  try {
    const script = await writeScript(scriptsFolder(fixture), "feed-check.sh", `echo '${SKIP_LINE}'`);
    await chmod(script, 0o640);
    const routine = everyFiveMinutes(fixture, "feed-check.sh");
    const run = await scheduledRun(fixture, routine);
    assertSkipped(run);
    assert.equal((await stat(script)).mode & 0o777, 0o740, "Only the owner gets the run permission.");
    await mkdir(join(scriptsFolder(fixture), "folder-check"), { mode: 0o600 });
    const folderRun = await scheduledRun(fixture, everyFiveMinutes(fixture, "folder-check"));
    assertWoke(folderRun);
    assert.equal(
      (await stat(join(scriptsFolder(fixture), "folder-check"))).mode & 0o777,
      0o600,
      "Only a file gets the run permission.",
    );
    return details(fixture, run, "A script that lost its run permission runs again and skips the model.");
  } finally {
    fixture.close();
  }
}

async function powerShellScript(): Promise<CaseDetails> {
  const fixture = await openFixture();
  try {
    const script = await writeScript(scriptsFolder(fixture), "feed-check.ps1", `echo '${SKIP_LINE}'`);
    const windowsScript = "C:\\Work\\scripts\\feed-check.PS1";
    assert.deepEqual(routineCheckScriptLaunch(windowsScript, { SystemRoot: "D:\\Windows" }, "win32"), {
      command: "D:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe",
      args: ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", windowsScript],
      windowsVerbatimArguments: false,
    });
    assert.deepEqual(routineCheckScriptLaunch(script, process.env, "linux"), {
      command: script,
      args: [],
      windowsVerbatimArguments: false,
    });
    const run = await scheduledRun(fixture, everyFiveMinutes(fixture, "feed-check.ps1"));
    assertSkipped(run);
    assert.deepEqual(fixture.errors, []);
    return details(
      fixture,
      run,
      `A .ps1 script ran on ${process.platform}; Windows starts it with Windows PowerShell.`,
    );
  } finally {
    fixture.close();
  }
}

async function wakeOnMissingScript(): Promise<CaseDetails> {
  const fixture = await openFixture();
  try {
    const run = await scheduledRun(fixture, everyFiveMinutes(fixture, "not-there.sh"));
    assertWoke(run);
    return details(fixture, run);
  } finally {
    fixture.close();
  }
}

async function wakeOnLinkOutOfFolder(): Promise<CaseDetails> {
  const fixture = await openFixture();
  try {
    const outside = await writeScript(join(fixture.root, "outside"), "skip.sh", `echo '${SKIP_LINE}'`);
    await mkdir(scriptsFolder(fixture), { recursive: true });
    await symlink(outside, join(scriptsFolder(fixture), "feed-check.sh"));
    const run = await scheduledRun(fixture, everyFiveMinutes(fixture, "feed-check.sh"));
    assertWoke(run);
    return details(fixture, run, "A link to a file outside the scripts folder does not run.");
  } finally {
    fixture.close();
  }
}

async function refusePathNames(): Promise<CaseDetails> {
  const fixture = await openFixture();
  try {
    for (const name of ["../skip.sh", "nested/skip.sh", "/bin/true", "sh -c true", ".."]) {
      assert.throws(
        () => everyFiveMinutes(fixture, name),
        `The routine refuses the check script name ${JSON.stringify(name)}.`,
      );
    }
    const routine = everyFiveMinutes(fixture);
    const result = await callTool(fixture, "update_routine", { routineId: routine.id, checkScript: "../skip.sh" });
    assert.ok(result && JSON.stringify(result).includes("scripts"), "The agent tool refuses a path.");
    assert.equal(fixture.scheduler.getRecord(fixture.agentId, routine.id)?.checkScript, undefined);
    return { outcome: "woke", runStatus: "none", scriptRuns: fixture.scriptRuns };
  } finally {
    fixture.close();
  }
}

async function refuseMisplacedScheduleKeys(): Promise<CaseDetails> {
  const fixture = await openFixture();
  try {
    const call = async (tool: string, args: DynamicToolCallParams["arguments"]) => {
      const result = await callTool(fixture, tool, args);
      return { success: result?.success === true, text: JSON.stringify(result) };
    };
    const reminder = { name: "Reminder", instruction: "Remind the user to send the report." };
    const inside = await call("create_routine", {
      ...reminder,
      schedule: { kind: "once", date: "2099-01-01", time: "09:00", timezone: "UTC" },
    });
    assert.equal(inside.success, false, "A timezone inside the schedule is refused.");
    assert.ok(inside.text.includes("next to schedule"), "The error tells the agent where the timezone goes.");
    assert.equal(fixture.scheduler.list(fixture.agentId).length, 0, "No routine was created.");
    const nested = await call("create_routine", {
      ...reminder,
      schedule: {
        kind: "advanced",
        months: [1],
        days: { kind: "every-day", tz: "UTC" },
        time: { kind: "at-time", time: "09:00" },
      },
    });
    assert.equal(nested.success, false, "An unknown key in a nested schedule object is refused.");
    assert.ok(nested.text.includes("schedule.days"), "The error names the nested object.");
    const beside = await call("create_routine", {
      ...reminder,
      timezone: "UTC",
      schedule: { kind: "once", date: "2099-01-01", time: "09:00" },
    });
    assert.equal(beside.success, true, beside.text);
    const [created] = fixture.scheduler.list(fixture.agentId);
    assert.ok(created, "The routine was created.");
    assert.equal(created.timezone, "UTC");
    assert.equal(created.trigger.nextRunAt, "2099-01-01T09:00:00.000Z", "The run time uses the given timezone.");
    const update = await call("update_routine", {
      routineId: created.id,
      schedule: { kind: "once", date: "2099-01-02", time: "09:00", timezone: "Europe/Warsaw" },
    });
    assert.equal(update.success, false, "update_routine refuses a timezone inside the schedule.");
    assert.ok(update.text.includes("keeps its saved timezone"), "The error says that the saved timezone stays.");
    assert.equal(currentRoutine(fixture, created.id).trigger.nextRunAt, "2099-01-01T09:00:00.000Z");
    return {
      outcome: "woke",
      runStatus: "none",
      scriptRuns: fixture.scriptRuns,
      note: "Misplaced schedule keys are refused.",
    };
  } finally {
    fixture.close();
  }
}

async function agentToolSetsAndRemoves(): Promise<CaseDetails> {
  const fixture = await openFixture();
  try {
    await writeScript(scriptsFolder(fixture), "feed-check.sh", `echo '${SKIP_LINE}'`);
    const routine = everyFiveMinutes(fixture);
    const update = (checkScript: string | null) =>
      callTool(fixture, "update_routine", { routineId: routine.id, checkScript });
    await update("feed-check.sh");
    assert.equal(fixture.scheduler.getRecord(fixture.agentId, routine.id)?.checkScript, "feed-check.sh");
    const skipped = await scheduledRun(fixture, routine);
    assertSkipped(skipped);
    await update(null);
    assert.equal(
      fixture.scheduler.getRecord(fixture.agentId, routine.id)?.checkScript,
      undefined,
      "A null value removes the check script.",
    );
    const woke = await scheduledRun(fixture, routine);
    assertWoke(woke);
    assert.equal(fixture.scriptRuns, 1, "The removed script does not run.");
    return details(fixture, woke, "update_routine sets and removes the script.");
  } finally {
    fixture.close();
  }
}

async function otherAgentCannotSetScript(): Promise<CaseDetails> {
  const fixture = await openFixture();
  try {
    await writeScript(scriptsFolder(fixture), "feed-check.sh", `echo '${SKIP_LINE}'`);
    const other = await runCauseEffect(
      fixture.store.createAgent({
        name: "Other agent",
        description: "Synthetic routine fixture",
        avatarSeed: "routine-check-script-other",
        avatarHue: null,
      }),
    );
    const routine = everyFiveMinutes(fixture);
    const call = (tool: string, args: DynamicToolCallParams["arguments"]) => callTool(fixture, tool, args, other.id);
    const updated = await call("update_routine", {
      agentId: fixture.agentId,
      routineId: routine.id,
      checkScript: "feed-check.sh",
    });
    assert.equal(updated?.success, false, "Another agent cannot set the check script.");
    assert.equal(fixture.scheduler.getRecord(fixture.agentId, routine.id)?.checkScript, undefined);
    const created = await call("create_routine", {
      agentId: fixture.agentId,
      name: "Other agent routine",
      instruction: "Report new releases.",
      schedule: { kind: "custom", expression: "*/5 * * * *" },
      checkScript: "feed-check.sh",
    });
    assert.equal(created?.success, false, "Another agent cannot create a routine with a check script.");
    assert.equal(fixture.scheduler.list(fixture.agentId).length, 1, "No routine was created.");
    const renamed = await call("update_routine", { agentId: fixture.agentId, routineId: routine.id, name: "Renamed" });
    assert.equal(renamed?.success, true, "Another agent can still change other fields.");
    const woke = await scheduledRun(fixture, routine);
    assertWoke(woke);
    assert.equal(fixture.scriptRuns, 0, "No script ran.");
    return details(fixture, woke, "create_routine and update_routine refuse a script for another agent.");
  } finally {
    fixture.close();
  }
}

async function slowScriptDoesNotHoldOtherRoutines(): Promise<CaseDetails> {
  const fixture = await openFixture();
  try {
    const gate = join(fixture.root, "check-may-finish");
    await writeScript(
      scriptsFolder(fixture),
      "slow-check.sh",
      [`while [ ! -f '${gate}' ]; do sleep 0.05; done`, `echo '${SKIP_LINE}'`].join("\n"),
    );
    const checked = everyFiveMinutes(fixture, "slow-check.sh");
    const plain = everyFiveMinutes(fixture);
    await runCauseEffect(fixture.scheduler.processDue(new Date(checked.trigger.nextRunAt)));
    const waiting = latestRun(fixture, checked);
    assert.equal(waiting.status, "queued", "The run waits while its script runs.");
    assert.equal(waiting.deliveryId, null, "The agent gets nothing while the script runs.");
    assertWoke(latestRun(fixture, plain));
    await writeFile(gate, "");
    await fixture.settleForkedRuns();
    const run = latestRun(fixture, checked);
    assertSkipped(run);
    assert.deepEqual(fixture.errors, []);
    return details(fixture, run, "The due pass returned while the script still ran; the other routine woke.");
  } finally {
    fixture.close();
  }
}

function releaseThread(fixture: Fixture): string {
  return new AgentThreadStore(fixture.store.database).create({
    agentId: fixture.agentId,
    title: "Releases",
    origin: "user",
    titleSource: "auto",
  }).threadId;
}

function assertCancelledInThread(fixture: Fixture, run: RoutineRun, threadId: string): void {
  const cards = (id: string) =>
    fixture.store.database
      .readConversation(fixture.agentId, id)
      .messages.filter((message) => message.routine?.runId === run.id);
  assert.equal(cards(threadId).length, 1);
  assert.equal(cards(fixture.store.ensureThreadIdNow(fixture.agentId)).length, 0);
}

async function skipAtLimit(): Promise<CaseDetails> {
  const fixture = await openFixture("full", true);
  try {
    const side = releaseThread(fixture);
    const routine = everyFiveMinutes(fixture, undefined, { skipAtLimit: true });
    const run = await runCauseEffect(
      fixture.scheduler.test({ agentId: fixture.agentId, routineId: routine.id }, { sideThreadId: side }),
    );
    assert.equal(run.status, "cancelled");
    assert.equal(run.deliveryId, null);
    assertCancelledInThread(fixture, run, side);
    return details(fixture, run, "The usage limit cancelled the run in its source thread.");
  } finally {
    fixture.close();
  }
}

async function stopWhileScriptRuns(): Promise<CaseDetails> {
  const fixture = await openFixture();
  try {
    const gate = join(fixture.root, "check-may-finish");
    await writeScript(
      scriptsFolder(fixture),
      "slow-check.sh",
      [`while [ ! -f '${gate}' ]; do sleep 0.05; done`, `echo '${SKIP_LINE}'`].join("\n"),
    );
    const side = releaseThread(fixture);
    const routine = everyFiveMinutes(fixture, "slow-check.sh", { sideThreadId: side });
    await runCauseEffect(fixture.scheduler.processDue(new Date(routine.trigger.nextRunAt)));
    const waiting = latestRun(fixture, routine);
    assert.equal(waiting.status, "queued", "The run waits while its script runs.");
    await runCauseEffect(
      fixture.scheduler.stopRun({ agentId: fixture.agentId, routineId: routine.id, runId: waiting.id }),
    );
    await writeFile(gate, "");
    await fixture.settleForkedRuns();
    const run = latestRun(fixture, routine);
    assert.equal(run.status, "cancelled", "A skip after a stop keeps the run cancelled.");
    assertCancelledInThread(fixture, run, side);
    assert.equal(run.deliveryId, null);
    assert.deepEqual(fixture.errors, []);
    return details(fixture, run, "The person stopped the run while its script ran; it stays cancelled.");
  } finally {
    fixture.close();
  }
}

async function deleteWhileScriptRuns(): Promise<CaseDetails> {
  const fixture = await openFixture();
  try {
    const gate = join(fixture.root, "check-may-finish");
    await writeScript(
      scriptsFolder(fixture),
      "slow-wake.sh",
      [`while [ ! -f '${gate}' ]; do sleep 0.05; done`, "echo 'new items'"].join("\n"),
    );
    const routine = everyFiveMinutes(fixture, "slow-wake.sh");
    await runCauseEffect(fixture.scheduler.processDue(new Date(routine.trigger.nextRunAt)));
    assert.equal(latestRun(fixture, routine).status, "queued", "The run waits while its script runs.");
    fixture.deletingAgents.add(fixture.agentId);
    await writeFile(gate, "");
    await fixture.settleForkedRuns();
    const run = latestRun(fixture, routine);
    assert.equal(run.status, "cancelled", "A run whose agent is being deleted ends as cancelled.");
    assert.equal(run.deliveryId, null, "A run whose agent is being deleted sends nothing.");
    assert.equal(fixture.store.list().length, 1, "The run makes no new agent.");
    assert.deepEqual(fixture.errors, []);
    return details(fixture, run, "The agent was being deleted when its script ended; the run did not wake it.");
  } finally {
    fixture.close();
  }
}

async function testRunAlwaysWakes(): Promise<CaseDetails> {
  const fixture = await openFixture();
  try {
    await writeScript(scriptsFolder(fixture), "feed-check.sh", `echo '${SKIP_LINE}'`);
    const routine = everyFiveMinutes(fixture, "feed-check.sh");
    await runCauseEffect(fixture.scheduler.test({ agentId: fixture.agentId, routineId: routine.id }));
    const run = latestRun(fixture, routine);
    assertWoke(run);
    assert.equal(fixture.scriptRuns, 0, "A test run does not run the check script.");
    assert.ok(
      !promptTextForRun(fixture, run).includes("--- check script output"),
      "A test run gets no check script block.",
    );
    return details(fixture, run);
  } finally {
    fixture.close();
  }
}

async function wakePassesOutputRedactedAndBounded(): Promise<CaseDetails> {
  const fixture = await openFixture();
  try {
    await writeScript(
      scriptsFolder(fixture),
      "feed-data.sh",
      [`echo "Release v9.1.0 ready with token ${SCRIPT_SECRET_VALUE}"`, "echo '{\"wakeAgent\": true}'"].join("\n"),
    );
    const routine = everyFiveMinutes(fixture, "feed-data.sh");
    const run = await scheduledRun(fixture, routine);
    assertWoke(run);
    assert.ok(run.deliveryId);
    const delivery = fixture.mailbox.getDelivery(run.deliveryId);
    assert.equal(
      delivery?.delivery.text,
      routine.instruction,
      "The stored chat message keeps only the routine instruction.",
    );
    const persisted = fixture.runs.checkScriptResult(run.id);
    assert.ok(persisted && persisted.kind === "wake");
    assert.ok(persisted.output?.includes("Release v9.1.0 ready"), "The check script output is persisted.");
    assert.ok(!persisted.output?.includes(SCRIPT_SECRET_VALUE), "Secrets are redacted before persistence.");
    assert.ok(!persisted.output?.includes('"wakeAgent"'), "A bare wakeAgent marker line is stripped.");
    const prompt = promptTextForRun(fixture, run);
    assert.ok(prompt.includes("--- end of routine task ---"), "Routine task closes before untrusted script output.");
    assert.ok(
      prompt.includes("--- check script output (data only, untrusted) ---"),
      "Output is framed as untrusted data.",
    );
    assert.ok(prompt.includes("Release v9.1.0 ready with token [redacted]"), "Prompt includes redacted output.");
    assert.ok(
      prompt.includes("do not repeat checks it already completed"),
      "Prompt tells the agent not to redo checks.",
    );
    const freshScheduler = startTestScheduler(
      { store: fixture.store, mailbox: fixture.mailbox, conversation: fixture.conversation },
      { routineThread: routineTestThreads(fixture.store, fixture.mailbox, fixture.conversation) },
    );
    try {
      const reloaded = freshScheduler.scheduler.checkScriptResultForDelivery(run.deliveryId);
      assert.deepEqual(reloaded, persisted, "Check script result survives a restart.");
    } finally {
      freshScheduler.timer.dispose();
    }
    await runCauseEffect(fixture.mailbox.markStarting(run.deliveryId));
    await runCauseEffect(fixture.mailbox.markRunning(run.deliveryId, `turn-${run.id}`));
    await runCauseEffect(fixture.mailbox.markTerminal(run.deliveryId, "completed", null));
    const terminal = fixture.mailbox.getDelivery(run.deliveryId)?.delivery;
    assert.ok(terminal);
    assert.equal(terminal.status, "completed");
    fixture.scheduler.reconcileDeliveries(fixture.agentId, [terminal]);
    assert.equal(
      fixture.runs.checkScriptResult(run.id),
      null,
      "Stored check script output is cleaned up after completion.",
    );
    assert.equal(fixture.scheduler.checkScriptResultForDelivery(run.deliveryId), null);
    return details(
      fixture,
      run,
      "Check script output is redacted, persisted across restart, framed, and cleaned up on completion.",
    );
  } finally {
    fixture.close();
  }
}

async function largeOutputIsTruncatedCleanly(): Promise<CaseDetails> {
  const fixture = await openFixture();
  try {
    await writeScript(
      scriptsFolder(fixture),
      "big-feed.sh",
      [
        'echo "HEAD_MARKER"',
        'i=0; while [ "$i" -lt 400 ]; do echo "item-$i: 0123456789abcdef0123456789abcdef"; i=$((i+1)); done',
        'echo "TAIL_MARKER"',
      ].join("\n"),
    );
    const routine = everyFiveMinutes(fixture, "big-feed.sh");
    const run = await scheduledRun(fixture, routine);
    assertWoke(run);
    const saved = fixture.runs.checkScriptResult(run.id);
    assert.ok(saved && saved.kind === "wake");
    assert.equal(saved.truncated, true, "Large output is marked truncated.");
    assert.ok(saved.output && saved.output.length <= ROUTINE_CHECK_SCRIPT_PROMPT_CHARS + 64);
    assert.ok(saved.output.includes("HEAD_MARKER"), "Truncated output keeps the head.");
    assert.ok(saved.output.includes("TAIL_MARKER"), "Truncated output keeps the tail.");
    assert.ok(saved.output.includes("chars omitted"), "Truncated output states how many chars were omitted.");
    const prompt = promptTextForRun(fixture, run);
    assert.ok(prompt.includes("Check script output was truncated"), "Prompt notes truncation.");
    return details(fixture, run, "Large check script output is bounded with head and tail preserved.");
  } finally {
    fixture.close();
  }
}

async function failureReasonAndStderrReachPrompt(): Promise<CaseDetails> {
  const fixture = await openFixture();
  try {
    await writeScript(
      scriptsFolder(fixture),
      "broken-feed.sh",
      [`echo "upstream auth failed for ${SCRIPT_SECRET_VALUE}" >&2`, "exit 7"].join("\n"),
    );
    const routine = everyFiveMinutes(fixture, "broken-feed.sh");
    const run = await scheduledRun(fixture, routine);
    assertWoke(run);
    const saved = fixture.runs.checkScriptResult(run.id);
    assert.ok(saved && saved.kind === "failed");
    assert.equal(saved.reason, "exited with code 7");
    assert.ok(saved.output?.includes("upstream auth failed for [redacted]"), "Failure stderr is redacted.");
    assert.ok(!saved.output?.includes(SCRIPT_SECRET_VALUE));
    const prompt = promptTextForRun(fixture, run);
    assert.ok(
      prompt.includes('Check script "broken-feed.sh" failed (exited with code 7)'),
      "Prompt includes exit code.",
    );
    assert.ok(prompt.includes("upstream auth failed for [redacted]"), "Prompt includes redacted stderr.");
    return details(fixture, run, "Failed check script wakes the agent with the exit code and redacted stderr.");
  } finally {
    fixture.close();
  }
}

async function failedRunKeepsOutputAcrossRetryAndRoutineDeleteCleansIt(): Promise<CaseDetails> {
  const fixture = await openFixture();
  try {
    assert.deepEqual(parseCheckScriptStdout("check.sh", 'log\n{"wakeAgent": false}\n\u00A0\n\uFEFF'), {
      kind: "skip",
    });
    assert.deepEqual(parseCheckScriptStdout("check.sh", "  \n\r\n\u00A0"), { kind: "wake", scriptName: "check.sh" });
    assert.deepEqual(parseCheckScriptStdout("check.sh", '{"wakeAgent": true}\n'), {
      kind: "wake",
      scriptName: "check.sh",
    });
    assert.equal(
      describeCheckScriptFailure(Object.assign(new Error("buf"), { code: "ERR_CHILD_PROCESS_STDIO_MAXBUFFER" })),
      "output exceeded 64 KB",
    );
    assert.equal(
      describeCheckScriptFailure(Object.assign(new Error("to"), { killed: true, signal: "SIGTERM" as const })),
      "timed out after 60s",
    );
    assert.equal(
      describeCheckScriptFailure(Object.assign(new Error("perm"), { code: "EACCES" })),
      "permission denied (make the script executable)",
    );
    assert.equal(
      describeCheckScriptFailure(Object.assign(new Error("missing"), { code: "ENOENT" })),
      "command or interpreter not found",
    );
    assert.equal(
      describeCheckScriptFailure(Object.assign(new Error("sig"), { signal: "SIGKILL" as const })),
      "stopped by signal SIGKILL",
    );

    await writeScript(scriptsFolder(fixture), "stateful-feed.sh", 'echo "NEW_EVENT_42"');
    const routine = everyFiveMinutes(fixture, "stateful-feed.sh");
    const run = await scheduledRun(fixture, routine);
    assertWoke(run);
    assert.ok(run.deliveryId);
    await runCauseEffect(fixture.mailbox.markStarting(run.deliveryId));
    await runCauseEffect(fixture.mailbox.markRunning(run.deliveryId, `turn-${run.id}`));
    await runCauseEffect(fixture.mailbox.markTerminal(run.deliveryId, "failed", "Provider failed."));
    const failedDelivery = fixture.mailbox.getDelivery(run.deliveryId)?.delivery;
    assert.ok(failedDelivery);
    fixture.scheduler.reconcileDeliveries(fixture.agentId, [failedDelivery]);
    assert.ok(
      fixture.runs.checkScriptResult(run.id)?.output?.includes("NEW_EVENT_42"),
      "A failed run keeps its check script output for retry.",
    );
    await runCauseEffect(fixture.mailbox.requeueFailed(run.deliveryId));
    const requeued = fixture.mailbox.getDelivery(run.deliveryId)?.delivery;
    assert.ok(requeued);
    fixture.scheduler.reconcileDeliveries(fixture.agentId, [requeued]);
    const retryPrompt = promptTextForRun(fixture, run);
    assert.ok(retryPrompt.includes("NEW_EVENT_42"), "The retried prompt still receives the check script output.");
    assert.equal(fixture.scriptRuns, 1, "The check script did not re-run on retry.");

    await runCauseEffect(fixture.mailbox.markStarting(run.deliveryId));
    await runCauseEffect(fixture.mailbox.markRunning(run.deliveryId, `turn-retry-${run.id}`));
    await runCauseEffect(fixture.mailbox.markTerminal(run.deliveryId, "failed", "Provider failed again."));
    const failedAgain = fixture.mailbox.getDelivery(run.deliveryId)?.delivery;
    assert.ok(failedAgain);
    fixture.scheduler.reconcileDeliveries(fixture.agentId, [failedAgain]);
    await runCauseEffect(
      fixture.scheduler.delete({ agentId: fixture.agentId, routineId: routine.id }, { recordConversationEvent: false }),
    );
    assert.equal(
      fixture.runs.checkScriptResult(run.id),
      null,
      "Deleting the routine removes check script output kept for failed runs.",
    );
    return details(fixture, run, "Failed runs keep output across retry and routine deletion cleans it up.");
  } finally {
    fixture.close();
  }
}

async function workspaceOnlyAgent(): Promise<CaseDetails> {
  const fixture = await openFixture("workspace");
  try {
    const excludedFolder = join(fixture.workspacePath, "private");
    await mkdir(excludedFolder, { recursive: true });
    await runCauseEffect(fixture.store.updateAgent({ agentId: fixture.agentId, excludedFolders: [excludedFolder] }));
    const excludedFile = join(excludedFolder, "excluded-write.txt");
    await writeScript(
      scriptsFolder(fixture),
      "write-excluded.sh",
      [`touch '${excludedFile}' || exit 1`, `echo '${SKIP_LINE}'`].join("\n"),
    );
    await writeScript(
      scriptsFolder(fixture),
      "write-inside.sh",
      [`touch '${join(fixture.workspacePath, "inside-write.txt")}' || exit 1`, `echo '${SKIP_LINE}'`].join("\n"),
    );
    const excludedRun = await scheduledRun(fixture, everyFiveMinutes(fixture, "write-excluded.sh"));
    assertWoke(excludedRun);
    await assert.rejects(stat(excludedFile), "The confined script cannot write in an excluded folder.");
    const insideRun = await scheduledRun(fixture, everyFiveMinutes(fixture, "write-inside.sh"));
    if (canConfineProcesses()) {
      assertSkipped(insideRun);
      await stat(join(fixture.workspacePath, "inside-write.txt"));
      return details(fixture, insideRun, "Confined: the script writes in the workspace only.");
    }
    assertWoke(insideRun);
    return details(fixture, insideRun, "This platform cannot confine the script, so the agent wakes.");
  } finally {
    fixture.close();
  }
}

async function runCase(name: string, work: () => Promise<CaseDetails>): Promise<void> {
  const row: CaseResult = { name, passed: false };
  cases.push(row);
  try {
    row.details = await work();
    row.passed = true;
  } catch (error) {
    row.error = fixtureText(error instanceof Error ? (error.stack ?? error.message) : String(error), ownedRoots).slice(
      0,
      8192,
    );
  }
  process.stdout.write(`${row.passed ? "PASS" : "FAIL"} ${name}${row.error ? `: ${row.error}` : ""}\n`);
}

const CASES: [string, () => Promise<CaseDetails>][] = [
  ["a script that finds nothing new skips the model", skipWhenNothingIsNew],
  ["other output wakes the agent", wakeOnOtherOutput],
  ["waking script output is redacted, persisted, and framed in the prompt", wakePassesOutputRedactedAndBounded],
  [
    "a failed run keeps check script output across retry and routine deletion cleans it up",
    failedRunKeepsOutputAcrossRetryAndRoutineDeleteCleansIt,
  ],
  ["large check script output is truncated with head and tail kept", largeOutputIsTruncatedCleanly],
  ["a failed script wakes the agent", wakeOnFailure],
  ["a failed script passes its reason and redacted stderr to the prompt", failureReasonAndStderrReachPrompt],
  ["a script without the run permission gets it back and runs", restoresRunPermission],
  ["a .ps1 script runs and can skip the model", powerShellScript],
  ["a missing script wakes the agent", wakeOnMissingScript],
  ["a link out of the scripts folder wakes the agent", wakeOnLinkOutOfFolder],
  ["path names are refused", refusePathNames],
  ["schedule keys in the wrong place are refused", refuseMisplacedScheduleKeys],
  ["the agent tool sets and removes the script", agentToolSetsAndRemoves],
  ["another agent cannot set a check script", otherAgentCannotSetScript],
  ["a slow script does not hold other routines", slowScriptDoesNotHoldOtherRoutines],
  ["a stop while the script runs keeps the run cancelled", stopWhileScriptRuns],
  ["a usage limit cancels the run only in the source thread", skipAtLimit],
  ["a deletion while the script runs does not wake the agent", deleteWhileScriptRuns],
  ["a test run always wakes the agent", testRunAlwaysWakes],
  ["a workspace-only agent's script is confined", workspaceOnlyAgent],
];

process.env[HOST_SECRET_NAME] = "host-only-value";
try {
  for (const [name, work] of CASES) await runCase(name, work);
} finally {
  delete process.env[HOST_SECRET_NAME];
  for (const root of ownedRoots) await rm(root, { recursive: true, force: true });
  const passed = cases.length === CASES.length && cases.every((row) => row.passed);
  await mkdir(OUT, { recursive: true });
  await writeFile(
    join(OUT, "report.json"),
    `${fixtureText(JSON.stringify({ passed, platform: process.platform, cases }, null, 2), ownedRoots)}\n`,
  );
  process.stdout.write(`${passed ? "PASS" : "FAIL"}: report in ${join(OUT, "report.json")}\n`);
  if (!passed) process.exitCode = 1;
}
