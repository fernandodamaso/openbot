import { randomUUID } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { type Options, query } from "@anthropic-ai/claude-agent-sdk";
import { AGENT_PROVIDERS, defaultProviderModel } from "@openbot/contracts/ipc";
import { sourceText } from "@openbot/i18n";
import type { AgentCliInfo } from "../src/backend/cli";
import { getRecord, getString } from "../src/backend/protocol";
import { readJsonLines } from "./complete-lines";
import { isProcessAlive } from "./dev-automation/registry-files";
import { ClaudeStandIn } from "./provider-fakes/agent-stand-in";
import { claudeProgram, claudeTranscript } from "./provider-fakes/claude-program";
import { idleAgentBrowser as browser, waitForProvider as waitFor } from "./provider-fakes/host";

const OUT = resolve(import.meta.dirname, "../.openbot-build/claude-process-crash-e2e");
const root = await mkdtemp(join(tmpdir(), "openbot-claude-process-crash-"));
const userData = join(root, "user-data");
const home = join(root, "home");
const claudeConfig = join(home, ".claude");
const projectsDir = join(claudeConfig, "projects", "stand-in");
const claudeExecutable = join(root, "claude");
const logPath = join(root, "stand-in.jsonl");
const crashAgainMarker = join(root, "crash-again");
const CLAUDE_MODEL = defaultProviderModel("claude");
const PANIC = "panic: Segmentation fault at address 0x40";
const COMPLETE_ANSWER = "Complete answer.";
const NEXT_START_FILE = "next-start";
const REQUEST_TIMEOUT_MS = 1_000;
const START_LIMIT_MS = 10 * REQUEST_TIMEOUT_MS;

process.env.HOME = home;
process.env.OPENBOT_CLAUDE_PATH = claudeExecutable;
process.env.CLAUDE_CONFIG_DIR = claudeConfig;
mkdirSync(projectsDir, { recursive: true });

const { AgentService } = await import("../src/backend/agent-service");
const { AgentStore } = await import("../src/backend/agent-store");
const { ClaudeAgentClient } = await import("../src/backend/claude-client");
const { runCauseEffect } = await import("../src/backend/effect-boundary");
const { MailboxStore } = await import("../src/backend/mailbox-store");
const { OpenBotDatabase } = await import("../src/backend/openbot-database");

const STAND_IN_CLAUDE = claudeProgram({
  version: "2.1.327",
  body: `${claudeTranscript(projectsDir)}
const log = (entry) => fs.appendFileSync(${JSON.stringify(logPath)}, JSON.stringify({ pid: process.pid, ...entry }) + "\\n");
log({ start: true });
const nextStart = join(process.cwd(), ${JSON.stringify(NEXT_START_FILE)});
const startMode = fs.existsSync(nextStart) ? fs.readFileSync(nextStart, "utf8") : "normal";
fs.rmSync(nextStart, { force: true });
let heldMessages = startMode === "normal" ? null : [];
if (startMode === "slow-hook") {
  const hook = { type: "system", hook_id: "hook", hook_name: "SessionStart:startup", hook_event: "SessionStart" };
  write({ ...hook, subtype: "hook_started" });
  setTimeout(() => {
    write({ ...hook, subtype: "hook_response", outcome: "success" });
    const messages = heldMessages;
    heldMessages = null;
    for (const message of messages) {
      if (message.type === "user") turn(message);
      else write({ type: "control_response", response: { subtype: "success", request_id: message.request_id, response: {} } });
    }
  }, ${START_LIMIT_MS + 4_000});
}
const begin = (message, text) => {
  save({ type: "user", uuid: message.uuid, message: message.message });
  write(frame({ type: "stream_event", uuid: randomUUID(), user_message_uuid: message.uuid, user_message_uuids: [message.uuid],
    event: { type: "message_start", message: { id: "msg_" + message.uuid, type: "message", role: "assistant", content: [] } } }));
  write(frame({ type: "stream_event", uuid: randomUUID(),
    event: { type: "content_block_delta", index: 0, delta: { type: "text_delta", text } } }));
};
const finish = (message, text) => {
  const uuid = randomUUID();
  const reply = { id: "msg_" + message.uuid, type: "message", role: "assistant", model: ${JSON.stringify(CLAUDE_MODEL)},
    content: [{ type: "text", text }], stop_reason: "end_turn", usage: { input_tokens: 1, output_tokens: 1 } };
  save({ type: "assistant", uuid, message: reply });
  write(frame({ type: "assistant", uuid, message: reply, user_message_uuid: message.uuid }));
  write(frame({ type: "result", subtype: "success", is_error: false, result: text, uuid: randomUUID(),
    duration_ms: 1, duration_api_ms: 1, num_turns: 1, total_cost_usd: 0, usage: { input_tokens: 1, output_tokens: 1 },
    permission_denials: [] }));
};
const crash = () => {
  process.stderr.write(${JSON.stringify(`${PANIC}\n`)});
  process.stdout.write("", () => setTimeout(() => process.exit(3), 100));
};
const turn = (message) => {
  const text = JSON.stringify(message.message);
  log({ prompt: text });
  if (text.includes("OpenBot note")) {
    if (fs.existsSync(${JSON.stringify(crashAgainMarker)})) {
      fs.rmSync(${JSON.stringify(crashAgainMarker)});
      begin(message, "Second part of the answer.");
      crash();
      return;
    }
    begin(message, ${JSON.stringify(COMPLETE_ANSWER)});
    finish(message, ${JSON.stringify(COMPLETE_ANSWER)});
    return;
  }
  if (text.includes("crash-at-start")) {
    crash();
    return;
  }
  if (text.includes("crash-after-text") || text.includes("crash-twice")) {
    if (text.includes("crash-twice")) fs.writeFileSync(${JSON.stringify(crashAgainMarker)}, "1");
    begin(message, "First part of the answer.");
    crash();
    return;
  }
  begin(message, "Done.");
  finish(message, "Done.");
};`,
  onMessage: `if (heldMessages) {
      heldMessages.push(message);
      continue;
    }`,
});

interface CaseResult {
  status: string | null;
  deliveryError: string | null;
  notes: number;
  continuationLine: boolean;
  completeAnswer: boolean;
  shownErrors: string[];
  providerErrors: string[];
}

interface ChannelStartResult {
  statuses: string[];
  errors: (string | null)[];
  taskErrors: (string | null)[];
}

interface StartResult {
  starts: number;
  loopTurns: number;
  refusedAfterStop: number;
  aliveAfterStop: number;
  startedAfterStop: boolean;
}

const report: {
  startsTogether?: StartResult;
  crashAfterText?: CaseResult;
  crashAtStart?: CaseResult;
  crashTwice?: CaseResult;
  silentStart?: ChannelStartResult;
  slowHookStart?: ChannelStartResult;
  passed: boolean;
  failures: string[];
  error?: string;
} = { passed: false, failures: [] };

const standInLog = () => readJsonLines<{ pid: number; start?: true; prompt?: string }>(logPath);

await writeFile(claudeExecutable, STAND_IN_CLAUDE, { mode: 0o755 });
const database = new OpenBotDatabase(userData);
const store = new AgentStore(userData, home, database);
const mailbox = new MailboxStore(userData, store.sharedRoot, store.database);
let claudeCli: AgentCliInfo | null = null;
const agents = new AgentService({
  store,
  mailbox,
  browser,
  preferredProvider: "claude",
  offProviders: AGENT_PROVIDERS.filter((provider) => provider !== "claude"),
  clientFactory: (_provider, cli) => {
    claudeCli = cli;
    return new ClaudeStandIn(new ClaudeAgentClient(cli, undefined, REQUEST_TIMEOUT_MS), CLAUDE_MODEL);
  },
});
function countLoopTurns() {
  let turn = 0;
  let pending = setImmediate(function next() {
    turn += 1;
    pending = setImmediate(next);
  });
  return { current: () => turn, stop: () => clearImmediate(pending) };
}

async function startTogether(cli: AgentCliInfo): Promise<StartResult> {
  const loop = countLoopTurns();
  const startTurns: number[] = [];
  const pids: number[] = [];
  const recordStart = (options: Options): Options => {
    const spawnProcess = options.spawnClaudeCodeProcess;
    if (!spawnProcess) throw new Error("OpenBot does not start this Claude process.");
    return {
      ...options,
      spawnClaudeCodeProcess: (launch) => {
        startTurns.push(loop.current());
        const child = spawnProcess(launch);
        if (!("pid" in child) || typeof child.pid !== "number") throw new Error("A Claude process has no PID.");
        pids.push(child.pid);
        return child;
      },
    };
  };
  const openClient = () => {
    const client = new ClaudeAgentClient(cli, ({ prompt, options }) =>
      query({ prompt, options: recordStart(options ?? {}) }),
    );
    client.start();
    return client;
  };
  const startThread = (client: ReturnType<typeof openClient>) =>
    runCauseEffect(
      client.request("thread/start", { cwd: root, model: CLAUDE_MODEL, developerInstructions: "" }, (value) =>
        getString(getRecord(value, "thread"), "id"),
      ),
    );
  const [first, second, stopped] = [openClient(), openClient(), openClient()];
  try {
    await Promise.all([first, second, first, second, first, second].map(startThread));
    const together = [...startTurns];
    const waiting = Promise.allSettled([stopped, stopped, stopped, stopped].map(startThread));
    await runCauseEffect(stopped.stop());
    const refusedAfterStop = (await waiting).filter((start) => start.status === "rejected").length;
    const stoppedPids = pids.slice(together.length);
    await waitFor("the stopped processes to end", () => !stoppedPids.some(isProcessAlive), 5_000).catch(() => {});
    const startedAfterStop = Boolean(await startThread(first));
    return {
      starts: together.length,
      loopTurns: new Set(together).size,
      refusedAfterStop,
      aliveAfterStop: stoppedPids.filter(isProcessAlive).length,
      startedAfterStop,
    };
  } finally {
    loop.stop();
    await Promise.all([first, second, stopped].map((client) => runCauseEffect(client.stop()).catch(() => {})));
  }
}

async function channelStart(mode: "silent" | "slow-hook"): Promise<ChannelStartResult> {
  const { id: agentId, workspacePath } = await runCauseEffect(
    agents.createAgent({
      name: `Start ${mode}`,
      description: "Checks a Claude process that does not answer when it starts.",
      avatarSeed: mode,
      avatarHue: null,
      initialMessage: "First message.",
      provider: "claude",
      model: CLAUDE_MODEL,
    }),
  );
  await waitFor(`the first turn of ${mode} to end`, () => idle(agentId));
  writeFileSync(join(workspacePath, NEXT_START_FILE), mode);
  const channelId = randomUUID();
  const author = { id: "local", name: "Alex" };
  const operation = () => ({ channelId, operationId: randomUUID() });
  const draft = { name: mode, title: "", instructions: "", leadAgentId: agentId, members: [{ agentId }] };
  await runCauseEffect(agents.channels.command({ ...operation(), type: "save", draft }, author));
  const target = { recipientAgentId: agentId, replyToMessageId: null, attachmentDraftIds: [] };
  for (const text of ["Channel message one.", "Channel message two."])
    await runCauseEffect(agents.channels.command({ ...operation(), type: "send", text, ...target }, author));
  const deliveries = () =>
    agents.channels.store
      .assignments(channelId)
      .flatMap(({ deliveryId }) => (deliveryId ? (mailbox.getDelivery(deliveryId)?.delivery ?? []) : []));
  await waitFor(
    `both channel messages of ${mode} to end`,
    () =>
      deliveries().length === 2 &&
      deliveries().every(({ status }) => !["queued", "starting", "running"].includes(status)),
    START_LIMIT_MS + 20_000,
  ).catch(() => {});
  return {
    statuses: deliveries().map(({ status }) => status),
    errors: deliveries().map(({ error }) => error ?? null),
    taskErrors: agents.channels.store.tasks(channelId).map(({ error }) => error ?? null),
  };
}

const errors: { agentId: string | null; message: string }[] = [];
agents.on("event", (event) => {
  if (event.type === "error") errors.push({ agentId: event.agentId ?? null, message: event.message });
});
const idle = (agentId: string) =>
  !agents.listQueue(agentId).deliveries.some((delivery) => ["queued", "starting", "running"].includes(delivery.status));

try {
  await runCauseEffect(agents.initialize());
  const agent = await runCauseEffect(
    agents.createAgent({
      name: "Crash",
      description: "Checks a Claude turn whose CLI process crashes.",
      avatarSeed: "crash",
      avatarHue: null,
      initialMessage: "First message.",
      provider: "claude",
      model: CLAUDE_MODEL,
    }),
  );
  await waitFor("the first turn to end", () => standInLog().some((line) => line.prompt) && idle(agent.id));
  const threadId = store.list().find((item) => item.id === agent.id)?.threadId;
  if (!threadId) throw new Error("The agent has no chat thread.");
  const continuationText = sourceText("status.agent.providerExitContinues");

  const runCase = async (text: string): Promise<CaseResult> => {
    const notesBefore = standInLog().filter((line) => line.prompt?.includes("OpenBot note")).length;
    const errorsBefore = errors.length;
    await runCauseEffect(agents.sendMessage({ agentId: agent.id, text }));
    await waitFor(`the message "${text}" to reach the stand-in`, () =>
      standInLog().some((line) => line.prompt?.includes(text)),
    );
    const delivery = await waitFor(`the message "${text}" to settle`, () => {
      const found = agents.listQueue(agent.id).deliveries.find((item) => item.text === text);
      return found && ["completed", "failed", "interrupted", "cancelled"].includes(found.status) && idle(agent.id)
        ? found
        : null;
    });
    const shown = database.readConversationPage(agent.id, threadId, { type: "latest" }, 200).messages;
    const turnStart = shown.findLastIndex((message) => message.author === "user" && message.text === text);
    const after = shown.slice(turnStart + 1);
    return {
      status: delivery.status,
      deliveryError: delivery.error ?? null,
      notes: standInLog().filter((line) => line.prompt?.includes("OpenBot note")).length - notesBefore,
      continuationLine: after.some((message) => message.text === continuationText),
      completeAnswer: after.some((message) => message.author === "assistant" && message.text === COMPLETE_ANSWER),
      shownErrors: errors
        .slice(errorsBefore)
        .filter((error) => error.agentId === agent.id)
        .map((error) => error.message),
      providerErrors: errors
        .slice(errorsBefore)
        .filter((error) => error.agentId !== agent.id)
        .map((error) => error.message),
    };
  };
  const leaked = (result: CaseResult) =>
    [...result.shownErrors, result.deliveryError ?? ""].some(
      (message) => message.includes("Segmentation") || message.includes("exited with code"),
    );
  const check = (label: string, result: CaseResult) => {
    if (result.status !== "completed") report.failures.push(`${label}: the message ended as ${result.status}.`);
    if (result.notes !== 1) report.failures.push(`${label}: ${result.notes} continuation notes, not 1.`);
    if (!result.continuationLine) report.failures.push(`${label}: the chat shows no continuation line.`);
    if (!result.completeAnswer) report.failures.push(`${label}: the chat shows no complete answer.`);
    if (result.shownErrors.length > 0)
      report.failures.push(`${label}: errors shown: ${result.shownErrors.join(" | ")}`);
  };

  report.crashAfterText = await runCase("crash-after-text");
  check("crash after text", report.crashAfterText);
  report.crashTwice = await runCase("crash-twice");
  if (report.crashTwice.status !== "failed")
    report.failures.push(`crash twice: the message ended as ${report.crashTwice.status}, not failed.`);
  if (report.crashTwice.notes !== 1)
    report.failures.push(`crash twice: ${report.crashTwice.notes} continuation notes, not 1.`);
  if (report.crashTwice.shownErrors.length === 0) report.failures.push("crash twice: no error shown.");
  if (leaked(report.crashTwice)) report.failures.push("crash twice: the shown error has the CLI's crash text.");
  report.crashAtStart = await runCase("crash-at-start");
  check("crash at start", report.crashAtStart);
  [report.silentStart, report.slowHookStart] = await Promise.all([channelStart("silent"), channelStart("slow-hook")]);
  const notOpened = sourceText("error.provider.acpSessionOpenTimedOut", { provider: "Claude" });
  if (report.silentStart.statuses.join() !== "failed,completed")
    report.failures.push(`silent start: the channel messages ended as ${report.silentStart.statuses.join()}.`);
  if (report.silentStart.errors[0] !== notOpened || report.silentStart.taskErrors[0] !== notOpened)
    report.failures.push("silent start: the channel does not say that Claude did not open the chat.");
  if (report.slowHookStart.statuses.join() !== "completed,completed")
    report.failures.push(`slow start hook: the channel messages ended as ${report.slowHookStart.statuses.join()}.`);
  if (!claudeCli) throw new Error("No Claude client was made.");
  report.startsTogether = await startTogether(claudeCli);
  const { starts, loopTurns, refusedAfterStop, aliveAfterStop, startedAfterStop } = report.startsTogether;
  if (starts !== 6) report.failures.push(`starts together: ${starts} processes, not 6.`);
  if (loopTurns !== starts)
    report.failures.push(`starts together: ${starts} processes started in ${loopTurns} event loop turns.`);
  if (refusedAfterStop === 0) report.failures.push("starts together: a stop refused no waiting start.");
  if (aliveAfterStop > 0) report.failures.push(`starts together: ${aliveAfterStop} processes run after the stop.`);
  if (!startedAfterStop) report.failures.push("starts together: no start after the stop.");
  report.passed = report.failures.length === 0;
} catch (error) {
  report.error = error instanceof Error ? (error.stack ?? error.message) : String(error);
} finally {
  await runCauseEffect(agents.stop()).catch(() => {});
  database.close();
  mkdirSync(OUT, { recursive: true });
  writeFileSync(join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
  await rm(root, { recursive: true, force: true });
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  if (!report.passed) process.exitCode = 1;
}
