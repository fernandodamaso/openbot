import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { Effect } from "effect";
import { steerNoteFor } from "../src/backend/agent/queue-controls";
import type { AgentClient } from "../src/backend/agent-client";
import { runCauseEffect } from "../src/backend/effect-boundary";
import { type AppServerRequest, getArray, getString, type ThreadItem } from "../src/backend/protocol";
import { requireProviderDriver } from "../src/backend/provider-drivers";
import { installFakeAgent, readJsonl, startThread, steerRefusal, stopClients } from "./provider-fakes/host";
import { loggedEvents, startWork, waitForEvents } from "./provider-fakes/running-turn";

const OUT = resolve(import.meta.dirname, "../.openbot-build/pi-steer-e2e");

interface LogEntry {
  event: string;
  text?: string;
  streamingBehavior?: string;
  images?: number;
  steering?: string;
  cancelled?: boolean;
}

interface StoppedQuestions {
  stopError: string | null;
  status: string | null;
  shown: number;
  cancelled: number;
  abortSentFirst: boolean;
}

interface Report {
  passed: boolean;
  steered?: { turnId: string; reply: string; status: string | null; steer: LogEntry };
  noted?: { sentToPi: string; savedUserMessages: string[]; providersWithOwnNote: string[] };
  refused?: { refused: string; completedBeforeNextSteer: boolean; status: string | null; reply: string };
  timedOut?: { refused: string; queueCleared: boolean; status: string | null; reply: string };
  wrongTurn?: { refused: string; steers: number };
  afterTurn?: { refused: string; steers: number; prompts: number };
  stopWithRefusedClear?: { stopError: string | null; aborts: number; status: string | null };
  stopWithQuestion?: Record<string, StoppedQuestions>;
  languageAfterStop?: string;
  failure?: string;
}

const root = await mkdtemp(join(tmpdir(), "openbot-pi-steer-e2e-"));
const report: Report = { passed: false };
const clients: AgentClient[] = [];
const saved = new Map<string, ThreadItem[]>();

async function open(): Promise<{ client: AgentClient; log: string }> {
  const executable = join(root, "bin", "pi");
  const log = join(root, "agent.jsonl");
  await installFakeAgent(executable, "pi-steer", { FAKE_LOG: log, FAKE_DIR: root });
  const client = requireProviderDriver("deepseek").createClient(
    { executable, version: "1.4.0", source: "managed" },
    2_000,
    {
      apiKey: () => null,
      customProviders: () => [],
      mcpServers: () => [],
      history: () => ({
        append: (_threadId, fragment) => Effect.sync(() => void saved.set(fragment.turnId, fragment.items)),
      }),
    },
  );
  clients.push(client);
  client.start();
  return { client, log };
}

function steer(
  client: AgentClient,
  thread: string,
  turnId: string,
  text: string,
  note: string | null = null,
  userLanguageSample?: string,
): Promise<string | null> {
  return runCauseEffect(
    client.request(
      "turn/steer",
      {
        threadId: thread,
        expectedTurnId: turnId,
        clientUserMessageId: "delivery-1",
        userLanguageSample,
        input: [...(note ? [{ type: "text", text: note }] : []), { type: "text", text, text_elements: [] }],
      },
      (value) => getString(value, "turnId"),
    ),
  );
}

function stop(client: AgentClient, thread: string, turnId: string): Promise<string | null> {
  return runCauseEffect(client.request("turn/interrupt", { threadId: thread, turnId }, (value) => value)).then(
    () => null,
    (error: unknown) => (error instanceof Error ? error.message : String(error)),
  );
}

async function stopWithQuestions(
  client: AgentClient,
  thread: string,
  log: string,
  questions: number,
): Promise<StoppedQuestions> {
  const before = (await readJsonl<LogEntry>(log)).length;
  const firstShown = Promise.withResolvers<void>();
  let shown = 0;
  const show = (request: AppServerRequest) => {
    shown += 1;
    if (shown === 1) firstShown.resolve();
    else {
      const id = getString(getArray(request.params, "questions")[0], "id");
      client.respond(request.id, { answers: id ? { [id]: { answers: ["Cancel"] } } : {} });
    }
  };
  client.on("request", show);
  const turn = await startWork(client, thread, log, `ask ${questions}`);
  await firstShown.promise;
  const stopError = await stop(client, thread, turn.id);
  const { status } = await turn.done;
  client.off("request", show);
  const events = (await readJsonl<LogEntry>(log)).slice(before);
  return {
    stopError,
    status,
    shown,
    cancelled: events.filter((entry) => entry.event === "dialog_answer" && entry.cancelled).length,
    abortSentFirst:
      events.findIndex((entry) => entry.event === "abort") <
      events.findIndex((entry) => entry.event === "dialog_answer"),
  };
}

try {
  const { client, log } = await open();
  const thread = await startThread(client, { cwd: root });

  const turn = await startWork(client, thread, log);
  const answer = await steer(client, thread, turn.id, "use the other branch");
  assert.equal(answer, turn.id);
  const finished = await turn.done;
  const entries = await readJsonl<LogEntry>(log);
  const sent = entries.find((entry) => entry.event === "steer");
  assert.ok(sent, "The steer must send Pi's steer command.");
  assert.equal(sent.text, "use the other branch");
  assert.equal(finished.status, "completed");
  assert.equal(finished.error, null);
  assert.match(finished.reply, /steered: use the other branch/u);
  assert.equal(await loggedEvents(log, "prompt"), 1, "The steer must not send a prompt.");
  report.steered = { turnId: turn.id, reply: finished.reply, status: finished.status, steer: sent };

  const note = steerNoteFor("deepseek", { kind: "user" }, "keep the tests");
  assert.ok(note, "A provider with no steer note of its own must get OpenBot's.");
  assert.ok(
    steerNoteFor("pi", { kind: "agent", agentId: "teammate" }, "keep the tests"),
    "A teammate's steer must get a note.",
  );
  assert.equal(steerNoteFor("pi", { kind: "user" }, "/skill:review"), null, "A slash command must get no note.");
  const providersWithOwnNote = (["claude", "grok"] as const).filter(
    (provider) => steerNoteFor(provider, { kind: "user" }, "keep the tests") === null,
  );
  assert.deepEqual(providersWithOwnNote, ["claude", "grok"]);
  const noted = await startWork(client, thread, log);
  assert.equal(await steer(client, thread, noted.id, "keep the tests", note), noted.id);
  const notedFinished = await noted.done;
  assert.equal(notedFinished.status, "completed");
  const sentToPi = (await readJsonl<LogEntry>(log)).filter((entry) => entry.event === "steer").at(-1)?.text ?? "";
  assert.equal(sentToPi, `${note}\nkeep the tests`);
  assert.match(sentToPi, /does not cancel it/u);
  const savedUserMessages = (saved.get(noted.id) ?? [])
    .filter((item) => item.type === "userMessage")
    .map((item) => (item.content ?? []).map((part) => part.text ?? "").join("\n"));
  assert.deepEqual(savedUserMessages, ["work", "keep the tests"]);
  report.noted = { sentToPi, savedUserMessages, providersWithOwnNote };

  const second = await startWork(client, thread, log);
  const refused = await steerRefusal(steer(client, thread, second.id, "refuse this"));
  assert.match(refused, /Pi refused the steer/u);
  const completedBeforeNextSteer = second.completed();
  assert.equal(completedBeforeNextSteer, false, "A refused steer must not end the running turn.");
  assert.equal(await steer(client, thread, second.id, "go on"), second.id);
  const secondFinished = await second.done;
  assert.equal(secondFinished.status, "completed");
  assert.equal(secondFinished.error, null);
  assert.match(secondFinished.reply, /steered: go on/u);
  report.refused = {
    refused,
    completedBeforeNextSteer,
    status: secondFinished.status,
    reply: secondFinished.reply,
  };

  const slow = await startWork(client, thread, log);
  const cleared = await loggedEvents(log, "clear_queue");
  assert.equal(cleared, 0, "A refused steer queues nothing, so it must not clear Pi's queue.");
  assert.equal(await steer(client, thread, slow.id, "hold this"), slow.id);
  const steersBefore = await loggedEvents(log, "steer");
  const timedOut = await steerRefusal(steer(client, thread, slow.id, "slow steer"));
  await waitForEvents(log, "clear_queue", cleared + 1);
  await waitForEvents(log, "steer", steersBefore + 2);
  const entries2 = await readJsonl<LogEntry>(log);
  assert.equal(entries2.find((entry) => entry.event === "clear_queue")?.steering, "hold this, slow steer");
  assert.equal(entries2.filter((entry) => entry.event === "steer").at(-1)?.text, "hold this");
  assert.equal(slow.completed(), false, "A timed-out steer must not end the running turn.");
  assert.equal(await steer(client, thread, slow.id, "after the timeout"), slow.id);
  const slowFinished = await slow.done;
  assert.equal(slowFinished.status, "completed");
  assert.match(slowFinished.reply, /steered: hold this, after the timeout/u);
  report.timedOut = { refused: timedOut, queueCleared: true, status: slowFinished.status, reply: slowFinished.reply };

  const third = await startWork(client, thread, log);
  const before = await loggedEvents(log, "steer");
  const wrongTurn = await steerRefusal(steer(client, thread, "another-turn", "late"));
  assert.equal(await loggedEvents(log, "steer"), before);
  report.wrongTurn = { refused: wrongTurn, steers: (await loggedEvents(log, "steer")) - before };
  await steer(client, thread, third.id, "end");
  await third.done;

  const steers = await loggedEvents(log, "steer");
  const prompts = await loggedEvents(log, "prompt");
  const afterTurn = await steerRefusal(steer(client, thread, third.id, "too late"));
  assert.equal(await loggedEvents(log, "steer"), steers);
  assert.equal(await loggedEvents(log, "prompt"), prompts);
  report.afterTurn = {
    refused: afterTurn,
    steers: (await loggedEvents(log, "steer")) - steers,
    prompts: (await loggedEvents(log, "prompt")) - prompts,
  };

  const stopped = await startWork(client, thread, log);
  assert.equal(await steer(client, thread, stopped.id, "hold and refuse the clear"), stopped.id);
  const clearsBeforeStop = await loggedEvents(log, "clear_queue");
  const abortsBeforeStop = await loggedEvents(log, "abort");
  const stopError = await stop(client, thread, stopped.id);
  assert.equal(await loggedEvents(log, "clear_queue"), clearsBeforeStop + 1);
  const aborts = (await loggedEvents(log, "abort")) - abortsBeforeStop;
  assert.equal(aborts, 1, `A refused queue clear must not keep Pi from the abort. Stop answered: ${stopError}`);
  assert.equal(stopError, null);
  const stoppedFinished = await stopped.done;
  assert.equal(stoppedFinished.status, "interrupted");
  report.stopWithRefusedClear = { stopError, aborts, status: stoppedFinished.status };

  report.stopWithQuestion = {
    open: await stopWithQuestions(client, thread, log, 1),
    asksAgain: await stopWithQuestions(client, thread, log, 3),
    asksWithoutEnd: await stopWithQuestions(client, thread, log, 500),
  };
  const ended = { stopError: null, status: "interrupted", abortSentFirst: true };
  assert.deepEqual(report.stopWithQuestion, {
    open: { ...ended, shown: 1, cancelled: 1 },
    asksAgain: { ...ended, shown: 1, cancelled: 3 },
    asksWithoutEnd: { ...ended, shown: 2, cancelled: 101 },
  });

  const spanish = "Responde en español, por favor.";
  const active = await startWork(client, thread, log, "Answer in English.", "Answer in English.");
  assert.equal(await steer(client, thread, active.id, spanish, "hold this", spanish), active.id);
  await steerRefusal(steer(client, thread, active.id, "refuse this", null, "refuse this"));
  await steerRefusal(steer(client, thread, active.id, "slow steer", null, "slow steer"));
  assert.equal(await stop(client, thread, active.id), null);
  assert.equal((await active.done).status, "interrupted");
  await runCauseEffect(client.request("thread/compact/start", { threadId: thread }, (value) => value));
  const followUp = await startWork(client, thread, log);
  const prompt = (await readJsonl<LogEntry>(log)).findLast((entry) => entry.event === "prompt")?.text ?? "";
  await steer(client, thread, followUp.id, "finish");
  assert.equal((await followUp.done).status, "completed");
  assert.ok(
    prompt.includes(`The user's latest message started: "${spanish}"`),
    "The hint must use the last accepted user text.",
  );
  report.languageAfterStop = spanish;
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
