import { readFileSync } from "node:fs";
import { type AcpHandler, logEntry, serveFakeAcpAgent } from "../acp-agent";

const MODEL = "opencode/big-pickle";
const WINDOW_TOKENS = 200_000;
const FULL_TOKENS = 180_000;
const COMPACTED_TOKENS = 20_000;
const NEARLY_FULL_TOKENS = 150_000;
const LONG_TURN_TOKENS = [FULL_TOKENS, NEARLY_FULL_TOKENS];

const VERSION = process.env.FAKE_VERSION ?? "2.4.5";

if (process.argv.includes("--version")) {
  process.stdout.write(`${VERSION}\n`);
  process.exit(0);
}

const models = new Map<string, string>();
const setup = (sessionId: string | undefined) => ({
  sessionId,
  models: {
    availableModels: [
      { modelId: MODEL, name: "Big Pickle" },
      { modelId: "opencode/no-window", name: "No window" },
      { modelId: "ollama/slow", name: "Slow local" },
      { modelId: "ollama/slow:cloud", name: "Slow cloud" },
    ],
    currentModelId: models.get(sessionId ?? "") ?? MODEL,
  },
});
const failing = new Set<string>();
const nothingToCompact = new Set<string>();
const small = new Set<string>();
const compactsOnce = new Set<string>();
const nearlyFull = new Set<string>();
const UNMARKED = {
  "Unmarked summary.": { before: FULL_TOKENS, summary: "## Goal\n- Unmarked summary text", used: FULL_TOKENS },
  "Unmarked refusal.": { before: FULL_TOKENS, summary: "", used: 0 },
  "Unmarked cut.": { before: FULL_TOKENS, summary: "## Goal\n- Unmarked summary text", used: 0 },
  "Unmarked uncounted.": { before: 0, summary: "## Goal\n- Unmarked summary text", used: 0 },
};
type UnmarkedCompaction = (typeof UNMARKED)[keyof typeof UNMARKED];
const unmarked = new Map<string, UnmarkedCompaction>();
const noWindow = new Set<string>();
const longTurns = new Map<string, number>();
const slow = new Map<string, number>();
const stopSlow = new Map<string, () => void>();
let sessions = 0;
let compactions = 0;

function compactionError(sessionId: string) {
  if (nothingToCompact.has(sessionId)) return { type: "compaction.unavailable", message: "Nothing to compact yet" };
  if (failing.has(sessionId)) return { type: "compaction.failed", message: "The summary failed." };
  return null;
}

function restoreAlreadyCompact(sessionId: string) {
  const compact = readFileSync(process.env.FAKE_LOG ?? "", "utf8")
    .split("\n")
    .some((line) => line.includes(`"${sessionId}"`) && line.includes("Already compact."));
  if (!compact) return;
  nothingToCompact.add(sessionId);
  small.add(sessionId);
}

logEntry({ event: "start", pid: process.pid });
const handlers: Readonly<Record<string, AcpHandler>> = {
  initialize: (request, peer) =>
    peer.reply(request, {
      protocolVersion: 1,
      ...(process.env.FAKE_VERSION ? { agentInfo: { name: "OpenCode", version: VERSION } } : {}),
      agentCapabilities: { loadSession: true },
      authMethods: [],
    }),
  "session/new": (request, peer) => {
    sessions += 1;
    const sessionId = `s-${process.pid}-${sessions}`;
    logEntry({ event: "session-new", sessionId });
    peer.reply(request, setup(sessionId));
  },
  "session/load": (request, peer) => {
    logEntry({ event: "session-load", sessionId: request.params.sessionId });
    restoreAlreadyCompact(request.params.sessionId ?? "");
    peer.reply(request, setup(request.params.sessionId));
  },
  "session/set_model": (request, peer) => {
    models.set(request.params.sessionId ?? "", request.params.modelId ?? MODEL);
    peer.reply(request, {});
  },
  "session/list": (request, peer) => peer.reply(request, { sessions: [] }),
  "session/prompt": (request, peer) => {
    const sessionId = request.params.sessionId ?? "";
    const blocks = request.params.prompt ?? [];
    const first = blocks[0]?.text ?? "";
    if (first.startsWith("/compact")) {
      compactions += 1;
      const slowMs = slow.get(sessionId);
      if (slowMs !== undefined) {
        const timer = setTimeout(() => {
          peer.update(sessionId, {
            sessionUpdate: "session_info_update",
            _meta: {
              "opencode/compaction": {
                status: "completed",
                messageId: `msg-compaction-${compactions}`,
                reason: "manual",
              },
            },
          });
          peer.reply(request, { stopReason: "end_turn" });
        }, slowMs);
        stopSlow.set(sessionId, () => {
          clearTimeout(timer);
          peer.reply(request, { stopReason: "cancelled" });
        });
        return;
      }
      const error = compactionError(sessionId);
      logEntry({ event: "compact", sessionId, blocks: blocks.length, text: first, failed: error !== null });
      if (noWindow.has(sessionId)) {
        peer.say(sessionId, "## Goal\n- Unmarked summary text");
        peer.reply(request, { stopReason: "end_turn" });
        return;
      }
      const old = unmarked.get(sessionId);
      if (old) {
        if (old.summary) peer.say(sessionId, old.summary);
        peer.update(sessionId, { sessionUpdate: "usage_update", used: old.used, size: WINDOW_TOKENS });
        peer.reply(request, { stopReason: "end_turn" });
        return;
      }
      peer.update(sessionId, {
        sessionUpdate: "session_info_update",
        _meta: {
          "opencode/compaction": {
            status: error ? "failed" : "completed",
            messageId: `msg-compaction-${compactions}`,
            reason: "manual",
            ...(error ? { error } : {}),
          },
        },
      });
      if (!error && compactsOnce.has(sessionId)) nothingToCompact.add(sessionId);
      else if (!error && !longTurns.has(sessionId))
        peer.update(sessionId, { sessionUpdate: "usage_update", used: COMPACTED_TOKENS, size: WINDOW_TOKENS });
      peer.reply(request, { stopReason: "end_turn" });
      return;
    }
    const text = blocks.map((block) => block.text ?? "").join(" ");
    if (text.includes("Fail first.")) failing.add(sessionId);
    if (text.includes("Already compact.") || text.includes("Too small.")) nothingToCompact.add(sessionId);
    if (text.includes("Already compact.")) small.add(sessionId);
    if (text.includes("Compacts once.")) compactsOnce.add(sessionId);
    if (text.includes("Nearly full.")) {
      nothingToCompact.add(sessionId);
      nearlyFull.add(sessionId);
    }
    for (const [name, compaction] of Object.entries(UNMARKED))
      if (text.includes(name)) unmarked.set(sessionId, compaction);
    const slowSummary = /Slow summary (\d+)\./u.exec(text);
    if (slowSummary) {
      slow.set(sessionId, Number(slowSummary[1]));
      small.add(sessionId);
    }
    logEntry({ event: "prompt", sessionId, text: text.slice(-120) });
    peer.say(sessionId, "Done.");
    if (text.includes("No window.")) noWindow.add(sessionId);
    if (noWindow.has(sessionId)) {
      const inputTokens = text.includes("Outgrow the window.")
        ? 1.5 * WINDOW_TOKENS
        : text.includes("After the summary.")
          ? COMPACTED_TOKENS
          : FULL_TOKENS;
      peer.reply(request, {
        stopReason: "end_turn",
        usage: { inputTokens, outputTokens: 40, totalTokens: inputTokens + 40 },
      });
      return;
    }
    const longTurn = longTurns.get(sessionId) ?? 0;
    if (text.includes("Long turn.")) {
      longTurns.set(sessionId, longTurn + 1);
      const used = LONG_TURN_TOKENS[longTurn % LONG_TURN_TOKENS.length] ?? FULL_TOKENS;
      peer.update(sessionId, { sessionUpdate: "usage_update", used, size: WINDOW_TOKENS });
      peer.reply(request, { stopReason: "end_turn" });
      return;
    }
    const used =
      text.includes("After the summary.") || small.has(sessionId)
        ? COMPACTED_TOKENS
        : text.includes("Known window.") || nearlyFull.has(sessionId)
          ? NEARLY_FULL_TOKENS
          : (unmarked.get(sessionId)?.before ?? FULL_TOKENS);
    peer.update(sessionId, { sessionUpdate: "usage_update", used, size: WINDOW_TOKENS });
    peer.reply(request, { stopReason: "end_turn" });
  },
};
serveFakeAcpAgent(handlers, {
  onNotification: (method, params) => {
    if (method === "session/cancel") stopSlow.get(params.sessionId ?? "")?.();
  },
});
