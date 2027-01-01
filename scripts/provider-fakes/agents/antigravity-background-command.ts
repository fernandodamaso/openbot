import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import {
  type AcpParams,
  type AcpPeer,
  type AcpRequest,
  logEntry,
  mcpRequest,
  promptText,
  serveFakeAcpAgent,
  toolPage,
} from "../acp-agent";

const BACKUP_MODEL = "gemini-backup";
const MODELS = {
  availableModels: [
    { modelId: "gemini-fake", name: "Gemini Fake" },
    ...(process.env.FAKE_BACKUP_MODEL === "1" ? [{ modelId: BACKUP_MODEL, name: "Gemini Backup" }] : []),
  ],
  currentModelId: "gemini-fake",
};
const COMMAND = "tool-linger";
const SECOND_COMMAND = "tool-linger-2";
const LATER_THAN_POLL_MS = 2_300;
const ownReply = process.env.FAKE_OWN_REPLY === "1";
const silentWake = process.env.FAKE_SILENT_WAKE === "1";
const reportsEnd = process.env.FAKE_UNREPORTED_END !== "1";
const stepAfterReply = process.env.FAKE_STEP_AFTER_REPLY === "1";
const holdsPrompt = process.env.FAKE_HOLD_PROMPT === "1";
const chatFiles = process.env.FAKE_CHAT_FILES ?? "";
const usageBefore = process.env.FAKE_USAGE_BEFORE ?? "";
const usedTokens = Number(process.env.FAKE_USED ?? 100);
const sessions = new Map<string, { cwd: string; updatedAt: number; commandAt: number | null; finished: boolean }>();
let opened = 0;
let replies = 0;
const heldPrompts = new Map<string, AcpRequest>();
const followedSessions = new Map<string, AcpPeer>();
const backupSessions = new Set<string>();
const sessionServers = new Map<string, AcpParams["mcpServers"]>();

const flag = (name: string) => process.argv.find((arg) => arg.startsWith(`${name}=`))?.slice(name.length + 1) ?? "";

function saveStep(sessionId: string): void {
  if (!chatFiles) return;
  const folder = join(flag("--gemini-dir"), flag("--app-data-dir"), "conversations");
  mkdirSync(folder, { recursive: true });
  const file = join(folder, `${sessionId}.db`);
  if (chatFiles === "damaged") {
    writeFileSync(file, "This file is not a database.");
    return;
  }
  const database = new DatabaseSync(file);
  database.exec("CREATE TABLE IF NOT EXISTS steps (idx integer PRIMARY KEY); INSERT INTO steps DEFAULT VALUES");
  database.close();
}

function replyAfterCommand(peer: AcpPeer, sessionId: string): void {
  peer.update(sessionId, { sessionUpdate: "tool_call_update", toolCallId: COMMAND, status: "completed" });
  peer.say(sessionId, "The command finished by itself.");
  peer.update(sessionId, { sessionUpdate: "usage_update", used: 100, size: 1000 });
}

function finishedCommand(sessionId: string, peer?: AcpPeer): boolean {
  const session = sessions.get(sessionId);
  if (!session) return false;
  const finish = join(process.env.FAKE_FINISH_DIR ?? "", sessionId);
  if (session.commandAt !== null && existsSync(finish) && statSync(finish).mtimeMs >= session.commandAt) {
    session.commandAt = null;
    session.finished = true;
    session.updatedAt += 1_000;
    saveStep(sessionId);
    logEntry({ event: "command-finished", sessionId });
    if (ownReply && peer) setTimeout(() => replyAfterCommand(peer, sessionId), 500);
  }
  return session.finished;
}

function endResponse(peer: AcpPeer, sessionId: string): void {
  peer.update(sessionId, { sessionUpdate: "usage_update", used: usedTokens, size: 1000 });
}

function sayResponse(peer: AcpPeer, sessionId: string, text: string): void {
  const usageAt = usageBefore === "text" ? 0 : usageBefore === "last-chunk" ? Math.ceil(text.length / 2) : text.length;
  if (usageAt > 0) peer.say(sessionId, text.slice(0, usageAt));
  endResponse(peer, sessionId);
  if (usageAt < text.length) peer.say(sessionId, text.slice(usageAt));
}

function answerPrompt(peer: AcpPeer, request: AcpRequest): void {
  replies += 1;
  logEntry({ event: "answered", sessionId: request.params.sessionId });
  peer.reply(request, {
    stopReason: "end_turn",
    usage: { inputTokens: replies, outputTokens: 1, totalTokens: replies + 1 },
  });
}

function takeSignal(sessionId: string, name: string): boolean {
  const path = join(process.env.FAKE_FINISH_DIR ?? "", `${sessionId}.${name}`);
  if (!existsSync(path)) return false;
  rmSync(path);
  return true;
}

function runLateStep(peer: AcpPeer, sessionId: string, toolCallId = "tool-late"): void {
  peer.update(sessionId, {
    sessionUpdate: "tool_call",
    toolCallId,
    title: "cat notes.txt",
    kind: "execute",
    status: "in_progress",
    rawInput: { CommandLine: "cat notes.txt" },
  });
  peer.update(sessionId, { sessionUpdate: "tool_call_update", toolCallId, status: "completed" });
}

function replyInSteps(peer: AcpPeer, sessionId: string): void {
  for (const [index, text] of ["I check the orders.", "The orders are read.", "All 12 orders are paid."].entries()) {
    sayResponse(peer, sessionId, text);
    runLateStep(peer, sessionId, `tool-reply-${index}`);
  }
  endResponse(peer, sessionId);
}

function followHeldCommand(peer: AcpPeer, sessionId: string): void {
  const poll = setInterval(() => {
    if (takeSignal(sessionId, "status")) {
      sayResponse(peer, sessionId, "\n\nThe command still runs.");
    }
    if (takeSignal(sessionId, "step")) {
      runLateStep(peer, sessionId);
      sayResponse(peer, sessionId, "One more fact.");
    }
    if (takeSignal(sessionId, "answer")) {
      sayResponse(peer, sessionId, "The slow answer.");
    }
    if (takeSignal(sessionId, "second-end")) {
      peer.update(sessionId, { sessionUpdate: "tool_call_update", toolCallId: SECOND_COMMAND, status: "completed" });
      sayResponse(peer, sessionId, "The second command finished.");
    }
    if (takeSignal(sessionId, "both-end")) {
      peer.update(sessionId, { sessionUpdate: "tool_call_update", toolCallId: COMMAND, status: "completed" });
      peer.update(sessionId, { sessionUpdate: "tool_call_update", toolCallId: SECOND_COMMAND, status: "completed" });
      sayResponse(peer, sessionId, "The first command finished.");
    }
    const limit = join(process.env.FAKE_FINISH_DIR ?? "", `${sessionId}.limit-end`);
    if (existsSync(limit)) {
      const notice = readFileSync(limit, "utf8");
      rmSync(limit);
      clearInterval(poll);
      peer.update(sessionId, { sessionUpdate: "tool_call_update", toolCallId: COMMAND, status: "completed" });
      peer.say(sessionId, notice);
      const open = heldPrompts.get(sessionId);
      heldPrompts.delete(sessionId);
      if (open) answerPrompt(peer, open);
      return;
    }
    const silent = takeSignal(sessionId, "silent-end");
    const failed = takeSignal(sessionId, "failed-end");
    const last = takeSignal(sessionId, "last-answer");
    if (!silent && !failed && !last && !takeSignal(sessionId, "end")) return;
    clearInterval(poll);
    if (!last) peer.update(sessionId, { sessionUpdate: "tool_call_update", toolCallId: COMMAND, status: "completed" });
    if (!silent && !failed) {
      if (heldPrompts.has(sessionId)) sayResponse(peer, sessionId, "\n\nThe command finished by itself.");
      else peer.say(sessionId, "\n\nThe command finished by itself.");
    }
    if (stepAfterReply) {
      runLateStep(peer, sessionId);
      endResponse(peer, sessionId);
    }
    const held = heldPrompts.get(sessionId);
    heldPrompts.delete(sessionId);
    if (held && failed) peer.fail(held, { code: -32603, message: "The follow-up failed." });
    else if (held) answerPrompt(peer, held);
  }, 25);
}

function startCommand(peer: AcpPeer, sessionId: string, toolCallId: string): void {
  peer.update(sessionId, {
    sessionUpdate: "tool_call",
    toolCallId,
    title: "ffprobe -",
    kind: "execute",
    status: "in_progress",
    rawInput: { CommandLine: "ffprobe -" },
  });
}

const SELF_WAKE_TOOLS = {
  subagent: { title: "Run invoke_subagent", rawInput: { Prompt: "Read.", Role: "Reader", TypeName: "self" } },
  timer: { title: "Run schedule", rawInput: { DurationSeconds: "900" } },
  daemon: { title: "Run schedule", rawInput: { CronExpression: "*/5 * * * *", IsDaemon: true } },
};

function runSelfWakeTool(peer: AcpPeer, sessionId: string, tool: keyof typeof SELF_WAKE_TOOLS): void {
  const toolCallId = `tool-${tool}`;
  peer.update(sessionId, {
    sessionUpdate: "tool_call",
    toolCallId,
    ...SELF_WAKE_TOOLS[tool],
    kind: "other",
    status: "in_progress",
  });
  if (tool !== "daemon") peer.update(sessionId, { sessionUpdate: "tool_call_update", toolCallId, status: "completed" });
}

function selfWakeTool(text: string): keyof typeof SELF_WAKE_TOOLS | null {
  const word = text.split(/\s/u).at(-1);
  return word === "subagent" || word === "timer" || word === "daemon" ? word : null;
}

interface OpenBotCall {
  name: string;
  arguments: { text?: string; name?: string; arguments?: { text: string } };
}

async function loadOpenBotTools(servers: AcpParams["mcpServers"]): Promise<void> {
  for (const server of servers ?? []) {
    if (!server.name.startsWith("openbot") || !server.url) continue;
    await mcpRequest(server, "initialize", {
      protocolVersion: "2025-06-18",
      capabilities: {},
      clientInfo: { name: "antigravity", version: "1.0.0" },
    });
    const { nextCursor } = toolPage((await mcpRequest(server, "tools/list", {}, 2)).text);
    if (nextCursor) await mcpRequest(server, "tools/list", { cursor: nextCursor }, 3);
  }
}

async function callOpenBot(peer: AcpPeer, sessionId: string, call: OpenBotCall): Promise<void> {
  const server = sessionServers.get(sessionId)?.find(({ name }) => name === "openbot");
  if (!server) return;
  const toolCallId = `tool-openbot-${randomUUID()}`;
  peer.update(sessionId, {
    sessionUpdate: "tool_call",
    toolCallId,
    title: `openbot/${call.name}`,
    kind: "other",
    status: "in_progress",
  });
  await mcpRequest(server, "initialize", {
    protocolVersion: "2025-06-18",
    capabilities: {},
    clientInfo: { name: "antigravity", version: "1.0.0" },
  });
  await mcpRequest(server, "tools/call", call);
  peer.update(sessionId, { sessionUpdate: "tool_call_update", toolCallId, status: "completed" });
}

async function endQuietly(peer: AcpPeer, sessionId: string, answers: boolean): Promise<void> {
  await callOpenBot(peer, sessionId, { name: "routine_no_update", arguments: {} });
  logEntry({ event: "no-update", sessionId });
  if (answers) sayResponse(peer, sessionId, "[[no-update]]");
}

const RESULT_WORDS: ReadonlySet<string> = new Set(["result-blank", "result-silent", "result-refused"]);

async function postResult(peer: AcpPeer, sessionId: string, word: string): Promise<void> {
  const result = { text: word };
  const direct = { name: "channel_result", arguments: result };
  const wrapped = { name: "tool_call", arguments: { name: "openbot.channel_result", arguments: result } };
  await callOpenBot(peer, sessionId, word === "result-silent" ? direct : wrapped);
  logEntry({ event: "result", sessionId });
  if (word !== "result-silent") sayResponse(peer, sessionId, "\n");
}

function promptWhileHeld(request: AcpRequest, peer: AcpPeer, sessionId: string, text: string): void {
  const held = heldPrompts.get(sessionId);
  const word = text.split(/[\s>]/u).at(-1);
  if (word === "crash") process.exit(1);
  if (word === "refuse") {
    peer.fail(request, { code: -32603, message: "The agent waits for a permission." });
    return;
  }
  if (word === "refuse-late") {
    setTimeout(
      () => peer.fail(request, { code: -32603, message: "The agent waits for a permission." }),
      LATER_THAN_POLL_MS,
    );
    return;
  }
  heldPrompts.set(sessionId, request);
  if (held) answerPrompt(peer, held);
  const quiet = word === "quiet" || word === "quiet-silent";
  if (followedSessions.has(sessionId)) {
    if (word === "slowly") return;
    if (word === "steps") return void replyInSteps(peer, sessionId);
    if (quiet) return void endQuietly(peer, sessionId, word === "quiet");
    if (word === "stream") {
      setTimeout(() => peer.say(sessionId, "The long "), LATER_THAN_POLL_MS);
      return;
    }
    if (word === "interrupt") sayResponse(peer, sessionId, "answer.");
    if (word === "quota") {
      peer.say(sessionId, "\n\u26A0 Usage Limit Reached\n\nYou have reached your current quota for this period.");
      return;
    }
    if (word === "break") {
      heldPrompts.delete(sessionId);
      peer.say(sessionId, "Agent execution error: the model failed.");
      answerPrompt(peer, request);
      return;
    }
    if (word === "another") startCommand(peer, sessionId, SECOND_COMMAND);
    sayResponse(peer, sessionId, `Answer to ${word}.`);
    return;
  }
  followedSessions.set(sessionId, peer);
  startCommand(peer, sessionId, COMMAND);
  if (quiet) void endQuietly(peer, sessionId, word === "quiet");
  else if (word && RESULT_WORDS.has(word)) void postResult(peer, sessionId, word);
  else sayResponse(peer, sessionId, "The report is ready.");
  followHeldCommand(peer, sessionId);
}

if (process.argv.includes("--version")) {
  process.stdout.write(`${process.env.FAKE_VERSION ?? "1.5.14"}\n`);
  process.exit(0);
}

serveFakeAcpAgent(
  {
    initialize: (request, peer) =>
      peer.reply(request, {
        protocolVersion: 1,
        agentInfo: { name: "Antigravity ACP Server", version: process.env.FAKE_VERSION ?? "1.5.14" },
        agentCapabilities: { loadSession: true, sessionCapabilities: { resume: {}, list: {} } },
        authMethods: [],
      }),
    "session/new": (request, peer) => {
      opened += 1;
      const sessionId = chatFiles ? randomUUID() : `agy-${process.pid}-${opened}`;
      sessionServers.set(sessionId, request.params.mcpServers);
      sessions.set(sessionId, {
        cwd: request.params.cwd ?? "",
        updatedAt: Date.now(),
        commandAt: null,
        finished: false,
      });
      saveStep(sessionId);
      if (chatFiles === "saved") setInterval(() => finishedCommand(sessionId), 200);
      void loadOpenBotTools(request.params.mcpServers).then(() => peer.reply(request, { sessionId, models: MODELS }));
    },
    "session/resume": (request, peer) => {
      const sessionId = request.params.sessionId ?? "";
      if (!sessions.has(sessionId))
        sessions.set(sessionId, {
          cwd: request.params.cwd ?? "",
          updatedAt: Date.now(),
          commandAt: null,
          finished: false,
        });
      void loadOpenBotTools(request.params.mcpServers).then(() => peer.reply(request, { models: MODELS }));
    },
    "session/set_model": (request, peer) => {
      const sessionId = request.params.sessionId ?? "";
      if (request.params.modelId === BACKUP_MODEL) backupSessions.add(sessionId);
      else backupSessions.delete(sessionId);
      peer.reply(request, {});
    },
    "session/list": (request, peer) => {
      const listed = [...sessions.entries()]
        .filter(([sessionId, session]) => {
          finishedCommand(sessionId, peer);
          return session.cwd === request.params.cwd;
        })
        .map(([sessionId, session]) => ({
          sessionId,
          cwd: session.cwd,
          updatedAt: new Date(session.updatedAt).toISOString(),
        }));
      logEntry({ event: "list" });
      peer.reply(request, { sessions: listed });
    },
    "session/prompt": (request, peer) => {
      const sessionId = request.params.sessionId ?? "";
      const text = promptText(request);
      logEntry({ event: "prompt", sessionId, text });
      if (backupSessions.has(sessionId)) {
        peer.say(sessionId, "The backup finished the work.");
        return answerPrompt(peer, request);
      }
      if (holdsPrompt) return promptWhileHeld(request, peer, sessionId, text);
      const session = sessions.get(sessionId);
      const wakeTool = selfWakeTool(text);
      if (wakeTool) {
        runSelfWakeTool(peer, sessionId, wakeTool);
        peer.say(sessionId, "The report is ready.");
      } else if (text.endsWith("result-blank") && session) {
        session.commandAt = Date.now();
        session.finished = false;
        startCommand(peer, sessionId, COMMAND);
        void postResult(peer, sessionId, "result-blank").then(() => answerPrompt(peer, request));
        return;
      } else if (text.endsWith("linger") && session) {
        session.commandAt = Date.now();
        session.finished = false;
        startCommand(peer, sessionId, COMMAND);
        peer.say(sessionId, "The report is ready.");
        peer.update(sessionId, { sessionUpdate: "usage_update", used: 100, size: 1000 });
        if (stepAfterReply) runLateStep(peer, sessionId);
      } else if (text.endsWith("steps")) {
        replyInSteps(peer, sessionId);
      } else if (text.includes("<openbot_background_wake>") && finishedCommand(sessionId)) {
        if (reportsEnd)
          peer.update(sessionId, { sessionUpdate: "tool_call_update", toolCallId: COMMAND, status: "completed" });
        if (!silentWake) peer.say(sessionId, "The command finished.");
      } else if (text.endsWith("status") && session?.commandAt) {
        session.commandAt = null;
        session.finished = true;
        peer.update(sessionId, { sessionUpdate: "tool_call_update", toolCallId: COMMAND, status: "completed" });
        peer.say(sessionId, "The command already finished.");
      } else peer.say(sessionId, "ok");
      answerPrompt(peer, request);
    },
  },
  {
    onNotification: (method, params) => {
      const sessionId = params.sessionId ?? "";
      const held = heldPrompts.get(sessionId);
      if (method === "session/cancel") logEntry({ event: "cancel", sessionId });
      if (method !== "session/cancel" || !held) return;
      heldPrompts.delete(sessionId);
      followedSessions.get(sessionId)?.reply(held, { stopReason: "cancelled" });
    },
  },
);
