import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { AGENT_PROVIDERS } from "@openbot/contracts/ipc";
import { Effect } from "effect";
import { MemoryHold } from "../src/backend/agent/memory-hold";
import type { AgentClient } from "../src/backend/agent-client";
import { runCauseEffect } from "../src/backend/effect-boundary";
import { type AppServerNotification, getRecord, getString, isRecord } from "../src/backend/protocol";
import { NO_PROVIDER_CREDENTIALS, requireProviderDriver } from "../src/backend/provider-drivers";
import { DesktopMemory } from "../src/main/desktop-memory";
import { idleAgentBrowser, installFakeAgent, readJsonl, startThread, stopClients } from "./provider-fakes/host";
import { waitFor as waitForLabel } from "./wait-for";

const OUT = resolve(import.meta.dirname, "../.openbot-build/antigravity-background-command-e2e");
const WAIT_MS = 60_000;
const NO_UPDATE_TOOLS = {
  type: "namespace",
  name: "openbot",
  tools: [
    {
      type: "function",
      name: "routine_no_update",
      description: "End the run with no message.",
      inputSchema: { type: "object", properties: {} },
    },
  ],
};

const objectTool = (name: string) => ({
  type: "function",
  name,
  description: name,
  inputSchema: { type: "object", properties: {}, additionalProperties: true },
});
const RESULT_TOOLS = {
  type: "namespace",
  name: "openbot",
  tools: [objectTool("channel_result"), objectTool("tool_call")],
};

interface LogEntry {
  event: string;
  sessionId?: string;
  text?: string;
}

interface Seen {
  method: string;
  unprompted?: boolean;
  running?: boolean;
  status?: string | null;
  text?: string;
  id?: string;
  phase?: string;
  kept?: true;
}

interface Report {
  passed: boolean;
  ownChat?: {
    answered: Seen[];
    waitsWhileCommandRuns: boolean;
    woke: Seen[];
    waitsAfterWake: boolean;
    wakePrompt: string;
  };
  otherTurn?: { events: Seen[]; turnsStarted: number; listedWhileOpen: boolean; answeredWhileOpen: boolean };
  chatFiles?: { saved: Seen[]; savedLists: number; damaged: Seen[] };
  selfWakes?: Record<string, { holdsProcess: boolean; sessionChecks: number }>;
  silentWake?: { events: Seen[] };
  answeredInNextTurn?: { events: Seen[]; waitsAfterTurn: boolean };
  ownReply?: { events: Seen[]; prompts: number; waitsAfterReply: boolean };
  openPrompt?: Record<string, Seen[]>;
  limits?: { name: string; notice: string; texts: string[] }[];
  fullChat?: { answers: string[]; sessionsWhileCommandRan: number; sessionsAfterReport: number };
  stepAfterReply?: Record<"promptStaysOpen" | "promptEnds", { answers: string[]; notes: string[] }>;
  replyDuringCommand?: Record<"oneMessage" | "twoMessages", { answers: string[]; notes: string[] }>;
  typedCompact?: { steerRefusal: string; sessionsWhileBusy: number; sessionsAfter: number; nextPrompt: string };
  vibeOwnWork?: Record<string, { disabledTools: string; held: boolean[]; seen: Seen[] }>;
  macMemory?: { heldAtWarning: boolean; heldAtCritical: boolean };
  failure?: string;
}

const root = await mkdtemp(join(tmpdir(), "openbot-antigravity-background-command-e2e-"));
process.env.GEMINI_HOME = join(root, "gemini");
process.env.HOME = join(root, "home");
process.env.VIBE_HOME = join(root, "vibe");
await mkdir(process.env.HOME, { recursive: true });
const finishDir = join(root, "finished");
await mkdir(finishDir, { recursive: true });
const report: Report = { passed: false };
const clients: AgentClient[] = [];

const waitFor = (check: () => boolean | Promise<boolean>, what: string) => waitForLabel(what, check, WAIT_MS);

function record(client: AgentClient, thread: string): Seen[] {
  const seen: Seen[] = [];
  client.on("notification", (notification: AppServerNotification) => {
    const params = notification.params;
    if (getString(params, "threadId") !== thread || !isRecord(params)) return;
    if (notification.method === "turn/started")
      seen.push({ method: "turn/started", unprompted: params.unprompted === true });
    if (notification.method === "openbot/background-work")
      seen.push({ method: "background-work", running: params.running === true });
    if (notification.method === "turn/completed")
      seen.push({ method: "turn/completed", status: getString(getRecord(params, "turn"), "status") });
    if (notification.method === "item/completed") {
      const text = getString(params.item, "text");
      const id = getString(params.item, "id") ?? "";
      const phase = getString(params.item, "phase") ?? "";
      const kept = getRecord(params, "item")?.keptNote === true ? { kept: true as const } : {};
      if (text) seen.push({ method: "item/completed", text, id, phase, ...kept });
    }
  });
  return seen;
}

async function open(
  name: string,
  env: Record<string, string> = {},
  dynamicTools: readonly object[] = [],
): Promise<{ client: AgentClient; log: string; thread: string }> {
  const executable = join(root, name, "bin", "antigravity");
  const log = join(root, name, "agent.jsonl");
  await installFakeAgent(executable, "antigravity-background-command", {
    FAKE_LOG: log,
    FAKE_FINISH_DIR: finishDir,
    ...env,
  });
  const client = requireProviderDriver("antigravity").createClient(
    { executable, version: "1.5.14", source: "managed" },
    10_000,
    NO_PROVIDER_CREDENTIALS,
  );
  clients.push(client);
  client.on("request", (request) => {
    if (request.method === "item/tool/call" && getString(request.params, "tool") === "routine_no_update")
      client.respond(request.id, {
        success: true,
        contentItems: [{ type: "inputText", text: JSON.stringify({ status: "quiet" }) }],
      });
    else if (request.method === "item/tool/call" && JSON.stringify(request.params).includes("channel_result"))
      client.respond(request.id, {
        success: true,
        contentItems: [
          {
            type: "inputText",
            text: JSON.stringify({ accepted: !JSON.stringify(request.params).includes("result-refused") }),
          },
        ],
      });
    else client.respondError(request.id, { code: -32601, message: `The test does not answer ${request.method}.` });
  });
  client.start();
  const thread = await startThread(client, { cwd: root, dynamicTools });
  return { client, log, thread };
}

async function vibeOwnWork(kind: "subagent" | "commands", works: readonly string[]) {
  const executable = join(root, `vibe-${kind}`, "bin", "vibe-acp");
  const log = join(root, `vibe-${kind}`, "agent.jsonl");
  await installFakeAgent(executable, "vibe-own-work", { FAKE_LOG: log, FAKE_FINISH_DIR: finishDir });
  const client = requireProviderDriver("mistral").createClient(
    { executable, version: "3.2.9", source: "managed" },
    10_000,
    NO_PROVIDER_CREDENTIALS,
  );
  clients.push(client);
  client.start();
  const thread = await startThread(client, { cwd: root });
  const seen = record(client, thread);
  const events = async (event: string) => (await readJsonl<LogEntry>(log)).filter((entry) => entry.event === event);
  const holds = () => client.runsBackgroundWork?.() === true;
  await startTurn(client, thread, false, `start ${kind}`);
  await waitFor(() => completions(seen) === 1, `the turn that started a Vibe ${kind} completes`);
  await startTurn(client, thread, false, "another question");
  await waitFor(() => completions(seen) === 2, "a message during the work gets its answer");
  const held: boolean[] = [holds()];
  for (const [index, work] of works.entries()) {
    assert.equal((await events("wake")).length, index, "Work that still runs must not wake the agent.");
    await writeFile(join(finishDir, work), "");
    await waitFor(() => completions(seen) === index + 3, `the end of ${work} wakes the agent`);
    held.push(holds());
  }
  assert.deepEqual(held, [...works.map(() => true), false], "The process stays until the last work ends.");
  if (kind === "subagent") {
    const before = completions(seen);
    await startTurn(client, thread, false, "follow up");
    await waitFor(() => completions(seen) === before + 1, "the turn with a follow-up to the subagent completes");
    held.push(holds());
    await writeFile(join(finishDir, "child-0a1b2c"), "");
    await waitFor(() => completions(seen) === before + 2, "the end of the follow-up wakes the agent");
    held.push(holds());
    assert.deepEqual(held, [true, false, true, false], "A follow-up to a subagent holds the process again.");
  }
  assert.equal(finalAnswers(seen).at(-1), "The work is done.");
  const disabledTools = (await events("started"))[0]?.text ?? "";
  assert.deepEqual(JSON.parse(disabledTools), ["cron", "create_goal"]);
  return { disabledTools, held, seen };
}

async function startTurn(
  client: AgentClient,
  thread: string,
  wakeAfterCommands: boolean,
  text = "linger",
): Promise<string> {
  const turnId = await runCauseEffect(
    client.request(
      "turn/start",
      {
        threadId: thread,
        input: [{ type: "text", text, text_elements: [] }],
        ...(wakeAfterCommands ? { wakeAfterCommands } : {}),
      },
      (value) => getString(getRecord(value, "turn"), "id"),
    ),
  );
  if (!turnId) throw new Error("turn/start answers no turn id.");
  return turnId;
}

const completions = (seen: Seen[]) => seen.filter((entry) => entry.method === "turn/completed").length;
const waits = (client: AgentClient, thread: string) =>
  client.wakesAfterBackgroundWork ? runCauseEffect(client.wakesAfterBackgroundWork(thread)) : Promise.resolve(false);
const lists = async (log: string) => (await readJsonl<LogEntry>(log)).filter((entry) => entry.event === "list").length;

const finalAnswers = (seen: Seen[]) =>
  seen.filter((entry) => entry.phase === "final_answer").map((entry) => entry.text);

async function wakesFromChatFiles() {
  const chats = [];
  for (const chatFiles of ["saved", "damaged"] as const) {
    const { client, log, thread } = await open(`chat-files-${chatFiles}`, { FAKE_CHAT_FILES: chatFiles });
    const seen = record(client, thread);
    await startTurn(client, thread, true);
    await waitFor(() => completions(seen) === 1, `the turn with a ${chatFiles} chat file completes`);
    chats.push({ chatFiles, log, thread, seen });
  }
  const [saved, damaged] = chats;
  assert.ok(saved && damaged);
  await waitFor(async () => (await lists(damaged.log)) > 1, "both chats were checked while their commands run");
  for (const { chatFiles, thread, seen } of chats) {
    assert.equal(completions(seen), 1, `A running command must not wake the agent (${chatFiles}).`);
    await writeFile(join(finishDir, thread), "");
    await waitFor(() => completions(seen) === 2, `the end of the command wakes the agent (${chatFiles})`);
    assert.equal(finalAnswers(seen).at(-1), "The command finished.");
  }
  const savedLists = await lists(saved.log);
  assert.equal(savedLists, 0, "OpenBot must read the file of one chat and not ask for the list of all chats.");
  return { saved: saved.seen, savedLists, damaged: damaged.seen };
}

async function waitsOnlyForWorkAfterPrompt() {
  const chats = await Promise.all(
    ["1.5.14", "1.5.15"].flatMap((version) =>
      ["subagent", "timer", "daemon"].map(async (tool) => {
        const name = `${tool}-${version}`;
        const { client, log, thread } = await open(name, { FAKE_VERSION: version });
        const seen = record(client, thread);
        await startTurn(client, thread, true, tool);
        await waitFor(() => completions(seen) === 1, `the ${name} turn completes`);
        return { name, holds: version === "1.5.14" || tool === "daemon", client, log };
      }),
    ),
  );
  await Promise.all(
    chats
      .filter(({ holds }) => holds)
      .map(({ name, log }) =>
        waitFor(async () => (await lists(log)) > 1, `the ${name} chat is checked for a wake after its prompt`),
      ),
  );
  const results: NonNullable<Report["selfWakes"]> = {};
  report.selfWakes = results;
  for (const { name, client, log } of chats)
    results[name] = { holdsProcess: client.canReleaseProcess?.() === false, sessionChecks: await lists(log) };
  for (const { name, holds } of chats) {
    assert.equal(results[name]?.holdsProcess, holds, `Only work that outlives the prompt is held (${name}).`);
    if (!holds) assert.equal(results[name]?.sessionChecks, 0, `An ended prompt leaves no work to wait for (${name}).`);
  }
}

async function openHeld(name: string, ownChat = true, usageBefore = "", text = "linger", tools: object[] = []) {
  const { client, log, thread } = await open(
    `held-${name}`,
    { FAKE_HOLD_PROMPT: "1", FAKE_VERSION: "1.6.3", FAKE_USAGE_BEFORE: usageBefore },
    tools,
  );
  const seen = record(client, thread);
  const usageTurns: string[] = [];
  client.on("notification", (notification: AppServerNotification) => {
    if (notification.method === "openbot/usage") usageTurns.push(getString(notification.params, "turnId") ?? "");
  });
  const turnId = await startTurn(client, thread, ownChat, text);
  const entries = async (event: string) => (await readJsonl<LogEntry>(log)).filter((entry) => entry.event === event);
  await waitFor(async () => (await entries("prompt")).length === 1, `the ${name} prompt reaches the agent`);
  const sessionId = (await entries("prompt"))[0]?.sessionId ?? "";
  const signal = (event: string) => writeFile(join(finishDir, `${sessionId}.${event}`), "");
  const turns = (count: number) =>
    waitFor(() => completions(seen) === count, `the ${name} chat completes ${count} turns`);
  return { client, thread, seen, usageTurns, turnId, entries, signal, turns };
}

async function followUpOfHeldPrompt(): Promise<Seen[]> {
  const other = await openHeld("other-turn", false);
  const own = await openHeld("follow-up");
  await own.turns(1);
  assert.equal((await own.entries("answered")).length, 0, "The turn must end while the agent holds its prompt.");
  assert.deepEqual(finalAnswers(own.seen), ["The report is ready."]);
  assert.equal(await waits(own.client, own.thread), true);
  assert.equal(completions(other.seen), 0, "A turn outside the agent's own chat must wait for its command.");
  await own.signal("status");
  await own.turns(2);
  assert.equal(await waits(own.client, own.thread), true, "A status reply must keep the wait for the command.");
  await own.signal("step");
  await own.turns(3);
  assert.equal(await waits(own.client, own.thread), true, "A late step must keep the wait for the command.");
  await own.signal("end");
  await own.turns(4);
  assert.deepEqual(finalAnswers(own.seen), [
    "The report is ready.",
    "The command still runs.",
    "One more fact.",
    "The command finished by itself.",
  ]);
  assert.equal(await waits(own.client, own.thread), false);
  assert.equal((await own.entries("prompt")).length, 1, "An open prompt must not get the wake prompt.");
  assert.deepEqual(own.usageTurns, [own.turnId], "The late answer must book its usage once, on its own turn.");
  assert.equal(completions(other.seen), 0, "A turn outside the agent's own chat must wait for its command.");
  await other.signal("end");
  await other.turns(1);
  assert.ok(!other.seen.some((entry) => entry.method === "background-work"));
  return own.seen;
}

async function usageBeforeReplyText(usageBefore: "text" | "last-chunk"): Promise<Seen[]> {
  const own = await openHeld(`usage-before-${usageBefore}`, true, usageBefore);
  await own.turns(1);
  await startTurn(own.client, own.thread, true, "second");
  await own.turns(2);
  assert.equal((await own.entries("answered")).length, 1, "Both turns must end while the agent holds its prompt.");
  await own.signal("status");
  await own.turns(3);
  assert.equal(await waits(own.client, own.thread), true);
  await own.signal("end");
  await own.turns(4);
  assert.deepEqual(finalAnswers(own.seen), [
    "The report is ready.",
    "Answer to second.",
    "The command still runs.",
    "The command finished by itself.",
  ]);
  return own.seen;
}

async function nextMessageOfHeldPrompt(): Promise<Seen[]> {
  const own = await openHeld("next-message");
  await own.turns(1);
  const second = await startTurn(own.client, own.thread, true, "second");
  await own.turns(2);
  assert.equal((await own.entries("answered")).length, 1, "The second turn must also end while its prompt is open.");
  assert.equal(await waits(own.client, own.thread), true);
  await own.signal("silent-end");
  await own.turns(3);
  assert.deepEqual(finalAnswers(own.seen), ["The report is ready.", "Answer to second."]);
  assert.equal(await waits(own.client, own.thread), false);
  assert.equal((await own.entries("prompt")).length, 2, "A silent end must not get the wake prompt.");
  assert.deepEqual(own.usageTurns, [own.turnId, second]);
  return own.seen;
}

async function refusedSteerOfHeldPrompt(): Promise<Seen[]> {
  const own = await openHeld("refused-steer");
  await assert.rejects(steer(own, "refuse"));
  await own.turns(1);
  assert.equal((await own.entries("answered")).length, 0, "A refused steer must not keep the turn open.");
  await own.signal("end");
  await own.turns(2);
  assert.deepEqual(own.usageTurns, [own.turnId], "A refused steer must not book the usage twice.");
  return own.seen;
}

async function slowSteerOfHeldPrompt(): Promise<Seen[]> {
  const own = await openHeld("slow-steer");
  await steer(own, "slowly");
  const later = await openHeld("later");
  await later.turns(1);
  assert.equal(completions(own.seen), 0, "The turn must wait for the answer to the steer.");
  await own.signal("answer");
  await own.turns(1);
  assert.deepEqual(finalAnswers(own.seen), ["The report is ready.", "The slow answer."]);
  return own.seen;
}

async function failTurnDuringCommand(name: string) {
  const own = await openHeld(name);
  await own.turns(1);
  await startTurn(own.client, own.thread, true, "break");
  await own.turns(2);
  assert.equal(own.seen.findLast((entry) => entry.method === "turn/completed")?.status, "failed");
  assert.equal(await waits(own.client, own.thread), true, "A failed turn must keep the wait for the command.");
  return own;
}

async function messageAfterFailedTurn(): Promise<Seen[]> {
  const own = await failTurnDuringCommand("failed-turn");
  await startTurn(own.client, own.thread, true, "third");
  await own.turns(3);
  assert.equal(finalAnswers(own.seen).at(-1), "Answer to third.");
  assert.equal((await own.entries("answered")).length, 2, "The third turn must end while its prompt is open.");
  await own.signal("end");
  await own.turns(4);
  assert.equal(finalAnswers(own.seen).at(-1), "The command finished by itself.");
  assert.equal(await waits(own.client, own.thread), false);
  return own.seen;
}

async function reportAfterFailedTurn(): Promise<Seen[]> {
  const own = await failTurnDuringCommand("report-after-failure");
  let shown = "";
  own.client.on("notification", ({ method, params }: AppServerNotification) => {
    if (method === "item/agentMessage/delta") shown += getString(params, "delta") ?? "";
  });
  await own.signal("end");
  await waitFor(
    () => shown === "The command finished by itself.",
    "the report of the command shows after a failed turn",
  );
  assert.equal(await waits(own.client, own.thread), false);
  return own.seen;
}

async function quotaDuringCommand(): Promise<Seen[]> {
  const own = await openHeld("quota");
  await own.turns(1);
  await startTurn(own.client, own.thread, true, "quota");
  await own.turns(2);
  assert.equal(own.seen.findLast((entry) => entry.method === "turn/completed")?.status, "failed");
  assert.equal(await waits(own.client, own.thread), false, "A cancelled session must not keep the wait.");
  return own.seen;
}

async function processExitDuringCommand(): Promise<Seen[]> {
  const own = await openHeld("process-exit");
  await own.turns(1);
  await startTurn(own.client, own.thread, true, "crash");
  await own.turns(2);
  await waitFor(async () => !(await waits(own.client, own.thread)), "the wait ends with the agent process");
  return own.seen;
}

async function failedFollowUp(): Promise<Seen[]> {
  const own = await openHeld("failed-follow-up");
  await own.turns(1);
  await own.signal("failed-end");
  await own.turns(2);
  assert.equal(own.seen.at(-1)?.status, "failed", "A follow-up that fails must show its error.");
  assert.equal(await waits(own.client, own.thread), false);
  return own.seen;
}

async function commandsOfTwoTurns(): Promise<Seen[]> {
  const own = await openHeld("two-commands");
  await own.turns(1);
  await startTurn(own.client, own.thread, true, "another");
  await own.turns(2);
  await own.signal("second-end");
  await own.turns(3);
  assert.equal(await waits(own.client, own.thread), true, "The first command must keep the wait.");
  await own.signal("end");
  await own.turns(4);
  assert.deepEqual(finalAnswers(own.seen), [
    "The report is ready.",
    "Answer to another.",
    "The second command finished.",
    "The command finished by itself.",
  ]);
  assert.equal(await waits(own.client, own.thread), false);
  return own.seen;
}

async function openSlowAnswer(name: string, usageBefore = "") {
  const own = await openHeld(name, true, usageBefore);
  await own.turns(1);
  await startTurn(own.client, own.thread, true, "another");
  await own.turns(2);
  let shown = "";
  let wakeTurnId = "";
  own.client.on("notification", ({ method, params }: AppServerNotification) => {
    if (method === "item/agentMessage/delta") shown += getString(params, "delta") ?? "";
    if (method === "turn/started") wakeTurnId = getString(getRecord(params, "turn"), "id") ?? "";
  });
  await own.signal("both-end");
  await waitFor(() => shown === "The first command finished.", "the reply about the first command shows");
  return { ...own, turnId: wakeTurnId, shown: () => shown };
}

async function slowAnswerAfterBothCommands(): Promise<Seen[]> {
  const later = await openHeld("later-status");
  await later.turns(1);
  const own = await openSlowAnswer("slow-answer");
  await later.signal("status");
  await later.turns(2);
  assert.equal(completions(own.seen), 2, "The turn must wait while the agent still works on its last answer.");
  await own.signal("last-answer");
  await own.turns(3);
  const answer = finalAnswers(own.seen).at(-1) ?? "";
  assert.match(answer, /^The first command finished\.\s+The command finished by itself\.$/u);
  assert.equal(await waits(own.client, own.thread), false);
  assert.equal((await own.entries("prompt")).length, 2, "An open prompt must not get the wake prompt.");
  return own.seen;
}

async function messageDuringSlowAnswer(usageBefore: string): Promise<Seen[]> {
  const own = await openSlowAnswer(`message-during-slow-answer-${usageBefore}`, usageBefore);
  await steer(own, "steer");
  await own.signal("last-answer");
  await own.turns(3);
  const [before, after] = finalAnswers(own.seen).slice(-2);
  assert.equal(before, "The first command finished.", "The reply before the message must stay a message of its own.");
  assert.match(after ?? "", /^Answer to steer\.\s+The command finished by itself\.$/u);
  assert.equal(own.usageTurns.at(-1), own.turnId, "The answer must book its usage on the turn that got the message.");
  assert.equal(own.usageTurns.length, 3);
  return own.seen;
}

async function refusedMessageDuringSlowAnswer(text: string): Promise<Seen[]> {
  const own = await openSlowAnswer(`${text}-during-slow-answer`);
  await assert.rejects(steer(own, text), "A refused message must go back to the queue.");
  assert.equal(completions(own.seen), 2, "A refused message must not end the turn.");
  await own.signal("last-answer");
  await own.turns(3);
  const answer = finalAnswers(own.seen).at(-1) ?? "";
  assert.match(answer, /^The first command finished\.\s+The command finished by itself\.$/u);
  return own.seen;
}

async function messageWhileAnswerStreams(): Promise<Seen[]> {
  const own = await openSlowAnswer("message-while-answer-streams");
  await steer(own, "stream");
  await waitFor(() => own.shown().endsWith("The long "), "the start of the answer shows");
  await steer(own, "interrupt");
  await own.signal("last-answer");
  await own.turns(3);
  const answers = finalAnswers(own.seen).slice(-3);
  assert.deepEqual(answers.slice(0, 2), ["The first command finished.", "The long answer."]);
  assert.match(answers[2] ?? "", /^Answer to interrupt\./u);
  return own.seen;
}

async function quietRunsDuringCommand(text: "quiet" | "quiet-silent"): Promise<Seen[]> {
  const run = await openHeld(text, false, "", text, [NO_UPDATE_TOOLS]);
  await run.turns(1);
  assert.equal((await run.entries("answered")).length, 0, "A quiet run must end while its command holds the prompt.");
  assert.deepEqual(run.client.backgroundWorkThreads?.(), [run.thread], "The command must keep the session open.");
  await startTurn(run.client, run.thread, false, "quiet");
  await run.turns(2);
  assert.equal((await run.entries("answered")).length, 1, "The command of a quiet run must not hold the next run.");
  await startTurn(run.client, run.thread, false, "answer");
  await run.turns(3);
  assert.equal((await run.entries("answered")).length, 2, "The command of a quiet run must not hold an answer.");
  assert.equal(finalAnswers(run.seen).at(-1), "Answer to answer.");
  assert.equal((await run.entries("cancel")).length, 0, "The command must run on.");
  await run.signal("end");
  await waitFor(async () => (await run.entries("answered")).length === 3, `the ${text} command ends`);
  assert.deepEqual(
    run.seen.filter((entry) => entry.method === "turn/completed").map((entry) => entry.status),
    ["completed", "completed", "completed"],
  );
  assert.ok(!run.seen.some((entry) => entry.method === "background-work"));
  return run.seen;
}

const shownAnswers = (seen: Seen[]) => finalAnswers(seen).filter((text) => text?.trim());

async function resultDuringCommand(text: "result-blank" | "result-silent"): Promise<Seen[]> {
  const run = await openHeld(text, false, "", text, [RESULT_TOOLS]);
  await run.turns(1);
  assert.equal((await run.entries("answered")).length, 0, "A posted result must end the turn while its command runs.");
  assert.equal((await run.entries("cancel")).length, 0, "The command must run on.");
  await run.signal("end");
  await run.turns(2);
  assert.deepEqual(shownAnswers(run.seen), ["The command finished by itself."]);
  assert.deepEqual(
    run.seen.filter((entry) => entry.method === "turn/completed").map((entry) => entry.status),
    ["completed", "completed"],
  );
  assert.equal(await waits(run.client, run.thread), false);
  return run.seen;
}

async function resultThatMustWait(): Promise<Seen[]> {
  const refused = await openHeld("result-refused", false, "", "result-refused", [RESULT_TOOLS]);
  const steered = await openHeld("result-steered", false, "", "result-silent", [RESULT_TOOLS]);
  await waitFor(async () => (await steered.entries("result")).length === 1, "the result is posted");
  await steer(steered, "second");
  const later = await openHeld("result-later", false, "", "result-silent", [RESULT_TOOLS]);
  await later.turns(1);
  assert.equal(completions(refused.seen), 0, "A refused result must keep the turn open.");
  assert.equal(completions(steered.seen), 0, "A message after the result must keep the turn open.");
  await Promise.all([refused.signal("end"), steered.signal("end")]);
  await Promise.all([refused.turns(1), steered.turns(1)]);
  return [...refused.seen, ...steered.seen];
}

async function resultAfterEndedPrompt(): Promise<Seen[]> {
  const { client, log, thread } = await open("result-ended-prompt", {}, [RESULT_TOOLS]);
  const seen = record(client, thread);
  await startTurn(client, thread, false, "result-blank");
  await waitFor(() => completions(seen) === 1, "the turn completes while its command runs");
  const sessionId = (await readJsonl<LogEntry>(log)).find((entry) => entry.event === "result")?.sessionId ?? "";
  assert.equal((await readJsonl<LogEntry>(log)).filter((entry) => entry.event === "command-finished").length, 0);
  await waitFor(async () => (await lists(log)) > 0, "the idle channel thread checks the session");
  await writeFile(join(finishDir, sessionId), "");
  await waitFor(() => completions(seen) === 2, "the report after the command shows");
  assert.deepEqual(shownAnswers(seen), ["The command finished."]);
  return seen;
}

async function questionAfterQuietTurn(): Promise<Seen[]> {
  const own = await openHeld("quiet-own-chat", true, "", "quiet", [NO_UPDATE_TOOLS]);
  await own.turns(1);
  assert.equal(await waits(own.client, own.thread), false, "A quiet turn must not show a wait.");
  await startTurn(own.client, own.thread, true, "question");
  await own.turns(2);
  assert.equal(await waits(own.client, own.thread), true, "The chat must wait for the command after an answer.");
  await own.signal("end");
  await own.turns(3);
  assert.deepEqual(finalAnswers(own.seen).slice(-2), ["Answer to question.", "The command finished by itself."]);
  assert.equal(await waits(own.client, own.thread), false);
  return own.seen;
}

async function teammateTurnDuringCommand(): Promise<Seen[]> {
  const own = await openHeld("teammate-turn");
  await own.turns(1);
  await startTurn(own.client, own.thread, false, "teammate");
  await own.turns(2);
  assert.equal((await own.entries("answered")).length, 1, "An earlier command must not hold a teammate's turn.");
  assert.equal(await waits(own.client, own.thread), true);
  await own.signal("end");
  await own.turns(3);
  assert.deepEqual(finalAnswers(own.seen), [
    "The report is ready.",
    "Answer to teammate.",
    "The command finished by itself.",
  ]);
  assert.equal(await waits(own.client, own.thread), false);
  return own.seen;
}

async function steerOfHeldPrompt(): Promise<Seen[]> {
  const own = await openHeld("steer");
  await steer(own, "steer");
  await own.turns(1);
  assert.equal((await own.entries("answered")).length, 1, "The steered turn must end while its prompt is open.");
  assert.deepEqual(finalAnswers(own.seen), ["The report is ready.", "Answer to steer."]);
  await own.signal("end");
  await own.turns(2);
  assert.equal(finalAnswers(own.seen).at(-1), "The command finished by itself.");
  return own.seen;
}

function steer(own: { client: AgentClient; thread: string; turnId: string }, text: string): Promise<boolean> {
  const params = {
    threadId: own.thread,
    expectedTurnId: own.turnId,
    steerDuringCommand: true,
    input: [{ type: "text", text, text_elements: [] }],
  };
  return runCauseEffect(own.client.request("turn/steer", params, () => true));
}

async function openService(name: string, env: Record<string, string>) {
  const folder = join(root, name);
  const executable = join(folder, "bin", "antigravity");
  const log = join(folder, "agent.jsonl");
  await installFakeAgent(executable, "antigravity-background-command", {
    FAKE_LOG: log,
    FAKE_FINISH_DIR: finishDir,
    FAKE_HOLD_PROMPT: "1",
    FAKE_VERSION: "1.5.10",
    ...env,
  });
  process.env.OPENBOT_ANTIGRAVITY_PATH = executable;
  const { AgentService } = await import("../src/backend/agent-service");
  const { AgentStore } = await import("../src/backend/agent-store");
  const { MailboxStore } = await import("../src/backend/mailbox-store");
  const { OpenBotDatabase } = await import("../src/backend/openbot-database");
  const userData = join(folder, "user-data");
  const database = new OpenBotDatabase(userData);
  const store = new AgentStore(userData, join(root, "home"), database);
  const mailbox = new MailboxStore(userData, store.sharedRoot, database);
  const service = new AgentService({
    store,
    mailbox,
    browser: idleAgentBrowser,
    preferredProvider: "antigravity",
    offProviders: AGENT_PROVIDERS.filter((provider) => provider !== "antigravity"),
  });
  const close = async () => {
    await runCauseEffect(service.stop());
    database.close();
  };
  return { service, mailbox, store, database, log, close };
}

async function limitAfterCommand(name: string, notice: string): Promise<NonNullable<Report["limits"]>[number]> {
  const { service, store, database, log, close } = await openService(name, { FAKE_BACKUP_MODEL: "1" });
  try {
    await runCauseEffect(service.initialize());
    const agent = await runCauseEffect(
      service.createAgent({
        name: "Limited",
        description: "Reaches a usage limit after a command.",
        avatarSeed: name,
        avatarHue: null,
        provider: "antigravity",
        model: "gemini-fake",
        initialMessage: "linger",
      }),
    );
    const messages = () =>
      database.readConversationPage(agent.id, store.get(agent.id)?.threadId ?? "", { type: "latest" }, 50).messages;
    const shows = (text: string) =>
      waitFor(() => messages().some((message) => message.text.trim() === text), `${name}: the chat shows "${text}"`);
    await shows("The report is ready.");
    await runCauseEffect(
      service.updateAgent({
        agentId: agent.id,
        backupModels: { automatic: true, order: [{ provider: "antigravity", model: "gemini-backup" }] },
      }),
    );
    await runCauseEffect(service.sendMessage({ agentId: agent.id, text: "second" }));
    await shows("Answer to second.");
    const prompts = async () => (await readJsonl<LogEntry>(log)).filter((entry) => entry.event === "prompt");
    const before = await prompts();
    await writeFile(join(finishDir, `${before[0]?.sessionId}.limit-end`), notice);
    await shows("The backup finished the work.");
    const continuation = (await prompts()).slice(before.length).map((entry) => entry.text ?? "");
    const texts = messages().map((message) => message.text);
    assert.equal(store.get(agent.id)?.model, "gemini-backup", `${name}: the agent is on its backup model.`);
    assert.equal(continuation.length, 1, `${name}: only one request continues.`);
    assert.match(continuation[0] ?? "", /\blinger\s*$/u, `${name}: the request that started the command continues.`);
    assert.ok(!texts.some((text) => text.includes(notice.trim())), `${name}: the raw limit text is not a reply.`);
    const switched = texts.filter((text) => text.startsWith("Usage limit reached. Switched to"));
    assert.equal(switched.length, 1, `${name}: the chat says why the model changed.`);
    return { name, notice, texts };
  } finally {
    await close();
  }
}

async function commandInFullChat(): Promise<NonNullable<Report["fullChat"]>> {
  const { service, store, database, log, close } = await openService("full-chat", { FAKE_USED: "900" });
  try {
    await runCauseEffect(service.initialize());
    const agent = await runCauseEffect(
      service.createAgent({
        name: "Full chat",
        description: "Runs a command in a chat that reached its compaction size.",
        avatarSeed: "full-chat",
        avatarHue: null,
        provider: "antigravity",
        model: "gemini-fake",
        initialMessage: "linger",
      }),
    );
    const threadId = () => store.get(agent.id)?.threadId ?? "";
    const sessions = () => database.listProviderSessions(threadId()).length;
    const answers = () =>
      database
        .readConversationPage(agent.id, threadId(), { type: "latest" }, 50)
        .messages.filter((message) => message.author === "assistant" && message.itemType === "final_answer")
        .map((message) => message.text.trim());
    const answered = (text: string) => waitFor(() => answers().includes(text), `the full chat shows "${text}"`);
    await answered("The report is ready.");
    await runCauseEffect(service.sendMessage({ agentId: agent.id, text: "second" }));
    await answered("Answer to second.");
    const sessionsWhileCommandRan = sessions();
    const sessionId = (await readJsonl<LogEntry>(log)).find((entry) => entry.event === "prompt")?.sessionId ?? "";
    await writeFile(join(finishDir, `${sessionId}.end`), "");
    await answered("The command finished by itself.");
    assert.equal(sessionsWhileCommandRan, 1, "A full chat must keep its session while its command runs.");
    await waitFor(() => sessions() === 2, "the full chat compacts after the report of the command");
    return { answers: answers(), sessionsWhileCommandRan, sessionsAfterReport: sessions() };
  } finally {
    await close();
  }
}

async function stepAfterReply(promptStaysOpen: boolean): Promise<{ answers: string[]; notes: string[] }> {
  const name = promptStaysOpen ? "step-after-report" : "step-after-reply";
  const { service, store, database, log, close } = await openService(name, {
    FAKE_STEP_AFTER_REPLY: "1",
    FAKE_HOLD_PROMPT: promptStaysOpen ? "1" : "0",
  });
  try {
    await runCauseEffect(service.initialize());
    const agent = await runCauseEffect(
      service.createAgent({
        name: "Late step",
        description: "Runs one more step after its reply.",
        avatarSeed: name,
        avatarHue: null,
        provider: "antigravity",
        model: "gemini-fake",
        initialMessage: "linger",
      }),
    );
    const threadId = () => store.get(agent.id)?.threadId ?? "";
    const texts = (itemType: string) =>
      database
        .readConversationPage(agent.id, threadId(), { type: "latest" }, 50)
        .messages.filter((message) => message.author === "assistant" && message.itemType === itemType)
        .map((message) => message.text.trim());
    const settled = (text: string) =>
      waitFor(
        () =>
          database.readActiveTurnId(agent.id, threadId()) === null &&
          [...texts("final_answer"), ...texts("commentary")].includes(text),
        `${name}: the turn that wrote "${text}" ends`,
      );
    await settled("The report is ready.");
    if (promptStaysOpen) {
      const sessionId = (await readJsonl<LogEntry>(log)).find((entry) => entry.event === "prompt")?.sessionId ?? "";
      await writeFile(join(finishDir, `${sessionId}.end`), "");
      await settled("The command finished by itself.");
    }
    const shown = { answers: texts("final_answer"), notes: texts("commentary") };
    assert.deepEqual(
      shown,
      {
        answers: ["The report is ready.", ...(promptStaysOpen ? ["The command finished by itself."] : [])],
        notes: [],
      },
      `${name}: a step after the reply must not hide the reply.`,
    );
    return shown;
  } finally {
    await close();
  }
}

async function replyBeforeUnreportedEnd(): Promise<Seen[]> {
  const { client, log, thread } = await open("unreported-end", { FAKE_UNREPORTED_END: "1" });
  const seen = record(client, thread);
  const turnId = await startTurn(client, thread, false);
  await waitFor(async () => (await lists(log)) > 0, "the thread waits for its command");
  await runCauseEffect(
    client.request(
      "turn/steer",
      {
        threadId: thread,
        expectedTurnId: turnId,
        clientUserMessageId: "delivery-steps",
        steerDuringCommand: true,
        input: [{ type: "text", text: "Are the orders paid? Answer in steps", text_elements: [] }],
      },
      (value) => value,
    ),
  );
  const listedAtReply = await lists(log);
  await waitFor(async () => (await lists(log)) > listedAtReply + 1, "the thread waits again after the reply");
  const sessionId = (await readJsonl<LogEntry>(log)).find((entry) => entry.event === "prompt")?.sessionId ?? "";
  await writeFile(join(finishDir, sessionId), "");
  await waitFor(() => seen.some((entry) => entry.text === "The command finished."), "the wake prompt gets its report");
  assert.deepEqual(
    seen.filter((entry) => entry.kept).map((entry) => entry.text),
    ["All 12 orders are paid."],
    "The reply must stay in the chat when the CLI does not report the end of the command.",
  );
  return seen;
}

async function replyDuringCommand(asksAgain: boolean): Promise<{ answers: string[]; notes: string[] }> {
  const name = asksAgain ? "replies-during-command" : "reply-during-command";
  const { service, store, database, log, close } = await openService(name, {});
  try {
    await runCauseEffect(service.initialize());
    const agent = await runCauseEffect(
      service.createAgent({
        name: "Steps after a reply",
        description: "Answers a message while its command runs.",
        avatarSeed: name,
        avatarHue: null,
        provider: "antigravity",
        model: "gemini-fake",
        initialMessage: "linger",
      }),
    );
    const prompts = async () => (await readJsonl<LogEntry>(log)).filter((entry) => entry.event === "prompt");
    const texts = (itemType: string) =>
      database
        .readConversationPage(agent.id, store.get(agent.id)?.threadId ?? "", { type: "latest" }, 50)
        .messages.filter((message) => message.author === "assistant" && message.itemType === itemType)
        .map((message) => message.text.trim());
    await waitFor(async () => (await prompts()).length === 1, "the first prompt reaches the agent");
    await runCauseEffect(service.sendMessage({ agentId: agent.id, text: "Are the orders paid? Answer in steps" }));
    await waitFor(() => texts("commentary").length === 2, "the reply to the message is followed by a step");
    if (asksAgain) {
      await runCauseEffect(service.sendMessage({ agentId: agent.id, text: "Answer the second" }));
      await waitFor(() => texts("final_answer").includes("Answer to second."), "the second message gets its answer");
    }
    const sessionId = (await prompts())[0]?.sessionId ?? "";
    await writeFile(join(finishDir, `${sessionId}.end`), "");
    await waitFor(
      () =>
        texts("final_answer").includes("The command finished by itself.") &&
        database.readActiveTurnId(agent.id, store.get(agent.id)?.threadId ?? "") === null,
      "the turn with the command report ends",
    );
    const shown = { answers: texts("final_answer"), notes: texts("commentary") };
    assert.deepEqual(
      shown,
      {
        answers: [
          "The report is ready.",
          "I check the orders.",
          "All 12 orders are paid.",
          ...(asksAgain ? ["Answer to second."] : []),
          "The command finished by itself.",
        ],
        notes: ["The orders are read."],
      },
      "The last text before the command ends must stay in the chat, and the notes before it stay in the steps.",
    );
    return shown;
  } finally {
    await close();
  }
}

async function typedCompactInBusyChat(): Promise<NonNullable<Report["typedCompact"]>> {
  const { service, mailbox, store, database, log, close } = await openService("typed-compact", {});
  try {
    await runCauseEffect(service.initialize());
    const agent = await runCauseEffect(
      service.createAgent({
        name: "Typed compact",
        description: "Gets a typed compact command.",
        avatarSeed: "typed-compact",
        avatarHue: null,
        provider: "antigravity",
        model: "gemini-fake",
        initialMessage: "linger",
      }),
    );
    const threadId = () => store.get(agent.id)?.threadId ?? "";
    const sessions = () => database.listProviderSessions(threadId()).length;
    const prompts = async () => (await readJsonl<LogEntry>(log)).filter((entry) => entry.event === "prompt");
    const send = async (text: string) => {
      const receipt = await runCauseEffect(
        service.sendMessage({ agentId: agent.id, text }, { id: "member-1", name: "Alice" }),
      );
      return receipt.deliveries[0]?.id ?? "";
    };
    const status = (deliveryId: string) => mailbox.getDelivery(deliveryId)?.delivery.status;
    const activeTurn = () => database.readActiveTurnId(agent.id, threadId());
    await waitFor(async () => (await prompts()).length === 1 && activeTurn() === null, "the first answer ends");
    const work = await send("Keep the blue logo and work slowly");
    await waitFor(() => status(work) === "running" && activeTurn() !== null, "the slow turn runs");
    const compact = await send("/compact");
    const turnId = activeTurn() ?? "";
    const steer = service.steerQueuedMessage({ agentId: agent.id, deliveryId: compact, expectedTurnId: turnId });
    const steerRefusal = await runCauseEffect(steer).then(
      () => "",
      (error: unknown) => (error instanceof Error ? error.message : String(error)),
    );
    assert.equal(steerRefusal, "Wait for the active turn and queue to finish before compacting the context.");
    assert.equal(status(compact), "queued", "A typed /compact must wait for the running turn.");
    const sessionsWhileBusy = sessions();
    assert.equal(sessionsWhileBusy, 1);
    const sessionId = (await prompts())[0]?.sessionId ?? "";
    await writeFile(join(finishDir, `${sessionId}.end`), "");
    await waitFor(() => status(compact) === "completed" && sessions() === 2, "the typed /compact compacts the chat");
    await waitFor(
      () =>
        service.getRuntimeSnapshot().contextStates?.find((state) => state.agentId === agent.id)?.compaction?.status ===
        "completed",
      "the chat shows the finished compaction",
    );
    await send("What color is the logo?");
    await waitFor(async () => (await prompts()).length === 3, "the next message reaches the agent");
    const nextPrompt = (await prompts())[2]?.text ?? "";
    assert.match(nextPrompt, /Keep the blue logo and work slowly/u, "The new session must get the earlier chat.");
    assert.ok(!(await prompts()).some((entry) => entry.text?.includes("/compact")), "The model must not get /compact.");
    return { steerRefusal, sessionsWhileBusy, sessionsAfter: sessions(), nextPrompt: nextPrompt.slice(-600) };
  } finally {
    await close();
  }
}

async function serviceCases() {
  report.stepAfterReply = {
    promptStaysOpen: await stepAfterReply(true),
    promptEnds: await stepAfterReply(false),
  };
  report.replyDuringCommand = {
    oneMessage: await replyDuringCommand(false),
    twoMessages: await replyDuringCommand(true),
  };
  report.fullChat = await commandInFullChat();
  report.typedCompact = await typedCompactInBusyChat();
  const limited = "RESOURCE_EXHAUSTED (code 429): 5-hour third-party usage limit reached.";
  report.limits = [
    await limitAfterCommand(
      "five-hour-limit",
      `\n\u26A0 ${limited} Switch to Gemini models or wait for your limit to reset.\n`,
    ),
    await limitAfterCommand("spent-quota", "\n\u26A0 You have exhausted your quota on this model.\n"),
  ];
}

try {
  const cases = {
    followUp: followUpOfHeldPrompt,
    nextMessage: nextMessageOfHeldPrompt,
    usageBeforeText: () => usageBeforeReplyText("text"),
    usageBeforeLastChunk: () => usageBeforeReplyText("last-chunk"),
    steer: steerOfHeldPrompt,
    refusedSteer: refusedSteerOfHeldPrompt,
    slowSteer: slowSteerOfHeldPrompt,
    messageAfterFailedTurn,
    reportAfterFailedTurn,
    processExitDuringCommand,
    quotaDuringCommand,
    failedFollowUp,
    commandsOfTwoTurns,
    slowAnswerAfterBothCommands,
    messageDuringSlowAnswer: () => messageDuringSlowAnswer(""),
    messageAfterUsageBeforeText: () => messageDuringSlowAnswer("text"),
    refusedMessageDuringSlowAnswer: () => refusedMessageDuringSlowAnswer("refuse"),
    lateRefusalDuringSlowAnswer: () => refusedMessageDuringSlowAnswer("refuse-late"),
    messageWhileAnswerStreams,
    replyBeforeUnreportedEnd,
    teammateTurn: teammateTurnDuringCommand,
    quietRun: () => quietRunsDuringCommand("quiet"),
    questionAfterQuietTurn,
    quietRunWithNoText: () => quietRunsDuringCommand("quiet-silent"),
    resultWithBlankAnswer: () => resultDuringCommand("result-blank"),
    resultWithNoAnswer: () => resultDuringCommand("result-silent"),
    resultThatMustWait,
    resultAfterEndedPrompt,
  };
  const [, ...openPrompt] = await Promise.all([
    Promise.all([serviceCases(), waitsOnlyForWorkAfterPrompt()]),
    ...Object.entries(cases).map(async ([name, run]) => [name, await run()] as const),
  ]);
  report.openPrompt = Object.fromEntries(openPrompt);

  const own = await open("own-chat");
  const ownSeen = record(own.client, own.thread);
  await startTurn(own.client, own.thread, true);
  await waitFor(() => completions(ownSeen) === 1, "the chat turn completes while its command runs");
  const answered = [...ownSeen];
  const listedAtAnswer = await lists(own.log);
  assert.deepEqual(
    answered.filter((entry) => entry.method !== "item/completed"),
    [
      { method: "turn/started", unprompted: false },
      { method: "background-work", running: true },
      { method: "turn/completed", status: "completed" },
    ],
  );
  assert.ok(
    answered.some((entry) => entry.text === "The report is ready."),
    "The answer must show at once.",
  );
  const waitsWhileCommandRuns = await waits(own.client, own.thread);
  assert.equal(waitsWhileCommandRuns, true);
  const sessionId = (await readJsonl<LogEntry>(own.log)).find((entry) => entry.event === "prompt")?.sessionId ?? "";
  assert.ok(sessionId, "The fake agent did not log the prompt.");
  await waitFor(async () => (await lists(own.log)) > listedAtAnswer, "the idle chat checks the session");
  await writeFile(join(finishDir, sessionId), "");
  await waitFor(() => completions(ownSeen) === 2, "a wake turn reads the finished command");
  const woke = ownSeen.slice(answered.length);
  assert.deepEqual(
    woke.filter((entry) => entry.method !== "item/completed"),
    [
      { method: "background-work", running: false },
      { method: "turn/started", unprompted: true },
      { method: "turn/completed", status: "completed" },
    ],
  );
  assert.ok(woke.some((entry) => entry.text === "The command finished."));
  const wakePrompt = (await readJsonl<LogEntry>(own.log)).filter((entry) => entry.event === "prompt")[1]?.text ?? "";
  assert.match(wakePrompt, /<openbot_background_wake>/u);
  const waitsAfterWake = await waits(own.client, own.thread);
  assert.equal(waitsAfterWake, false);
  report.ownChat = { answered, waitsWhileCommandRuns, woke, waitsAfterWake, wakePrompt };

  report.chatFiles = await wakesFromChatFiles();

  const other = await open("other-turn");
  const otherSeen = record(other.client, other.thread);
  await startTurn(other.client, other.thread, false);
  const otherSession = await (async () => {
    await waitFor(
      async () => (await readJsonl<LogEntry>(other.log)).some((entry) => entry.event === "prompt"),
      "the other turn reaches the agent",
    );
    return (await readJsonl<LogEntry>(other.log)).find((entry) => entry.event === "prompt")?.sessionId ?? "";
  })();
  await waitFor(async () => (await lists(other.log)) > 0, "the open turn checks the session");
  const listedWhileOpen = completions(otherSeen) === 0;
  assert.ok(listedWhileOpen, "A turn outside the agent's own chat must keep waiting for its command.");
  const answeredWhileOpen = otherSeen.some(
    (entry) =>
      entry.method === "item/completed" && entry.text === "The report is ready." && entry.phase === "commentary",
  );
  assert.ok(answeredWhileOpen, "The text before the wait must be a complete step while the turn waits.");
  assert.ok(
    !otherSeen.some((entry) => entry.phase === "final_answer"),
    "The text before the wait must not show as the reply while the turn waits.",
  );
  await writeFile(join(finishDir, otherSession), "");
  await waitFor(() => completions(otherSeen) === 1, "the other turn continues after the command");
  const turnsStarted = otherSeen.filter((entry) => entry.method === "turn/started").length;
  assert.equal(turnsStarted, 1);
  assert.ok(!otherSeen.some((entry) => entry.method === "background-work"));
  assert.ok(otherSeen.some((entry) => entry.text?.includes("The command finished.")));
  assert.equal(
    otherSeen.filter((entry) => entry.text?.includes("The report is ready.")).length,
    1,
    "The answer must complete once.",
  );
  assert.deepEqual(
    otherSeen.filter((entry) => entry.phase === "final_answer").map((entry) => entry.text),
    ["The command finished."],
    "Only the reply after the wake must show as the reply.",
  );
  report.otherTurn = { events: otherSeen, turnsStarted, listedWhileOpen, answeredWhileOpen };

  const silent = await open("silent-wake", { FAKE_SILENT_WAKE: "1" });
  const silentSeen = record(silent.client, silent.thread);
  await startTurn(silent.client, silent.thread, false);
  await waitFor(
    async () => (await readJsonl<LogEntry>(silent.log)).some((entry) => entry.event === "prompt"),
    "the silent turn reaches the agent",
  );
  const silentSession =
    (await readJsonl<LogEntry>(silent.log)).find((entry) => entry.event === "prompt")?.sessionId ?? "";
  await waitFor(async () => (await lists(silent.log)) > 0, "the silent turn checks the session");
  await writeFile(join(finishDir, silentSession), "");
  await waitFor(() => completions(silentSeen) === 1, "the silent turn ends after the command");
  const reportItems = silentSeen.filter((entry) => entry.text === "The report is ready.");
  assert.deepEqual(
    reportItems.map((entry) => entry.phase),
    ["commentary", "final_answer"],
    "The text before the wait must become the reply when the wake writes none.",
  );
  assert.equal(reportItems[0]?.id, reportItems[1]?.id, "The reply must replace the step, not add a message.");
  assert.equal(silentSeen.filter((entry) => entry.phase === "final_answer").length, 1);
  report.silentWake = { events: silentSeen };

  const next = await open("next-turn");
  const nextSeen = record(next.client, next.thread);
  await startTurn(next.client, next.thread, true);
  await waitFor(() => completions(nextSeen) === 1, "the chat turn completes while its command runs");
  assert.equal(await waits(next.client, next.thread), true);
  const beforeStatus = nextSeen.length;
  await startTurn(next.client, next.thread, true, "status");
  await waitFor(() => completions(nextSeen) === 2, "the next turn reads the finished command");
  const statusEvents = nextSeen.slice(beforeStatus);
  assert.ok(statusEvents.some((entry) => entry.text === "The command already finished."));
  assert.ok(
    !statusEvents.some((entry) => entry.method === "background-work" && entry.running),
    "A command that the next turn saw finish must not show the wait again.",
  );
  const waitsAfterTurn = await waits(next.client, next.thread);
  assert.equal(waitsAfterTurn, false);
  report.answeredInNextTurn = { events: statusEvents, waitsAfterTurn };

  const replying = await open("own-reply", { FAKE_OWN_REPLY: "1" });
  const replySeen = record(replying.client, replying.thread);
  await startTurn(replying.client, replying.thread, true);
  await waitFor(() => completions(replySeen) === 1, "the chat turn completes while its command runs");
  const replyAnswered = replySeen.length;
  const listedBeforeReply = await lists(replying.log);
  await waitFor(async () => (await lists(replying.log)) > listedBeforeReply, "the idle chat checks the session");
  const replySession =
    (await readJsonl<LogEntry>(replying.log)).find((entry) => entry.event === "prompt")?.sessionId ?? "";
  await writeFile(join(finishDir, replySession), "");
  await waitFor(() => completions(replySeen) === 2, "the agent's own reply after the command shows in a turn");
  const replyEvents = replySeen.slice(replyAnswered);
  assert.deepEqual(
    replyEvents.filter((entry) => entry.method !== "item/completed"),
    [
      { method: "background-work", running: false },
      { method: "turn/started", unprompted: true },
      { method: "turn/completed", status: "completed" },
    ],
  );
  assert.equal(replyEvents.filter((entry) => entry.text === "The command finished by itself.").length, 1);
  const prompts = (await readJsonl<LogEntry>(replying.log)).filter((entry) => entry.event === "prompt").length;
  assert.equal(prompts, 1, "An agent that replies by itself must not get the wake prompt.");
  const waitsAfterReply = await waits(replying.client, replying.thread);
  assert.equal(waitsAfterReply, false);
  report.ownReply = { events: replyEvents, prompts, waitsAfterReply };

  const lowOnMemory = await open("mac-memory");
  const memorySeen = record(lowOnMemory.client, lowOnMemory.thread);
  await startTurn(lowOnMemory.client, lowOnMemory.thread, true);
  await waitFor(() => completions(memorySeen) === 1, "the chat turn completes while its command runs");
  let pressure = 2;
  let quietReleases = 0;
  const memory = new DesktopMemory({
    onError: (message) => assert.fail(message),
    readPressure: Effect.sync(() => pressure),
  });
  const hold = new MemoryHold({
    memory,
    hooks: {
      scheduleAll: () => {},
      retryWaiting: () => {},
      releaseIdleThreads: () => lowOnMemory.client.releaseIdleThreads?.() ?? Effect.void,
      releaseExtraIdleThreads: () => lowOnMemory.client.releaseExtraIdleThreads?.() ?? Effect.void,
      releaseQuietBackgroundThreads: () => {
        quietReleases += 1;
        return lowOnMemory.client.releaseQuietBackgroundThreads?.() ?? Effect.void;
      },
      releaseIdleBrowserTabs: () => Effect.void,
      emitError: (code) => assert.fail(code),
    },
  });
  const realNow = Date.now;
  const laterBy = 11 * 60_000;
  try {
    hold.start();
    Date.now = () => realNow() + laterBy;
    await Effect.runPromise(memory.tick());
    const heldAtWarning = await waits(lowOnMemory.client, lowOnMemory.thread);
    assert.equal(quietReleases, 0);
    assert.equal(heldAtWarning, true, "A macOS memory warning must not stop a command that runs.");
    pressure = 4;
    await Effect.runPromise(memory.tick());
    await waitFor(
      async () => !(await waits(lowOnMemory.client, lowOnMemory.thread)),
      "critical memory closes the session that is quiet for 10 minutes",
    );
    report.macMemory = { heldAtWarning, heldAtCritical: false };
  } finally {
    Date.now = realNow;
    await Effect.runPromise(hold.dispose());
  }

  const [subagent, commands] = await Promise.all([
    vibeOwnWork("subagent", ["child-0a1b2c"]),
    vibeOwnWork("commands", ["process-6a7b8c", "process-3d4e5f"]),
  ]);
  report.vibeOwnWork = { subagent, commands };

  report.passed = true;
} catch (error) {
  report.failure = error instanceof Error ? (error.stack ?? error.message) : String(error);
  process.exitCode = 1;
} finally {
  await stopClients(clients);
  await mkdir(OUT, { recursive: true });
  await writeFile(join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
  await rm(root, { recursive: true, force: true });
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
}
