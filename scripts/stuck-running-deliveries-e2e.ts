import { randomUUID } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { AGENT_PROVIDERS, type AgentEvent } from "@openbot/contracts/ipc";
import { sourceText } from "@openbot/i18n/source";
import { Effect } from "effect";
import { getArray, getRecord, getString, isRecord } from "../src/backend/protocol";
import { readJsonLines } from "./complete-lines";
import { fakeCodexProgram } from "./provider-fakes/codex-app-server";
import { idleAgentBrowser } from "./provider-fakes/host";

const OUT = resolve(import.meta.dirname, "../.openbot-build/stuck-running-deliveries-e2e");
const root = await mkdtemp(join(tmpdir(), "openbot-stuck-deliveries-"));
const userData = join(root, "user-data");
const home = join(root, "home");
const logPath = join(root, "protocol.jsonl");
const controlPath = join(root, "control.json");
const fakeCodex = join(root, "codex");
const SETTLE_MS = 10_000;
const STALLED_START_MS = 7 * 60_000;

process.env.HOME = home;
process.env.CODEX_HOME = join(home, ".codex");
process.env.OPENBOT_CODEX_PATH = fakeCodex;
process.env.OPENBOT_FAKE_CODEX_CONTROL = controlPath;
mkdirSync(home, { recursive: true });

const { AgentService } = await import("../src/backend/agent-service");
const { AgentThreadStore } = await import("../src/backend/agent-threads/agent-thread-store");
const { AgentStore } = await import("../src/backend/agent-store");
const { runCauseEffect } = await import("../src/backend/effect-boundary");
const { channelLane, MailboxStore } = await import("../src/backend/mailbox-store");
const { OpenBotDatabase } = await import("../src/backend/openbot-database");
const { StoredStateFailure } = await import("../src/backend/stored-state-effects");

const FAKE_CODEX = fakeCodexProgram({
  version: "0.178.0",
  models: [{ model: "gpt-5.5", displayName: "GPT-5.5" }],
  logPath,
  setup: `
const fs = require("node:fs");
const control = () => JSON.parse(fs.readFileSync(process.env.OPENBOT_FAKE_CODEX_CONTROL, "utf8"));
const sessions = process.env.CODEX_HOME + "/sessions";
const sessionPath = (threadId) => sessions + "/run-" + threadId + ".jsonl";
const historyPath = (threadId) => process.env.OPENBOT_FAKE_CODEX_CONTROL + "." + threadId;
const prefix = "p" + process.pid + "-";
const running = new Map();
const refused = new Set();
const sendDone = (threadId, turnId) => {
  const item = { type: "agentMessage", id: "message-" + turnId, text: "Done.", phase: "final_answer" };
  write({ method: "item/completed", params: { threadId, turnId, item } });
};
const endTurn = (turnId, status) => {
  const turn = running.get(turnId);
  if (!turn) return;
  running.delete(turnId);
  clearTimeout(turn.timer);
  log({ turnEnded: turnId, threadId: turn.threadId, status });
  if (status === "completed") sendDone(turn.threadId, turnId);
  write({ method: "turn/completed", params: { threadId: turn.threadId, turn: { id: turnId, status } } });
};`,
  cases: `    case "thread/start": return reply(message, { thread: { id: prefix + "thread-" + (++threads), turns: [] } });
    case "thread/backgroundTerminals/list": return reply(message, { data: [{ itemId: "command", processId: "2026" }] });
    case "thread/turns/list":
    case "thread/items/list": {
      const path = historyPath(params.threadId);
      const turns = fs.existsSync(path) ? JSON.parse(fs.readFileSync(path, "utf8")) : [];
      const data = message.method === "thread/turns/list" ? turns :
        (turns.find((turn) => turn.id === params.turnId)?.items ?? []).map((item) => ({ turnId: params.turnId, item }));
      return reply(message, { data, nextCursor: null });
    }
    case "thread/read": return reply(message, { thread: { id: params.threadId, path: sessionPath(params.threadId), turns: [] } });
    case "turn/steer": {
      const turn = running.get(params.expectedTurnId);
      if (turn) turn.steer = params.input;
      return reply(message, { turnId: params.expectedTurnId });
    }
    case "turn/start": {
      const { holdTurns, turnMs, startedFirst, clientTurnIds, refuseOnce, refuseAfterTool, failTurns, followUp, answered } = control();
      const turnId = clientTurnIds && params.clientUserMessageId ? params.clientUserMessageId : prefix + "turn-" + (++turns);
      if (clientTurnIds && [...running.values()].some((turn) => turn.threadId === params.threadId))
        return write({ id: message.id, error: { code: -32600, message: "The thread already has an active turn." } });
      const started = { method: "turn/started", params: { threadId: params.threadId, turn: { id: turnId } } };
      if (startedFirst) write(started);
      reply(message, { turn: { id: turnId, status: "inProgress", items: [] } });
      if (!startedFirst) write(started);
      if (refuseOnce && !refused.has(turnId)) {
        refused.add(turnId);
        const refuse = () => {
          if (refuseAfterTool) {
            const item = { type: "commandExecution", id: "command-" + turnId, command: "ls", cwd: "/", status: "completed", exitCode: 0, aggregatedOutput: "" };
            write({ method: "item/started", params: { threadId: params.threadId, turnId, item: { ...item, status: "inProgress", exitCode: null } } });
            write({ method: "item/completed", params: { threadId: params.threadId, turnId, item } });
          }
          const error = { message: typeof refuseOnce === "string" ? refuseOnce : "Item with encrypted_content was not issued to this caller." };
          write({ method: "error", params: { threadId: params.threadId, turnId, error, willRetry: false } });
          endTurn(turnId, "failed");
        };
        running.set(turnId, { threadId: params.threadId, timer: setTimeout(refuse, 200) });
        return;
      }
      if (failTurns) {
        const fail = () => {
          const error = { message: "You have reached your usage limit." };
          write({ method: "error", params: { threadId: params.threadId, turnId, error, willRetry: false } });
          endTurn(turnId, "failed");
        };
        running.set(turnId, { threadId: params.threadId, timer: setTimeout(fail, turnMs) });
        return;
      }
      const timer = holdTurns ? undefined : setTimeout(() => endTurn(turnId, "completed"), turnMs);
      running.set(turnId, { threadId: params.threadId, timer });
      if (answered) sendDone(params.threadId, turnId);
      if (followUp && params.rootTurnId) {
        const prompt = { type: "userMessage", id: "prompt-" + turnId, clientId: params.clientUserMessageId, content: params.input };
        const progress = { type: "agentMessage", id: "progress-" + turnId, text: "Checking the command.", phase: "commentary" };
        const reply = { type: "agentMessage", id: "reply-" + turnId, text: "Recovered reply.", phase: followUp === "completed" ? "final_answer" : "commentary" };
        fs.writeFileSync(historyPath(params.threadId), JSON.stringify([
          { id: turnId, rootTurnId: params.rootTurnId, status: followUp, items: [prompt, progress, reply] },
          { id: params.rootTurnId, status: "interrupted" }
        ]));
        write({ method: "item/completed", params: { threadId: params.threadId, turnId, item: progress } });
      } else if (followUp) {
        const threadId = params.threadId;
        const item = { type: "commandExecution", id: "command", source: "unifiedExecStartup", processId: "2026", command: "sleep 60", status: "inProgress" };
        const started = { type: "event_msg", payload: { type: "task_started", turn_id: turnId } };
        const poll = { type: "response_item", payload: { type: "function_call", call_id: "poll", name: "write_stdin", arguments: '{"session_id":2026}' } };
        const malformed = { type: "response_item", payload: { type: "function_call", call_id: "bad", name: "wait", arguments: "{" } };
        const tail = followUp === "completed" ? JSON.stringify(malformed) : '{"type":"response_item","payload":{"type":"function_call';
        fs.mkdirSync(sessions, { recursive: true });
        fs.writeFileSync(sessionPath(threadId), [JSON.stringify(started), JSON.stringify(poll), tail].join("\\n"));
        write({ method: "item/started", params: { threadId, turnId, item } });
        write({ method: "thread/tokenUsage/updated", params: { threadId, turnId } });
      }
      return;
    }
    case "turn/interrupt": {
      if (!running.has(params.turnId)) return write({ id: message.id, error: { code: -32600, message: "no active turn to interrupt" } });
      const steer = running.get(params.turnId).steer;
      if (steer && control().followUp === "completed") {
        const item = { type: "userMessage", id: "consumed-" + params.turnId, content: steer };
        write({ method: "item/completed", params: { ...params, item } });
      }
      reply(message, {});
      return endTurn(params.turnId, "interrupted");
    }`,
  onMessage: `log({ method: message.method ?? null, id: message.id ?? null, params: message.params ?? null });`,
});

type Database = InstanceType<typeof OpenBotDatabase>;
type Mailbox = InstanceType<typeof MailboxStore>;
type Store = InstanceType<typeof AgentStore>;
type Service = InstanceType<typeof AgentService>;

interface Instance {
  database: Database;
  store: Store;
  mailbox: Mailbox;
  agents: Service;
  errors: { code: string; agentId: string | null }[];
}

type ReportValue = string | number | boolean | null | ReportValue[] | { [key: string]: ReportValue };
type Details = { [key: string]: ReportValue };

interface CaseReport {
  name: string;
  passed: boolean;
  failure: string | null;
  details: Details;
}

const report: {
  cases: CaseReport[];
  codexStarts: number;
  errorEvents: { code: string; agentId: string | null }[];
  passed: boolean;
  error?: string;
} = { cases: [], codexStarts: 0, errorEvents: [], passed: false };

function requests(method: string) {
  return readJsonLines<unknown>(logPath)
    .filter((entry) => getString(entry, "method") === method)
    .map((entry) => getRecord(entry, "params"));
}

async function waitFor<T>(read: () => T | null | undefined | false, timeoutMs = SETTLE_MS): Promise<T | null> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = read();
    if (value) return value;
    if (Date.now() > deadline) return null;
    await new Promise((done) => setTimeout(done, 25));
  }
}

async function need<T>(label: string, read: () => T | null | undefined | false): Promise<T> {
  const value = await waitFor(read, 20_000);
  if (!value) throw new Error(`Timed out waiting for ${label}.`);
  return value;
}

async function control(value: {
  holdTurns: boolean;
  turnMs: number;
  startedFirst?: boolean;
  clientTurnIds?: boolean;
  refuseOnce?: boolean | string;
  refuseAfterTool?: boolean;
  failTurns?: boolean;
  followUp?: "completed" | "failed";
  answered?: boolean;
}): Promise<void> {
  await writeFile(controlPath, JSON.stringify(value));
}

async function start(): Promise<Instance> {
  const database = new OpenBotDatabase(userData);
  const store = new AgentStore(userData, home, database);
  const mailbox = new MailboxStore(userData, store.sharedRoot, store.database);
  const agents = new AgentService({
    store,
    mailbox,
    browser: idleAgentBrowser,
    preferredProvider: "codex",
    offProviders: AGENT_PROVIDERS.filter((provider) => provider !== "codex"),
    busyMessageMode: () => "queue",
  });
  const errors: Instance["errors"] = [];
  agents.on("event", (event) => {
    if (event.type === "error") errors.push({ code: event.code, agentId: event.agentId ?? null });
  });
  return { database, store, mailbox, agents, errors };
}

async function initialize(instance: Instance): Promise<string | null> {
  try {
    await runCauseEffect(instance.agents.initialize());
    return null;
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}

async function shutdown(instance: Instance): Promise<void> {
  await runCauseEffect(instance.agents.stop()).catch(() => {});
  report.errorEvents.push(...instance.errors);
  instance.database.close();
}

function status(mailbox: Mailbox, deliveryId: string): string {
  return mailbox.getDelivery(deliveryId)?.delivery.status ?? "missing";
}

const isTerminal = (value: string) => value === "completed" || value === "failed" || value === "interrupted";

type TurnRow = { status: string; completedAt: string | null };

function turnRow(database: Database, turnId: string): TurnRow | null {
  const row = database.connection
    .prepare("SELECT status, completed_at FROM projection_turns WHERE turn_id = ?")
    .get(turnId);
  if (!isRecord(row)) return null;
  return { status: getString(row, "status") ?? "missing", completedAt: getString(row, "completed_at") };
}

async function agentWithRunningTurn(
  instance: Instance,
  name: string,
): Promise<{ agentId: string; deliveryId: string; turnId: string }> {
  const agent = await runCauseEffect(
    instance.agents.createAgent({
      name,
      description: "Checks that a failed turn end frees the queue.",
      avatarSeed: name.toLowerCase().replaceAll(" ", "-"),
      avatarHue: null,
      initialMessage: "First message.",
    }),
  );
  const deliveryId = await need(
    `the first delivery of ${name}`,
    () => instance.agents.listQueue(agent.id).deliveries[0]?.id,
  );
  const turnId = await need(`the turn of ${name}`, () => {
    const delivery = instance.mailbox.getDelivery(deliveryId)?.delivery;
    return delivery?.status === "running" && delivery.turnId;
  });
  return { agentId: agent.id, deliveryId, turnId };
}

async function queueSecond(instance: Instance, agentId: string): Promise<string> {
  const receipt = await runCauseEffect(instance.agents.sendMessage({ agentId, text: "Second message." }));
  const deliveryId = receipt.deliveries[0]?.id;
  if (!deliveryId) throw new Error("The second message has no delivery.");
  const waiting = status(instance.mailbox, deliveryId);
  if (waiting !== "queued") throw new Error(`The second message did not wait: ${waiting}.`);
  return deliveryId;
}

async function runCase(name: string, body: (details: Details) => Promise<string | null>) {
  const details: Details = {};
  let failure: string | null;
  try {
    failure = await body(details);
  } catch (error) {
    failure = error instanceof Error ? error.message : String(error);
  }
  report.cases.push({ name, passed: failure === null, failure, details });
}

const injected = (label: string) => new Error(`Injected ${label} failure (#2214 check).`);

await writeFile(fakeCodex, FAKE_CODEX, { mode: 0o755 });
let current: Instance | null = null;

try {
  await control({ holdTurns: true, turnMs: 0, answered: true });
  const first = await start();
  current = first;
  const firstError = await initialize(first);
  if (firstError) throw new Error(`The first start failed: ${firstError}`);
  const orphans: { agentId: string; deliveryId: string; turnId: string; queuedId: string }[] = [];
  for (const index of [1, 2, 3]) {
    const running = await agentWithRunningTurn(first, `Recovery ${index}`);
    orphans.push({ ...running, queuedId: await queueSecond(first, running.agentId) });
  }
  const continuations = [];
  for (const followUp of ["completed", "failed"] as const) {
    await control({ holdTurns: true, turnMs: 0, followUp });
    const running = await agentWithRunningTurn(first, `Continuation ${followUp}`);
    const threadId = first.store.list().find((agent) => agent.id === running.agentId)?.threadId;
    if (!threadId) throw new Error("Missing Codex thread.");
    const queuedId = await queueSecond(first, running.agentId);
    await runCauseEffect(
      first.agents.steerQueuedMessage({
        agentId: running.agentId,
        deliveryId: queuedId,
        expectedTurnId: running.turnId,
      }),
    );
    await need("the live progress message", () =>
      first.database
        .readConversation(running.agentId, threadId)
        .messages.some((message) => message.text === "Checking the command."),
    );
    continuations.push({ ...running, queuedId, threadId, followUp });
  }
  await shutdown(first);
  current = null;

  await control({ holdTurns: false, turnMs: 100 });
  const second = await start();
  current = second;
  const { mailbox } = second;
  const markTerminal = mailbox.markTerminal;
  const orphanIds = new Set(orphans.map((orphan) => orphan.deliveryId));
  let recoveryFailedId: string | null = null;
  mailbox.markTerminal = (deliveryId, terminal, error = null) => {
    if (recoveryFailedId === null && orphanIds.has(deliveryId)) {
      recoveryFailedId = deliveryId;
      return Effect.fail(new StoredStateFailure({ cause: injected("boot recovery") }));
    }
    return markTerminal(deliveryId, terminal, error);
  };
  const secondError = await initialize(second);

  await runCase("a: boot recovery failure for one of three deliveries", async (details) => {
    details.initializeError = secondError;
    const others = () => orphans.filter((orphan) => orphan.deliveryId !== recoveryFailedId);
    await waitFor(
      () =>
        recoveryFailedId !== null &&
        others().every(
          (orphan) =>
            isTerminal(status(mailbox, orphan.deliveryId)) && status(mailbox, orphan.queuedId) === "completed",
        ),
    );
    details.recoveryFailedDelivery =
      recoveryFailedId === null ? null : orphans.findIndex((orphan) => orphan.deliveryId === recoveryFailedId) + 1;
    details.deliveries = orphans.map((orphan, index) => ({
      agent: index + 1,
      first: status(mailbox, orphan.deliveryId),
      second: status(mailbox, orphan.queuedId),
    }));
    const reported = second.errors.some((event) => event.code === "delivery_reconcile_failed");
    details.reconcileErrorReported = reported;
    if (recoveryFailedId === null) return "The recovery did not reach the orphaned deliveries.";
    for (const orphan of others()) {
      if (status(mailbox, orphan.deliveryId) !== "interrupted") return "An orphan that could settle stays open.";
      if (status(mailbox, orphan.queuedId) !== "completed") return "The drain did not run the next message.";
    }
    if (!reported) return "The recovery failure was not reported.";
    return null;
  });
  mailbox.markTerminal = markTerminal;

  for (const { agentId, deliveryId, turnId, queuedId, threadId, followUp } of continuations) {
    await runCase(`restart after a ${followUp} Codex continuation`, async (details) => {
      const readMessages = () => second.database.readConversation(agentId, threadId).messages;
      const reply = await waitFor(() => readMessages().find((message) => message.text === "Recovered reply."));
      const messages = readMessages();
      const starts = requests("turn/start").filter((params) => getString(params, "rootTurnId") === turnId);
      const updates = getArray(starts[0], "input").filter((part) => getString(part, "text") === "Second message.");
      const row = turnRow(second.database, turnId);
      details.updatesInContinuation = updates.length;
      details.turnRow = row;
      details.first = status(mailbox, deliveryId);
      details.second = status(mailbox, queuedId);
      details.deliveryTurns = [deliveryId, queuedId].map((id) => mailbox.getDelivery(id)?.delivery.turnId ?? null);
      details.replyTurn = reply?.turnId ?? null;
      details.rootTurn = turnId;
      details.visibleNotes = messages.filter((message) => message.text.includes("<openbot_steer>")).length;
      details.replies = messages.filter((message) => message.author === "assistant").map((message) => message.text);
      if (starts.length !== 1 || getString(starts[0], "clientUserMessageId") !== queuedId)
        return "The continuation lost the delivery ID.";
      if (updates.length !== (followUp === "completed" ? 0 : 1)) return "Codex did not read the update exactly once.";
      if (details.first !== followUp || details.second !== followUp) return "The messages lost the final turn status.";
      if (row?.status !== followUp || !row.completedAt) return "The stored turn lost its final status.";
      if (details.deliveryTurns.some((id) => id !== turnId)) return "OpenBot ran the messages again.";
      if (reply?.turnId !== turnId || reply.status !== followUp)
        return "The imported reply lost its original turn or status.";
      if (details.visibleNotes !== 0) return "The private command note is visible.";
      if (details.replies.join(" ") !== "Checking the command. Recovered reply.") return "The replies changed order.";
      if (messages.filter((message) => message.text === "Second message.").length !== 1)
        return "The update did not appear once.";
      return null;
    });
  }

  await runCase("c: a late write after the turn ended does not open the turn row", async (details) => {
    const { agentId, deliveryId, turnId } = await agentWithRunningTurn(second, "Late write");
    await need("the turn to end", () => status(mailbox, deliveryId) === "completed");
    const threadId = await need(
      "the thread",
      () => second.store.list().find((agent) => agent.id === agentId)?.threadId,
    );
    const ended = await need("the ended turn row", () => {
      const row = turnRow(second.database, turnId);
      return row?.completedAt ? row : null;
    });
    details.afterEnd = ended;
    second.database.persistConversationChanges({
      agentId,
      threadId,
      activeTurnId: turnId,
      changedMessages: [],
      eventType: "conversation.snapshot-updated",
      detail: {},
    });
    const afterLateChanges = turnRow(second.database, turnId);
    details.afterLateChanges = afterLateChanges;
    second.database.persistConversation(
      { ...second.database.readConversation(agentId, threadId), activeTurnId: turnId },
      "conversation.snapshot-updated",
    );
    const afterLateSnapshot = turnRow(second.database, turnId);
    details.afterLateSnapshot = afterLateSnapshot;
    second.database.persistConversation(
      { ...second.database.readConversation(agentId, threadId), activeTurnId: null },
      "conversation.snapshot-updated",
    );
    const reopened = (row: TurnRow | null) => !row || row.status !== ended.status || row.completedAt === null;
    if (reopened(afterLateChanges)) return "The changes write opened the ended turn again.";
    if (reopened(afterLateSnapshot)) return "The snapshot write opened the ended turn again.";
    return null;
  });

  const completionFailure = async (
    details: Details,
    name: string,
    arm: (target: { agentId: string; deliveryId: string; turnId: string }) => () => void,
  ) => {
    await control({ holdTurns: false, turnMs: 1_500 });
    const target = await agentWithRunningTurn(second, name);
    const queuedId = await queueSecond(second, target.agentId);
    const disarm = arm(target);
    try {
      await waitFor(() => isTerminal(status(mailbox, target.deliveryId)) && status(mailbox, queuedId) === "completed");
    } finally {
      disarm();
    }
    const first = status(mailbox, target.deliveryId);
    const next = status(mailbox, queuedId);
    const reported = second.errors.some(
      (event) => event.code === "turn_completion_failed" && event.agentId === target.agentId,
    );
    details.first = first;
    details.second = next;
    details.turnRow = turnRow(second.database, target.turnId);
    details.completionErrorReported = reported;
    if (!isTerminal(first)) return "The first delivery stays open after its turn ended.";
    if (next !== "completed") return "The next queued message did not run.";
    if (!reported) return "The completion failure was not reported.";
    return null;
  };

  await runCase("b1: a defect in the turn end", (details) =>
    completionFailure(details, "Completion defect", (target) => {
      const findDeliveriesByTurn = mailbox.findDeliveriesByTurn.bind(mailbox);
      let armed = true;
      mailbox.findDeliveriesByTurn = (agentId, turnId) => {
        if (
          armed &&
          agentId === target.agentId &&
          turnId === target.turnId &&
          second.agents.earliestRunningTurnStartedAt() === null
        ) {
          armed = false;
          throw injected("turn completion");
        }
        return findDeliveriesByTurn(agentId, turnId);
      };
      return () => {
        mailbox.findDeliveriesByTurn = findDeliveriesByTurn;
      };
    }),
  );

  await runCase("b2: a stored-state failure in the turn end", (details) =>
    completionFailure(details, "Completion store failure", (target) => {
      let armed = true;
      mailbox.markTerminal = (deliveryId, terminal, error = null) => {
        if (armed && deliveryId === target.deliveryId) {
          armed = false;
          return Effect.fail(new StoredStateFailure({ cause: injected("turn completion") }));
        }
        return markTerminal(deliveryId, terminal, error);
      };
      return () => {
        mailbox.markTerminal = markTerminal;
      };
    }),
  );

  await runCase("d: Stop on a delivery that stays running after its turn ended", async (details) => {
    await control({ holdTurns: false, turnMs: 1_000 });
    const target = await agentWithRunningTurn(second, "Orphan stop");
    const queuedId = await queueSecond(second, target.agentId);
    mailbox.markTerminal = (deliveryId, terminal, error = null) =>
      deliveryId === target.deliveryId
        ? Effect.fail(new StoredStateFailure({ cause: injected("turn completion") }))
        : markTerminal(deliveryId, terminal, error);
    try {
      await need("the turn end to fail", () =>
        second.errors.some((event) => event.code === "turn_completion_failed" && event.agentId === target.agentId),
      );
    } finally {
      mailbox.markTerminal = markTerminal;
    }
    details.beforeStop = { first: status(mailbox, target.deliveryId), second: status(mailbox, queuedId) };
    if (status(mailbox, target.deliveryId) !== "running")
      return "The injected failure did not leave the delivery running.";
    await runCauseEffect(second.agents.interrupt(target.agentId, target.turnId));
    if (status(mailbox, target.deliveryId) !== "interrupted") return "Stop left the end to a later try.";
    await waitFor(() => isTerminal(status(mailbox, target.deliveryId)) && status(mailbox, queuedId) === "completed");
    details.afterStop = { first: status(mailbox, target.deliveryId), second: status(mailbox, queuedId) };
    details.turnRow = turnRow(second.database, target.turnId);
    if (status(mailbox, target.deliveryId) !== "interrupted") return "Stop did not end the running delivery.";
    if (status(mailbox, queuedId) !== "completed") return "The next queued message did not run after Stop.";
    return null;
  });

  const unsavedRoutineEnd = async (details: Details, refused: "message" | "turn") => {
    await control({ holdTurns: false, turnMs: 1_000 });
    const { agentId, deliveryId } = await agentWithRunningTurn(second, `Routine ${refused} end`);
    await need("the first chat turn to end", () => status(mailbox, deliveryId) === "completed");
    const routine = second.agents.createRoutine({
      agentId,
      name: "Daily checklist",
      instruction: "Do the daily checklist.",
      active: true,
      timezone: "UTC",
      schedule: { kind: "daily", time: "09:00" },
      missedPolicy: "skip",
    });
    const runs = () => second.agents.listRoutineRuns({ agentId, routineId: routine.id }, true);
    const makeDue = () => {
      second.database.connection
        .prepare("UPDATE projection_routine_triggers SET next_run_at = ? WHERE routine_id = ?")
        .run(new Date(Date.now() - 1_000).toISOString(), routine.id);
      second.agents.armRoutines();
    };
    let refusedSaves = 0;
    const persistConversationChanges = second.database.persistConversationChanges.bind(second.database);
    second.database.persistConversationChanges = (input) => {
      if (refused === "turn" && refusedSaves === 1 && input.eventType === "turn.completed") {
        refusedSaves += 1;
        throw injected("routine turn end");
      }
      return persistConversationChanges(input);
    };
    const completions: string[] = [];
    const onEvent = (event: AgentEvent) => {
      if (event.type === "thread-turn-completed" && event.turn.agentId === agentId)
        completions.push(event.turn.origin ?? "unknown");
    };
    second.agents.on("event", onEvent);
    mailbox.markTerminal = (id, terminal, error = null) => {
      if (
        refusedSaves < (refused === "message" ? 3 : 1) &&
        mailbox.getDelivery(id)?.delivery.sender.kind === "routine"
      ) {
        refusedSaves += 1;
        return Effect.fail(new StoredStateFailure({ cause: injected("routine end") }));
      }
      return markTerminal(id, terminal, error);
    };
    const reportedErrors = () =>
      second.errors.filter((event) => event.code === "turn_completion_failed" && event.agentId === agentId).length;
    try {
      makeDue();
      await need("the save after the turn end to fail", () => refusedSaves >= 2);
      details.turnEndsWhileUnsaved = completions.length;
      const errorsBeforeRetry = reportedErrors();
      await waitFor(() => runs()[0]?.status === "interrupted" && completions.length > 0);
      details.completions = completions.length;
      details.refusedSaves = refusedSaves;
      details.statusAfterRetry = runs()[0]?.status ?? null;
      details.errorsFromRetries = reportedErrors() - errorsBeforeRetry;
      const messageId = runs()[0]?.deliveryId;
      const threadId = second.agents.listTasks(agentId).tasks[0]?.threadId;
      details.savedMessage =
        (threadId &&
          second.database.readConversation(agentId, threadId).messages.find((message) => message.id === messageId)
            ?.delivery?.status) ||
        null;
    } finally {
      mailbox.markTerminal = markTerminal;
      second.database.persistConversationChanges = persistConversationChanges;
      second.agents.off("event", onEvent);
    }
    makeDue();
    await waitFor(() => runs()[0]?.status === "succeeded" || runs()[0]?.status === "cancelled");
    details.nextRun = runs()[0]?.status ?? null;
    if (details.statusAfterRetry !== "interrupted") return "The run stays running after the save works again.";
    if (completions.join() !== "routine") return "The end of the run was not announced one time as a routine run.";
    if (details.savedMessage !== "interrupted") return "The saved message of the run did not end.";
    if (details.errorsFromRetries !== 0) return "A later try reported the same error again.";
    if (details.nextRun !== "succeeded") return "The next run of the routine did not start.";
    return null;
  };
  await runCase("a routine run whose message end cannot be saved for some time", (details) =>
    unsavedRoutineEnd(details, "message"),
  );
  await runCase("a routine run whose turn end cannot be saved for some time", (details) =>
    unsavedRoutineEnd(details, "turn"),
  );

  await runCase("a chat turn whose end cannot be saved while the next message starts", async (details) => {
    await control({ holdTurns: false, turnMs: 1_000 });
    const target = await agentWithRunningTurn(second, "Chat turn end");
    const queuedId = await queueSecond(second, target.agentId);
    const persistConversationChanges = second.database.persistConversationChanges.bind(second.database);
    let messageRefused = false;
    let turnRefused = false;
    mailbox.markTerminal = (deliveryId, terminal, error = null) => {
      if (!messageRefused && deliveryId === target.deliveryId) {
        messageRefused = true;
        return Effect.fail(new StoredStateFailure({ cause: injected("chat message end") }));
      }
      return markTerminal(deliveryId, terminal, error);
    };
    second.database.persistConversationChanges = (input) => {
      if (messageRefused && !turnRefused && input.eventType === "turn.completed") {
        turnRefused = true;
        throw injected("chat turn end");
      }
      return persistConversationChanges(input);
    };
    const completions: string[] = [];
    const onEvent = (event: AgentEvent) => {
      if (event.type === "turn-completed" && event.turnId === target.turnId)
        completions.push(event.origin ?? "unknown");
    };
    second.agents.on("event", onEvent);
    try {
      await waitFor(() => completions.length > 0 && status(mailbox, queuedId) === "completed");
    } finally {
      mailbox.markTerminal = markTerminal;
      second.database.persistConversationChanges = persistConversationChanges;
      second.agents.off("event", onEvent);
    }
    details.turnRefused = turnRefused;
    details.completions = completions;
    details.first = status(mailbox, target.deliveryId);
    details.second = status(mailbox, queuedId);
    details.turnRow = turnRow(second.database, target.turnId);
    if (!turnRefused) return "The turn end did not reach the injected failure.";
    if (completions.join() !== "user") return "The end of the turn was not announced one time.";
    if (details.first !== "interrupted") return "The first message did not end.";
    if (details.second !== "completed") return "The next queued message did not run.";
    return null;
  });

  await runCase("e: Stop while the turn end runs", async (details) => {
    await control({ holdTurns: false, turnMs: 1_000, startedFirst: true });
    const target = await agentWithRunningTurn(second, "Stop during end");
    const queuedId = await queueSecond(second, target.agentId);
    const markRunning = mailbox.markRunning;
    let release = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let secondTurnId: string | null = null;
    mailbox.markRunning = (deliveryId, turnId) => {
      if (deliveryId !== queuedId) return markRunning(deliveryId, turnId);
      secondTurnId = turnId;
      return markRunning(deliveryId, turnId).pipe(Effect.andThen(Effect.promise(() => gate)));
    };
    const completions: string[] = [];
    const onEvent = (event: AgentEvent) => {
      if (event.type === "turn-completed" && event.agentId === target.agentId) completions.push(event.turnId);
    };
    second.agents.on("event", onEvent);
    try {
      const turnId = await need("the second turn", () => secondTurnId);
      await need("the end of the second turn", () => second.agents.earliestRunningTurnStartedAt() === null);
      details.stop = await runCauseEffect(second.agents.interrupt(target.agentId, turnId)).then(
        () => "sent",
        (error: unknown) => (error instanceof Error ? error.message : String(error)),
      );
      release();
      await waitFor(() => isTerminal(status(mailbox, queuedId)) && completions.includes(turnId));
      details.turnRow = turnRow(second.database, turnId);
    } finally {
      release();
      mailbox.markRunning = markRunning;
      second.agents.off("event", onEvent);
    }
    details.first = status(mailbox, target.deliveryId);
    details.second = status(mailbox, queuedId);
    details.completions = completions;
    if (status(mailbox, queuedId) !== "completed") return "Stop settled a turn that completed.";
    if (completions.filter((turnId) => turnId === secondTurnId).length !== 1) return "The turn did not end once.";
    return null;
  });

  await runCase("f: a turn end that fails after its deliveries settled closes the stored turn", async (details) => {
    await control({ holdTurns: false, turnMs: 1_000 });
    const target = await agentWithRunningTurn(second, "Late end failure");
    const queuedId = await queueSecond(second, target.agentId);
    const updatePreview = second.store.updatePreview;
    let armed = true;
    second.store.updatePreview = (id, preview) => {
      if (armed && id === target.agentId) {
        armed = false;
        return Effect.fail(new StoredStateFailure({ cause: injected("preview") }));
      }
      return updatePreview(id, preview);
    };
    try {
      await waitFor(() => isTerminal(status(mailbox, target.deliveryId)) && status(mailbox, queuedId) === "completed");
    } finally {
      second.store.updatePreview = updatePreview;
    }
    const row = turnRow(second.database, target.turnId);
    details.first = status(mailbox, target.deliveryId);
    details.second = status(mailbox, queuedId);
    details.turnRow = row;
    details.previewFailed = !armed;
    if (armed) return "The turn end did not reach the injected failure.";
    if (status(mailbox, target.deliveryId) !== "completed") return "The first delivery did not complete.";
    if (status(mailbox, queuedId) !== "completed") return "The next queued message did not run.";
    if (!row?.completedAt || row.status === "running") return "The stored turn stays running.";
    return null;
  });

  await runCase("g: a delivery that runs again under the same turn id runs to its end", async (details) => {
    await control({ holdTurns: false, turnMs: 1_000, clientTurnIds: true, refuseOnce: true });
    const agent = await runCauseEffect(
      second.agents.createAgent({
        name: "Same turn id",
        description: "Checks that a retried delivery is not taken for its first, ended turn.",
        avatarSeed: "same-turn-id",
        avatarHue: null,
        initialMessage: "First message.",
      }),
    );
    const deliveryId = await need("the first delivery", () => second.agents.listQueue(agent.id).deliveries[0]?.id);
    await waitFor(() => isTerminal(status(mailbox, deliveryId)));
    const nextId = (await runCauseEffect(second.agents.sendMessage({ agentId: agent.id, text: "Next message." })))
      .deliveries[0]?.id;
    if (!nextId) return "The next message has no delivery.";
    await waitFor(() => isTerminal(status(mailbox, nextId)));
    const starts = requests("turn/start").filter(
      (params) => getString(params, "clientUserMessageId") === deliveryId,
    ).length;
    details.turnStarts = starts;
    details.first = status(mailbox, deliveryId);
    details.next = status(mailbox, nextId);
    const row = turnRow(second.database, deliveryId);
    details.turnRow = row;
    if (starts !== 2) return "The refused delivery did not run again under the same turn id.";
    if (status(mailbox, deliveryId) !== "completed") return "The second run of the delivery did not complete.";
    if (status(mailbox, nextId) !== "completed") return "The next message did not run.";
    if (row?.status !== "completed") return "The stored turn of the second run did not complete.";
    return null;
  });

  const askTeammate = async (name: string) => {
    await control({ holdTurns: false, turnMs: 100 });
    const asker = await runCauseEffect(
      second.agents.createAgent({
        name: `${name} asker`,
        description: "Asks a teammate whose Codex history has a tool output with no tool call.",
        avatarSeed: `${name}-asker`.toLowerCase().replaceAll(" ", "-"),
        avatarHue: null,
        initialMessage: "First message.",
      }),
    );
    await need("the first delivery of the asker", () => {
      const id = second.agents.listQueue(asker.id).deliveries[0]?.id;
      return id && isTerminal(status(mailbox, id)) ? id : null;
    });
    await control({ holdTurns: false, turnMs: 1_500 });
    const teammate = await agentWithRunningTurn(second, `${name} teammate`);
    return { askerId: asker.id, teammateId: teammate.agentId };
  };
  const sendRequest = async (askerId: string, teammateId: string) => {
    const receipt = await runCauseEffect(
      mailbox.enqueue({
        sender: { kind: "agent", agentId: askerId },
        recipientAgentIds: [teammateId],
        text: "Please check this.",
        expectsReply: true,
      }),
    );
    const requestId = receipt.deliveries.find((delivery) => delivery.recipientAgentId === teammateId)?.id;
    if (!requestId) throw new Error("The request has no delivery.");
    return requestId;
  };

  await runCase("i: a failed request from another agent closes its turn row", async (details) => {
    const { askerId, teammateId } = await askTeammate("Failed request");
    await control({ holdTurns: false, turnMs: 200, failTurns: true });
    const requestId = await sendRequest(askerId, teammateId);
    await waitFor(() => status(mailbox, requestId) === "failed");
    const turnId = mailbox.getDelivery(requestId)?.delivery.turnId ?? null;
    const closedRow = (id: string) => {
      const row = turnRow(second.database, id);
      return row?.completedAt ? row : null;
    };
    const row = turnId ? ((await waitFor(() => closedRow(turnId))) ?? turnRow(second.database, turnId)) : null;
    details.request = status(mailbox, requestId);
    details.turnRow = row;
    if (status(mailbox, requestId) !== "failed") return "The request did not fail.";
    if (!turnId) return "The failed request has no turn.";
    if (row?.status !== "failed") return "The stored turn of the failed request is not closed as failed.";
    return null;
  });

  const unmatchedToolOutput = "No tool call found for custom tool call output with call_id call_e2e_unmatched.";
  const turnStartThreads = (deliveryId: string) =>
    requests("turn/start")
      .filter((params) => getString(params, "clientUserMessageId") === deliveryId)
      .map((params) => getString(params, "threadId") ?? "missing");

  await runCase("k: a teammate request that Codex refuses for an unmatched tool output runs again", async (details) => {
    const { askerId, teammateId } = await askTeammate("Unmatched retry");
    await control({ holdTurns: false, turnMs: 200, clientTurnIds: true, refuseOnce: unmatchedToolOutput });
    const requestId = await sendRequest(askerId, teammateId);
    await waitFor(() => isTerminal(status(mailbox, requestId)), 20_000);
    const threads = turnStartThreads(requestId);
    details.request = status(mailbox, requestId);
    details.turnStartThreads = threads;
    if (threads.length !== 2) return "The refused request did not run again.";
    if (threads[0] === threads[1]) return "The request ran again in the refused Codex session.";
    if (status(mailbox, requestId) !== "completed") return "The second run of the request did not complete.";
    return null;
  });

  await runCase(
    "l: a refusal after tool work shows a plain message and the next message gets a new session",
    async (details) => {
      const { askerId, teammateId } = await askTeammate("Unmatched after tool");
      await control({
        holdTurns: false,
        turnMs: 200,
        clientTurnIds: true,
        refuseOnce: unmatchedToolOutput,
        refuseAfterTool: true,
      });
      const requestId = await sendRequest(askerId, teammateId);
      await waitFor(() => isTerminal(status(mailbox, requestId)), 20_000);
      const error = mailbox.getDelivery(requestId)?.delivery.error ?? null;
      details.request = status(mailbox, requestId);
      details.error = error;
      await control({ holdTurns: false, turnMs: 100, clientTurnIds: true });
      const nextId = (await runCauseEffect(second.agents.sendMessage({ agentId: teammateId, text: "Try again." })))
        .deliveries[0]?.id;
      if (!nextId) return "The next message has no delivery.";
      await waitFor(() => isTerminal(status(mailbox, nextId)), 20_000);
      const failedThreads = turnStartThreads(requestId);
      const nextThreads = turnStartThreads(nextId);
      details.next = status(mailbox, nextId);
      details.failedThreads = failedThreads;
      details.nextThreads = nextThreads;
      if (status(mailbox, requestId) !== "failed") return "The request did not fail after the tool work.";
      if (failedThreads.length !== 1) return "The request ran again after the tool work.";
      if (error !== sourceText("error.provider.codexHistoryStepIncomplete"))
        return "The failed request does not have the plain message.";
      if (status(mailbox, nextId) !== "completed") return "The next message did not complete.";
      if (nextThreads[0] === failedThreads[0]) return "The next message used the refused Codex session.";
      return null;
    },
  );
  await control({ holdTurns: false, turnMs: 100 });

  await runCase("j: a start that no turn holds after an interrupt frees the queue", async (details) => {
    await control({ holdTurns: true, turnMs: 0 });
    const target = await agentWithRunningTurn(second, "Unstarted after stop");
    const stuckId = await queueSecond(second, target.agentId);
    const markRunning = mailbox.markRunning;
    let stuckTurnId: string | null = null;
    mailbox.markRunning = (deliveryId, turnId) => {
      if (deliveryId !== stuckId) return markRunning(deliveryId, turnId);
      stuckTurnId = turnId;
      return Effect.fail(new StoredStateFailure({ cause: injected("start record") }));
    };
    try {
      await runCauseEffect(second.agents.interrupt(target.agentId, target.turnId));
      const turnId = await need("the turn of the stuck message", () => stuckTurnId);
      await runCauseEffect(second.agents.interrupt(target.agentId, turnId));
      await need("the end of the stuck message's turn", () => turnRow(second.database, turnId)?.completedAt);
    } finally {
      mailbox.markRunning = markRunning;
    }
    await new Promise((done) => setTimeout(done, SETTLE_MS));
    details.beforeGrace = status(mailbox, stuckId);
    if (details.beforeGrace !== "starting") return "The interrupted start did not stay unstarted.";
    await control({ holdTurns: false, turnMs: 100 });
    await waitFor(() => isTerminal(status(mailbox, stuckId)), STALLED_START_MS);
    details.afterGrace = status(mailbox, stuckId);
    if (details.afterGrace !== "interrupted") return "The unstarted message still holds the queue.";
    details.afterGraceError = mailbox.getDelivery(stuckId)?.delivery.error ?? null;
    if (details.afterGraceError !== null) return "A message whose turn ran is shown as not started.";
    const nextId = (await runCauseEffect(second.agents.sendMessage({ agentId: target.agentId, text: "Third." })))
      .deliveries[0]?.id;
    if (!nextId) return "The next message has no delivery.";
    await waitFor(() => status(mailbox, nextId) === "completed");
    details.next = status(mailbox, nextId);
    if (details.next !== "completed") return "The next message did not run.";
    return null;
  });

  await runCase("h: restart interrupts orphaned agent, task and channel turns", async (details) => {
    const agent = second.store.list()[0];
    if (!agent?.threadId) return "The first agent has no thread after the restart.";
    const taskThreadId = new AgentThreadStore(second.database).create({
      agentId: agent.id,
      origin: "user",
      title: "Stale turn task",
      titleSource: "auto",
    }).threadId;
    const channels = second.agents.channels.store;
    const channelId = `channel-${randomUUID()}`;
    channels.commit(randomUUID(), {
      channel: channels.create(channelId, {
        name: "stale-turns",
        title: "Stale turns",
        instructions: "",
        members: [{ agentId: agent.id }],
        leadAgentId: agent.id,
      }),
      messages: [],
      tasks: [],
      assignments: [],
    });
    const channelThreadId = channels.context(channelId, agent.id).threadId;
    const staleTurns = {
      agent: { threadId: agent.threadId, turnId: "stale-turn-of-a-dead-run" },
      task: { threadId: taskThreadId, turnId: "stale-task-turn-of-a-dead-run" },
      channel: { threadId: channelThreadId, turnId: "stale-channel-turn-of-a-dead-run" },
    };
    const started = Date.now();
    const addTurn = second.database.connection.prepare(
      "INSERT INTO projection_turns (thread_id, turn_id, started_at, status, last_event_sequence, provider_session_id, completed_at) VALUES (?, ?, ?, 'running', 0, NULL, NULL)",
    );
    for (const { threadId, turnId } of Object.values(staleTurns)) {
      addTurn.run(threadId, turnId, new Date(started).toISOString());
      const inserted = turnRow(second.database, turnId);
      if (inserted?.status !== "running" || inserted.completedAt)
        return "The fixture must start with an incomplete turn.";
    }
    await shutdown(second);
    current = null;
    const rebooted = await start();
    current = rebooted;
    const failure = await initialize(rebooted);
    details.initializeError = failure;
    if (failure) return "The host could not open the database.";
    const observations: Record<string, ReturnType<typeof turnRow>> = {};
    for (const [name, { turnId }] of Object.entries(staleTurns)) {
      observations[name] = turnRow(rebooted.database, turnId);
    }
    details.turnRows = observations;
    const invalid = Object.entries(observations)
      .filter(([, row]) => row?.status !== "interrupted" || !row.completedAt)
      .map(([name]) => name);
    if (invalid.length) return `The following turns have no interruption record: ${invalid.join(", ")}`;
    return null;
  });

  await runCase("m: a group-chat message that boot recovery could not settle frees its lane", async (details) => {
    const before = current;
    if (!before) return "No instance runs.";
    await control({ holdTurns: false, turnMs: 100 });
    const agent = await runCauseEffect(
      before.agents.createAgent({
        name: "Group lane",
        description: "Checks that a group-chat lane recovers after a restart.",
        avatarSeed: "group-lane",
        avatarHue: null,
        initialMessage: "First message.",
      }),
    );
    await need("the first turn to end", () =>
      before.agents.listQueue(agent.id).deliveries.every((delivery) => isTerminal(delivery.status)),
    );
    await control({ holdTurns: true, turnMs: 0 });
    const channelId = randomUUID();
    const lane = channelLane(channelId);
    const actor = { id: "local", name: "Alex" };
    const send = (instance: Instance, text: string) =>
      runCauseEffect(
        instance.agents.channels.command(
          {
            type: "send",
            operationId: randomUUID(),
            channelId,
            text,
            recipientAgentId: agent.id,
            replyToMessageId: null,
            attachmentDraftIds: [],
          },
          actor,
        ),
      );
    await runCauseEffect(
      before.agents.channels.command(
        {
          type: "save",
          operationId: randomUUID(),
          channelId,
          draft: {
            name: "group-lane",
            title: "",
            instructions: "Finish the assigned work.",
            members: [{ agentId: agent.id }],
            leadAgentId: agent.id,
          },
        },
        actor,
      ),
    );
    await send(before, "First group-chat request.");
    const laneDeliveries = (instance: Instance) =>
      instance.mailbox
        .unresolvedDeliveries()
        .filter(
          ({ delivery }) =>
            delivery.recipientAgentId === agent.id && instance.mailbox.laneIdForDelivery(delivery.id) === lane,
        )
        .map(({ delivery }) => delivery);
    const orphanId = await need(
      "the running group-chat delivery",
      () => laneDeliveries(before).find((delivery) => delivery.status === "running")?.id,
    );
    await shutdown(before);
    current = null;

    await control({ holdTurns: false, turnMs: 100 });
    const after = await start();
    current = after;
    const markTerminal = after.mailbox.markTerminal;
    let bootFailures = 0;
    after.mailbox.markTerminal = (deliveryId, terminal, error = null) => {
      if (deliveryId === orphanId && bootFailures === 0) {
        bootFailures += 1;
        return Effect.fail(new StoredStateFailure({ cause: injected("group-chat boot recovery") }));
      }
      return markTerminal(deliveryId, terminal, error);
    };
    details.initializeError = await initialize(after);
    const bootFailed = await waitFor(
      () => bootFailures > 0 && after.errors.some((event) => event.code === "delivery_reconcile_failed"),
    );
    const afterBoot = status(after.mailbox, orphanId);
    details.bootRecoveryFailed = bootFailed === true;
    details.orphanAfterBoot = afterBoot;
    if (bootFailed !== true) return "The boot recovery failure was not injected.";
    after.mailbox.markTerminal = markTerminal;
    if (isTerminal(afterBoot)) return "The boot recovery settled the orphan despite the failure.";

    await send(after, "Second group-chat request.");
    const nextId = await waitFor(() => laneDeliveries(after).find((delivery) => delivery.id !== orphanId)?.id);
    const orphan = await waitFor(() => isTerminal(status(after.mailbox, orphanId)) && status(after.mailbox, orphanId));
    const next = nextId ? await waitFor(() => status(after.mailbox, nextId) === "completed") : null;
    details.orphan = status(after.mailbox, orphanId);
    details.next = nextId ? status(after.mailbox, nextId) : null;
    if (!orphan) return "The group-chat orphan still holds its lane.";
    if (!nextId || !next) return "The next group-chat request did not run.";
    return null;
  });

  const lostRoutineEnd = async (details: Details, refused: "message" | "chat") => {
    const live = current;
    if (!live) return "No instance runs.";
    const { agents, database, errors, mailbox } = live;
    await control({ holdTurns: false, turnMs: 100 });
    const agent = await agentWithRunningTurn(live, `Lost ${refused} end`);
    const { agentId } = agent;
    await need("the first chat turn to end", () => status(mailbox, agent.deliveryId) === "completed");
    const routineId = agents.createRoutine({
      agentId,
      name: "Lost checklist",
      instruction: "Do the daily checklist.",
      active: true,
      timezone: "UTC",
      schedule: { kind: "daily", time: "09:00" },
    }).id;
    const run = async () => {
      const { id } = await runCauseEffect(agents.testRoutine({ agentId, routineId }));
      return () => agents.listRoutineRuns({ agentId, routineId }, true).find((entry) => entry.id === id);
    };
    await control({ holdTurns: true, turnMs: 0 });
    const lostRun = await run();
    const turnId = await need("the turn of the routine run", () => {
      const deliveryId = lostRun()?.deliveryId;
      const delivery = deliveryId ? mailbox.getDelivery(deliveryId)?.delivery : null;
      return delivery?.status === "running" && delivery.turnId;
    });
    const codexPid = Number(/^p(\d+)-/.exec(turnId)?.[1]);
    const session = getString(requests("turn/start").at(-1), "threadId");
    if (!codexPid || !session) return "The Codex process of the run is unknown.";
    await writeFile(`${controlPath}.${session}`, JSON.stringify([{ id: turnId, status: "completed" }]));
    await control({ holdTurns: false, turnMs: 100 });
    let refusedSaves = 0;
    const markTerminal = mailbox.markTerminal;
    const persistConversationChanges = database.persistConversationChanges.bind(database);
    mailbox.markTerminal = (id, terminal, error = null) => {
      if (refused === "message" && refusedSaves < 2 && mailbox.getDelivery(id)?.delivery.turnId === turnId) {
        refusedSaves += 1;
        return Effect.fail(new StoredStateFailure({ cause: injected("lost routine message") }));
      }
      return markTerminal(id, terminal, error);
    };
    database.persistConversationChanges = (input) => {
      if (
        refused === "chat" &&
        refusedSaves < 2 &&
        input.agentId === agentId &&
        input.eventType === "turn.reconciled-after-restart"
      ) {
        refusedSaves += 1;
        throw injected("lost routine chat");
      }
      return persistConversationChanges(input);
    };
    const thread = () => agents.listTasks(agentId).tasks.find((task) => task.routineId === routineId);
    try {
      process.kill(codexPid, "SIGKILL");
      await waitFor(() => lostRun()?.status === "succeeded" && !thread()?.activeTurnId, 20_000);
    } finally {
      mailbox.markTerminal = markTerminal;
      database.persistConversationChanges = persistConversationChanges;
    }
    details.refusedSaves = refusedSaves;
    details.lostRun = lostRun()?.status ?? null;
    details.activeTurn = thread()?.activeTurnId ?? null;
    details.reportedErrors = errors.filter(
      (event) => event.code === "delivery_reconcile_failed" && event.agentId === agentId,
    ).length;
    if (refusedSaves !== 2) return "The recovery was not tried again after a failed save.";
    if (details.lostRun !== "succeeded") return "The routine run did not get the end that Codex saved.";
    if (details.activeTurn !== null) return "The side thread still shows the lost turn.";
    if (details.reportedErrors !== 1) return "The failed recovery was not reported exactly once.";
    const nextRun = await run();
    await waitFor(() => nextRun()?.status === "succeeded");
    details.nextRun = nextRun()?.status ?? null;
    return details.nextRun === "succeeded" ? null : "The next run of the routine did not finish.";
  };
  await runCase("a routine run that Codex left, whose message end cannot be saved at first", (details) =>
    lostRoutineEnd(details, "message"),
  );
  await runCase("a routine run that Codex left, whose chat end cannot be saved at first", (details) =>
    lostRoutineEnd(details, "chat"),
  );

  report.passed = report.cases.length === 21 && report.cases.every((entry) => entry.passed);
  if (!report.passed) process.exitCode = 1;
} catch (error) {
  report.error = error instanceof Error ? (error.stack ?? error.message) : String(error);
  process.exitCode = 1;
} finally {
  if (current) await shutdown(current);
  report.codexStarts = requests("initialize").length;
  mkdirSync(OUT, { recursive: true });
  writeFileSync(join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
  await rm(root, { recursive: true, force: true });
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
}
