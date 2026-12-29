import assert from "node:assert/strict";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { AGENT_PROVIDERS } from "@openbot/contracts/ipc";
import { getString, isRecord } from "../src/backend/protocol";
import { readJsonLines } from "./complete-lines";
import { fakeCodexProgram } from "./provider-fakes/codex-app-server";
import { idleAgentBrowser as browser } from "./provider-fakes/host";
import { waitFor } from "./wait-for";

const OUT = resolve(import.meta.dirname, "../.openbot-build/codex-stop-turn-commands-e2e");
const root = await mkdtemp(join(tmpdir(), "openbot-stop-turn-commands-"));
const userData = join(root, "user-data");
const home = join(root, "home");
const logPath = join(root, "protocol.jsonl");
const fakeCodex = join(root, "codex");
const heldThreadPath = `${logPath}.held-thread`;
const refuseStartPath = `${logPath}.refuse-start`;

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
  version: "0.178.0",
  models: [{ model: "gpt-5.5", displayName: "GPT-5.5" }],
  logPath,
  setup: `const fs = require("node:fs");
let commands = 0;
const terminals = new Map();
const held = new Map();
const calls = new Map();
const send = (...messages) => process.stdout.write(messages.map((message) => JSON.stringify(message) + "\\n").join(""));
const textOf = (input) => (input || []).filter((part) => part.type === "text").map((part) => part.text).join("\\n");
const startCommand = (threadId, turnId, label, withProcessId) => {
  const processId = String(9000 + (++commands));
  const id = "exec-" + label + "-" + commands;
  terminals.set(processId, { threadId, turnId, itemId: id, label });
  log({ launched: label, threadId });
  const item = { type: "commandExecution", id, command: label, status: "inProgress", ...(withProcessId ? { processId } : {}) };
  return { method: "item/started", params: { threadId, turnId, item } };
};
const endTurn = (threadId, turnId, status) => ({ method: "turn/completed", params: { threadId, turn: { id: turnId, status } } });`,
  cases: `    case "thread/start":
    case "thread/resume": {
      const threadId = message.method === "thread/start" ? "thread-" + process.pid + "-" + (++threads) : params.threadId;
      return reply(message, { thread: { id: threadId, turns: [] } });
    }
    case "thread/backgroundTerminals/list": {
      const rows = [...terminals].filter(([, terminal]) => terminal.threadId === params.threadId).map(([processId, terminal]) => ({ itemId: terminal.itemId, processId, command: terminal.label, cwd: "/fake" }));
      const start = Number(params.cursor ?? 0);
      const nextCursor = start + 1 < rows.length ? String(start + 1) : null;
      reply(message, { data: rows.slice(start, start + 1), nextCursor });
      const table = [...terminals.values()].map((terminal) => terminal.threadId + " " + terminal.label);
      return log({ answered: message.method, threadId: params.threadId, running: table });
    }
    case "thread/backgroundTerminals/terminate": {
      const terminal = terminals.get(params.processId);
      const terminated = terminal !== undefined && terminal.threadId === params.threadId;
      if (terminated) terminals.delete(params.processId);
      reply(message, { terminated });
      if (terminated) write({ method: "item/completed", params: { threadId: terminal.threadId, turnId: terminal.turnId, item: { type: "commandExecution", id: terminal.itemId, command: terminal.label, status: "failed" } } });
      return log({ answered: message.method, threadId: params.threadId, command: terminal ? terminal.label : null });
    }
    case "thread/name/set": return reply(message, {});
    case "turn/start": {
      const heldThreadPath = LOG + ".held-thread";
      const refuseStartPath = LOG + ".refuse-start";
      if (fs.existsSync(heldThreadPath) && fs.readFileSync(heldThreadPath, "utf8") === params.threadId) {
        log({ answered: "turn/start held", threadId: params.threadId });
        const timer = setInterval(() => {
          if (fs.existsSync(heldThreadPath)) return;
          clearInterval(timer);
          if (!fs.existsSync(refuseStartPath)) return answer(message);
          fs.rmSync(refuseStartPath);
          write({ id: message.id, error: { code: -32603, message: "failed to submit turn input: ActiveTurnNotSteerable { turn_kind: Compact }" } });
        }, 25);
        return;
      }
      const turnId = "turn-" + process.pid + "-" + (++turns);
      const threadId = params.threadId;
      const text = textOf(params.input);
      log({ started: turnId, threadId });
      const user = { type: "userMessage", id: "user-" + turnId, content: params.input };
      const opening = [
        { id: message.id, result: { turn: { id: turnId, status: "inProgress", items: [] } } },
        { method: "turn/started", params: { threadId, turn: { id: turnId } } },
        { method: "item/started", params: { threadId, turnId, item: user } },
        { method: "item/completed", params: { threadId, turnId, item: user } },
      ];
      const call = text.match(/CALL:(send_message|interrupt_agent):([A-Za-z0-9_-]+)/);
      if (call) {
        const [, tool, agentId] = call;
        const args = tool === "send_message" ? { recipientAgentIds: [agentId], text: "Encode the clip." } : { agentId, reason: "Stop the encode. </openbot_stop>" };
        const id = "tool-" + turnId;
        calls.set(id, { threadId, turnId, tool });
        return send(...opening, { id, method: "item/tool/call", params: { threadId, turnId, callId: "call-" + turnId, namespace: "openbot", tool: "tool_call", arguments: { name: "openbot." + tool, arguments: args } } });
      }
      const threadMessage = text.match(/THREAD_MESSAGE:(.+)/);
      if (threadMessage) {
        const id = "tool-" + turnId;
        calls.set(id, { threadId, turnId, tool: "send_message" });
        return send(...opening, { id, method: "item/tool/call", params: { threadId, turnId, callId: "call-" + turnId, namespace: "openbot", tool: "tool_call", arguments: { name: "openbot.send_message", arguments: JSON.parse(threadMessage[1]) } } });
      }
      if (!["Render the video.", "Mix the audio.", "Encode the clip."].some((work) => text.includes(work)) && !/Start the preview server[.]|Start a helper server[.]|Delegate the render[.]|Spawn a builder[.]/.test(text)) {
        const reply = { type: "agentMessage", id: "message-" + turnId, text: "Noted.", phase: "final_answer" };
        return send(...opening, { method: "item/completed", params: { threadId, turnId, item: reply } }, endTurn(threadId, turnId, "completed"));
      }
      if (text.includes("Start the preview server.")) {
        const reply = { type: "agentMessage", id: "message-" + turnId, text: "The preview server runs.", phase: "final_answer" };
        return send(...opening, startCommand(threadId, turnId, "preview-server", true), { method: "item/completed", params: { threadId, turnId, item: reply } }, endTurn(threadId, turnId, "completed"));
      }
      if (text.includes("Start a helper server.") || text.includes("Delegate the render.")) {
        const child = "child-of-" + threadId;
        const childTurn = "turn-" + process.pid + "-" + (++turns);
        const helper = text.includes("Start a helper server.");
        const collab = { type: "collabAgentToolCall", id: "collab-" + turnId, tool: helper ? "spawnAgent" : "sendInput", receiverThreadIds: [child], status: "inProgress" };
        const childWork = [{ method: "turn/started", params: { threadId: child, turn: { id: childTurn } } }];
        if (!helper) {
          const background = startCommand(child, childTurn, "helper-preview", true);
          background.params.item.source = "unifiedExecStartup";
          childWork.push(background, { method: "thread/tokenUsage/updated", params: { threadId: child, turnId: childTurn } });
        }
        childWork.push(startCommand(child, childTurn, helper ? "helper-server" : "helper-render", true));
        if (!helper) {
          held.set(turnId, { threadId, late: false });
          held.set(childTurn, { threadId: child, late: false });
          return send(...opening, { method: "item/started", params: { threadId, turnId, item: collab } }, ...childWork);
        }
        const reply = { type: "agentMessage", id: "message-" + turnId, text: "The helper server runs.", phase: "final_answer" };
        return send(...opening, { method: "item/started", params: { threadId, turnId, item: collab } }, ...childWork, endTurn(child, childTurn, "completed"), { method: "item/completed", params: { threadId, turnId, item: { ...collab, status: "completed" } } }, { method: "item/completed", params: { threadId, turnId, item: reply } }, endTurn(threadId, turnId, "completed"));
      }
      if (text.includes("Spawn a builder.")) {
        const child = "child-of-" + threadId;
        const childTurn = "turn-" + process.pid + "-" + (++turns);
        const collab = { type: "collabAgentToolCall", id: "collab-" + turnId, tool: "spawnAgent", receiverThreadIds: [child], prompt: "Build.", status: "inProgress" };
        const reply = { type: "agentMessage", id: "message-" + turnId, text: "The builder works.", phase: "final_answer" };
        held.set(childTurn, { threadId: child, late: false });
        return send(...opening, { method: "item/started", params: { threadId, turnId, item: collab } }, { method: "item/completed", params: { threadId, turnId, item: { ...collab, status: "completed" } } }, { method: "turn/started", params: { threadId: child, turn: { id: childTurn } } }, startCommand(child, childTurn, "helper-build", true), startCommand(threadId, turnId, "builder-server", true), { method: "item/completed", params: { threadId, turnId, item: reply } }, endTurn(threadId, turnId, "completed"));
      }
      const tag = text.includes("Render the video.") ? "render" : text.includes("Encode the clip.") ? "encode" : "mix";
      held.set(turnId, { threadId, late: text.includes("Mix the audio.") });
      return send(...opening, startCommand(threadId, turnId, tag + "-job", true), startCommand(threadId, turnId, tag + "-child", false));
    }
    case "turn/interrupt": {
      reply(message, {});
      const turn = held.get(params.turnId);
      if (!turn) return;
      held.delete(params.turnId);
      if (!turn.late) return write(endTurn(params.threadId, params.turnId, "interrupted"));
      setTimeout(() => send(startCommand(params.threadId, params.turnId, "late-job", true)), 300);
      setTimeout(() => {
        const child = "late-child-of-" + params.threadId;
        const childTurn = "turn-" + process.pid + "-" + (++turns);
        held.set(childTurn, { threadId: child, late: false });
        const collab = { type: "collabAgentToolCall", id: "collab-" + params.turnId, tool: "spawnAgent", receiverThreadIds: [child], status: "inProgress" };
        send(
          { method: "item/started", params: { ...params, item: collab } },
          endTurn(params.threadId, params.turnId, "interrupted"),
          { method: "turn/started", params: { threadId: child, turn: { id: childTurn } } },
          startCommand(child, childTurn, "late-helper", true),
        );
      }, 600);
      return;
    }`,
  onMessage: `log({ method: message.method ?? null, id: message.id ?? null, params: message.params ?? null });
    if (!message.method && calls.has(message.id)) {
      const call = calls.get(message.id);
      calls.delete(message.id);
      log({ tool: call.tool, threadId: call.threadId, result: JSON.stringify(message.result ?? message.error ?? null) });
      finish(call.threadId, call.turnId);
    }`,
});

interface CaseReport {
  name: string;
  terminated: string[];
  stillRunning: string[];
  passed: boolean;
}

interface StartReport {
  name: string;
  cancelledMessages: number;
  answer: string;
}

const report: {
  cases: CaseReport[];
  starts: StartReport[];
  promptsAfterAgentStop: string[];
  passed: boolean;
  error?: string;
} = {
  cases: [],
  starts: [],
  promptsAfterAgentStop: [],
  passed: false,
};

interface ProtocolEntry {
  started: string | null;
  launched: string | null;
  answered: string | null;
  threadId: string | null;
  command: string | null;
  tool: string | null;
  result: string | null;
  running: string[];
}

function protocol(): ProtocolEntry[] {
  return readJsonLines<unknown>(logPath)
    .filter(isRecord)
    .map((entry) => ({
      started: getString(entry, "started"),
      launched: getString(entry, "launched"),
      answered: getString(entry, "answered"),
      threadId: getString(entry, "threadId"),
      command: getString(entry, "command"),
      tool: getString(entry, "tool"),
      result: getString(entry, "result"),
      running: Array.isArray(entry.running)
        ? entry.running.filter((command): command is string => typeof command === "string")
        : [],
    }));
}

function promptsOf(threadId: string, from: number): string[] {
  return readJsonLines<unknown>(logPath)
    .slice(from)
    .flatMap((entry) =>
      isRecord(entry) && entry.method === "turn/start" && isRecord(entry.params) && entry.params.threadId === threadId
        ? [JSON.stringify(entry.params.input)]
        : [],
    );
}

function terminatedCommands(from: number): string[] {
  return protocol()
    .slice(from)
    .filter((entry) => entry.answered === "thread/backgroundTerminals/terminate")
    .flatMap((entry) => (entry.command ? [entry.command] : []))
    .sort();
}

function commandStarted(threadId: string, command: string): boolean {
  return protocol().some((entry) => entry.launched === command && entry.threadId === threadId);
}

function toolResult(from: number, tool: string): string | null {
  return (
    protocol()
      .slice(from)
      .find((entry) => entry.tool === tool)?.result ?? null
  );
}

function runningCommands(threadId: string): string[] {
  const table = protocol()
    .filter((entry) => entry.answered === "thread/backgroundTerminals/list")
    .at(-1)?.running;
  const prefix = `${threadId} `;
  return (table ?? []).filter((row) => row.startsWith(prefix)).map((row) => row.slice(prefix.length));
}

await writeFile(fakeCodex, FAKE_CODEX, { mode: 0o755 });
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

const activeTurn = async (agentId: string) => (await runCauseEffect(agents.readConversation(agentId))).activeTurnId;
const threadOf = (agentId: string) => store.activeProviderSession(agentId)?.externalSessionId;

async function serverTurnEnded(agentId: string, reply: string): Promise<boolean> {
  const conversation = await runCauseEffect(agents.readConversation(agentId));
  return conversation.activeTurnId === null && conversation.messages.some((message) => message.text === reply);
}

async function startAgent(name: string, firstMessage: string, welcome = false) {
  const agent = await runCauseEffect(
    agents.createAgent(
      {
        name,
        description: "Runs long commands.",
        avatarSeed: name.toLowerCase(),
        avatarHue: null,
        initialMessage: firstMessage,
      },
      undefined,
      undefined,
      undefined,
      welcome,
    ),
  );
  return agent.id;
}

async function startWork(agentId: string, text: string): Promise<string> {
  const before = await activeTurn(agentId);
  await runCauseEffect(agents.sendMessage({ agentId, text }));
  return waitFor(`${text} turn`, async () => {
    const turnId = await activeTurn(agentId);
    return turnId && turnId !== before ? turnId : null;
  });
}

async function checkCase(name: string, from: number, threadIds: string[], ended: string[], kept: string[]) {
  const result: CaseReport = { name, terminated: [], stillRunning: [], passed: false };
  report.cases.push(result);
  const matches = () => {
    result.terminated = terminatedCommands(from);
    result.stillRunning = threadIds.flatMap((threadId) => runningCommands(threadId)).sort();
    return (
      JSON.stringify(result.terminated) === JSON.stringify([...ended].sort()) &&
      JSON.stringify(result.stillRunning) === JSON.stringify([...kept].sort())
    );
  };
  await waitFor(`${name}: only the commands of the stopped turns end`, matches).catch((error: unknown) => {
    assert.deepEqual(result.terminated, [...ended].sort(), `${name}: wrong commands ended`);
    assert.deepEqual(result.stillRunning, [...kept].sort(), `${name}: wrong commands kept running`);
    throw error;
  });
  result.passed = true;
}

async function holdStart(agentId: string): Promise<void> {
  const threadId = threadOf(agentId);
  assert.ok(threadId, "no Codex thread to hold");
  await writeFile(heldThreadPath, threadId);
}

function startIsHeld(agentId: string): boolean {
  return protocol().some((entry) => entry.answered === "turn/start held" && entry.threadId === threadOf(agentId));
}

function deliveryStatus(deliveryId: string): string | undefined {
  return mailbox.getDelivery(deliveryId)?.delivery.status;
}

async function sendRequest(callerId: string, agentId: string): Promise<string> {
  const known = new Set(requestsFrom(callerId, agentId));
  await waitFor("the caller is idle", async () => (await activeTurn(callerId)) === null);
  await runCauseEffect(agents.sendMessage({ agentId: callerId, text: `CALL:send_message:${agentId}` }));
  return waitFor("the request arrives", () => requestsFrom(callerId, agentId).find((id) => !known.has(id)));
}

function requestsFrom(callerId: string, agentId: string): string[] {
  return mailbox
    .listQueue(agentId)
    .deliveries.filter(({ sender }) => sender.kind === "agent" && sender.agentId === callerId)
    .map(({ id }) => id);
}

interface ThreadMessage {
  recipientAgentIds: string[];
  text: string;
  newThreadTitle?: string;
  replyToMessageId?: string;
  expectsReply?: boolean;
}

async function sendThreadMessage(callerId: string, message: ThreadMessage): Promise<string> {
  await waitFor("the caller is idle", async () => (await activeTurn(callerId)) === null);
  const from = protocol().length;
  await runCauseEffect(agents.sendMessage({ agentId: callerId, text: `THREAD_MESSAGE:${JSON.stringify(message)}` }));
  const answer = await waitFor("the send_message result", () => toolResult(from, "send_message"));
  const messageId = /messageId\\":\\"([^\\]+)/.exec(answer)?.[1];
  assert.ok(messageId, `the thread message was not sent: ${answer}`);
  return messageId;
}

function deliveryOf(agentId: string, messageId: string): string {
  const deliveryId = mailbox.deliveryForMessage(messageId, agentId)?.delivery.id;
  assert.ok(deliveryId, "the thread message has no delivery");
  return deliveryId;
}

async function askToStop(callerId: string, agentId: string): Promise<number> {
  await waitFor("the caller is idle", async () => (await activeTurn(callerId)) === null);
  const from = protocol().length;
  await runCauseEffect(agents.sendMessage({ agentId: callerId, text: `CALL:interrupt_agent:${agentId}` }));
  return from;
}

async function stopResult(from: number): Promise<{ cancelledMessages: number; answer: string }> {
  const answer = await waitFor("the interrupt_agent result", () => toolResult(from, "interrupt_agent"));
  const count = /cancelledMessages\\":(\d+)/.exec(answer)?.[1];
  return { cancelledMessages: Number(count ?? 0), answer };
}

try {
  await runCauseEffect(agents.initialize());

  const editor = await startAgent("Editor", "Start the preview server.");
  await waitFor("editor: the server turn ends", () => serverTurnEnded(editor, "The preview server runs."));
  const editorTurn = await startWork(editor, "Render the video.");
  const editorThread = threadOf(editor);
  assert.ok(editorThread, "editor: no Codex thread");
  const stopFrom = protocol().length;
  await runCauseEffect(agents.interrupt(editor, editorTurn));
  await checkCase("stop", stopFrom, [editorThread], ["render-child", "render-job"], ["preview-server"]);

  const mixer = await startAgent("Mixer", "Start the preview server.");
  await waitFor("mixer: the server turn ends", () => serverTurnEnded(mixer, "The preview server runs."));
  await startWork(mixer, "Mix the audio.");
  await waitFor("editor: idle", async () => (await activeTurn(editor)) === null);
  await startWork(editor, "Render the video.");
  const mixerThread = threadOf(mixer);
  assert.ok(mixerThread, "mixer: no Codex thread");
  const allFrom = protocol().length;
  await runCauseEffect(agents.interruptAll());
  await checkCase(
    "stop all",
    allFrom,
    [editorThread, mixerThread, `late-child-of-${mixerThread}`],
    ["late-helper", "late-job", "mix-child", "mix-job", "render-child", "render-job"],
    ["preview-server", "preview-server"],
  );

  const lead = await startAgent("Lead", "Start a helper server.");
  await waitFor("lead: the helper turn ends", () => serverTurnEnded(lead, "The helper server runs."));
  const leadTurn = await startWork(lead, "Delegate the render.");
  const leadThread = threadOf(lead);
  assert.ok(leadThread, "lead: no Codex thread");
  const subagentFrom = protocol().length;
  await runCauseEffect(agents.interrupt(lead, leadTurn));
  await checkCase(
    "subagent",
    subagentFrom,
    [`child-of-${leadThread}`],
    ["helper-render"],
    ["helper-preview", "helper-server"],
  );

  const planner = await startAgent("Planner", "Delegate the render.", true);
  const welcomeTurn = await waitFor("planner: the welcome turn", () => activeTurn(planner));
  const plannerThread = threadOf(planner);
  assert.ok(plannerThread, "planner: no Codex thread");
  await waitFor("planner: the helper render runs", () => commandStarted(`child-of-${plannerThread}`, "helper-render"));
  const plannerTurn = await startWork(planner, "Render the video.");
  assert.notEqual(plannerTurn, welcomeTurn, "planner: the welcome turn was not skipped");
  const laterStopFrom = protocol().length;
  await runCauseEffect(agents.interrupt(planner, plannerTurn));
  await checkCase(
    "stop after an earlier subagent stop",
    laterStopFrom,
    [plannerThread, `child-of-${plannerThread}`],
    ["render-child", "render-job"],
    ["helper-preview", "helper-render"],
  );

  const builder = await startAgent("Builder", "Start the preview server.");
  await waitFor("builder: the server turn ends", () => serverTurnEnded(builder, "The preview server runs."));
  const builderThread = threadOf(builder);
  assert.ok(builderThread, "builder: no Codex thread");
  const spawnFrom = protocol().length;
  await runCauseEffect(agents.sendMessage({ agentId: builder, text: "Spawn a builder." }));
  const builderTurn = await waitFor(
    "builder: the spawn turn",
    () =>
      protocol()
        .slice(spawnFrom)
        .find((entry) => entry.started && entry.threadId === builderThread)?.started,
  );
  await waitFor("builder: only the subagent works", async () => {
    const conversation = await runCauseEffect(agents.readConversation(builder));
    return (
      conversation.messages.some((message) => message.id === `${builderTurn}:subagents`) &&
      conversation.messages.some((message) => message.text === "The builder works.")
    );
  });
  const onlySubagentFrom = protocol().length;
  await runCauseEffect(agents.interrupt(builder, builderTurn));
  await checkCase(
    "stop while only a subagent works",
    onlySubagentFrom,
    [builderThread, `child-of-${builderThread}`],
    ["helper-build"],
    ["builder-server", "preview-server"],
  );

  const encoder = await startAgent("Encoder", "Start the preview server.");
  await waitFor("encoder: the server turn ends", () => serverTurnEnded(encoder, "The preview server runs."));
  const encoderThread = threadOf(encoder);
  assert.ok(encoderThread, "encoder: no Codex thread");
  const director = await startAgent("Director", "Start the preview server.");
  await waitFor("director: the server turn ends", () => serverTurnEnded(director, "The preview server runs."));
  const outsider = await startAgent("Outsider", "Start the preview server.");
  await waitFor("outsider: the server turn ends", () => serverTurnEnded(outsider, "The preview server runs."));
  const askFrom = protocol().length;
  await runCauseEffect(agents.sendMessage({ agentId: director, text: `CALL:send_message:${encoder}` }));
  assert.ok(await waitFor("director: the send_message result", () => toolResult(askFrom, "send_message")));
  await waitFor("encoder: the encode job runs", () => commandStarted(encoderThread, "encode-child"));
  const encoderTurn = await waitFor("encoder: the encode turn", () => activeTurn(encoder));
  await waitFor("director: idle", async () => (await activeTurn(director)) === null);

  const refusedFrom = protocol().length;
  await runCauseEffect(agents.sendMessage({ agentId: outsider, text: `CALL:interrupt_agent:${encoder}` }));
  const refused = await waitFor("outsider: the interrupt_agent result", () =>
    toolResult(refusedFrom, "interrupt_agent"),
  );
  assert.ok(!refused.includes(encoderTurn), `outsider: the stop was not refused: ${refused}`);
  await waitFor("outsider: idle", async () => (await activeTurn(outsider)) === null);
  assert.equal(await activeTurn(encoder), encoderTurn, "outsider: the encode turn stopped");
  assert.deepEqual(terminatedCommands(refusedFrom), [], "outsider: a refused stop ended a command");

  const agentStopFrom = protocol().length;
  await runCauseEffect(agents.sendMessage({ agentId: director, text: `CALL:interrupt_agent:${encoder}` }));
  const stopped = await waitFor("director: the interrupt_agent result", () =>
    toolResult(agentStopFrom, "interrupt_agent"),
  );
  assert.ok(stopped.includes(encoderTurn), `director: the stop did not interrupt the encode turn: ${stopped}`);
  await checkCase("agent stop", agentStopFrom, [encoderThread], ["encode-child", "encode-job"], ["preview-server"]);
  await waitFor("director: idle after the encode stop", async () => (await activeTurn(director)) === null);
  assert.equal(await activeTurn(encoder), null, "encoder: works again after the agent stop");
  assert.deepEqual(promptsOf(encoderThread, agentStopFrom), [], "encoder: the agent stop started a turn");
  for (const text of ["What is next?", "And after that?"]) {
    const receipt = await runCauseEffect(agents.sendMessage({ agentId: encoder, text }));
    await waitFor(`encoder: ${text}`, () => deliveryStatus(receipt.deliveries[0]?.id ?? "") === "completed");
  }
  const prompts = promptsOf(encoderThread, agentStopFrom);
  report.promptsAfterAgentStop = prompts;
  assert.equal(prompts.length, 2, "encoder: a turn ran that no message asked for");
  const [firstPrompt = "", secondPrompt = ""] = prompts;
  assert.ok(firstPrompt.includes("What is next?"), "encoder: the first turn is not the user's message");
  for (const part of ["Director", "Stop the encode.", "Do not resume that work"])
    assert.ok(firstPrompt.includes(part), `encoder: the stop note misses: ${part}`);
  assert.equal(firstPrompt.split("</openbot_stop>").length, 2, "encoder: the reason closes the stop note");
  assert.ok(!secondPrompt.includes("<openbot_stop>"), "encoder: the stop note came twice");
  const shown = await runCauseEffect(agents.readConversation(encoder));
  assert.ok(!JSON.stringify(shown.messages).includes("openbot_stop"), "encoder: the chat shows the stop note");

  await sendRequest(director, encoder);
  await waitFor("encoder: the second encode turn", () => activeTurn(encoder));
  await stopResult(await askToStop(director, encoder));
  await waitFor("encoder: idle after the second stop", async () => (await activeTurn(encoder)) === null);
  await runCauseEffect(agents.deleteAgent(encoder));
  assert.ok(!store.get(encoder), "encoder: not deleted after an agent stop");

  const painter = await startAgent("Painter", "Start the preview server.");
  await waitFor("painter: the server turn ends", () => serverTurnEnded(painter, "The preview server runs."));
  await holdStart(painter);
  await runCauseEffect(agents.sendMessage({ agentId: painter, text: "Render the video." }));
  await waitFor("painter: the user's turn is starting", () => startIsHeld(painter));
  const directorRequest = await sendRequest(director, painter);
  const outsiderRequest = await sendRequest(outsider, painter);
  const startingStopFrom = await askToStop(director, painter);
  await waitFor(
    "director: the queued request ends during the start",
    () => deliveryStatus(directorRequest) === "cancelled",
  );
  assert.equal(toolResult(startingStopFrom, "interrupt_agent"), null, "director: the stop did not wait for the start");
  assert.equal(deliveryStatus(outsiderRequest), "queued", "director: the stop changed another agent's request");
  rmSync(heldThreadPath);
  const startingStop = await stopResult(startingStopFrom);
  assert.equal(startingStop.cancelledMessages, 1, "director: wrong number of cancelled requests");
  const paintTurn = await waitFor("painter: the user's turn runs", () => activeTurn(painter));
  assert.equal(deliveryStatus(outsiderRequest), "queued", "director: the stop released another agent's request");
  report.starts.push({ name: "agent stop during a start", ...startingStop });

  const sketcher = await startAgent("Sketcher", "Start the preview server.");
  await waitFor("sketcher: the server turn ends", () => serverTurnEnded(sketcher, "The preview server runs."));
  await waitFor("director: idle after the stop", async () => (await activeTurn(director)) === null);
  await holdStart(sketcher);
  const returnedRequest = await sendRequest(director, sketcher);
  await waitFor("sketcher: the director's turn is starting", () => startIsHeld(sketcher));
  const laterRequest = await sendRequest(director, sketcher);
  const returnedStopFrom = await askToStop(director, sketcher);
  await waitFor("director: the later request ends", () => deliveryStatus(laterRequest) === "cancelled");
  assert.equal(deliveryStatus(returnedRequest), "starting", "director: the first request is not starting");
  writeFileSync(refuseStartPath, "");
  rmSync(heldThreadPath);
  const returnedStop = await stopResult(returnedStopFrom);
  assert.equal(deliveryStatus(returnedRequest), "cancelled", "director: a request that returned to the queue stayed");
  assert.equal(returnedStop.cancelledMessages, 2, "director: the returned request was not counted");
  report.starts.push({ name: "agent stop of a request that returns to the queue", ...returnedStop });
  await runCauseEffect(agents.interrupt(painter, paintTurn));

  const narrator = await startAgent("Narrator", "Start the preview server.");
  await waitFor("narrator: the server turn ends", () => serverTurnEnded(narrator, "The preview server runs."));
  const recipientAgentIds = [narrator];
  const threadStart = await sendThreadMessage(director, {
    recipientAgentIds,
    text: "Encode the clip.",
    newThreadTitle: "Clip",
  });
  const startDelivery = deliveryOf(narrator, threadStart);
  await waitFor("narrator: the thread runs", () => deliveryStatus(startDelivery) === "running");
  const taskId = mailbox.taskIdForDelivery(startDelivery);
  assert.ok(taskId, "narrator: the request did not start a thread");
  const followUp = await sendThreadMessage(director, {
    recipientAgentIds,
    text: "Encode the trailer too.",
    replyToMessageId: threadStart,
  });
  const note = await sendThreadMessage(director, {
    recipientAgentIds,
    text: "Use the short title.",
    replyToMessageId: threadStart,
    expectsReply: false,
  });
  await runCauseEffect(
    mailbox.enqueue({
      sender: { kind: "agent", agentId: narrator },
      senderTaskId: taskId,
      recipientAgentIds: [director],
      text: "Which format?",
      replyToMessageId: null,
      idempotencyKey: "narrator-question",
    }),
  );
  await runCauseEffect(agents.sendMessage({ agentId: director, text: "Answer the narrator." }));
  const threadMessages = new Set([followUp, note]);
  const directorAnswer = await waitFor("narrator: the director's answer waits in the thread", () =>
    mailbox
      .queuedTaskMessages(narrator, taskId)
      .map(({ deliveryId }) => mailbox.getDelivery(deliveryId)?.delivery)
      .find(
        (delivery) =>
          delivery?.sender.kind === "agent" &&
          delivery.sender.agentId === director &&
          !threadMessages.has(delivery.messageId),
      ),
  );
  await runCauseEffect(agents.sendMessage({ agentId: narrator, text: "Keep the captions.", taskId }));
  const userThread = await runCauseEffect(agents.startTask({ agentId: narrator, text: "Render the video." }));
  await waitFor("narrator: the user's thread runs", () => mailbox.taskBusy(narrator, userThread.id));
  const userThreadQuestion = await runCauseEffect(
    mailbox.enqueue({
      sender: { kind: "agent", agentId: narrator },
      senderTaskId: userThread.id,
      recipientAgentIds: [director],
      text: "Which size?",
      replyToMessageId: null,
      idempotencyKey: "narrator-user-thread-question",
    }),
  );
  const userThreadAnswer = await sendThreadMessage(director, {
    recipientAgentIds,
    text: "Use the large size.",
    replyToMessageId: userThreadQuestion.messageId,
  });
  assert.equal(
    mailbox.taskIdForDelivery(deliveryOf(narrator, userThreadAnswer)),
    userThread.id,
    "director: the answer did not go to the user's thread",
  );
  const threadStop = await stopResult(await askToStop(director, narrator));
  assert.equal(threadStop.cancelledMessages, 2, `director: wrong number of thread requests: ${threadStop.answer}`);
  for (const messageId of threadMessages)
    assert.equal(deliveryStatus(deliveryOf(narrator, messageId)), "cancelled", "director: a thread request stayed");
  assert.equal(deliveryStatus(startDelivery), "running", "director: the running thread changed");
  assert.equal(deliveryStatus(directorAnswer.id), "queued", "director: the stop cancelled its answer");
  assert.equal(
    deliveryStatus(deliveryOf(narrator, userThreadAnswer)),
    "queued",
    "director: the stop cancelled its answer to the user's thread",
  );
  assert.ok(
    mailbox.queuedTaskMessages(narrator, taskId).some(({ text }) => text === "Keep the captions."),
    "director: the user's thread message did not stay",
  );
  report.starts.push({ name: "agent stop of requests that wait in a thread", ...threadStop });
  report.passed = true;
} catch (error) {
  report.error = error instanceof Error ? (error.stack ?? error.message) : String(error);
  process.exitCode = 1;
} finally {
  await runCauseEffect(agents.stop()).catch(() => {});
  database.close();
  mkdirSync(OUT, { recursive: true });
  writeFileSync(join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
  await rm(root, { recursive: true, force: true });
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
}
