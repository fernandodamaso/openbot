import { existsSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { setTimeout as setTimeoutAsync } from "node:timers/promises";
import type { SessionUpdate } from "@agentclientprotocol/sdk";
import { type AcpPeer, type AcpRequest, logEntry, promptText, serveFakeAcpAgent } from "../acp-agent";

if (process.argv.includes("--version")) {
  process.stdout.write("99.0.0\n");
  process.exit(0);
}

interface HeldPrompt {
  request: AcpRequest;
  peer: AcpPeer;
  onCancel: HeldOnCancel;
}

type HeldOnCancel = "answer" | "confirm" | "tool" | "notice" | "translated-notice" | "retry-notice";

const HELD_PROMPTS: Readonly<Record<string, HeldOnCancel>> = {
  "answer-after-cancel": "answer",
  "confirm-cancel": "confirm",
  "tool-after-cancel": "tool",
  "notice-after-cancel": "notice",
  "translated-notice-after-cancel": "translated-notice",
  "retry-notice-after-cancel": "retry-notice",
};

const INTERRUPTED_NOTICE =
  "⚠️ Your message was interrupted before processing started (likely by a recent /stop). Please send it again.";
const TRANSLATED_INTERRUPTED_NOTICE =
  "⚠️ Ihre Nachricht wurde unterbrochen, bevor die Verarbeitung begonnen hat (wahrscheinlich durch ein kürzliches /stop). Bitte senden Sie sie erneut.";
const RETRY_INTERRUPTED_NOTICE = "Operation interrupted: retrying API call after error (retry 1/3).";

const MODEL_ID = process.env.FAKE_MODEL_ID ?? "fake-alpha";
const MODELS = [{ modelId: MODEL_ID, name: "Fake Alpha" }];
const toolMs = Number(process.env.FAKE_TOOL_MS ?? 0);
const chunkGapMs = Number(process.env.FAKE_CHUNK_GAP_MS ?? 0);
const quietMs = Number(process.env.FAKE_QUIET_MS ?? 0);
const retryMs = Number(process.env.FAKE_RETRY_MS ?? 0);
const rateRetryMs = Number(process.env.FAKE_RATE_RETRY_MS ?? 0);
const compactMs = Number(process.env.FAKE_COMPACT_MS ?? 0);
const loadSession = process.env.FAKE_NO_LOAD !== "1";
const silentNew = process.env.FAKE_SILENT_NEW === "1";
const sessionCapabilities = process.env.FAKE_RESUME === "1" ? { sessionCapabilities: { resume: {} } } : {};
const resumeDelayMs = Number(process.env.FAKE_RESUME_DELAY_MS ?? 0);
const NO_SESSION_ID = "00000000-0000-0000-0000-000000000000";
const checkAnswer = process.env.FAKE_CHECK ?? "answer";
const holdRestore = process.env.FAKE_HOLD_RESTORE;
const openCodeDatabase = process.env.FAKE_OPENCODE_DB;
const resumed = new Set<string>();
const held = new Map<string, HeldPrompt>();
let count = 0;

const CODE_COMMAND = 'return await tools.shell({ command: "backup.sh" })';

function openStep(
  toolCallId: string,
  title: string,
  kind: "execute" | "other",
  status: "pending" | "in_progress" = "in_progress",
  rawInput: Readonly<Record<string, string | boolean>> = {},
): SessionUpdate {
  return { sessionUpdate: "tool_call", toolCallId, title, kind, status, rawInput };
}

const OPEN_STEPS: Readonly<Record<string, SessionUpdate>> = {
  command: openStep("open-command", "backup.sh", "execute"),
  daemon: openStep("open-daemon", "dev-server.sh", "execute", "in_progress", { IsDaemon: true }),
  "unstarted-command": openStep("open-unstarted", "shell", "execute", "pending", { command: "backup.sh" }),
  "code-app": openStep("open-code-app", "execute", "other", "in_progress", {
    code: 'return await tools.figma.get_file({ key: "design" })',
  }),
  app: openStep("open-app", "Read design file", "other"),
};

function sameStepInput(input: string, step: number): Readonly<Record<string, string>> {
  if (input === "empty") return {};
  if (input === "input") return { path: "missing.txt" };
  return input === "shell" ? { command: `make part-${step}` } : { [`path${step % 3}`]: `missing-${step}.txt` };
}

function storeReply(sessionId: string, callIds: readonly string[], status: "completed" | "error"): void {
  if (!openCodeDatabase) return;
  const database = new DatabaseSync(openCodeDatabase);
  database.exec(`PRAGMA busy_timeout = 5000; PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS session_message (seq INTEGER PRIMARY KEY, id, session_id, type, time_created);
    CREATE TABLE IF NOT EXISTS session_part (message_id, call_id, data)`);
  const id = `reply-${process.pid}-${count}`;
  database
    .prepare("INSERT INTO session_message (id, session_id, type, time_created) VALUES (?, ?, 'assistant', ?)")
    .run(id, sessionId, Date.now());
  const part = database.prepare("INSERT INTO session_part VALUES (?, ?, ?)");
  for (const callId of callIds) part.run(id, callId, JSON.stringify({ state: { status } }));
  database.close();
}

async function failSameStep(
  request: AcpRequest,
  peer: AcpPeer,
  sessionId: string,
  { input, replies, calls }: { input: string; replies: number; calls: number },
): Promise<void> {
  const [title, kind] = input === "shell" ? (["bash", "execute"] as const) : (["read", "other"] as const);
  for (let reply = 0; reply < replies; reply += 1) {
    count += 1;
    const reused = input === "reused";
    const last = reply === replies - 1;
    const steps = Array.from({ length: reused && !last ? 1 : calls }, (_, call) => ({
      toolCallId: reused ? `call-${call}` : `same-step-${count}-${call}`,
      rawInput: sameStepInput(input, reply * calls + call),
    }));
    const succeeds = reused ? reply > 0 && !last : input === "mixed" && reply % 4 === 3;
    const status = succeeds ? "completed" : "failed";
    storeReply(
      sessionId,
      steps.map((step) => step.toolCallId),
      succeeds ? "completed" : "error",
    );
    const batches = input === "streamed" ? steps.map((step) => [step]) : [steps];
    for (const batch of batches) {
      for (const { toolCallId, rawInput } of batch)
        peer.update(sessionId, openStep(toolCallId, title, kind, "pending", rawInput));
      for (const step of batch) peer.update(sessionId, { sessionUpdate: "tool_call_update", status, ...step });
    }
  }
  peer.say(sessionId, "Recovered");
  await setTimeoutAsync(chunkGapMs);
  peer.say(sessionId, " answer");
  peer.reply(request, { stopReason: "end_turn" });
}

function retryNotice(
  peer: AcpPeer,
  sessionId: string,
  attempt: number | null,
  message = "Timed out waiting for response headers",
  type?: string,
): void {
  const retry = attempt === null ? null : { attempt, error: { message, ...(type ? { type } : {}) } };
  peer.update(sessionId, { sessionUpdate: "session_info_update", _meta: { "opencode/retry": retry } });
}

function grokCompaction(peer: AcpPeer, sessionId: string, sessionUpdate: string): void {
  peer.notify("_x.ai/session_notification", { sessionId, update: { sessionUpdate } });
}

function setup(sessionId: string) {
  return {
    sessionId,
    configOptions: [
      {
        id: "model",
        name: "Model",
        category: "model",
        type: "select",
        currentValue: MODEL_ID,
        options: MODELS.map((model) => ({ value: model.modelId, name: model.name })),
      },
    ],
    models: { availableModels: MODELS, currentModelId: MODEL_ID },
  };
}

function restore(request: AcpRequest, peer: AcpPeer): void {
  const sessionId = request.params.sessionId ?? "";
  if (sessionId === NO_SESSION_ID) {
    answerCheck(request, peer);
    return;
  }
  logEntry({ event: request.method, sessionId });
  if (holdRestore && existsSync(holdRestore)) return;
  if (request.method === "session/resume") resumed.add(sessionId);
  setTimeout(() => peer.reply(request, setup(sessionId)), request.method === "session/resume" ? resumeDelayMs : 0);
}

function answerCheck(request: AcpRequest, peer: AcpPeer): void {
  logEntry({ event: "check" });
  if (checkAnswer === "answer") peer.fail(request, { code: -32603, message: "Failed to read session" });
  if (checkAnswer === "busy") setInterval(() => peer.notify("_fake/working", {}), 100);
}

if (checkAnswer === "noisy") setInterval(() => process.stderr.write("working\n"), 100);

serveFakeAcpAgent(
  {
    initialize: (request, peer) =>
      peer.reply(request, {
        protocolVersion: 1,
        agentInfo: { name: "stall", version: "2.4.5" },
        agentCapabilities: { loadSession, ...sessionCapabilities },
        authMethods: [],
      }),
    "session/new": (request, peer) => {
      count += 1;
      logEntry({ event: "session/new" });
      if (silentNew && count > 1) return;
      peer.reply(request, setup(`s-${process.pid}-${count}`));
    },
    "session/close": (request, peer) => {
      if (!silentNew) peer.reply(request, {});
    },
    "session/load": restore,
    "session/resume": restore,
    "session/list": (request, peer) => peer.reply(request, {}),
    "session/set_config_option": (request, peer) =>
      peer.reply(request, { configOptions: setup(request.params.sessionId ?? "").configOptions }),
    "session/prompt": (request, peer) => {
      const sessionId = request.params.sessionId ?? "";
      const text = promptText(request);
      logEntry({ event: "prompt", sessionId, text });
      if (text === "hang") return;
      if (text === "answer-then-hang") {
        peer.say(sessionId, "partial");
        return;
      }
      const onCancel = HELD_PROMPTS[text];
      if (onCancel) {
        held.set(sessionId, { request, peer, onCancel });
        return;
      }
      if (text === "hang-once" && !resumed.has(sessionId)) {
        peer.update(sessionId, { sessionUpdate: "available_commands_update", availableCommands: [] });
        return;
      }
      if (text === "retry-once") {
        setTimeout(() => {
          retryNotice(peer, sessionId, 2);
          setTimeout(() => {
            peer.say(sessionId, "ok");
            peer.reply(request, { stopReason: "end_turn" });
          }, retryMs);
        }, retryMs);
        return;
      }
      if (text === "retry-forever") {
        for (let attempt = 2; attempt <= 7; attempt += 1)
          setTimeout(
            () => {
              if (attempt > 2) retryNotice(peer, sessionId, null);
              retryNotice(peer, sessionId, attempt);
            },
            retryMs * (attempt - 1),
          );
        return;
      }
      if (text === "compact-slow") {
        grokCompaction(peer, sessionId, "auto_compact_started");
        setTimeout(() => {
          grokCompaction(peer, sessionId, "auto_compact_completed");
          peer.say(sessionId, "ok");
          peer.reply(request, { stopReason: "end_turn" });
        }, compactMs);
        return;
      }
      if (text === "/compact") {
        setTimeout(() => {
          peer.update(sessionId, {
            sessionUpdate: "session_info_update",
            _meta: { "opencode/compaction": { status: "completed", messageId: "msg-compaction", reason: "manual" } },
          });
          peer.reply(request, { stopReason: "end_turn" });
        }, compactMs);
        return;
      }
      if (text === "compact-fail-hang") {
        grokCompaction(peer, sessionId, "auto_compact_started");
        setTimeout(() => grokCompaction(peer, sessionId, "auto_compact_failed"), compactMs);
        return;
      }
      if (text === "retry-rate-limit") {
        for (let attempt = 2; attempt <= 4; attempt += 1)
          setTimeout(
            () => {
              if (attempt > 2) retryNotice(peer, sessionId, null);
              retryNotice(peer, sessionId, attempt, "Rate limit exceeded", "provider.rate-limit");
            },
            rateRetryMs * (attempt - 1),
          );
        setTimeout(() => {
          peer.say(sessionId, "ok");
          peer.reply(request, { stopReason: "end_turn" });
        }, rateRetryMs * 3.5);
        return;
      }
      if (text === "retry-rate-limit-wait") {
        const waitMs = rateRetryMs * 4;
        peer.update(sessionId, {
          sessionUpdate: "session_info_update",
          _meta: {
            "opencode/retry": {
              attempt: 2,
              nextRetryAt: new Date(Date.now() + waitMs).toISOString(),
              error: { type: "provider.rate-limit", message: "Rate limit exceeded" },
            },
          },
        });
        setTimeout(() => {
          peer.say(sessionId, "ok");
          peer.reply(request, { stopReason: "end_turn" });
        }, waitMs);
        return;
      }
      if (text === "vibe-retry") {
        for (let attempt = 1; attempt <= 3; attempt += 1)
          setTimeout(
            () => peer.notify("_session/retrying", { sessionId, category: "server_error", detail: "HTTP 503" }),
            rateRetryMs * attempt,
          );
        setTimeout(() => {
          peer.say(sessionId, "ok");
          peer.reply(request, { stopReason: "end_turn" });
        }, rateRetryMs * 3.5);
        return;
      }
      if (text === "quiet") {
        peer.say(sessionId, "working");
        setTimeout(() => {
          peer.say(sessionId, ", done");
          peer.reply(request, { stopReason: "end_turn" });
        }, quietMs);
        return;
      }
      if (text === "hidden-wait") {
        const toolCallId = "background-job-1";
        peer.update(sessionId, openStep(toolCallId, "`long-job.sh &`", "execute"));
        peer.update(sessionId, { sessionUpdate: "tool_call_update", toolCallId, status: "completed" });
        setTimeout(() => {
          peer.say(sessionId, "job done");
          peer.reply(request, { stopReason: "end_turn" });
        }, quietMs);
        return;
      }
      if (text === "tool-hang") {
        peer.update(sessionId, {
          sessionUpdate: "tool_call",
          toolCallId: "tool-hang-1",
          title: "Read design file",
          kind: "other",
          status: "in_progress",
        });
        return;
      }
      const sameStep = /^same-step:(empty|input|changing|streamed|mixed|shell|reused):(\d+)x(\d+)$/u.exec(text);
      if (sameStep) {
        void failSameStep(request, peer, sessionId, {
          input: sameStep[1] ?? "empty",
          replies: Number(sameStep[2]),
          calls: Number(sameStep[3]),
        });
        return;
      }
      if (text.startsWith("open-steps:")) {
        for (const step of text.slice("open-steps:".length).split("+")) {
          const opened = OPEN_STEPS[step];
          if (opened) peer.update(sessionId, opened);
        }
        return;
      }
      if (text === "code-command") {
        const toolCallId = "code-command-1";
        peer.update(sessionId, openStep(toolCallId, "execute", "other", "in_progress", { code: CODE_COMMAND }));
        peer.update(sessionId, openStep("refused-call", "shell", "execute", "pending"));
        peer.update(sessionId, { sessionUpdate: "tool_call_update", toolCallId: "refused-call", status: "failed" });
        setTimeout(() => {
          peer.update(sessionId, { sessionUpdate: "tool_call_update", toolCallId, status: "completed" });
          peer.say(sessionId, "code done");
          peer.reply(request, { stopReason: "end_turn" });
        }, toolMs);
        return;
      }
      if (text === "tool") {
        peer.update(sessionId, {
          sessionUpdate: "tool_call",
          toolCallId: "tool-1",
          title: "Long build",
          kind: "execute",
          status: "in_progress",
        });
        setTimeout(() => {
          peer.update(sessionId, { sessionUpdate: "tool_call_update", toolCallId: "tool-1", status: "completed" });
          peer.say(sessionId, "tool done");
          peer.reply(request, { stopReason: "end_turn" });
        }, toolMs);
        return;
      }
      if (text === "stream") {
        peer.say(sessionId, "first part");
        setTimeout(() => {
          peer.say(sessionId, ", second part");
          peer.reply(request, { stopReason: "end_turn" });
        }, chunkGapMs);
        return;
      }
      peer.say(sessionId, "ok");
      peer.reply(request, { stopReason: "end_turn" });
    },
  },
  {
    onNotification: (method, params) => {
      if (method !== "session/cancel") return;
      const sessionId = params.sessionId ?? "";
      logEntry({ event: "cancel", sessionId });
      const prompt = held.get(sessionId);
      if (!prompt) return;
      held.delete(sessionId);
      if (prompt.onCancel === "confirm") {
        prompt.peer.reply(prompt.request, { stopReason: "cancelled" });
        return;
      }
      if (prompt.onCancel === "notice" || prompt.onCancel === "retry-notice") {
        prompt.peer.say(sessionId, prompt.onCancel === "notice" ? INTERRUPTED_NOTICE : RETRY_INTERRUPTED_NOTICE);
        prompt.peer.reply(prompt.request, { stopReason: "cancelled" });
        return;
      }
      if (prompt.onCancel === "translated-notice") {
        prompt.peer.say(sessionId, TRANSLATED_INTERRUPTED_NOTICE);
        prompt.peer.reply(prompt.request, { stopReason: "end_turn" });
        return;
      }
      if (prompt.onCancel === "tool")
        prompt.peer.update(sessionId, {
          sessionUpdate: "tool_call",
          toolCallId: "tool-after-cancel-1",
          title: "Run",
          kind: "execute",
          status: "failed",
        });
      else prompt.peer.say(sessionId, "late answer");
      prompt.peer.reply(prompt.request, { stopReason: "end_turn" });
    },
  },
);
