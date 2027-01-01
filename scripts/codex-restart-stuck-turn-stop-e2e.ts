import { mkdirSync, writeFileSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { AGENT_PROVIDERS } from "@openbot/contracts/ipc";
import { sourceText } from "@openbot/i18n/source";
import { getRecord, getString, isRecord } from "../src/backend/protocol";
import { readJsonLines } from "./complete-lines";
import { fakeCodexProgram } from "./provider-fakes/codex-app-server";
import { idleAgentBrowser as browser } from "./provider-fakes/host";

const OUT = resolve(import.meta.dirname, "../.openbot-build/codex-restart-stuck-turn-stop-e2e");
const root = await mkdtemp(join(tmpdir(), "openbot-codex-restart-stop-"));
const userData = join(root, "user-data");
const home = join(root, "home");
const logPath = join(root, "protocol.jsonl");
const controlPath = join(root, "control.json");
const fakeCodex = join(root, "codex");
const WAIT_MS = 20_000;
const STUCK_MS = 3_000;

process.env.HOME = home;
process.env.CODEX_HOME = join(home, ".codex");
process.env.OPENBOT_CODEX_PATH = fakeCodex;
process.env.OPENBOT_FAKE_CODEX_CONTROL = controlPath;
mkdirSync(home, { recursive: true });

const { AgentService } = await import("../src/backend/agent-service");
const { AgentStore } = await import("../src/backend/agent-store");
const { runCauseEffect } = await import("../src/backend/effect-boundary");
const { MailboxStore } = await import("../src/backend/mailbox-store");
const { OpenBotDatabase } = await import("../src/backend/openbot-database");

const FAKE_CODEX = fakeCodexProgram({
  models: [{ model: "gpt-5.5", displayName: "GPT-5.5" }],
  logPath,
  setup: `const fs = require("node:fs");
const control = () => JSON.parse(fs.readFileSync(process.env.OPENBOT_FAKE_CODEX_CONTROL, "utf8"));
const prefix = "p" + process.pid + "-";
const running = new Map();
const loaded = new Set();
const replaced = new Map();
const announced = new Set();
const endTurn = (turnId, status) => {
  const turn = running.get(turnId);
  if (!turn) return;
  running.delete(turnId);
  clearTimeout(turn.timer);
  log({ turnEnded: turnId, threadId: turn.threadId, status });
  if (status === "completed") return finish(turn.threadId, turnId);
  write({ method: "turn/completed", params: { threadId: turn.threadId, turn: { id: turnId, status } } });
};`,
  cases: `    case "thread/start": {
      const id = prefix + "thread-" + (++threads);
      loaded.add(id);
      return reply(message, { thread: { id, turns: [] } });
    }
    case "thread/resume":
      loaded.add(params.threadId);
      return reply(message, { thread: { id: params.threadId, turns: [] } });
    case "turn/start": {
      const { holdTurns } = control();
      const turnId = prefix + "turn-" + (++turns);
      startTurn(message, turnId);
      const timer = holdTurns ? undefined : setTimeout(() => endTurn(turnId, "completed"), 100);
      running.set(turnId, { threadId: params.threadId, timer });
      const text = JSON.stringify(params.input);
      if (text.includes("Replace this turn")) {
        const newerId = prefix + "turn-" + (++turns);
        running.delete(turnId);
        running.set(newerId, { threadId: params.threadId });
        replaced.set(turnId, newerId);
        if (text.includes("report it late")) announced.add(turnId);
      }
      const sent = text.includes("Send an update")
        ? { phase: "final_answer", delivery: "async" }
        : text.includes("Send the answer")
          ? { phase: "final_answer", delivery: null }
          : text.includes("Send a plain answer")
            ? { phase: null }
            : null;
      if (sent && holdTurns) {
        const item = { type: "agentMessage", id: "message-" + turnId, text: "Still at 12 percent.", ...sent };
        write({ method: "item/completed", params: { threadId: params.threadId, turnId, item } });
      }
      return;
    }
    case "turn/interrupt": {
      const active = [...running].find(([, turn]) => turn.threadId === params.threadId)?.[0];
      if (active && replaced.get(params.turnId) === active) {
        if (announced.has(params.turnId)) {
          write({ method: "turn/completed", params: { threadId: params.threadId, turn: { id: params.turnId, status: "completed" } } });
          write({ method: "turn/started", params: { threadId: params.threadId, turn: { id: active } } });
        }
        return write({ id: message.id, error: { code: -32600, message: "expected active turn id " + params.turnId + " but found " + active } });
      }
      if (!loaded.has(params.threadId)) return write({ id: message.id, error: { code: -32600, message: "thread not found: " + params.threadId } });
      if (!running.has(params.turnId)) return write({ id: message.id, error: { code: -32600, message: "no active turn to interrupt" } });
      reply(message, {});
      return endTurn(params.turnId, "interrupted");
    }`,
  onMessage: `log({ method: message.method ?? null, id: message.id ?? null, params: message.params ?? null });`,
});

type ReportValue = string | number | boolean | null | ReportValue[] | { [key: string]: ReportValue };

const report: { details: { [key: string]: ReportValue }; passed: boolean; failure: string | null } = {
  details: {},
  passed: false,
  failure: null,
};

function protocolLog(): unknown[] {
  return readJsonLines<unknown>(logPath);
}

const requests = (method: string) =>
  protocolLog().filter((entry) => isRecord(entry) && getString(entry, "method") === method);

type Awaitable<T> = T | Promise<T>;

async function waitFor<T>(read: () => Awaitable<T | null | undefined | false>, timeoutMs = WAIT_MS): Promise<T | null> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await read();
    if (value) return value;
    if (Date.now() > deadline) return null;
    await new Promise((done) => setTimeout(done, 25));
  }
}

async function need<T>(label: string, read: () => Awaitable<T | null | undefined | false>): Promise<T> {
  const value = await waitFor(read);
  if (!value) throw new Error(`Timed out waiting for ${label}.`);
  return value;
}

await writeFile(fakeCodex, FAKE_CODEX, { mode: 0o755 });
await writeFile(controlPath, JSON.stringify({ holdTurns: true }));
function openApp() {
  const database = new OpenBotDatabase(userData);
  const store = new AgentStore(userData, home, database);
  const mailbox = new MailboxStore(userData, store.sharedRoot, store.database);
  const agents = new AgentService({
    store,
    mailbox,
    browser,
    preferredProvider: "codex",
    offProviders: AGENT_PROVIDERS.filter((provider) => provider !== "codex"),
    busyMessageMode: () => "queue",
  });
  return { database, store, mailbox, agents };
}

let app = openApp();
const { database, store, mailbox, agents } = app;
const errors: string[] = [];
agents.on("event", (event) => {
  if (event.type === "error") errors.push(event.code);
});
const status = (deliveryId: string) => mailbox.getDelivery(deliveryId)?.delivery.status ?? "missing";

async function stopReplacedTurn(name: string, initialMessage: string) {
  await writeFile(controlPath, JSON.stringify({ holdTurns: true }));
  const agent = await runCauseEffect(
    agents.createAgent({
      name,
      description: "Checks Stop.",
      avatarSeed: "codex-restart",
      avatarHue: null,
      initialMessage,
    }),
  );
  const chat = () => runCauseEffect(agents.readConversation(agent.id));
  const shown = await need(`the turn of ${name}`, () => {
    const delivery = agents.listQueue(agent.id).deliveries[0];
    return delivery?.status === "running" && delivery.turnId;
  });
  const running = shown.replace(/\d+$/, (index) => String(Number(index) + 1));
  const waitingId = (await runCauseEffect(agents.sendMessage({ agentId: agent.id, text: "Waiting message." })))
    .deliveries[0]?.id;
  if (!waitingId) throw new Error("The waiting message has no delivery.");
  await writeFile(controlPath, JSON.stringify({ holdTurns: false }));
  const stop = await runCauseEffect(agents.interrupt(agent.id, shown)).then(() => "sent", String);
  const active = (await chat()).activeTurnId;
  await waitFor(() => status(waitingId) === "completed", STUCK_MS);
  const ended = protocolLog().filter((entry) => getString(entry, "turnEnded") === running).length;
  return {
    stop,
    shownAfterStop: active === shown ? "stopped turn" : active === running ? "newer turn" : "other",
    runningTurnEnds: ended,
    waiting: status(waitingId),
    stopNotices: (await chat()).messages.filter((message) => message.text === "The agent stopped.").length,
  };
}

type ReplacedTurnReport = Awaited<ReturnType<typeof stopReplacedTurn>>;

function stoppedUnseenTurn(result: ReplacedTurnReport): boolean {
  return (
    result.stop === "sent" &&
    result.shownAfterStop !== "stopped turn" &&
    result.runningTurnEnds === 1 &&
    result.waiting === "completed" &&
    result.stopNotices === 1
  );
}

function keptNewerTurn(result: ReplacedTurnReport): boolean {
  return result.stop === "sent" && result.shownAfterStop === "newer turn" && result.runningTurnEnds === 0;
}

async function startHeldTurn(name: string, initialMessage: string) {
  const agent = await runCauseEffect(
    app.agents.createAgent({
      name,
      description: "Checks a restart after a message.",
      avatarSeed: "codex-restart",
      avatarHue: null,
      initialMessage,
    }),
  );
  await need(`the message of ${name}`, async () =>
    (await runCauseEffect(app.agents.readConversation(agent.id))).messages.some(
      (message) => message.author === "assistant" && message.text === "Still at 12 percent.",
    ),
  );
  const deliveryId = app.agents.listQueue(agent.id).deliveries[0]?.id;
  if (!deliveryId) throw new Error(`The message of ${name} has no delivery.`);
  return { agentId: agent.id, deliveryId };
}

async function restartAfterMessage() {
  await writeFile(controlPath, JSON.stringify({ holdTurns: true }));
  const working = await startHeldTurn("Working", "Send an update and keep watching.");
  const answered = await startHeldTurn("Answered", "Send the answer.");
  const plain = await startHeldTurn("Plain", "Send a plain answer.");
  await runCauseEffect(app.agents.stop());
  app.database.close();
  await writeFile(controlPath, JSON.stringify({ holdTurns: false }));
  app = openApp();
  await runCauseEffect(app.agents.initialize());
  const result = async ({ agentId, deliveryId }: { agentId: string; deliveryId: string }) => {
    const delivery = () => app.mailbox.getDelivery(deliveryId)?.delivery.status ?? "missing";
    await need("the end of the message after the restart", () => ["completed", "interrupted"].includes(delivery()));
    const { messages } = await runCauseEffect(app.agents.readConversation(agentId));
    return {
      delivery: delivery(),
      continues: messages.some((message) => message.text === sourceText("status.agent.restartContinues")),
      stopped: messages.some((message) => message.text === sourceText("status.agent.restartStopped")),
    };
  };
  return { working: await result(working), answered: await result(answered), plain: await result(plain) };
}

try {
  await runCauseEffect(agents.initialize());
  const agent = await runCauseEffect(
    agents.createAgent({
      name: "Codex restart",
      description: "Checks that Stop frees a turn that a restarted Codex does not know.",
      avatarSeed: "codex-restart",
      avatarHue: null,
      initialMessage: "First message.",
    }),
  );
  const firstId = await need("the first delivery", () => agents.listQueue(agent.id).deliveries[0]?.id);
  const turnId = await need("the running turn", () => {
    const delivery = mailbox.getDelivery(firstId)?.delivery;
    return delivery?.status === "running" && delivery.turnId;
  });
  const threadId = await need("the thread", () => store.list().find((item) => item.id === agent.id)?.threadId);
  const session = await need("the Codex thread", () => database.activeProviderSession(threadId, "codex"));
  const secondId = (await runCauseEffect(agents.sendMessage({ agentId: agent.id, text: "Second message." })))
    .deliveries[0]?.id;
  if (!secondId) throw new Error("The second message has no delivery.");

  const persistConversationChanges = database.persistConversationChanges.bind(database);
  let recoverySaveFailed = false;
  database.persistConversationChanges = (input) => {
    if (input.agentId === agent.id && input.eventType === "turn.reconciled-after-restart") {
      recoverySaveFailed = true;
      throw new Error("Injected failure of the recovery save.");
    }
    return persistConversationChanges(input);
  };

  await writeFile(controlPath, JSON.stringify({ holdTurns: false }));
  const pid = Number(/^p(\d+)-/.exec(session.externalSessionId)?.[1]);
  if (!Number.isInteger(pid)) throw new Error("The Codex thread does not name its process.");
  process.kill(pid, "SIGKILL");
  await need("the Codex restart", () => requests("initialize").length >= 2);
  await need("the failed recovery save", () => recoverySaveFailed);
  await waitFor(() => status(secondId) !== "queued", STUCK_MS);
  report.details.beforeStop = { first: status(firstId), second: status(secondId) };
  if (status(secondId) !== "queued") throw new Error("The agent was not stuck before Stop.");

  report.details.stop = await runCauseEffect(agents.interrupt(agent.id, turnId)).then(
    () => "sent",
    (error: unknown) =>
      error instanceof Error ? `${error.message} ${String(error.cause ?? "")}`.trim() : String(error),
  );
  await waitFor(() => status(secondId) === "completed");
  database.persistConversationChanges = persistConversationChanges;
  report.details.afterStop = { first: status(firstId), second: status(secondId) };
  report.details.interruptAnswers = requests("turn/interrupt").map((entry) =>
    getString(getRecord(entry, "params"), "threadId") === session.externalSessionId ? "old thread" : "other thread",
  );
  report.details.errorEvents = errors;
  const unseenTurn = await stopReplacedTurn("Unseen turn", "Replace this turn.");
  const newerTurn = await stopReplacedTurn("Newer turn", "Replace this turn and report it late.");
  report.details.unseenTurn = unseenTurn;
  report.details.newerTurn = newerTurn;
  const afterMessage = await restartAfterMessage();
  report.details.afterMessage = afterMessage;
  if (report.details.stop !== "sent") report.failure = "Stop failed.";
  else if (status(secondId) !== "completed") report.failure = "The queued message did not run after Stop.";
  else if (!stoppedUnseenTurn(unseenTurn)) report.failure = "Stop left a turn that the chat does not show.";
  else if (!keptNewerTurn(newerTurn)) report.failure = "Stop did not keep the newer turn.";
  else if (afterMessage.working.delivery !== "completed" || !afterMessage.working.continues)
    report.failure = "A message that the agent sent while it worked stopped the request at a restart.";
  else if (afterMessage.answered.delivery !== "interrupted" || !afterMessage.answered.stopped)
    report.failure = "An answered request ran again after a restart.";
  else if (afterMessage.plain.delivery !== "interrupted" || !afterMessage.plain.stopped)
    report.failure = "A request with an answer that has no phase ran again after a restart.";
  report.passed = report.failure === null;
} catch (error) {
  report.failure = error instanceof Error ? (error.stack ?? error.message) : String(error);
} finally {
  await runCauseEffect(app.agents.stop()).catch(() => {});
  app.database.close();
  mkdirSync(OUT, { recursive: true });
  writeFileSync(join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
  await rm(root, { recursive: true, force: true });
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  if (!report.passed) process.exitCode = 1;
}
