import { existsSync, readFileSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";
import { type AcpPeer, type AcpRequest, logEntry, promptText, serveFakeAcpAgent } from "../acp-agent";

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
const holdsPrompt = process.env.FAKE_HOLD_PROMPT === "1";
const usageBefore = process.env.FAKE_USAGE_BEFORE ?? "";
const usedTokens = Number(process.env.FAKE_USED ?? 100);
const sessions = new Map<string, { cwd: string; updatedAt: number; commandAt: number | null; finished: boolean }>();
let opened = 0;
let replies = 0;
const heldPrompts = new Map<string, AcpRequest>();
const followedSessions = new Map<string, AcpPeer>();
const backupSessions = new Set<string>();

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

function followHeldCommand(peer: AcpPeer, sessionId: string): void {
  const poll = setInterval(() => {
    if (takeSignal(sessionId, "status")) {
      sayResponse(peer, sessionId, "\n\nThe command still runs.");
    }
    if (takeSignal(sessionId, "step")) {
      peer.update(sessionId, {
        sessionUpdate: "tool_call",
        toolCallId: "tool-late",
        title: "cat notes.txt",
        kind: "execute",
        status: "in_progress",
        rawInput: { CommandLine: "cat notes.txt" },
      });
      peer.update(sessionId, { sessionUpdate: "tool_call_update", toolCallId: "tool-late", status: "completed" });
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
  if (followedSessions.has(sessionId)) {
    if (word === "slowly") return;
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
  sayResponse(peer, sessionId, "The report is ready.");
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
      const sessionId = `agy-${process.pid}-${opened}`;
      sessions.set(sessionId, {
        cwd: request.params.cwd ?? "",
        updatedAt: Date.now(),
        commandAt: null,
        finished: false,
      });
      peer.reply(request, { sessionId, models: MODELS });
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
      peer.reply(request, { models: MODELS });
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
      if (text.endsWith("linger") && session) {
        session.commandAt = Date.now();
        session.finished = false;
        startCommand(peer, sessionId, COMMAND);
        peer.say(sessionId, "The report is ready.");
        peer.update(sessionId, { sessionUpdate: "usage_update", used: 100, size: 1000 });
      } else if (text.includes("<openbot_background_wake>") && finishedCommand(sessionId)) {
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
      if (method !== "session/cancel" || !held) return;
      heldPrompts.delete(sessionId);
      followedSessions.get(sessionId)?.reply(held, { stopReason: "cancelled" });
    },
  },
);
