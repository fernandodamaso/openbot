import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import {
  AGENT_PROVIDERS,
  AGENT_WELCOME_ITEM_TYPE,
  type AgentEvent,
  defaultProviderModel,
} from "@openbot/contracts/ipc";
import { sourceText } from "@openbot/i18n/source";
import { teeLogLines } from "@openbot/logging";
import { Effect } from "effect";
import type { LeftProgramAtQuit } from "../src/backend/agent/restart-stops";
import type { BackgroundMoveCause, QuietBackgroundRelease } from "../src/backend/agent-client";
import { lowMemoryStopText } from "../src/backend/host-memory";
import type { AppServerNotification } from "../src/backend/protocol";
import { DesktopMemory, freeMemoryPressure } from "../src/main/desktop-memory";
import { readJsonLines } from "./complete-lines";
import { ClaudeStandIn } from "./provider-fakes/agent-stand-in";
import { claudeProgram } from "./provider-fakes/claude-program";
import { CLAUDE_COPIED_NOTICE } from "./provider-fakes/claude-task-notice";
import { idleAgentBrowser as browser } from "./provider-fakes/host";
import { readTurnMetric } from "./provider-turn-report";
import { waitFor } from "./wait-for";

const OUT = resolve(import.meta.dirname, "../.openbot-build/claude-background-hold-e2e");
const root = await mkdtemp(join(tmpdir(), "openbot-claude-background-hold-"));
const userData = join(root, "user-data");
const home = join(root, "home");
const processLog = join(root, "claude-processes.jsonl");
const claudeExecutable = join(root, "claude");
const CLAUDE_MODEL = defaultProviderModel("claude");
const WAKE_MESSAGE = "Is it ready?";

process.env.HOME = home;
process.env.OPENBOT_CLAUDE_PATH = claudeExecutable;
mkdirSync(home, { recursive: true });

const { AgentService } = await import("../src/backend/agent-service");
const { AgentStore } = await import("../src/backend/agent-store");
const { PROVIDER_BACKGROUND_WORK_WAIT_MS } = await import("../src/backend/agent/provider-runtime");
const { ClaudeAgentClient } = await import("../src/backend/claude-client");
const { runCauseEffect } = await import("../src/backend/effect-boundary");
const { RESTART_WAKE_LIMIT_MS } = await import("../src/backend/agent/restart-stops");
const { endedAgentPrograms } = await import("../src/main/background-processes");
const { MailboxStore } = await import("../src/backend/mailbox-store");
const { AgentRoutineStore } = await import("../src/backend/agent-routine-store");
const { routineRunAnswer } = await import("../src/backend/agent/routine-run-answer");
const { createRoutineFlows } = await import("../src/backend/routine-flows/routine-flows");
const { RoutineFlowStore } = await import("../src/backend/routine-flows/routine-flow-store");
const { routineFlowRoutines } = await import("../src/backend/routine-flows/routine-flow-routines");
const { OpenBotDatabase } = await import("../src/backend/openbot-database");

const standInClaude = (version: string) =>
  claudeProgram({
    version,
    body: `const resume = option("--resume");
const sessionId = resume ?? option("--session-id") ?? randomUUID();
const log = (entry) => fs.appendFileSync(${JSON.stringify(processLog)}, JSON.stringify({ pid: process.pid, ...entry }) + "\\n");
log({ event: "start", resume, sessionId });
let exited = false;
const exit = (reason) => {
  if (exited) return;
  exited = true;
  log({ event: "exit", reason });
  process.exit(0);
};
process.on("SIGTERM", () => exit("SIGTERM"));
const answer = (text, id = "msg_" + process.pid + "_" + randomUUID()) => {
  write({ type: "assistant", message: { id, type: "message", role: "assistant", model: ${JSON.stringify(CLAUDE_MODEL)},
    content: [{ type: "text", text }], stop_reason: null, usage: { input_tokens: 1, output_tokens: 1 } },
    parent_tool_use_id: null, session_id: sessionId, uuid: randomUUID() });
};
const result = (text, modelUsage) =>
  write({ type: "result", subtype: "success", is_error: false, result: text, session_id: sessionId, uuid: randomUUID(),
    duration_ms: 1, duration_api_ms: 1, num_turns: 1, total_cost_usd: 0, usage: { input_tokens: 1, output_tokens: 1 },
    permission_denials: [], modelUsage });
const work = (background) => {
  const text = background ? "Started." : "Done.";
  answer(text);
  if (background) {
    write({ type: "system", subtype: "task_started", task_id: "bg-" + process.pid, task_type: "local_bash",
      session_id: sessionId, uuid: randomUUID() });
    write({ type: "system", subtype: "background_tasks_changed", tasks: [{ task_id: "bg-" + process.pid, task_type: "local_bash" }],
      session_id: sessionId, uuid: randomUUID() });
  }
  result(text);
};
const trigger = (name) => fs.existsSync(${JSON.stringify(root)} + "/" + name + "-" + process.pid);
let taskEnded = false;
let answered = false;
let began = false;
setInterval(() => {
  if (!taskEnded && trigger("finish")) {
    taskEnded = true;
    write({ type: "system", subtype: "task_notification", task_id: "bg-" + process.pid, status: "completed",
      summary: "Done.", output_file: "", session_id: sessionId, uuid: randomUUID() });
    write({ type: "system", subtype: "background_tasks_changed", tasks: [], session_id: sessionId, uuid: randomUUID() });
    log({ event: "task-ended" });
  }
  if (taskEnded && !began && trigger("begin")) {
    began = true;
    if (fs.readFileSync(${JSON.stringify(root)} + "/begin-" + process.pid, "utf8") === "step")
      write({ type: "assistant", message: { id: "msg_" + randomUUID(), type: "message", role: "assistant", model: ${JSON.stringify(CLAUDE_MODEL)},
        content: [{ type: "tool_use", id: "toolu_begin", name: "Bash", input: { command: "true" } }], stop_reason: null,
        usage: { input_tokens: 1, output_tokens: 1 } }, parent_tool_use_id: null, session_id: sessionId, uuid: randomUUID() });
    else answer("Reading the result.");
  }
  if (taskEnded && !answered && trigger("answer")) {
    answered = true;
    const text = fs.readFileSync(${JSON.stringify(root)} + "/answer-" + process.pid, "utf8") || "Background work done.";
    const messageId = "msg_" + process.pid + "_" + randomUUID();
    const stream = (event) => write({ type: "stream_event", event, parent_tool_use_id: null, session_id: sessionId, uuid: randomUUID() });
    stream({ type: "message_start", message: { id: messageId, model: ${JSON.stringify(CLAUDE_MODEL)} } });
    stream({ type: "content_block_start", index: 0, content_block: { type: "text", text: "" } });
    for (const part of [text.slice(0, 2), text.slice(2)]) stream({ type: "content_block_delta", index: 0, delta: { type: "text_delta", text: part } });
    answer(text, messageId);
    result(text, { [${JSON.stringify(CLAUDE_MODEL)}]: { inputTokens: 1, outputTokens: 1,
      cacheReadInputTokens: 0, cacheCreationInputTokens: 0, costUSD: 0 } });
    log({ event: "answered" });
  }
}, 25).unref();
const turn = (message) => {
  const line = JSON.stringify(message);
  log({ event: "user", line });
  if (began && !answered && line.includes(${JSON.stringify(WAKE_MESSAGE)})) return;
  const recovery = ${JSON.stringify(root)} + "/recovery";
  const lostWork = line.includes("openbot_lost_background_work");
  const limited = ${JSON.stringify(root)} + "/limit-wake";
  if (lostWork && fs.existsSync(${JSON.stringify(root)} + "/stall-wake")) return;
  if (lostWork && fs.existsSync(limited)) {
    fs.rmSync(limited);
    const text = "You've hit your 5-hour limit";
    write({ type: "rate_limit_event", rate_limit_info: { status: "rejected", rateLimitType: "five_hour",
      resetsAt: Math.ceil(Date.now() / 1000) + 3600 }, session_id: sessionId, uuid: randomUUID() });
    write({ type: "assistant", message: { id: "msg_" + randomUUID(), type: "message", role: "assistant", model: "<synthetic>",
      content: [{ type: "text", text }], stop_reason: null, usage: { input_tokens: 0, output_tokens: 0 } },
      parent_tool_use_id: null, session_id: sessionId, uuid: randomUUID(), error: "rate_limit" });
    write({ type: "result", subtype: "success", is_error: true, result: text, session_id: sessionId, uuid: randomUUID(),
      duration_ms: 1, duration_api_ms: 1, num_turns: 1, total_cost_usd: 0, usage: { input_tokens: 0, output_tokens: 0 },
      permission_denials: [], modelUsage: {} });
    return;
  }
  if (line.includes("openbot_lost_background_work") && fs.existsSync(recovery)) {
    const text = fs.readFileSync(recovery, "utf8");
    answer(text);
    result(text);
  } else work(!line.includes("without background work"));
};`,
    onEnd: 'exit("stdin");',
  });

let quietForMs: number | null = null;
let quietReleases = 0;
let wakesLostWork = false;

class BackgroundHoldStandIn extends ClaudeStandIn {
  runsBackgroundWork = () => this.real.runsBackgroundWork();
  turnsWithOpenWork = () => this.real.turnsWithOpenWork();
  skipLostWorkWake = (threadId: string) => this.real.skipLostWorkWake(threadId);
  wakeAfterLostWork = (threadId: string) => (wakesLostWork ? this.real.wakeAfterLostWork(threadId) : Effect.void);

  holdsBackgroundWork(threadId: string) {
    return this.real.holdsBackgroundWork(threadId);
  }

  override releaseThread(externalThreadId: string, resumes?: boolean) {
    return this.real.releaseThread(externalThreadId, resumes);
  }

  unfinishedWorkThreads = () => this.real.unfinishedWorkThreads();
  unfinishedBackgroundWork = (threadId: string, cause: BackgroundMoveCause) =>
    this.real.unfinishedBackgroundWork(threadId, cause);

  forgetBackgroundStop(externalThreadId: string) {
    this.real.forgetBackgroundStop(externalThreadId);
  }

  releaseQuietBackgroundThreads(options?: QuietBackgroundRelease) {
    return this.real
      .releaseQuietBackgroundThreads({ ...options, quietForMs: quietForMs ?? undefined })
      .pipe(Effect.ensuring(Effect.sync(() => quietReleases++)));
  }
}

const PRESSURE = { normal: 1, warning: 2, critical: 4 } as const;
let pressure: number = PRESSURE.normal;
let clock = 0;
const memoryErrors: string[] = [];
const memory = new DesktopMemory({
  onError: (message) => memoryErrors.push(message),
  readPressure: Effect.sync(() => pressure),
  now: () => clock,
});
async function sample(next: keyof typeof PRESSURE, secondsLater = 5): Promise<void> {
  pressure = PRESSURE[next];
  clock += secondsLater * 1_000;
  await Effect.runPromise(memory.tick());
}

interface Step {
  name: string;
  quietReleases: number;
  live: number[];
  passed: boolean;
}
const report: {
  steps: Step[];
  resumedSession?: string;
  backgroundRequests?: number | null;
  passed: boolean;
  error?: string;
} = {
  steps: [],
  passed: false,
};

interface ProcessEntry {
  pid: number;
  event: "start" | "exit" | "task-ended" | "answered" | "user";
  line?: string;
  resume?: string | null;
  sessionId?: string;
}
function entries(): ProcessEntry[] {
  return readJsonLines(processLog);
}
const starts = () => entries().filter((entry) => entry.event === "start");
function live(): number[] {
  const exited = new Set(entries().flatMap((entry) => (entry.event === "exit" ? [entry.pid] : [])));
  return starts()
    .map((entry) => entry.pid)
    .filter((pid) => !exited.has(pid));
}

function step(name: string, check: () => void): void {
  const entry: Step = { name, quietReleases, live: live(), passed: false };
  report.steps.push(entry);
  check();
  entry.passed = true;
}

await writeFile(claudeExecutable, standInClaude("2.1.302"), { mode: 0o755 });
const database = new OpenBotDatabase(userData);
const store = new AgentStore(userData, home, database);
const mailbox = new MailboxStore(userData, store.sharedRoot, store.database);
const claudeClients: BackgroundHoldStandIn[] = [];
const lines: string[] = [];
const stopCapture = teeLogLines(["provider-turn"], (line) => lines.push(line));
const idleRelease = { checkMs: 50, afterMs: 60 * 60_000 };
const agents = new AgentService({
  providerIdleRelease: idleRelease,
  store,
  mailbox,
  browser,
  hostMemory: memory,
  preferredProvider: "claude",
  offProviders: AGENT_PROVIDERS.filter((provider) => provider !== "claude"),
  clientFactory: (_provider, cli) => {
    const client = new BackgroundHoldStandIn(new ClaudeAgentClient(cli), CLAUDE_MODEL);
    claudeClients.push(client);
    return client;
  },
});

const flowRoutineStore = new AgentRoutineStore(store.database);
const flowStore = new RoutineFlowStore({ database: store.database });
let flowClockAhead = 0;
const flows = await Effect.runPromise(
  createRoutineFlows({
    store: flowStore,
    routines: routineFlowRoutines(flowRoutineStore),
    delivery: (deliveryId) => {
      const found = mailbox.getDelivery(deliveryId)?.delivery;
      return found ? { status: found.status, turnId: found.turnId, error: found.error } : null;
    },
    laterTurns: (deliveryId) => agents.routineLaterTurns(deliveryId),
    turnAnswer: (agentId, turnId) => flowRoutineStore.answerToHandOn(agentId, turnId),
    stoppedByPerson: (agentId, turnId) => agents.turnStoppedByPerson(agentId, turnId),
    runAnswer: (agentId, deliveryId) =>
      routineRunAnswer(mailbox.getDelivery(deliveryId), (turnId) => flowRoutineStore.answerToHandOn(agentId, turnId)),
    agentName: (agentId) => store.list().find((agent) => agent.id === agentId)?.name ?? agentId,
    sendHandoff: (input) => agents.enqueueRoutineHandoff(input),
    stopRoutineRun: (input) => agents.stopRoutineRun(input),
    stopDelivery: () => Effect.void,
    changed: () => {},
    now: () => new Date(Date.now() + flowClockAhead),
  }),
);
agents.on("event", (event) => {
  Effect.runFork(flows.notice(event));
});

const notices: string[] = [];
agents.on("event", (event) => {
  if (event.type === "error" && event.code === "host_memory_low") notices.push(event.message);
});

const openServices = new Set<() => Promise<void>>();

const idle = (agentId: string) =>
  !agents.listQueue(agentId).deliveries.some((delivery) => ["queued", "starting", "running"].includes(delivery.status));

try {
  await runCauseEffect(agents.initialize());
  const agent = await runCauseEffect(
    agents.createAgent({
      name: "Background hold",
      description: "Checks the low-memory limit of the background-work hold.",
      avatarSeed: "background-hold",
      avatarHue: null,
      initialMessage: "Start a background task.",
      provider: "claude",
      model: CLAUDE_MODEL,
    }),
  );
  await waitFor("the first turn to start the stand-in", () => starts().length === 1);
  await waitFor("the first turn to end", () => idle(agent.id));
  const first = starts()[0];
  assert.ok(first?.sessionId, "The stand-in logged no session.");
  const standIn = claudeClients.at(-1);
  assert.ok(standIn, "The service made no Claude client.");

  await runCauseEffect(standIn.releaseIdleThreads());
  step("the background task holds the process", () => {
    assert.deepEqual(live(), [first.pid], "The idle release must not close a thread with background work.");
  });

  await runCauseEffect(agents.refreshAllAgentRuntimes("after-background-work"));
  step("an added MCP server waits for the background work", () => {
    assert.deepEqual(live(), [first.pid], "An MCP addition must not close a thread with background work (#15198).");
    assert.equal(standIn.canReleaseProcess(), false, "The client must still hold the background work.");
  });

  await sample("normal");
  step("normal memory asks for no quiet release", () => {
    assert.equal(quietReleases, 0);
    assert.deepEqual(live(), [first.pid]);
  });

  quietForMs = 0;
  await sample("warning");
  await sample("warning", 8 * 60 * 60);
  const warned = await runCauseEffect(agents.sendMessage({ agentId: agent.id, text: "Go on at a warning." }));
  const warnedId = warned.deliveries[0]?.id;
  assert.ok(warnedId, "No delivery for the message at a warning.");
  await waitFor(
    "the turn at a warning to end",
    () => mailbox.getDelivery(warnedId)?.delivery.status === "completed" && idle(agent.id),
  );
  step("a memory warning of 8 hours stops no work and holds no message", () => {
    assert.equal(quietReleases, 0);
    assert.deepEqual(notices, []);
    assert.deepEqual(live(), [first.pid]);
  });

  quietForMs = null;
  await sample("critical");
  await waitFor("the first critical sample's quiet release", () => quietReleases === 1);
  step("work quiet for less than 30 minutes stays", () => {
    assert.deepEqual(live(), [first.pid], "Recent background work must keep its process.");
  });

  quietForMs = 0;
  await sample("critical");
  await waitFor("the stand-in to exit", () => live().length === 0);
  step("quiet background work closes at critical memory and starts no turn", () => {
    assert.equal(starts().length, 1, "The release starts no process.");
  });

  idleRelease.afterMs = 0;
  await waitFor("the idle Claude client to stop", () => !standIn.running);
  idleRelease.afterMs = 60 * 60_000;

  const receipt = await runCauseEffect(agents.sendMessage({ agentId: agent.id, text: "Go on." }));
  const deliveryId = receipt.deliveries[0]?.id;
  assert.ok(deliveryId, "No delivery for the next message.");
  await waitFor("the low-memory notice", () => notices.length > 0);
  step("a message waits at critical memory and the notice names this computer", () => {
    assert.deepEqual(notices, [sourceText("error.agent.lowMemoryComputer")]);
    assert.equal(mailbox.getDelivery(deliveryId)?.delivery.status, "queued");
    assert.equal(starts().length, 1, "No process starts while memory is critical.");
    assert.equal(
      lowMemoryStopText(memory, "Claude"),
      sourceText("error.provider.lowMemoryStoppedComputer", { provider: "Claude" }),
    );
  });

  await sample("warning", 25);
  step("the message waits until memory is below critical for 30 seconds", () => {
    assert.equal(memory.level(), "critical");
    assert.equal(mailbox.getDelivery(deliveryId)?.delivery.status, "queued");
  });

  await sample("warning");
  const status = await waitFor("the next turn to end", () => {
    const value = mailbox.getDelivery(deliveryId)?.delivery.status;
    return value === "completed" || value === "failed" || value === "interrupted" ? value : null;
  });
  assert.equal(status, "completed", mailbox.getDelivery(deliveryId)?.delivery.error ?? status);
  const resumed = starts().at(-1);
  step("the next turn resumes the session", () => {
    assert.equal(memory.level(), "ok", "The message starts at a warning, before memory is normal.");
    assert.equal(starts().length, 2, "The next turn starts one new process.");
    assert.equal(resumed?.resume, first.sessionId, "The new process resumes the saved session.");
  });
  if (resumed?.resume) report.resumedSession = resumed.resume;
  step("the next message tells the agent which work stopped, and why", () => {
    const line = entries().find((entry) => entry.pid === resumed?.pid && entry.event === "user")?.line ?? "";
    assert.ok(line.includes("because this computer was low on memory"), line);
    assert.ok(line.includes(`bg-${first.pid}`), "The note must name the stopped command.");
    assert.ok(line.includes("Go on."), "The note must join the user's message.");
  });

  const worker = resumed?.pid;
  assert.ok(worker, "The resumed process has no pid.");
  const other = await runCauseEffect(
    agents.createAgent({
      name: "Other agent",
      description: "Ends a turn while the first agent waits for its own turn.",
      avatarSeed: "other-agent",
      avatarHue: null,
      initialMessage: "Reply without background work.",
      provider: "claude",
      model: CLAUDE_MODEL,
    }),
  );
  await waitFor("the second agent's process", () => starts().length === 3);
  await waitFor("the second agent's first turn to end", () => idle(other.id));
  writeFileSync(join(root, `finish-${worker}`), "");
  await waitFor("the background task to end", () =>
    entries().some((entry) => entry.pid === worker && entry.event === "task-ended"),
  );
  const otherReceipt = await runCauseEffect(
    agents.sendMessage({ agentId: other.id, text: "Again without background work." }),
  );
  const otherDelivery = otherReceipt.deliveries[0]?.id;
  assert.ok(otherDelivery, "No delivery for the second agent's message.");
  await waitFor("the second agent's turn to end", () => {
    const value = mailbox.getDelivery(otherDelivery)?.delivery.status;
    return value === "completed" || value === "failed" || value === "interrupted" ? value : null;
  });
  step("finished background work keeps its thread until its own turn", () => {
    assert.ok(live().includes(worker), "The idle limit closed the thread before its own turn (#6557).");
  });
  const beforeAnswer = lines.length;
  writeFileSync(join(root, `answer-${worker}`), "");
  await waitFor("the agent's own answer to show", async () =>
    JSON.stringify((await runCauseEffect(agents.readConversation(agent.id))).messages).includes(
      "Background work done.",
    ),
  );
  step("the agent's own answer shows", () => {
    assert.ok(live().includes(worker), "The thread that answered stays open.");
  });
  const background = await waitFor("the background turn measurement", () => readTurnMetric(lines[beforeAnswer] ?? ""));
  step("the first assistant message opens the background turn and counts once", () => {
    report.backgroundRequests = background.modelRequests;
    assert.equal(background.modelRequests, 1);
  });

  const wakeAnswer = async (name: string, text: string, message?: string) => {
    const before = starts().length;
    const waker = await runCauseEffect(
      agents.createAgent({
        name,
        description: "Ends its background work with one answer.",
        avatarSeed: name.toLowerCase().replaceAll(" ", "-"),
        avatarHue: null,
        initialMessage: "Start a background task.",
        provider: "claude",
        model: CLAUDE_MODEL,
      }),
    );
    const pid = (await waitFor(`${name}'s process`, () => starts()[before])).pid;
    const completed: Extract<AgentEvent, { type: "turn-completed" }>[] = [];
    let shownWhileRunning = false;
    let started = false;
    const watch = (event: AgentEvent) => {
      if (event.type === "turn-completed" && event.agentId === waker.id) completed.push(event);
      if (event.type === "turn-started" && event.agentId === waker.id) started = true;
      if (JSON.stringify(event).includes(JSON.stringify(text.trim()).slice(1, -1))) shownWhileRunning = true;
    };
    await waitFor(`${name}'s first turn`, () => idle(waker.id) && entries().some((entry) => entry.pid === pid));
    await waitFor(`${name}'s first answer`, async () =>
      (await runCauseEffect(agents.readConversation(waker.id))).messages.some((message) => message.text === "Started."),
    );
    agents.on("event", watch);
    writeFileSync(join(root, `finish-${pid}`), "");
    await waitFor(`${name}'s background task to end`, () =>
      entries().some((entry) => entry.pid === pid && entry.event === "task-ended"),
    );
    if (message) {
      writeFileSync(join(root, `next-${pid}`), "step");
      renameSync(join(root, `next-${pid}`), join(root, `begin-${pid}`));
      await waitFor(`${name} to start`, () => started);
      await runCauseEffect(agents.sendMessage({ agentId: waker.id, text: message }));
      await waitFor(`${name} to take the message`, () =>
        entries().some((entry) => entry.pid === pid && entry.line?.includes(message)),
      );
    }
    writeFileSync(join(root, `next-${pid}`), text);
    renameSync(join(root, `next-${pid}`), join(root, `answer-${pid}`));
    const turn = await waitFor(`${name}'s own turn`, () =>
      completed.find((event) => message || event.origin === "unknown"),
    );
    agents.off("event", watch);
    const { messages } = await runCauseEffect(agents.readConversation(waker.id));
    return {
      shown: messages.some((message) => message.text.trim() === text.trim()),
      shownWhileRunning,
      quiet: turn.quiet === true,
      texts: messages.map((shown) => shown.text),
    };
  };
  const placeholder = await wakeAnswer("Placeholder wake", "\n\nNo response requested.");
  const reaction = await wakeAnswer("Reaction wake", "👍");
  const notice = await wakeAnswer("Notice wake", CLAUDE_COPIED_NOTICE);
  const answered = await wakeAnswer("Answered wake", CLAUDE_COPIED_NOTICE, WAKE_MESSAGE);
  step("a wake that answers only the placeholder shows nothing and is quiet", () =>
    assert.deepEqual(
      { shown: placeholder.shown, shownWhileRunning: placeholder.shownWhileRunning, quiet: placeholder.quiet },
      { shown: false, shownWhileRunning: false, quiet: true },
    ),
  );
  step("a wake that answers only a copy of the notice shows nothing", () => {
    assert.equal(notice.shown, false);
    assert.equal(notice.shownWhileRunning, false);
    assert.equal(notice.quiet, true);
  });
  step("a wake that took a message and answers only a copy of the notice says that there is no answer", () => {
    assert.equal(answered.shown, false);
    assert.ok(!answered.texts.includes("No response requested."), answered.texts.join("\n"));
    assert.ok(answered.texts.includes(sourceText("error.provider.stepsWithoutAnswer", { provider: "Claude" })));
  });
  step("a wake that answers with no words still shows", () => {
    assert.equal(reaction.shown, true);
    assert.equal(reaction.quiet, false);
  });

  const manager = await runCauseEffect(
    agents.createAgent({
      name: "Manager",
      description: "Gets the report of a linked routine.",
      avatarSeed: "manager",
      avatarHue: null,
      initialMessage: "Reply without background work.",
      provider: "claude",
      model: CLAUDE_MODEL,
    }),
  );
  await waitFor("the manager's first turn", () => idle(manager.id));
  const reporter = await runCauseEffect(
    agents.createAgent({
      name: "Reporter",
      description: "Writes a report after its background work ends.",
      avatarSeed: "reporter",
      avatarHue: null,
      initialMessage: "Hello.",
      provider: "claude",
      model: CLAUDE_MODEL,
    }),
  );
  await waitFor("the reporter's first turn", () => idle(reporter.id));
  await runCauseEffect(agents.updateAgent({ agentId: reporter.id, allowAutomation: true }));
  const readings = setInterval(() => void Effect.runPromise(memory.tick()), 500);
  readings.unref();
  const linkedRun = async (name: string) => {
    const routine = agents.createRoutine({
      agentId: reporter.id,
      name,
      instruction: "Start a background task and report its result.",
      active: false,
      timezone: "UTC",
      schedule: { kind: "daily", time: "03:00" },
      runIn: "thread",
    });
    await Effect.runPromise(
      flows.connect({
        routineId: routine.id,
        fromAgentId: reporter.id,
        toAgentId: manager.id,
        instruction: "Read it without background work.",
      }),
    );
    const run = await runCauseEffect(
      agents.runRoutineFromAutomation({ agentId: reporter.id, routineId: routine.id, payload: "" }),
    );
    await waitFor(`${name}'s run to end`, () =>
      agents
        .listRoutineRuns({ agentId: reporter.id, routineId: routine.id })
        .some((entry) => entry.id === run.id && entry.status === "succeeded"),
    );
    const pid = starts().at(-1)?.pid;
    assert.ok(pid, `${name} has no process.`);
    await Effect.runPromise(flows.sweep());
    const handedOn = () => flowStore.steps(run.id).find((entry) => entry.agentId === manager.id);
    return { pid, handedOn, early: handedOn() ?? null };
  };
  const linked = await linkedRun("Night report");
  writeFileSync(join(root, `finish-${linked.pid}`), "");
  await waitFor("the routine's background task to end", () =>
    entries().some((entry) => entry.pid === linked.pid && entry.event === "task-ended"),
  );
  await Effect.runPromise(flows.sweep());
  const beforeReport = linked.handedOn() ?? null;
  writeFileSync(join(root, `next-${linked.pid}`), "Night report: 12 orders.");
  renameSync(join(root, `next-${linked.pid}`), join(root, `answer-${linked.pid}`));
  const handoff = await waitFor("the handoff of the late report", () => {
    const found = linked.handedOn();
    return found?.status === "succeeded" ? found : null;
  });
  step("a linked agent gets the report that a routine writes after its background work (#11251)", () => {
    assert.equal(linked.early, null, "The next agent must not start while the routine's background work runs.");
    assert.equal(beforeReport, null, "The next agent must not start before Claude answers to the ended work.");
    assert.ok(handoff.input.includes("Night report: 12 orders."), handoff.input);
  });

  const recoverer = await runCauseEffect(
    agents.createAgent({
      name: "Recoverer",
      description: "Loses its process while its background work runs.",
      avatarSeed: "recoverer",
      avatarHue: null,
      initialMessage: "Start a background task.",
      provider: "claude",
      model: CLAUDE_MODEL,
    }),
  );
  const client = claudeClients.at(-1);
  const workTurn = await waitFor("the recoverer's background work", () => {
    const turnId = agents.listQueue(recoverer.id).deliveries.find((entry) => entry.status === "completed")?.turnId;
    return turnId && client?.turnsWithOpenWork().includes(turnId) ? turnId : null;
  });
  const recovererPid = starts().at(-1)?.pid;
  assert.ok(client && recovererPid, "The recoverer has no process.");
  const processesBefore = starts().length;
  let recoveredTurn = false;
  const watchRecovery = ({ method }: AppServerNotification) => {
    if (method === "turn/completed") recoveredTurn = true;
  };
  client.on("notification", watchRecovery);
  let gaps = 0;
  writeFileSync(join(root, "recovery"), "Recovered report: 3 orders.");
  wakesLostWork = true;
  process.kill(recovererPid, "SIGKILL");
  await waitFor("the turn after the lost process", () => {
    if (!recoveredTurn && !client.turnsWithOpenWork().includes(workTurn)) gaps++;
    return recoveredTurn;
  });
  client.off("notification", watchRecovery);
  await rm(join(root, "recovery"));
  await waitFor("the recovered answer", async () =>
    JSON.stringify((await runCauseEffect(agents.readConversation(recoverer.id))).messages).includes("3 orders."),
  );
  step("lost background work stays open until the turn that recovers it (#11251)", () => {
    assert.equal(starts().length, processesBefore + 1, "OpenBot starts Claude again once.");
    assert.equal(gaps, 0, "A linked agent must not start while OpenBot starts Claude again.");
    assert.ok(!client.turnsWithOpenWork().includes(workTurn), "The recovered work is no longer open.");
  });

  const crashed = await linkedRun("Crashed report");
  process.kill(crashed.pid, "SIGKILL");
  const crashedHandoff = await waitFor("the handoff after a crash in a routine thread", async () => {
    await Effect.runPromise(flows.sweep());
    return crashed.handedOn();
  });
  wakesLostWork = false;
  step("a linked agent does not wait for lost work that no turn recovers (#11251)", () => {
    assert.equal(crashed.early, null);
    assert.ok(crashedHandoff.input.includes("Started."), crashedHandoff.input);
  });
  await waitFor("the manager's turn after the crash", () => crashed.handedOn()?.status === "succeeded");

  const endless = await linkedRun("Endless work");
  flowClockAhead = 59 * 60_000;
  await Effect.runPromise(flows.sweep());
  const beforeLimit = endless.handedOn() ?? null;
  flowClockAhead = 61 * 60_000;
  await Effect.runPromise(flows.sweep());
  const afterLimit = endless.handedOn();
  await waitFor("the manager's turn after the limit", () => endless.handedOn()?.status === "succeeded");
  step("a linked agent waits for background work for 1 hour at most (#11251)", () => {
    assert.equal(endless.early, null);
    assert.equal(beforeLimit, null);
    assert.ok(afterLimit?.input.includes("Started."), "The next agent gets the answer that the run has.");
  });

  const startWorker = async (name: string) => {
    const before = starts().length;
    const created = await runCauseEffect(
      agents.createAgent({
        name,
        description: "Loses its background work when OpenBot closes its process.",
        avatarSeed: name.toLowerCase().replaceAll(" ", "-"),
        avatarHue: null,
        initialMessage: "Start a background task.",
        provider: "claude",
        model: CLAUDE_MODEL,
      }),
    );
    const process = await waitFor(`${name}'s process`, () => starts()[before]);
    await waitFor(`${name}'s first turn`, () => idle(created.id));
    return { agentId: created.id, ...process };
  };
  const nextPrompt = async (agentId: string, taskId?: string) => {
    const text = `Continue ${randomUUID()} without background work.`;
    const sent = await runCauseEffect(agents.sendMessage({ agentId, text, ...(taskId ? { taskId } : {}) }));
    const id = sent.deliveries[0]?.id;
    assert.ok(id, "No delivery for the message after the stop.");
    await waitFor("the turn after the stop", () => mailbox.getDelivery(id)?.delivery.status === "completed");
    const entry = entries().find((candidate) => candidate.event === "user" && candidate.line?.includes(text));
    assert.ok(entry?.line, "The stand-in got no message after the stop.");
    return { line: entry.line, resume: starts().find(({ pid }) => pid === entry.pid)?.resume };
  };
  const LOST_WORK = "openbot_lost_background_work";
  const checkStop = async (name: string, cause: string, close: (pid: number) => Promise<unknown> | boolean) => {
    const lostWorker = await startWorker(name);
    const before = starts().length;
    await close(lostWorker.pid);
    await waitFor(`${name}'s process to close`, () => !live().includes(lostWorker.pid));
    const started = starts().length - before;
    const told = await nextPrompt(lostWorker.agentId);
    const after = await nextPrompt(lostWorker.agentId);
    step(`${name}: the next message tells the agent once which work stopped, and why`, () => {
      assert.equal(started, 0, "The stop starts no turn.");
      assert.equal(told.resume, lostWorker.sessionId, "The next message resumes the same session.");
      assert.ok(told.line.includes(cause), told.line);
      assert.equal(told.line.split(`<${LOST_WORK}>`).length, 2, "The message has one note.");
      assert.ok(told.line.includes(`bg-${lostWorker.pid}`), "The note must name the stopped command.");
      assert.ok(!after.line.includes(LOST_WORK), "The note comes only once.");
    });
  };
  await checkStop("Changed tools", "MCP servers or tools that you can use changed", () =>
    runCauseEffect(agents.refreshAllAgentRuntimes("now")),
  );
  await checkStop("Provider restart", "OpenBot stopped or restarted Claude Code", () =>
    runCauseEffect(agents.restartProvider("claude")),
  );

  await checkStop("Clean exit", "exited unexpectedly", (pid) => process.kill(pid, "SIGTERM"));

  const threadOwner = await startWorker("Thread owner");
  const thread = await runCauseEffect(
    agents.startTask({ agentId: threadOwner.agentId, text: "Start a background task in a thread." }),
  );
  const threadSession = await waitFor("the thread's session", () =>
    store.database.listProviderSessions(thread.threadId).find((session) => session.state === "active"),
  );
  const threadProcess = await waitFor("the thread's process", () =>
    starts().find((entry) => entry.sessionId === threadSession.externalSessionId),
  );
  await waitFor("the thread's first turn", () => {
    const conversation = agents.readTask(threadOwner.agentId, thread.id);
    return conversation.activeTurnId === null && JSON.stringify(conversation.messages).includes("Started.");
  });
  await runCauseEffect(agents.refreshAllAgentRuntimes("now"));
  await waitFor("the thread's process to close", () => !live().includes(threadProcess.pid));
  const threadPrompt = await nextPrompt(threadOwner.agentId, thread.id);
  step("a thread of the user gets its own note", () => {
    assert.ok(threadPrompt.line.includes(`bg-${threadProcess.pid}`), threadPrompt.line);
    assert.ok(
      !threadPrompt.line.includes(`bg-${threadOwner.pid}`),
      "The main chat's work is not in the thread's note.",
    );
  });

  await runCauseEffect(agents.restartProvider("claude"));
  const updateClaude = async (version: string, beforeInstallEnds: () => Promise<void>, onWait: () => void) => {
    const executable = join(root, "managed", version, "claude");
    mkdirSync(dirname(executable), { recursive: true });
    await writeFile(executable, standInClaude(version), { mode: 0o755 });
    const install = () => Effect.promise(() => beforeInstallEnds().then(() => executable));
    return runCauseEffect(agents.updateProviderCli("claude", install, new AbortController().signal, onWait));
  };
  const endBackgroundTask = async (pid: number) => {
    writeFileSync(join(root, `finish-${pid}`), "");
    await waitFor("the background task to end", () =>
      entries().some((entry) => entry.pid === pid && entry.event === "task-ended"),
    );
  };

  const updateWaiter = await startWorker("Reports after its work");
  await endBackgroundTask(updateWaiter.pid);
  delete process.env.OPENBOT_CLAUDE_PATH;
  let updateStep: "started" | "waits" | "installs" = "started";
  const waitingUpdate = updateClaude(
    "2.1.303",
    async () => {
      updateStep = "installs";
    },
    () => {
      updateStep = "waits";
    },
  );
  await waitFor("the update to wait or install", () => updateStep !== "started");
  step("a Claude update waits for the agent's own turn after its background work (#22005)", () => {
    assert.equal(updateStep, "waits", "The update must not replace Claude before the agent's own turn.");
  });
  writeFileSync(join(root, `answer-${updateWaiter.pid}`), "The report after the work.");
  await waitingUpdate;
  const reported = JSON.stringify((await runCauseEffect(agents.readConversation(updateWaiter.agentId))).messages);
  const afterUpdate = await nextPrompt(updateWaiter.agentId);
  step("the own answer shows and the update then installs", () => {
    assert.equal(updateStep, "installs");
    assert.ok(reported.includes("The report after the work."), reported);
    assert.ok(!afterUpdate.line.includes(LOST_WORK), "No work was lost, so the agent gets no note.");
  });

  const cutWorker = await startWorker("Cut by an update");
  const realNow = Date.now;
  const startsBeforeCut = starts().length;
  await updateClaude(
    "2.1.304",
    async () => {
      Date.now = realNow;
      await endBackgroundTask(cutWorker.pid);
      writeFileSync(join(root, `begin-${cutWorker.pid}`), "");
      await waitFor("the own turn to start", async () =>
        Boolean((await runCauseEffect(agents.readConversation(cutWorker.agentId))).activeTurnId),
      );
    },
    () => {
      Date.now = () => realNow() + PROVIDER_BACKGROUND_WORK_WAIT_MS;
    },
  );
  await waitFor("the old process to close", () => !live().includes(cutWorker.pid));
  const startsAfterCut = starts().length;
  const toldAfterCut = await nextPrompt(cutWorker.agentId);
  const laterPrompt = await nextPrompt(cutWorker.agentId);
  step("an own turn that an update cuts after the longest wait is in the next message once (#22005)", () => {
    assert.equal(startsAfterCut, startsBeforeCut, "The update starts no turn.");
    assert.equal(toldAfterCut.resume, cutWorker.sessionId, "The next message resumes the same session.");
    assert.ok(toldAfterCut.line.includes("OpenBot stopped or restarted Claude Code"), toldAfterCut.line);
    assert.ok(toldAfterCut.line.includes(`bg-${cutWorker.pid}`), "The note must name the command.");
    assert.ok(!laterPrompt.line.includes(LOST_WORK), "The note comes only once.");
  });

  clearInterval(readings);
  await sample("critical");
  await sample("normal");
  step("normal memory ends the hold at once", () => {
    assert.equal(memory.level(), "ok");
  });
  await sample("warning");
  step("a warning after normal memory does not bring the hold back", () => {
    assert.equal(memory.level(), "ok");
  });
  await sample("normal", 61);
  step("the memory reading reports no error", () => {
    assert.deepEqual(memoryErrors, []);
    assert.equal(lowMemoryStopText(memory, "Claude"), null, "The shortage ends after a minute.");
  });

  const MIB = 1024 * 1024;
  const sampleWindows = async (freeMib: number, secondsLater = 5) => {
    pressure = freeMemoryPressure(freeMib * MIB);
    clock += secondsLater * 1_000;
    await Effect.runPromise(memory.tick());
  };
  for (const { name, recover } of [
    {
      name: "30 seconds above the critical limit",
      recover: [
        [500, 25],
        [500, 5],
      ],
    },
    { name: "enough free memory", recover: [[1_000, 5]] },
  ] as const) {
    await sampleWindows(200);
    const noticesBefore = notices.length;
    const sent = await runCauseEffect(
      agents.sendMessage({ agentId: agent.id, text: "Go on, without background work." }),
    );
    const waitingId = sent.deliveries[0]?.id;
    assert.ok(waitingId, "No delivery for the message on Windows.");
    await waitFor("the low-memory notice on Windows", () => notices.length > noticesBefore);
    step(`Windows with 200 MiB free holds a message until ${name} (#46367)`, () => {
      assert.equal(notices.at(-1), sourceText("error.agent.lowMemoryComputer"));
      assert.equal(mailbox.getDelivery(waitingId)?.delivery.status, "queued");
    });
    for (const [freeMib, secondsLater] of recover) {
      assert.equal(mailbox.getDelivery(waitingId)?.delivery.status, "queued");
      await sampleWindows(freeMib, secondsLater);
    }
    await waitFor(
      "the waiting message on Windows to end",
      () => mailbox.getDelivery(waitingId)?.delivery.status === "completed" && idle(agent.id),
    );
    step(`the message starts by itself after ${name} (#46367)`, () => assert.equal(memory.level(), "ok"));
  }
  await sampleWindows(500);
  step("Windows with 500 MiB free holds nothing without a shortage before it (#46367)", () =>
    assert.equal(memory.level(), "ok"),
  );
  await sampleWindows(4_000, 61);

  process.env.OPENBOT_CLAUDE_PATH = claudeExecutable;
  const restartData = join(root, "restart-data");
  const restartFile = join(restartData, "restart-stops.json");
  const openRestartService = async (leftPrograms: readonly LeftProgramAtQuit[] = []) => {
    const restartDatabase = new OpenBotDatabase(restartData);
    const restartStore = new AgentStore(restartData, home, restartDatabase);
    const restartMailbox = new MailboxStore(restartData, restartStore.sharedRoot, restartStore.database);
    const service = new AgentService({
      store: restartStore,
      mailbox: restartMailbox,
      browser,
      preferredProvider: "claude",
      offProviders: AGENT_PROVIDERS.filter((provider) => provider !== "claude"),
      clientFactory: (_provider, cli) => new BackgroundHoldStandIn(new ClaudeAgentClient(cli), CLAUDE_MODEL),
      restartStops: {
        file: restartFile,
        leftPrograms: () => leftPrograms,
        endedPrograms: (programs) => endedAgentPrograms(programs, service.listAgents()),
      },
    });
    await runCauseEffect(service.initialize());
    const turnsEnded = (agentId: string) =>
      !service
        .listQueue(agentId)
        .deliveries.some((delivery) => ["queued", "starting", "running"].includes(delivery.status));
    const close = async () => {
      openServices.delete(close);
      await runCauseEffect(service.stop());
      restartDatabase.close();
    };
    openServices.add(close);
    return { service, mailbox: restartMailbox, turnsEnded, close };
  };
  const promptsAfter = (count: number) =>
    entries()
      .filter((entry) => entry.event === "user")
      .slice(count);
  const promptCount = () => promptsAfter(0).length;
  const send = async ({ service, turnsEnded }: Awaited<ReturnType<typeof openRestartService>>, id: string) => {
    const before = promptCount();
    await runCauseEffect(service.sendMessage({ agentId: id, text: "Continue without background work." }));
    await waitFor("the message to end", () => promptCount() > before && turnsEnded(id));
    return promptsAfter(before)[0]?.line ?? "";
  };

  writeFileSync(join(root, "recovery"), "The background check stopped at the restart.");
  let programFolder = "";
  const programs = () => [
    { name: "node ended.js", folder: programFolder, ports: [4321], pid: 2 ** 30, start: "1" },
    { name: "outside", folder: "/", ports: [], pid: 2 ** 30, start: "1" },
  ];
  const beforeRestart = starts().length;
  const earlier = await openRestartService();
  const restartAgent = await runCauseEffect(
    earlier.service.createAgent({
      name: "Restart",
      description: "Hears about work that a restart stopped.",
      avatarSeed: "restart",
      avatarHue: null,
      initialMessage: "Start a background task.",
      provider: "claude",
      model: CLAUDE_MODEL,
    }),
  );
  const restartWorker = await waitFor("the restart agent's process", () => starts()[beforeRestart]);
  await waitFor("the restart agent's first turn", async () =>
    (await runCauseEffect(earlier.service.readConversation(restartAgent.id))).messages.some(
      (message) => message.text === "Started.",
    ),
  );
  await waitFor("the restart agent to be idle", () => earlier.turnsEnded(restartAgent.id));
  const beforeWake = promptCount();
  await earlier.close();
  step("a stop saves the work that it ends", () => {
    assert.ok(readFileSync(restartFile, "utf8").includes(`bg-${restartWorker.pid}`));
  });

  writeFileSync(join(root, "limit-wake"), "");
  const restarted = await openRestartService();
  const wake = await waitFor("the turn after the restart", () => promptsAfter(beforeWake)[0]);
  await waitFor("the usage limit of the wake", () =>
    restarted.service.getRuntimeSnapshot().usageLimits?.some((limit) => limit.agentId === restartAgent.id),
  );
  await runCauseEffect(
    restarted.service.sendMessage({ agentId: restartAgent.id, text: "Try again without background work." }),
  );
  const wakeAfterLimit = await waitFor("the wake after the usage limit", () => promptsAfter(beforeWake)[1]);
  await waitFor("the turn after the restart to end", () => restarted.turnsEnded(restartAgent.id));
  const woken = await runCauseEffect(restarted.service.readConversation(restartAgent.id));
  const afterWake = await send(restarted, restartAgent.id);
  step("a restart wakes the agent once with the work that stopped", () => {
    assert.ok(wake.line?.includes("OpenBot restarted or was closed"), wake.line);
    assert.ok(wake.line?.includes(`bg-${restartWorker.pid}`), wake.line);
    assert.match(
      wake.line ?? "",
      /"OpenBot started this turn after a restart\./,
      "The prompt starts with plain text, or the history import shows the answer again.",
    );
    assert.equal(starts().at(-1)?.resume, restartWorker.sessionId, "The wake resumes the same session.");
    assert.ok(woken.messages.some((message) => message.text === "The background check stopped at the restart."));
    assert.deepEqual(
      woken.messages
        .filter((message) => message.author === "user" && message.itemType !== AGENT_WELCOME_ITEM_TYPE)
        .map((message) => message.text),
      ["Start a background task.", "Try again without background work."],
      "The chat shows no message that the user did not send.",
    );
    assert.ok(!afterWake.includes(LOST_WORK), "The note comes only once.");
    assert.equal(existsSync(restartFile), false, "A told note leaves no file.");
  });

  step("a wake that a usage limit stopped has the note again when it continues", () => {
    assert.ok(wakeAfterLimit.line?.includes(`bg-${restartWorker.pid}`), wakeAfterLimit.line);
  });

  await runCauseEffect(
    restarted.service.sendMessage({ agentId: restartAgent.id, text: "Start one more background task." }),
  );
  await waitFor("the second background task", async () =>
    (await runCauseEffect(restarted.service.readConversation(restartAgent.id))).messages.some(
      (message, index) => index > 2 && message.text === "Started.",
    ),
  );
  await waitFor("the second background turn", () => restarted.turnsEnded(restartAgent.id));
  const secondWorker = starts().at(-1);
  await restarted.close();
  const beforeStall = promptCount();
  writeFileSync(join(root, "stall-wake"), "");
  const stalled = await openRestartService();
  await waitFor("the wake that does not end", () => promptCount() > beforeStall);
  await stalled.close();
  rmSync(join(root, "stall-wake"));
  const beforeRetry = promptCount();
  const retried = await openRestartService();
  const wakeAgain = await waitFor("the wake after the second restart", () => promptsAfter(beforeRetry)[0]);
  await waitFor("the wake after the second restart to end", () => retried.turnsEnded(restartAgent.id));
  const afterRetry = await send(retried, restartAgent.id);
  step("a restart in the middle of a wake keeps the note for the next start", () => {
    assert.ok(wakeAgain.line?.includes(`bg-${secondWorker?.pid}`), wakeAgain.line);
    assert.ok(!afterRetry.includes(LOST_WORK), "The note comes only once.");
    assert.equal(promptCount() - beforeRetry, 2, "One wake and one message.");
  });

  const beforeQuiet = promptCount();
  await retried.close();
  const quiet = await openRestartService(programs());
  const quietPrompt = await send(quiet, restartAgent.id);
  step("a restart with no stopped work starts no turn", () => {
    assert.equal(promptCount() - beforeQuiet, 1);
    assert.ok(!quietPrompt.includes("OpenBot note"), quietPrompt);
  });

  programFolder = quiet.service.listAgents().find(({ id }) => id === restartAgent.id)?.workspacePath ?? "";
  assert.ok(programFolder, "The agent has no workspace.");
  await quiet.close();
  const withPrograms = await openRestartService(programs());
  const beforeProgramWake = promptCount();
  await withPrograms.close();
  const late = Date.now() - 2 * RESTART_WAKE_LIMIT_MS;
  const longStop = JSON.parse(readFileSync(restartFile, "utf8"));
  writeFileSync(restartFile, JSON.stringify({ ...longStop, savedAt: new Date(late).toISOString() }));
  const afterLongStop = await openRestartService();
  const programPrompt = await send(afterLongStop, restartAgent.id);
  step("after a long stop, the next message names the stopped programs and no turn starts alone", () => {
    assert.equal(promptCount() - beforeProgramWake, 1);
    assert.ok(programPrompt.includes("node ended.js") && programPrompt.includes("4321"), programPrompt);
    assert.ok(!programPrompt.includes("outside"), "A program outside each agent folder gives no note.");
    assert.ok(programPrompt.includes("Continue without background work."));
  });

  const beforeLastTask = promptCount();
  await runCauseEffect(
    afterLongStop.service.sendMessage({ agentId: restartAgent.id, text: "Start a last background task." }),
  );
  await waitFor(
    "the last background turn",
    () => promptCount() > beforeLastTask && afterLongStop.turnsEnded(restartAgent.id),
  );
  const lastWorker = promptsAfter(beforeLastTask)[0];
  await afterLongStop.close();
  writeFileSync(join(root, "limit-wake"), "");
  const limited = await openRestartService();
  await waitFor("the usage limit of the last wake", () =>
    limited.service.getRuntimeSnapshot().usageLimits?.some((limit) => limit.agentId === restartAgent.id),
  );
  await waitFor("the last wake to wait in the queue", () => limited.mailbox.nextQueued(restartAgent.id, null));
  const quitAt = Date.now();
  await limited.close();
  const heldWake = JSON.parse(readFileSync(restartFile, "utf8"));
  writeFileSync(
    restartFile,
    JSON.stringify({
      ...heldWake,
      savedAt: new Date(late).toISOString(),
      chats: heldWake.chats.map((chat: { stoppedAt: string }) => ({
        ...chat,
        stoppedAt: new Date(late).toISOString(),
      })),
    }),
  );
  const beforeHeldWake = promptCount();
  const afterHeldWake = await openRestartService();
  const heldPrompt = await send(afterHeldWake, restartAgent.id);
  step("a wake that waited at the quit starts no turn after a long stop, and the next message has the note", () => {
    assert.ok(Date.parse(heldWake.chats[0]?.stoppedAt) >= quitAt, "The time of a waiting wake counts from the quit.");
    assert.equal(promptCount() - beforeHeldWake, 1, "Only the message of the user starts a turn.");
    assert.ok(heldPrompt.includes(`bg-${lastWorker?.pid}`), heldPrompt);
    assert.ok(heldPrompt.includes("Continue without background work."), heldPrompt);
  });
  await afterHeldWake.close();
  report.passed = report.steps.every((entry) => entry.passed);
} catch (error) {
  report.error = error instanceof Error ? (error.stack ?? error.message) : String(error);
  process.exitCode = 1;
} finally {
  stopCapture();
  await Effect.runPromise(flows.close());
  await runCauseEffect(agents.stop()).catch(() => {});
  for (const close of openServices) await close().catch(() => {});
  database.close();
  mkdirSync(OUT, { recursive: true });
  writeFileSync(join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
  await rm(root, { recursive: true, force: true });
  for (const entry of report.steps) process.stdout.write(`${entry.passed ? "PASS" : "FAIL"} ${entry.name}\n`);
  process.stdout.write(`${report.passed ? "PASS" : "FAIL"} ${join(OUT, "report.json")}\n`);
  if (report.error) process.stdout.write(`${report.error}\n`);
}
