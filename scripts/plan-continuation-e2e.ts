import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { mkdtemp, realpath, rename, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { INPUT_LIMITS } from "@openbot/contracts/input-limits";
import {
  AGENT_PROVIDERS,
  type AgentEvent,
  type BrowserSnapshot,
  type ConversationMessage,
  GEMINI_LIVE_ANSWERED_MARK,
  type GeminiLiveEvent,
  isAgentAnswer,
  latestTurnAnswer,
  NO_ANSWER_NOTICE_ITEM_TYPE,
  PLAN_CONTINUATION_ITEM_TYPE,
  queueWaitCause,
  routineCardMessageId,
  routineReportMessageId,
} from "@openbot/contracts/ipc";
import type { UiBlockSpec } from "@openbot/contracts/ui-blocks";
import { sourceText } from "@openbot/i18n";
import { routineRunDetails } from "@openbot/team-client/agent-tasks";
import { createVisibleMessageSearch } from "@openbot/team-client/conversation-visibility";
import { userErrorMessage } from "@openbot/user-errors";
import { Effect } from "effect";
import { THREAD_TITLE_MARKER } from "../src/backend/agent/thread-title";
import { deliverSnapshot } from "../src/backend/browser-snapshot-delivery";
import type { VaultItems } from "../src/backend/vault-items";
import { readJsonLines } from "./complete-lines";
import { idleAgentBrowser as browser } from "./provider-fakes/host";
import { waitFor } from "./wait-for";

const OUT = resolve(import.meta.dirname, "../.openbot-build/plan-continuation-e2e");
const shardOption = process.argv.find((arg) => arg.startsWith("--shard="))?.slice("--shard=".length);
const [shard = 1, shards = 1] = (shardOption ?? "1/1").split("/").map(Number);
assert.ok(shard >= 1 && shard <= shards, "Pass --shard=<number>/<total>, such as --shard=1/3.");
const reportFile = join(OUT, shards > 1 ? `report-${shard}.json` : "report.json");
let checkNumber = 0;
const root = await mkdtemp(join(tmpdir(), "openbot-plan-continuation-"));
const userData = join(root, "user-data");
const home = join(root, "home");
const fakeCodex = join(root, "codex");
const fakeLog = join(root, "codex.jsonl");
const NOTE_MARKER = "OpenBot note, not a message from the user";
const CHECK_MARKER = "OpenBot finish check";
const ROUTINE_CHECK_MARKER = "OpenBot routine check";
const MESSAGE_CHECK_MARKER = "OpenBot message check";
const CUT_OFF = "Incomplete response returned, reason: max_messages";
const ROUTINE_TOKEN = `sk-ant-api03-${"a1B2".repeat(12)}`;
const STREAM_DROPPED = "stream disconnected before completion: Connection reset by peer (os error 54)";

process.env.HOME = home;
process.env.CODEX_HOME = join(home, ".codex");
process.env.OPENBOT_CODEX_PATH = fakeCodex;
mkdirSync(home, { recursive: true });

const { projectChatMessages } = await import("../apps/mobile/src/features/chat/model/chat-messages");
const desktopProjection = "../src/renderer/src/app-message-projection";
const { toAgentMessages }: { toAgentMessages(messages: readonly ConversationMessage[]): { id: string }[] } =
  await import(desktopProjection);
const { AgentApiKeys } = await import("../src/backend/agent-api-keys");
const { AgentService } = await import("../src/backend/agent-service");
const { RESTART_STOPS_FILE } = await import("../src/backend/agent/restart-stops");
const { AgentStore } = await import("../src/backend/agent-store");
const { runCauseEffect } = await import("../src/backend/effect-boundary");
const { MailboxStore } = await import("../src/backend/mailbox-store");
const { AgentRoutineStore } = await import("../src/backend/agent-routine-store");
const { routineRunAnswer } = await import("../src/backend/agent/routine-run-answer");
const { routineFlowRoutines } = await import("../src/backend/routine-flows/routine-flow-routines");
const { RoutineFlowStore } = await import("../src/backend/routine-flows/routine-flow-store");
const { createRoutineFlows } = await import("../src/backend/routine-flows/routine-flows");
const { RoutineResultStore } = await import("../src/backend/routine-results/routine-result-store");
const { createRoutineResults } = await import("../src/backend/routine-results/routine-results");
const { OpenBotDatabase } = await import("../src/backend/openbot-database");
const { VaultService } = await import("../src/main/vault-service");
const { VaultStore } = await import("../src/main/vault-store");

type StepStatus = "pending" | "inProgress" | "completed";

interface AskedQuestion {
  id: string;
  header: string;
  question: string;
  isSecret?: boolean;
  options?: { label: string }[];
}

interface FakeTurn {
  steps: [string, StepStatus][];
  planUpdate?: "cleared" | "untracked";
  answer?: string;
  noAnswer?: boolean;
  cutOff?: string;
  keepsFailing?: boolean;
  failsOnce?: boolean;
  dropsBeforeOutput?: boolean;
  compacts?: boolean;
  exits?: boolean;
  refusesStart?: boolean;
  attaches?: string[];
  delayMs?: number;
  holdUntil?: string;
  streams?: string[];
  takesSteer?: boolean;
  startsNext?: { afterMs: number; workMs: number; answer: string };
  reportsUsageAfterMs?: number;
  showsCalls?: boolean;
  background?: string;
  subagent?: string;
  later?: string;
  wakes?: (string | string[])[];
  commands?: string[];
  folder?: string;
  searches?: string[];
  acpTools?: string[];
  approvals?: string[];
  exitOn?: "note" | "approval";
  screenshots?: string[];
  snapshots?: string[];
  toolSteps?: {
    namespace: string;
    tool: string;
    arguments: Record<string, string | number | Record<string, string | number>>;
    error?: string;
    result?: string;
  }[];
  calls?: {
    namespace?: string;
    tool: string;
    arguments: Record<string, string | string[] | boolean | AskedQuestion[] | UiBlockSpec>;
  }[];
}

const plan = (...turns: FakeTurn[]) =>
  `<<PLAN${JSON.stringify(turns).replaceAll("<", "\\u003c").replaceAll(">", "\\u003e")}PLAN>>`;

type Verdict =
  | {
      verdict: "done" | "continue" | "user" | "blocked" | "waiting";
      missing?: string;
      onlyMoreSources?: boolean;
      asksApproval?: boolean;
      alreadyApproved?: boolean;
      waitsForUser?: boolean;
      stepNeedsFrom?: string;
      otherSubject?: boolean;
      workVerb?: string;
      onlyFeedback?: boolean;
      delayMs?: number;
    }
  | string;

const messageTo = (agentId: string, text: string) => ({
  tool: "send_message",
  arguments: { recipientAgentIds: [agentId], text },
});
const verdicts = (...answers: Verdict[]) => `<<VERDICT${JSON.stringify(answers)}VERDICT>>`;

const FAKE_CODEX = `#!/usr/bin/env node
const fs = require("node:fs");
if (process.argv.includes("--version")) {
  process.stdout.write("codex-cli 0.160.1\\n");
  process.exit(0);
}
const LOG = ${JSON.stringify(fakeLog)};
const NOTE = ${JSON.stringify(NOTE_MARKER)};
const CHECK = ${JSON.stringify(CHECK_MARKER)};
const ROUTINE_CHECK = ${JSON.stringify(ROUTINE_CHECK_MARKER)};
const MESSAGE_CHECK = ${JSON.stringify(MESSAGE_CHECK_MARKER)};
const config = { config: { mcp_servers: {} }, layers: [{ name: { type: "user", file: "/fake/.codex/config.toml", profile: null }, version: "1", config: { mcp_servers: {} } }] };
let buffer = "";
let threads = 0;
let turns = 0;
const waiting = new Map();
const timers = new Map();
const scripts = new Map();
process.stdout.on("error", (error) => {
  if (error.code === "EPIPE") process.exit(0);
  throw error;
});
const log = (entry) => fs.appendFileSync(LOG, JSON.stringify(entry) + "\\n");
const write = (message) => process.stdout.write(JSON.stringify(message) + "\\n");
const finish = (turn) => {
  timers.delete(turn.turnId);
  if (turn.script.streams && turn.script.streams.length > 0) {
    const delta = turn.script.streams.shift();
    write({ method: "item/agentMessage/delta", params: { threadId: turn.threadId, turnId: turn.turnId, itemId: "message-" + turn.turnId, delta } });
    return timers.set(turn.turnId, setTimeout(() => finish(turn), 30));
  }
  const plan = (turn.script.steps || []).map(([step, status]) => ({ step, status }));
  if (plan.length > 0 || turn.script.planUpdate === "cleared") write({ method: "turn/plan/updated", params: { threadId: turn.threadId, turnId: turn.turnId, plan } });
  if (turn.script.planUpdate === "untracked") write({ method: "turn/plan/updated", params: { threadId: turn.threadId, turnId: turn.turnId, untracked: true } });
  (turn.script.commands || []).forEach((command, index) => {
    const step = { type: "commandExecution", id: "command-" + turn.turnId + "-" + index, command, cwd: turn.script.folder || "/tmp", status: "completed", aggregatedOutput: "", exitCode: 0 };
    write({ method: "item/completed", params: { threadId: turn.threadId, turnId: turn.turnId, item: step } });
  });
  (turn.script.searches || []).forEach((query, index) => {
    const step = { type: "webSearch", id: "search-" + turn.turnId + "-" + index, query, action: { type: "search", query } };
    write({ method: "item/completed", params: { threadId: turn.threadId, turnId: turn.turnId, item: step } });
  });
  (turn.script.acpTools || []).forEach((name, index) => {
    const step = { type: "toolCall", id: "acp-" + turn.turnId + "-" + index, name, toolKind: "other", status: "completed", arguments: { query: "flats" }, result: "No new flat." };
    write({ method: "item/completed", params: { threadId: turn.threadId, turnId: turn.turnId, item: step } });
  });
  (turn.script.screenshots || []).forEach((imageUrl, index) => {
    const step = { type: "dynamicToolCall", id: "screenshot-" + turn.turnId + "-" + index, tool: "browser", arguments: { action: "screenshot" }, status: "completed", success: true, contentItems: [{ type: "inputText", text: "Took a screenshot." }, { type: "inputImage", imageUrl }] };
    write({ method: "item/completed", params: { threadId: turn.threadId, turnId: turn.turnId, item: step } });
  });
  (turn.script.snapshots || []).forEach((text, index) => {
    const step = { type: "dynamicToolCall", id: "snapshot-" + turn.turnId + "-" + index, namespace: "openbot_browser", tool: "snapshot", arguments: { tabId: "receipt" }, status: "completed", success: true, contentItems: [{ type: "inputText", text }] };
    write({ method: "item/completed", params: { threadId: turn.threadId, turnId: turn.turnId, item: step } });
  });
  (turn.script.toolSteps || []).forEach(({ error, result, ...call }, index) => {
    const step = { type: "dynamicToolCall", id: "tool-step-" + turn.turnId + "-" + index, ...call, status: error ? "failed" : "completed", success: !error, contentItems: [{ type: "inputText", text: error || result }] };
    write({ method: "item/completed", params: { threadId: turn.threadId, turnId: turn.turnId, item: step } });
  });
  (turn.script.showsCalls ? turn.shownCalls : []).forEach((call, index) => {
    const step = { type: "dynamicToolCall", id: "call-item-" + turn.turnId + "-" + index, namespace: "openbot", tool: call.tool, arguments: call.arguments, status: "completed", success: true, contentItems: [{ type: "inputText", text: "Sent." }] };
    write({ method: "item/completed", params: { threadId: turn.threadId, turnId: turn.turnId, item: step } });
  });
  const item = { type: "agentMessage", id: "message-" + turn.turnId, text: turn.script.answer || "Done.", phase: "final_answer" };
  if (turn.script.exits) {
    write({ method: "item/agentMessage/delta", params: { threadId: turn.threadId, turnId: turn.turnId, itemId: item.id, delta: "First part" } });
    return setTimeout(() => process.exit(1), 300);
  }
  if (turn.script.cutOff) {
    if (turn.script.compacts) {
      write({ method: "item/completed", params: { threadId: turn.threadId, turnId: turn.turnId, item } });
      write({ method: "item/started", params: { threadId: turn.threadId, turnId: turn.turnId, item: { type: "contextCompaction", id: "compaction-" + turn.turnId } } });
    } else if (!turn.script.dropsBeforeOutput) write({ method: "item/agentMessage/delta", params: { threadId: turn.threadId, turnId: turn.turnId, itemId: item.id, delta: "First part" } });
    write({ method: "error", params: { threadId: turn.threadId, turnId: turn.turnId, willRetry: false, error: { message: turn.script.cutOff, codexErrorInfo: "other" } } });
    return write({ method: "turn/completed", params: { threadId: turn.threadId, turn: { id: turn.turnId, status: "failed", error: { message: turn.script.cutOff } } } });
  }
  if (turn.script.background) write({ method: "openbot/background-work", params: { threadId: turn.threadId, running: true } });
  if (turn.script.subagent) {
    turn.helper = { id: "subagent-" + turn.turnId, title: turn.script.subagent, agentType: null, prompt: null, status: "running", startedAt: new Date().toISOString(), endedAt: null, steps: [], error: null, background: true };
    write({ method: "turn/subagents/updated", params: { threadId: turn.threadId, turnId: turn.turnId, subagents: [turn.helper] } });
  }
  if (!turn.script.noAnswer) write({ method: "item/completed", params: { threadId: turn.threadId, turnId: turn.turnId, item } });
  write({ method: "turn/completed", params: { threadId: turn.threadId, turn: { id: turn.turnId, status: "completed" } } });
  if (turn.script.startsNext) setTimeout(() => startNext(turn), turn.script.startsNext.afterMs);
  if (turn.script.reportsUsageAfterMs) setTimeout(() => write({ method: "thread/tokenUsage/updated", params: { threadId: turn.threadId, turnId: turn.turnId, tokenUsage: { total: { totalTokens: 10 }, last: { totalTokens: 10 }, modelContextWindow: 1000 } } }), turn.script.reportsUsageAfterMs);
  if (turn.script.wakes) wakeAfterJob(turn, 0);
  else if (turn.script.background) finishBackground(turn);
};
const steerable = new Set();
const failing = new Set();
const failedOnce = new Set();
const startNext = ({ threadId, turnId: previousTurnId, script }) => {
  const turnId = "turn-" + process.pid + "-" + (++turns);
  write({ method: "turn/started", params: { threadId, turn: { id: turnId }, unprompted: true, continues: [previousTurnId] } });
  timers.set(turnId, setTimeout(() => {
    timers.delete(turnId);
    write({ method: "item/completed", params: { threadId, turnId, item: { type: "agentMessage", id: "message-" + turnId, text: script.startsNext.answer, phase: "final_answer" } } });
    write({ method: "turn/completed", params: { threadId, turn: { id: turnId, status: "completed" } } });
  }, script.startsNext.workMs));
};
const wakeAfterJob = (turn, index) => {
  const { threadId, script } = turn;
  if (index === script.wakes.length) return;
  if (!fs.existsSync(script.background + "-" + index)) return setTimeout(() => wakeAfterJob(turn, index), 25);
  if (index === script.wakes.length - 1) write({ method: "openbot/background-work", params: { threadId, running: false } });
  const turnId = "turn-" + process.pid + "-" + (++turns);
  write({ method: "turn/started", params: { threadId, turn: { id: turnId }, unprompted: true, continues: [turn.turnId] } });
  [script.wakes[index]].flat().forEach((text, part) => write({ method: "item/completed", params: { threadId, turnId, item: { type: "agentMessage", id: "message-" + turnId + (part ? "-" + part : ""), text, phase: "final_answer" } } }));
  write({ method: "turn/completed", params: { threadId, turn: { id: turnId, status: "completed" } } });
  wakeAfterJob(turn, index + 1);
};
const finishBackground = (turn) => {
  const { threadId, script, helper } = turn;
  if (!fs.existsSync(script.background)) return setTimeout(() => finishBackground(turn), 25);
  if (helper) write({ method: "turn/subagents/updated", params: { threadId, turnId: turn.turnId, subagents: [{ ...helper, status: "completed", endedAt: new Date().toISOString() }] } });
  const turnId = "turn-" + process.pid + "-" + (++turns);
  write({ method: "turn/started", params: { threadId, turn: { id: turnId }, unprompted: true, continues: [turn.turnId] } });
  write({ method: "item/completed", params: { threadId, turnId, item: { type: "agentMessage", id: "message-" + turnId, text: script.later || "Done.", phase: "final_answer" } } });
  write({ method: "turn/completed", params: { threadId, turn: { id: turnId, status: "completed" } } });
  write({ method: "openbot/background-work", params: { threadId, running: false } });
};
const namedCalls = (calls, text) => {
  const named = /recipientAgentIds \\["([^"]+)"\\], replyToMessageId "([^"]+)"/.exec(text);
  return named ? JSON.parse(JSON.stringify(calls).replaceAll("$REQUESTER", named[1]).replaceAll("$REQUEST", named[2])) : [...calls];
};
const planned = (text) => {
  const named = /<<PLAN([\\s\\S]*?)PLAN>>/.exec(text.split("--- current message ---").at(-1).split("--- collaborator message ---").at(-1));
  return named ? JSON.parse(named[1]) : [];
};
const callNext = (turn) => {
  const approval = turn.approvals.shift();
  if (approval !== undefined) {
    const id = "approval-" + turn.turnId + "-" + turn.approvals.length;
    waiting.set(id, turn);
    return write({ id, method: "item/commandExecution/requestApproval", params: { threadId: turn.threadId, turnId: turn.turnId, itemId: "command-" + id, command: approval, cwd: "/tmp", reason: null } });
  }
  const call = turn.calls.shift();
  if (!call) {
    const end = () => timers.set(turn.turnId, setTimeout(() => finish(turn), turn.script.delayMs || 5));
    const hold = turn.script.holdUntil;
    const wait = () => (fs.existsSync(hold) ? end() : timers.set(turn.turnId, setTimeout(wait, 25)));
    return hold ? wait() : end();
  }
  const id = "tool-" + turn.turnId + "-" + turn.calls.length;
  waiting.set(id, turn);
  write({ id, method: "item/tool/call", params: { threadId: turn.threadId, turnId: turn.turnId, callId: "call-" + id, namespace: call.namespace || "openbot", tool: call.tool, arguments: call.arguments } });
};
const answer = (message) => {
  const params = message.params || {};
  switch (message.method) {
    case "initialize": return write({ id: message.id, result: {} });
    case "account/read": return write({ id: message.id, result: { account: { type: "chatgpt", email: "codex@example.com" } } });
    case "account/rateLimits/read": return write({ id: message.id, result: { rateLimits: { limitId: "codex", primary: null, secondary: null }, rateLimitsByLimitId: null } });
    case "model/list": return write({ id: message.id, result: { data: [{ model: "gpt-6-luna", displayName: "GPT-6 Luna" }] } });
    case "plugin/list": return write({ id: message.id, result: { marketplaces: [] } });
    case "config/read": return write({ id: message.id, result: config });
    case "config/batchWrite": return write({ id: message.id, result: {} });
    case "thread/start": return write({ id: message.id, result: { thread: { id: "thread-" + process.pid + "-" + (++threads), turns: [] } } });
    case "thread/resume": return write({ id: message.id, result: { thread: { id: params.threadId, turns: [] } } });
    case "thread/unsubscribe": return write({ id: message.id, result: { status: "Unsubscribed" } });
    case "thread/turns/list":
    case "thread/items/list": return write({ id: message.id, result: { data: [], nextCursor: null } });
    case "thread/read": return write({ id: message.id, result: { thread: { id: params.threadId, turns: [] } } });
    case "turn/start": {
      const text = (params.input || []).map((item) => item.text || "").join("\\n");
      const next = text.includes(NOTE) ? (scripts.get(params.threadId) || [])[0] : text.includes(CHECK) || text.includes(ROUTINE_CHECK) || text.includes(MESSAGE_CHECK) ? undefined : planned(text)[0];
      if (next && next.refusesStart) return write({ id: message.id, error: { code: -32000, message: "The provider refused this turn." } });
      const turnId = "turn-" + process.pid + "-" + (++turns);
      write({ id: message.id, result: { turn: { id: turnId, status: "inProgress", items: [] } } });
      write({ method: "turn/started", params: { threadId: params.threadId, turn: { id: turnId } } });
      if (text.includes(${JSON.stringify(THREAD_TITLE_MARKER)})) {
        return finish({ threadId: params.threadId, turnId, script: { steps: [], answer: '{"title":"Work"}' } });
      }
      if (text.includes(MESSAGE_CHECK)) {
        log({ method: "messageCheck", text });
        const request = /<request>\\n([\\s\\S]*?)\\n<\\/request>/.exec(text)?.[1] || "";
        const work = /<open-work>\\n([\\s\\S]*?)\\n<\\/open-work>/.exec(text)?.[1] || "";
        const disputedMessage = request.includes("Invent a message.") ? "A message that nobody wrote." : /I have finished the texts yet\\./.exec(request)?.[0] || "";
        const answer = JSON.stringify({ disputedMessage, oddWords: disputedMessage && "yet", hasMistake: disputedMessage !== "", disputedWork: /Mark the texts as done\\./.exec(work)?.[0] || "", otherWork: request.includes("Repeat all work.") ? work : /Also .*/.exec(work)?.[0] || "" });
        return finish({ threadId: params.threadId, turnId, script: { steps: [], answer: request.includes("Give no verdict.") ? "No answer." : answer } });
      }
      if (text.includes(ROUTINE_CHECK)) {
        const rest = /<<ROUTINE([\\s\\S]*?)ROUTINE>>/.exec(text);
        const key = rest ? rest[1] : "";
        const earlier = fs.readFileSync(LOG, "utf8").split("\\n").filter(Boolean).map((line) => JSON.parse(line)).filter((entry) => entry.method === "routineCheck" && entry.key === key).length;
        log({ method: "routineCheck", key, text });
        const answers = rest ? JSON.parse(key) : [];
        return finish({ threadId: params.threadId, turnId, script: { steps: [], answer: rest ? JSON.stringify(answers[Math.min(earlier, answers.length - 1)]) : "No answer." } });
      }
      if (text.includes(CHECK)) {
        const named = /<<VERDICT([\\s\\S]*?)VERDICT>>/.exec(text);
        const key = named ? named[1] : "";
        const earlier = fs.existsSync(LOG)
          ? fs.readFileSync(LOG, "utf8").split("\\n").filter(Boolean).map((line) => JSON.parse(line)).filter((entry) => entry.method === "check" && entry.key === key).length
          : 0;
        const answers = named ? JSON.parse(named[1]) : [];
        const chosen = answers[earlier] ?? { verdict: "done" };
        log({ method: "check", key, text });
        const { delayMs, ...verdict } = typeof chosen === "string" ? {} : chosen;
        const answer = typeof chosen === "string" ? chosen : JSON.stringify(verdict);
        const checked = { threadId: params.threadId, turnId, script: { steps: [], answer } };
        return delayMs ? timers.set(turnId, setTimeout(() => finish(checked), delayMs)) : finish(checked);
      }
      const note = text.includes(NOTE);
      if (!note) {
        scripts.set(params.threadId, planned(text));
      }
      const script = (scripts.get(params.threadId) || []).shift() || { steps: [], cutOff: failing.has(params.threadId) ? "The model is broken." : undefined };
      if (script.keepsFailing) failing.add(params.threadId);
      if (script.failsOnce && !failedOnce.has(params.threadId)) script.cutOff = "The model is broken.";
      if (script.failsOnce) failedOnce.add(params.threadId);
      log({ method: "turn", threadId: params.threadId, turnId, note, text });
      const turn = { threadId: params.threadId, turnId, script, calls: namedCalls(script.calls || [], text), approvals: [...(script.approvals || [])] };
      turn.shownCalls = [...turn.calls];
      if (script.takesSteer) steerable.add(turnId);
      return callNext(turn);
    }
    case "turn/steer": {
      if ([...waiting.values()].some((turn) => turn.turnId === params.expectedTurnId && turn.script.exitOn === "note")) process.exit(1);
      if (!steerable.has(params.expectedTurnId)) return write({ id: message.id, error: { code: -32601, message: "Method not found: " + message.method } });
      log({ method: "steer", turnId: params.expectedTurnId, text: (params.input || []).map((item) => item.text || "").join("\\n") });
      write({ id: message.id, result: { turnId: params.expectedTurnId } });
      const joined = { type: "userMessage", id: "user-" + message.id, clientId: params.clientUserMessageId, content: params.input };
      return write({ method: "item/completed", params: { threadId: params.threadId, turnId: params.expectedTurnId, item: joined } });
    }
    case "turn/interrupt": {
      clearTimeout(timers.get(params.turnId));
      timers.delete(params.turnId);
      write({ id: message.id, result: {} });
      return write({ method: "turn/completed", params: { threadId: params.threadId, turn: { id: params.turnId, status: "interrupted" } } });
    }
    default:
      return write({ id: message.id, error: { code: -32601, message: "Method not found: " + message.method } });
  }
};
process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk) => {
  buffer += chunk;
  let newline = buffer.indexOf("\\n");
  while (newline >= 0) {
    const line = buffer.slice(0, newline);
    buffer = buffer.slice(newline + 1);
    if (line) {
      const message = JSON.parse(line);
      if (message.method && message.id !== undefined) answer(message);
      else if (!message.method && waiting.has(message.id)) {
        const turn = waiting.get(message.id);
        waiting.delete(message.id);
        if (String(message.id).startsWith("approval-")) {
          const decision = message.result && message.result.decision;
          log({ method: "approval", decision });
          if (turn.script.exitOn === "approval") process.exit(1);
          write({ method: "item/completed", params: { threadId: turn.threadId, turnId: turn.turnId, item: { type: "commandExecution", id: "command-" + message.id, command: "touch notes.txt", cwd: "/tmp", status: decision === "accept" ? "completed" : "declined", aggregatedOutput: "", exitCode: null } } });
        } else log({ method: "toolResult", result: message.result });
        callNext(turn);
      }
    }
    newline = buffer.indexOf("\\n");
  }
});
`;

const report: {
  checks: { name: string; passed: boolean; detail?: unknown }[];
  notChecked: string[];
  passed: boolean;
  checkedAt?: string;
  error?: string;
} = {
  checks: [],
  notChecked: [
    'a message sent in the short gap before a continuation starts (the check "a message that waits in the queue stops the continuation and runs next" covers the same rule)',
  ],
  passed: false,
};

interface LoggedTurn {
  method: string;
  threadId: string;
  turnId: string;
  note: boolean;
  text: string;
}

const loggedEntries = <T extends { method: string }>(method: T["method"]): T[] =>
  readJsonLines<T>(fakeLog).filter((entry) => entry.method === method);
const loggedTurns = () => loggedEntries<LoggedTurn>("turn");
const loggedChecks = () => loggedEntries<{ method: string; text: string }>("check");
const loggedRoutineChecks = () => loggedEntries<{ method: string; text: string }>("routineCheck");
const loggedMessageChecks = () => loggedEntries<{ method: string; text: string }>("messageCheck");

function earlierStepsOf(checkText: string): string {
  return /<earlier-steps>\n([\s\S]*?)\n<\/earlier-steps>/.exec(checkText)?.[1] ?? "";
}

async function check(name: string, run: () => Promise<unknown>) {
  if (checkNumber++ % shards !== shard - 1) return;
  const detail = await run();
  report.checks.push({ name, passed: true, detail });
}

await writeFile(fakeCodex, FAKE_CODEX, { mode: 0o755 });

function openService(dataPath = userData, vaultItems: VaultItems | null = null, finishCheck = true) {
  const database = new OpenBotDatabase(dataPath);
  const store = new AgentStore(dataPath, home, database);
  const mailbox = new MailboxStore(dataPath, store.sharedRoot, store.database);
  const service: InstanceType<typeof AgentService> = new AgentService({
    store,
    mailbox,
    browser,
    restartStops: {
      file: join(dataPath, RESTART_STOPS_FILE),
      leftPrograms: () => [],
      endedPrograms: () => Effect.succeed([]),
    },
    preferredProvider: "codex",
    offProviders: AGENT_PROVIDERS.filter((provider) => provider !== "codex"),
    finishCheck,
    vaultItems,
    agentApiKeys: new AgentApiKeys(join(root, "agent-api-keys")),
    geminiLiveKey: () => "gemini-test-key",
    geminiLiveFetch: async () => Response.json({ name: "auth_tokens/test" }),
  });
  const events: AgentEvent[] = [];
  service.on("event", (event) => events.push(event));
  return { database, store, mailbox, service, events };
}

let current = openService();

const ended = (status: string | undefined) =>
  status === "completed" || status === "failed" || status === "interrupted" || status === "cancelled";

async function createAgent(name: string, initialMessage = "Hello.", welcome = false) {
  const { service } = current;
  const agent = await runCauseEffect(
    service.createAgent(
      {
        name,
        description: "Checks the automatic plan continuation.",
        avatarSeed: name.toLowerCase(),
        avatarHue: null,
        initialMessage,
      },
      undefined,
      undefined,
      undefined,
      welcome,
    ),
  );
  await waitFor(`${name}'s first turn`, () => {
    const queue = service.listQueue(agent.id);
    return !queue.welcome && queue.deliveries.every((delivery) => ended(delivery.status));
  });
  return agent;
}

async function send(agentId: string, text: string, taskId?: string): Promise<string> {
  const receipt = await runCauseEffect(
    current.service.sendMessage({ agentId, text, attachmentDraftIds: [], ...(taskId ? { taskId } : {}) }),
  );
  const deliveryId = receipt.deliveries[0]?.id;
  assert.ok(deliveryId, "The message has a delivery.");
  return deliveryId;
}

const turnEvent = (type: "turn-started" | "turn-completed", turnId: string) =>
  current.events.some((event) => event.type === type && event.turnId === turnId);

const queuesEnded = (...agentIds: string[]) =>
  agentIds.every((agentId) =>
    current.service.listQueue(agentId).deliveries.every((delivery) => ended(delivery.status)),
  );

function settled(deliveryId: string, timeoutMs?: number) {
  return waitFor(
    `delivery ${deliveryId} to end`,
    () => {
      const delivery = current.mailbox.getDelivery(deliveryId)?.delivery;
      if (!ended(delivery?.status)) return null;
      const turnId = delivery?.turnId;
      const turnOpen = turnId && turnEvent("turn-started", turnId) && !turnEvent("turn-completed", turnId);
      return turnOpen ? null : delivery?.status;
    },
    timeoutMs,
  );
}

function chatMessages(agentId: string, sideThreadId?: string) {
  const threadId = sideThreadId ?? current.store.list().find((agent) => agent.id === agentId)?.threadId ?? null;
  return current.database.readConversation(agentId, threadId).messages;
}

function continuationLines(agentId: string, sideThreadId?: string) {
  return chatMessages(agentId, sideThreadId).filter(
    (message) => message.itemType === PLAN_CONTINUATION_ITEM_TYPE && !message.id.endsWith(":plan-stopped"),
  );
}

function stopLines(agentId: string) {
  return chatMessages(agentId).filter(
    (message) => message.itemType === PLAN_CONTINUATION_ITEM_TYPE && message.id.endsWith(":plan-stopped"),
  );
}

function checkContinuationRows(agentId: string, visible: boolean) {
  const messages = chatMessages(agentId);
  const notices = messages.filter((message) => message.itemType === PLAN_CONTINUATION_ITEM_TYPE);
  for (const notice of notices) {
    const page = current.database.searchConversationMessages(notice.text, agentId);
    assert.equal(
      page.results.some(({ message }) => message.id === notice.id),
      visible,
      notice.text,
    );
  }
  for (const rows of [toAgentMessages(messages), projectChatMessages(messages)]) {
    const ids = new Set(rows.map((row) => row.id));
    for (const notice of notices) assert.equal(ids.has(notice.id), visible, notice.text);
  }
}

function errorsFor(agentId: string, since: number) {
  return current.events.slice(since).filter((event) => event.type === "error" && event.agentId === agentId);
}

const MEMORY_REVIEW_MARKER = "You keep the long-term memory of the agent";
const turnsSince = (mark: number) =>
  loggedTurns()
    .slice(mark)
    .filter((turn) => !turn.text.includes(MEMORY_REVIEW_MARKER));

const notesIn = (mark: number, threadId: string | undefined) =>
  turnsSince(mark)
    .filter((turn) => turn.threadId === threadId)
    .map((turn) => turn.note);

const waitsInBackground = (agentId: string) =>
  current.service.getRuntimeSnapshot().backgroundWork?.some((work) => work.agentId === agentId) === true;

const subagentStatus = (agentId: string, title: string, threadId?: string) =>
  chatMessages(agentId, threadId)
    .flatMap((message) => message.subagents ?? [])
    .find((subagent) => subagent.title === title)?.status;

const PICTURE = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

const BUILD_TURNS: FakeTurn[] = [
  {
    steps: [
      ["Write the code", "completed"],
      ["Run the tests", "pending"],
    ],
    answer: "The code is written.",
  },
  {
    steps: [
      ["Write the code", "completed"],
      ["Run the tests", "completed"],
    ],
    answer: "The tests pass.",
  },
];

try {
  await runCauseEffect(current.service.initialize());

  await check("a turn with open steps continues once, then the request completes", async () => {
    const agent = await createAgent("Finisher");
    const mark = loggedTurns().length;
    const since = current.events.length;
    const id = await send(agent.id, `Build it. ${plan(...BUILD_TURNS)}`);
    assert.equal(await settled(id), "completed");
    const turns = turnsSince(mark);
    assert.deepEqual(
      turns.map((turn) => turn.note),
      [false, true],
      "One continuation turn runs.",
    );
    const note = turns[1]?.text ?? "";
    assert.ok(note.includes("[pending] Run the tests"), "The note names the open step.");
    assert.ok(!note.includes("Write the code"), "The note does not name the done step.");
    assert.ok(note.includes("Automatic continuation 1 of 30."));
    assert.equal(continuationLines(agent.id).length, 1, "One continuation line shows.");
    assert.equal(stopLines(agent.id).length, 0, "A plan that is done shows no stop line.");
    assert.equal(errorsFor(agent.id, since).length, 0, "No error shows.");
    const completions = current.events
      .slice(since)
      .filter((event) => event.type === "turn-completed" && event.agentId === agent.id);
    assert.deepEqual(
      completions.map((event) => event.type === "turn-completed" && event.continues === true),
      [true, false],
      "Only the last turn of the request completes it.",
    );
    const messages = chatMessages(agent.id);
    assert.ok(!messages.some((message) => message.text?.includes(NOTE_MARKER)), "The note does not show as a message.");
    assert.ok(
      messages.some((message) => message.text === "The tests pass."),
      "The answer of the continuation shows.",
    );
    const shown = messages.flatMap((message) => {
      if (message.id === id) return ["request"];
      if (message.itemType === PLAN_CONTINUATION_ITEM_TYPE) return ["line"];
      return message.text === "The code is written." || message.text === "The tests pass." ? [message.text] : [];
    });
    assert.deepEqual(
      shown,
      ["request", "The code is written.", "line", "The tests pass."],
      "The first answer and the line show between the request and the continuation's answer.",
    );
    return { turns: turns.length, line: continuationLines(agent.id)[0]?.id, shown };
  });

  await check("a note about work that a restart stopped does not come again in a continuation", async () => {
    const agent = await createAgent("Restartnote");
    const threadId = current.service.listAgents().find(({ id }) => id === agent.id)?.threadId;
    assert.ok(threadId);
    const stoppedAt = new Date(Date.now() - 24 * 60 * 60_000).toISOString();
    const text = "The nightly import stopped at the restart.";
    await runCauseEffect(current.service.stop());
    current.database.close();
    await writeFile(
      join(userData, RESTART_STOPS_FILE),
      JSON.stringify({
        version: 1,
        savedAt: stoppedAt,
        chats: [{ agentId: agent.id, threadId, text, stoppedAt }],
        programs: [],
      }),
    );
    current = openService();
    await runCauseEffect(current.service.initialize());
    const mark = loggedTurns().length;
    const id = await send(agent.id, `Build it. ${plan(...BUILD_TURNS)}`);
    assert.equal(await settled(id), "completed");
    const turns = turnsSince(mark);
    assert.deepEqual(
      turns.map((turn) => [turn.note, turn.text.includes(text)]),
      [
        [false, true],
        [true, false],
      ],
      "Only the first turn has the note.",
    );
    assert.equal(existsSync(join(userData, RESTART_STOPS_FILE)), false, "A told note leaves no file.");
    return { turns: turns.length };
  });

  await check("the finish check reads the routines that list_routines returned", async () => {
    const agent = await createAgent("Routinelist");
    const knownKey = `ghp_${"a1B2c3D4e5".repeat(3)}f6G7h8`;
    const at = "2026-12-27T21:40:00.000Z";
    const routine = (
      id: string,
      name: string,
      active: boolean,
      date: string,
      lastRun: { status: string; at: string } | null,
    ) => ({
      id,
      name,
      active,
      timezone: "Europe/Madrid",
      createdAt: at,
      updatedAt: at,
      agentId: agent.id,
      instructionLength: 5000,
      lastRun,
      trigger: {
        id: `trigger-${id}`,
        routineId: id,
        schedule: { kind: "once", date, time: "10:00" },
        nextRunAt: `${date}T09:00:00.000Z`,
        createdAt: at,
        updatedAt: at,
      },
    });
    const result = JSON.stringify({
      routines: [
        routine("old", `Old ${knownKey}`, false, "2026-12-30", null),
        routine("ran", "Price check", false, "2026-12-26", { status: "succeeded", at: "2026-12-26T09:01:00.000Z" }),
        routine("review", "Ad review", true, "2026-12-30", null),
      ],
      webhookRoutines: [],
    });
    const before = loggedChecks().length;
    const listed = { namespace: "openbot", tool: "list_routines", arguments: {}, result };
    const request = plan({ steps: [], toolSteps: [listed], answer: "The ad review is still scheduled." });
    await settled(await send(agent.id, `Wait for the ad review. ${request}`));
    const text = loggedChecks()[before]?.text ?? "";
    assert.ok(
      text.includes(
        'openbot.list_routines → all routines, 3 in total; active, with the next run: "Ad review" 2026-12-30 10:00 (GMT+01:00); paused: "Old [redacted]"; one-time, its time is over: "Price check", last run succeeded, updated 2026-12-26 10:01 (GMT+01:00)',
      ),
      text,
    );
    return { checks: loggedChecks().length - before };
  });

  await check("local scripts see a request that waits for its next plan turn as queued", async () => {
    const agent = await createAgent("Waitstoscript");
    const { mailbox, service } = current;
    const { nextQueued } = mailbox;
    const release = join(root, "release-waits-to-script");
    let holding = true;
    let held = false;
    mailbox.nextQueued = (agentId, lane) => {
      if (agentId !== agent.id || !holding) return nextQueued.call(mailbox, agentId, lane);
      const next = nextQueued.call(mailbox, agentId, lane);
      if (next && !mailbox.getDelivery(next.delivery.id)?.planContinuation) return next;
      held ||= next !== null;
      return null;
    };
    const idle = service.agentActivity().get(agent.id);
    const id = await send(
      agent.id,
      `Build it. ${plan(
        { steps: [["Run the tests", "pending"]], answer: "The code is written." },
        { steps: [["Run the tests", "completed"]], answer: "The tests pass." },
      )}`,
    );
    try {
      const waiting = { working: false, turnStartedAt: null, queuedMessages: 1 };
      await waitFor("the held plan turn", () => held && service.agentActivity().get(agent.id)?.working === false);
      assert.deepEqual(service.agentActivity().get(agent.id), waiting);
      await runCauseEffect(
        service.startTask({
          agentId: agent.id,
          text: `Check the links. ${plan({ steps: [], holdUntil: release, answer: "The links work." })}`,
        }),
      );
      const busy = await waitFor("the turn of the side thread", () => {
        const activity = service.agentActivity().get(agent.id);
        return activity?.turnStartedAt ? activity : null;
      });
      assert.deepEqual([busy.working, busy.queuedMessages], [true, 1]);
      writeFileSync(release, "");
      await waitFor("the end of the side thread", () => service.agentActivity().get(agent.id)?.working === false);
      assert.deepEqual(service.agentActivity().get(agent.id), waiting);
    } finally {
      writeFileSync(release, "");
      holding = false;
      mailbox.nextQueued = nextQueued;
    }
    await settled(await send(agent.id, "Still there?"));
    await settled(id);
    await waitFor("the idle agent", () => service.agentActivity().get(agent.id)?.working === false);
    assert.deepEqual(service.agentActivity().get(agent.id), idle);
    return { idle };
  });

  await check("a request continues at most 30 times", async () => {
    const agent = await createAgent("Capped");
    const mark = loggedTurns().length;
    const names = Array.from({ length: 32 }, (_, index) => `Item ${index + 1}`);
    const step = (done: number): FakeTurn => ({
      steps: names.map((text, index) => [text, index < done ? "completed" : "pending"]),
      noAnswer: true,
    });
    const id = await send(agent.id, `Do 32 things. ${plan(...names.map((_, done) => step(done)))}`);
    assert.equal(await settled(id, 60_000), "completed");
    const turns = turnsSince(mark);
    assert.deepEqual(
      turns.map((turn) => turn.note),
      [false, ...Array.from({ length: 30 }, () => true)],
      "Thirty continuation turns run.",
    );
    assert.ok(turns[30]?.text.includes("Automatic continuation 30 of 30."));
    assert.ok(turns[30]?.text.includes("This can be the last automatic continuation"));
    assert.ok(!turns[29]?.text.includes("This can be the last automatic continuation"));
    assert.equal(continuationLines(agent.id).length, 30, "Thirty continuation lines show.");
    assert.equal(stopLines(agent.id).length, 1, "The chat says that the agent stopped at the limit.");
    const checks = loggedChecks().length;
    const waiting = await createAgent("Capper");
    const last: FakeTurn = { ...step(30), noAnswer: false, answer: "Aguardo sua aprovação para o item 31." };
    const asked = await send(
      waiting.id,
      `Do 32 more things. ${verdicts({ verdict: "done", missing: "item 31", waitsForUser: true })} ${plan(...names.slice(0, 30).map((_, done) => step(done)), last)}`,
    );
    assert.equal(await settled(asked, 60_000), "completed");
    assert.equal(continuationLines(waiting.id).length, 30);
    assert.equal(loggedChecks().length - checks, 1, "The check reads the answer at the limit.");
    assert.equal(stopLines(waiting.id).length, 0, "An approval request at the limit shows no stop line.");
    return { turns: turns.length };
  });

  await check("a plan with more than 100 steps keeps its open steps and continues", async () => {
    const agent = await createAgent("Longplanner");
    const mark = loggedTurns().length;
    const names = Array.from({ length: 104 }, (_, index) => `Part ${index + 1}`);
    const step = (done: number, answer?: string): FakeTurn => ({
      steps: names.map((text, index) => [text, index < done ? "completed" : "pending"]),
      ...(answer === undefined ? { noAnswer: true } : { answer }),
    });
    const id = await send(agent.id, `Do 104 parts. ${plan(step(102), step(104, "All 104 parts are done."))}`);
    assert.equal(await settled(id), "completed");
    const turns = turnsSince(mark);
    assert.deepEqual(
      turns.map((turn) => turn.note),
      [false, true],
      "One continuation turn runs for the open steps.",
    );
    assert.ok(turns[1]?.text.includes("- [pending] Part 103\n- [pending] Part 104"));
    assert.ok(!turns[1]?.text.includes("Part 102"), "The note names no completed step.");
    const plans = chatMessages(agent.id).flatMap((message) => (message.plan ? [message.plan.steps] : []));
    assert.ok(plans.length > 0, "The chat shows the plan.");
    for (const steps of plans) {
      assert.equal(steps.length, 100, "The plan stays in the limit.");
      assert.equal(steps.at(-1)?.text, "Part 104", "The last steps stay.");
      assert.equal(steps[0]?.text, "Part 5", "The oldest completed steps go first.");
    }
    return { turns: turns.length };
  });

  await check("a continuation that does not change the open steps stops the chain", async () => {
    const agent = await createAgent("Stuck");
    const mark = loggedTurns().length;
    const stuck: FakeTurn = {
      steps: [
        ["Read", "completed"],
        ["Fix", "inProgress"],
      ],
      noAnswer: true,
    };
    const id = await send(agent.id, `Fix it. ${plan(stuck, stuck, stuck)}`);
    assert.equal(await settled(id), "completed");
    assert.equal(turnsSince(mark).length, 2, "One continuation turn runs.");
    assert.ok(turnsSince(mark)[1]?.text.includes("[in progress] Fix"));
    assert.equal(continuationLines(agent.id).length, 1);
    const stops = stopLines(agent.id);
    assert.equal(stops.length, 1, "The chat says that the agent stopped.");
    assert.equal(stops[0]?.text, "The agent stopped with open steps in its plan. Send a message to continue.");
    assert.equal(chatMessages(agent.id).at(-1)?.id, stops[0]?.id, "The stop line is the last line of the chat.");
    return { turns: turnsSince(mark).length };
  });

  await check("a continuation that works but does not change the open steps continues", async () => {
    const agent = await createAgent("Busy");
    const mark = loggedTurns().length;
    const working = (index: number): FakeTurn => ({
      steps: [
        ["Read", "completed"],
        ["Fix", "inProgress"],
      ],
      commands: [`fix part-${index}.ts`],
      answer: `I fixed part ${index}.`,
    });
    const id = await send(
      agent.id,
      `Fix all parts. ${plan(working(1), working(2), working(3), {
        steps: [
          ["Read", "completed"],
          ["Fix", "completed"],
        ],
        answer: "I fixed all parts.",
      })}`,
    );
    assert.equal(await settled(id), "completed");
    assert.equal(turnsSince(mark).length, 4, "The agent continues while it works.");
    assert.equal(stopLines(agent.id).length, 0, "The chat does not say that the agent stopped.");
    return { turns: turnsSince(mark).length };
  });

  for (const planUpdate of ["cleared", "untracked"] as const)
    await check(`a continuation whose plan is ${planUpdate} does not name the old step again`, async () => {
      const agent = await createAgent(planUpdate === "cleared" ? "Clearing" : "Untracked");
      const mark = loggedTurns().length;
      const id = await send(
        agent.id,
        `Fix it. ${plan(
          {
            steps: [
              ["Read", "completed"],
              ["Fix", "inProgress"],
            ],
            answer: "I read the code.",
          },
          {
            steps: planUpdate === "untracked" ? [["Fix", "pending"]] : [],
            planUpdate,
            commands: ["fix part.ts"],
            answer: "I fixed it.",
          },
          { steps: [], commands: ["fix again.ts"], answer: "I fixed it again." },
        )}`,
      );
      assert.equal(await settled(id), "completed");
      const turns = turnsSince(mark);
      assert.deepEqual(
        turns.map((turn) => turn.note),
        [false, true],
        "Only the first continuation turn runs.",
      );
      assert.ok(turns[1]?.text.includes("[in progress] Fix"), "The first note names the open step.");
      assert.equal(continuationLines(agent.id).length, 1, "One continuation line shows.");
      assert.equal(stopLines(agent.id).length, 0, "The chat does not say that the agent stopped with open steps.");
      return { turns: turns.length, checks: loggedChecks().length };
    });

  await check("a continuation that works but repeats its answer and open steps stops the chain", async () => {
    const agent = await createAgent("Repeating");
    const mark = loggedTurns().length;
    const repeating: FakeTurn = {
      steps: [
        ["Read", "completed"],
        ["Fix", "inProgress"],
      ],
      commands: ["fix part.ts"],
      answer: "I am still on the fix.",
    };
    const id = await send(agent.id, `Fix it. ${plan(repeating, repeating, repeating)}`);
    assert.equal(await settled(id), "completed");
    assert.equal(turnsSince(mark).length, 2, "One continuation turn runs.");
    assert.equal(stopLines(agent.id).length, 1, "The chat says that the agent stopped.");
    return { turns: turnsSince(mark).length };
  });

  await check("a chain that stops after an answer also shows the stop line", async () => {
    const agent = await createAgent("Answered");
    const mark = loggedTurns().length;
    const stuck: FakeTurn = {
      steps: [
        ["Read", "completed"],
        ["Fix", "inProgress"],
      ],
      answer: "The fix needs the production key. I do not have it.",
    };
    const id = await send(agent.id, `Fix it. ${plan(stuck, stuck, stuck)}`);
    assert.equal(await settled(id), "completed");
    assert.equal(turnsSince(mark).length, 2, "One continuation turn runs.");
    const stops = stopLines(agent.id);
    assert.equal(stops.length, 1, "The user can continue the request from the stop line.");
    const messages = chatMessages(agent.id);
    assert.equal(messages.at(-1)?.id, stops[0]?.id, "The stop line comes after the answer.");
    checkContinuationRows(agent.id, true);
    assert.ok(
      messages.some((message) => message.author === "assistant" && message.text.includes("production key")),
      "The answer stays in the chat.",
    );
    return { turns: turnsSince(mark).length };
  });

  await check("an answer whose last line asks a question does not continue", async () => {
    const agent = await createAgent("Asker");
    const mark = loggedTurns().length;
    const id = await send(
      agent.id,
      `Plan the trip. ${plan({
        steps: [
          ["Pick dates", "completed"],
          ["Book hotel", "pending"],
        ],
        answer: "**Which hotel do you want?** Tell me and I book it.",
      })}`,
    );
    assert.equal(await settled(id), "completed");
    assert.equal(turnsSince(mark).length, 1, "No continuation turn runs.");
    assert.equal(continuationLines(agent.id).length, 0);
    return { turns: 1 };
  });

  await check("a question about a named action does not continue", async () => {
    const agent = await createAgent("Deployer");
    const mark = loggedTurns().length;
    const id = await send(
      agent.id,
      `Ship it. ${plan({
        steps: [
          ["Build", "completed"],
          ["Deploy", "pending"],
        ],
        answer: "The build is ready. Should I proceed with the deploy?",
      })}`,
    );
    assert.equal(await settled(id), "completed");
    assert.equal(turnsSince(mark).length, 1, "No continuation turn runs.");
    assert.equal(continuationLines(agent.id).length, 0);
    return { turns: 1 };
  });

  await check("an open plan waits for the user when the finish check says so, and else continues", async () => {
    const agent = await createAgent("Approver");
    const portuguese = "Etapa 1 concluída. Aguardo sua aprovação para aplicar a migração.";
    const listed = "Can I apply the migration?\n\n- It changes 40 rows\n- It takes 2 minutes";
    const cases: { name: string; answer: string; verdict: Verdict; waits: boolean; commands?: string[] }[] = [
      {
        name: "approval",
        answer: portuguese,
        verdict: { verdict: "user", missing: "approval" },
        waits: true,
        commands: ["read schema"],
      },
      {
        name: "approval with no tool",
        answer: portuguese,
        verdict: { verdict: "user", missing: "approval with no tool" },
        waits: true,
      },
      {
        name: "question before a list",
        answer: listed,
        verdict: { verdict: "user", missing: "question before a list" },
        waits: true,
      },
      {
        name: "blocked",
        answer: "BLOCKED: the owner must open the database port.",
        verdict: { verdict: "blocked" },
        waits: true,
      },
      {
        name: "own plan to approve",
        answer: "I need your approval of this plan before step 2.",
        verdict: { verdict: "continue", missing: "Apply it.", asksApproval: true, alreadyApproved: false },
        waits: true,
      },
      {
        name: "plan approved before",
        answer: "Step 1 is ready.",
        verdict: { verdict: "continue", missing: "Apply it.", asksApproval: true, alreadyApproved: true },
        waits: false,
      },
      { name: "continue", answer: "Step 1 is ready.", verdict: { verdict: "continue", missing: "Go." }, waits: false },
      { name: "done", answer: "Step 1 is ready.", verdict: { verdict: "done" }, waits: false },
      {
        name: "done and the agent waits",
        answer: portuguese,
        verdict: { verdict: "done", asksApproval: false, waitsForUser: true },
        waits: true,
      },
      {
        name: "done and the agent does not wait",
        answer: "Step 1 is ready.",
        verdict: { verdict: "done", waitsForUser: false },
        waits: false,
      },
      {
        name: "continue against a wait",
        answer: "Sign in to the portal first.",
        verdict: { verdict: "continue", missing: "Use the saved login.", waitsForUser: true },
        waits: false,
      },
      { name: "no JSON", answer: "Step 1 is ready.", verdict: "I do not know.", waits: false },
    ];
    for (const item of cases) {
      const mark = loggedTurns().length;
      const checks = loggedChecks().length;
      const lines = continuationLines(agent.id).length;
      const migrate = `Migrate, case ${item.name}`;
      const steps = (status: StepStatus): FakeTurn["steps"] => [
        [`Prepare: ${item.name}`, "completed"],
        [migrate, status],
      ];
      const id = await send(
        agent.id,
        `${migrate}. ${verdicts(item.verdict)} ${plan(
          { steps: steps("pending"), answer: item.answer, ...(item.commands ? { commands: item.commands } : {}) },
          { steps: steps("completed"), answer: "The migration is applied." },
        )}`,
      );
      assert.equal(await settled(id), "completed");
      const turns = turnsSince(mark);
      assert.deepEqual(
        turns.map((turn) => turn.note),
        item.waits ? [false] : [false, true],
        `${item.name}: the turns.`,
      );
      if (!item.waits)
        assert.ok(turns[1]?.text.includes(`[pending] ${migrate}`), `${item.name}: the plan note names the open step.`);
      const checked = loggedChecks().slice(checks);
      assert.ok(
        checked[0]?.text.includes(item.answer.split("\n")[0] ?? ""),
        `${item.name}: the check reads the answer.`,
      );
      assert.ok(checked[0]?.text.includes('"waitsForUser"'), `${item.name}: the check asks if the agent waits.`);
      assert.ok(
        checked[0]?.text.includes("The agent's last turn ran on the model gpt-6-luna."),
        `${item.name}: the check knows the model of the turn.`,
      );
      assert.equal(continuationLines(agent.id).length - lines, item.waits ? 0 : 1, `${item.name}: the continue lines.`);
      assert.equal(stopLines(agent.id).length, 0, `${item.name}: no stop line shows.`);
    }
    const checks = loggedChecks().length;
    const other = await send(
      agent.id,
      `Read the log. ${plan({ steps: [], commands: ["cat log"], answer: "The log has no errors." })}`,
    );
    assert.equal(await settled(other), "completed");
    const otherCheck = loggedChecks()[checks];
    assert.ok(otherCheck && !otherCheck.text.includes('"waitsForUser"'), "Only the check of an open plan asks it.");
    return { cases: cases.map(({ name, waits }) => ({ name, waits })) };
  });

  await check("an approval request in a continued turn waits, and a turn with no progress still stops", async () => {
    const agent = await createAgent("Continued");
    const waits = "Aguardo sua aprovação para aplicar a migração.";
    const cases: { name: string; answer: string; verdict: Verdict; stops: boolean }[] = [
      {
        name: "waits",
        answer: waits,
        verdict: { verdict: "done", missing: "waits", asksApproval: false, waitsForUser: true },
        stops: false,
      },
      { name: "idle", answer: "Not yet.", verdict: { verdict: "continue", missing: "idle" }, stops: true },
      { name: "idle and done", answer: "Not yet.", verdict: { verdict: "done", missing: "idle done" }, stops: true },
      { name: "no verdict", answer: waits, verdict: "I cannot tell.", stops: true },
    ];
    for (const item of cases) {
      const mark = loggedTurns().length;
      const checks = loggedChecks().length;
      const stops = stopLines(agent.id).length;
      const steps: FakeTurn["steps"] = [
        [`Prepare: ${item.name}`, "completed"],
        [`Apply: ${item.name}`, "pending"],
      ];
      const id = await send(
        agent.id,
        `Migrate, ${item.name}. ${verdicts({ verdict: "continue", missing: `Apply ${item.name}.` }, item.verdict)} ${plan(
          { steps, commands: [`prepare ${item.name}`], answer: "Step 1 is ready." },
          { steps, answer: item.answer },
        )}`,
      );
      assert.equal(await settled(id), "completed");
      assert.deepEqual(
        turnsSince(mark).map((turn) => turn.note),
        [false, true],
        `${item.name}: the plan continues one time.`,
      );
      assert.equal(stopLines(agent.id).length - stops, item.stops ? 1 : 0, `${item.name}: the stop line.`);
      assert.equal(loggedChecks().length - checks, 2, `${item.name}: the check reads both answers.`);
    }
    return { cases: cases.map(({ name, stops }) => ({ name, stops })) };
  });

  await check("a plan that waited goes on after the approval, also after a restart", async () => {
    const agent = await createAgent("Resumer");
    const results = [];
    for (const restart of [false, true]) {
      const name = restart ? "after a restart" : "at once";
      const steps = (second: StepStatus, third: StepStatus): FakeTurn["steps"] => [
        [`Prepare ${name}`, "completed"],
        [`Apply ${name}`, second],
        [`Verify ${name}`, third],
      ];
      const asked = await send(
        agent.id,
        `Migrate ${name}. ${verdicts({ verdict: "done", missing: `ask ${name}`, waitsForUser: true })} ${plan({
          steps: steps("pending", "pending"),
          answer: "Aguardo sua aprovação para aplicar a migração.",
        })}`,
      );
      assert.equal(await settled(asked), "completed");
      assert.ok(!("planWaits" in (current.mailbox.getDelivery(asked)?.delivery ?? {})), "Clients do not get the mark.");
      if (restart) {
        await runCauseEffect(current.service.stop());
        current.database.close();
        current = openService();
        await runCauseEffect(current.service.initialize());
      }
      const mark = loggedTurns().length;
      const lines = continuationLines(agent.id).length;
      const approved = await send(
        agent.id,
        `Approved ${name}. ${verdicts({ verdict: "done", missing: `approved ${name}` })} ${plan(
          { steps: steps("completed", "pending"), answer: "The migration is applied." },
          { steps: steps("completed", "completed"), answer: "The migration is verified." },
        )}`,
      );
      assert.equal(await settled(approved), "completed");
      assert.deepEqual(
        turnsSince(mark).map((turn) => turn.note),
        [false, true],
        `${name}: the step after the approved one continues.`,
      );
      assert.equal(continuationLines(agent.id).length - lines, 1, `${name}: the continue line shows.`);
      assert.equal(stopLines(agent.id).length, 0, `${name}: no stop line shows.`);
      results.push(name);
    }
    return { resumed: results };
  });

  await check("Stop and a new message end the check of an open plan", async () => {
    const agent = await createAgent("Held");
    const held = (name: string) =>
      `${name}. ${verdicts({ verdict: "done", missing: name, delayMs: 20_000 })} ${plan(
        { steps: [[name, "pending"]], answer: "The first part is ready." },
        { steps: [[name, "completed"]], answer: "All parts are ready." },
      )}`;
    const start = async (name: string) => {
      const mark = loggedTurns().length;
      const checks = loggedChecks().length;
      const id = await send(agent.id, held(name));
      await waitFor(`the check of ${name}`, () => loggedChecks().length > checks);
      return { id, mark };
    };
    const stopped = await start("Stopped plan");
    const turnId = turnsSince(stopped.mark)[0]?.turnId;
    assert.ok(turnId);
    await runCauseEffect(current.service.interrupt(agent.id, turnId));
    assert.ok(ended(await settled(stopped.id, 8_000)), "Stop ends the request before the check answers.");
    assert.equal(turnsSince(stopped.mark).length, 1, "No continuation turn runs after Stop.");
    const replaced = await start("Replaced plan");
    const next = await send(agent.id, `Say hello. ${plan({ steps: [], answer: "Hello." })}`);
    assert.equal(await settled(next, 8_000), "completed");
    assert.ok(ended(await settled(replaced.id, 8_000)), "The new message ends the check.");
    assert.deepEqual(
      turnsSince(replaced.mark).map((turn) => turn.note),
      [false, false],
      "Only the new message gets a turn.",
    );
    assert.equal(continuationLines(agent.id).length, 0);
    assert.equal(stopLines(agent.id).length, 0);
    return { turns: 3 };
  });

  await check("approval questions, hidden questions and waits do not continue", async () => {
    const agent = await createAgent("Careful");
    const answers = [
      "This drops the users table in production. Proceed?",
      "Should I go ahead?",
      "Do you want Postgres or SQLite? Shall I continue?",
      "Should I continue with the deploy?",
      "Should I continue with the rest of the deploy?",
      "I'll now wait for your approval.",
      "Next, I would restart the production service.",
      "The fix is in. Let me know if you need anything else.",
      "I'll implement it after your confirmation.",
      "I'll update you when the build finishes.",
      "I'll update you on the progress.",
      "Next, I'll implement it after your confirmation.",
      "Let me check with the team and get back to you.",
    ];
    for (const [index, answer] of answers.slice(0, 6).entries()) {
      const mark = loggedTurns().length;
      const id = await send(
        agent.id,
        `Check it. ${plan({
          steps: [
            ["Prepare", "completed"],
            [`Run part ${index + 1}`, "pending"],
          ],
          answer,
        })}`,
      );
      assert.equal(await settled(id), "completed");
      assert.equal(turnsSince(mark).length, 1, `No continuation turn runs after: ${answer}`);
    }
    for (const answer of answers.slice(4)) {
      const mark = loggedTurns().length;
      const id = await send(agent.id, `Check it again. ${plan({ steps: [], answer })}`);
      assert.equal(await settled(id), "completed");
      assert.equal(turnsSince(mark).length, 1, `No next-step turn runs after: ${answer}`);
    }
    const lines = continuationLines(agent.id);
    assert.equal(lines.length, 0);
    return { answers: answers.length };
  });

  await check("Portuguese offers, later times, sends and reported problems do not continue", async () => {
    const agent = await createAgent("Cuidadoso");
    const answers = [
      "Vou consultar o conector se você quiser.",
      "Vou verificar depois da sua confirmação.",
      "Vou rodar os testes amanhã.",
      "Vou enviar o e-mail agora.",
      "I'm running late.",
      "Vou consultar o conector se quiser.",
      "Vou rodar os testes depois.",
      "Vou verificar com o time e te retorno.",
      "I'm running into a permission error.",
      "I'm checking with the team.",
      "Estou vendo um erro de permissão no log.",
      "Estou rodando como o usuário ubuntu.",
      "Já respondi: estou rodando no servidor Linux.",
      "I'm running as the ubuntu user.",
    ];
    for (const answer of answers) {
      const mark = loggedTurns().length;
      const id = await send(agent.id, `Check it again. ${plan({ steps: [], answer })}`);
      assert.equal(await settled(id), "completed");
      assert.equal(turnsSince(mark).length, 1, `No next-step turn runs after: ${answer}`);
    }
    assert.equal(continuationLines(agent.id).length, 0);
    return { answers: answers.length };
  });

  await check("an answer that only asks whether to continue keeps the plan going", async () => {
    const agent = await createAgent("Permission");
    const mark = loggedTurns().length;
    const id = await send(
      agent.id,
      `Migrate it. ${plan(
        {
          steps: [
            ["Move the files", "completed"],
            ["Fix the imports", "pending"],
          ],
          answer: "The files are moved.\n\n**Shall I continue with the next step?**",
        },
        {
          steps: [
            ["Move the files", "completed"],
            ["Fix the imports", "completed"],
          ],
          answer: "The imports are fixed.",
        },
      )}`,
    );
    assert.equal(await settled(id), "completed");
    const turns = turnsSince(mark);
    assert.deepEqual(
      turns.map((turn) => turn.note),
      [false, true],
      "One continuation turn runs.",
    );
    assert.ok(turns[1]?.text.includes("[pending] Fix the imports"), "The plan note names the open step.");
    assert.ok(turns[1]?.text.includes("Do not ask whether to continue."));
    return { turns: turns.length };
  });

  await check("a turn with no plan continues after it names a next step or asks to continue", async () => {
    const agent = await createAgent("Announcer");
    const mark = loggedTurns().length;
    const since = current.events.length;
    const id = await send(
      agent.id,
      `Fix the bug. ${plan(
        { steps: [], answer: "I found the cause in the parser. Let me fix it in src/parser.ts." },
        { steps: [], answer: "The fix is in. Do you want me to continue with the remaining files?" },
        { steps: [], answer: "The fix is in and the tests pass." },
      )}`,
    );
    assert.equal(await settled(id), "completed");
    const turns = turnsSince(mark);
    assert.deepEqual(
      turns.map((turn) => turn.note),
      [false, true, true],
      "Two next-step continuation turns run.",
    );
    assert.ok(turns[1]?.text.includes("Your last turn ended before the next step"), "The next-step note is sent.");
    assert.ok(turns[2]?.text.includes("Automatic continuation 2 of 30."), "The note counts continuations.");
    assert.ok(
      turns[2]?.text.includes("This can be the last automatic continuation"),
      "The second turn with no tool step gets the last note.",
    );
    assert.ok(!turns[2]?.text.includes("what the user can send"), "The note does not ask the agent to hand off.");
    const lines = continuationLines(agent.id);
    assert.equal(lines.length, 2, "Both next-step notices stay in the saved conversation.");
    checkContinuationRows(agent.id, false);
    const search = createVisibleMessageSearch();
    const replies = chatMessages(agent.id).filter((message) => message.author === "assistant");
    const page = await search(async (cursor) => ({
      results: (cursor ? replies : lines).map((message) => ({ agentId: agent.id, message })),
      total: lines.length + replies.length,
      nextCursor: cursor ? null : "older",
    }));
    assert.deepEqual(
      page.results.map(({ message }) => message.id),
      replies.map((message) => message.id),
    );
    assert.equal(page.total, replies.length);
    assert.equal(page.nextCursor, null);
    assert.ok(lines[0]?.text?.includes("stopped before its next step"), "The line names the next-step reason.");
    assert.ok(lines[1]?.text?.includes("(2 of 30)"), "The line counts continuations.");
    assert.equal(errorsFor(agent.id, since).length, 0, "No error shows.");
    assert.ok(
      chatMessages(agent.id).some((message) => message.text === "The fix is in and the tests pass."),
      "The last answer shows.",
    );
    return { turns: turns.length };
  });

  await check("a Portuguese next step or a status of running work continues", async () => {
    const agent = await createAgent("Consultor");
    const answers = [
      "Vou consultar o conector agora.",
      "Encontrei a planilha. Vou consultar o conector agora.",
      "Encontrei a planilha. Irei já verificar o valor.",
      "I found the sheet. I'll check the price now.",
      "Estou consultando o conector do Drive.",
      "Consultando o conector…",
      "Estou rodando os testes agora.",
      "I'm running the tests.",
      "I'm checking the connector now.",
      "Let me query the connector.",
      "Deixa eu dar uma olhada no conector.",
    ];
    for (const answer of answers) {
      const mark = loggedTurns().length;
      const id = await send(
        agent.id,
        `Read the sheet. ${plan({ steps: [], answer }, { steps: [], answer: "A planilha tem 3 linhas." })}`,
      );
      assert.equal(await settled(id), "completed");
      assert.deepEqual(
        turnsSince(mark).map((turn) => turn.note),
        [false, true],
        `One next-step continuation turn runs after: ${answer}`,
      );
    }
    return { answers: answers.length };
  });

  await check("a short line that starts an action now continues", async () => {
    const agent = await createAgent("Announcer");
    const answers = [
      "I'll check in the logs now.",
      "I'll check in before then. I'll run the tests now.",
      "Calling it now.",
      "Asking for the Last.fm shared secret now.",
      "Asking for the secret … now …",
      "Retrying with it included.",
      "Starting by finding the site.",
      "Pulling the 26-hour window … now.",
      "Saving the correction so I don't drift back …",
      "Now filing an idea. Let me call it.",
    ];
    for (const answer of answers) {
      const mark = loggedTurns().length;
      const id = await send(agent.id, `Do it. ${plan({ steps: [], answer }, { steps: [], answer: "It is done." })}`);
      assert.equal(await settled(id), "completed");
      assert.deepEqual(
        turnsSince(mark).map((turn) => turn.note),
        [false, true],
        `One next-step continuation turn runs after: ${answer}`,
      );
    }
    return { answers: answers.length };
  });

  const answersDoNotContinue = async (name: string, answers: readonly string[]) => {
    const agent = await createAgent(name);
    for (const answer of answers) {
      const mark = loggedTurns().length;
      const id = await send(agent.id, `Check it. ${plan({ steps: [], answer })}`);
      assert.equal(await settled(id), "completed");
      assert.equal(turnsSince(mark).length, 1, `No next-step turn runs after: ${answer}`);
    }
    assert.equal(continuationLines(agent.id).length, 0);
    return { answers: answers.length };
  };

  await check("a welcome that says what the agent will do starts no second turn", async () => {
    const checks = loggedChecks().length;
    const greeting = "I’ll check code changes for risks and missed cases.";
    const mark = loggedTurns().length;
    const agent = await createAgent("Greeter", `Welcome the user. ${plan({ steps: [], answer: greeting })}`, true);
    const replies = () => chatMessages(agent.id).filter((message) => message.author === "assistant");
    assert.equal(turnsSince(mark).length, 1);
    assert.deepEqual(
      replies().map((message) => message.text),
      [greeting],
    );
    assert.equal(continuationLines(agent.id).length, 0);
    assert.equal(loggedChecks().length, checks);
    const request = await send(
      agent.id,
      `Check the change. ${plan({ steps: [], answer: greeting }, { steps: [], answer: "The change is safe." })}`,
    );
    assert.equal(await settled(request), "completed");
    assert.equal(turnsSince(mark).length, 3, "A request of the user still continues.");
    await runCauseEffect(current.service.deleteAgent(agent.id));
    return { turns: turnsSince(mark).length };
  });

  await check("a welcome with a tool step continues its work", async () => {
    const checks = loggedChecks().length;
    const mark = loggedTurns().length;
    const agent = await createAgent(
      "Starter",
      `Welcome the user. ${plan(
        { steps: [], commands: ["git status"], answer: "I found the change. Let me check it now." },
        { steps: [], commands: ["git diff"], answer: "The change is safe." },
      )}`,
      true,
    );
    await waitFor("Starter's finish check", () => loggedChecks().length === checks + 1);
    assert.equal(turnsSince(mark).length, 2);
    const continuations = continuationLines(agent.id).length;
    await runCauseEffect(current.service.deleteAgent(agent.id));
    return { continuations };
  });

  await check("a future check-in starts no immediate work or finish check", async () => {
    const checks = loggedChecks().length;
    const result = await answersDoNotContinue("Later", [
      "Got it. I’ll check in before the 6 pm meeting.",
      "I'll check in before then.",
      "I will check back with you at 4.",
    ]);
    assert.equal(loggedChecks().length, checks);
    return result;
  });

  await check("a status that is true now does not continue", () =>
    answersDoNotContinue("Status", [
      "It's running now.",
      "The server is starting now.",
      "Testing passed now.",
      "Calling the API works now.",
      "Running the tests passes now.",
      "Building it takes 3 seconds now.",
      "Opening the app no longer crashes now.",
      "Done now.",
      "Asking for your approval now.",
      "I'm starting to see the cause.",
      "I'll call you later.",
    ]),
  );

  await check("a line that reports a finished result does not continue", () =>
    answersDoNotContinue("Result", [
      "Calling it a day.",
      "All tests pass. I'll call it done.",
      "Calling it quits now.",
      "Calling it a night now.",
      "Starting with version 2, the flag is gone.",
      "Retrying with a longer timeout fixed it.",
      "Starting with a clean cache solved it.",
      "Adding the flag fixes it now.",
      "Retrying with a longer timeout fixes it.",
      "Starting with a clean cache makes it pass.",
      "Running the tests gives 0 failures now.",
      "Calling the endpoint gives 200 now.",
      "Retrying with sudo gave the same error.",
      "Calling the endpoint gave 200 now.",
      "Server restarted. Running on port 3000 now.",
    ]),
  );

  await check("a teammate's answer to the agent's request continues on a next step", async () => {
    const lead = await createAgent("Lead");
    const reviewer = await createAgent("Reviewer");
    const mark = loggedTurns().length;
    const since = current.events.length;
    const review = plan({
      steps: [],
      answer: `Review done: fix the parser. ${plan(
        { steps: [], answer: "Estou corrigindo agora. De você, nada." },
        { steps: [], answer: "Corrigi o parser." },
      )}`,
    });
    const id = await send(
      lead.id,
      `Ship the parser. ${plan({
        steps: [],
        answer: "Pedi a revisão ao Reviewer.",
        calls: [messageTo(reviewer.id, review)],
      })}`,
    );
    assert.equal(await settled(id), "completed");
    const done = await waitFor("the lead's last answer", () =>
      chatMessages(lead.id).some((message) => message.text === "Corrigi o parser."),
    );
    const leadThread = turnsSince(mark).find((turn) => turn.text.includes("Ship the parser."))?.threadId;
    const leadTurns = turnsSince(mark).filter((turn) => turn.threadId === leadThread);
    assert.deepEqual(
      leadTurns.map((turn) => turn.note),
      [false, false, true],
      "The answer turn continues once with the next-step note.",
    );
    assert.equal(continuationLines(lead.id).length, 1, "The next-step notice is saved.");
    checkContinuationRows(lead.id, false);
    assert.equal(errorsFor(lead.id, since).length, 0, "No error shows.");
    return { done, turns: leadTurns.length };
  });

  await check("a teammate's request that ends on a next step does not continue", async () => {
    const lead = await createAgent("Owner");
    const asker = await createAgent("Asker");
    const mark = loggedTurns().length;
    const request = plan({ steps: [], answer: "Estou corrigindo agora. De você, nada." });
    const update = plan({
      steps: [],
      answer: "Pedi a correção.",
      calls: [messageTo(lead.id, request)],
    });
    const id = await send(
      lead.id,
      `Tell Asker. ${plan({
        steps: [],
        answer: "Avisei o Asker.",
        calls: [
          {
            tool: "send_message",
            arguments: { recipientAgentIds: [asker.id], text: update, expectsReply: false },
          },
        ],
      })}`,
    );
    assert.equal(await settled(id), "completed");
    await waitFor("the owner's answer to the request", () =>
      chatMessages(lead.id).some((message) => message.text === "Estou corrigindo agora. De você, nada."),
    );
    const leadThread = turnsSince(mark).find((turn) => turn.text.includes("Tell Asker."))?.threadId;
    await waitFor(
      "the result for the asker",
      () => turnsSince(mark).filter((turn) => turn.threadId !== leadThread).length === 2,
    );
    const leadTurns = turnsSince(mark).filter((turn) => turn.threadId === leadThread);
    assert.deepEqual(
      leadTurns.map((turn) => turn.note),
      [false, false],
      "No continuation turn runs.",
    );
    assert.equal(continuationLines(lead.id).length, 0, "No continuation line shows.");
    return { turns: leadTurns.length };
  });

  const DELEGATED_RESULT = "Status: done\nResult: The parser is fixed.\nEvidence: parser.ts";
  const ACKNOWLEDGED_NOTE = "Your last turn only acknowledged it";
  const ACKNOWLEDGES_BY_MESSAGE: FakeTurn = {
    steps: [],
    calls: [
      {
        tool: "send_message",
        arguments: {
          recipientAgentIds: ["$REQUESTER"],
          text: "On it.",
          replyToMessageId: "$REQUEST",
          expectsReply: false,
        },
      },
    ],
    answer: "I told the lead.",
  };

  async function delegate(
    name: string,
    workerTurns: FakeTurn[],
    asks = true,
    { request = "Fix the parser.", newChat = false }: { request?: string; newChat?: boolean } = {},
  ) {
    const lead = await createAgent(`${name}lead`);
    const worker = await createAgent(`${name}worker`);
    const mark = loggedTurns().length;
    const id = await send(
      lead.id,
      `Get the parser fixed. ${plan({
        steps: [],
        answer: "I asked the worker.",
        calls: [
          {
            tool: "send_message",
            arguments: {
              recipientAgentIds: [worker.id],
              text: `${plan(...workerTurns)} Fix the parser. ${request}`,
              ...(asks ? {} : { expectsReply: false }),
            },
          },
          ...(newChat ? [{ tool: "start_new_chat", arguments: { agentId: worker.id } }] : []),
        ],
      })}`,
    );
    assert.equal(await settled(id), "completed");
    const workerTurn = await waitFor("the worker's turn", () =>
      turnsSince(mark).find((turn) => turn.text.includes("Fix the parser.") && !turn.text.includes("Get the parser")),
    );
    const turnsOfWorker = () => turnsSince(mark).filter((turn) => turn.threadId === workerTurn.threadId);
    const toLead = () =>
      current.service
        .listQueue(lead.id)
        .deliveries.filter((delivery) => delivery.sender.kind === "agent")
        .map((delivery) => delivery.text);
    const idle = () => waitFor("both agents to be idle", () => queuesEnded(lead.id, worker.id));
    return { lead, worker, turnsOfWorker, toLead, idle };
  }

  for (const acknowledgement of [
    "Understood. I will do it now.",
    "Recebido. Vou corrigir o parser agora.",
    "¡Entendido! Voy a corregir el parser ahora.",
    "I'll go ahead and publish the image.",
    "Vou usar o navegador para publicar a imagem.",
    "Entendido. Voy a publicar la imagen, con un texto corto.",
  ])
    await check(
      `a teammate that only answers "${acknowledgement}" works once more and returns its result`,
      async () => {
        const since = current.events.length;
        const { lead, worker, turnsOfWorker, toLead, idle } = await delegate("Written", [
          { steps: [], answer: acknowledgement },
          { steps: [], commands: ["fix parser"], answer: DELEGATED_RESULT },
        ]);
        await waitFor("the result", () => toLead().length > 0);
        await idle();
        assert.deepEqual(toLead(), [DELEGATED_RESULT], "Only the result goes back.");
        const turns = turnsOfWorker();
        assert.deepEqual(
          turns.map((turn) => turn.text.includes(ACKNOWLEDGED_NOTE)),
          [false, true],
          "One more turn runs, with the note.",
        );
        assert.ok(turns[1]?.text.includes(lead.id), "The note names the agent that waits.");
        assert.equal(continuationLines(worker.id).length, 1, "The worker's chat says that it continues.");
        assert.equal(stopLines(lead.id).length, 0, "The lead does not stop.");
        assert.equal(errorsFor(worker.id, since).length, 0, "No error shows.");
        return { turns: turns.length, toLead: toLead() };
      },
    );

  await check(
    "an acknowledgement sent with send_message also gets one more turn, and its result goes back",
    async () => {
      const sends = (text: string) => ({
        tool: "send_message",
        arguments: { recipientAgentIds: ["$REQUESTER"], text, replyToMessageId: "$REQUEST", expectsReply: false },
      });
      const results: string[][] = [];
      const cases: [string, FakeTurn][] = [
        ["On it.", { steps: [], commands: ["fix parser"], answer: DELEGATED_RESULT }],
        [
          "Vou publicar a imagem agora.",
          { steps: [], commands: ["fix parser"], calls: [sends(DELEGATED_RESULT)], answer: "Sent." },
        ],
      ];
      for (const [acknowledgement, last] of cases) {
        const { turnsOfWorker, toLead, idle } = await delegate("Sent", [
          { steps: [], showsCalls: true, calls: [sends(acknowledgement)], answer: "I told the lead." },
          last,
        ]);
        await waitFor("the result", () => toLead().length > 1);
        await idle();
        assert.deepEqual(toLead(), [acknowledgement, DELEGATED_RESULT], "The result follows the acknowledgement once.");
        assert.equal(turnsOfWorker().length, 2, "One more turn runs.");
        results.push(toLead());
      }
      return { results };
    },
  );

  await check("a teammate that only acknowledges a follow-up request works once more (#18340)", async () => {
    const { lead, worker, turnsOfWorker, toLead, idle } = await delegate("Followed", [
      { steps: [], commands: ["fix parser"], answer: DELEGATED_RESULT },
    ]);
    await waitFor("the first result", () => toLead().length > 0);
    await idle();
    const first = current.service.listQueue(lead.id).deliveries.find((delivery) => delivery.text === DELEGATED_RESULT);
    assert.ok(first, "The lead has the first result.");
    const followUpResult = "Status: done\nResult: The lexer is fixed.\nEvidence: lexer.ts";
    const followUp = plan(
      { steps: [], answer: "Understood. I will do it now." },
      { steps: [], commands: ["fix lexer"], answer: followUpResult },
    );
    const id = await send(
      lead.id,
      `Get the lexer fixed too. ${plan({
        steps: [],
        answer: "I asked the worker again.",
        calls: [
          {
            tool: "send_message",
            arguments: {
              recipientAgentIds: [worker.id],
              text: `${followUp} Now fix the lexer.`,
              replyToMessageId: first.messageId,
            },
          },
        ],
      })}`,
    );
    assert.equal(await settled(id), "completed");
    await waitFor("the follow-up result", () => toLead().length > 1);
    await idle();
    assert.deepEqual(toLead(), [DELEGATED_RESULT, followUpResult], "Only the results go back.");
    assert.deepEqual(
      turnsOfWorker().map((turn) => turn.text.includes(ACKNOWLEDGED_NOTE)),
      [false, false, true],
      "The follow-up gets one more turn, with the note.",
    );
    return { toLead: toLead() };
  });

  await check(
    "a teammate that acknowledges two times does not continue again, and its reply goes back once",
    async () => {
      const { turnsOfWorker, toLead, idle } = await delegate("Twice", [
        { steps: [], answer: "Understood. I will fix the parser now." },
        { steps: [], answer: "I will fix the parser now." },
      ]);
      await waitFor("the reply", () => toLead().length > 0);
      await idle();
      assert.equal(turnsOfWorker().length, 2, "Only one more turn runs.");
      assert.deepEqual(toLead(), ["I will fix the parser now."]);
      return { turns: 2 };
    },
  );

  await check("a short answer, finished work, a passed-on request or a notice gets no extra turn", async () => {
    const other = await createAgent("Otherworker");
    const passesOn: FakeTurn = {
      steps: [],
      answer: "Understood. I will fix the parser now.",
      calls: [
        { tool: "send_message", arguments: { recipientAgentIds: [other.id], text: "Note this.", expectsReply: false } },
      ],
    };
    const cases: [FakeTurn, boolean][] = [
      [{ steps: [], answer: "The total is 11." }, true],
      [{ steps: [], commands: ["fix parser"], answer: "I will check the build now." }, true],
      [passesOn, true],
      [{ ...passesOn, showsCalls: true }, true],
      [{ steps: [], answer: "Understood." }, false],
      [{ steps: [], answer: "Entendido. El parser falla en la línea 40." }, true],
      [{ steps: [], answer: "Entendido. Ya corregido el parser." }, true],
      [{ steps: [], answer: "Recibido. No voy a borrar esa base de datos: es la de producción." }, true],
      [{ steps: [], answer: "I'll publish the image when the client confirms." }, true],
      [{ steps: [], answer: "The limit is 5 per day. I'll use the second key." }, true],
      [{ steps: [], answer: "Preparei a imagem, com um texto curto." }, true],
      [{ steps: [], answer: "Preparé la imagen, con un texto corto." }, true],
      [{ steps: [], answer: "I'll take option B." }, true],
      [{ steps: [], answer: "I'll publish the image in the morning." }, true],
      [{ steps: [], answer: "Vou usar a opção B para o deploy." }, true],
      [{ steps: [], answer: "Voy a revisar el parser esta tarde." }, true],
      [{ steps: [], answer: "I'll publish the image in two hours." }, true],
      [{ steps: [], answer: "Vou publicar a imagem em uma hora." }, true],
      [{ steps: [], answer: "Voy a publicar la imagen en una hora." }, true],
      [{ steps: [], answer: "I'll publish the image at five." }, true],
      [{ steps: [], answer: "Vou publicar a imagem às duas." }, true],
      [{ steps: [], answer: "I'll fix it. In production the key expired." }, true],
    ];
    const question = await delegate("Asked", [{ steps: [], answer: "I'm fixing the login bug." }], true, {
      request: "What are you working on?",
    });
    await waitFor("the answer", () => question.toLead().length > 0);
    await question.idle();
    assert.deepEqual(question.toLead(), ["I'm fixing the login bug."], "An answer to a question goes back at once.");
    assert.equal(question.turnsOfWorker().length, 1);
    for (const [turn, asks] of cases) {
      const { worker, turnsOfWorker, toLead, idle } = await delegate("Plain", [turn], asks);
      if (asks) await waitFor("the reply", () => toLead().length > 0);
      await idle();
      assert.equal(turnsOfWorker().length, 1, `No extra turn runs after: ${turn.answer}`);
      assert.deepEqual(toLead(), asks ? [turn.answer] : []);
      assert.equal(continuationLines(worker.id).length, 0);
    }
    return { cases: cases.length };
  });

  await check("an extra turn that fails, stays silent or acknowledges again tells the agent that asked", async () => {
    const notes: (string | undefined)[] = [];
    for (const last of [
      { steps: [], commands: ["fix parser"], noAnswer: true },
      { steps: [], commands: ["fix parser"], cutOff: "The upstream service refused the call." },
      { steps: [], answer: "I will fix the parser now." },
    ] satisfies FakeTurn[]) {
      const { turnsOfWorker, toLead, idle } = await delegate("Silent", [ACKNOWLEDGES_BY_MESSAGE, last]);
      await waitFor("the note", () => toLead().length > 1);
      await idle();
      assert.equal(turnsOfWorker().length, 2);
      assert.equal(toLead().length, 2, "One note follows the acknowledgement.");
      assert.ok(toLead()[1]?.startsWith("Status: blocked"), "The note says that no result came.");
      notes.push(toLead()[1]);
    }
    return { notes };
  });

  for (const handsOver of [false, true])
    await check(
      `a task that asks a teammate keeps waiting after an acknowledgement${handsOver ? " and a started thread" : ""}`,
      async () => {
        const lead = await createAgent(handsOver ? "Threadlead" : "Tasklead");
        const worker = await createAgent(handsOver ? "Threadworker" : "Taskworker");
        const release = join(root, `task-acknowledged-${handsOver}`);
        const mark = loggedTurns().length;
        const request = `Fix the parser. ${plan(
          ACKNOWLEDGES_BY_MESSAGE,
          handsOver
            ? {
                steps: [],
                calls: [
                  {
                    tool: "start_task",
                    arguments: {
                      title: "Fix",
                      brief: plan({
                        steps: [],
                        holdUntil: release,
                        answer: `Fixed. ${plan({ steps: [], answer: DELEGATED_RESULT })}`,
                      }),
                    },
                  },
                ],
                answer: "A thread does the work.",
              }
            : { steps: [], commands: ["fix parser"], holdUntil: release, answer: DELEGATED_RESULT },
        )}`;
        const brief = `Get the parser fixed. ${plan({
          steps: [],
          calls: [messageTo(worker.id, request)],
          answer: "I asked the worker.",
        })}`;
        const id = await send(
          lead.id,
          `Start a thread for the parser. ${plan({
            steps: [],
            calls: [{ tool: "start_task", arguments: { title: "Parser", brief } }],
            answer: "The thread runs.",
          })}`,
        );
        assert.equal(await settled(id), "completed");
        await waitFor("the extra turn", () => turnsSince(mark).some((turn) => turn.text.includes(ACKNOWLEDGED_NOTE)));
        const task = current.service.listTasks(lead.id).tasks.find((entry) => entry.title === "Parser");
        assert.ok(task, "The thread exists.");
        await waitFor("the thread's turn on the acknowledgement", () =>
          turnsSince(mark).some((turn) => turn.text.includes("--- collaborator message ---\nOn it.")),
        );
        if (handsOver)
          await waitFor("the worker's own turn to end", () =>
            chatMessages(worker.id).some((message) => message.text === "A thread does the work."),
          );
        await waitFor("the thread's turn to end", () => !current.mailbox.taskBusy(lead.id, task.id));
        assert.equal(
          current.mailbox.taskAwaitsTeammate(lead.id, task.id),
          true,
          "The thread still waits for the teammate.",
        );
        await writeFile(release, "");
        await waitFor("the thread's turn on the result", () =>
          turnsSince(mark).some((turn) => turn.text.includes(`--- collaborator message ---\n${DELEGATED_RESULT}`)),
        );
        await waitFor("the thread to stop waiting", () => !current.mailbox.taskAwaitsTeammate(lead.id, task.id));
        return { task: task.title };
      },
    );

  await check("work after an acknowledgement in the same turn gets no extra turn and holds no task", async () => {
    const lead = await createAgent("Busylead");
    const worker = await createAgent("Busyworker");
    const release = join(root, "busy-acknowledged");
    const mark = loggedTurns().length;
    const works = {
      ...ACKNOWLEDGES_BY_MESSAGE,
      commands: ["fix parser"],
      holdUntil: release,
      answer: DELEGATED_RESULT,
    };
    const brief = `Get the parser fixed. ${plan({
      steps: [],
      calls: [messageTo(worker.id, `Fix the parser. ${plan(works)}`)],
      answer: "I asked the worker.",
    })}`;
    const start = { tool: "start_task", arguments: { title: "Busy", brief } };
    const id = await send(lead.id, `Start it. ${plan({ steps: [], calls: [start], answer: "The thread runs." })}`);
    assert.equal(await settled(id), "completed");
    await waitFor("the thread's turn on the acknowledgement", () =>
      turnsSince(mark).some((turn) => turn.text.includes("--- collaborator message ---\nOn it.")),
    );
    const task = current.service.listTasks(lead.id).tasks.find((entry) => entry.title === "Busy");
    assert.ok(task, "The thread exists.");
    assert.equal(current.mailbox.taskAwaitsTeammate(lead.id, task.id), false, "The thread can report.");
    await writeFile(release, "");
    await waitFor("both agents to be idle", () => queuesEnded(lead.id, worker.id));
    assert.equal(turnsSince(mark).filter((turn) => turn.text.includes(ACKNOWLEDGED_NOTE)).length, 0);
    return { task: task.title };
  });

  await check("a new chat that the lead asks for starts after the extra turn", async () => {
    const { worker, turnsOfWorker, toLead, idle } = await delegate(
      "Renewed",
      [
        { steps: [], answer: "Understood. I will do it now.", delayMs: 300 },
        { steps: [], commands: ["fix parser"], answer: DELEGATED_RESULT },
      ],
      true,
      { newChat: true },
    );
    await waitFor("the result", () => toLead().length > 0);
    await idle();
    assert.deepEqual(toLead(), [DELEGATED_RESULT]);
    assert.equal(turnsOfWorker().length, 2, "The extra turn runs in the chat of the request.");
    const mark = loggedTurns().length;
    assert.equal(await settled(await send(worker.id, "What is next?")), "completed");
    const next = turnsSince(mark).find((turn) => turn.text.includes("What is next?"));
    assert.ok(next && next.threadId !== turnsOfWorker()[0]?.threadId, "The next message runs in the new chat.");
    return { toLead: toLead() };
  });

  await check("messages that the user moves before an acknowledged request do not answer it", async () => {
    const release = join(root, "moved-acknowledged");
    const acknowledgement = "Understood. I will do it now.";
    const { worker, turnsOfWorker, toLead, idle } = await delegate("Moved", [
      { steps: [], answer: acknowledgement, holdUntil: release },
      { steps: [], commands: ["fix parser"], answer: DELEGATED_RESULT },
    ]);
    const first = await send(worker.id, "First note.");
    const second = await send(
      worker.id,
      `Second note. ${plan({ steps: [], answer: "I'll check the date now." }, { steps: [], commands: ["date"], answer: "The date is right." })}`,
    );
    await runCauseEffect(current.service.reorderQueue({ agentId: worker.id, deliveryIds: [second, first] }));
    await writeFile(release, "");
    await waitFor("the reply", () => toLead().length > 0);
    await idle();
    assert.equal(toLead().length, 1, "One reply goes back.");
    assert.ok([acknowledgement, DELEGATED_RESULT].includes(toLead()[0] ?? ""), "It is the reply to the request.");
    return { toLead: toLead(), turns: turnsOfWorker().length };
  });

  await check("a user message that waits runs after the extra turn of an acknowledged request", async () => {
    const { worker, turnsOfWorker, toLead, idle } = await delegate("Waiting", [
      { steps: [], answer: "Understood. I will fix the parser now.", holdUntil: join(root, "acknowledged") },
      { steps: [], commands: ["fix parser"], answer: DELEGATED_RESULT },
    ]);
    const user = await send(worker.id, "Use the date order.");
    await writeFile(join(root, "acknowledged"), "");
    assert.equal(await settled(user), "completed");
    await waitFor("the result", () => toLead().length > 0);
    await idle();
    assert.deepEqual(toLead(), [DELEGATED_RESULT]);
    const texts = turnsOfWorker().map((turn) => turn.text);
    assert.equal(texts.length, 3);
    assert.ok(texts[1]?.includes(ACKNOWLEDGED_NOTE), "The request continues first.");
    assert.ok(texts[2]?.includes("Use the date order."), "The user's message runs next.");
    return { turns: texts.length };
  });

  await check("only a request from the same turn that a teammate still works on stops the continuation", async () => {
    const lead = await createAgent("Delegator");
    const worker = await createAgent("Worker");
    const release = join(root, "worker-turn");
    const mark = loggedTurns().length;
    const delegated = await send(
      lead.id,
      `Delegate the audit. ${plan({
        steps: [],
        answer: "Next, I'll review the audit when Worker reports back.",
        calls: [messageTo(worker.id, plan({ steps: [], answer: "The audit is done.", holdUntil: release }))],
      })}`,
    );
    assert.equal(await settled(delegated), "completed");
    const leadThread = turnsSince(mark).find((turn) => turn.text.includes("Delegate the audit."))?.threadId;
    await waitFor("the worker's turn", () => turnsSince(mark).some((turn) => turn.threadId !== leadThread));
    assert.equal(
      turnsSince(mark).filter((turn) => turn.threadId === leadThread).length,
      1,
      "The turn that sent the request does not continue.",
    );
    const next = loggedTurns().length;
    const fixed = await send(
      lead.id,
      `Fix the typo. ${plan(
        {
          steps: [
            ["Fix the typo", "completed"],
            ["Run the tests", "pending"],
          ],
          answer: "The typo is fixed.",
        },
        {
          steps: [
            ["Fix the typo", "completed"],
            ["Run the tests", "completed"],
          ],
          answer: "The tests pass.",
        },
      )}`,
    );
    assert.equal(await settled(fixed), "completed");
    assert.deepEqual(
      notesIn(next, leadThread),
      [false, true],
      "A new request continues while the teammate works on an older request.",
    );
    await writeFile(release, "");
    await waitFor("the worker's answer and the lead's answer turn", () => queuesEnded(lead.id, worker.id));
    return { turns: turnsSince(mark).length };
  });

  async function asksWhileOtherWorks(leadId: string, leadThread: string | undefined, other: string, answer: string) {
    const checks = loggedChecks().length;
    const asked = loggedTurns().length;
    const news = await send(
      leadId,
      `Any news? ${verdicts({ verdict: "waiting" })} ${plan({ steps: [], commands: ["ls builds"], answer })}`,
    );
    assert.equal(await settled(news), "completed");
    assert.deepEqual(notesIn(asked, leadThread), [false], `The turn does not continue while ${other} works.`);
    const check = loggedChecks().slice(checks);
    assert.equal(check.length, 1, "One finish check runs.");
    assert.ok(check[0]?.text.includes("they still work on them"), `The finish check knows that ${other} works.`);
    assert.equal(continuationLines(leadId).length, 0, "No continuation line shows.");
    const quietChecks = loggedChecks().length;
    const quiet = loggedTurns().length;
    const status = await send(
      leadId,
      `Status? ${verdicts({ verdict: "waiting" })} ${plan({ steps: [], answer: "I'm checking the build status." })}`,
    );
    assert.equal(await settled(status), "completed");
    assert.deepEqual(
      notesIn(quiet, leadThread),
      [false],
      `A turn with no tool does not continue on a next step while ${other} works.`,
    );
    assert.equal(loggedChecks().length - quietChecks, 1, "The finish check runs in place of the next-step note.");
    return check.length;
  }

  await check("a later turn that waits for a teammate's older request does not continue", async () => {
    const lead = await createAgent("Waiter");
    const worker = await createAgent("Builder");
    const release = join(root, "builder-turn");
    const mark = loggedTurns().length;
    const delegated = await send(
      lead.id,
      `Delegate the build. ${plan({
        steps: [],
        answer: "I asked Builder for the build.",
        calls: [messageTo(worker.id, plan({ steps: [], answer: "The build is done.", holdUntil: release }))],
      })}`,
    );
    assert.equal(await settled(delegated), "completed");
    const leadThread = turnsSince(mark).find((turn) => turn.text.includes("Delegate the build."))?.threadId;
    const checks = await asksWhileOtherWorks(
      lead.id,
      leadThread,
      "the teammate",
      "Builder still works on it. Next, I'll review the build when Builder reports back.",
    );
    await writeFile(release, "");
    await waitFor("the builder's answer and the lead's answer turn", () => queuesEnded(lead.id, worker.id));
    return { turns: turnsSince(mark).length, checks };
  });

  await check("an open step that waits for a teammate's older request does not continue", async () => {
    const review = (status: StepStatus): [string, StepStatus][] => [
      ["Ask Builder for the build", "completed"],
      ["Review the build", status],
    ];
    const stillWorks: FakeTurn = {
      steps: review("inProgress"),
      commands: ["ls builds"],
      answer: "Builder still works on it. I review the build when Builder reports back.",
    };
    const cases = [];
    const needs: Record<string, string> = { "an answered question": "running", "a question about the user": "user" };
    for (const trigger of ["a status question", ...Object.keys(needs), "the result of a second teammate"]) {
      const lead = await createAgent("Planner");
      const worker = await createAgent("Builder");
      const writer = await createAgent("Writer");
      const release = join(root, `builder-of-${lead.id}`);
      const mark = loggedTurns().length;
      const checks = loggedChecks().length;
      const reviewed = plan(
        { steps: review("inProgress"), commands: ["open build"], answer: "The build opens." },
        { steps: review("completed"), commands: ["test build"], answer: "The build is good." },
      );
      const ask = (agentId: string, answer: string, holdUntil?: string) =>
        messageTo(agentId, plan({ steps: [], answer, ...(holdUntil ? { holdUntil } : {}) }));
      const second = trigger === "the result of a second teammate";
      const missing = `Wait for the build after ${trigger}.`;
      const stepNeedsFrom = needs[trigger];
      const waits: Verdict = stepNeedsFrom
        ? { verdict: "done", stepNeedsFrom, missing }
        : { verdict: "waiting", stepNeedsFrom: "somebody else", missing };
      const goesOn: Verdict = { verdict: "continue", missing: `Test the build after ${trigger}.` };
      const answers = second ? verdicts(waits, goesOn) : verdicts(goesOn);
      const delegated = await send(
        lead.id,
        `Get the build and review it (${trigger}). ${answers} ${plan({
          steps: review("pending"),
          answer: "I asked Builder for the build.",
          calls: [
            ask(worker.id, `The build is done. ${reviewed}`, release),
            ...(second ? [ask(writer.id, `The notes are done. ${plan(stillWorks, stillWorks)}`)] : []),
          ],
        })}`,
      );
      assert.equal(await settled(delegated), "completed");
      if (!second)
        assert.equal(
          await settled(await send(lead.id, `Any news? ${verdicts(waits)} ${plan(stillWorks, stillWorks)}`)),
          "completed",
        );
      const leadThread = turnsSince(mark).find((turn) => turn.text.includes("Get the build and review it"))?.threadId;
      const leadNotes = () => notesIn(mark, leadThread);
      await waitFor(
        `${trigger}: the lead's waiting turn`,
        () => leadNotes().length >= 2 && queuesEnded(lead.id, writer.id),
      );
      assert.deepEqual(leadNotes(), [false, false], `${trigger}: the open step does not continue.`);
      const asked = loggedChecks().slice(checks);
      assert.equal(asked.length, 1, `${trigger}: one finish check runs.`);
      assert.ok(asked[0]?.text.includes("they still work on them"), `${trigger}: the check knows about the request.`);
      assert.ok(asked[0]?.text.includes('the plan step "Review the build"'), `${trigger}: the check names the step.`);
      assert.equal(continuationLines(lead.id).length, 0, `${trigger}: no continuation line shows.`);
      assert.equal(stopLines(lead.id).length, 0, `${trigger}: no stop line shows.`);
      await writeFile(release, "");
      await waitFor(
        `${trigger}: the review of the build`,
        () => leadNotes().length >= 4 && queuesEnded(lead.id, worker.id),
      );
      assert.deepEqual(leadNotes().slice(2), [false, true], `${trigger}: the review goes on after the build arrives.`);
      cases.push({ trigger, turns: leadNotes().length, checks: loggedChecks().length - checks });
      for (const { id } of [lead, worker, writer]) await runCauseEffect(current.service.deleteAgent(id));
    }
    return cases;
  });

  await check("an open step that needs no teammate continues while a teammate works", async () => {
    const lead = await createAgent("Fixer");
    const worker = await createAgent("Builder");
    const release = join(root, "slow-builder-turn");
    const delegated = await send(
      lead.id,
      `Delegate the build. ${plan({
        steps: [["Review the build", "pending"]],
        answer: "I asked Builder for the build.",
        calls: [messageTo(worker.id, plan({ steps: [], answer: "The build is done.", holdUntil: release }))],
      })}`,
    );
    assert.equal(await settled(delegated), "completed");
    const mark = loggedTurns().length;
    const checks = loggedChecks().length;
    const steps = (tests: StepStatus): [string, StepStatus][] => [
      ["Review the build", "pending"],
      ["Fix the typo", "completed"],
      ["Run the tests", tests],
    ];
    const fixed = await send(
      lead.id,
      `Fix the typo meanwhile. ${verdicts({ verdict: "done", stepNeedsFrom: "agent", missing: "Run the tests while Builder works." })} ${plan(
        { steps: steps("pending"), commands: ["fix typo"], answer: "The typo is fixed." },
        { steps: steps("completed"), commands: ["run tests"], answer: "The tests pass." },
      )}`,
    );
    assert.equal(await settled(fixed), "completed");
    const leadThread = turnsSince(mark).find((turn) => turn.text.includes("Fix the typo meanwhile."))?.threadId;
    assert.deepEqual(notesIn(mark, leadThread), [false, true], "The step runs while the teammate works.");
    assert.equal(continuationLines(lead.id).length, 1, "The chat shows the continuation.");
    assert.ok(
      loggedChecks()[checks]?.text.includes('the plan step "Run the tests"'),
      "The check names the step that would continue, not the earlier step that waits.",
    );
    const review: [string, StepStatus][] = [["Review the build after the typo", "pending"]];
    const idleTurn = await send(
      lead.id,
      `Prepare the review. ${verdicts(
        { verdict: "continue", stepNeedsFrom: "agent", missing: "Prepare the review of the build." },
        { verdict: "waiting", missing: "Wait for the build before the review." },
      )} ${plan(
        { steps: review, commands: ["open checklist"], answer: "The checklist is open." },
        { steps: review, answer: "I need the build of Builder first." },
      )}`,
    );
    assert.equal(await settled(idleTurn), "completed");
    assert.equal(continuationLines(lead.id).length, 2, "The open step continues once.");
    assert.equal(stopLines(lead.id).length, 0, "A continuation that can only wait shows no stop line.");
    const half = loggedTurns().length;
    const missing = "Create todo.txt with one line.";
    const twoFiles = await send(
      lead.id,
      `Any news? Also create notes.txt and todo.txt. ${verdicts(
        { verdict: "continue", stepNeedsFrom: "running", missing },
        { verdict: "done", stepNeedsFrom: "running" },
      )} ${plan(
        { steps: [["Review the build after the files", "inProgress"]], commands: ["write notes"], answer: "No news." },
        {
          steps: [["Review the build after the files", "inProgress"]],
          commands: ["write todo"],
          answer: "Both exist.",
        },
      )}`,
    );
    assert.equal(await settled(twoFiles), "completed");
    const halfTurns = turnsSince(half).filter((turn) => turn.threadId === leadThread);
    assert.deepEqual(
      halfTurns.map((turn) => turn.note),
      [false, true],
      "The missing part runs once, then the step waits.",
    );
    assert.ok(halfTurns[1]?.text.includes(missing), "The agent gets the missing part, not the open steps of its plan.");
    assert.equal(continuationLines(lead.id).filter((line) => line.text.includes("open steps")).length, 2);
    assert.equal(stopLines(lead.id).length, 0, "No stop line shows after the missing part.");
    const stuck = loggedTurns().length;
    const release2 = await send(
      lead.id,
      `Get ready. ${verdicts(
        { verdict: "continue", stepNeedsFrom: "agent", missing: "Get ready for the release." },
        { verdict: "continue", stepNeedsFrom: "running", otherSubject: true, missing: "Say more about the release." },
      )} ${plan(
        { steps: [["Release the build", "pending"]], commands: ["open release"], answer: "The page is open." },
        { steps: [["Release the build", "pending"]], answer: "I cannot release it yet." },
      )}`,
    );
    assert.equal(await settled(release2), "completed");
    assert.equal(turnsSince(stuck).filter((turn) => turn.threadId === leadThread).length, 2, "No third turn starts.");
    assert.equal(stopLines(lead.id).length, 1, "A continuation with no progress still ends with the stop line.");
    const own = loggedTurns().length;
    const notes = (status: StepStatus): [string, StepStatus][] => [["Write the notes", status]];
    const written = await send(
      lead.id,
      `Any news? ${verdicts({ verdict: "waiting", stepNeedsFrom: "agent", missing: "The notes need no build." })} ${plan(
        { steps: notes("inProgress"), commands: ["open notes"], answer: "Builder still works." },
        { steps: notes("completed"), commands: ["save notes"], answer: "The notes are ready." },
      )}`,
    );
    assert.equal(await settled(written), "completed");
    assert.deepEqual(
      notesIn(own, leadThread),
      [false, true],
      "A step that the agent can do now continues, also when the verdict is waiting.",
    );
    await writeFile(release, "");
    await waitFor("the builder's answer and the lead's answer turn", () => queuesEnded(lead.id, worker.id));
    const turns = turnsSince(mark).length;
    for (const { id } of [lead, worker]) await runCauseEffect(current.service.deleteAgent(id));
    return { turns };
  });

  await check("a thread that waits for a teammate does the missing part once and then waits", async () => {
    const lead = await createAgent("Threadlead");
    const worker = await createAgent("Builder");
    const release = join(root, "thread-builder-turn");
    const review: [string, StepStatus][] = [["Review the thread build", "inProgress"]];
    const brief = plan({
      steps: [["Review the thread build", "pending"]],
      answer: "I asked Builder.",
      calls: [messageTo(worker.id, plan({ steps: [], answer: "The build is done.", holdUntil: release }))],
    });
    const started = await send(
      lead.id,
      `Build it in a thread. ${plan({
        steps: [],
        answer: "A thread does it.",
        calls: [{ tool: "start_task", arguments: { title: "Build", brief: `Get the build in the thread. ${brief}` } }],
      })}`,
    );
    assert.equal(await settled(started), "completed");
    const threadId = await waitFor(
      "the thread's first turn",
      () =>
        loggedTurns().find(
          (turn) => turn.text.includes("Get the build in the thread.") && !turn.text.includes("Build it in a thread."),
        )?.threadId,
    );
    const task = current.service.listTasks(lead.id).tasks.find((entry) => entry.title === "Build");
    assert.ok(task);
    await waitFor("the teammate's turn", () =>
      current.service.listQueue(worker.id).deliveries.some((delivery) => delivery.status === "running"),
    );
    const mark = loggedTurns().length;
    const checks = loggedChecks().length;
    const again = Array.from({ length: 4 }, (_, index) => ({
      steps: review,
      commands: [`write part ${index}`],
      answer: `Part ${index} is written.`,
    }));
    const followUp = `Also write the notes in the thread. ${verdicts(
      { verdict: "continue", stepNeedsFrom: "running", missing: "Write the second part in the thread." },
      { verdict: "done", stepNeedsFrom: "running", missing: "" },
    )} ${plan(...again)}`;
    const sent = await send(
      lead.id,
      `Tell the thread. ${plan({
        steps: [],
        answer: "I told the thread.",
        calls: [{ tool: "message_task", arguments: { taskId: task.id, text: followUp } }],
      })}`,
    );
    assert.equal(await settled(sent), "completed");
    const threadTurns = () => turnsSince(mark).filter((turn) => turn.threadId === threadId);
    await waitFor(
      "the check after the missing part",
      () => loggedChecks().length >= checks + 2 || threadTurns().length > 2,
    );
    assert.deepEqual(
      threadTurns().map((turn) => turn.note),
      [false, true],
      "The missing part runs once, then the thread waits for the teammate.",
    );
    await writeFile(release, "");
    await waitFor("the build in the thread", () =>
      threadTurns().some((turn) => turn.text.includes("The build is done.")),
    );
    await waitFor("the thread to end", () =>
      current.service.listTasks(lead.id).tasks.every((entry) => entry.state === "idle"),
    );
    assert.equal(threadTurns().filter((turn) => turn.note).length, 1, "The waiting step starts no other turn.");
    return { turns: threadTurns().length };
  });

  await check("a later turn that waits for the agent's own working thread does not continue", async () => {
    const lead = await createAgent("Threader");
    const release = join(root, "own-thread-turn");
    const mark = loggedTurns().length;
    const delegated = await send(
      lead.id,
      `Build it in a thread. ${plan({
        steps: [],
        answer: "A thread builds it.",
        calls: [
          {
            tool: "start_task",
            arguments: {
              title: "Build",
              brief: plan({ steps: [], answer: "The build is done.", holdUntil: release }),
            },
          },
        ],
      })}`,
    );
    assert.equal(await settled(delegated), "completed");
    const leadThread = turnsSince(mark).find((turn) => turn.text.includes("Build it in a thread."))?.threadId;
    await waitFor("the thread's turn", () => turnsSince(mark).some((turn) => turn.threadId !== leadThread));
    const checks = await asksWhileOtherWorks(
      lead.id,
      leadThread,
      "the thread",
      "The thread still works on it. Next, I'll review the build when the thread reports back.",
    );
    await writeFile(release, "");
    await waitFor("the thread's answer", () => queuesEnded(lead.id));
    return { turns: turnsSince(mark).length, checks };
  });

  async function createWorkerChannel(name: string, title: string, workerId: string) {
    const channelId = randomUUID();
    await runCauseEffect(
      current.service.channels.command(
        {
          type: "save",
          operationId: randomUUID(),
          channelId,
          draft: { name, title, instructions: "", members: [{ agentId: workerId }], leadAgentId: workerId },
        },
        { id: "member-e2e", name: "Owner" },
      ),
    );
    return channelId;
  }

  const channelResultSettled = (leadId: string, workerId: string) =>
    waitFor(
      "the channel result and the lead's answer turn",
      () =>
        current.service
          .listQueue(leadId)
          .deliveries.some((delivery) =>
            delivery.text.includes("This answers your openbot.send_to_channel request."),
          ) && queuesEnded(leadId, workerId),
      60_000,
    );

  await check("a turn that waits for an open channel hand-off does not continue", async () => {
    const lead = await createAgent("Handoffer");
    const worker = await createAgent("Matcher");
    const release = join(root, "channel-worker-turn");
    const channelId = await createWorkerChannel("Fingerprints", "Fingerprint read-back", worker.id);
    const mark = loggedTurns().length;
    const checks = loggedChecks().length;
    const handed = await send(
      lead.id,
      `Read back the fingerprint through the channel. ${verdicts({ verdict: "waiting" })} ${plan({
        steps: [],
        answer: "I sent the read-back to the channel. I'll share the fingerprint when the result comes back.",
        calls: [
          {
            tool: "send_to_channel",
            arguments: {
              channelId,
              recipientAgentIds: [worker.id],
              text: plan({ steps: [], answer: "The fingerprint matches.", holdUntil: release }),
            },
          },
        ],
      })}`,
    );
    assert.equal(await settled(handed), "completed");
    const leadThread = turnsSince(mark).find((turn) => turn.text.includes("Read back the fingerprint"))?.threadId;
    assert.deepEqual(
      notesIn(mark, leadThread),
      [false],
      "The turn that handed the work to the channel does not continue.",
    );
    const check = loggedChecks().slice(checks);
    assert.equal(check.length, 0, "The turn that sent the request gets no finish check.");
    const quietChecks = loggedChecks().length;
    const quiet = loggedTurns().length;
    const status = await send(
      lead.id,
      `Fingerprint status? ${verdicts({ verdict: "waiting" })} ${plan({
        steps: [],
        answer: "Next, I'll share the fingerprint when the channel replies.",
      })}`,
    );
    assert.equal(await settled(status), "completed");
    assert.deepEqual(
      notesIn(quiet, leadThread),
      [false],
      "A waiting line does not continue on a next step while the channel works.",
    );
    const statusChecks = loggedChecks().slice(quietChecks);
    assert.equal(statusChecks.length, 1, "The finish check runs in place of the next-step note.");
    assert.ok(
      statusChecks[0]?.text.includes("they still work on them"),
      "The finish check knows about the open hand-off.",
    );
    assert.equal(continuationLines(lead.id).length, 0, "No continuation line shows.");
    await writeFile(release, "");
    await channelResultSettled(lead.id, worker.id);
    return { turns: turnsSince(mark).length, checks: check.length };
  });

  await check("open steps that wait for the request's channel hand-off do not continue", async () => {
    const lead = await createAgent("Reviewer");
    const worker = await createAgent("Checker");
    const release = join(root, "checker-turn");
    const channelId = await createWorkerChannel("Reviews", "Review results", worker.id);
    const mark = loggedTurns().length;
    const checks = loggedChecks().length;
    const handed = await send(
      lead.id,
      `Get the review through the channel. ${plan({
        steps: [
          ["Send the review to the channel", "completed"],
          ["Read the review result", "pending"],
          ["Report the result", "pending"],
        ],
        answer: "I sent the review to the channel. I'll report when the result comes back.",
        calls: [
          {
            tool: "send_to_channel",
            arguments: {
              channelId,
              recipientAgentIds: [worker.id],
              text: plan({ steps: [], answer: "The review passes.", holdUntil: release }),
            },
          },
        ],
      })}`,
    );
    assert.equal(await settled(handed), "completed");
    const leadThread = turnsSince(mark).find((turn) => turn.text.includes("Get the review"))?.threadId;
    assert.deepEqual(
      notesIn(mark, leadThread),
      [false],
      "The open steps do not continue while the channel works on the request.",
    );
    assert.equal(loggedChecks().length - checks, 0, "No finish check runs.");
    assert.equal(continuationLines(lead.id).length, 0, "No continuation line shows.");
    const next = loggedTurns().length;
    const fixed = await send(
      lead.id,
      `Fix the typo. ${plan(
        {
          steps: [
            ["Fix the typo", "completed"],
            ["Run the tests", "pending"],
          ],
          answer: "The typo is fixed.",
        },
        {
          steps: [
            ["Fix the typo", "completed"],
            ["Run the tests", "completed"],
          ],
          answer: "The tests pass.",
        },
      )}`,
    );
    assert.equal(await settled(fixed), "completed");
    assert.deepEqual(
      notesIn(next, leadThread),
      [false, true],
      "A new request continues while the channel works on an older hand-off.",
    );
    await writeFile(release, "");
    await channelResultSettled(lead.id, worker.id);
    return { turns: turnsSince(mark).length };
  });

  for (const [placeholder, name] of [
    ["No response requested.", ""],
    ["[[no-update]]", "Marker"],
  ] as const)
    await check(
      `a teammate whose wake answers only "${placeholder}" still ends the wait for its later result`,
      async () => {
        const lead = await createAgent(`Waiter${name}`);
        const worker = await createAgent(`Builder${name}`);
        const release = join(root, `placeholder-builder-background${name}`);
        const mark = loggedTurns().length;
        const early = "Three builds run in the background.";
        const partial = "The second build passed.";
        const asked = await send(
          lead.id,
          `Ask for the build. ${plan({
            steps: [],
            answer: "I asked Builder.",
            calls: [
              messageTo(
                worker.id,
                plan({
                  steps: [],
                  answer: early,
                  background: release,
                  wakes: [placeholder, partial, placeholder],
                }),
              ),
            ],
          })}`,
        );
        assert.equal(await settled(asked), "completed");
        const idle = () => queuesEnded(lead.id, worker.id);
        const leadThread = turnsSince(mark).find((turn) => turn.text.includes("Ask for the build."))?.threadId;
        const leadTurns = (part: string) =>
          turnsSince(mark).filter(
            (turn) => turn.threadId === leadThread && turn.text.includes(part) && !turn.text.includes("<<PLAN"),
          );
        await waitFor("the lead's turn on the early answer", () => leadTurns(early).length === 1 && idle());
        const nothingAdded = "the teammate added nothing to its earlier answer";
        const wakeLead = async (index: number, part: string, count: number) => {
          await writeFile(`${release}-${index}`, "");
          await waitFor(`the lead's turn after wake ${index}`, () => leadTurns(part).length === count && idle());
          return leadTurns(part).at(-1)?.text ?? "";
        };
        await writeFile(`${release}-0`, "");
        await wakeLead(1, partial, 1);
        assert.equal(leadTurns(nothingAdded).length, 0, "A wake with nothing new does not wake the lead.");
        const afterLast = await wakeLead(2, nothingAdded, 1);
        assert.ok(!afterLast.includes("still runs") && afterLast.includes("ask the teammate for the result"));
        for (const { id } of [lead, worker])
          assert.ok(
            chatMessages(id).every((message) => !message.text.includes(placeholder) || message.text.includes("<<PLAN")),
            "No chat shows the placeholder.",
          );
        return { turns: turnsSince(mark).length };
      },
    );

  await check(
    "a teammate that answers a request with only the marker sends a note, not the marker (#45267)",
    async () => {
      const lead = await createAgent("Markerlead");
      const worker = await createAgent("Markerworker");
      const release = join(root, "marker-worker-background");
      const work = messageTo(
        worker.id,
        plan({
          steps: [],
          answer: "[[no-update]]",
          commands: ["ls"],
          background: release,
          wakes: [["The build passed.", "[[no-update]]"]],
        }),
      );
      const asked = await send(
        lead.id,
        `Ask for the check. ${plan({ steps: [], answer: "I asked the worker.", calls: [work] })}`,
      );
      assert.equal(await settled(asked), "completed");
      const received = () =>
        chatMessages(lead.id).filter(({ exchange, text }) => exchange?.direction === "incoming" && text);
      await waitFor("the note", () => received().length === 1 && queuesEnded(lead.id, worker.id));
      assert.ok(received()[0]?.text.includes("ended with no written result"), received()[0]?.text);
      await writeFile(`${release}-0`, "");
      await waitFor("the later result", () => received().length === 2 && queuesEnded(lead.id, worker.id));
      assert.equal(received()[1]?.text, "The build passed.", "A marker after a report does not hide the report.");
      for (const { id } of [lead, worker]) assert.ok(chatMessages(id).every(({ text }) => text !== "[[no-update]]"));
      return { note: received()[0]?.text.split("\n")[0] };
    },
  );

  await check("a teammate whose background work still runs sends the same answer only once (#42976)", async () => {
    const placeholder = "No response requested.";
    const lead = await createAgent("Watchlead");
    const worker = await createAgent("Watcher");
    const release = join(root, "repeated-wakes");
    const early = "The watch runs in the background.";
    const partial = "The first part passed.";
    const wakes = [early, placeholder, partial, partial, placeholder, partial];
    const asked = await send(
      lead.id,
      `Ask for the watch. ${plan({
        steps: [],
        answer: "I asked Watcher.",
        calls: [messageTo(worker.id, plan({ steps: [], answer: early, background: release, wakes }))],
      })}`,
    );
    assert.equal(await settled(asked), "completed");
    const received = () =>
      chatMessages(lead.id)
        .filter(({ exchange, text }) => exchange?.direction === "incoming" && text)
        .map(({ text }) => text);
    const idle = () => queuesEnded(lead.id, worker.id);
    await waitFor("the early answer", () => received().length === 1 && idle());
    const wakesEnded = () =>
      current.events.filter((event) => event.type === "turn-completed" && event.agentId === worker.id).length;
    const wake = async (index: number) => {
      const before = wakesEnded();
      await writeFile(`${release}-${index}`, "");
      await waitFor(`the end of wake ${index}`, () => wakesEnded() > before && idle());
    };
    for (const index of wakes.keys()) {
      await wake(index);
      if (index === wakes.length - 2)
        assert.deepEqual(received(), [early, partial], "A wake with nothing new sends nothing while the work runs.");
    }
    assert.deepEqual(received(), [early, partial, partial], "The last wake always tells the lead.");
    return { wakes: wakes.length, received: received().length };
  });

  for (const [name, ending] of [
    ["Lostidle", "the program stops"],
    ["Lostbusy", "the program stops during a message"],
    ["Linkend", "a person writes to the teammate"],
    ["Asksagain", "the lead asks again"],
  ] as const)
    await check(`a lead hears one time after skipped answers when ${ending} (#42976)`, async () => {
      const lead = await createAgent(`${name}lead`);
      const worker = await createAgent(`${name}worker`);
      const release = join(root, `skipped-${name}`);
      const early = "The long watch runs in the background.";
      const asked = await send(
        lead.id,
        `Ask for the long watch. ${plan({
          steps: [],
          answer: "I asked the worker.",
          calls: [messageTo(worker.id, plan({ steps: [], answer: early, background: release, wakes: [early, early] }))],
        })}`,
      );
      assert.equal(await settled(asked), "completed");
      const received = () =>
        chatMessages(lead.id)
          .filter(({ exchange, text }) => exchange?.direction === "incoming" && text)
          .map(({ text }) => text);
      const idle = () => queuesEnded(lead.id, worker.id);
      await waitFor("the early answer", () => received().length === 1 && idle());
      const ends = () =>
        current.events.filter((event) => event.type === "turn-completed" && event.agentId === worker.id).length;
      const before = ends();
      await writeFile(`${release}-0`, "");
      await waitFor("the skipped wake", () => ends() > before && idle());
      assert.deepEqual(received(), [early], "The skipped wake sends nothing.");
      if (name === "Linkend") await settled(await send(worker.id, `Hello. ${plan({ steps: [], answer: "Hi." })}`));
      else if (name === "Asksagain") {
        const again = messageTo(worker.id, plan({ steps: [], answer: "It still runs." }));
        await settled(
          await send(lead.id, `Ask again. ${plan({ steps: [], answer: "I asked again.", calls: [again] })}`),
        );
      } else {
        const resume = join(root, `resume-${name}`);
        const stopper = await createAgent(`${name}stopper`);
        const busy =
          name === "Lostbusy" &&
          (await send(worker.id, `Work. ${plan({ steps: [], answer: "Worked.", holdUntil: resume })}`));
        if (busy) await waitFor("the running message", () => current.mailbox.getDelivery(busy)?.delivery.turnId);
        await settled(await send(stopper.id, `Stop the program. ${plan({ steps: [], exits: true })}`));
        if (busy) await waitFor("the note before the message ends", () => received().length === 2);
        await writeFile(resume, "");
      }
      await waitFor("the last message", () => received().length === 2 && idle());
      const last = received()[1] ?? "";
      assert.equal(last.split("\n")[0], name === "Asksagain" ? "It still runs." : "Status: nothing to add");
      assert.equal(last.includes("does not send you the later result"), name === "Linkend");
      return { last: last.split("\n")[1]?.slice(0, 120) ?? last };
    });

  await check("a later teammate answer ends quietly in a chat of more than 100 messages (#42976)", async () => {
    const lead = await createAgent("Longlead");
    const worker = await createAgent("Longworker");
    const release = join(root, "long-chat");
    const quiet = plan({ steps: [], noAnswer: true, calls: [{ tool: "routine_no_update", arguments: {} }] });
    const count = 110;
    const wakes = [
      ...Array.from({ length: count }, (_, index) => `Part ${index} passed.`),
      `All parts passed. ${quiet}`,
    ];
    const asked = await send(
      lead.id,
      `Ask for the parts. ${plan({
        steps: [],
        answer: "I asked Longworker.",
        calls: [
          messageTo(
            worker.id,
            plan({ steps: [], answer: "The parts run in the background.", background: release, wakes }),
          ),
        ],
      })}`,
    );
    assert.equal(await settled(asked), "completed");
    const idle = () => queuesEnded(lead.id, worker.id);
    const received = () =>
      chatMessages(lead.id).filter(({ exchange, text }) => exchange?.direction === "incoming" && text).length;
    await waitFor("the early answer", () => received() === 1 && idle());
    for (let index = 0; index < count; index += 1) await writeFile(`${release}-${index}`, "");
    await waitFor("the parts", () => received() === count + 1 && idle(), 60_000);
    const tools = loggedEntries<{ method: string; result: unknown }>("toolResult").length;
    await writeFile(`${release}-${count}`, "");
    await waitFor("the last answer", () => received() === count + 2 && idle());
    const results = loggedEntries<{ method: string; result: unknown }>("toolResult").slice(tools);
    assert.equal(results.length, 1);
    assert.ok(JSON.stringify(results[0]?.result).includes("quiet"), JSON.stringify(results[0]?.result));
    return { messages: chatMessages(lead.id).length };
  });

  await check("a started task whose wake answers only the placeholder still ends the teammate's wait", async () => {
    const asker = await createAgent("Asker");
    const holder = await createAgent("Holder");
    const release = join(root, "placeholder-task-background");
    const started = "The import runs in the background.";
    const brief = plan({ steps: [], answer: started, background: release, later: "No response requested." });
    const request = plan({
      steps: [],
      answer: "I started a task for the import.",
      calls: [{ tool: "start_task", arguments: { title: "Import", brief } }],
    });
    const asked = await send(
      asker.id,
      `Ask for the import. ${plan({
        steps: [],
        answer: "I asked Holder.",
        calls: [messageTo(holder.id, request)],
      })}`,
    );
    assert.equal(await settled(asked), "completed");
    const queues = () => [asker, holder].flatMap(({ id }) => current.service.listQueue(id).deliveries);
    const idle = () => queues().every((delivery) => ended(delivery.status));
    const requestId = await waitFor(
      "the request",
      () =>
        queues().find(
          (delivery) => delivery.recipientAgentId === holder.id && delivery.text.includes(brief.slice(0, 20)),
        )?.messageId,
    );
    const results = () => queues().filter((delivery) => delivery.replyToMessageId === requestId);
    const reports = () =>
      queues().filter(
        ({ sender, recipientAgentId }) =>
          sender.kind === "agent" && sender.agentId === holder.id && recipientAgentId === holder.id,
      );
    await waitFor("the first task report", () => reports().length === 1 && idle());
    assert.equal(results().length, 0, "The request stays open while the task's background work runs.");
    await writeFile(release, "");
    await waitFor("the result for the teammate", () => results().length === 1 && idle());
    const [task] = current.service.listTasks(holder.id).tasks;
    assert.ok(task);
    const shown = current.service.readTask(holder.id, task.id).messages;
    assert.ok(
      shown.every((message) => message.text !== "No response requested."),
      "The thread hides the placeholder.",
    );
    return { reports: reports().length, result: results()[0]?.text.slice(0, 80) };
  });

  await check("a teammate's note while its background work runs does not end the wait", async () => {
    const lead = await createAgent("Planner");
    const worker = await createAgent("Runner");
    const release = join(root, "runner-background");
    const mark = loggedTurns().length;
    const delegated = await send(
      lead.id,
      `Delegate the deploy. ${plan({
        steps: [],
        answer: "I asked Runner for the deploy.",
        calls: [
          messageTo(
            worker.id,
            plan({
              steps: [],
              answer: "The deploy runs in the background.",
              background: release,
              later: "The deploy is done: deploy-ok.",
            }),
          ),
        ],
      })}`,
    );
    assert.equal(await settled(delegated), "completed");
    const fromRunner = (text: string, part: string) => text.includes(part) && !text.includes("<<PLAN");
    const leadThread = turnsSince(mark).find((turn) => turn.text.includes("Delegate the deploy."))?.threadId;
    await waitFor(
      "the lead's turn on the runner's note",
      () =>
        turnsSince(mark).some(
          (turn) => turn.threadId === leadThread && fromRunner(turn.text, "The deploy runs in the background."),
        ) && queuesEnded(lead.id),
    );
    const checks = loggedChecks().length;
    const asked = loggedTurns().length;
    const news = await send(
      lead.id,
      `Any deploy news? ${verdicts({ verdict: "waiting" })} ${plan({
        steps: [],
        commands: ["ls deploys"],
        answer: "Runner still works on it. Next, I'll check the deploy when Runner reports back.",
      })}`,
    );
    assert.equal(await settled(news), "completed");
    assert.deepEqual(
      notesIn(asked, leadThread),
      [false],
      "The turn does not continue while the teammate's background work runs.",
    );
    const check = loggedChecks().slice(checks);
    assert.equal(check.length, 1, "One finish check runs.");
    assert.ok(check[0]?.text.includes("they still work on them"), "The finish check knows about the open request.");
    assert.equal(continuationLines(lead.id).length, 0, "No continuation line shows.");
    await writeFile(release, "");
    const result = await waitFor("the runner's later result in the lead's chat", () =>
      chatMessages(lead.id).find((message) => fromRunner(message.text, "deploy-ok")),
    );
    await waitFor(
      "the lead's turn on the later result",
      () =>
        turnsSince(mark).some((turn) => turn.threadId === leadThread && fromRunner(turn.text, "deploy-ok")) &&
        queuesEnded(lead.id, worker.id),
    );
    return { turns: turnsSince(mark).length, checks: check.length, result: result.text };
  });

  await check("a hidden placeholder answer to a teammate's result still gets the finish check", async () => {
    const placeholder = "No response requested.";
    const asked = "I asked for the build state.";
    const run = async (
      name: string,
      checked: Verdict,
      [firstAnswer, ...later]: [string, ...string[]],
      lastAnswer: string,
      steps: FakeTurn["steps"] = [],
    ) => {
      const turns = [firstAnswer, ...later].map((answer): FakeTurn => ({ steps, answer }));
      const lead = await createAgent(`${name}Lead`);
      const helper = await createAgent(`${name}Helper`);
      const mark = loggedTurns().length;
      const checks = loggedChecks().length;
      const since = current.events.length;
      const result = plan({ steps: [], answer: `The build failed on step 4. ${plan(...turns)}` });
      const id = await send(
        lead.id,
        `Ask if the build passed and tell me. ${verdicts(checked)} ${plan({
          steps: [],
          answer: asked,
          calls: [messageTo(helper.id, result)],
        })}`,
      );
      assert.equal(await settled(id), "completed");
      const reply = await waitFor(`${name}: the teammate's result`, () =>
        current.service
          .listQueue(lead.id)
          .deliveries.find(
            (delivery) =>
              delivery.sender.kind === "agent" && delivery.sender.agentId === helper.id && ended(delivery.status),
          ),
      );
      assert.equal(await settled(reply.id), "completed");
      const check = loggedChecks()
        .slice(checks)
        .find((entry) => entry.text.includes("<teammate-replies>"));
      assert.ok(check, "The result turn gets a finish check against the user's request.");
      assert.ok(check.text.includes(firstAnswer), "The check sees what the agent wrote.");
      const answers = chatMessages(lead.id).filter(isAgentAnswer);
      assert.ok(
        answers.every((message) => message.text !== placeholder),
        "The chat does not show the placeholder.",
      );
      assert.equal(answers.at(-1)?.text, lastAnswer);
      const threadId = turnsSince(mark).find((turn) => turn.text.includes("Ask if the build passed"))?.threadId;
      assert.equal(
        turnsSince(mark).filter((turn) => turn.threadId === threadId && turn.note).length,
        later.length,
        "The lead runs one turn for each continue verdict.",
      );
      assert.equal(errorsFor(lead.id, since).length, 0, "No error shows.");
      const userAnswers = current.events
        .slice(since)
        .filter((event) => event.type === "turn-completed" && event.agentId === lead.id && event.answersUser === true);
      await runCauseEffect(current.service.deleteAgent(lead.id));
      await runCauseEffect(current.service.deleteAgent(helper.id));
      return userAnswers.length;
    };
    const real = "The build failed on step 4, so it did not pass.";
    const continued = await run(
      "Continued",
      { verdict: "continue", missing: "Tell the user the build state." },
      [placeholder, real],
      real,
    );
    assert.equal(continued, 1, "Only the turn with the real answer reports an answer for the user.");
    const answeredFirst = await run(
      "Answered",
      { verdict: "continue", missing: "Say which step failed." },
      [real, placeholder],
      real,
    );
    assert.equal(answeredFirst, 1, "A hidden placeholder after the real answer still reports the answer for the user.");
    const done = await run("Done", { verdict: "done" }, [placeholder], asked);
    assert.equal(done, 0, "A turn that shows no answer does not report one for the user.");
    const planned = await run("Planned", { verdict: "done" }, [placeholder], asked, [["Read the result", "completed"]]);
    assert.equal(planned, 0, "A plan with no answer does not report one for the user.");
    return { continued, answeredFirst, done, planned };
  });

  await check("a teammate's answer is checked against the user's request from many messages before", async () => {
    const lead = await createAgent("Migrator");
    const helper = await createAgent("Mover");
    const mark = loggedTurns().length;
    const checks = loggedChecks().length;
    const since = current.events.length;
    const answer = plan({
      steps: [],
      delayMs: 3_000,
      answer: `Routine 1 of 60 moved. ${plan(
        { steps: [], answer: "All 60 routines are migrated." },
        { steps: [], answer: "I moved routine 2 and asked Mover for the rest." },
      )}`,
    });
    const id = await send(
      lead.id,
      `Move all 60 routines to Mover. ${verdicts({ verdict: "continue", missing: "Move the other 59 routines." })} ${plan(
        {
          steps: [],
          answer: "I asked Mover to move the routines.",
          calls: [messageTo(helper.id, answer)],
        },
      )}`,
    );
    assert.equal(await settled(id), "completed");
    const lateOrder = "Keep routine 60 where it is until Friday.";
    for (const index of [1, 2, 3]) {
      const details = index === 3 ? `${"Write each move to the log with its time. ".repeat(30)}${lateOrder} ` : "";
      const status = await send(
        lead.id,
        `Status ${index}? ${details}${verdicts({ verdict: "done" })} ${plan({ steps: [], answer: `Mover still works (${index}).` })}`,
      );
      assert.equal(await settled(status), "completed");
    }
    await waitFor(
      "the continued answer",
      () => chatMessages(lead.id).some((message) => message.text === "I moved routine 2 and asked Mover for the rest."),
      30_000,
    );
    const check = loggedChecks()
      .slice(checks)
      .find((entry) => entry.text.includes("<teammate-replies>"));
    assert.ok(check, "The answer turn with no tool gets a finish check.");
    const request = /<request>\n([\s\S]*?)\n<\/request>/.exec(check.text)?.[1] ?? "";
    const replies = /<teammate-replies>\n([\s\S]*?)\n<\/teammate-replies>/.exec(check.text)?.[1] ?? "";
    assert.ok(request.startsWith("Move all 60 routines to Mover."), "The check judges the user's request.");
    const later = /<later-chat>\n([\s\S]*?)\n<\/later-chat>/.exec(check.text)?.[1] ?? "";
    assert.ok(!request.includes("Status"), "The request holds only the user's original message.");
    assert.ok(later.includes("user: Status 3?"), "The check sees the later chat.");
    assert.ok(later.includes(lateOrder), "The check sees the end of a long later message of the user.");
    assert.ok(
      later.includes("assistant: Mover still works (3)."),
      "The check sees the agent's answers in the later chat.",
    );
    assert.ok(replies.startsWith("Routine 1 of 60 moved."), "The teammate's answer is evidence.");
    const leadThread = turnsSince(mark).find((turn) => turn.text.includes("Move all 60 routines"))?.threadId;
    assert.equal(
      turnsSince(mark).filter((turn) => turn.threadId === leadThread && turn.note).length,
      1,
      "The lead continues once after the check.",
    );
    assert.equal(continuationLines(lead.id).length, 0, "No finish check line shows.");
    assert.equal(errorsFor(lead.id, since).length, 0, "No error shows.");
    return { request: request.slice(0, 60), replies: replies.slice(0, 40) };
  });

  const askForReport = (testerId: string, request: string, leadTurns: FakeTurn[]) =>
    `${request} ${plan({
      steps: [],
      answer: "I asked the tester and wait for the report.",
      calls: [
        messageTo(testerId, plan({ steps: [], answer: `Staging report: all checks pass. ${plan(...leadTurns)}` })),
      ],
    })}`;
  const silentStep: FakeTurn = { steps: [], commands: ["cat staging-report.md"], noAnswer: true };
  const deleteWhenIdle = async (...members: { id: string }[]) => {
    for (const member of members) {
      const deadline = Date.now() + 30_000;
      for (;;) {
        const deleted = await runCauseEffect(current.service.deleteAgent(member.id)).then(
          () => true,
          (error: unknown) => {
            if (Date.now() > deadline) throw error;
            return false;
          },
        );
        if (deleted) break;
        await new Promise((done) => setTimeout(done, 50));
      }
    }
  };
  const noticesOf = (agentId: string) =>
    chatMessages(agentId).filter((message) => message.itemType === NO_ANSWER_NOTICE_ITEM_TYPE);

  await check("a teammate's answer turn with a step and no text continues after the finish check", async () => {
    const lead = await createAgent("Releaser");
    const tester = await createAgent("Tester");
    const mark = loggedTurns().length;
    const checks = loggedChecks().length;
    const since = current.events.length;
    const id = await send(
      lead.id,
      askForReport(
        tester.id,
        `Release to staging and tell me the QA result. ${verdicts({ verdict: "continue", missing: "Give the user the staging report of the tester." })}`,
        [silentStep, { steps: [], answer: "QA finished: staging passes all checks." }],
      ),
    );
    assert.equal(await settled(id), "completed");
    await waitFor(
      "the continued answer",
      () => chatMessages(lead.id).some((message) => message.text === "QA finished: staging passes all checks."),
      30_000,
    );
    const check = loggedChecks()
      .slice(checks)
      .find((entry) => entry.text.includes("<teammate-replies>"));
    assert.ok(check, "The answer turn with a step and no text gets a finish check.");
    assert.ok(
      check.text.includes("The agent ended its last turn with no answer to the user"),
      "The check knows that the user saw no answer.",
    );
    const leadThread = turnsSince(mark).find((turn) => turn.text.includes("Release to staging"))?.threadId;
    const notes = turnsSince(mark).filter((turn) => turn.threadId === leadThread && turn.note);
    assert.equal(notes.length, 1, "The lead continues once after the check.");
    assert.ok(
      notes[0]?.text.includes("Your last turn gave the user no answer"),
      "The note tells the lead that the user saw no answer.",
    );
    assert.ok(
      !notes[0]?.text.includes("The user already sees your last answer"),
      "The note does not say that the user saw an answer.",
    );
    assert.equal(noticesOf(lead.id).length, 0, "No no-answer notice shows after the continued answer.");
    assert.equal(errorsFor(lead.id, since).length, 0, "No error shows.");
    await deleteWhenIdle(lead, tester);
    return { notes: notes.length };
  });

  await check(
    "a teammate's answer turn with a step and no text shows the notice when the check finds it done",
    async () => {
      const lead = await createAgent("Shipper");
      const tester = await createAgent("Checker");
      const mark = loggedTurns().length;
      const id = await send(
        lead.id,
        askForReport(tester.id, `Ship to staging and tell me the QA result. ${verdicts({ verdict: "done" })}`, [
          silentStep,
        ]),
      );
      assert.equal(await settled(id), "completed");
      await waitFor("the no-answer notice", () => noticesOf(lead.id).length === 1, 30_000);
      const leadThread = turnsSince(mark).find((turn) => turn.text.includes("Ship to staging"))?.threadId;
      assert.equal(
        turnsSince(mark).filter((turn) => turn.threadId === leadThread && turn.note).length,
        0,
        "The lead does not continue when the check finds the request done.",
      );
      const notices = noticesOf(lead.id).length;
      await deleteWhenIdle(lead, tester);
      return { notices };
    },
  );

  await check(
    "a teammate's answer turn with a step and no text shows the notice at the continuation limit",
    async () => {
      const lead = await createAgent("Deployer");
      const tester = await createAgent("Verifier");
      const mark = loggedTurns().length;
      const gap: Verdict = { verdict: "continue", missing: "Report." };
      const silentTurns = Array.from(
        { length: 31 },
        (_, index): FakeTurn => ({ steps: [], commands: [`cat staging-report-${index}.md`], noAnswer: true }),
      );
      const id = await send(
        lead.id,
        askForReport(
          tester.id,
          `Deploy to staging and tell me the QA result. ${verdicts(...silentTurns.map(() => gap))}`,
          silentTurns,
        ),
      );
      assert.equal(await settled(id), "completed");
      await waitFor("the no-answer notice", () => noticesOf(lead.id).length === 1, 60_000);
      const leadThread = turnsSince(mark).find((turn) => turn.text.includes("Deploy to staging"))?.threadId;
      assert.equal(
        turnsSince(mark).filter((turn) => turn.threadId === leadThread && turn.note).length,
        30,
        "The lead continues up to the limit, then the notice shows.",
      );
      const notices = noticesOf(lead.id).length;
      await deleteWhenIdle(lead, tester);
      return { notices };
    },
  );

  await check("a teammate update that wants no answer stays quiet after a step with no text", async () => {
    const lead = await createAgent("Builder");
    const notifier = await createAgent("Notifier");
    const mark = loggedTurns().length;
    const checks = loggedChecks().length;
    const id = await send(
      notifier.id,
      `Tell Builder the build note. ${plan({
        steps: [],
        answer: "Sent.",
        calls: [
          {
            tool: "send_message",
            arguments: {
              recipientAgentIds: [lead.id],
              text: `Build note: the cache is warm. ${plan(silentStep)}`,
              expectsReply: false,
            },
          },
        ],
      })}`,
    );
    assert.equal(await settled(id), "completed");
    await waitFor(
      "the builder's quiet turn to end",
      () =>
        turnsSince(mark).some((turn) => turn.text.includes("Build note: the cache is warm.") && !turn.note) &&
        queuesEnded(lead.id),
    );
    assert.equal(noticesOf(lead.id).length, 0, "No no-answer notice shows for a quiet update.");
    assert.ok(
      !loggedChecks()
        .slice(checks)
        .some((entry) => entry.text.includes("Build note")),
      "A quiet update gets no finish check.",
    );
    await deleteWhenIdle(lead, notifier);
    return { notices: 0 };
  });

  await check("a silent teammate-result turn shows no notice while another teammate's reply waits", async () => {
    const lead = await createAgent("Collector");
    const alpha = await createAgent("Alpha");
    const beta = await createAgent("Beta");
    const releaseAlphaTurn = join(root, "alpha-result-turn");
    const releaseBeta = join(root, "beta-answer");
    const id = await send(
      lead.id,
      `Collect both test reports. ${verdicts({ verdict: "continue", missing: "Give the user both reports." })} ${plan({
        steps: [],
        answer: "I asked Alpha and Beta for their reports.",
        calls: [
          messageTo(
            alpha.id,
            plan({
              steps: [],
              answer: `Alpha report: all checks pass. ${plan({ ...silentStep, holdUntil: releaseAlphaTurn })}`,
            }),
          ),
          messageTo(
            beta.id,
            plan({
              steps: [],
              answer: `Beta report: all checks pass. ${plan({ steps: [], answer: "Both reports pass." })}`,
              holdUntil: releaseBeta,
            }),
          ),
        ],
      })}`,
    );
    assert.equal(await settled(id), "completed");
    await waitFor("the lead's turn for Alpha's result", () =>
      loggedTurns().some(
        (turn) =>
          !turn.note && turn.text.split("--- current message ---").at(-1)?.includes("Alpha report: all checks pass."),
      ),
    );
    await writeFile(releaseBeta, "");
    await waitFor("Beta's reply to wait in the lead's queue", () =>
      current.service
        .listQueue(lead.id)
        .deliveries.some(
          (delivery) =>
            delivery.status === "queued" && delivery.sender.kind === "agent" && delivery.sender.agentId === beta.id,
        ),
    );
    await writeFile(releaseAlphaTurn, "");
    await waitFor(
      "the lead's answer after Beta's reply",
      () => chatMessages(lead.id).some((message) => message.text === "Both reports pass."),
      30_000,
    );
    assert.equal(noticesOf(lead.id).length, 0, "No no-answer notice shows while another reply waits.");
    await deleteWhenIdle(lead, alpha, beta);
    return { notices: 0 };
  });

  const agentTurnEnded = (agentId: string, since: number) =>
    current.events
      .slice(since)
      .some((event) => event.type === "turn-completed" && event.agentId === agentId && event.origin === "agent");

  await check(
    "a silent teammate-result turn shows no notice while another request waits at a busy teammate",
    async () => {
      const lead = await createAgent("Gatherer");
      const alpha = await createAgent("Ada");
      const beta = await createAgent("Bea");
      const releaseBeta = join(root, "bea-long-job");
      const busy = await send(
        beta.id,
        `Long job. ${plan({ steps: [], answer: "Long job finished.", holdUntil: releaseBeta })}`,
      );
      await waitFor("Bea's long job", () =>
        loggedTurns().some(
          (turn) => !turn.note && turn.text.split("--- current message ---").at(-1)?.includes("Long job."),
        ),
      );
      const since = current.events.length;
      const id = await send(
        lead.id,
        `Gather both test reports. ${verdicts({ verdict: "continue", missing: "Give the user both reports." })} ${plan({
          steps: [],
          answer: "I asked Ada and Bea for their reports.",
          calls: [
            messageTo(alpha.id, plan({ steps: [], answer: `Ada report: all checks pass. ${plan(silentStep)}` })),
            messageTo(
              beta.id,
              plan({
                steps: [],
                answer: `Bea report: all checks pass. ${plan({ steps: [], answer: "Both reports are in." })}`,
              }),
            ),
          ],
        })}`,
      );
      assert.equal(await settled(id), "completed");
      await waitFor("the lead's silent turn for Ada's result to end", () => agentTurnEnded(lead.id, since));
      assert.equal(noticesOf(lead.id).length, 0, "No no-answer notice shows while the request to Bea waits.");
      await writeFile(releaseBeta, "");
      assert.equal(await settled(busy), "completed");
      await waitFor(
        "the lead's answer after Bea's reply",
        () => chatMessages(lead.id).some((message) => message.text === "Both reports are in."),
        30_000,
      );
      assert.equal(noticesOf(lead.id).length, 0, "No no-answer notice shows after the last reply.");
      await deleteWhenIdle(lead, alpha, beta);
      return { notices: 0 };
    },
  );

  await check("a silent teammate-result turn shows no notice while the agent's own thread still works", async () => {
    const lead = await createAgent("Constructor");
    const alpha = await createAgent("Auditor");
    const release = join(root, "lead-thread-build");
    const since = current.events.length;
    const id = await send(
      lead.id,
      `Build it and get the audit. ${verdicts({ verdict: "waiting" })} ${plan({
        steps: [],
        answer: "A thread builds it, and Auditor checks it.",
        calls: [
          {
            tool: "start_task",
            arguments: {
              title: "Build",
              brief: plan({ steps: [], answer: "The build is done.", holdUntil: release }),
            },
          },
          messageTo(alpha.id, plan({ steps: [], answer: `Audit report: all checks pass. ${plan(silentStep)}` })),
        ],
      })}`,
    );
    assert.equal(await settled(id), "completed");
    await waitFor("the lead's silent turn for the audit to end", () => agentTurnEnded(lead.id, since));
    assert.equal(noticesOf(lead.id).length, 0, "No no-answer notice shows while the agent's own thread works.");
    await writeFile(release, "");
    await waitFor("the build thread to finish", () =>
      current.service.listTasks(lead.id).tasks.every((task) => task.state === "idle" || task.state === "closed"),
    );
    await deleteWhenIdle(lead, alpha);
    return { notices: 0 };
  });

  await check("a silent continuation after a teammate result shows no notice while a new message waits", async () => {
    const lead = await createAgent("Reporter");
    const tester = await createAgent("Inspector");
    const releaseContinuation = join(root, "reporter-continuation");
    const mark = loggedTurns().length;
    const id = await send(
      lead.id,
      askForReport(
        tester.id,
        `Stage the release and tell me the QA result. ${verdicts({ verdict: "continue", missing: "Tell the user the staging QA result." })}`,
        [silentStep, { ...silentStep, holdUntil: releaseContinuation }],
      ),
    );
    assert.equal(await settled(id), "completed");
    const leadThread = await waitFor(
      "the lead's request turn",
      () =>
        turnsSince(mark).find((turn) => turn.text.includes("Stage the release and tell me the QA result."))?.threadId,
    );
    await waitFor("the lead's continuation turn", () =>
      turnsSince(mark).some(
        (turn) =>
          turn.threadId === leadThread && turn.note && turn.text.includes("Your last turn gave the user no answer"),
      ),
    );
    const extra = await send(lead.id, `Also check the docs. ${plan({ steps: [], answer: "The docs are fine." })}`);
    await waitFor("the new message to wait in the queue", () =>
      current.service
        .listQueue(lead.id)
        .deliveries.some((delivery) => delivery.id === extra && delivery.status === "queued"),
    );
    await writeFile(releaseContinuation, "");
    assert.equal(await settled(extra), "completed");
    await waitFor("the answer to the new message", () =>
      chatMessages(lead.id).some((message) => message.text === "The docs are fine."),
    );
    assert.equal(noticesOf(lead.id).length, 0, "No no-answer notice shows while a new message waits.");
    await deleteWhenIdle(lead, tester);
    return { notices: 0 };
  });

  await check("a task report is checked against the user's request from many messages before", async () => {
    const lead = await createAgent("Stager");
    const release = join(root, "stage-task-turn");
    const mark = loggedTurns().length;
    const checks = loggedChecks().length;
    const since = current.events.length;
    const summary = "Stage 1 moved 40 tables and checked each row count. ".repeat(24);
    const taskAnswer = `Stage 1 is complete. The next step is stage 2. ${plan(
      { steps: [], answer: `${summary}\n\nI'll continue with stage 2: the index migration.` },
      { steps: [], answer: "Stage 2 is done." },
    )}`;
    const id = await send(
      lead.id,
      `Run all 3 migration stages until they are done. ${verdicts({ verdict: "continue", missing: "Start stage 2." })} ${plan(
        {
          steps: [],
          answer: "Stage 1 runs as a task.",
          calls: [
            {
              tool: "start_task",
              arguments: { title: "Stage 1", brief: plan({ steps: [], answer: taskAnswer, holdUntil: release }) },
            },
          ],
        },
      )}`,
    );
    assert.equal(await settled(id), "completed");
    const [stage] = current.service.listTasks(lead.id).tasks;
    assert.ok(stage);
    const inform = {
      tool: "message_task",
      arguments: { taskId: stage.id, text: plan({ steps: [], noAnswer: true }), expectsReply: false },
    };
    for (const index of [1, 2, 3]) {
      const status = await send(
        lead.id,
        `Status ${index}? ${verdicts({ verdict: "done" })} ${plan({ steps: [], answer: `Stage 1 still runs (${index}).`, calls: index === 2 ? [inform] : [] })}`,
      );
      assert.equal(await settled(status), "completed");
    }
    await writeFile(release, "");
    await waitFor(
      "the continued answer",
      () => chatMessages(lead.id).some((message) => message.text === "Stage 2 is done."),
      30_000,
    );
    const check = loggedChecks()
      .slice(checks)
      .find((entry) => entry.text.includes("<task-reports>"));
    assert.ok(check, "The report turn with no tool gets a finish check.");
    const request = /<request>\n([\s\S]*?)\n<\/request>/.exec(check.text)?.[1] ?? "";
    const reports = /<task-reports>\n([\s\S]*?)\n<\/task-reports>/.exec(check.text)?.[1] ?? "";
    assert.ok(request.startsWith("Run all 3 migration stages"), "The check judges the user's request.");
    assert.ok(!request.includes("Status"), "The request holds only the user's original message.");
    assert.ok(reports.startsWith("Stage 1 is complete."), "The task report is evidence.");
    assert.ok(!check.text.includes("<teammate-replies>"), "The report does not show as a teammate reply.");
    const leadThread = turnsSince(mark).find((turn) => turn.text.includes("Run all 3 migration stages"))?.threadId;
    assert.equal(
      turnsSince(mark).filter((turn) => turn.threadId === leadThread && turn.note).length,
      1,
      "The lead continues once after the check.",
    );
    assert.equal(errorsFor(lead.id, since).length, 0, "No error shows.");
    return { request: request.slice(0, 60), reports: reports.slice(0, 40) };
  });

  await check("a task report does not continue while another task of the request still works", async () => {
    const lead = await createAgent("Splitter");
    const release = join(root, "second-task-turn");
    const mark = loggedTurns().length;
    const checks = loggedChecks().length;
    const first = `Part 1 is done. ${plan({
      steps: [],
      commands: ["cat part-1.log"],
      answer: "Part 1 is done, and part 2 still runs.",
    })}`;
    const second = `Part 2 is done. ${plan({ steps: [], answer: "Both parts are done." })}`;
    const id = await send(
      lead.id,
      `Migrate both parts. ${verdicts({ verdict: "waiting" }, { verdict: "done" })} ${plan({
        steps: [],
        answer: "Both parts run as tasks.",
        calls: [
          { tool: "start_task", arguments: { title: "Part 1", brief: plan({ steps: [], answer: first }) } },
          {
            tool: "start_task",
            arguments: { title: "Part 2", brief: plan({ steps: [], answer: second, holdUntil: release }) },
          },
        ],
      })}`,
    );
    assert.equal(await settled(id), "completed");
    const leadSettled = () => queuesEnded(lead.id);
    await waitFor(
      "the first report turn",
      () => chatMessages(lead.id).some((message) => message.text === "Part 1 is done, and part 2 still runs."),
      30_000,
    );
    await waitFor("the first report turn to settle", leadSettled, 30_000);
    const leadThread = turnsSince(mark).find((turn) => turn.text.includes("Migrate both parts."))?.threadId;
    const leadNotes = () => turnsSince(mark).filter((turn) => turn.threadId === leadThread && turn.note).length;
    const firstChecks = loggedChecks()
      .slice(checks)
      .filter((entry) => entry.text.includes("Migrate both parts."));
    assert.equal(firstChecks.length, 1, "One finish check runs.");
    assert.ok(firstChecks[0]?.text.includes("<task-reports>"), "The check sees the task report.");
    assert.ok(
      firstChecks[0]?.text.includes("they still work on them"),
      "The finish check knows that the other task still works.",
    );
    assert.equal(leadNotes(), 0, "The lead does not continue while the other task works.");
    await writeFile(release, "");
    await waitFor(
      "the second report turn",
      () => chatMessages(lead.id).some((message) => message.text === "Both parts are done."),
      30_000,
    );
    await waitFor("the second report turn to settle", leadSettled, 30_000);
    assert.equal(leadNotes(), 0, "The lead ends when both parts are done.");
    return { checks: loggedChecks().length - checks };
  });

  await check("a task report does not continue a request that the user stopped", async () => {
    const lead = await createAgent("Halter");
    const helper = await createAgent("Assistant");
    const release = join(root, "stopped-request-task-turn");
    const mark = loggedTurns().length;
    const checks = loggedChecks().length;
    const summary = "Stage 1 moved 40 tables and checked each row count. ".repeat(24).trim();
    const helperAnswer = `Stage 1 has no gaps. ${plan({ steps: [], answer: summary }, { steps: [], answer: "Stage 2 is done." })}`;
    const taskAnswer = `Stage 1 is complete. ${plan({
      steps: [],
      answer: "I asked for a check of stage 1.",
      calls: [messageTo(helper.id, plan({ steps: [], answer: helperAnswer }))],
    })}`;
    const id = await send(
      lead.id,
      `Migrate it until I stop you. ${plan({
        steps: [],
        delayMs: 30_000,
        calls: [
          {
            tool: "start_task",
            arguments: { title: "Stage 1", brief: plan({ steps: [], answer: taskAnswer, holdUntil: release }) },
          },
        ],
      })}`,
    );
    const leadTurn = await waitFor("the lead's turn", () =>
      turnsSince(mark).find((turn) => turn.text.includes("Migrate it until I stop you.")),
    );
    await waitFor("the task's turn", () => turnsSince(mark).some((turn) => turn.threadId !== leadTurn.threadId));
    await runCauseEffect(current.service.interrupt(lead.id, leadTurn.turnId));
    assert.equal(await settled(id), "interrupted", "The request ends as stopped.");
    await writeFile(release, "");
    await waitFor(
      "the turn of the helper's answer",
      () => chatMessages(lead.id).some((message) => message.text === summary),
      30_000,
    );
    await waitFor("the turn of the helper's answer to settle", () => queuesEnded(lead.id));
    const stoppedChecks = loggedChecks()
      .slice(checks)
      .filter((entry) => /<request>\n([\s\S]*?)\n<\/request>/.exec(entry.text)?.[1]?.includes("Migrate it until"));
    assert.equal(stoppedChecks.length, 0, "No finish check judges the stopped request.");
    assert.equal(turnsSince(mark).filter((turn) => turn.note).length, 0, "The agent does not continue.");
    return { turns: turnsSince(mark).length };
  });

  await check(
    "a task report does not continue a request after the user stopped the turn of a later report",
    async () => {
      const lead = await createAgent("Pauser");
      const release = join(root, "stopped-report-task-turn");
      const mark = loggedTurns().length;
      const checks = loggedChecks().length;
      const summary = "Part 2 moved 40 tables and checked each row count. ".repeat(24).trim();
      const task = (title: string, turn: FakeTurn) => ({
        tool: "start_task",
        arguments: { title, brief: plan(turn) },
      });
      const nested = `Part 3 is complete. ${plan({ steps: [], delayMs: 30_000 })}`;
      const first = `Part 1 is complete. ${plan({
        steps: [],
        answer: "Part 3 runs as a task.",
        calls: [task("Part 3", { steps: [], answer: nested })],
      })}`;
      const second = `Part 2 is complete. ${plan({ steps: [], answer: summary }, { steps: [], answer: "Part 4 is done." })}`;
      const id = await send(
        lead.id,
        `Move all parts. ${verdicts({ verdict: "continue", missing: "Start part 4." })} ${plan({
          steps: [],
          answer: "Two parts run as tasks.",
          calls: [
            task("Part 1", { steps: [], answer: first }),
            task("Part 2", { steps: [], answer: second, holdUntil: release }),
          ],
        })}`,
      );
      assert.equal(await settled(id), "completed");
      const leadThread = turnsSince(mark).find((turn) => turn.text.includes("Move all parts."))?.threadId;
      const nestedReport = await waitFor(
        "the report turn of the nested task",
        () => turnsSince(mark).filter((turn) => turn.threadId === leadThread)[2],
      );
      await runCauseEffect(current.service.interrupt(lead.id, nestedReport.turnId));
      const leadSettled = () => queuesEnded(lead.id);
      await waitFor("the stopped report turn to settle", leadSettled);
      await writeFile(release, "");
      await waitFor("the last report turn", () => chatMessages(lead.id).some((message) => message.text === summary));
      await waitFor("the last report turn to settle", leadSettled);
      const lastChecks = loggedChecks()
        .slice(checks)
        .filter((entry) => entry.text.includes(`<answer>\n${summary.slice(0, 40)}`));
      assert.equal(lastChecks.length, 0, "No finish check judges the stopped request.");
      assert.equal(turnsSince(mark).filter((turn) => turn.note).length, 0, "The agent does not continue.");
      return { turns: turnsSince(mark).length };
    },
  );

  for (const action of ["stopped", "archived"] as const)
    await check(
      `a task report does not continue a request after the user ${action} a task in its answer turn`,
      async () => {
        const lead = await createAgent(`Divider-${action}`);
        const helper = await createAgent(`Reader-${action}`);
        const release = join(root, `${action}-sibling-task-turn`);
        const mark = loggedTurns().length;
        const checks = loggedChecks().length;
        const summary = "Half 2 moved 40 tables and checked each row count. ".repeat(24).trim();
        const helperAnswer = `Half 1 is read. ${plan({ steps: [], delayMs: 30_000 })}`;
        const first = plan({
          steps: [],
          answer: "I asked Reader to read half 1.",
          calls: [messageTo(helper.id, plan({ steps: [], answer: helperAnswer }))],
        });
        const second = plan({
          steps: [],
          answer: `Half 2 is done. ${plan({ steps: [], answer: summary })}`,
          holdUntil: release,
        });
        const id = await send(
          lead.id,
          `Move both halves. ${plan({
            steps: [],
            answer: "Both halves run as tasks.",
            calls: [
              { tool: "start_task", arguments: { title: "Half 1", brief: first } },
              { tool: "start_task", arguments: { title: "Half 2", brief: second } },
            ],
          })}`,
        );
        assert.equal(await settled(id), "completed");
        await waitFor("the task's turn for the helper's answer", () =>
          turnsSince(mark).some((turn) => turn.text.trimEnd().endsWith(helperAnswer)),
        );
        const task = current.service.listTasks(lead.id).tasks.find((entry) => entry.title === "Half 1");
        assert.ok(task, "The first task is open.");
        const input = { agentId: lead.id, taskId: task.id };
        await runCauseEffect(action === "stopped" ? current.service.stopTask(input) : current.service.closeTask(input));
        await writeFile(release, "");
        await waitFor("the report turn", () => chatMessages(lead.id).some((message) => message.text === summary));
        await waitFor("the report turn to settle", () => queuesEnded(lead.id));
        const requestChecks = loggedChecks()
          .slice(checks)
          .filter((entry) => entry.text.includes(`<answer>\n${summary.slice(0, 40)}`));
        assert.equal(requestChecks.length, 0, "No finish check judges the request after the stop.");
        return { turns: turnsSince(mark).length };
      },
    );

  await check(
    "a task report does not continue a request after a Stop during the finish check of another report",
    async () => {
      const lead = await createAgent("Checker");
      const release = join(root, "stopped-check-task-turn");
      const mark = loggedTurns().length;
      const summary = (part: number) => `Lot ${part} moved 40 tables and checked each row count. `.repeat(24).trim();
      const reported = (part: number) =>
        `Lot ${part} is complete. ${plan({ steps: [], answer: summary(part) }, { steps: [], answer: "Lot 3 is done." })}`;
      const checkOf = (part: number) => () =>
        loggedChecks().find((entry) => entry.text.includes(`<answer>\n${summary(part).slice(0, 40)}`));
      const id = await send(
        lead.id,
        `Move all lots. ${verdicts(
          { verdict: "continue", missing: "Start lot 3.", delayMs: 30_000 },
          { verdict: "continue", missing: "Start lot 3." },
        )} ${plan({
          steps: [],
          answer: "Two lots run as tasks.",
          calls: [
            { tool: "start_task", arguments: { title: "Lot 1", brief: plan({ steps: [], answer: reported(1) }) } },
            {
              tool: "start_task",
              arguments: { title: "Lot 2", brief: plan({ steps: [], answer: reported(2), holdUntil: release }) },
            },
          ],
        })}`,
      );
      assert.equal(await settled(id), "completed");
      await waitFor("the finish check of the first report", checkOf(1));
      const checkedTurn = chatMessages(lead.id).find((message) => message.text === summary(1))?.turnId;
      assert.ok(checkedTurn, "The first report turn shows its answer.");
      await runCauseEffect(current.service.interrupt(lead.id, checkedTurn, undefined, { dropsQueued: true }));
      const leadSettled = () => queuesEnded(lead.id);
      await waitFor("the first report turn to settle", leadSettled);
      await writeFile(release, "");
      await waitFor("the second report turn", () =>
        chatMessages(lead.id).some((message) => message.text === summary(2)),
      );
      await waitFor("the second report turn to settle", leadSettled);
      assert.equal(checkOf(2)(), undefined, "No finish check judges the request after the Stop.");
      assert.equal(turnsSince(mark).filter((turn) => turn.note).length, 0, "The agent does not continue.");
      return { turns: turnsSince(mark).length };
    },
  );

  await check("a request with no plan and no tool step continues at most 2 times for a next step", async () => {
    const agent = await createAgent("Repeater");
    const mark = loggedTurns().length;
    const stalled: FakeTurn = { steps: [], answer: "Next, I'll run the tests." };
    const id = await send(agent.id, `Test it. ${plan(stalled, stalled, stalled, stalled)}`);
    assert.equal(await settled(id), "completed");
    assert.deepEqual(
      turnsSince(mark).map((turn) => turn.note),
      [false, true, true],
      "Two next-step continuation turns run.",
    );
    return { turns: turnsSince(mark).length };
  });

  await check("a long report that ends on a next step does not continue", async () => {
    const agent = await createAgent("Reporter");
    const mark = loggedTurns().length;
    const report = `${"The parser reads each line and keeps the state of the open block. ".repeat(8)}I'll now wait for your review.`;
    const id = await send(agent.id, `Explain it. ${plan({ steps: [], answer: report })}`);
    assert.equal(await settled(id), "completed");
    assert.equal(turnsSince(mark).length, 1, "No continuation turn runs.");
    assert.equal(continuationLines(agent.id).length, 0);
    return { turns: 1 };
  });

  await check("steps left open by an earlier request do not start or extend a continuation", async () => {
    const agent = await createAgent("Switcher");
    const left: [string, StepStatus] = ["Book hotel", "pending"];
    const first = await send(
      agent.id,
      `Plan the trip. ${plan({ steps: [["Pick dates", "completed"], left], answer: "Which hotel do you want?" })}`,
    );
    assert.equal(await settled(first), "completed");
    const mark = loggedTurns().length;
    const second = await send(
      agent.id,
      `Fix the typo. ${plan({ steps: [left, ["Fix the typo", "completed"]], answer: "The typo is fixed." })}`,
    );
    assert.equal(await settled(second), "completed");
    assert.equal(turnsSince(mark).length, 1, "An old open step alone does not continue.");
    const third = await send(
      agent.id,
      `Ship it. ${plan(
        { steps: [left, ["Build", "completed"], ["Release", "pending"]], answer: "The build is done." },
        { steps: [left, ["Build", "completed"], ["Release", "completed"]], answer: "It is released." },
      )}`,
    );
    assert.equal(await settled(third), "completed");
    const turns = turnsSince(mark).slice(1);
    assert.deepEqual(
      turns.map((turn) => turn.note),
      [false, true],
      "Only the new open step continues, once.",
    );
    assert.ok(turns[1]?.text.includes("[pending] Release"), "The note names the new step.");
    assert.ok(!turns[1]?.text.includes("Book hotel"), "The note does not name the old step.");
    return { turns: turns.length };
  });

  await check("a message after a stop line continues the stopped plan", async () => {
    const agent = await createAgent("Resumer");
    const stuck: FakeTurn = {
      steps: [
        ["Write item 1", "completed"],
        ["Write item 2", "pending"],
        ["Write item 3", "pending"],
      ],
      answer: "Item 1 is done.",
    };
    const first = await send(agent.id, `Write the three items. ${plan(stuck, stuck)}`);
    assert.equal(await settled(first), "completed");
    assert.equal(stopLines(agent.id).length, 1, "The first request stops with a stop line.");
    const mark = loggedTurns().length;
    const second = await send(
      agent.id,
      `Keep working on my request from where you stopped. ${plan(
        {
          steps: [
            ["Write item 1", "completed"],
            ["Write item 2", "completed"],
            ["Write item 3", "pending"],
          ],
          answer: "Item 2 is done.",
        },
        {
          steps: [
            ["Write item 1", "completed"],
            ["Write item 2", "completed"],
            ["Write item 3", "completed"],
          ],
          answer: "All three items are done.",
        },
      )}`,
    );
    assert.equal(await settled(second), "completed");
    const turns = turnsSince(mark);
    assert.deepEqual(
      turns.map((turn) => turn.note),
      [false, true],
      "The open step of the stopped plan continues.",
    );
    assert.ok(turns[1]?.text.includes("[pending] Write item 3"), "The note names the open step.");
    assert.equal(stopLines(agent.id).length, 1, "The finished request adds no stop line.");
    return { turns: turns.length };
  });

  const waitRoutine = (agentId: string, name: string, instruction = "Report the job result.") =>
    current.service.createRoutine(
      {
        agentId,
        name,
        instruction,
        active: false,
        timezone: "UTC",
        schedule: { kind: "custom", expression: "0 * * * *" },
        runIn: "chat",
      },
      { recordConversationEvent: false },
    );

  await check("a turn that opens a wait does not continue", async () => {
    const agent = await createAgent("Waiter");
    const routine = waitRoutine(agent.id, "Build check", "Check the build.");
    const mark = loggedTurns().length;
    const id = await send(
      agent.id,
      `Ship it. ${plan({
        steps: [
          ["Start the build", "completed"],
          ["Ship", "pending"],
        ],
        calls: [{ tool: "await_event", arguments: { note: "Wait for the build.", routineId: routine.id } }],
        answer: "I wait for the build.",
      })}`,
    );
    assert.equal(await settled(id), "completed");
    assert.equal(current.service.listWaits(agent.id).waits.length, 1, "The wait is open.");
    assert.equal(turnsSince(mark).length, 1, "No continuation turn runs.");
    assert.equal(continuationLines(agent.id).length, 0);
    return { turns: 1 };
  });

  const openJobWait = (agentId: string, extraCalls: NonNullable<FakeTurn["calls"]> = []) => {
    const routine = waitRoutine(agentId, "Job done");
    return plan({
      steps: [],
      commands: ["start job"],
      calls: [...extraCalls, { tool: "await_event", arguments: { note: "Wait for the job.", routineId: routine.id } }],
      answer: "The job runs. I wait for it.",
    });
  };
  const checksJobAgain = (count: number): FakeTurn[] =>
    Array.from({ length: count }, (_, index) => ({
      steps: [],
      commands: [`check job ${index}`],
      answer: "The job still runs. Next, I'll check the job again.",
    }));

  const waitsWithOpenWork = (agentId: string): FakeTurn => ({
    steps: [
      ["Start the export", "completed"],
      ["Write the notes", "pending"],
    ],
    commands: ["start export"],
    calls: [
      {
        tool: "await_event",
        arguments: { note: "The export ends.", routineId: waitRoutine(agentId, "Export done").id },
      },
    ],
    answer: "The export runs. I wait for its end. The notes are still open.",
  });
  const NOTES_WRITTEN: FakeTurn = {
    steps: [
      ["Start the export", "completed"],
      ["Write the notes", "completed"],
    ],
    commands: ["write notes"],
    answer: "The notes are written. I wait for the export.",
  };
  const notesMissing: Verdict = { verdict: "continue", missing: "Write the notes." };

  for (const [name, answers, notes] of [
    ["other work is open", [notesMissing, { verdict: "waiting" }], [false, true]],
    ["all open work waits", [{ verdict: "waiting" }], [false]],
    ["the check gives no answer", ["No verdict."], [false]],
  ] satisfies [string, Verdict[], boolean[]][])
    await check(`a request that opened a wait continues only on a continue verdict: ${name}`, async () => {
      const agent = await createAgent(`Exporter${answers.length}${notes.length}${typeof answers[0]}`);
      const mark = loggedTurns().length;
      const checks = loggedChecks().length;
      const work = plan(waitsWithOpenWork(agent.id), NOTES_WRITTEN);
      const id = await send(agent.id, `Start the export and write the notes. ${verdicts(...answers)} ${work}`);
      await waitFor("each finish check", () => loggedChecks().length - checks === answers.length);
      assert.equal(await settled(id), "completed");
      const ran = loggedChecks().slice(checks);
      assert.deepEqual(
        turnsSince(mark).map((turn) => turn.note),
        notes,
      );
      assert.equal(ran.length, answers.length);
      for (const { text } of ran) {
        assert.ok(text.includes('- note "The export ends."'), "The check knows what the wait is for.");
        assert.ok(text.includes('|"waiting"'), "The check can answer waiting.");
      }
      assert.equal(stopLines(agent.id).length, 0, "The chat shows no stop line.");
      assert.equal(current.service.listWaits(agent.id).waits.length, 1, "The wait stays open.");
      return { turns: notes.length };
    });

  await check("a request that opened a wait shows no stop line at the limit when it waits", async () => {
    const agent = await createAgent("Capwaiter");
    const mark = loggedTurns().length;
    const turns = Array.from(
      { length: 31 },
      (_, index): FakeTurn => ({
        ...waitsWithOpenWork(agent.id),
        ...(index > 0 ? { calls: [] } : {}),
        commands: [`write part ${index}`],
        answer: `Part ${index} is written. I wait for the export.`,
      }),
    );
    const answers = Array.from(
      { length: 31 },
      (_, index): Verdict =>
        index < 30 ? { verdict: "continue", missing: `Write part ${index + 1}.` } : { verdict: "waiting" },
    );
    const id = await send(agent.id, `Export and write 31 parts. ${verdicts(...answers)} ${plan(...turns)}`);
    await waitFor("the last turn", () => turnsSince(mark).length === 31, 60_000);
    assert.equal(await settled(id, 60_000), "completed");
    assert.equal(turnsSince(mark).length, 31);
    assert.equal(stopLines(agent.id).length, 0, "The chat shows no stop line.");
    return { turns: 31 };
  });

  await check("a side thread that opened a wait continues its other work", async () => {
    const agent = await createAgent("Sideexporter");
    const mark = loggedTurns().length;
    const work = plan(waitsWithOpenWork(agent.id), NOTES_WRITTEN);
    const task = await runCauseEffect(
      current.service.startTask({
        agentId: agent.id,
        text: `Start the export and write the notes. ${verdicts(notesMissing, { verdict: "waiting" })} ${work}`,
      }),
    );
    await waitFor("the notes", () =>
      current.service.readTask(agent.id, task.id).messages.some((message) => message.text === NOTES_WRITTEN.answer),
    );
    assert.deepEqual(
      turnsSince(mark)
        .slice(0, 2)
        .map((turn) => turn.note),
      [false, true],
    );
    assert.equal(current.service.listWaits(agent.id).waits.length, 1, "The wait stays open.");
    return { taskId: task.id };
  });

  await check("a routine run that opened a wait gets no finish check", async () => {
    const agent = await createAgent("Routineexporter");
    const work = plan(waitsWithOpenWork(agent.id), NOTES_WRITTEN);
    const routine = waitRoutine(agent.id, "Nightly export", `Start the export. ${verdicts(notesMissing)} ${work}`);
    const mark = loggedTurns().length;
    const checks = loggedChecks().length;
    const run = await runCauseEffect(current.service.testRoutine({ agentId: agent.id, routineId: routine.id }));
    assert.ok(run.deliveryId);
    assert.equal(await settled(run.deliveryId), "completed");
    assert.deepEqual(
      turnsSince(mark).map((turn) => turn.note),
      [false],
    );
    assert.equal(loggedChecks().length, checks, "No finish check runs.");
    return { turns: 1 };
  });

  await check("a teammate's reply to a request with an open wait does not continue", async () => {
    const lead = await createAgent("Jobber");
    const helper = await createAgent("Prober");
    const mark = loggedTurns().length;
    const reply = plan({ steps: [], answer: `Job status: running. ${plan(...checksJobAgain(4))}` });
    const id = await send(lead.id, `Run the job. ${openJobWait(lead.id, [messageTo(helper.id, reply)])}`);
    assert.equal(await settled(id), "completed");
    const leadThread = turnsSince(mark).find((turn) => turn.text.includes("Run the job."))?.threadId;
    await waitFor("the lead's turn on the reply", () =>
      turnsSince(mark).some(
        (turn) =>
          turn.threadId === leadThread && !turn.text.includes("Run the job.") && turn.text.includes("Job status"),
      ),
    );
    await waitFor("the queue to end", () => queuesEnded(lead.id));
    const leadTurns = turnsSince(mark).filter((turn) => turn.threadId === leadThread);
    assert.deepEqual(
      leadTurns.map((turn) => turn.note),
      [false, false],
      "The reply turn does not continue while the wait is open.",
    );
    assert.equal(current.service.listWaits(lead.id).waits.length, 1, "The wait stays open.");
    assert.equal(continuationLines(lead.id).length, 0);
    return { turns: leadTurns.length };
  });

  await check("a status question in a chat with an open wait gets no next-step continuation", async () => {
    const agent = await createAgent("Poller");
    const first = await send(agent.id, `Run the job. ${openJobWait(agent.id)}`);
    assert.equal(await settled(first), "completed");
    const mark = loggedTurns().length;
    const checks = loggedChecks().length;
    const status = await send(agent.id, `Status? ${verdicts({ verdict: "waiting" })} ${plan(...checksJobAgain(4))}`);
    assert.equal(await settled(status), "completed");
    assert.deepEqual(
      turnsSince(mark).map((turn) => turn.note),
      [false],
      "The status turn does not continue while the wait is open.",
    );
    const ran = loggedChecks().slice(checks);
    assert.equal(ran.length, 1, "One finish check runs.");
    assert.ok(ran[0]?.text.includes("The agent opened a wait for an event"), "The finish check knows about the wait.");
    assert.ok(ran[0]?.text.includes("the event that the agent waits for"), "The finish check can answer waiting.");
    assert.equal(continuationLines(agent.id).length, 0);
    assert.equal(current.service.listWaits(agent.id).waits.length, 1, "The wait stays open.");
    return { checks: ran.length };
  });

  const startWaitingTask = (routineId: string, report: string) =>
    plan({
      steps: [],
      answer: "The job runs in a task.",
      calls: [
        {
          tool: "start_task",
          arguments: {
            title: "Long job",
            brief: plan({
              steps: [],
              commands: ["start job"],
              calls: [{ tool: "await_event", arguments: { note: "Wait for the job.", routineId } }],
              answer: `The job runs. I wait for it. ${report}`,
            }),
          },
        },
      ],
    });
  const mainTurnsAfter = async (agentId: string, mark: number, text: string) => {
    await waitFor("the main chat's turn", () =>
      chatMessages(agentId).some((message) => message.text.startsWith("The job still runs.")),
    );
    await waitFor("the queue to end", () => queuesEnded(agentId));
    assert.equal(current.service.listWaits(agentId).waits.length, 1, "The task keeps its wait open.");
    const turns = turnsSince(mark);
    const first = turns.findIndex((turn) => turn.text.includes(text) && !turn.text.includes("await_event"));
    assert.ok(first >= 0, "The main chat's turn is found.");
    return turns
      .slice(first)
      .filter((turn) => turn.threadId === turns[first]?.threadId)
      .map((turn) => turn.note);
  };

  await check("a report of a task that waits for an event does not continue the request", async () => {
    const lead = await createAgent("Dispatcher");
    const routine = waitRoutine(lead.id, "Job done");
    const mark = loggedTurns().length;
    const checks = loggedChecks().length;
    const task = startWaitingTask(routine.id, plan(...checksJobAgain(4)));
    const id = await send(lead.id, `Run the long job in a task. ${verdicts({ verdict: "waiting" })} ${task}`);
    assert.equal(await settled(id), "completed");
    await mainTurnsAfter(lead.id, mark, "The job runs. I wait for it.");
    const leadThread = turnsSince(mark).find((turn) => turn.text.includes("Run the long job"))?.threadId;
    assert.deepEqual(
      notesIn(mark, leadThread),
      [false, false],
      "The main chat does not continue while its task waits.",
    );
    const reportCheck = loggedChecks()
      .slice(checks)
      .find((entry) => entry.text.includes("<task-reports>"));
    assert.ok(reportCheck?.text.includes("the event that the agent waits for"), "The check can answer waiting.");
    return { checks: loggedChecks().length - checks };
  });

  await check("a report of a waiting task that a routine started does not continue in the main chat", async () => {
    const agent = await createAgent("Nightshift");
    const event = waitRoutine(agent.id, "Job done");
    const mark = loggedTurns().length;
    const report = `${verdicts({ verdict: "waiting" })} ${plan(...checksJobAgain(4))}`;
    const starter = waitRoutine(agent.id, "Start job", `Start the job. ${startWaitingTask(event.id, report)}`);
    const run = await runCauseEffect(current.service.testRoutine({ agentId: agent.id, routineId: starter.id }));
    assert.ok(run.deliveryId);
    assert.equal(await settled(run.deliveryId), "completed");
    const notes = await mainTurnsAfter(agent.id, mark, "The job runs. I wait for it.");
    assert.ok(!notes.includes(true), "The main chat does not continue while the routine's task waits.");
    return { turns: notes.length };
  });

  await check("after a restart, a status question does not continue while a task has an open wait", async () => {
    const agent = await createAgent("Restarter");
    const routine = waitRoutine(agent.id, "Job done");
    const id = await send(
      agent.id,
      `Run it in a task. ${startWaitingTask(routine.id, plan({ steps: [], answer: "Noted." }))}`,
    );
    assert.equal(await settled(id), "completed");
    await waitFor("the task report", () => chatMessages(agent.id).some((message) => message.text === "Noted."));
    await runCauseEffect(current.service.stop());
    current.database.close();
    current = openService();
    await runCauseEffect(current.service.initialize());
    const mark = loggedTurns().length;
    const status = await send(agent.id, `Status? ${verdicts({ verdict: "waiting" })} ${plan(...checksJobAgain(4))}`);
    assert.equal(await settled(status), "completed");
    const notes = await mainTurnsAfter(agent.id, mark, "Status?");
    assert.deepEqual(notes, [false], "The status turn does not continue while the task waits.");
    return { turns: notes.length };
  });

  for (const runIn of ["chat", "thread"] as const) {
    await check(`a wait from a routine run holds only the work that it covers (run in ${runIn})`, async () => {
      const agent = await createAgent(runIn === "chat" ? "Watcher" : "Sentinel");
      const note = `Wait for build ${runIn}-812.`;
      const routine = current.service.createRoutine(
        {
          agentId: agent.id,
          name: "Build check",
          instruction: `Review the release after its build. ${plan({
            steps: [],
            commands: ["check build"],
            calls: [{ tool: "await_event", arguments: { note } }],
            answer: "The build runs. I wait for it.",
          })}`,
          active: false,
          timezone: "UTC",
          schedule: { kind: "custom", expression: "0 * * * *" },
          runIn,
        },
        { recordConversationEvent: false },
      );
      const run = await runCauseEffect(current.service.testRoutine({ agentId: agent.id, routineId: routine.id }));
      assert.ok(run.deliveryId);
      assert.equal(await settled(run.deliveryId), "completed");
      const [wait] = current.service.listWaits(agent.id).waits;
      assert.equal(wait?.note, note, "The routine run opened the wait.");

      const ask = async (text: string, verdict: Verdict, turns: FakeTurn[], taskId?: string) => {
        const mark = loggedTurns().length;
        const checks = loggedChecks().length;
        const id = await send(agent.id, `${text} ${verdicts(verdict)} ${plan(...turns)}`, taskId);
        assert.equal(await settled(id), "completed");
        const ran = loggedChecks().slice(checks);
        const line = ran[0]?.text.split("\n").find((one) => one.startsWith(`- note "${note}"`));
        assert.ok(line?.includes("Review the release after its build."), "The check knows what the wait is for.");
        assert.ok(ran[0]?.text.includes('|"waiting"'), "The finish check can answer waiting.");
        return turnsSince(mark).map((turn) => turn.note);
      };
      assert.deepEqual(
        await ask("Continue the review.", { verdict: "waiting" }, checksJobAgain(4)),
        [false],
        "The main chat does not continue while the wait is open.",
      );
      assert.deepEqual(
        await ask("Fix the parser.", { verdict: "continue", missing: "Run the parser tests." }, [
          { steps: [], commands: ["fix parser"], answer: "I fixed the parser. The tests did not run yet." },
          { steps: [], commands: ["run parser tests"], answer: "The parser tests pass." },
        ]),
        [false, true],
        "Work that the wait does not cover continues.",
      );
      const thread = current.service.listTasks(agent.id).tasks.find((task) => task.routineId === routine.id);
      assert.ok(thread);
      current.service.reopenTask({ agentId: agent.id, taskId: thread.id });
      assert.deepEqual(
        await ask("Continue the review here.", { verdict: "waiting" }, checksJobAgain(4), thread.id),
        [false],
        "The thread of the routine does not continue while its wait is open.",
      );
      assert.deepEqual(current.service.listWaits(agent.id).waits, [wait], "The wait stays open and does not wake.");
      return { waits: 1 };
    });
  }

  const releaseRoutine = (agentId: string, active: boolean, endsAt?: string) =>
    current.service.createRoutine(
      {
        agentId,
        name: "Release queue",
        instruction: `Check the build. When it ends, release the export fix. Token: ${ROUTINE_TOKEN}`,
        active,
        timezone: "UTC",
        schedule: { kind: "custom", expression: "0 5 1 1 *" },
        ...(endsAt ? { endsAt } : {}),
      },
      { recordConversationEvent: false },
    );
  const saysRoutineWaits = (steps: FakeTurn["steps"] = []): FakeTurn[] =>
    Array.from({ length: 4 }, (_, index) => ({
      steps,
      commands: [`check build ${index}`],
      answer: "The build still runs. The routine releases the export fix when it ends.",
    }));
  const notReleased = (part: string): Verdict => ({ verdict: "continue", missing: `Release the ${part}.` });
  interface RoutineRest {
    leftNow: string;
    routineDoesRest: boolean;
  }
  const asksWithRoutine = async (
    agentId: string,
    text: string,
    verdict: Verdict,
    rest: RoutineRest | readonly RoutineRest[] | null,
    turns: FakeTurn[],
  ) => {
    const mark = loggedTurns().length;
    const checks = loggedRoutineChecks().length;
    const scripted = rest ? `<<ROUTINE${JSON.stringify([rest].flat())}ROUTINE>>` : "";
    const id = await send(agentId, `${text} ${verdicts(verdict)} ${scripted} ${plan(...turns)}`);
    assert.equal(await settled(id), "completed");
    return { notes: turnsSince(mark).map((turn) => turn.note), checks: loggedRoutineChecks().slice(checks) };
  };

  await check("a request that an active routine finishes later ends with no stop line", async () => {
    const agent = await createAgent("Releaser");
    releaseRoutine(agent.id, true);
    const covered = { leftNow: "", routineDoesRest: true };
    const waited = await asksWithRoutine(
      agent.id,
      "Release the export fix.",
      notReleased("export fix"),
      covered,
      saysRoutineWaits(),
    );
    assert.deepEqual(waited.notes, [false], "The agent does not continue while the routine does the rest.");
    const prompt = waited.checks[0]?.text ?? "";
    assert.ok(prompt.includes('- name "Release queue", schedule '), "The check knows the routine.");
    assert.ok(prompt.includes("When it ends, release the export fix."), "The check knows the task of the routine.");
    assert.ok(prompt.includes("- Release the export fix."), "The check knows the open work.");
    assert.ok(!prompt.includes(ROUTINE_TOKEN), "The check does not get a key from the task.");
    const planned = await asksWithRoutine(
      agent.id,
      "Continue the release.",
      { verdict: "done" },
      covered,
      saysRoutineWaits([
        ["Start the build", "completed"],
        ["Release the export fix", "pending"],
      ]),
    );
    assert.deepEqual(planned.notes, [false], "An open plan step that the routine does later does not continue.");
    assert.ok(planned.checks[0]?.text.includes("- Release the export fix"), "The check knows the open plan step.");
    const handedOver = await asksWithRoutine(
      agent.id,
      "Write the note, start the build and release it.",
      { verdict: "done" },
      [{ leftNow: "Start the build.", routineDoesRest: false }, covered],
      [
        {
          steps: [
            ["Write the note", "completed"],
            ["Release the new build", "pending"],
          ],
          commands: ["write note"],
          answer: "The note is written.",
        },
        { steps: [], commands: ["start build"], answer: "The build runs. The routine releases it when it ends." },
        ...saysRoutineWaits(),
      ],
    );
    assert.deepEqual(handedOver.notes, [false, true], "The step of an earlier turn also ends with the routine.");
    assert.ok(handedOver.checks[1]?.text.includes("- Release the new build"), "The check knows the step.");
    assert.equal(stopLines(agent.id).length, 0, "The chat does not say that the agent stopped.");
    return { turns: [waited.notes, planned.notes, handedOver.notes] };
  });

  await check("work that an active routine does not do still continues", async () => {
    const agent = await createAgent("Worker");
    releaseRoutine(agent.id, true);
    const fixes: FakeTurn[] = [
      { steps: [], commands: ["fix parser"], answer: "I fixed the parser. The tests did not run yet." },
      { steps: [], commands: ["run parser tests"], answer: "The parser tests pass." },
    ];
    const answers = {
      other: { leftNow: "", routineDoesRest: false },
      partLeft: { leftNow: "Run the tests.", routineDoesRest: true },
      noAnswer: null,
    };
    const notes: Record<string, boolean[]> = {};
    for (const [name, rest] of Object.entries(answers)) {
      const asked = await asksWithRoutine(agent.id, `Fix the parser (${name}).`, notReleased(name), rest, fixes);
      assert.equal(asked.checks.length > 0, true, `${name}: the check runs.`);
      assert.equal(asked.notes[1], true, `${name}: the agent continues.`);
      notes[name] = asked.notes;
    }
    const finished = await asksWithRoutine(agent.id, "Say hello.", { verdict: "done" }, null, fixes.slice(1));
    assert.equal(finished.checks.length, 0, "A request that is done starts no check of the routines.");
    return notes;
  });

  await check("a routine that does not run later, and a routine run, start no check of the routines", async () => {
    const agent = await createAgent("Pauser");
    const routine = releaseRoutine(agent.id, false);
    releaseRoutine(agent.id, true, new Date(Date.now() + 600_000).toISOString());
    const asked = await asksWithRoutine(
      agent.id,
      "Release the export fix now.",
      notReleased("paused fix"),
      { leftNow: "", routineDoesRest: true },
      saysRoutineWaits().slice(0, 2),
    );
    assert.equal(asked.checks.length, 0, "A paused routine and one with no run before its end time do not count.");
    assert.equal(asked.notes[1], true, "The agent continues.");
    const steps = (release: StepStatus): FakeTurn["steps"] => [
      ["Check the build", "completed"],
      ["Release the export fix", release],
    ];
    current.service.updateRoutine({
      agentId: agent.id,
      routineId: routine.id,
      active: true,
      instruction: `Release the export fix. ${plan(
        { steps: steps("pending"), answer: "The build ended." },
        { steps: steps("completed"), answer: "The export fix is released." },
      )} ${verdicts({ verdict: "continue", missing: "Release the fix of the run." })}`,
    });
    const run = await runCauseEffect(current.service.testRoutine({ agentId: agent.id, routineId: routine.id }));
    assert.ok(run.deliveryId);
    const checks = loggedRoutineChecks().length;
    assert.equal(await settled(run.deliveryId), "completed");
    assert.equal(loggedRoutineChecks().length, checks, "A routine run does not wait for its own next run.");
    return { turns: asked.notes };
  });

  await check("open plan steps of another request in a chat with an open wait still continue", async () => {
    const agent = await createAgent("Drafter");
    const first = await send(agent.id, `Run the job. ${openJobWait(agent.id)}`);
    assert.equal(await settled(first), "completed");
    const mark = loggedTurns().length;
    const id = await send(
      agent.id,
      `Write the report. ${verdicts({ verdict: "continue", missing: "Proofread the report." })} ${plan(
        {
          steps: [
            ["Draft", "completed"],
            ["Proofread", "pending"],
          ],
          answer: "Drafted.",
        },
        {
          steps: [
            ["Draft", "completed"],
            ["Proofread", "completed"],
          ],
          answer: "The report is done.",
        },
      )}`,
    );
    assert.equal(await settled(id), "completed");
    assert.deepEqual(
      turnsSince(mark).map((turn) => turn.note),
      [false, true],
      "The other request continues once on its open step.",
    );
    assert.equal(current.service.listWaits(agent.id).waits.length, 1, "The wait stays open.");
    return { turns: turnsSince(mark).length };
  });

  await check("a side thread continues on a next step while the agent's own chat has an open wait", async () => {
    const agent = await createAgent("Sider");
    const first = await send(agent.id, `Run the job. ${openJobWait(agent.id)}`);
    assert.equal(await settled(first), "completed");
    const mark = loggedTurns().length;
    const task = await runCauseEffect(
      current.service.startTask({
        agentId: agent.id,
        text: `Check the links. ${plan(
          { steps: [], commands: ["collect links"], answer: "Collected the links. Next, I'll check each link." },
          { steps: [], commands: ["check links"], answer: "All links work." },
        )}`,
      }),
    );
    await waitFor("the side thread to finish", () =>
      current.service.readTask(agent.id, task.id).messages.some((message) => message.text === "All links work."),
    );
    assert.deepEqual(
      turnsSince(mark)
        .slice(0, 2)
        .map((turn) => turn.note),
      [false, true],
      "The side thread continues on its next step.",
    );
    assert.equal(current.service.listWaits(agent.id).waits.length, 1, "The wait stays open.");
    return { taskId: task.id };
  });

  const openStep = Array.from(
    { length: 4 },
    (_, index): FakeTurn => ({
      steps: [
        ["Start the build", "completed"],
        ["Ship the build", "pending"],
      ],
      commands: [`check build ${index}`],
      answer: "The build still runs.",
    }),
  );

  await check(
    "a later teammate reply to a request whose wait opened on an earlier reply does not continue",
    async () => {
      const lead = await createAgent("Relay");
      const fast = await createAgent("Swift");
      const slow = await createAgent("Tardy");
      const release = join(root, "slow-teammate-reply");
      const waitTurn = openJobWait(lead.id).replace(
        "The job runs. I wait for it.",
        "Swift answered. I wait for the job.",
      );
      const fastReply = plan({ steps: [], answer: `Build started. ${waitTurn}` });
      const slowReply = plan({ steps: [], answer: `Job status: running. ${plan(...openStep)}`, holdUntil: release });
      const mark = loggedTurns().length;
      const id = await send(
        lead.id,
        `Ship the build. ${plan({
          steps: [],
          commands: ["start build"],
          calls: [messageTo(fast.id, fastReply), messageTo(slow.id, slowReply)],
          answer: "I asked Swift and Tardy.",
        })}`,
      );
      assert.equal(await settled(id), "completed");
      await waitFor(
        "the wait from the first reply",
        () => current.service.listWaits(lead.id).waits.length === 1,
        60_000,
      );
      const leadThread = turnsSince(mark).find((turn) => turn.text.includes("Ship the build."))?.threadId;
      const beforeSlow = turnsSince(mark).filter((turn) => turn.threadId === leadThread).length;
      await writeFile(release, "");
      await waitFor("the lead's turn on the second reply", () =>
        turnsSince(mark).some((turn) => turn.threadId === leadThread && turn.text.includes("Job status: running")),
      );
      await waitFor("the queue to end", () => queuesEnded(lead.id, fast.id, slow.id));
      const afterSlow = turnsSince(mark)
        .filter((turn) => turn.threadId === leadThread)
        .slice(beforeSlow);
      assert.deepEqual(
        afterSlow.map((turn) => turn.note),
        [false],
        "The second reply does not continue while the wait is open.",
      );
      assert.equal(current.service.listWaits(lead.id).waits.length, 1, "The wait stays open.");
      return { turns: afterSlow.length };
    },
  );

  await check("an unrelated next step in a chat with an open wait gets a finish check", async () => {
    const agent = await createAgent("Fixer");
    const first = await send(agent.id, `Run the job. ${openJobWait(agent.id)}`);
    assert.equal(await settled(first), "completed");
    const chat = await send(agent.id, `Thanks. ${plan({ steps: [], answer: "You're welcome." })}`);
    assert.equal(await settled(chat), "completed");
    const mark = loggedTurns().length;
    const checks = loggedChecks().length;
    const id = await send(
      agent.id,
      `Fix the parser. ${verdicts({ verdict: "continue", missing: "Run the tests of the parser." })} ${plan(
        { steps: [], answer: "I'm running the tests now." },
        { steps: [], commands: ["run parser tests"], answer: "The parser tests pass." },
      )}`,
    );
    assert.equal(await settled(id), "completed");
    const ran = loggedChecks().slice(checks);
    assert.ok(ran.length >= 1, "The finish check runs in place of the next-step continuation.");
    assert.deepEqual(
      turnsSince(mark)
        .slice(0, 2)
        .map((turn) => turn.note),
      [false, true],
      "The request continues after the finish check.",
    );
    assert.equal(current.service.listWaits(agent.id).waits.length, 1, "The wait stays open.");
    return { checks: ran.length };
  });

  await check("a teammate reply to a turn of two queued messages with an open wait does not continue", async () => {
    const lead = await createAgent("Batcher");
    const helper = await createAgent("Pinger");
    const release = join(root, "batch-busy-turn");
    const busy = await send(lead.id, `Warm up. ${plan({ steps: [], answer: "Warmed up.", holdUntil: release })}`);
    await waitFor("the busy turn", () =>
      current.service
        .listQueue(lead.id)
        .deliveries.some((delivery) => delivery.id === busy && delivery.status === "running"),
    );
    const reply = plan({ steps: [], answer: `Job status: running. ${plan(...openStep)}` });
    const mark = loggedTurns().length;
    await send(lead.id, "The build uses the cache.");
    const id = await send(lead.id, `Ship the build. ${openJobWait(lead.id, [messageTo(helper.id, reply)])}`);
    await writeFile(release, "");
    assert.equal(await settled(id), "completed");
    const shared = turnsSince(mark).find(
      (turn) => turn.text.includes("The build uses the cache.") && turn.text.includes("Ship the build."),
    );
    assert.ok(shared, "Both queued messages run in one turn.");
    await waitFor("the lead's turn on the reply", () =>
      turnsSince(mark).some((turn) => turn.threadId === shared.threadId && turn.text.includes("Job status: running")),
    );
    await waitFor("the queue to end", () => queuesEnded(lead.id, helper.id));
    const afterReply = turnsSince(mark).filter(
      (turn) => turn.threadId === shared.threadId && turn.turnId !== shared.turnId && !turn.text.includes("Warm up."),
    );
    assert.deepEqual(
      afterReply.map((turn) => turn.note),
      [false],
      "The reply does not continue while the wait is open.",
    );
    assert.equal(current.service.listWaits(lead.id).waits.length, 1, "The wait stays open.");
    return { turns: afterReply.length };
  });

  await check("a silent teammate-result turn shows no notice while the request has an open wait", async () => {
    const lead = await createAgent("Awaiter");
    const helper = await createAgent("Reporter");
    const mark = loggedTurns().length;
    const reply = plan({ steps: [], answer: `Job status: running. ${plan(silentStep)}` });
    const id = await send(lead.id, `Run the job. ${openJobWait(lead.id, [messageTo(helper.id, reply)])}`);
    assert.equal(await settled(id), "completed");
    const leadThread = turnsSince(mark).find((turn) => turn.text.includes("Run the job."))?.threadId;
    await waitFor("the lead's silent turn on the reply to end", () => {
      const replied = turnsSince(mark).some(
        (turn) =>
          turn.threadId === leadThread && !turn.text.includes("Run the job.") && turn.text.includes("Job status"),
      );
      return replied && queuesEnded(lead.id);
    });
    assert.equal(noticesOf(lead.id).length, 0, "No no-answer notice shows while the wait is open.");
    assert.equal(continuationLines(lead.id).length, 0);
    assert.equal(current.service.listWaits(lead.id).waits.length, 1, "The wait stays open.");
    await deleteWhenIdle(lead, helper);
    return { turns: turnsSince(mark).filter((turn) => turn.threadId === leadThread).length };
  });

  const waitsForJobStep = (commands: string[] | undefined): FakeTurn[] =>
    Array.from({ length: 4 }, (_, index) => ({
      steps: [
        ["Start the job", "completed"],
        ["Wait for the job to end", "inProgress"],
      ],
      ...(commands ? { commands: commands.map((command) => `${command} ${index}`) } : {}),
      answer: `The job still runs, ${index * 10} percent done.`,
    }));
  const parserFix: FakeTurn = { steps: [], commands: ["fix parser"], answer: "The parser is fixed." };
  for (const item of [
    {
      name: "a status answer whose open plan step waits for the job ends on a waiting verdict",
      agent: "Stepper",
      verdict: { verdict: "waiting", missing: "Stepper waits." },
      turns: waitsForJobStep(["check job"]),
      notes: [false],
    },
    {
      name: "a status answer with no tool whose open plan step waits for the job ends on a waiting verdict",
      agent: "Teller",
      verdict: { verdict: "waiting", missing: "Teller waits." },
      turns: waitsForJobStep(undefined),
      notes: [false],
    },
    {
      name: "a status answer whose open plan step waits for the job ends on a done verdict",
      agent: "Closer",
      verdict: { verdict: "done", missing: "Closer is done." },
      turns: waitsForJobStep(["check job"]),
      notes: [false],
    },
    {
      name: "a next step of other work continues when the finish check fails in a chat with an open wait",
      agent: "Mender",
      verdict: "Mender: not json",
      turns: [
        { steps: [], commands: ["read parser"], answer: "I found the bug. Next, I'll fix the parser." },
        parserFix,
      ],
      notes: [false, true],
    },
    {
      name: "an open plan step of other work continues when the finish check fails in a chat with an open wait",
      agent: "Planner",
      verdict: "Planner: not json",
      turns: [
        { ...parserFix, steps: [["Fix the parser", "pending"]], answer: "I found the bug." },
        { ...parserFix, steps: [["Fix the parser", "completed"]] },
      ],
      notes: [false, true],
    },
  ] satisfies { name: string; agent: string; verdict: Verdict; turns: FakeTurn[]; notes: boolean[] }[])
    await check(item.name, async () => {
      const agent = await createAgent(item.agent);
      const first = await send(agent.id, `Run the job. ${openJobWait(agent.id)}`);
      assert.equal(await settled(first), "completed");
      const mark = loggedTurns().length;
      const checks = loggedChecks().length;
      const id = await send(agent.id, `${item.agent}, go on. ${verdicts(item.verdict)} ${plan(...item.turns)}`);
      assert.equal(await settled(id), "completed");
      assert.deepEqual(
        turnsSince(mark)
          .slice(0, item.notes.length + 1)
          .map((turn) => turn.note),
        item.notes,
      );
      assert.ok(loggedChecks().length > checks, "A finish check runs first.");
      assert.equal(current.service.listWaits(agent.id).waits.length, 1, "The wait stays open.");
      await deleteWhenIdle(agent);
      return { turns: turnsSince(mark).length };
    });

  await check(
    "an open plan step with no progress stops on repeated continue verdicts in a chat with an open wait",
    async () => {
      const agent = await createAgent("Idler");
      const first = await send(agent.id, `Run the job. ${openJobWait(agent.id)}`);
      assert.equal(await settled(first), "completed");
      const mark = loggedTurns().length;
      const goOn = { verdict: "continue", missing: "Idler must write item 3." } as const;
      const idle = Array.from(
        { length: 8 },
        (): FakeTurn => ({ steps: [["Write item 3", "pending"]], answer: "Not yet." }),
      );
      const id = await send(agent.id, `Write item 3. ${verdicts(...idle.map(() => goOn))} ${plan(...idle)}`);
      assert.equal(await settled(id), "completed");
      assert.deepEqual(
        turnsSince(mark).map((turn) => turn.note),
        [false, true],
        "One continuation runs, then the unchanged step stops the chain as in a chat with no wait.",
      );
      assert.equal(stopLines(agent.id).length, 1, "The stop line shows.");
      const asks = await send(
        agent.id,
        `Write item 4. ${verdicts(
          { verdict: "continue", missing: "Idler must write item 4." },
          { verdict: "done", missing: "Idler asks for item 4.", waitsForUser: true },
        )} ${plan(
          { steps: [["Write item 4", "pending"]], commands: ["read item 4"], answer: "Item 4 is open." },
          { steps: [["Write item 4", "pending"]], answer: "Aguardo sua aprovação para o item 4." },
        )}`,
      );
      assert.equal(await settled(asks), "completed");
      assert.equal(turnsSince(mark).length, 4, "The second request continues one time.");
      assert.equal(stopLines(agent.id).length, 1, "An approval request adds no stop line.");
      await deleteWhenIdle(agent);
      return { turns: 4 };
    },
  );

  await check("a new message ends the finish check of an open plan step in a chat with an open wait", async () => {
    const agent = await createAgent("Switcher");
    const first = await send(agent.id, `Run the job. ${openJobWait(agent.id)}`);
    assert.equal(await settled(first), "completed");
    const mark = loggedTurns().length;
    const checks = loggedChecks().length;
    const status = await send(
      agent.id,
      `Switcher status? ${verdicts({ verdict: "continue", missing: "Go on.", delayMs: 15_000 })} ${plan(...waitsForJobStep(["check job"]))}`,
    );
    await waitFor("the finish check", () => loggedChecks().length > checks);
    const next = await send(agent.id, `Thanks. ${plan({ steps: [], answer: "You're welcome." })}`);
    assert.equal(await settled(next), "completed");
    assert.equal(await settled(status), "completed");
    assert.deepEqual(
      turnsSince(mark).map((turn) => turn.note),
      [false, false],
      "No continuation runs after the new message.",
    );
    await deleteWhenIdle(agent);
    return { turns: 2 };
  });

  for (const item of [
    {
      name: "a next step for a message that joins a reply turn continues while the reply's request has an open wait",
      agent: "Joiner",
      verdict: { verdict: "continue", missing: "Joiner must fix the parser." },
      steps: [],
      answer: "I found the bug. Next, I'll fix the parser.",
      notes: [false, true],
    },
    {
      name: "an open plan step for a message that joins a reply turn continues while the reply's request has an open wait",
      agent: "Merger",
      verdict: { verdict: "continue", missing: "Merger must fix the parser." },
      steps: [["Fix the parser", "pending"]],
      answer: "I found the bug.",
      notes: [false, true],
    },
    {
      name: "a status question that joins a reply turn ends on a waiting verdict while the request has an open wait",
      agent: "Asker",
      verdict: { verdict: "waiting", missing: "Asker waits." },
      steps: [],
      answer: "The job still runs. Next, I'll check the job again.",
      notes: [false],
    },
  ] satisfies {
    name: string;
    agent: string;
    verdict: Verdict;
    steps: FakeTurn["steps"];
    answer: string;
    notes: boolean[];
  }[])
    await check(item.name, async () => {
      const lead = await createAgent(item.agent);
      const helper = await createAgent(`${item.agent}Aide`);
      const release = join(root, `joined-${item.agent}`);
      const mark = loggedTurns().length;
      const reply = plan({
        steps: [],
        answer: `Helper result: 42. ${plan(
          {
            steps: item.steps,
            commands: ["read parser"],
            answer: item.answer,
            holdUntil: release,
            takesSteer: true,
          },
          {
            steps: item.steps.map(([text]) => [text, "completed"]),
            commands: ["fix parser"],
            answer: "The parser is fixed.",
          },
        )}`,
      });
      const id = await send(lead.id, `Run the job. ${openJobWait(lead.id, [messageTo(helper.id, reply)])}`);
      assert.equal(await settled(id), "completed");
      const leadThread = turnsSince(mark).find((turn) => turn.text.includes("Run the job."))?.threadId;
      const replyTurns = () =>
        turnsSince(mark).filter((turn) => turn.threadId === leadThread && !turn.text.includes("Run the job."));
      const replyTurn = await waitFor("the reply turn", () => replyTurns()[0]);
      const joined = await send(lead.id, `${item.agent}, fix the parser now. ${verdicts(item.verdict)}`);
      await waitFor(
        "the message to join the reply turn",
        () => current.mailbox.getDelivery(joined)?.delivery.turnId === replyTurn.turnId,
      );
      await writeFile(release, "");
      assert.equal(await settled(joined), "completed");
      await waitFor("the queue to end", () => queuesEnded(lead.id));
      assert.deepEqual(
        replyTurns().map((turn) => turn.note),
        item.notes,
      );
      assert.equal(current.service.listWaits(lead.id).waits.length, 1, "The wait stays open.");
      await deleteWhenIdle(lead, helper);
      return { turns: replyTurns().length };
    });

  for (const item of [
    {
      name: "a teammate reply turn with no steps and no text runs again while the request has an open wait",
      agent: "Rerunner",
      turns: [{ steps: [], noAnswer: true }],
      notes: [false, false],
      errors: 1,
    },
    {
      name: "a teammate reply turn whose stream drops recovers while the request has an open wait",
      agent: "Recoverer",
      turns: [
        { steps: [], cutOff: STREAM_DROPPED },
        { steps: [], answer: "Helper says 42." },
      ],
      notes: [false, true],
      errors: 0,
    },
  ] satisfies { name: string; agent: string; turns: FakeTurn[]; notes: boolean[]; errors: number }[])
    await check(item.name, async () => {
      const lead = await createAgent(item.agent);
      const helper = await createAgent(`${item.agent}Aide`);
      const mark = loggedTurns().length;
      const since = current.events.length;
      const reply = plan({ steps: [], answer: `Helper result: 42. ${plan(...item.turns)}` });
      const id = await send(lead.id, `Run the job. ${openJobWait(lead.id, [messageTo(helper.id, reply)])}`);
      assert.equal(await settled(id), "completed");
      const leadThread = turnsSince(mark).find((turn) => turn.text.includes("Run the job."))?.threadId;
      const replyTurns = () =>
        turnsSince(mark).filter((turn) => turn.threadId === leadThread && !turn.text.includes("Run the job."));
      await waitFor("the reply turns", () => replyTurns().length >= item.notes.length);
      await waitFor("the queue to end", () => queuesEnded(lead.id));
      assert.deepEqual(
        replyTurns().map((turn) => turn.note),
        item.notes,
      );
      assert.equal(errorsFor(lead.id, since).length, item.errors);
      assert.equal(current.service.listWaits(lead.id).waits.length, 1, "The wait stays open.");
      await deleteWhenIdle(lead, helper);
      return { turns: replyTurns().length };
    });

  await check("Stop during a continuation ends the chain, and the next message works", async () => {
    const agent = await createAgent("Stopped");
    const mark = loggedTurns().length;
    const since = current.events.length;
    const id = await send(
      agent.id,
      `Migrate it. ${plan(
        {
          steps: [
            ["Copy", "completed"],
            ["Verify", "pending"],
            ["Clean", "pending"],
          ],
        },
        {
          steps: [
            ["Copy", "completed"],
            ["Verify", "completed"],
            ["Clean", "pending"],
          ],
          delayMs: 30_000,
        },
      )}`,
    );
    const continuation = await waitFor("the continuation turn", () => turnsSince(mark).find((turn) => turn.note));
    await runCauseEffect(current.service.interrupt(agent.id, continuation.turnId));
    const status = await settled(id);
    assert.equal(status, "interrupted", "The request ends as stopped.");
    assert.equal(turnsSince(mark).length, 2, "No other continuation turn runs.");
    const next = await send(agent.id, "Thanks.");
    assert.equal(await settled(next), "completed", "The next message completes.");
    assert.equal(turnsSince(mark).at(-1)?.note, false);
    assert.equal(continuationLines(agent.id).length, 1);
    assert.equal(errorsFor(agent.id, since).length, 0, "No error shows.");
    return { status };
  });

  await check("a message that waits in the queue stops the continuation and runs next", async () => {
    const agent = await createAgent("Queued");
    const mark = loggedTurns().length;
    const first = await send(
      agent.id,
      `Sort the files. ${plan({
        steps: [
          ["List", "completed"],
          ["Sort", "pending"],
        ],
        delayMs: 1_500,
      })}`,
    );
    await waitFor("the first turn", () => turnsSince(mark).length === 1);
    const second = await send(agent.id, "Use the date order.");
    assert.equal(await settled(first), "completed");
    assert.equal(await settled(second), "completed");
    const turns = turnsSince(mark);
    assert.deepEqual(
      turns.map((turn) => turn.note),
      [false, false],
      "No continuation turn runs.",
    );
    assert.ok(turns[1]?.text.includes("Use the date order."), "The waiting message runs next.");
    assert.equal(continuationLines(agent.id).length, 0);
    return { turns: turns.length };
  });

  await check("a side thread continues in its own thread only", async () => {
    const agent = await createAgent("Threads");
    const mark = loggedTurns().length;
    const task = await runCauseEffect(
      current.service.startTask({
        agentId: agent.id,
        text: `Check the links. ${plan(
          {
            steps: [
              ["Collect", "completed"],
              ["Check", "pending"],
            ],
          },
          {
            steps: [
              ["Collect", "completed"],
              ["Check", "completed"],
            ],
            answer: "All links work.",
          },
        )}`,
      }),
    );
    await waitFor("the side thread to finish", () =>
      current.service.readTask(agent.id, task.id).messages.some((message) => message.text === "All links work."),
    );
    assert.deepEqual(
      turnsSince(mark).map((turn) => turn.note),
      [false, true],
    );
    assert.equal(continuationLines(agent.id, task.threadId).length, 1, "The side thread shows the line.");
    assert.equal(continuationLines(agent.id).length, 0, "The agent's own chat shows no line.");
    return { taskId: task.id };
  });

  await check("a side thread that the agent briefs gets one finish check continuation", async () => {
    const agent = await createAgent("Background");
    const mark = loggedTurns().length;
    const checks = loggedChecks().length;
    const brief = `Check the prices. ${verdicts(
      { verdict: "continue", missing: "Open the price page of the second plan." },
      { verdict: "continue", missing: "Write the answer in two lines." },
    )} ${plan(
      { steps: [], commands: ["fetch plan-one"], answer: "Plan one costs 10." },
      { steps: [], commands: ["fetch plan-two"], answer: "Plan one costs 10. Plan two costs 12." },
      { steps: [], commands: ["fetch plan-two"], answer: "Two lines." },
    )}`;
    const id = await send(
      agent.id,
      `Check the prices in the background. ${plan({
        steps: [],
        answer: "A thread checks the prices.",
        calls: [{ tool: "start_task", arguments: { title: "Prices", brief } }],
      })}`,
    );
    assert.equal(await settled(id), "completed");
    const report = await waitFor("the thread's answer in the main chat", () =>
      chatMessages(agent.id).find((message) => message.id.startsWith("task-report:")),
    );
    assert.equal(report.text, "Plan one costs 10. Plan two costs 12.", "The main chat shows the full last answer.");
    await waitFor("the shown answer to wake the agent", () =>
      turnsSince(mark).some(
        (turn) => !turn.note && turn.text.includes("OpenBot already showed this answer to the user in your main chat"),
      ),
    );
    await waitFor("the side thread to end", () => queuesEnded(agent.id));
    const notes = turnsSince(mark).filter((turn) => turn.note);
    assert.equal(notes.length, 1, "Only one finish check continuation runs.");
    const ran = loggedChecks()
      .slice(checks)
      .filter((entry) => entry.text.includes("Check the prices.") && !entry.text.includes("<task-reports>"));
    assert.equal(ran.length, 1, "The continuation turn gets no second check.");
    assert.ok(ran[0]?.text.includes("one of its own background threads"), "The check knows the brief.");
    assert.ok(ran[0]?.text.includes('In a background thread, choose "continue" only when'));
    const note = notes[0]?.text ?? "";
    assert.ok(note.includes("Open the price page of the second plan."), "The note names the gap.");
    assert.ok(note.includes("End with your complete final answer"), "The note asks for the full answer.");
    assert.ok(!note.includes("The user already sees your last answer."));
    return { continuations: notes.length, checks: ran.length };
  });

  await check("threads that the agent starts in one turn report to the agent", async () => {
    const agent = await createAgent("Parallel");
    const mark = loggedTurns().length;
    const first = `Check plan one. ${plan(
      {
        steps: [
          ["Fetch", "completed"],
          ["Compare", "pending"],
        ],
        answer: "Fetched.",
      },
      {
        steps: [
          ["Fetch", "completed"],
          ["Compare", "completed"],
        ],
        answer: "Plan one costs 10.",
      },
    )}`;
    const second = `Check plan two. ${plan({ steps: [], answer: "Plan two costs 12." })}`;
    const id = await send(
      agent.id,
      `Compare the plans in the background. ${plan({
        steps: [],
        answer: "Two threads check the plans.",
        calls: [
          { tool: "start_task", arguments: { title: "Plan one", brief: first } },
          { tool: "start_task", arguments: { title: "Plan two", brief: second } },
        ],
      })}`,
    );
    assert.equal(await settled(id), "completed");
    await waitFor("both answers to reach the agent", () =>
      ["Plan one costs 10.", "Plan two costs 12."].every((answer) =>
        turnsSince(mark).some((turn) => !turn.note && turn.text.includes(answer)),
      ),
    );
    await waitFor("the queue to end", () => queuesEnded(agent.id));
    const shown = chatMessages(agent.id).filter((message) => message.id.startsWith("task-report:"));
    assert.equal(shown.length, 0, "No answer shows in the main chat before the agent combines them.");
    const note = await waitFor(
      "the plan continuation note in the thread",
      () => turnsSince(mark).find((turn) => turn.note && turn.text.includes("open steps"))?.text,
    );
    assert.ok(note.includes("End with your complete final answer"), "The plan note asks for the full answer.");
    return { shown: shown.length };
  });

  await check("a user's message in a side thread keeps each finish check continuation", async () => {
    const agent = await createAgent("ThreadUser");
    const task = await runCauseEffect(
      current.service.startTask({ agentId: agent.id, text: `Start. ${plan({ steps: [], answer: "Started." })}` }),
    );
    await waitFor("the side thread to start", () =>
      current.service.readTask(agent.id, task.id).messages.some((message) => message.text === "Started."),
    );
    const mark = loggedTurns().length;
    const checks = loggedChecks().length;
    const id = await send(
      agent.id,
      `Check the prices. ${verdicts(
        { verdict: "continue", missing: "Open the price page of the second plan." },
        { verdict: "continue", missing: "Open the price page of the third plan." },
        { verdict: "done" },
      )} ${plan(
        { steps: [], commands: ["fetch plan-one"], answer: "Plan one costs 10." },
        { steps: [], commands: ["fetch plan-two"], answer: "Plan two costs 12." },
        { steps: [], commands: ["fetch plan-three"], answer: "Plan three costs 15." },
      )}`,
      task.id,
    );
    assert.equal(await settled(id), "completed");
    const turns = turnsSince(mark);
    assert.deepEqual(
      turns.map((turn) => turn.note),
      [false, true, true],
      "Each continue verdict continues the request.",
    );
    const ran = loggedChecks().slice(checks);
    assert.equal(ran.length, 3, "Each turn gets a check.");
    assert.ok(!ran[0]?.text.includes("one of its own background threads"), "The check does not see a brief.");
    assert.ok(turns[1]?.text.includes("The user already sees your last answer."));
    return { turns: turns.length, checks: ran.length };
  });

  await check("a thread that is read during a reply shows each part of the reply one time", async () => {
    const agent = await createAgent("ThreadReader");
    const parts = Array.from({ length: 40 }, (_, index) => `Part ${index}. `);
    const answer = parts.join("").trimEnd();
    const since = current.events.length;
    const task = await runCauseEffect(
      current.service.startTask({
        agentId: agent.id,
        text: `Write the parts. ${plan({ steps: [], streams: parts, answer })}`,
      }),
    );
    const reads: { text: string; messageId: string; revision: number; nextEvent: number }[] = [];
    await waitFor("the reply to end", () => {
      const thread = current.service.readTask(agent.id, task.id);
      const message = thread.messages.find((item) => item.author === "assistant" && item.text.startsWith("Part 0."));
      if (!message) return false;
      if (message.status !== "streaming") return true;
      reads.push({
        text: message.text,
        messageId: message.id,
        revision: thread.revision,
        nextEvent: current.events.length,
      });
      return false;
    });
    assert.ok(reads.length > 5, "The thread is read during the reply.");
    const deltas = current.events
      .map((event, index) => ({ event, index }))
      .slice(since)
      .flatMap(({ event, index }) => (event.type === "agent-task-conversation-delta" ? [{ ...event, index }] : []));
    assert.ok(deltas.length > 5, "The reply arrives in parts.");
    for (const read of reads) {
      const later = deltas
        .filter((delta) => delta.messageId === read.messageId && delta.index >= read.nextEvent)
        .filter((delta) => delta.revision > read.revision)
        .map((delta) => delta.delta)
        .join("");
      assert.equal((read.text + later).trimEnd(), answer, "A read and the later parts give the reply one time.");
    }
    return { reads: reads.length, deltas: deltas.length };
  });

  const collected: FakeTurn = {
    steps: [
      ["Collect the prices", "completed"],
      ["Send the report", "pending"],
    ],
    commands: ["collect prices"],
    answer: "I collected the prices.",
  };
  const sendsNext = (report: string): Verdict => ({ verdict: "continue", missing: `Send the ${report} report.` });

  const dueReports = (deliveryId: string) =>
    current.database.connection
      .prepare("SELECT command_id FROM orchestration_command_receipts WHERE command_id LIKE ?")
      .all(`routine:report-due:%${deliveryId}%`).length;

  async function routineOutputs(agentId: string, routineId: string) {
    const { database, mailbox } = current;
    const routines = new AgentRoutineStore(database);
    const posts: string[] = [];
    const handed: string[] = [];
    const results = await Effect.runPromise(
      createRoutineResults({
        store: new RoutineResultStore(database),
        runTurns: (deliveryId) => mailbox.routineRunTurns(deliveryId),
        turnAnswer: (id, turnId) =>
          latestTurnAnswer(database.readTurnAssistantMessages(id, turnId), turnId)?.text ?? null,
        connection: () => ({ platform: "slack", name: "Family" }),
        options: () => Effect.succeed([]),
        post: (_connection, _place, markdown) =>
          Effect.sync(() => {
            posts.push(markdown);
            return { posted: true as const };
          }),
        changed: () => {},
      }),
    );
    const flows = await Effect.runPromise(
      createRoutineFlows({
        store: new RoutineFlowStore({ database }),
        routines: routineFlowRoutines(routines),
        delivery: (deliveryId) => {
          const found = mailbox.getDelivery(deliveryId)?.delivery;
          return found ? { status: found.status, turnId: found.turnId, error: found.error } : null;
        },
        laterTurns: (deliveryId) => current.service.routineLaterTurns(deliveryId),
        turnAnswer: (id, turnId) => routines.answerToHandOn(id, turnId),
        stoppedByPerson: (id, turnId) => current.service.turnStoppedByPerson(id, turnId),
        runAnswer: (id, deliveryId) =>
          routineRunAnswer(mailbox.getDelivery(deliveryId), (turnId) => routines.answerToHandOn(id, turnId)),
        agentName: (id) => id,
        sendHandoff: ({ run, text }) =>
          Effect.sync(() => {
            if (run.routineId === routineId) handed.push(text);
            return randomUUID();
          }),
        stopRoutineRun: () => Effect.void,
        stopDelivery: () => Effect.void,
        changed: () => {},
      }),
    );
    const { connectionId } = current.service.messaging.store.ensureConnection("slack", "T-FAMILY", "Family");
    new RoutineResultStore(database).setDestination(routineId, {
      connectionId,
      platform: "slack",
      connectionName: "Family",
      placeId: "reports",
      placeName: "Reports",
    });
    const flowStore = new RoutineFlowStore({ database });
    if (flowStore.linksForRoutines([routineId]).length === 0)
      flowStore.createLink(agentId, { routineId, fromAgentId: agentId, toAgentId: nextAgent.id });
    return {
      async read() {
        await Effect.runPromise(results.sweep());
        await Effect.runPromise(flows.sweep());
        return { posts: [...posts], handed: [...handed] };
      },
      async close() {
        await Effect.runPromise(results.close());
        await Effect.runPromise(flows.close());
      },
    };
  }

  const nextAgent = await createAgent("Nextagent");

  type RoutineAgent = Awaited<ReturnType<typeof createAgent>>;

  async function startRoutine(
    name: string,
    instruction: string,
    prepare: (agent: RoutineAgent) => Promise<void> = async () => {},
  ) {
    const agent = await createAgent(name);
    await prepare(agent);
    const routine = current.service.createRoutine(
      {
        agentId: agent.id,
        name: `${name} report`,
        instruction,
        active: false,
        timezone: "UTC",
        schedule: { kind: "custom", expression: "0 9 * * *" },
        runIn: "chat",
      },
      { recordConversationEvent: false },
    );
    const outputs = await routineOutputs(agent.id, routine.id);
    const since = current.events.length;
    const mark = loggedTurns().length;
    const { id, deliveryId } = await runCauseEffect(
      current.service.testRoutine({ agentId: agent.id, routineId: routine.id }),
    );
    assert.ok(deliveryId);
    const taskId = () => current.service.listTasks(agent.id).tasks.find((task) => task.routineId === routine.id)?.id;
    const read = async () => {
      const worker = current.service.listTasks(agent.id).tasks.find((task) => task.routineId === routine.id);
      assert.ok(worker);
      const run = current.mailbox.getDelivery(deliveryId);
      const request = instruction.split(" <<")[0] ?? instruction;
      const thread = chatMessages(agent.id, worker.threadId);
      const runTurnIds = new Set([...(run?.planContinuation?.turnIds ?? []), run?.delivery.turnId]);
      const { posts, handed } = await outputs.read();
      await outputs.close();
      return {
        turns: turnsSince(mark).filter((turn) => runTurnIds.has(turn.turnId)),
        checks: loggedChecks().filter((check) => check.text.includes(request)).length,
        thread,
        card: routineRunDetails(thread, id),
        chat: chat().flatMap((message) => (message.text ? [message.text] : [])),
        files: chat().flatMap((message) => message.attachments?.map(({ name }) => name) ?? []),
        cards: chatMessages(agent.id).filter((message) => message.id === routineCardMessageId(id)).length,
        ends: current.events.slice(since).filter((event) => event.type === "thread-turn-completed").length,
        status: current.service.listRoutineRuns({ agentId: agent.id, routineId: routine.id })[0]?.status,
        posts,
        handed,
      };
    };
    const chat = () => chatMessages(agent.id).filter((message) => message.id.startsWith(routineReportMessageId(id)));
    return { agent, routine, id, deliveryId, mark, taskId, chat, read };
  }

  async function runRoutine(name: string, instruction: string, prepare?: (agent: RoutineAgent) => Promise<void>) {
    const { deliveryId, chat, read } = await startRoutine(name, instruction, prepare);
    await settled(deliveryId);
    await waitFor("the routine report", () => chat().length > 0);
    await waitFor("the report to be settled", () => dueReports(deliveryId) === 0);
    return read();
  }

  function assertSameAnswer(run: Awaited<ReturnType<typeof runRoutine>>, name: string, answer: string) {
    assert.deepEqual(run.posts, [`**${name} report**\n\n${answer}`], `${name}: the chat app gets the answer once.`);
    const handsOn = run.status === "succeeded" ? 1 : 0;
    assert.equal(run.handed.filter((text) => text.includes(answer)).length, handsOn, `${name}: the next agent.`);
    assert.equal(run.handed.length, handsOn, name);
  }

  await check("a routine run goes on until its plan is done and reports once", async () => {
    const run = await runRoutine(
      "Prices",
      `Report the prices. ${verdicts(sendsNext("price"))} ${plan(collected, {
        steps: [
          ["Collect the prices", "completed"],
          ["Send the report", "completed"],
        ],
        answer: "All prices are in the report.",
      })}`,
    );
    assert.deepEqual(
      run.turns.map((turn) => turn.note),
      [false, true],
    );
    assert.equal(run.turns[1]?.threadId, run.turns[0]?.threadId, "The run goes on in its session.");
    const note = run.turns[1]?.text ?? "";
    assert.ok(note.includes("Send the price report.") && note.includes("[pending] Send the report"));
    assert.ok(note.includes("check if you already did it in this run"), "The note guards against a second post.");
    assert.ok(note.includes("End with the complete report"));
    assert.ok(note.includes("Automatic continuation 1 of 3."));
    assert.deepEqual(run.chat, ["All prices are in the report."], "The chat gets only the complete report.");
    assertSameAnswer(run, "Prices", "All prices are in the report.");
    assert.equal(run.ends, 1, "Only the end of the run notifies.");
    const reported = run.thread.findLast((message) => message.author === "assistant");
    assert.equal(run.card?.endedAt, reported?.createdAt, "The card shows the time of the whole run.");
    assert.equal(run.card?.answer, undefined, "The card does not show the first answer.");
    assert.equal(run.status, "succeeded");
    return { turns: run.turns.length, report: run.chat };
  });

  await check("a routine run with a forgotten step, no verdict or a wait for the user ends as before", async () => {
    const ends: [string, Verdict][] = [
      ["Forgotten", { verdict: "done" }],
      ["Unclear", "no JSON"],
      ["Asking", { verdict: "user" }],
      ["Waiting", { verdict: "waiting" }],
    ];
    for (const [name, verdict] of ends) {
      const run = await runRoutine(name, `Report for ${name}. ${verdicts(verdict)} ${plan(collected)}`);
      assert.equal(run.turns.length, 1, name);
      assert.equal(run.checks, 1, name);
      assert.deepEqual(run.chat, ["I collected the prices."], name);
      assertSameAnswer(run, name, "I collected the prices.");
      assert.equal(run.status, "succeeded", name);
    }
    const planless = await runRoutine("Planless", `Say hello. ${plan({ steps: [], answer: "Hello from the run." })}`);
    assert.equal(planless.turns.length, 1);
    assert.equal(planless.checks, 0, "A run with no open step needs no check.");
    return { runs: ends.length + 1 };
  });

  await check("a routine run stops at its limit or with no progress, and the chat says so", async () => {
    const stopped = sourceText("status.agent.planStopped");
    const part = (index: number): FakeTurn => ({ ...collected, answer: `Part ${index} is ready.` });
    const limit = await runRoutine(
      "Endless",
      `Report without end. ${verdicts(...Array.from({ length: 5 }, () => sendsNext("endless")))} ${plan(part(1), part(2), part(3), part(4), part(5))}`,
    );
    assert.equal(limit.turns.length, 4, "At most three continuations run.");
    assert.deepEqual(limit.chat, ["Part 4 is ready.", stopped]);
    assert.ok(limit.thread.some((message) => message.id.endsWith(":plan-stopped") && message.text === stopped));
    const { commands: _commands, ...talks } = collected;
    const idle = await runRoutine(
      "Idle",
      `Report with no work. ${verdicts(...Array.from({ length: 3 }, () => sendsNext("idle")))} ${plan(collected, talks, talks)}`,
    );
    assert.equal(idle.turns.length, 2, "A continuation with no work ends the run.");
    assert.deepEqual(idle.chat, ["I collected the prices.", stopped]);
    return { limit: limit.turns.length, idle: idle.turns.length };
  });

  await check("a routine run that goes on and then has nothing to add still gives its report", async () => {
    const quietEnds: [string, Partial<FakeTurn>][] = [
      ["Silent", { answer: "[[no-update]]" }],
      ["Quiettool", { answer: "Nothing to add.", calls: [{ tool: "routine_no_update", arguments: {} }] }],
      ["Noresponse", { answer: "No response requested." }],
    ];
    for (const [name, end] of quietEnds) {
      const run = await runRoutine(
        name,
        `Report for ${name}. ${verdicts(sendsNext(name))} ${plan(collected, {
          steps: [
            ["Collect the prices", "completed"],
            ["Send the report", "completed"],
          ],
          commands: ["send report"],
          ...end,
        })}`,
      );
      assert.equal(run.turns.length, 2, name);
      assert.deepEqual(run.chat, ["I collected the prices."], `${name}: the first answer is not lost.`);
      assert.equal(run.status, "succeeded", name);
      assert.equal(run.ends, 1, `${name}: the report notifies.`);
      assert.equal(run.cards, 1, `${name}: the card of the run stays.`);
      assertSameAnswer(run, name, "I collected the prices.");
    }
    const filler = await runRoutine(
      "Fillermiddle",
      `Report the fillers. ${verdicts(sendsNext("filler"), sendsNext("filler"))} ${plan(
        collected,
        { ...collected, commands: ["look again"], answer: "No response requested." },
        { steps: [["Send the report", "completed"]], commands: ["send report"], answer: "[[no-update]]" },
      )}`,
    );
    assert.equal(filler.turns.length, 3);
    assert.deepEqual(filler.chat, ["I collected the prices."], "A filler does not replace the first answer.");
    assertSameAnswer(filler, "Fillermiddle", "I collected the prices.");
    return { ends: quietEnds.length + 1 };
  });

  await check("a routine run whose continuation fails, stops or does not start keeps its first answer", async () => {
    const statuses: Record<string, string | undefined> = {};
    const ends: [string, Partial<FakeTurn>][] = [
      ["Exited", { exits: true }],
      ["Refusedstart", { refusesStart: true }],
      ["Cutoff", { cutOff: "The upstream service refused the call." }],
    ];
    for (const [name, end] of ends) {
      const run = await runRoutine(
        name,
        `Report for ${name}. ${verdicts(sendsNext(name))} ${plan(collected, { ...collected, ...end })}`,
      );
      assert.deepEqual(run.chat, ["I collected the prices."], name);
      assert.notEqual(run.status, "succeeded", name);
      assert.equal(run.cards, 1, name);
      assertSameAnswer(run, name, "I collected the prices.");
      statuses[name] = run.status;
    }
    return statuses;
  });

  await check("a routine run that goes on reports the files of all its turns once", async () => {
    const attach = (...paths: string[]) => [{ tool: "attach_files_to_response", arguments: { paths } }];
    const done: FakeTurn["steps"] = [
      ["Collect the prices", "completed"],
      ["Send the report", "completed"],
    ];
    const cases: [string, FakeTurn, string[]][] = [
      ["Firstfile", { steps: done, answer: "The chart is attached." }, ["chart.txt"]],
      [
        "Samefile",
        { steps: done, answer: "Both are attached.", calls: attach("chart.txt", "table.txt") },
        ["chart.txt", "table.txt"],
      ],
      ["Quietfile", { steps: done, answer: "[[no-update]]" }, ["chart.txt"]],
      ["Failedfile", { ...collected, refusesStart: true }, ["chart.txt"]],
    ];
    for (const [name, last, files] of cases) {
      const run = await runRoutine(
        name,
        `Report for ${name}. ${verdicts(sendsNext(name))} ${plan({ ...collected, calls: attach("chart.txt") }, last)}`,
        async ({ workspacePath }) => {
          await writeFile(join(workspacePath, "chart.txt"), "prices");
          await writeFile(join(workspacePath, "table.txt"), "all prices");
        },
      );
      assert.deepEqual(run.files.toSorted(), files, name);
      assert.equal(run.chat.length, 1, `${name}: one text.`);
    }
    const release = join(root, "late-files");
    const late = await startRoutine(
      "Latefile",
      `Report for Latefile. ${verdicts(sendsNext("Latefile"))} ${plan(
        { ...collected, calls: attach("chart.txt") },
        { steps: done, answer: "The backup still runs.", background: release, later: "The backup passed." },
      )}`,
      ({ workspacePath }) => writeFile(join(workspacePath, "chart.txt"), "prices"),
    );
    await settled(late.deliveryId);
    await waitFor("the first report", () => late.chat().some((message) => message.text === "The backup still runs."));
    await writeFile(release, "");
    await waitFor("the later report", () => late.chat().some((message) => message.text === "The backup passed."));
    const later = await late.read();
    assert.deepEqual(later.files, ["chart.txt"], "A later reply of the run does not send the files again.");
    return { cases: cases.length };
  });

  await check("a message in the thread while the first turn of a routine run closes keeps the report", async () => {
    const { mailbox, service } = current;
    const requeue = mailbox.requeueForPlan;
    let sent = false;
    mailbox.requeueForPlan = (deliveryId, turnId, from) =>
      requeue(deliveryId, turnId, from).pipe(
        Effect.tap(() => {
          const context = mailbox.getDelivery(deliveryId);
          const taskId = mailbox.taskIdForDelivery(deliveryId);
          if (sent || !context || !taskId) return Effect.void;
          sent = true;
          const agentId = context.delivery.recipientAgentId;
          return service
            .sendMessage({ agentId, taskId, text: "How is it going?", attachmentDraftIds: [] })
            .pipe(Effect.ignore, Effect.andThen(Effect.sleep("1 second")));
        }),
      );
    try {
      const run = await runRoutine(
        "Joined",
        `Report for Joined. ${verdicts(sendsNext("Joined"))} ${plan(collected, { ...collected, answer: "Not reached." })}`,
      );
      assert.ok(sent);
      assert.deepEqual(run.chat, ["I collected the prices."]);
      assert.equal(run.status, "succeeded");
      assertSameAnswer(run, "Joined", "I collected the prices.");
      return { report: run.chat };
    } finally {
      mailbox.requeueForPlan = requeue;
    }
  });

  await check("a routine run that the user stops during its continuation sends nothing", async () => {
    for (const stop of ["run", "thread"]) {
      const name = `Stopped${stop}`;
      const release = join(root, name);
      const { agent, routine, id, deliveryId, mark, taskId, chat, read } = await startRoutine(
        name,
        `Report for ${name}. ${verdicts(sendsNext(name))} ${plan(collected, { ...collected, holdUntil: release })}`,
      );
      await waitFor("the continuation", () => turnsSince(mark).some((turn) => turn.note));
      await waitFor("the running continuation", () => current.mailbox.getDelivery(deliveryId)?.delivery.turnId);
      if (stop === "run")
        await runCauseEffect(current.service.stopRoutineRun({ agentId: agent.id, routineId: routine.id, runId: id }));
      else {
        const task = taskId();
        assert.ok(task);
        await runCauseEffect(current.service.stopTask({ agentId: agent.id, taskId: task }));
      }
      await settled(deliveryId);
      const run = await read();
      assert.deepEqual(chat(), [], name);
      assert.deepEqual([run.posts, run.handed], [[], []], name);
      assert.ok(run.status === "cancelled" || run.status === "interrupted", `${name}: ${run.status}`);
    }
    return { stops: 2 };
  });

  for (const stop of ["run", "thread", "delete"] as const)
    await check(`a stop between two turns of a routine run ends it with no more work (${stop})`, async () => {
      const outcomes: string[] = [];
      for (const moment of ["check", "closing", "waiting"] as const) {
        const { mailbox, service } = current;
        const name = `Between${stop}${moment}`;
        const { requeueForPlan, nextQueued } = mailbox;
        let heldLane = false;
        let requeued = false;
        let stopped = false;
        const started = startRoutine(
          name,
          `Report for ${name}. ${verdicts({ verdict: "continue", missing: `Send ${name}.`, ...(moment === "check" ? { delayMs: 3_000 } : {}) })} ${plan(collected, { ...collected, answer: "Second turn worked." })}`,
        );
        const { agent, routine, id, deliveryId, mark, taskId, chat, read } = await started;
        if (moment === "waiting")
          mailbox.nextQueued = (agentId, lane) => {
            if (agentId !== agent.id || !requeued || stopped) return nextQueued.call(mailbox, agentId, lane);
            heldLane = true;
            return null;
          };
        mailbox.requeueForPlan = (delivery, turnId, from) =>
          requeueForPlan(delivery, turnId, from).pipe(
            Effect.tap(() => {
              if (delivery !== deliveryId) return Effect.void;
              requeued = true;
              return moment === "closing" ? Effect.sleep("1500 millis") : Effect.void;
            }),
          );
        try {
          if (moment === "check")
            await waitFor("the open check", () =>
              loggedChecks().some((check) => check.text.includes(`Report for ${name}.`)),
            );
          else await waitFor("the continuation", () => requeued);
          if (moment === "waiting") {
            await waitFor("the closed turn", () => heldLane);
            await new Promise((done) => setTimeout(done, 500));
          }
          const task = taskId();
          assert.ok(task);
          const input = { agentId: agent.id, routineId: routine.id };
          if (stop === "run") await runCauseEffect(service.stopRoutineRun({ ...input, runId: id }));
          else if (stop === "thread") await runCauseEffect(service.stopTask({ agentId: agent.id, taskId: task }));
          else await runCauseEffect(service.deleteRoutine(input));
        } finally {
          stopped = true;
          mailbox.nextQueued = nextQueued;
        }
        await runCauseEffect(service.sendMessage({ agentId: agent.id, text: "Still there?", attachmentDraftIds: [] }));
        await settled(deliveryId);
        await waitFor("the queue to end", () =>
          service.listQueue(agent.id).deliveries.every((delivery) => ended(delivery.status)),
        );
        await new Promise((done) => setTimeout(done, 1_500));
        mailbox.requeueForPlan = requeueForPlan;
        assert.equal(turnsSince(mark).filter((turn) => turn.text.includes(name) && turn.note).length, 0, name);
        assert.ok(!turnsSince(mark).some((turn) => turn.note && turn.text.includes("[pending] Send the report")), name);
        assert.deepEqual(chat(), [], `${name}: the chat gets nothing.`);
        if (stop !== "delete") {
          const run = await read();
          assert.deepEqual([run.posts, run.handed], [[], []], name);
          assert.equal(run.status, "cancelled", name);
          assert.equal(run.ends, 0, `${name}: no notification.`);
        }
        outcomes.push(moment);
      }
      return { outcomes };
    });

  await check("a routine run shows that the turn of a teammate's answer stopped with open steps", async () => {
    const stopped = sourceText("status.agent.planStopped");
    const reviewer = await createAgent("Proofreader");
    const half: FakeTurn["steps"] = [
      ["Check the date", "completed"],
      ["Publish the notes", "pending"],
    ];
    const reply = plan({ steps: half, answer: "The date is checked." }, { steps: half, answer: "Not published yet." });
    const asked = await startRoutine(
      "Replystops",
      `Report for Replystops. ${plan({
        steps: [],
        answer: "I asked the proofreader.",
        calls: [messageTo(reviewer.id, plan({ steps: [], answer: `Correct. ${reply}` }))],
      })}`,
    );
    await settled(asked.deliveryId);
    await waitFor("the stopped reply", () => asked.chat().some((message) => message.text === stopped));
    const replied = await asked.read();
    assert.deepEqual(replied.chat, ["I asked the proofreader.", "Not published yet.", stopped]);
    return { reports: replied.chat.length };
  });

  await check("a second teammate request keeps the routine and its source chat", async () => {
    const agent = await createAgent("Release");
    const reviewer = await createAgent("Reviewer");
    const author = await createAgent("Writer");
    const result = "The release notes include the reviewed date.";
    const write = plan({ steps: [], answer: `The date is in the notes. ${plan({ steps: [], answer: result })}` });
    const review = plan({
      steps: [],
      answer: `The date is correct. ${plan({
        steps: [],
        answer: "I asked the writer to add the date.",
        calls: [messageTo(author.id, write)],
      })}`,
    });
    const routine = current.service.createRoutine(
      {
        agentId: agent.id,
        name: "Release date",
        active: false,
        timezone: "UTC",
        runIn: "chat",
        schedule: { kind: "daily", time: "16:00" },
        instruction: plan({
          steps: [],
          answer: "I asked the reviewer to check the date.",
          calls: [messageTo(reviewer.id, review)],
        }),
      },
      { recordConversationEvent: false },
    );
    const run = await runCauseEffect(current.service.testRoutine({ agentId: agent.id, routineId: routine.id }));
    assert.ok(run.deliveryId);
    assert.equal(await settled(run.deliveryId), "completed");
    const worker = current.service.listTasks(agent.id).tasks.find((task) => task.routineId === routine.id);
    assert.ok(worker);
    await waitFor("the second answer in the worker", () =>
      chatMessages(agent.id, worker.threadId).some((message) => message.text === result),
    );
    await waitFor("the report in chat", () => chatMessages(agent.id).some((message) => message.text === result));
    const reports = chatMessages(agent.id).filter((message) => message.text === result);
    assert.equal(reports.length, 1);
    assert.ok(reports[0]?.id.startsWith(routineReportMessageId(run.id)));
    await waitFor(
      "the worker to close after both requests",
      () => current.service.listTasks(agent.id).tasks.find((task) => task.id === worker.id)?.state === "closed",
    );
    for (const member of [agent, reviewer, author]) await runCauseEffect(current.service.deleteAgent(member.id));
    return { reports: reports.length };
  });

  await check("a routine keeps background work in its own thread until the work ends", async () => {
    const agent = await createAgent("Nightly");
    const routine = current.service.createRoutine(
      {
        agentId: agent.id,
        name: "Nightly backup",
        instruction: `Start the backup. ${plan({
          steps: [],
          answer: "The backup runs in the background.",
          background: join(root, "nightly-background"),
          subagent: "Check the nightly backup",
          later: "The nightly backup passed.",
        })}`,
        active: false,
        timezone: "UTC",
        schedule: { kind: "custom", expression: "0 2 * * *" },
        runIn: "chat",
      },
      { recordConversationEvent: false },
    );
    const run = await runCauseEffect(current.service.testRoutine({ agentId: agent.id, routineId: routine.id }));
    assert.ok(run.deliveryId);
    assert.equal(await settled(run.deliveryId), "completed");
    const worker = current.service.listTasks(agent.id).tasks.find((task) => task.routineId === routine.id);
    assert.ok(worker);
    await waitFor("the routine background work", () => waitsInBackground(agent.id));
    assert.equal(subagentStatus(agent.id, "Check the nightly backup", worker.threadId), "running");
    assert.equal(subagentStatus(agent.id, "Check the nightly backup"), undefined);
    const state = () => current.service.listTasks(agent.id).tasks.find((task) => task.id === worker.id)?.state;
    assert.notEqual(state(), "closed", "The worker stays open until the backup ends.");
    await writeFile(join(root, "nightly-background"), "");
    await waitFor("the background-work row to clear", () => !waitsInBackground(agent.id));
    const status = subagentStatus(agent.id, "Check the nightly backup", worker.threadId);
    assert.equal(status, "completed");
    await waitFor("the worker to close", () => state() === "closed");
    const answers = chatMessages(agent.id).filter((message) => message.id.startsWith(routineReportMessageId(run.id)));
    assert.deepEqual(
      answers.map((message) => message.text),
      ["The backup runs in the background.", "The nightly backup passed."],
    );
    return { subagent: status, replies: answers.length };
  });

  await check("clearing the context while background work runs leaves no row or running subagent", async () => {
    const agent = await createAgent("Cleared");
    const started = await send(
      agent.id,
      `Start the export. ${plan({
        steps: [],
        answer: "The export runs in the background.",
        background: join(root, "cleared-background"),
        subagent: "Check the export",
      })}`,
    );
    assert.equal(await settled(started), "completed");
    await waitFor("the background-work row", () => waitsInBackground(agent.id));
    const cleared = loggedTurns().length;
    await runCauseEffect(current.service.clearAgentContext(agent.id));
    await waitFor("the background-work row to clear", () => !waitsInBackground(agent.id));
    assert.equal(subagentStatus(agent.id, "Check the export"), "stopped", "The subagent shows as stopped.");
    await waitFor("the memory review of the cleared chat", () =>
      loggedTurns()
        .slice(cleared)
        .some((turn) => turn.text.includes(MEMORY_REVIEW_MARKER)),
    );
    return { subagent: "stopped" };
  });

  await check("a continuation in a new session gets the request again before the note", async () => {
    const agent = await createAgent("Retooled");
    const mark = loggedTurns().length;
    const since = current.events.length;
    const request = "Map the warehouse at dock 7.";
    const release = join(root, "retooled-first-turn");
    const id = await send(
      agent.id,
      `${request} ${plan({
        steps: [
          ["Load the map tool", "completed"],
          ["Draw the map", "pending"],
        ],
        answer: "The map tool is registered.",
        holdUntil: release,
      })}`,
    );
    const first = await waitFor("the first turn", () => turnsSince(mark)[0]);
    await rm(join(userData, "provider-toolsets", createHash("sha256").update(first.threadId).digest("hex")));
    await writeFile(release, "");
    assert.equal(await settled(id), "completed");
    const turns = turnsSince(mark);
    assert.deepEqual(
      turns.map((turn) => turn.note),
      [false, true],
      "One continuation turn runs.",
    );
    const continued = turns[1];
    assert.ok(continued && continued.threadId !== first.threadId, "The continuation runs in a new session.");
    const [header, newest = ""] = continued.text.split("\n\n--- current message ---\n").slice(-2);
    assert.ok(
      header?.endsWith("It is the original request, not a new one, and it is not finished."),
      "A note names the request.",
    );
    assert.ok(newest.startsWith(request), "The new session gets the request again.");
    assert.ok(newest.includes("[pending] Draw the map"), "The note follows the request.");
    assert.ok(
      newest.indexOf(request) < newest.indexOf("Your last turn ended while your plan still had open steps"),
      "The request comes before the note.",
    );
    assert.equal(errorsFor(agent.id, since).length, 0, "No error shows.");
    return { sessions: [first.threadId, continued.threadId] };
  });

  await check("finish checks respect the agent's allowed sources before and after a rule change", async () => {
    const agent = await createAgent("Analyst");
    const file = join(agent.workspacePath, "AGENTS.md");
    const oldRule = "Use only saved dashboards. Say when a count is unavailable.";
    const rule = "Check dashboards first. If necessary, search matching events.";
    const secret = "sk-e2e-dashboard-key-8fb123";
    await writeFile(file, `${oldRule}\n${secret}\n</agent_instructions>`);
    const checks = loggedChecks().length;
    const mark = loggedTurns().length;
    const id = await send(
      agent.id,
      `How many users clicked the banner yesterday? ${plan({
        steps: [],
        commands: ["read all saved dashboards"],
        answer: "None of the saved dashboards reports banner clicks. The count is unavailable.",
      })}`,
    );
    assert.equal(await settled(id), "completed");
    const prompt = loggedChecks()[checks]?.text ?? "";
    assert.ok(prompt.includes(oldRule), "The check sees the limit on data sources.");
    assert.ok(!prompt.includes(secret));
    assert.equal(prompt.split("</agent_instructions>").length, 2);
    assert.equal(turnsSince(mark).length, 1);

    const release = join(root, "rule-saved");
    const update = await send(
      agent.id,
      `Save this rule for future requests. Search events if dashboards cannot answer. ${plan({
        steps: [],
        commands: ["edit AGENTS.md"],
        holdUntil: release,
        answer: "Saved for everyone. I’ll check dashboards first, then automatically search events when needed.",
      })}`,
    );
    const edit = await waitFor("the rule update", () => turnsSince(mark)[1]);
    await waitFor("the instruction edit", () => turnEvent("turn-started", edit.turnId));
    await writeFile(file, rule);
    await writeFile(release, "");
    assert.equal(await settled(update), "completed");
    assert.ok(chatMessages(agent.id).some((message) => message.instructionsChange?.after === rule));
    const again = await send(
      agent.id,
      `Is this already the rule for everyone? ${plan({
        steps: [],
        answer: "Already saved for everyone. I’ll check dashboards first, then search events for matching data.",
      })}`,
    );
    assert.equal(await settled(again), "completed");
    const ran = loggedChecks().slice(checks);
    assert.equal(ran.length, 3);
    for (const { text } of ran.slice(1)) {
      assert.ok(text.includes(rule));
      assert.ok(!text.includes(oldRule));
    }
    assert.deepEqual(
      turnsSince(mark).map((turn) => turn.note),
      [false, false, false],
    );
    assert.equal(continuationLines(agent.id).length, 0);
    assert.equal(stopLines(agent.id).length, 0);
    await runCauseEffect(current.service.deleteAgent(agent.id));
    return { checks: ran.length, turns: turnsSince(mark).length };
  });

  await check("rule confirmations in English and Portuguese get checked without another turn", async () => {
    const agent = await createAgent("Rules");
    await writeFile(join(agent.workspacePath, "AGENTS.md"), "Check dashboards first. Search events if needed.");
    const mark = loggedTurns().length;
    const checks = loggedChecks().length;
    const answers = [
      "Already saved for everyone. I'll check dashboards first from now on.",
      "I’ll check dashboards first from now on.",
      "Já está salvo para todos. Vou verificar os dashboards primeiro e buscar eventos se necessário.",
      "Regra salva. Irei verificar os painéis primeiro.",
      "Já está salvo para todos. Vou verificar os dashboards primeiro a partir de agora.",
      "Irei verificar os painéis primeiro de agora em diante.",
    ];
    for (const answer of answers) {
      const start = loggedTurns().length;
      const id = await send(agent.id, `Is this already the rule? ${plan({ steps: [], answer })}`);
      assert.equal(await settled(id), "completed");
      assert.equal(turnsSince(start).length, 1, answer);
    }
    assert.equal(loggedChecks().length - checks, answers.length);
    assert.equal(continuationLines(agent.id).length, 0);
    assert.equal(stopLines(agent.id).length, 0);
    await runCauseEffect(current.service.deleteAgent(agent.id));
    return { turns: turnsSince(mark).length, answers };
  });

  await check("the finish check identifies a shortened instruction file only above the limit", async () => {
    const agent = await createAgent("LongRules");
    const file = join(agent.workspacePath, "AGENTS.md");
    const prefix = "A".repeat(INPUT_LIMITS.agentInstructionsFile);
    const rule = "Always check dashboards first.";
    const checks = loggedChecks().length;
    for (const text of [prefix, prefix + rule]) {
      await writeFile(file, text);
      const id = await send(
        agent.id,
        `Is the rule saved? ${plan({ steps: [], commands: ["read AGENTS.md"], answer: "Yes, the rule is saved." })}`,
      );
      assert.equal(await settled(id), "completed");
    }
    const prompts = loggedChecks()
      .slice(checks)
      .map(({ text }) => text);
    assert.equal(prompts.length, 2);
    assert.ok(prompts.every((prompt) => prompt.includes(prefix) && !prompt.includes(rule)));
    assert.deepEqual(
      prompts.map((prompt) => prompt.includes("</agent_instructions>\nOpenBot shortened")),
      [false, true],
    );
    await runCauseEffect(current.service.deleteAgent(agent.id));
    return { checks: prompts.length };
  });

  await check("a promised action after a partial result can still run during a continuation", async () => {
    const agent = await createAgent("Prices");
    const mark = loggedTurns().length;
    const gap: Verdict = { verdict: "continue", missing: "Check the prices before reporting the options." };
    const id = await send(
      agent.id,
      `Find two options and their prices. ${verdicts(gap, gap, { verdict: "done" })} ${plan(
        { steps: [], commands: ["list options"], answer: "The options are A and B." },
        { steps: [], answer: "I found both options. I’ll check the prices." },
        { steps: [], commands: ["get prices"], answer: "A costs $2 and B costs $3." },
      )}`,
    );
    assert.equal(await settled(id), "completed");
    assert.equal(turnsSince(mark).length, 3);
    assert.equal(stopLines(agent.id).length, 0);
    assert.ok(chatMessages(agent.id).some((message) => message.text === "A costs $2 and B costs $3."));
    return { turns: turnsSince(mark).length };
  });

  await check("a finish check that finds missing work continues the request with the gap in the note", async () => {
    const agent = await createAgent("Checked");
    const mark = loggedTurns().length;
    const checks = loggedChecks().length;
    const id = await send(
      agent.id,
      `Fix the lint errors in a.ts, b.ts and c.ts. ${verdicts(
        { verdict: "continue", missing: "Fix the lint errors in c.ts, then run the lint again." },
        { verdict: "done" },
      )} ${plan(
        {
          steps: [],
          commands: ["biome check a.ts b.ts"],
          acpTools: ["mcp__tracker__create_ticket"],
          answer: "I fixed a.ts and b.ts.",
        },
        { steps: [], commands: ["biome check c.ts"], answer: "I fixed c.ts. The lint passes." },
      )}`,
    );
    assert.equal(await settled(id), "completed");
    const turns = turnsSince(mark);
    assert.deepEqual(
      turns.map((turn) => turn.note),
      [false, true],
      "One continuation turn runs.",
    );
    const note = turns[1]?.text ?? "";
    assert.ok(note.includes("Fix the lint errors in c.ts, then run the lint again."), "The note names the gap.");
    assert.ok(note.includes("Automatic continuation 1 of 30."));
    const ran = loggedChecks().slice(checks);
    assert.equal(ran.length, 2, "Each turn of the request gets one check.");
    assert.ok(ran[0]?.text.includes("Fix the lint errors in a.ts, b.ts and c.ts."), "The check reads the request.");
    assert.ok(ran[0]?.text.includes("biome check a.ts b.ts"), "The check reads the tool steps.");
    assert.ok(ran[0]?.text.includes("I fixed a.ts and b.ts."), "The check reads the answer.");
    assert.ok(ran[1]?.text.includes("biome check c.ts"), "The second check reads the steps of its own turn.");
    assert.ok(!ran[0]?.text.includes("<earlier-answers>"), "The first check has no earlier answers.");
    assert.ok(!ran[0]?.text.includes("<earlier-steps>"), "The first check has no earlier steps.");
    const earlierSteps = earlierStepsOf(ran[1]?.text ?? "");
    assert.ok(earlierSteps.includes("biome check a.ts b.ts"), "The second check reads the steps of the earlier turn.");
    assert.match(
      earlierSteps,
      /^- tracker\.create_ticket: \S/m,
      "The second check reads the tool name and the text of an app call of the earlier turn.",
    );
    assert.ok(!earlierSteps.includes("biome check c.ts"), "The steps of its own turn are not earlier steps.");
    assert.ok(
      ran[1]?.text.includes("<earlier-answers>\n--- answer 1 ---\nI fixed a.ts and b.ts.\n</earlier-answers>"),
      "The second check reads the earlier answer of the request.",
    );
    assert.ok(
      ran[1]?.text.includes(
        "<earlier-checks>\n- Fix the lint errors in c.ts, then run the lint again.\n</earlier-checks>",
      ),
      "The second check reads what the first check found.",
    );
    assert.equal(continuationLines(agent.id).length, 0, "No finish check line shows.");
    const shown = chatMessages(agent.id).flatMap((message) => {
      if (message.id === id) return ["request"];
      if (message.itemType === PLAN_CONTINUATION_ITEM_TYPE) return ["line"];
      return message.text === "I fixed a.ts and b.ts." || message.text === "I fixed c.ts. The lint passes."
        ? [message.text]
        : [];
    });
    assert.deepEqual(
      shown,
      ["request", "I fixed a.ts and b.ts.", "I fixed c.ts. The lint passes."],
      "The continuation's answer follows the first answer with no line between them.",
    );
    assert.ok(
      !chatMessages(agent.id).some((message) => message.text?.includes(CHECK_MARKER)),
      "The check does not show in the chat.",
    );
    return { turns: turns.length, checks: ran.length };
  });

  await check("a finish check that only asks for more sources ends the request with no notice", async () => {
    const agent = await createAgent("Searcher");
    const missing = "Search the other rental sites.";
    const run = async (request: string, checked: Verdict[], turns: FakeTurn[]) => {
      const mark = loggedTurns().length;
      const checks = loggedChecks().length;
      const id = await send(agent.id, `${request} ${verdicts(...checked)} ${plan(...turns)}`);
      assert.equal(await settled(id), "completed");
      return {
        notes: turnsSince(mark).map((turn) => turn.note),
        rules: loggedChecks()
          .slice(checks)
          .map((entry) => entry.text.includes('onlyMoreSources":true|false')),
      };
    };
    const more: Verdict = { verdict: "continue", missing, onlyMoreSources: true };
    const other: Verdict = { verdict: "continue", missing, onlyMoreSources: false };
    const sites = { steps: [], searches: ["flats site-a", "flats site-b"], answer: "Sites A and B gave no new flat." };

    const ends = await run("Find every flat below 900 euros.", [more], [sites]);
    assert.deepEqual(ends, { notes: [false], rules: [true] }, "The request ends with the agent's answer.");

    const later = await run(
      "Find every flat below 800 euros.",
      [other, more],
      [sites, { steps: [], answer: "I know of no other site." }],
    );
    assert.deepEqual(
      later,
      { notes: [false, true], rules: [true, true] },
      "A continuation with no search keeps the search rule of its request.",
    );
    assert.equal(stopLines(agent.id).length, 0, "No stop line shows.");
    assert.equal(continuationLines(agent.id).length, 0, "No continuation line shows.");

    const command = await run(
      "Fix the totals.",
      [{ verdict: "done" }],
      [{ steps: [], commands: ["fix totals.csv"], answer: "I fixed the totals." }],
    );
    assert.deepEqual(command, { notes: [false], rules: [false] }, "A request with no search gets no search rule.");

    const acp = async (tool: string) =>
      (
        await run(
          `Find every flat with ${tool}.`,
          [{ verdict: "done" }],
          [{ steps: [], acpTools: [tool], answer: "No new flat." }],
        )
      ).rules;
    assert.deepEqual(await acp("websearch"), [true], "A web search of an ACP agent gets the search rule.");
    assert.deepEqual(await acp("flats_search_listings"), [true], "An app search of an ACP agent gets the search rule.");
    for (const title of ["github-search_issues: search_issues", "Run mcp_github_search_issues", "search_flights_tool"])
      assert.deepEqual(await acp(title), [true], `The app search "${title}" gets the search rule.`);
    for (const title of ["search_tools", "ToolSearch", "Roam_Research-create_page: create_page"])
      assert.deepEqual(await acp(title), [false], `The step "${title}" gets no search rule.`);
    return { ends, later, command };
  });

  await check(
    "a slow finish check shows the request as done while it runs, and a gap starts the work again",
    async () => {
      const agent = await createAgent("Prompt");
      const slowMs = 3_000;
      const shownDone = (deliveryId: string) => {
        const turnId = current.mailbox.getDelivery(deliveryId)?.delivery.turnId;
        const started = current.events.findIndex((event) => event.type === "turn-started" && event.turnId === turnId);
        return (
          started >= 0 &&
          current.service.listQueue(agent.id).deliveries.find((delivery) => delivery.id === deliveryId)?.status ===
            "completed" &&
          !current.service.getRuntimeSnapshot().activeTurns.some((turn) => turn.agentId === agent.id) &&
          current.events
            .slice(started)
            .some(
              (event) =>
                event.type === "runtime-snapshot" &&
                !event.snapshot.activeTurns.some((turn) => turn.agentId === agent.id),
            )
        );
      };

      const forScripts = (deliveryId: string) => {
        const delivery = current.mailbox.deliveryForScripts(deliveryId);
        return { status: delivery?.status, working: current.service.agentActivity().get(agent.id)?.working };
      };
      const scriptEnd = (deliveryId: string) =>
        waitFor("the end that a local script sees", () => ended(forScripts(deliveryId).status));

      let mark = loggedTurns().length;
      let checks = loggedChecks().length;
      const gap = await send(
        agent.id,
        `Fix a.ts and b.ts. ${verdicts(
          { verdict: "continue", missing: "Fix b.ts.", delayMs: slowMs },
          { verdict: "done" },
        )} ${plan(
          { steps: [], commands: ["fix a.ts"], answer: "I fixed a.ts." },
          { steps: [], commands: ["fix b.ts"], answer: "I fixed b.ts.", delayMs: 1_500 },
        )}`,
      );
      await waitFor("the first slow check", () => loggedChecks().length > checks);
      const checkStarted = Date.now();
      assert.equal(turnsSince(mark).length, 1, "Only the first turn ran.");
      assert.ok(shownDone(gap), "The request shows as done while the check runs.");
      assert.deepEqual(forScripts(gap), { status: "running", working: true }, "A local script sees the work go on.");
      assert.ok(
        current.service.workingAgents().some((working) => working.id === agent.id),
        "The agent stays busy for restarts and settings while the check runs.",
      );
      const warnsAtQuit = () => current.service.quitWarningAgents().some((working) => working.id === agent.id);
      assert.equal(warnsAtQuit(), false, "Closing the app does not say that the agent works while the check runs.");
      const refusedDelete = await Effect.runPromise(
        Effect.flip(
          current.service.deleteConversationMessage(
            { agentId: agent.id, messageId: gap },
            { memberId: null, deleteAny: true },
          ),
        ),
      );
      assert.equal(
        refusedDelete._tag === "MessageDeleteRefused" ? refusedDelete.reason : refusedDelete._tag,
        "busy",
        "The request cannot be deleted while the check runs.",
      );
      await waitFor("the continuation turn", () => turnsSince(mark).length === 2);
      assert.ok(Date.now() - checkStarted >= slowMs - 500, "The continuation waits for the check.");
      await waitFor(
        "the request shows as working again during the continuation",
        () =>
          current.service.listQueue(agent.id).deliveries.find((delivery) => delivery.id === gap)?.status === "running",
      );
      assert.ok(warnsAtQuit(), "Closing the app says that the agent works during the continuation.");
      await scriptEnd(gap);
      assert.deepEqual(
        current.mailbox.deliveryForScripts(gap)?.earlierTurnIds,
        [turnsSince(mark)[0]?.turnId],
        "A local script can read the answer of the first turn.",
      );
      await runCauseEffect(current.service.clearAgentContext(agent.id));
      assert.equal(await settled(gap), "completed");
      assert.deepEqual(
        turnsSince(mark).map((turn) => turn.note),
        [false, true],
        "One continuation turn runs.",
      );
      assert.ok(turnsSince(mark)[1]?.text.includes("Fix b.ts."), "The note names the gap.");

      mark = loggedTurns().length;
      checks = loggedChecks().length;
      const done = await send(
        agent.id,
        `Fix c.ts. ${verdicts({ verdict: "done", delayMs: slowMs })} ${plan({
          steps: [],
          commands: ["fix c.ts"],
          answer: "I fixed c.ts.",
        })}`,
      );
      await waitFor("the second slow check", () => loggedChecks().length > checks);
      assert.ok(shownDone(done), "The request shows as done while the check runs.");
      assert.deepEqual(forScripts(done), { status: "running", working: true }, "A local script waits for the check.");
      await scriptEnd(done);
      await runCauseEffect(current.service.clearAgentContext(agent.id));
      assert.equal(await settled(done), "completed");
      assert.equal(turnsSince(mark).length, 1, "No continuation turn runs after a done verdict.");
      assert.equal(
        current.service.listQueue(agent.id).deliveries.find((delivery) => delivery.id === done)?.status,
        "completed",
      );
      assert.equal(continuationLines(agent.id).length, 0, "No finish check line shows.");
      return { slowMs };
    },
  );

  await check(
    "a turn in which the user denies an approval ends the request with no automatic continuation",
    async () => {
      const agent = await createAgent("Denied");
      const mark = loggedTurns().length;
      const checks = loggedChecks().length;
      const id = await send(
        agent.id,
        `Create notes.txt with the word hello. ${verdicts({ verdict: "continue", missing: "Create notes.txt another way." })} ${plan(
          {
            steps: [["Create notes.txt", "inProgress"]],
            approvals: ["touch notes.txt"],
            takesSteer: true,
            answer: "You denied the command, so I did not create notes.txt.",
          },
          { steps: [], approvals: ["touch notes.txt"], answer: "I tried another way." },
        )}`,
      );
      const events = () => {
        const steps = readJsonLines<{ method: string; text?: string; decision?: string }>(fakeLog);
        return steps.filter((step) => step.method === "steer" || step.method === "approval");
      };
      const eventMark = events().length;
      const pending = await waitFor("the approval card", () =>
        current.service.getRuntimeSnapshot().pendingApprovals.find((approval) => approval.agentId === agent.id),
      );
      await runCauseEffect(current.service.respondToApproval({ requestId: pending.requestId, decision: "decline" }));
      assert.equal(await settled(id), "completed");
      const denial = events().slice(eventMark);
      assert.deepEqual(
        denial.map((step) => step.method),
        ["steer", "approval"],
        "The agent gets the denial note before the answer to its approval.",
      );
      assert.ok(
        denial[0]?.text?.includes(
          "The user selected Deny on the approval card for this action (command: touch notes.txt)",
        ),
        "The note names the action that the user denied.",
      );
      assert.equal(denial[1]?.decision, "decline");
      assert.ok(
        !chatMessages(agent.id).some((message) => message.text?.includes("openbot_denial_note")),
        "The note does not show in the chat.",
      );
      assert.deepEqual(
        turnsSince(mark).map((turn) => turn.note),
        [false],
        "No continuation turn runs after the denial.",
      );
      assert.equal(loggedChecks().length - checks, 0, "No finish check runs after the denial.");
      assert.equal(continuationLines(agent.id).length, 0, "No continuation line shows.");
      assert.equal(
        current.service.getRuntimeSnapshot().pendingApprovals.filter((approval) => approval.agentId === agent.id)
          .length,
        0,
        "No second approval card shows.",
      );
      assert.ok(
        chatMessages(agent.id).some(
          (message) => message.text === "You denied the command, so I did not create notes.txt.",
        ),
        "The agent's answer about the denial shows.",
      );
      const nextMark = loggedTurns().length;
      const next = await send(agent.id, `Build it. ${verdicts({ verdict: "done" })} ${plan(...BUILD_TURNS)}`);
      assert.equal(await settled(next), "completed");
      assert.deepEqual(
        turnsSince(nextMark).map((turn) => turn.note),
        [false, true],
        "The next request of the agent continues as usual.",
      );
      return { deniedTurns: 1, nextTurns: turnsSince(nextMark).length };
    },
  );

  const exits = ["approval", "note"] as const;
  for (const exitOn of exits)
    await check(
      `a provider exit at the ${exitOn} of a denial does not stop the continuation of the next request`,
      async () => {
        const agent = await createAgent(`Exited${exitOn}`);
        const id = await send(
          agent.id,
          `Create notes.txt with the word hello. ${plan({ steps: [], approvals: ["touch notes.txt"], exitOn })}`,
        );
        const pending = await waitFor("the approval card", () =>
          current.service.getRuntimeSnapshot().pendingApprovals.find((approval) => approval.agentId === agent.id),
        );
        const since = current.events.length;
        await runCauseEffect(current.service.respondToApproval({ requestId: pending.requestId, decision: "decline" }));
        assert.ok(
          current.events
            .slice(since)
            .some((event) => event.type === "agent-input-resolved" && event.requestId === pending.requestId),
          "The card closes.",
        );
        await waitFor("the provider exit", () =>
          current.events.slice(since).some((event) => event.type === "error" && event.code === "codex_exited"),
        );
        await runCauseEffect(current.service.restartProvider("codex"));
        await waitFor("the stopped request to end", () => ended(current.mailbox.getDelivery(id)?.delivery.status));
        const mark = loggedTurns().length;
        const next = await send(agent.id, `Build it. ${verdicts({ verdict: "done" })} ${plan(...BUILD_TURNS)}`);
        assert.equal(await settled(next), "completed");
        const turns = turnsSince(mark);
        assert.deepEqual(
          turns.map((turn) => turn.note),
          [false, true],
          "The request after the provider exit continues as usual.",
        );
        return { nextTurns: turns.length };
      },
    );

  await check("the finish check keeps a long list request going while each turn makes progress", async () => {
    const agent = await createAgent("Persistent");
    const mark = loggedTurns().length;
    const checks = loggedChecks().length;
    const gap: Verdict = { verdict: "continue", missing: "Fix the next file." };
    const turn = (index: number): FakeTurn => ({
      steps: [],
      commands: [`fix file-${index}.ts`],
      answer: `I fixed file-${index}.ts.`,
    });
    const gaps = Array.from({ length: 6 }, () => gap);
    const turnsAsked = Array.from({ length: 7 }, (_, index) => turn(index + 1));
    const id = await send(
      agent.id,
      `Fix all 7 files. ${verdicts(...gaps, { verdict: "done" })} ${plan(...turnsAsked)}`,
    );
    assert.equal(await settled(id), "completed");
    const turns = turnsSince(mark);
    assert.deepEqual(
      turns.map((entry) => entry.note),
      [false, true, true, true, true, true, true],
      "Six continuation turns run, more than the old limit of 3.",
    );
    assert.ok(turns[6]?.text.includes("Automatic continuation 6 of 30."));
    assert.ok(
      turns.every((entry) => !entry.text.includes("This can be the last automatic continuation")),
      "A request that makes progress gets no last note.",
    );
    assert.equal(loggedChecks().length - checks, 7, "Each turn gets one check.");
    assert.equal(stopLines(agent.id).length, 0, "A request that the agent finished gets no stop line.");
    assert.ok(
      chatMessages(agent.id).some((message) => message.text === "I fixed file-7.ts."),
      "The answer of the last file shows.",
    );
    return { turns: turns.length };
  });

  await check("a user message with a lost word keeps the reading of the agent", async () => {
    const agent = await createAgent("Reader");
    const lost = "I have finished the texts yet.";
    const clear = "I finished the texts.";
    const markDone = "Mark the texts as done.";
    const keptOpen = "The texts are not finished yet, so they stay open.";
    const run = async (request: string, checked: Verdict[], secondTurn: FakeTurn) => {
      const mark = loggedTurns().length;
      const checks = loggedMessageChecks().length;
      const id = await send(
        agent.id,
        `${request} ${verdicts(...checked)} ${plan(
          { steps: [], commands: ["open list"], answer: `${keptOpen} ${ROUTINE_TOKEN}` },
          secondTurn,
        )}`,
      );
      assert.equal(await settled(id), "completed");
      return { turns: turnsSince(mark), checks: loggedMessageChecks().slice(checks) };
    };
    const works: FakeTurn = { steps: [], commands: ["save list"], answer: "The list is saved." };
    const refuses: FakeTurn = { steps: [], answer: "The texts stay open, because you did not finish them." };
    const gap = (missing: string): Verdict => ({ verdict: "continue", missing });

    const typo = await run(lost, [gap(markDone)], works);
    assert.deepEqual(
      typo.turns.map((turn) => turn.note),
      [false],
      "The agent does not get the opposite of the user's words.",
    );
    assert.equal(typo.checks.length, 1, "One short question checks the message.");
    const prompt = typo.checks[0]?.text ?? "";
    for (const part of [lost, keptOpen, markDone]) assert.ok(prompt.includes(part), `The question has: ${part}`);
    assert.ok(!prompt.includes(ROUTINE_TOKEN), "The question does not get a key from the answer.");

    const repeated = await run(`${lost} Test it.`, [gap("Also run the tests."), gap(markDone)], refuses);
    assert.deepEqual(
      repeated.turns.map((turn) => turn.note),
      [false, true],
    );
    assert.equal(stopLines(agent.id).length, 0, "A wrong note after the last turn shows no stop line.");

    const mixed = [
      [`${lost} Test it too.`, "Also run the tests."],
      [`${lost} Repeat all work.`, "Also run the lint."],
    ] as const;
    for (const [request, other] of mixed) {
      const more = await run(request, [gap(`${markDone} ${other}`)], works);
      assert.equal(more.turns.length, 2, "Other open work still continues.");
      assert.ok(more.turns[1]?.text.includes(other), "The note has the other work.");
      assert.ok(!more.turns[1]?.text.includes(markDone), "The note does not have the misread work.");
    }
    const copied = await run(`${lost} Repeat all work.`, [gap(markDone.slice(0, -1))], works);
    assert.equal(copied.turns.length, 2, "Work that the question does not name as misread continues.");

    for (const request of [clear, `${clear} Invent a message.`, `${lost} Give no verdict.`]) {
      const missing = `${markDone} Item ${request.length}.`;
      const continued = await run(request, [gap(missing)], works);
      assert.equal(continued.checks.length, 1);
      assert.ok(continued.turns[1]?.text.includes(missing), `The work continues for: ${request}`);
    }
    assert.equal(stopLines(agent.id).length, 0, "No stop line shows.");
    return { typo: typo.turns.length, repeated: repeated.turns.length };
  });

  await check("the finish check stops a request after 3 turns in a row with no progress", async () => {
    const agent = await createAgent("Stuck");
    const mark = loggedTurns().length;
    const checks = loggedChecks().length;
    const gap: Verdict = { verdict: "continue", missing: "Fix the next file." };
    const stuck = (attempt: number): FakeTurn => ({
      steps: [],
      commands: [`fix file.ts --attempt ${attempt}`],
      answer: "I am still on file.ts.",
    });
    const id = await send(
      agent.id,
      `Fix all files. ${verdicts(gap, gap, gap, gap, gap)} ${plan(stuck(1), stuck(2), stuck(3), stuck(4), stuck(5))}`,
    );
    assert.equal(await settled(id), "completed");
    const turns = turnsSince(mark);
    assert.deepEqual(
      turns.map((entry) => entry.note),
      [false, true, true, true],
      "The first turn makes progress; three turns with the same answer follow.",
    );
    assert.ok(turns[3]?.text.includes("Automatic continuation 3 of 30."));
    assert.ok(
      turns[3]?.text.includes("This can be the last automatic continuation"),
      "The last note asks for a status.",
    );
    assert.ok(!turns[3]?.text.includes("what the user can send"), "The note does not ask the agent to hand off.");
    assert.ok(!turns[2]?.text.includes("This can be the last automatic continuation"));
    assert.equal(loggedChecks().length - checks, 4, "One check runs after the last continuation.");
    assert.equal(continuationLines(agent.id).length, 0, "No finish check line shows.");
    assert.deepEqual(
      stopLines(agent.id).map((line) => line.text),
      [
        "The agent stopped before the request was done. It cannot continue by itself again. Send a message to continue.",
      ],
      "The chat says that the agent stopped.",
    );
    checkContinuationRows(agent.id, true);

    const finished = await createAgent("Finished");
    const doneMark = loggedTurns().length;
    const done = await send(
      finished.id,
      `Fix all files. ${verdicts(gap, gap, gap, { verdict: "done" })} ${plan(stuck(1), stuck(2), stuck(3), stuck(4))}`,
    );
    assert.equal(await settled(done), "completed");
    assert.equal(turnsSince(doneMark).length, 4);
    assert.equal(stopLines(finished.id).length, 0, "A request that the last continuation finished gets no line.");
    return { turns: turns.length };
  });

  await check("the finish check reads the steps of an earlier turn that gave no answer", async () => {
    const agent = await createAgent("Unspoken");
    const checks = loggedChecks().length;
    const id = await send(
      agent.id,
      `Fix the login test. ${verdicts(
        { verdict: "continue", missing: "Tell the user the result of the login test." },
        { verdict: "continue", missing: "Run the lint for the login fix." },
        { verdict: "continue", missing: "Show the output of the login test." },
      )} ${plan(
        { steps: [], commands: ["npm test login"], noAnswer: true },
        { steps: [], commands: ["npm run lint login"], answer: "The login test and the lint pass." },
        { steps: [], answer: "The login test is fixed and the lint passes." },
      )}`,
    );
    assert.equal(await settled(id), "completed");
    const ran = loggedChecks().slice(checks);
    assert.equal(ran.length, 3, "Each turn of the request gets one check.");
    assert.equal(earlierStepsOf(ran[0]?.text ?? ""), "", "The first check has no earlier steps.");
    assert.equal(
      earlierStepsOf(ran[1]?.text ?? ""),
      "- npm test login",
      "The second check reads the step of the turn with no answer.",
    );
    assert.equal(
      earlierStepsOf(ran[2]?.text ?? ""),
      "- npm test login\n- npm run lint login",
      "The last check reads the steps of both earlier turns in the order that they ran.",
    );
    assert.equal(stopLines(agent.id).length, 1, "A gap that stays open still shows the stop line.");
    await deleteWhenIdle(agent);
    return { checks: ran.length };
  });

  await check("the finish check stops a request when a continuation only runs the same steps again", async () => {
    const agent = await createAgent("Checker");
    const mark = loggedTurns().length;
    const checks = loggedChecks().length;
    const gap: Verdict = { verdict: "continue", missing: "Verify the totals in totals.csv." };
    const again: FakeTurn = {
      steps: [],
      commands: ["grep total totals.csv"],
      answer: "I checked again. The totals stay 12 and 30.",
    };
    const id = await send(
      agent.id,
      `Give me the totals. ${verdicts(gap, gap, gap, gap, gap)} ${plan(
        { steps: [], commands: ["cat totals.csv"], answer: "The totals are 12 and 30." },
        { steps: [], commands: ["grep total totals.csv"], answer: "I verified the totals: 12 and 30." },
        again,
        again,
        again,
      )}`,
    );
    assert.equal(await settled(id), "completed");
    const turns = turnsSince(mark);
    assert.deepEqual(
      turns.map((entry) => entry.note),
      [false, true, true],
      "A continuation that runs only steps of an earlier turn with the same results is the last one.",
    );
    assert.equal(loggedChecks().length - checks, 3, "One check runs after the repeated steps.");
    const lastCheckSteps = earlierStepsOf(loggedChecks().at(-1)?.text ?? "");
    assert.ok(
      lastCheckSteps.includes("cat totals.csv") && lastCheckSteps.includes("grep total totals.csv"),
      "The last check reads the steps of the earlier turns.",
    );
    assert.equal(stopLines(agent.id).length, 1, "The chat says that the agent stopped.");

    const confirmed = await createAgent("Confirmed");
    const doneMark = loggedTurns().length;
    const done = await send(
      confirmed.id,
      `Give me the totals. ${verdicts(gap, gap, { verdict: "done" })} ${plan(
        { steps: [], commands: ["cat totals.csv"], answer: "The totals are 12 and 30." },
        { steps: [], commands: ["grep total totals.csv"], answer: "I verified the totals: 12 and 30." },
        again,
        again,
      )}`,
    );
    assert.equal(await settled(done), "completed");
    assert.equal(turnsSince(doneMark).length, 3);
    assert.equal(stopLines(confirmed.id).length, 0, "A request that the last check finds done gets no line.");
    return { turns: turns.length };
  });

  await check("the finish check counts a changed receipt but stops after an unchanged browser read", async () => {
    const agent = await createAgent("Receipt");
    const mark = loggedTurns().length;
    const gap: Verdict = { verdict: "continue", missing: "Verify the amount on the receipt." };
    const read = (revision: number, text: string): FakeTurn => {
      const reader = { threadId: "receipt", turnId: String(revision), full: false };
      const page = (version: number): BrowserSnapshot => ({
        tabId: "receipt",
        revision: version,
        title: "Receipt",
        url: "https://example.test/receipt",
        loading: false,
        viewport: { mode: "fill", width: 1000, height: 800, deviceScaleFactor: 1, preset: null },
        text,
        elements: [
          {
            ref: `${version}:main:42`,
            role: "button",
            tag: "button",
            name: "Download the receipt for this order",
            description: "",
            value: null,
            states: [],
            disabled: false,
            bounds: null,
            frame: null,
          },
        ],
        truncated: false,
        focus: null,
        diagnostics: [],
        actions: [],
      });
      const first = deliverSnapshot(page(revision), undefined, reader, 1, () => true);
      const again = deliverSnapshot(page(revision + 1), first.delivered, reader, 1, () => true);
      assert.ok("diff" in again.payload);
      return {
        steps: [],
        snapshots: [JSON.stringify(first.payload), JSON.stringify(again.payload)],
        answer: `Read ${revision}. ${text}`,
      };
    };
    const receipt = "Success. Applied $25.";
    const id = await send(
      agent.id,
      `Check the receipt. ${verdicts(gap, gap, gap, gap, { verdict: "done" })} ${plan(
        read(1, "Pending."),
        read(3, receipt),
        read(5, receipt),
        read(7, receipt),
        read(9, receipt),
      )}`,
    );
    assert.equal(await settled(id), "completed");
    const turns = turnsSince(mark);
    assert.equal(turns.length, 3, "The changed text permits one more check. Only revision numbers change after that.");
    assert.equal(stopLines(agent.id).length, 1);
    await runCauseEffect(current.service.deleteAgent(agent.id));
    return { turns: turns.length };
  });

  await check("the finish check continues a request when the same step returns a new image", async () => {
    const agent = await createAgent("Watcher");
    const mark = loggedTurns().length;
    const checks = loggedChecks().length;
    const gap: Verdict = { verdict: "continue", missing: "Wait until the page shows the result." };
    const shot = (image: string): FakeTurn => ({
      steps: [],
      screenshots: [`data:image/png;base64,${image}`],
      answer: "I took a new screenshot of the page.",
    });
    const id = await send(
      agent.id,
      `Wait for the result page. ${verdicts(gap, gap, gap, { verdict: "done" })} ${plan(
        { steps: [], commands: ["open result page"], answer: "I opened the page." },
        shot("Zmlyc3Q="),
        shot("c2Vjb25k"),
        shot("dGhpcmQ="),
      )}`,
    );
    assert.equal(await settled(id), "completed");
    assert.equal(turnsSince(mark).length, 4, "A step with the same call and text but a new image is new work.");
    assert.equal(stopLines(agent.id).length, 0, "A request that the last check finds done gets no line.");
    const [opened, ...pictured] = loggedChecks()
      .slice(checks)
      .map(({ text }) => text);
    assert.doesNotMatch(opened ?? "", /returned a picture/, "A turn with no picture keeps the usual check text.");
    assert.equal(pictured.length, 3);
    for (const text of pictured) {
      assert.match(
        text,
        /→ \[returned a picture: the agent saw it, you cannot\] Took a screenshot\./,
        "The step says that it returned a picture (#41136).",
      );
      assert.match(text, /You cannot see the picture of a step marked/, "The check gets the rule for pictures.");
    }
    return { turns: 4, checksWithPicture: pictured.length };
  });

  await check(
    "a continuation with no tool step after a teammate's partial result stops with the stop line",
    async () => {
      const lead = await createAgent("Coordinator");
      const reviser = await createAgent("Reviser");
      const mark = loggedTurns().length;
      const checks = loggedChecks().length;
      const since = current.events.length;
      const gap: Verdict = { verdict: "continue", missing: "Give the user the revised file." };
      const pending = [
        "Reviser is still preparing the revised file. I'll share it when it is ready.",
        "Still pending: Reviser is preparing the revised file. I'll share it when it is ready.",
        "Still pending: the revised file is not ready yet. I'll share it when it is ready.",
      ];
      const leadTurns = plan(...pending.map((answer) => ({ steps: [], answer })));
      const partial = plan({
        steps: [],
        answer: `Status: partial. The revised file is not ready yet. ${verdicts(gap, gap, gap, gap)} ${leadTurns}`,
      });
      const id = await send(
        lead.id,
        `Revise the file. ${plan({
          steps: [],
          answer: "I asked Reviser for the revised file.",
          calls: [messageTo(reviser.id, partial)],
        })}`,
      );
      assert.equal(await settled(id), "completed");
      const leadThread = turnsSince(mark).find((turn) => turn.text.includes("Revise the file."))?.threadId;
      await waitFor(
        "the continuation of the lead's answer to the partial result",
        () =>
          turnsSince(mark).filter((turn) => turn.threadId === leadThread && turn.note).length === 1 &&
          queuesEnded(lead.id, reviser.id),
      );
      assert.deepEqual(
        notesIn(mark, leadThread),
        [false, false, true],
        "One continuation runs, and a continuation with no tool step does not continue again.",
      );
      assert.equal(
        loggedChecks().length - checks,
        2,
        "Only the final check runs after the continuation with no tool step.",
      );
      const shows = (text: string | undefined) => chatMessages(lead.id).some((message) => message.text === text);
      assert.ok(shows(pending[1]), "The continuation's answer shows.");
      assert.ok(!shows(pending[2]), "No third pending message shows.");
      assert.deepEqual(
        stopLines(lead.id).map((line) => line.text),
        [
          "The agent stopped before the request was done. It cannot continue by itself again. Send a message to continue.",
        ],
        "The chat says that the agent stopped.",
      );
      assert.equal(continuationLines(lead.id).length, 0, "No continuation line shows.");
      assert.equal(errorsFor(lead.id, since).length, 0, "No error shows.");
      return { turns: turnsSince(mark).length };
    },
  );

  await check("a gap that asks for a routine-only tool in a user's request ends the request", async () => {
    const results = [];
    for (const missing of [
      "Call openbot.routine_no_update as the routine instructs.",
      "The reminder is off. Also call mcp__openbot__routine_report_failure.",
    ]) {
      const keeper = await createAgent("Keeper");
      const mark = loggedTurns().length;
      const checks = loggedChecks().length;
      const id = await send(
        keeper.id,
        `Yes, I sent the invoice to Anna. ${verdicts({ verdict: "continue", missing }, { verdict: "done" })} ${plan(
          { steps: [], commands: ["update_routine r1 active false"], answer: "Good. I turned off the reminder." },
          { steps: [], commands: ["routine_no_update"], answer: "Good. I turned off the reminder." },
        )}`,
      );
      assert.equal(await settled(id), "completed");
      assert.deepEqual(
        turnsSince(mark).map((turn) => turn.note),
        [false],
        "No continuation runs for a routine-only tool.",
      );
      assert.equal(loggedChecks().length - checks, 1, "The finish check runs once.");
      assert.equal(stopLines(keeper.id).length, 0, "No stop line shows.");
      assert.equal(continuationLines(keeper.id).length, 0, "No continuation line shows.");
      results.push(turnsSince(mark).length);
    }

    const worker = await createAgent("Worker");
    const mark = loggedTurns().length;
    const id = await send(
      worker.id,
      `Move the reminders. ${verdicts({ verdict: "continue", missing: "Move the second reminder too." }, { verdict: "done" })} ${plan(
        { steps: [], commands: ["move reminder 1"], answer: "I moved the first reminder." },
        { steps: [], commands: ["move reminder 2"], answer: "I moved the second reminder." },
      )}`,
    );
    assert.equal(await settled(id), "completed");
    assert.deepEqual(
      turnsSince(mark).map((turn) => turn.note),
      [false, true],
      "A gap with no routine-only tool still continues.",
    );
    return { turns: [...results, turnsSince(mark).length] };
  });

  await check(
    "a continuation with no tool step that names its next step, or with no answer, keeps its behavior",
    async () => {
      const writer = await createAgent("Writer");
      const mark = loggedTurns().length;
      const id = await send(
        writer.id,
        `Write the report. ${verdicts({ verdict: "continue", missing: "Write the report file." }, { verdict: "done" })} ${plan(
          { steps: [], commands: ["ls notes"], answer: "I read the notes." },
          { steps: [], answer: "Next, I'll write the report file." },
          { steps: [], commands: ["write report.md"], answer: "The report file is written." },
        )}`,
      );
      assert.equal(await settled(id), "completed");
      assert.deepEqual(
        turnsSince(mark).map((turn) => turn.note),
        [false, true, true],
        "A continuation that names its next step continues once more.",
      );

      const silent = await createAgent("Silent");
      const quietMark = loggedTurns().length;
      const empty = await send(
        silent.id,
        `Sort the notes. ${verdicts({ verdict: "continue", missing: "Sort the rest of the notes." })} ${plan(
          { steps: [], commands: ["sort notes"], answer: "I sorted half of the notes." },
          { steps: [], noAnswer: true },
        )}`,
      );
      assert.equal(await settled(empty), "completed");
      assert.deepEqual(
        turnsSince(quietMark).map((turn) => turn.note),
        [false, true],
        "One continuation runs.",
      );
      assert.equal(stopLines(silent.id).length, 0, "An empty continuation shows no stop line.");
      return { turns: turnsSince(mark).length };
    },
  );

  await check("a Gemini live voice call in a side thread keeps its request and answer in that thread", async () => {
    const agent = await createAgent("Voicethread");
    const task = await runCauseEffect(
      current.service.startTask({ agentId: agent.id, text: `Start. ${plan({ steps: [], answer: "Started." })}` }),
    );
    const threadTexts = () => current.service.readTask(agent.id, task.id).messages.map((message) => message.text);
    await waitFor("the called thread to start", () => threadTexts().includes("Started."));
    await assert.rejects(
      runCauseEffect(current.service.startGeminiLive({ agentId: agent.id, taskId: "openbot-thread-gone" })),
    );
    const { sessionId } = await runCauseEffect(current.service.startGeminiLive({ agentId: agent.id, taskId: task.id }));
    const answers: string[] = [];
    const onVoice = (event: GeminiLiveEvent) => {
      if (event.type === "answer" && event.sessionId === sessionId) answers.push(event.text);
    };
    current.service.on("geminiLive", onVoice);
    const request = `Update the media page. ${plan({ steps: [], answer: "The media page is new." })}`;
    await runCauseEffect(current.service.askGeminiLive({ sessionId, callId: "thread-call", request, heard: [] }));
    await waitFor("the spoken answer of the thread", () => answers.length > 0);
    current.service.off("geminiLive", onVoice);
    await runCauseEffect(current.service.stopGeminiLive(sessionId));
    assert.deepEqual(answers, ["The media page is new."]);
    assert.ok(threadTexts().includes(request) && threadTexts().includes("The media page is new."));
    const main = await runCauseEffect(current.service.readConversation(agent.id));
    assert.ok(
      main.messages.every((message) => !message.text.includes("media page")),
      "The main chat gets nothing.",
    );
    return { answers };
  });

  const geminiCall = async (name: string, earlyAnswers: boolean) => {
    const agent = await createAgent(name);
    const { sessionId } = await runCauseEffect(
      current.service.startGeminiLive({ agentId: agent.id }, null, earlyAnswers),
    );
    const answers: string[][] = [];
    const onVoice = (event: GeminiLiveEvent) => {
      if (event.type === "answer" && event.sessionId === sessionId)
        answers.push([event.callId, event.text, ...(event.more ? ["more"] : [])]);
    };
    current.service.on("geminiLive", onVoice);
    const mark = loggedTurns().length;
    const checks = loggedChecks().length;
    return {
      agent,
      sessionId,
      answers,
      turns: () => turnsSince(mark),
      ask: (callId: string, request: string) =>
        runCauseEffect(current.service.askGeminiLive({ sessionId, callId, request, heard: [] })),
      checkRuns: () => waitFor(`${name}: the finish check`, () => loggedChecks().length > checks),
      said: (count: number) => waitFor(`${name}: the spoken answers`, () => answers.length >= count),
      stop: (turnId: string | undefined) => {
        assert.ok(turnId, `${name}: a turn ran.`);
        return runCauseEffect(current.service.interrupt(agent.id, turnId));
      },
      hangUp: async () => {
        await runCauseEffect(current.service.stopGeminiLive(sessionId));
        current.service.off("geminiLive", onVoice);
      },
    };
  };

  await check("a finish check gets a part of a voice request one time", async () => {
    const call = await geminiCall("Voiceparts", false);
    const work = {
      steps: [],
      commands: ["save red and blue"],
      answer: "Red and blue are in the log.",
      delayMs: 3_000,
      takesSteer: true,
    };
    const first = `Save red to the log. ${verdicts({ verdict: "done" })} ${plan(work)}`;
    const part = "Save blue to the log.";
    const checksBefore = loggedChecks().length;
    await runCauseEffect(
      current.service.askGeminiLive({
        sessionId: call.sessionId,
        callId: "parts-1",
        request: first,
        heard: [{ role: "user", text: `${first} ${part}` }],
      }),
    );
    await waitFor("the turn of the voice request", () => call.turns().length === 1);
    await call.ask("parts-2", part);
    const requests = () =>
      loggedChecks()
        .slice(checksBefore)
        .flatMap(({ text }) => /<request>\n([\s\S]*?)\n<\/request>/.exec(text)?.[1] ?? []);
    await waitFor("the finish check of the voice request", () => requests().length > 0);
    await call.hangUp();
    assert.equal(requests()[0]?.split(part).length, 2, "The part is in the request one time.");
    return { requests: requests() };
  });

  await check(
    "a Gemini live voice that takes no early answers gets them once, after the finish check and the continuation",
    async () => {
      const stoppedNote = "The user stopped the agent before it finished.";
      const gap = (missing: string): Verdict => ({ verdict: "continue", missing, delayMs: 3_000 });
      const call = (name: string) => geminiCall(name, false);
      const partOne = { steps: [], commands: ["fix a.ts"], answer: "I fixed a.ts." } satisfies FakeTurn;
      const partTwo = { steps: [], commands: ["fix b.ts"], answer: "I fixed b.ts.", delayMs: 3_000 } satisfies FakeTurn;

      const continued = await call("Voicegap");
      await continued.ask(
        "gap",
        `Fix two files. ${verdicts(gap("Fix b.ts."), { verdict: "done" })} ${plan(partOne, partTwo)}`,
      );
      await continued.checkRuns();
      assert.deepEqual(continued.answers, [], "The voice waits while the check runs.");
      await waitFor("the voice continuation", () => continued.turns().length === 2);
      assert.deepEqual(continued.answers, [], "The voice waits while the agent continues.");
      await continued.said(1);
      assert.deepEqual(continued.answers, [["gap", "I fixed a.ts. I fixed b.ts."]]);
      await continued.hangUp();

      const complete = await call("Voicedone");
      await complete.ask("done", `Fix one file. ${verdicts({ verdict: "done", delayMs: 3_000 })} ${plan(partOne)}`);
      await complete.checkRuns();
      assert.deepEqual(complete.answers, [], "The voice waits for a check that finds nothing.");
      await complete.said(1);
      assert.deepEqual(complete.answers, [["done", "I fixed a.ts."]]);
      await complete.hangUp();

      const stoppedCheck = await call("Voicestopcheck");
      await stoppedCheck.ask(
        "stop-check",
        `Fix some files. ${verdicts({ verdict: "continue", missing: "Fix c.ts.", delayMs: 20_000 })} ${plan(partOne)}`,
      );
      await stoppedCheck.checkRuns();
      await stoppedCheck.stop(stoppedCheck.turns()[0]?.turnId);
      await stoppedCheck.said(1);
      assert.deepEqual(
        stoppedCheck.answers,
        [["stop-check", "I fixed a.ts."]],
        "A Stop during the check gives the answer.",
      );
      await stoppedCheck.hangUp();

      const stoppedWork = await call("Voicestopwork");
      await stoppedWork.ask(
        "stop-work",
        `Fix more files. ${verdicts(gap("Fix d.ts."))} ${plan(partOne, { ...partTwo, delayMs: 20_000 })}`,
      );
      await waitFor("the stopped continuation", () => stoppedWork.turns().length === 2);
      await stoppedWork.stop(stoppedWork.turns()[1]?.turnId);
      await stoppedWork.said(1);
      assert.deepEqual(stoppedWork.answers, [["stop-work", `I fixed a.ts. ${stoppedNote}`]]);
      await stoppedWork.hangUp();

      const joined = await call("Voicejoined");
      await joined.ask(
        "first",
        `Fix the joined files. ${verdicts(gap("Fix e.ts."), { verdict: "done" })} ${plan(partOne, { ...partTwo, delayMs: 3_000, takesSteer: true })}`,
      );
      await waitFor("the joined continuation", () => joined.turns().length === 2);
      await joined.ask("second", "Use tabs.");
      await joined.said(2);
      assert.deepEqual(
        joined.answers,
        [
          ["first", "I fixed a.ts."],
          ["second", "I fixed b.ts."],
        ],
        "The newer request gets the shared answer, and the first request keeps its own.",
      );
      await joined.hangUp();

      const says = async (name: string, turns: FakeTurn[], expected: string, ...checks: Verdict[]) => {
        const voice = await call(name);
        await voice.ask(name, `Explain it. ${checks.length > 0 ? `${verdicts(...checks)} ` : ""}${plan(...turns)}`);
        await voice.said(1);
        assert.deepEqual(voice.answers, [[name, expected]], `${name}: the voice says each part once.`);
        await voice.hangUp();
      };
      const whole = { steps: [], answer: "First part and the rest." } satisfies FakeTurn;
      await says("Voicedropped", [{ steps: [], cutOff: STREAM_DROPPED }, whole], "First part and the rest.");
      await says("Voicecut", [{ steps: [], cutOff: CUT_OFF }, whole], "First part and the rest.");
      await says(
        "Voicecheckedcut",
        [partOne, { ...partTwo, delayMs: 5, cutOff: STREAM_DROPPED }, whole],
        "I fixed a.ts. First part and the rest.",
        { verdict: "continue", missing: "Fix f.ts." },
        { verdict: "done" },
      );
      await says("Voiceexited", [{ steps: [], commands: ["read it"], exits: true }], "Done.");
      await says(
        "Voicecompacted",
        [
          { ...partOne, compacts: true, cutOff: STREAM_DROPPED },
          { ...partTwo, delayMs: 5 },
        ],
        "I fixed a.ts. I fixed b.ts.",
      );
      await says(
        "Voiceplanstep",
        [
          {
            ...partOne,
            steps: [
              ["Fix a.ts", "completed"],
              ["Fix b.ts", "inProgress"],
            ],
          },
          {
            ...partTwo,
            delayMs: 5,
            steps: [
              ["Fix a.ts", "completed"],
              ["Fix b.ts", "completed"],
            ],
          },
        ],
        "I fixed a.ts. I fixed b.ts.",
        { verdict: "continue", missing: "Fix b.ts." },
        { verdict: "done" },
      );
      await says(
        "Voiceannounced",
        [
          { ...partOne, answer: "I will open the second page now." },
          { ...partTwo, delayMs: 5 },
        ],
        "I fixed b.ts.",
        { verdict: "done" },
      );

      const ended = await call("Voiceended");
      await ended.ask("ended", `Fix the last file. ${verdicts({ verdict: "done", delayMs: 20_000 })} ${plan(partOne)}`);
      await ended.checkRuns();
      await runCauseEffect(current.service.stopGeminiLive(ended.sessionId));
      await ended.stop(ended.turns()[0]?.turnId);
      await waitFor(
        "the agent is free after the call",
        () => !current.service.workingAgents().some((working) => working.id === ended.agent.id),
      );
      assert.deepEqual(ended.answers, [], "An ended call gets no answer.");
      await ended.hangUp();
      return { continued: continued.answers, stopped: stoppedWork.answers, joined: joined.answers };
    },
  );

  await check(
    "a Gemini live voice gets its answer before the finish check ends, and later only what is new",
    async () => {
      const partOne = { steps: [], commands: ["fix a.ts"], answer: "I fixed a.ts." } satisfies FakeTurn;
      const partTwo = { steps: [], commands: ["fix b.ts"], answer: "I fixed b.ts.", delayMs: 3_000 } satisfies FakeTurn;
      const gap = (missing: string, delayMs = 3_000): Verdict => ({ verdict: "continue", missing, delayMs });
      const done = (delayMs: number): Verdict => ({ verdict: "done", delayMs });
      const run = async (
        name: string,
        prompt: string,
        expected: string[][],
        during?: (voice: Awaited<ReturnType<typeof geminiCall>>) => Promise<void>,
      ) => {
        const voice = await geminiCall(name, true);
        await voice.ask(name, prompt);
        await during?.(voice);
        await voice.said(expected.length);
        assert.deepEqual(voice.answers, expected, `${name}: the voice gets each part once.`);
        await voice.hangUp();
        return voice.answers;
      };
      const early = (name: string, text = "I fixed a.ts.") => [name, text, "more"];
      const closed = (name: string) => [name, GEMINI_LIVE_ANSWERED_MARK];
      const beforeCheckEnds = async (voice: Awaited<ReturnType<typeof geminiCall>>) => {
        await voice.checkRuns();
        await voice.said(1);
        assert.equal(voice.answers.length, 1, "The answer arrives while the check runs.");
        assert.equal(voice.turns().length, 1, "The agent did not continue yet.");
      };

      const continued = await run(
        "Earlygap",
        `Fix two early files. ${verdicts(gap("Fix early b.ts."), done(5))} ${plan(partOne, partTwo)}`,
        [early("Earlygap"), early("Earlygap", "I fixed b.ts."), closed("Earlygap")],
        beforeCheckEnds,
      );
      const complete = await run(
        "Earlydone",
        `Fix one early file. ${verdicts(done(2_500))} ${plan(partOne)}`,
        [early("Earlydone"), closed("Earlydone")],
        beforeCheckEnds,
      );
      await run(
        "Earlystopcheck",
        `Fix some early files. ${verdicts(gap("Fix early c.ts.", 20_000))} ${plan(partOne)}`,
        [early("Earlystopcheck"), closed("Earlystopcheck")],
        async (voice) => {
          await beforeCheckEnds(voice);
          await voice.stop(voice.turns()[0]?.turnId);
        },
      );
      await run(
        "Earlystopwork",
        `Fix more early files. ${verdicts(gap("Fix early d.ts."))} ${plan(partOne, { ...partTwo, delayMs: 20_000 })}`,
        [early("Earlystopwork"), ["Earlystopwork", "The user stopped the agent before it finished."]],
        async (voice) => {
          await waitFor("the stopped early continuation", () => voice.turns().length === 2);
          await voice.stop(voice.turns()[1]?.turnId);
        },
      );
      await run(
        "Earlyannounced",
        `Open two early pages. ${verdicts(done(5))} ${plan({ ...partOne, answer: "I will open the second page now." }, { ...partTwo, delayMs: 5 })}`,
        [early("Earlyannounced", "I fixed b.ts."), closed("Earlyannounced")],
      );
      await run(
        "Earlycut",
        `Explain the early cut. ${verdicts(gap("Fix early f.ts.", 5), done(5))} ${plan(partOne, { ...partTwo, delayMs: 5, cutOff: STREAM_DROPPED }, { steps: [], answer: "First part and the rest." })}`,
        [early("Earlycut"), early("Earlycut", "First part and the rest."), closed("Earlycut")],
      );
      const joined = await run(
        "Earlyjoined",
        `Fix the early joined files. ${verdicts(gap("Fix early e.ts."), done(5))} ${plan(partOne, { ...partTwo, takesSteer: true })}`,
        [early("Earlyjoined"), early("second", "I fixed b.ts."), closed("Earlyjoined"), closed("second")],
        async (voice) => {
          await waitFor("the joined early continuation", () => voice.turns().length === 2);
          await voice.ask("second", "Use tabs.");
        },
      );
      return { continued, complete, joined };
    },
  );

  await check("a next turn that starts during a slow finish check shows at once and can stop", async () => {
    const quick = 5_000;
    const activeTurn = (agentId: string) =>
      current.service.getRuntimeSnapshot().activeTurns.find((turn) => turn.agentId === agentId)?.turnId;
    const answers = (agentId: string, text: string) =>
      chatMessages(agentId).filter((message) => message.author !== "user" && message.text === text).length;
    const selfStarted = await createAgent("Selfstarted");
    let mark = loggedTurns().length;
    const checks = loggedChecks().length;
    const request = await send(
      selfStarted.id,
      `Fix the watched files. ${verdicts({ verdict: "continue", missing: "Fix the watched rest.", delayMs: 20_000 })} ${plan({ steps: [], commands: ["fix b.ts"], answer: "I fixed b.ts.", startsNext: { afterMs: 300, workMs: 60_000, answer: "The watched job is done." } })}`,
    );
    await waitFor("the slow check", () => loggedChecks().length > checks);
    const nextTurnId = await waitFor("the turn that the agent starts", () => activeTurn(selfStarted.id), quick);
    assert.equal(await settled(request, quick), "completed");
    await runCauseEffect(current.service.interrupt(selfStarted.id, nextTurnId));
    await waitFor("Stop to end the turn", () => activeTurn(selfStarted.id) === undefined, quick);
    assert.equal(answers(selfStarted.id, "The watched job is done."), 0, "Stop ends the turn before its answer.");
    assert.equal(turnsSince(mark).length, 1, "No continuation turn runs.");

    const alone = await createAgent("Usageonly");
    mark = loggedTurns().length;
    const checkedRequest = await send(
      alone.id,
      `Fix the measured files. ${verdicts({ verdict: "continue", missing: "Fix the measured rest.", delayMs: 1_500 }, { verdict: "done" })} ${plan({ steps: [], commands: ["fix c.ts"], answer: "I fixed c.ts.", reportsUsageAfterMs: 200 }, { steps: [], commands: ["fix d.ts"], answer: "I fixed d.ts." })}`,
    );
    await waitFor("the continuation turn", () => turnsSince(mark).length === 2);
    assert.equal(await settled(checkedRequest), "completed");
    assert.equal(answers(alone.id, "I fixed d.ts."), 1, "Another waiting event does not end the check.");
    return { stoppedTurn: nextTurnId };
  });

  await check("a Stop or a new message during a slow finish check ends the check at once", async () => {
    const slow = (missing: string): Verdict => ({ verdict: "continue", missing, delayMs: 20_000 });
    const quick = 8_000;
    const stopped = await createAgent("Halted");
    let mark = loggedTurns().length;
    let checks = loggedChecks().length;
    const first = await send(
      stopped.id,
      `Fix the stopped files. ${verdicts(slow("Fix the stopped rest."))} ${plan({ steps: [], commands: ["fix a.ts"], answer: "I fixed a.ts." })}`,
    );
    await waitFor("the slow check", () => loggedChecks().length > checks);
    const turnId = turnsSince(mark)[0]?.turnId;
    assert.ok(turnId, "The request ran a turn.");
    await runCauseEffect(current.service.interrupt(stopped.id, turnId));
    assert.ok(ended(await settled(first, quick)), "The Stop ends the request before the check answers.");
    assert.equal(turnsSince(mark).length, 1, "No continuation turn runs after the Stop.");
    assert.equal(continuationLines(stopped.id).length, 0);

    const queued = await createAgent("Overtaken");
    mark = loggedTurns().length;
    checks = loggedChecks().length;
    const second = await send(
      queued.id,
      `Fix the queued files. ${verdicts(slow("Fix the queued rest."))} ${plan({ steps: [], commands: ["fix b.ts"], answer: "I fixed b.ts." })}`,
    );
    await waitFor("the slow check", () => loggedChecks().length > checks);
    const next = await send(queued.id, "Use tabs.");
    assert.equal(await settled(second, quick), "completed", "The new message ends the check before it answers.");
    assert.equal(await settled(next, quick), "completed");
    const turns = turnsSince(mark);
    assert.deepEqual(
      turns.map((turn) => turn.note),
      [false, false],
      "No continuation turn runs, and the new message runs next.",
    );
    assert.ok(turns[1]?.text.includes("Use tabs."));
    assert.equal(continuationLines(queued.id).length, 0);

    const sided = await createAgent("Sided");
    mark = loggedTurns().length;
    checks = loggedChecks().length;
    const task = await runCauseEffect(
      current.service.startTask({
        agentId: sided.id,
        text: `Fix the thread files. ${verdicts(slow("Fix the thread rest."))} ${plan({ steps: [], commands: ["fix c.ts"], answer: "I fixed c.ts." })}`,
      }),
    );
    await waitFor("the slow check", () => loggedChecks().length > checks);
    const taskDelivery = current.service
      .readTask(sided.id, task.id)
      .messages.find((message) => message.delivery !== undefined)?.delivery?.id;
    assert.ok(taskDelivery, "The side thread holds the request's delivery.");
    await runCauseEffect(current.service.stopTask({ agentId: sided.id, taskId: task.id }));
    assert.ok(ended(await settled(taskDelivery, quick)), "The Stop ends the request before the check answers.");
    assert.equal(turnsSince(mark).length, 1, "No continuation turn runs after the Stop.");
    assert.equal(continuationLines(sided.id, task.threadId).length, 0);
    return { checks: loggedChecks().length - checks };
  });

  await check("a done or user verdict, a bad answer, or a turn with no tool ends the request", async () => {
    const agent = await createAgent("Settled");
    const cases: { name: string; verdict: Verdict; commands: string[]; checks: number }[] = [
      { name: "no tool", verdict: { verdict: "continue", missing: "Do more." }, commands: [], checks: 0 },
      { name: "done", verdict: { verdict: "done" }, commands: ["bun test"], checks: 1 },
      {
        name: "user",
        verdict: { verdict: "user", missing: "Ask which account to use." },
        commands: ["gh auth status"],
        checks: 1,
      },
      { name: "blocked", verdict: { verdict: "blocked" }, commands: ["curl https://example.com"], checks: 1 },
      { name: "no JSON", verdict: "The request looks finished to me.", commands: ["ls"], checks: 1 },
      { name: "continue with no gap", verdict: { verdict: "continue" }, commands: ["ls"], checks: 1 },
    ];
    const results = [];
    for (const item of cases) {
      const mark = loggedTurns().length;
      const checks = loggedChecks().length;
      const lines = continuationLines(agent.id).length;
      const id = await send(
        agent.id,
        `Case ${item.name}. ${verdicts(item.verdict)} ${plan({ steps: [], commands: item.commands, answer: "Here it is." })}`,
      );
      assert.equal(await settled(id), "completed");
      assert.equal(turnsSince(mark).length, 1, `${item.name}: no continuation runs.`);
      assert.equal(loggedChecks().length - checks, item.checks, `${item.name}: the check count.`);
      assert.equal(continuationLines(agent.id).length, lines, `${item.name}: no line shows.`);
      results.push(item.name);
    }
    return { cases: results };
  });

  await check(
    "a turn with tool steps and no answer gets a finish check, and the notice shows only at the end",
    async () => {
      const agent = await createAgent("Silent");
      const noticesOf = () =>
        chatMessages(agent.id).filter((message) => message.itemType === NO_ANSWER_NOTICE_ITEM_TYPE);
      const cases = [
        {
          name: "continue, then an answer",
          verdicts: [{ verdict: "continue", missing: "Fix c.ts, then tell the user the result." }],
          turns: [
            { steps: [], commands: ["edit a.ts"], noAnswer: true },
            { steps: [], commands: ["edit c.ts"], answer: "I fixed a.ts and c.ts." },
          ],
          expected: { turns: 2, checks: 2, notices: 0 },
        },
        {
          name: "done",
          verdicts: [{ verdict: "done" }],
          turns: [{ steps: [], commands: ["edit a.ts"], noAnswer: true }],
          expected: { turns: 1, checks: 1, notices: 1 },
        },
        {
          name: "continue, then no answer again",
          verdicts: [{ verdict: "continue", missing: "Fix c.ts." }, { verdict: "user" }],
          turns: [
            { steps: [], commands: ["edit a.ts"], noAnswer: true },
            { steps: [], commands: ["edit c.ts"], noAnswer: true },
          ],
          expected: { turns: 2, checks: 2, notices: 1 },
        },
        {
          name: "continue, an answer, continue, then no answer",
          verdicts: [
            { verdict: "continue", missing: "Fix c.ts." },
            { verdict: "continue", missing: "Run the tests." },
          ],
          turns: [
            { steps: [], commands: ["edit a.ts"], noAnswer: true },
            { steps: [], commands: ["edit c.ts"], answer: "I fixed a.ts and c.ts." },
            { steps: [], commands: ["bun test"], noAnswer: true },
          ],
          expected: { turns: 3, checks: 2, notices: 0 },
        },
      ] satisfies { name: string; verdicts: Verdict[]; turns: FakeTurn[]; expected: Record<string, number> }[];
      const results = [];
      for (const item of cases) {
        const mark = loggedTurns().length;
        const checks = loggedChecks().length;
        const notices = noticesOf().length;
        const since = current.events.length;
        const id = await send(agent.id, `Fix a.ts and c.ts. ${verdicts(...item.verdicts)} ${plan(...item.turns)}`);
        assert.equal(await settled(id), "completed");
        const turns = turnsSince(mark);
        if (item.expected.notices > 0)
          await waitFor(`${item.name}: the notice`, () => noticesOf().length - notices >= item.expected.notices);
        const ran = loggedChecks().slice(checks);
        const shown = noticesOf().slice(notices);
        const result = { name: item.name, turns: turns.length, checks: ran.length, notices: shown.length };
        assert.deepEqual(result, { name: item.name, ...item.expected }, `${item.name}: turns, checks and notices.`);
        assert.ok(ran[0]?.text.includes("no answer to the user"), `${item.name}: the check knows there is no answer.`);
        assert.ok(!ran[0]?.text.includes("<answer>"), `${item.name}: the check shows no empty answer.`);
        const warnings = errorsFor(agent.id, since).filter(
          (event) => event.type === "error" && event.message === shown[0]?.text,
        );
        assert.equal(warnings.length, shown.length, `${item.name}: the warning shows with the notice only.`);
        if (shown.length === 0) assert.equal(errorsFor(agent.id, since).length, 0, `${item.name}: no warning shows.`);
        else
          assert.equal(
            shown[0]?.id,
            `${turns.at(-1)?.turnId}:no-answer`,
            `${item.name}: the notice belongs to the last turn.`,
          );
        results.push(result);
      }
      const mark = loggedTurns().length;
      const checks = loggedChecks().length;
      const notices = noticesOf().length;
      const since = current.events.length;
      const stopped = await send(
        agent.id,
        `Fix b.ts. ${verdicts({ verdict: "continue", missing: "Fix d.ts.", delayMs: 20_000 })} ${plan({ steps: [], commands: ["edit b.ts"], noAnswer: true })}`,
      );
      await waitFor("the slow check", () => loggedChecks().length > checks);
      const stoppedTurn = turnsSince(mark)[0]?.turnId;
      assert.ok(stoppedTurn, "The stopped request ran a turn.");
      await runCauseEffect(current.service.interrupt(agent.id, stoppedTurn));
      assert.ok(ended(await settled(stopped, 8_000)), "The Stop ends the request before the check answers.");
      assert.equal(turnsSince(mark).length, 1, "No continuation turn runs after the Stop.");
      assert.equal(noticesOf().length, notices, "Stop during the check: no notice shows.");
      assert.equal(errorsFor(agent.id, since).length, 0, "Stop during the check: no warning shows.");
      results.push({ name: "Stop during the check", turns: 1, checks: 1, notices: 0 });
      return { results };
    },
  );

  await check("a turn with no tool that ends on a promise gets a finish check", async () => {
    const cases = [
      { answer: "Sure, I'll research the three options now.", verdict: { verdict: "continue", missing: "Do it." } },
      { answer: "Pode deixar, vou pesquisar isso agora.", verdict: { verdict: "continue", missing: "Faça." } },
      { answer: "Sure, I'll research the three options now.", verdict: { verdict: "done" } },
      {
        answer: "I found the options. I’ll check the prices.",
        verdict: { verdict: "continue", missing: "Check the prices of the three options." },
      },
      { answer: "Let me know if you need anything else.", verdict: { verdict: "continue", missing: "Do more." } },
      { answer: "I will not delete the files.", verdict: { verdict: "continue", missing: "Do more." } },
      { answer: "Não vou apagar isso.", verdict: { verdict: "continue", missing: "Do more." } },
      { answer: "You are right. I did not apply the fix yet.", verdict: { verdict: "continue", missing: "Apply it." } },
      { answer: "Ainda não apliquei a correção.", verdict: { verdict: "continue", missing: "Aplique." } },
      {
        answer: "I will apply the fix now. The audit found two problems.",
        verdict: { verdict: "continue", missing: "Fix both problems." },
      },
      {
        answer: "Next I will:\n- fix the build path\n- add the release check",
        verdict: { verdict: "continue", missing: "Fix the build path." },
      },
      {
        answer: `${"The audit found a wrong path in the build step and a missing check in the release script. ".repeat(5)}I will apply the fix now.`,
        verdict: { verdict: "continue", missing: "Fix the release script." },
      },
      {
        answer: "I fixed the build path and added the release check.",
        verdict: { verdict: "continue", missing: "Do more." },
      },
      { answer: "I did not find any problem in the audit.", verdict: { verdict: "continue", missing: "Do more." } },
      {
        answer: "The parser reads tokens. I didn't make any changes.",
        verdict: { verdict: "continue", missing: "Do more." },
      },
      {
        answer: "Next I will:\n* fix the build path\n* add the release check",
        verdict: { verdict: "continue", missing: "Add the release check." },
      },
      {
        answer: "Let me explain how this works. The parser reads tokens and builds a tree.",
        verdict: { verdict: "continue", missing: "Do more." },
      },
    ] satisfies { answer: string; verdict: Verdict }[];
    const results = [];
    for (const [index, item] of cases.entries()) {
      const agent = await createAgent(`Promiser${index}`);
      const mark = loggedTurns().length;
      const checks = loggedChecks().length;
      const id = await send(
        agent.id,
        `Research the options. ${verdicts(item.verdict)} ${plan(
          { steps: [], commands: [], answer: item.answer },
          { steps: [], commands: ["search"], answer: "Here are the results." },
        )}`,
      );
      assert.equal(await settled(id), "completed");
      results.push({
        answer: item.answer,
        turns: turnsSince(mark).length,
        checks: loggedChecks().length - checks,
      });
    }
    assert.deepEqual(
      results.map(({ turns, checks }) => [turns, checks]),
      [
        [2, 2],
        [2, 2],
        [1, 1],
        [2, 2],
        [1, 0],
        [1, 0],
        [1, 0],
        [2, 2],
        [2, 2],
        [2, 2],
        [2, 2],
        [2, 2],
        [1, 0],
        [1, 0],
        [1, 0],
        [2, 2],
        [1, 0],
      ],
      "A promise or an admission of undone work continues on a continue verdict, ends on done, and a closing, a refusal or a report gets no check.",
    );
    const agent = await createAgent("Admitter");
    const mark = loggedTurns().length;
    const checks = loggedChecks().length;
    const id = await send(
      agent.id,
      `Fix the problem from the audit. ${verdicts(
        { verdict: "continue", missing: "Apply the fix." },
        { verdict: "done" },
      )} ${plan(
        { steps: [], commands: [], answer: "I will apply the fix now." },
        { steps: [], commands: [], answer: "I have not applied the fix yet." },
        { steps: [], commands: ["edit"], answer: "I applied the fix." },
      )}`,
    );
    assert.equal(await settled(id), "completed");
    assert.deepEqual(
      [turnsSince(mark).length, loggedChecks().length - checks],
      [3, 2],
      "An admission after a continuation gets a check and continues again.",
    );
    return { results };
  });

  await check("a Chinese promise or admission with no tool gets a finish check", async () => {
    const unfinished = [
      "先查一下创建定时任务的接口",
      "先查一下建立定時任務的介面。",
      "好的，我现在就创建每天早上9点的巡检任务。",
      "讓我先查詢介面。",
      "抱歉，定时任务还没有创建，我马上创建。",
      "定時任務尚未建立。",
      "正在创建定时任务……",
      "请稍等，我马上创建。",
      "下一步：用 Bash 创建任务。",
      "接下来我会：\n- 查询接口\n- 创建任务",
    ];
    const ended = [
      "不客气，有需要随时找我。",
      "任务已经创建，每天早上9点运行。",
      "我先查了接口，然后创建了任务。",
      "定时任务是按固定时间自动运行的任务。",
      "我不会删除这些文件。",
      "你可以先打开设置，然后添加任务。",
      "好的，我先等你确认，不做任何修改。",
      "如果你需要，我马上创建。",
      "请告诉我几点运行，我马上创建。",
      "你想几点运行？",
      "稍後我會建立任務。",
      "現在使用しているモデルは Haiku です。",
      "任务已经创建，现在就可以使用了。",
      "我来为您介绍一下定时任务。",
      "好的，我就先不创建任务。",
    ];
    const ask = async (index: number, answer: string, verdict: Verdict) => {
      const agent = await createAgent(`Chinese${index}`);
      const mark = loggedTurns().length;
      const checks = loggedChecks().length;
      const id = await send(
        agent.id,
        `创建每日巡检任务。 ${verdicts(verdict)} ${plan(
          { steps: [], answer },
          { steps: [], commands: ["create routine"], answer: "任务已经创建。" },
        )}`,
      );
      assert.equal(await settled(id), "completed");
      return [turnsSince(mark).length, loggedChecks().length - checks];
    };
    const missing = (request: string): Verdict => ({
      verdict: "continue",
      missing: `The routine is not created. ${request}`,
    });
    for (const [index, answer] of unfinished.entries())
      assert.deepEqual(await ask(index, answer, missing(answer)), [2, 2], `The request continues after: ${answer}`);
    for (const [index, answer] of ended.entries())
      assert.deepEqual(await ask(100 + index, answer, missing(answer)), [1, 0], `No check starts after: ${answer}`);
    assert.deepEqual(
      await ask(200, "我马上去创建。", { verdict: "done" }),
      [1, 1],
      "The finish check decides, so a done verdict ends the request.",
    );
    const agent = await createAgent("ChineseRepeat");
    const requests = [];
    for (let request = 0; request < 3; request += 1) {
      const mark = loggedTurns().length;
      const checks = loggedChecks().length;
      const id = await send(
        agent.id,
        `创建每日巡检任务。 ${verdicts(missing(`Request ${request}.`))} ${plan(
          { steps: [], answer: "先查一下创建定时任务的接口" },
          { steps: [], answer: "我马上去创建。" },
        )}`,
      );
      assert.equal(await settled(id), "completed");
      requests.push([turnsSince(mark).length, loggedChecks().length - checks]);
    }
    assert.deepEqual(
      requests,
      [
        [2, 2],
        [2, 2],
        [2, 2],
      ],
      "Each request with only promises continues once and then stops, also after many requests with no tool.",
    );
    return { unfinished: unfinished.length, ended: ended.length, requests };
  });

  await check("a Spanish promise or admission with no tool gets a finish check", async () => {
    const unfinished = [
      "Voy a corregir el archivo y continuar.",
      "Entendido, ahora mismo lo corrijo.",
      "Dejame revisar el archivo primero.",
      "Voy a empezar con tu archivo.",
      "¡Me pongo con ello!",
      "Voy a comprobar si las pruebas pasan.",
      "Voy a revisar los correos de hoy.",
      "Claro, me pongo con ello enseguida.",
      "Estoy revisando los registros del servidor.",
      "Todavía no he corregido el archivo.",
      "Perdona, no he modificado nada aún. Empiezo por la configuración.",
      "Procedo a:\n- Corregir el archivo\n- Pasar las pruebas",
    ];
    const ended = [
      "¡De nada! Voy a estar aquí si necesitas algo más.",
      "Ya corregí el archivo y las pruebas pasan.",
      "Ahora mismo no hay nada pendiente.",
      "No voy a borrar esos archivos.",
      "Voy a publicarlo cuando me confirmes el precio.",
      "Si quieres, ahora preparo otra versión.",
      "Mañana reviso tu correo y te aviso.",
      "Todavía no he enviado nada. El correo está en borradores, esperando tu visto bueno.",
      "De ahora en adelante voy a escribir en español.",
      "Voy a enviarlo si quieres.",
      "¿Voy a corregir los dos archivos?",
      "Enregistré. Les tests passent.",
    ];
    const agent = await createAgent("Spanish");
    const ask = async (answer: string, verdict: Verdict) => {
      const mark = loggedTurns().length;
      const checks = loggedChecks().length;
      const id = await send(
        agent.id,
        `Corrige el archivo. ${verdicts(verdict)} ${plan(
          { steps: [], answer },
          { steps: [], answer: "El archivo está corregido." },
        )}`,
      );
      assert.equal(await settled(id), "completed");
      return [turnsSince(mark).length, loggedChecks().length - checks];
    };
    const missing = (answer: string): Verdict => ({
      verdict: "continue",
      missing: `The file is not corrected. ${answer}`,
    });
    for (const answer of unfinished)
      assert.deepEqual(await ask(answer, missing(answer)), [2, 1], `The request continues after: ${answer}`);
    for (const answer of ended)
      assert.deepEqual(await ask(answer, missing(answer)), [1, 0], `No check starts after: ${answer}`);
    assert.deepEqual(
      await ask("Voy a corregirlo ahora.", { verdict: "done" }),
      [1, 1],
      "The finish check decides, so a done verdict ends the request.",
    );
    return { unfinished: unfinished.length, ended: ended.length };
  });

  await check("a text-only reply after tool work in this or the previous request gets a finish check", async () => {
    const agent = await createAgent("Corrector");
    const ask = async (text: string) => {
      const mark = loggedTurns().length;
      const checks = loggedChecks().length;
      assert.equal(await settled(await send(agent.id, text)), "completed");
      return [turnsSince(mark).length, loggedChecks().length - checks];
    };
    const results = [
      await ask(
        `Make the header green. ${verdicts({ verdict: "done" })} ${plan({ steps: [], commands: ["edit theme.css"], answer: "The header is green now." })}`,
      ),
      await ask(
        `The header is still blue. ${verdicts({ verdict: "continue", missing: "Fix the color in header.css." }, { verdict: "done" })} ${plan(
          {
            steps: [],
            answer:
              "You are right. I changed the color in theme.css, but the header keeps its own value in header.css. That was my mistake.",
          },
          { steps: [], commands: ["edit header.css"], answer: "The header is green now." },
        )}`,
      ),
      await ask(`Thanks. ${verdicts({ verdict: "done" })} ${plan({ steps: [], answer: "Glad it works now." })}`),
      await ask(
        `Make it brighter. ${verdicts({ verdict: "continue", missing: "Do more." })} ${plan({ steps: [], answer: "Which green do you want: lime or mint?" })}`,
      ),
      await ask(
        `Lime. ${verdicts({ verdict: "continue", missing: "Do more." })} ${plan({ steps: [], answer: "Lime is a good choice for a header." })}`,
      ),
    ];
    assert.deepEqual(
      results,
      [
        [1, 1],
        [2, 2],
        [1, 1],
        [1, 0],
        [1, 0],
      ],
      "A text-only correction after tool work continues; a closing after tool work gets one check; a question and a reply two requests after the tool work get no check.",
    );
    return { results };
  });

  await check("a reported block without tool use gets checked before the agent stops", async () => {
    const agent = await createAgent("Blocked");
    const cases = [
      {
        answer: "I'm blocked. The export failed.",
        verdict: { verdict: "continue", missing: "Check the export options." },
      },
      {
        answer: "Can you take over and sign in?",
        verdict: { verdict: "continue", missing: "Check saved logins on the sign-in tab." },
      },
      {
        answer: "I cannot sign in. Please approve the passkey.",
        verdict: { verdict: "user", missing: "Passkey required." },
      },
      {
        answer: "Status: blocked. The service is offline.",
        verdict: { verdict: "blocked", missing: "Service unavailable." },
      },
    ] satisfies { answer: string; verdict: Verdict }[];
    for (const { answer, verdict } of cases) {
      const mark = loggedTurns().length;
      const checks = loggedChecks().length;
      const id = await send(
        agent.id,
        `Export the report. ${verdicts(verdict)} ${plan(
          { steps: [], answer },
          { steps: [], commands: ["export report"], answer: "I exported the report." },
        )}`,
      );
      assert.equal(await settled(id), "completed");
      const turns = turnsSince(mark);
      const resume = verdict.verdict === "continue";
      assert.equal(loggedChecks().length - checks, resume ? 2 : 1, answer);
      assert.equal(turns.length, resume ? 2 : 1, answer);
      if (resume) assert.ok(turns[1]?.text.includes(verdict.missing));
    }
    return { cases };
  });

  await check("an offer question continues only on a continue verdict", async () => {
    const agent = await createAgent("Offering");
    const offer = "I fixed a.ts. Do you want me to fix b.ts too?";
    const mark = loggedTurns().length;
    const id = await send(
      agent.id,
      `Fix a.ts and b.ts. ${verdicts({ verdict: "continue", missing: "Fix b.ts: the request asked for it." })} ${plan(
        { steps: [], commands: ["edit a.ts"], answer: offer },
        { steps: [], commands: ["edit b.ts"], answer: "I fixed b.ts." },
      )}`,
    );
    assert.equal(await settled(id), "completed");
    assert.deepEqual(
      turnsSince(mark).map((turn) => turn.note),
      [false, true],
      "The offer of work that the request asked for continues.",
    );
    const asked = loggedTurns().length;
    const question = await send(
      agent.id,
      `Clean the cache. ${verdicts({ verdict: "user" })} ${plan({
        steps: [],
        commands: ["du -sh cache"],
        answer: "The cache holds 4 GB. Do you want me to delete it?",
      })}`,
    );
    assert.equal(await settled(question), "completed");
    assert.equal(turnsSince(asked).length, 1, "A question that needs the user does not continue.");
    return { offer: 2, question: 1 };
  });

  await check("a question that asks to approve a plan waits for the user, also on a continue verdict", async () => {
    const agent = await createAgent("Planning");
    const run = async (checked: Verdict) => {
      const mark = loggedTurns().length;
      const checks = loggedChecks().length;
      const id = await send(
        agent.id,
        `Clean up the settings page. ${verdicts(checked, { verdict: "done" })} ${plan(
          {
            steps: [],
            commands: ["cat settings.tsx"],
            answer: "I propose to split the page into 4 parts. Do you want me to go ahead?",
          },
          { steps: [], commands: ["edit settings.tsx"], answer: "The page has 4 parts now." },
        )}`,
      );
      assert.equal(await settled(id), "completed");
      const prompt = loggedChecks()[checks]?.text ?? "";
      assert.ok(prompt.includes('"asksApproval":true|false,"alreadyApproved":true|false'), "The check asks both.");
      return turnsSince(mark).map((turn) => turn.note);
    };
    const go: Verdict = { verdict: "continue", missing: "Split the page into 4 parts." };
    const waits = await run({ ...go, asksApproval: true, alreadyApproved: false });
    assert.deepEqual(waits, [false], "The agent waits for the approval.");
    assert.equal(stopLines(agent.id).length, 0, "No stop line shows.");
    const approved = await run({ ...go, asksApproval: true, alreadyApproved: true });
    assert.deepEqual(approved, [false, true], "A plan that the user already approved continues.");
    const noAnswer = await run(go);
    assert.deepEqual(noAnswer, [false, true], "A check without the two answers keeps its verdict.");
    await runCauseEffect(current.service.deleteAgent(agent.id));
    return { waits, approved, noAnswer };
  });

  await check("a key saved in an earlier turn of the request shows to each later check", async () => {
    const agent = await createAgent("KeyForm");
    const mark = loggedTurns().length;
    const checks = loggedChecks().length;
    const secret = "sk-e2e-form-value-4f7a9c2d1b";
    const id = await send(
      agent.id,
      `Connect the service and give me a secure field for its key. ${verdicts({ verdict: "continue", missing: "Test the connection." })} ${plan(
        {
          steps: [],
          calls: [{ tool: "request_api_key", arguments: { name: "SERVICE_API_KEY", title: "Service key" } }],
          commands: ["service setup"],
          answer: "The service is set up.",
        },
        { steps: [], commands: ["service test"], answer: "The service works." },
      )}`,
    );
    const prompt = await waitFor("the API key form", () =>
      current.service.pendingPrompts().find((pending) => pending.agentId === agent.id),
    );
    await runCauseEffect(current.service.respondToPrompt({ requestId: prompt.requestId, answers: { key: [secret] } }));
    assert.equal(await settled(id), "completed");
    assert.deepEqual(
      turnsSince(mark).map((turn) => turn.note),
      [false, true],
      "One continuation turn runs.",
    );
    const ran = loggedChecks().slice(checks);
    assert.equal(ran.length, 2, "Each turn gets one check.");
    const form = 'answered: secure form "Service key" (SERVICE_API_KEY)';
    for (const [index, entry] of ran.entries()) {
      assert.ok(
        entry.text.includes(`<completed-forms>\n- ${form}\n</completed-forms>`),
        `Check ${index + 1} sees the form.`,
      );
      assert.ok(entry.text.includes("A form in <completed-forms> is done."), `Check ${index + 1} has the rule.`);
      assert.ok(!entry.text.includes(secret), `Check ${index + 1} does not hold the key.`);
    }
    return { checks: ran.length, form };
  });

  await check("the option that the user chose shows to each later check, without typed or secret answers", async () => {
    const agent = await createAgent("ChosenOption");
    const checks = loggedChecks().length;
    const header = "Start date that the supplier contract must show on its first page and in each later clause";
    const option = "I will provide the start date later, after the supplier confirms it to me in writing";
    const typed = "Ask Marta at the north office";
    const secret = "493817";
    const questions: AskedQuestion[] = [
      { id: "start", header, question: "Which start date?", options: [{ label: "Today" }, { label: option }] },
      { id: "contact", header: "Contact", question: "Who signs?", options: [{ label: "Me" }, { label: "My manager" }] },
      { id: "code", header: "Code", question: "Which one-time code?", isSecret: true },
    ];
    const id = await send(
      agent.id,
      `Prepare the contract. ${verdicts({ verdict: "continue", missing: "Number the clauses." }, { verdict: "user" })} ${plan(
        {
          steps: [],
          calls: [{ tool: "ask_user", arguments: { questions } }],
          commands: ["fill contract"],
          answer: "The contract is filled in. The start date is missing.",
        },
        { steps: [], commands: ["number clauses"], answer: "The clauses are numbered. The start date is missing." },
      )}`,
    );
    const prompt = await waitFor("the questions", () =>
      current.service.pendingPrompts().find((pending) => pending.agentId === agent.id),
    );
    await runCauseEffect(
      current.service.respondToPrompt({
        requestId: prompt.requestId,
        answers: { start: [option], contact: [typed], code: [secret] },
      }),
    );
    assert.equal(await settled(id), "completed");
    const ran = loggedChecks().slice(checks);
    assert.equal(ran.length, 2, "The user verdict ends the request.");
    const form = `answered: question (${header}: "${option}", Contact, Code)`;
    for (const [index, entry] of ran.entries()) {
      assert.ok(
        entry.text.includes(`<completed-forms>\n- ${form}\n</completed-forms>`),
        `Check ${index + 1} sees the chosen option.`,
      );
      assert.ok(
        entry.text.includes("An answer is not always the information itself."),
        `Check ${index + 1} has the rule.`,
      );
      assert.ok(!entry.text.includes(secret), `Check ${index + 1} does not hold the code.`);
    }
    assert.ok(!ran[1]?.text.includes(typed), "The later check does not hold the typed answer.");
    await runCauseEffect(current.service.deleteAgent(agent.id));
    return { checks: ran.length, form };
  });

  await check("the option that the user picked in a long card menu shows to each later check", async () => {
    const agent = await createAgent("CardMenu");
    const checks = loggedChecks().length;
    const block: UiBlockSpec = {
      type: "confirm",
      title: "Start the contract?",
      fields: [{ select: "month", label: "Month", options: ["January", "March", "April", "May", "June", "July"] }],
      actions: [{ id: "start", label: "Start" }],
    };
    const id = await send(
      agent.id,
      `Prepare the menu contract. ${verdicts({ verdict: "continue", missing: "Number the menu clauses." })} ${plan(
        {
          steps: [],
          calls: [{ tool: "ask_ui", arguments: { block } }],
          commands: ["fill contract"],
          answer: "The contract is filled in.",
        },
        { steps: [], commands: ["number clauses"], answer: "The clauses are numbered." },
      )}`,
    );
    const prompt = await waitFor("the card", () =>
      current.service.pendingPrompts().find((pending) => pending.agentId === agent.id),
    );
    await runCauseEffect(
      current.service.respondToPrompt({
        requestId: prompt.requestId,
        answers: { action: ["Start"], month: ["June"] },
      }),
    );
    assert.equal(await settled(id), "completed");
    const ran = loggedChecks().slice(checks);
    assert.equal(ran.length, 2);
    const form = 'answered: form "Start the contract?" (Start the contract?: "Start", Month: "June")';
    for (const entry of ran)
      assert.ok(entry.text.includes(`<completed-forms>\n- ${form}\n</completed-forms>`), entry.text);
    await runCauseEffect(current.service.deleteAgent(agent.id));
    return { checks: ran.length, form };
  });

  await check(
    "a file that the agent attached in an earlier turn of the request shows to each later check",
    async () => {
      const agent = await createAgent("Picture");
      const picture = join(agent.workspacePath, "fox.png");
      await writeFile(picture, "picture");
      const mark = loggedTurns().length;
      const checks = loggedChecks().length;
      const id = await send(
        agent.id,
        `Make me a picture of a fox. ${verdicts({ verdict: "continue", missing: "Check the picture size." })} ${plan(
          {
            steps: [],
            calls: [{ tool: "attach_files_to_response", arguments: { paths: [picture] } }],
            commands: ["make picture"],
            answer: "Here is your fox.",
          },
          { steps: [], commands: ["picture size"], answer: "The picture is 512 by 512." },
        )}`,
      );
      assert.equal(await settled(id), "completed");
      assert.deepEqual(
        turnsSince(mark).map((turn) => turn.note),
        [false, true],
        "One continuation turn runs.",
      );
      const ran = loggedChecks().slice(checks);
      assert.equal(ran.length, 2, "Each turn gets one check.");
      for (const [index, entry] of ran.entries()) {
        assert.ok(entry.text.includes("<shown-files>\n- fox.png\n</shown-files>"), `Check ${index + 1} sees the file.`);
        assert.ok(
          entry.text.includes("The user already has each file in <shown-files>"),
          `Check ${index + 1} has the rule.`,
        );
      }
      return { checks: ran.length };
    },
  );

  for (const { name, agentName, cutOff, shownAs } of [
    {
      name: "the provider cuts off",
      agentName: "Cutoff",
      cutOff: CUT_OFF,
      shownAs: "error.agent.answerCutOff",
    },
    {
      name: "loses its stream",
      agentName: "Dropped",
      cutOff: STREAM_DROPPED,
      shownAs: "error.kind.interrupted",
    },
  ] as const) {
    await check(`an answer that ${name} continues once with no error`, async () => {
      const agent = await createAgent(agentName);
      const mark = loggedTurns().length;
      const since = current.events.length;
      const id = await send(
        agent.id,
        `Explain it. ${plan({ steps: [], cutOff }, { steps: [], answer: "The complete answer." })}`,
      );
      assert.equal(await settled(id), "completed");
      const turns = turnsSince(mark);
      assert.deepEqual(
        turns.map((turn) => turn.note),
        [false, true],
        "One continuation turn runs.",
      );
      if (cutOff === CUT_OFF)
        assert.ok(turns[1]?.text.includes("Your last turn stopped before you finished your answer"));
      assert.deepEqual(
        continuationLines(agent.id).map((line) => line.text),
        [sourceText("status.agent.providerExitContinues")],
        "The continuation line shows.",
      );
      checkContinuationRows(agent.id, true);
      assert.equal(errorsFor(agent.id, since).length, 0, "No error shows.");
      assert.ok(chatMessages(agent.id).some((message) => message.text === "The complete answer."));
      return { turns: turns.length };
    });

    await check(`an answer that ${name} again shows one error and does not continue again`, async () => {
      const agent = await createAgent(`Re${agentName}`);
      const mark = loggedTurns().length;
      const since = current.events.length;
      const id = await send(agent.id, `Explain it. ${plan({ steps: [], cutOff }, { steps: [], cutOff })}`);
      assert.equal(await settled(id), "failed");
      assert.deepEqual(
        turnsSince(mark).map((turn) => turn.note),
        [false, true],
        "Only one continuation turn runs.",
      );
      const errors = errorsFor(agent.id, since);
      assert.deepEqual(
        errors.map((event) => event.type === "error" && event.message),
        [cutOff],
        "One error shows, with the provider text that the app translates.",
      );
      assert.equal(userErrorMessage(cutOff, ""), sourceText(shownAs));
      return { errors: errors.length };
    });
  }

  await check("a stream that drops before any output shows the error at once and does not continue", async () => {
    const agent = await createAgent("Silentdrop");
    const mark = loggedTurns().length;
    const since = current.events.length;
    const id = await send(
      agent.id,
      `Explain it. ${plan({ steps: [], cutOff: STREAM_DROPPED, dropsBeforeOutput: true }, { steps: [], answer: "Unused." })}`,
    );
    assert.equal(await settled(id), "failed");
    assert.deepEqual(
      turnsSince(mark).map((turn) => turn.note),
      [false],
      "No continuation turn runs.",
    );
    assert.deepEqual(
      errorsFor(agent.id, since).map((event) => event.type === "error" && event.message),
      [STREAM_DROPPED],
      "The error shows one time.",
    );
    return { turns: 1 };
  });

  await check(
    "feedback on a file that the user only shared ends the request, and work on a file continues",
    async () => {
      const agent = await createAgent("Reviewer");
      const picture = join(root, "bakery-page.png");
      await writeFile(picture, PICTURE);
      const run = async (
        request: string,
        facts: { workVerb: string; onlyFeedback: boolean; standingFileTask?: boolean },
      ) => {
        const drafts = await runCauseEffect(current.mailbox.prepareAttachments([picture]));
        const mark = loggedTurns().length;
        const { deliveries } = await runCauseEffect(
          current.service.sendMessage({
            agentId: agent.id,
            text: `${request} ${verdicts({ verdict: "continue", missing: "Build the page.", ...facts })} ${plan(
              { steps: [], commands: ["look at page"], answer: "The page is warm and easy to scan." },
              { steps: [], commands: ["build page"], answer: "I built the page." },
            )}`,
            attachmentDraftIds: drafts.map(({ id }) => id),
          }),
        );
        const id = deliveries[0]?.id;
        assert.ok(id, "The message has a delivery.");
        assert.equal(await settled(id), "completed");
        return turnsSince(mark).map((turn) => turn.note);
      };
      const caption = await run("New bakery page: photo, opening hours and a map.", {
        workVerb: "",
        onlyFeedback: true,
      });
      assert.deepEqual(caption, [false], "The request ends with the feedback.");
      const build = await run("Build this bakery page.", { workVerb: "Build", onlyFeedback: true });
      assert.deepEqual(build, [false, true], "A request for work continues after feedback only.");
      const standing = await run("New bakery page.", { workVerb: "", onlyFeedback: true, standingFileTask: true });
      assert.deepEqual(standing, [false, true], "A saved task for shared files continues.");
      const half = await run("This page in Spanish and in French.", { workVerb: "", onlyFeedback: false });
      assert.deepEqual(half, [false, true], "Half-done work from the file continues.");
      assert.equal(stopLines(agent.id).length, 0, "No stop line shows.");
      return { caption, build, standing, half };
    },
  );

  await check("the finish check names the folder of a command that did not run in the agent's workspace", async () => {
    const agent = await createAgent("Packer");
    const stepsShown = async (folder: string) => {
      const checks = loggedChecks().length;
      const id = await send(
        agent.id,
        `Write the README. ${verdicts({ verdict: "done", missing: "" })} ${plan({ steps: [], commands: ["cat > README.md"], folder, answer: "The README is ready." })}`,
      );
      assert.equal(await settled(id), "completed");
      const prompt = loggedChecks()[checks]?.text ?? "";
      return prompt.split("\n").find((line) => line.endsWith("cat > README.md"));
    };
    const inside = await stepsShown(join(agent.workspacePath, "smoke-temp"));
    assert.equal(inside, "- [in folder smoke-temp] cat > README.md");
    const workspace = await stepsShown(agent.workspacePath);
    assert.equal(workspace, "- cat > README.md");
    const target = `${agent.workspacePath}-target`;
    await rename(agent.workspacePath, target);
    await symlink(target, agent.workspacePath, "dir");
    const linkFree = await realpath(agent.workspacePath);
    assert.notEqual(linkFree, agent.workspacePath);
    const linked = await stepsShown(linkFree);
    assert.equal(linked, "- cat > README.md", "The link-free path of the workspace is the workspace.");
    const insideLinked = await stepsShown(join(linkFree, "smoke-temp"));
    assert.equal(insideLinked, "- [in folder smoke-temp] cat > README.md");
    return { inside, workspace, linked, insideLinked };
  });

  await check("the finish check shows the inputs of a tool only when that tool failed in the turn", async () => {
    const agent = await createAgent("Finder");
    const stepsShown = async (toolSteps: NonNullable<FakeTurn["toolSteps"]>) => {
      const checks = loggedChecks().length;
      const mark = loggedTurns().length;
      const id = await send(
        agent.id,
        `Find mango in the past chats. ${verdicts({ verdict: "done", missing: "" })} ${plan({ steps: [], toolSteps, answer: "No past chat has mango." })}`,
      );
      assert.equal(await settled(id), "completed");
      assert.equal(turnsSince(mark).length, 1, "The request ends with one answer.");
      const text = loggedChecks()[checks]?.text ?? "";
      const steps = /<tool-steps>\n([\s\S]*?)\n<\/tool-steps>/.exec(text)?.[1]?.split("\n") ?? [];
      return { steps, explained: text.includes("Compare the inputs") };
    };
    const search = (
      limit: number,
      outcome: { error: string } | { result: string },
      scope: Record<string, string> = {},
    ) => ({
      namespace: "openbot",
      tool: "tool_call",
      arguments: { name: "openbot.history_search", arguments: { query: "mango", limit, ...scope } },
      ...outcome,
    });
    const listed = { namespace: "shop", tool: "list_orders", arguments: { page: 1 }, result: "No orders." };
    const retried = await stepsShown([
      search(50, { error: "The limit is too big." }),
      listed,
      search(10, { result: "No match." }),
    ]);
    assert.deepEqual(retried, {
      steps: [
        '- openbot.history_search with input {"query":"mango","limit":50} (failed: The limit is too big.)',
        "- shop.list_orders → No orders.",
        '- openbot.history_search with input {"query":"mango","limit":10} → No match.',
      ],
      explained: true,
    });
    const worked = await stepsShown([search(10, { result: "No match." }), listed]);
    assert.deepEqual(worked, {
      steps: ["- openbot.history_search → No match.", "- shop.list_orders → No orders."],
      explained: false,
    });
    const messages = [{ messageId: "m1", author: "user", text: `Find mango in the past chats. ${"x".repeat(200)}` }];
    interface SearchResult {
      messages?: typeof messages;
      threads?: string[];
      more?: boolean;
      nextCursor?: string | null;
      skippedChats?: number;
      searchedNewestChats?: number;
    }
    const summarized = async (result: SearchResult, scope?: Record<string, string>) =>
      (await stepsShown([search(10, { result: JSON.stringify(result) }, scope)])).steps[0]?.split(/(?<=\{)"/)[0];
    const summaries = {
      allChats: await summarized({ messages, more: false }),
      allChatsMore: await summarized({ messages, more: true }),
      oneChat: await summarized({ messages, nextCursor: null }, { taskId: "main" }),
      oneChatMore: await summarized({ messages, nextCursor: "older" }, { taskId: "main" }),
      timeWindow: await summarized({ messages, more: false }, { after: "24h" }),
      lastPage: await summarized({ messages, nextCursor: null }, { cursor: "older" }),
      skippedChat: await summarized({ messages, more: false, skippedChats: 1 }),
      newestChats: await summarized({ messages, more: true, searchedNewestChats: 8 }),
      newestInWindow: await summarized({ messages, more: true, searchedNewestChats: 8 }, { after: "24h" }),
      unknownCall: (
        await stepsShown([
          {
            namespace: "openbot",
            tool: "history_search",
            arguments: { wrapped: { query: "mango" } },
            result: JSON.stringify({ messages, more: false }),
          },
        ])
      ).steps[0]?.split(/(?<=\{)"/)[0],
      noMatch: await summarized({ messages: [], more: false }),
      chatList: await summarized({ threads: [], nextCursor: null }),
      unknown: await summarized({ messages }),
    };
    const shown = (fact: string) => `- openbot.history_search → ${fact}{`;
    assert.deepEqual(summaries, {
      allChats: shown("all matches, the tool reports no more: 1 message. "),
      allChatsMore: shown("part of the matches, the tool reports more: 1 message. "),
      oneChat: shown("only matches in one chat, the tool reports no more: 1 message. "),
      oneChatMore: shown("part of the matches, the tool reports more: 1 message. "),
      timeWindow: shown("only matches in a time window, the tool reports no more: 1 message. "),
      lastPage: shown("only matches in the last page, the tool reports no more: 1 message. "),
      skippedChat: shown("only matches in the chats that OpenBot could read, the tool reports no more: 1 message. "),
      newestChats: shown(
        "all matches in the main chat and the 8 newest chats, the tool reports no more there: 1 message. ",
      ),
      newestInWindow: shown(
        "only matches in the main chat and the 8 newest chats, a time window, the tool reports no more there: 1 message. ",
      ),
      unknownCall: shown("only matches in what this step searched, the tool reports no more: 1 message. "),
      noMatch: shown(""),
      chatList: shown(""),
      unknown: shown(""),
    });
    const order = (orderId: number, outcome: { error: string } | { result: string }) => ({
      namespace: "shop",
      tool: "update_order",
      arguments: { orderId, note: "leave at the door ".repeat(60) },
      ...outcome,
    });
    const longInputs = await stepsShown([order(101, { error: "Timed out." }), order(102, { result: "Saved." })]);
    assert.match(
      String(longInputs.steps[0]),
      /^- shop\.update_order with input \{"orderId":101,"note":"leave .*Timed out/,
    );
    assert.match(String(longInputs.steps[1]), /^- shop\.update_order with input \{"orderId":102,"note":"leave .*Saved/);
    const secret = await stepsShown([
      { namespace: "shop", tool: "sign_in", arguments: { user: "ada", password: "plum-tree-42" }, error: "Refused." },
    ]);
    assert.deepEqual(secret.steps, [
      '- shop.sign_in with input {"user":"ada","password":"[redacted]"} (failed: Refused.)',
    ]);
    return { retried, worked, summaries, longInputs, secret };
  });

  await check("a restart while a continuation waits completes the request with no new turn", async () => {
    const agent = await createAgent("Restart");
    const mark = loggedTurns().length;
    let stopping: Promise<void> | null = null;
    const stopAtContinuation = (event: AgentEvent) => {
      if (stopping || event.type !== "turn-completed" || event.agentId !== agent.id || !event.continues) return;
      stopping = runCauseEffect(current.service.stop());
    };
    current.service.on("event", stopAtContinuation);
    const id = await send(
      agent.id,
      `Index it. ${plan(
        {
          steps: [
            ["Scan", "completed"],
            ["Index", "pending"],
          ],
        },
        {
          steps: [
            ["Scan", "completed"],
            ["Index", "completed"],
          ],
        },
      )}`,
    );
    await waitFor("the app to stop at the continuation", () => stopping !== null);
    await stopping;
    current.service.off("event", stopAtContinuation);
    assert.equal(turnsSince(mark).length, 1, "Only the first turn runs before the stop.");
    assert.equal(
      current.mailbox.getDelivery(id)?.planContinuation?.queued,
      true,
      "The request waits for its continuation.",
    );
    current.database.close();
    current = openService();
    const since = current.events.length;
    await runCauseEffect(current.service.initialize());
    assert.equal(await settled(id), "completed", "The request completes.");
    assert.equal(turnsSince(mark).length, 1, "No continuation turn runs after the restart.");
    assert.equal(
      current.service.listQueue(agent.id).deliveries.filter((delivery) => !ended(delivery.status)).length,
      0,
      "Nothing waits in the queue.",
    );
    assert.equal(errorsFor(agent.id, since).length, 0, "No error shows.");
    return { turns: 1 };
  });

  await check("a restart while a routine run waits to go on still gives its report once", async () => {
    const agent = await createAgent("Restartedrun");
    const release = join(root, "restarted-routine");
    const routine = current.service.createRoutine(
      {
        agentId: agent.id,
        name: "Restarted report",
        instruction: `Report after a restart. ${verdicts(sendsNext("restart"))} ${plan({ ...collected, holdUntil: release }, { steps: [], answer: "Not reached." })}`,
        active: false,
        timezone: "UTC",
        schedule: { kind: "custom", expression: "0 9 * * *" },
        runIn: "chat",
      },
      { recordConversationEvent: false },
    );
    const mark = loggedTurns().length;
    await (await routineOutputs(agent.id, routine.id)).close();
    const { id, deliveryId } = await runCauseEffect(
      current.service.testRoutine({ agentId: agent.id, routineId: routine.id }),
    );
    assert.ok(deliveryId);
    let stopping: Promise<void> | null = null;
    const stopAtContinuation = () => {
      if (stopping || !current.mailbox.getDelivery(deliveryId)?.planContinuation?.queued) return;
      stopping = runCauseEffect(current.service.stop());
    };
    current.service.on("event", stopAtContinuation);
    await writeFile(release, "");
    await waitFor("the app to stop at the continuation", () => stopping !== null);
    await stopping;
    current.service.off("event", stopAtContinuation);
    assert.equal(current.mailbox.getDelivery(deliveryId)?.planContinuation?.queued, true);
    current.database.close();
    current = openService();
    await runCauseEffect(current.service.initialize());
    assert.equal(await settled(deliveryId), "completed");
    const reports = () => chatMessages(agent.id).filter((message) => message.id.startsWith(routineReportMessageId(id)));
    await waitFor("the report after the restart", () => reports().length > 0);
    assert.deepEqual(
      reports().map((message) => message.text),
      ["I collected the prices."],
    );
    const outputs = await routineOutputs(agent.id, routine.id);
    const { posts } = await outputs.read();
    await outputs.close();
    assert.deepEqual(posts, ["**Restarted report**\n\nI collected the prices."]);
    assert.equal(turnsSince(mark).filter((turn) => turn.note).length, 0, "No continuation runs after the restart.");
    return { reports: 1 };
  });

  await check("a restart during the continuation of a routine run keeps its first answer", async () => {
    const agent = await createAgent("Cutrun");
    const release = join(root, "cut-routine");
    const routine = current.service.createRoutine(
      {
        agentId: agent.id,
        name: "Cut report",
        instruction: `Report after a cut. ${verdicts(sendsNext("cut"))} ${plan(collected, { ...collected, holdUntil: release })}`,
        active: false,
        timezone: "UTC",
        schedule: { kind: "custom", expression: "0 9 * * *" },
        runIn: "chat",
      },
      { recordConversationEvent: false },
    );
    const mark = loggedTurns().length;
    await (await routineOutputs(agent.id, routine.id)).close();
    const { id, deliveryId } = await runCauseEffect(
      current.service.testRoutine({ agentId: agent.id, routineId: routine.id }),
    );
    assert.ok(deliveryId);
    await waitFor("the continuation", () => turnsSince(mark).some((turn) => turn.note));
    await waitFor("the running continuation", () => current.mailbox.getDelivery(deliveryId)?.delivery.turnId);
    await runCauseEffect(current.service.stop());
    current.database.close();
    current = openService();
    await runCauseEffect(current.service.initialize());
    assert.equal(await settled(deliveryId), "interrupted");
    const reports = () => chatMessages(agent.id).filter((message) => message.id.startsWith(routineReportMessageId(id)));
    await waitFor("the report after the restart", () => reports().length > 0);
    assert.deepEqual(
      reports().map((message) => message.text),
      ["I collected the prices."],
    );
    const outputs = await routineOutputs(agent.id, routine.id);
    const { posts } = await outputs.read();
    await outputs.close();
    assert.deepEqual(posts, ["**Cut report**\n\nI collected the prices."]);
    assert.equal(turnsSince(mark).filter((turn) => turn.note).length, 1, "The run does not start again.");
    return { reports: 1 };
  });

  for (const byMessage of [false, true])
    await check(
      `a restart before the extra turn tells the agent that asked once${byMessage ? " after a sent acknowledgement" : ""}`,
      async () => {
        const release = join(root, `restart-acknowledged-${byMessage}`);
        const acknowledgement = "Understood. I will fix the parser now.";
        const { lead, worker, turnsOfWorker, toLead } = await delegate(byMessage ? "Restartedsent" : "Restarted", [
          { ...(byMessage ? ACKNOWLEDGES_BY_MESSAGE : { steps: [], answer: acknowledgement }), holdUntil: release },
          { steps: [], commands: ["fix parser"], answer: DELEGATED_RESULT },
        ]);
        let stopping: Promise<void> | undefined;
        const stopAtContinuation = (event: AgentEvent) => {
          if (event.type === "turn-completed" && event.agentId === worker.id)
            stopping ??= runCauseEffect(current.service.stop());
        };
        current.service.on("event", stopAtContinuation);
        await writeFile(release, "");
        await waitFor("the app to stop at the extra turn", () => stopping !== undefined);
        await stopping;
        current.service.off("event", stopAtContinuation);
        assert.equal(turnsOfWorker().length, 1);
        const before = byMessage ? ["On it."] : [];
        assert.deepEqual(toLead(), before, "The request still waits for the extra turn.");
        current.database.close();
        current = openService();
        await runCauseEffect(current.service.initialize());
        await waitFor("the reply after the restart", () => toLead().length > before.length);
        await waitFor("both agents to be idle", () => queuesEnded(lead.id, worker.id));
        assert.equal(turnsOfWorker().length, 1, "No extra turn runs after the restart.");
        assert.equal(toLead().length, before.length + 1, "One reply goes back.");
        if (byMessage) assert.ok(toLead().at(-1)?.startsWith("Status: blocked"));
        else assert.equal(toLead().at(-1), acknowledgement);
        return { toLead: toLead() };
      },
    );

  await check("a skipped Vault form stays dismissed across checks of the same request", async () => {
    await runCauseEffect(current.service.stop());
    current.database.close();
    const vault = new VaultService({
      store: new VaultStore(join(root, "vault.json"), {
        encrypt: (value) => Buffer.from(value).reverse(),
        decrypt: (value) => Buffer.from(value).reverse().toString(),
      }),
      canPersist: () => true,
    });
    await runCauseEffect(vault.load());
    current = openService(join(root, "vault-user-data"), vault.items);
    await runCauseEffect(current.service.initialize());
    const agent = await createAgent("SkipCard");
    const checks = loggedChecks().length;
    const id = await send(
      agent.id,
      `Show the card form and check the fare. ${verdicts({ verdict: "continue", missing: "Check the fare." })} ${plan(
        {
          steps: [],
          calls: [
            {
              namespace: "openbot_browser",
              tool: "request_vault_item",
              arguments: { kind: "card", title: "Flight card" },
            },
          ],
          commands: ["list fares"],
          answer: "The form closed without saving.",
        },
        { steps: [], commands: ["check fare"], answer: "The fare is $50." },
      )}`,
    );
    const prompt = await waitFor("the Vault card form", () =>
      current.service.pendingPrompts().find((pending) => pending.agentId === agent.id),
    );
    const answers = Object.fromEntries(prompt.questions.map((question) => [question.id, []]));
    await runCauseEffect(current.service.respondToPrompt({ requestId: prompt.requestId, answers }));
    assert.equal(await settled(id), "completed");
    const toolResults = readJsonLines<{ method: string; result?: { contentItems: { text: string }[] } }>(
      fakeLog,
    ).filter((entry) => entry.method === "toolResult");
    const result = JSON.parse(toolResults.at(-1)?.result?.contentItems[0]?.text ?? "{}");
    assert.equal(result.status, "skipped");
    assert.match(result.next, /Do not call request_vault_item for this item again unless the user asks/);
    const ran = loggedChecks().slice(checks);
    assert.equal(ran.length, 2);
    for (const entry of ran) {
      assert.ok(entry.text.includes('<skipped-forms>\n- Vault card form "Flight card"\n</skipped-forms>'));
      assert.ok(entry.text.includes("Do not tell the agent to show it again"));
      assert.ok(!entry.text.includes("<completed-forms>"));
    }
    const next = await send(
      agent.id,
      `Check the flight time. ${plan({ steps: [], commands: ["check time"], answer: "It leaves at noon." })}`,
    );
    assert.equal(await settled(next), "completed");
    const later = loggedChecks().slice(checks + ran.length);
    assert.equal(later.length, 1);
    assert.ok(!later[0]?.text.includes("<skipped-forms>"));
    return { checks: ran.length, laterChecks: later.length };
  });

  await check("the finish check names the user's attached files, without pasted text", async () => {
    const agent = await createAgent("Viewer");
    const picture = join(root, "sales-dashboard.png");
    const pasted = join(root, "pasted-text-1.txt");
    await writeFile(picture, PICTURE);
    await writeFile(pasted, "Weekly revenue rose by 4 percent.");
    const drafts = await runCauseEffect(current.mailbox.prepareAttachments([picture, pasted]));
    const checks = loggedChecks().length;
    const { deliveries } = await runCauseEffect(
      current.service.sendMessage({
        agentId: agent.id,
        text: `Sales dashboard for the team. ${plan({ steps: [], commands: ["ls"], answer: "This dashboard is clear." })}`,
        attachmentDraftIds: drafts.map(({ id }) => id),
      }),
    );
    const shared = deliveries[0]?.id;
    assert.ok(shared, "The message has a delivery.");
    assert.equal(await settled(shared), "completed");
    const ran = loggedChecks().slice(checks);
    assert.equal(ran.length, 1);
    const text = ran[0]?.text ?? "";
    assert.ok(text.includes("<request-attachments>\n- picture: sales-dashboard.png\n</request-attachments>"));
    assert.ok(!text.includes("pasted-text-1.txt"));
    assert.ok(text.includes("A file in <request-attachments> is something that the user shared."));
    const next = await send(
      agent.id,
      `Check the build. ${plan({ steps: [], commands: ["bun run build"], answer: "The build passes." })}`,
    );
    assert.equal(await settled(next), "completed");
    const later = loggedChecks().slice(checks + ran.length);
    assert.equal(later.length, 1);
    assert.ok(!later[0]?.text.includes("<request-attachments>"));
    return { checks: ran.length, laterChecks: later.length };
  });

  await check("the finish check sees the options at the end of a long question after a short reply", async () => {
    const agent = await createAgent("Editor");
    const options = "D2. Which wording? (a) Keep the current wording. (b) Rewrite the title.";
    const secret = "sk-e2e-editor-key-8fb123";
    const question = await send(
      agent.id,
      `Review the draft. ${plan({
        steps: [],
        commands: ["read draft"],
        answer: `${"Draft review. ".repeat(160)}\n${secret}\n${options}`,
      })}`,
    );
    assert.equal(await settled(question), "completed");
    const checks = loggedChecks().length;
    const mark = loggedTurns().length;
    assert.equal(await settled(await send(agent.id, "D2 a")), "completed");
    const prompts = loggedChecks().slice(checks);
    assert.equal(prompts.length, 1);
    const prompt = prompts[0]?.text ?? "";
    assert.ok(prompt.includes("<request>\nD2 a\n</request>"));
    assert.ok(prompt.includes(options));
    assert.ok(!prompt.includes(secret));
    assert.equal(turnsSince(mark).length, 1);
    assert.equal(stopLines(agent.id).length, 0);
    return { checks: prompts.length, turns: turnsSince(mark).length };
  });

  await check("an agent with no finish check still continues on a next step in a chat with an open wait", async () => {
    await runCauseEffect(current.service.stop());
    current.database.close();
    current = openService(join(root, "no-finish-check-user-data"), null, false);
    await runCauseEffect(current.service.initialize());
    const agent = await createAgent("Unchecked");
    const first = await send(agent.id, `Run the job. ${openJobWait(agent.id)}`);
    assert.equal(await settled(first), "completed");
    const mark = loggedTurns().length;
    const id = await send(
      agent.id,
      `Fix the parser. ${plan(
        { steps: [], commands: ["read parser"], answer: "I found the bug. Next, I'll fix the parser." },
        { steps: [], commands: ["fix parser"], answer: "The parser is fixed." },
      )}`,
    );
    assert.equal(await settled(id), "completed");
    assert.deepEqual(
      turnsSince(mark)
        .slice(0, 2)
        .map((turn) => turn.note),
      [false, true],
      "The request continues on its next step as before.",
    );
    assert.equal(current.service.listWaits(agent.id).waits.length, 1, "The wait stays open.");
    const waiter = await createAgent("Uncheckedwaiter");
    const waitMark = loggedTurns().length;
    const work = plan(waitsWithOpenWork(waiter.id), NOTES_WRITTEN);
    const waits = await send(waiter.id, `Start the export and write the notes. ${work}`);
    assert.equal(await settled(waits), "completed");
    assert.deepEqual(
      turnsSince(waitMark).map((turn) => turn.note),
      [false],
      "The request that opened the wait stays stopped with no finish check.",
    );
    return { turns: turnsSince(mark).length };
  });

  for (const handover of ["text", "reply", "failure", "failed report", "two helpers"] as const)
    await check(`a request that a teammate passes on waits and gets its result: ${handover}`, async () => {
      const name = handover.replace(" ", "");
      const lead = await createAgent(`Passlead${name}`);
      const middle = await createAgent(`Passmiddle${name}`);
      const helpers = [await createAgent(`Passone${name}`), await createAgent(`Passtwo${name}`)];
      const releases = helpers.map((_, index) => join(root, `passed-on-${name}-${index}`));
      const count = handover === "two helpers" ? 2 : 1;
      const asks = helpers.slice(0, count).map((helper, index) => ({
        tool: "send_message",
        arguments: {
          recipientAgentIds: [helper.id],
          text: plan({
            steps: [],
            answer: `Built. ${plan({
              steps: [],
              answer: `Part ${index + 1} is ready.`,
              ...(handover === "failed report" ? { cutOff: "The model is broken." } : {}),
            })}`,
            holdUntil: releases[index] ?? "",
            ...(handover === "failure" ? { cutOff: "The model is broken." } : {}),
          }),
        },
      }));
      const reply = {
        tool: "send_message",
        arguments: {
          recipientAgentIds: ["$REQUESTER"],
          text: "I gave it to a specialist.",
          replyToMessageId: "$REQUEST",
          expectsReply: false,
        },
      };
      const work = plan({
        steps: [],
        answer: "A specialist has it.",
        calls: handover === "reply" ? [...asks, reply] : asks,
      });
      const asked = await send(
        lead.id,
        `Get the build ${name}. ${plan({
          steps: [],
          answer: "I asked for it.",
          calls: [{ tool: "send_message", arguments: { recipientAgentIds: [middle.id], text: work } }],
        })}`,
      );
      assert.equal(await settled(asked), "completed");
      const incoming = () =>
        chatMessages(lead.id).filter((message) => message.exchange?.direction === "incoming" && message.text !== "");
      await waitFor("the note of the teammate", () => incoming().length === 1);
      await waitFor("the lead to read the note", () =>
        current.service.listQueue(lead.id).deliveries.every(({ status }) => ended(status)),
      );
      const mark = loggedTurns().length;
      const status = await send(
        lead.id,
        `Is ${name} ready? ${verdicts({ verdict: "waiting" })} ${plan({
          steps: [],
          commands: ["ls builds"],
          answer: "The specialist still works on it.",
        })}`,
      );
      assert.equal(await settled(status), "completed");
      assert.equal(turnsSince(mark).filter((turn) => turn.note).length, 0, "The lead does not continue.");
      assert.ok(loggedChecks().at(-1)?.text.includes("they still work on them"), "The check knows about the wait.");
      assert.equal(current.mailbox.awaitsTeammate(lead.id, null, null), true, "The request is still open.");
      if (count === 2) {
        await writeFile(releases[0] ?? "", "");
        await waitFor("the first part", () => chatMessages(middle.id).some(({ text }) => text === "Part 1 is ready."));
        assert.equal(incoming().length, 1, "The lead gets no result while the second helper works.");
      }
      await writeFile(releases[count - 1] ?? "", "");
      const result = await waitFor("the result", () => incoming()[1]);
      const expected = {
        text: "Part 1 is ready.",
        reply: "Part 1 is ready.",
        failure: "Done.",
        "failed report": "Status: partial",
        "two helpers": "Part 1 is ready.\n\nPart 2 is ready.",
      };
      assert.equal(handover === "failed report" ? result.text.split("\n")[0] : result.text, expected[handover]);
      await waitFor("the lead to read the result", () =>
        current.service.listQueue(lead.id).deliveries.every(({ status }) => ended(status)),
      );
      await waitFor("the end of the wait", () => !current.mailbox.awaitsTeammate(lead.id, null, null));
      return { result: result.text };
    });

  await check("a teammate that sends the result itself ends the wait before its turn ends", async () => {
    const lead = await createAgent("Ownlead");
    const middle = await createAgent("Ownmiddle");
    const helper = await createAgent("Ownhelper");
    const release = join(root, "own-result-turn");
    const message = (to: string, text: string, expectsReply = true) => ({
      tool: "send_message",
      arguments: { recipientAgentIds: [to], text, expectsReply },
    });
    const report = plan({
      steps: [],
      answer: "I sent it.",
      calls: [message(lead.id, "The build is ready.", false)],
      holdUntil: release,
    });
    const work = plan({
      steps: [],
      answer: "The helper has it.",
      calls: [message(helper.id, plan({ steps: [], answer: `Built. ${report}` }))],
    });
    const asked = await send(
      lead.id,
      `Get the own build. ${plan({ steps: [], answer: "I asked for it.", calls: [message(middle.id, work)] })}`,
    );
    assert.equal(await settled(asked), "completed");
    await waitFor("the result", () => chatMessages(lead.id).some(({ text }) => text === "The build is ready."));
    assert.ok(
      current.service.listQueue(middle.id).deliveries.some(({ status }) => status === "running"),
      "The turn of the teammate still runs.",
    );
    assert.equal(current.mailbox.awaitsTeammate(lead.id, null, null), false, "The lead waits for nothing more.");
    await writeFile(release, "");
    await waitFor("the end of the teammate", () =>
      current.service.listQueue(middle.id).deliveries.every(({ status }) => ended(status)),
    );
    const results = chatMessages(lead.id).filter(({ exchange, text }) => exchange?.direction === "incoming" && text);
    assert.equal(results.at(-1)?.text, "The build is ready.", "The lead gets the result one time.");
    return { results: results.length };
  });

  await check("a person's message does not join the turn that reads a passed-on answer", async () => {
    const lead = await createAgent("Privatelead");
    const middle = await createAgent("Privatemiddle");
    const helper = await createAgent("Privatehelper");
    const release = join(root, "private-turn");
    const ask = (to: string, text: string) => ({
      tool: "send_message",
      arguments: { recipientAgentIds: [to], text },
    });
    const reads = plan({ steps: [], answer: "The part is ready.", takesSteer: true, holdUntil: release });
    const work = plan({
      steps: [],
      answer: "The helper has it.",
      calls: [ask(helper.id, plan({ steps: [], answer: `Built. ${reads}` }))],
    });
    await settled(
      await send(
        lead.id,
        `Get the private build. ${plan({ steps: [], answer: "I asked for it.", calls: [ask(middle.id, work)] })}`,
      ),
    );
    await waitFor("the turn that reads the answer", () =>
      current.service
        .listQueue(middle.id)
        .deliveries.some(({ status, text }) => status === "running" && text.startsWith("Built.")),
    );
    const question = await send(middle.id, `My own question. ${plan({ steps: [], answer: "A private answer." })}`);
    await waitFor("the message to stay in the queue", () => {
      const delivery = current.mailbox.getDelivery(question)?.delivery;
      return delivery?.status === "queued" && delivery.steerFallback !== undefined;
    });
    const { deliveries } = current.service.listQueue(middle.id);
    const activeTurnId = deliveries.find(({ status }) => status === "running")?.turnId;
    assert.equal(queueWaitCause(deliveries, activeTurnId), "agent", "The app says why the message waits.");
    await writeFile(release, "");
    assert.equal(await settled(question), "completed");
    await waitFor("the result", () => chatMessages(lead.id).some(({ text }) => text === "The part is ready."));
    assert.ok(
      chatMessages(middle.id).some(({ text }) => text === "A private answer."),
      "The person gets the answer in the chat of the teammate.",
    );
    assert.ok(
      !chatMessages(lead.id).some(({ author, text }) => author !== "user" && text.includes("A private answer.")),
      "The answer for the person does not go to the lead.",
    );
    return { steerFallback: current.mailbox.getDelivery(question)?.delivery.steerFallback ?? null };
  });

  for (const ending of ["stop", "cancel", "failed report", "failed start"] as const)
    await check(`the finished part of a passed-on request is not lost: ${ending}`, async () => {
      const name = ending.replace(" ", "");
      const lead = await createAgent(`Partlead${name}`);
      const middle = await createAgent(`Partmiddle${name}`);
      const helpers = [await createAgent(`Partone${name}`), await createAgent(`Parttwo${name}`)] as const;
      const release = join(root, `part-${name}`);
      const ask = (to: string, text: string) => ({
        tool: "send_message",
        arguments: { recipientAgentIds: [to], text },
      });
      const busy =
        ending === "cancel" || ending === "failed start"
          ? await send(helpers[1].id, `Other work. ${plan({ steps: [], answer: "Other done.", holdUntil: release })}`)
          : null;
      const lastReport = plan({ steps: [], answer: "Part 2 is ready.", cutOff: "The model is broken." });
      const work = plan({
        steps: [],
        answer: "Two helpers have it.",
        calls: [
          ask(helpers[0].id, plan({ steps: [], answer: `Built. ${plan({ steps: [], answer: "Part 1 is ready." })}` })),
          ask(
            helpers[1].id,
            plan({
              steps: [],
              answer: `Built. ${lastReport}`,
              holdUntil: release,
              ...(ending === "failed start" ? { refusesStart: true } : {}),
            }),
          ),
        ],
      });
      await settled(
        await send(
          lead.id,
          `Get both parts ${name}. ${plan({ steps: [], answer: "I asked for it.", calls: [ask(middle.id, work)] })}`,
        ),
      );
      await waitFor("the first part", () => chatMessages(middle.id).some(({ text }) => text === "Part 1 is ready."));
      const gets = (text: string) => chatMessages(lead.id).filter((message) => message.text.startsWith(text)).length;
      const asked = await waitFor("the request to the second helper", () =>
        current.service
          .listQueue(helpers[1].id)
          .deliveries.find(
            ({ sender, status, turnId }) =>
              sender.kind === "agent" && (busy ? status === "queued" : status === "running" && turnId),
          ),
      );
      await waitFor("the teammate to read the first part", () =>
        current.service.listQueue(middle.id).deliveries.every(({ status }) => ended(status)),
      );
      assert.equal(gets("Part 1 is ready."), 0, "The lead gets no part while the second helper works.");
      if (ending === "stop") await runCauseEffect(current.service.interrupt(helpers[1].id, asked.turnId ?? ""));
      else if (ending === "cancel") await runCauseEffect(current.service.cancelQueuedMessage(helpers[1].id, asked.id));
      else await writeFile(release, "");
      await waitFor("the first part at the lead", () => gets("Part 1 is ready.") === 1);
      if (ending === "failed report") await waitFor("the note", () => gets("Status: partial") === 1);
      await waitFor("the end of the wait", () => !current.mailbox.awaitsTeammate(lead.id, null, null));
      if (busy) {
        await writeFile(release, "");
        await settled(busy);
      }
      await waitFor("the end of all work", () =>
        [lead.id, middle.id, helpers[1].id].every((id) =>
          current.service.listQueue(id).deliveries.every(({ status }) => ended(status)),
        ),
      );
      const received = chatMessages(lead.id).filter(({ exchange, text }) => exchange?.direction === "incoming" && text);
      assert.equal(received.length, ending === "failed report" ? 3 : 2, "The lead gets the part one time.");
      return { parts: gets("Part 1 is ready."), notes: gets("Status: partial") };
    });

  for (const [ending, last, status] of [
    ["no text", { steps: [], noAnswer: true }, "Status: nothing to add"],
    ["only steps", { steps: [], noAnswer: true, commands: ["ls"] }, "Status: nothing to add"],
    ["a failure", { steps: [], cutOff: "The model is broken." }, "Status: partial"],
  ] satisfies [string, FakeTurn, string][])
    await check(`a finished result is not called blocked when the later turn ends with ${ending}`, async () => {
      const name = ending.replaceAll(" ", "");
      const lead = await createAgent(`Donelead${name}`);
      const middle = await createAgent(`Donemiddle${name}`);
      const helper = await createAgent(`Donehelper${name}`);
      const ask = (to: string, text: string) => ({
        tool: "send_message",
        arguments: { recipientAgentIds: [to], text },
      });
      const work = plan({
        steps: [],
        answer: "The build is ready.",
        calls: [ask(helper.id, plan({ steps: [], answer: `Clean. ${plan(last)}` }))],
      });
      await settled(
        await send(
          lead.id,
          `Get the finished build ${name}. ${plan({ steps: [], answer: "I asked for it.", calls: [ask(middle.id, work)] })}`,
        ),
      );
      const received = () =>
        chatMessages(lead.id).filter(({ exchange, text }) => exchange?.direction === "incoming" && text);
      await waitFor("the note", () => received().length === 2);
      assert.deepEqual(
        received().map(({ text }) => text.split("\n")[0]),
        ["The build is ready.", status],
      );
      await waitFor("the end of the wait", () => !current.mailbox.awaitsTeammate(lead.id, null, null));
      await waitFor("the lead to read the note", () =>
        current.service.listQueue(lead.id).deliveries.every((delivery) => ended(delivery.status)),
      );
      return { note: status };
    });

  for (const source of [
    "the same teammate",
    "another teammate",
    "another teammate after a reorder",
    "another teammate before a retry",
    "a teammate that keeps failing",
  ] as const)
    await check(`a late answer from ${source} is passed on once and starts no endless results (#43915)`, async () => {
      const name = {
        "the same teammate": "same",
        "another teammate": "another",
        "another teammate after a reorder": "reorder",
        "another teammate before a retry": "retry",
        "a teammate that keeps failing": "failing",
      }[source];
      const fails = name === "failing";
      const lead = await createAgent(`Cyclelead${name}`);
      const first = await createAgent(`Cyclefirst${name}`);
      const second = await createAgent(`Cyclesecond${name}`);
      const helper = await createAgent(`Cyclehelper${name}`);
      const agentIds = [lead.id, first.id, second.id, helper.id];
      const [joinedRelease = "", dataRelease = "", readRelease = "", busyRelease = "", lateRelease = ""] = [
        "joined",
        "data",
        "read",
        "busy",
        "late",
      ].map((part) => join(root, `cycle-${name}-${part}`));
      const question = "Which format?";
      const partial = `The data is ready. ${plan({ steps: [], holdUntil: readRelease, ...(fails ? { cutOff: "The model is broken.", keepsFailing: true } : { answer: name === "retry" ? `Thanks. ${plan({ steps: [], failsOnce: true })}` : "Thanks." }) })}`;
      const data = plan({
        steps: [],
        answer: `Collected. ${plan({ steps: [], answer: partial })}`,
        holdUntil: dataRelease,
      });
      const work = plan({
        steps: [],
        answer: "I asked.",
        calls: [messageTo(first.id, question), messageTo(helper.id, data)],
      });
      const joined = plan({
        steps: [],
        answer: "The export has started.",
        calls: [messageTo(second.id, work)],
        takesSteer: true,
        holdUntil: joinedRelease,
      });
      const mark = loggedTurns().length;
      await send(
        lead.id,
        `Get the export. ${plan({ steps: [], answer: "I asked for it.", calls: [messageTo(first.id, joined)] })}`,
      );
      const queued = (agentId: string, start: string) =>
        waitFor(`the message "${start}"`, () =>
          current.service.listQueue(agentId).deliveries.find(({ text }) => text.startsWith(start)),
        );
      const asked = await queued(first.id, question);
      const turnId = current.service.listQueue(first.id).deliveries.find(({ status }) => status === "running")?.turnId;
      assert.ok(turnId, "The turn that the question joins runs.");
      await runCauseEffect(
        current.service.steerQueuedMessage({ agentId: first.id, deliveryId: asked.id, expectedTurnId: turnId }),
      );
      await writeFile(joinedRelease, "");
      await waitFor("the end of the joined turn", () => turnEvent("turn-completed", turnId));
      await writeFile(dataRelease, "");
      await queued(first.id, "The data is ready.");
      const busy = await send(second.id, `Other work. ${plan({ steps: [], answer: "Busy.", holdUntil: busyRelease })}`);
      await waitFor("the other work", () => current.mailbox.getDelivery(busy)?.delivery.status === "running");
      const readPartial = async () => {
        await writeFile(readRelease, "");
        await queued(second.id, fails ? "Status: " : "Thanks.");
      };
      const answerLate = async () => {
        const [sender, messageId] =
          name !== "same" && name !== "failing"
            ? [helper, (await queued(helper.id, data)).messageId]
            : [first, asked.messageId];
        const call = {
          tool: "send_message",
          arguments: {
            recipientAgentIds: [second.id],
            text: `The format is PNG. ${plan({
              steps: [],
              answer: `The PNG export is ready. ${plan({ steps: [], answer: "The colors are wrong." })}`,
              ...(name === "retry" ? { holdUntil: lateRelease } : {}),
            })}`,
            replyToMessageId: messageId,
            expectsReply: false,
          },
        };
        await send(sender.id, `Answer now. ${plan({ steps: [], answer: "I answered.", calls: [call] })}`);
        await queued(second.id, "The format is PNG.");
      };
      if (name === "another") await answerLate();
      await readPartial();
      if (name !== "another") await answerLate();
      if (name === "reorder") {
        const waiting = current.service.listQueue(second.id).deliveries.filter(({ status }) => status === "queued");
        const deliveryIds = waiting.map(({ id }) => id).reverse();
        assert.equal(deliveryIds.length, 2, "Both answers wait.");
        await runCauseEffect(current.service.reorderQueue({ agentId: second.id, deliveryIds }));
      }
      await writeFile(busyRelease, "");
      if (name === "retry") {
        const secondDelivery = (start: string, status: string) =>
          waitFor(`the ${status} message "${start}"`, () =>
            current.service
              .listQueue(second.id)
              .deliveries.find((delivery) => delivery.text.startsWith(start) && delivery.status === status),
          );
        const failed = await secondDelivery("Thanks.", "failed");
        await secondDelivery("The format is PNG.", "running");
        assert.ok(failed.turnId, "The failed turn has an ID.");
        await runCauseEffect(current.service.retryTurn({ agentId: second.id, turnId: failed.turnId }));
        await secondDelivery("Thanks.", "queued");
        await writeFile(lateRelease, "");
      }
      const turns = () => turnsSince(mark).length;
      let seen = -1;
      await waitFor("the end of the automatic results", () => {
        assert.ok(turns() < 40, `The agents send each other results without end: ${turns()} turns.`);
        const quiet = queuesEnded(...agentIds) && seen === turns();
        seen = turns();
        return quiet;
      });
      const gets = (agentId: string, part: string) =>
        chatMessages(agentId).filter(
          ({ exchange, text }) => exchange?.direction === "incoming" && text.split("<<PLAN")[0]?.includes(part),
        ).length;
      assert.equal(gets(first.id, "The data is ready."), 1, "The first result comes one time.");
      assert.equal(gets(first.id, "The PNG export is ready."), 1, "The late result comes one time.");
      assert.equal(gets(second.id, "The colors are wrong."), 1, "The answer to the late result comes one time.");
      return { turns: turns() };
    });

  await check("a request that starts again after an answer keeps the text of that answer (#43915)", async () => {
    const dataPath = join(root, "resumed-request");
    const { database, store, mailbox } = openService(dataPath);
    try {
      await runCauseEffect(store.initialize());
      await runCauseEffect(mailbox.initialize());
      const [lead, second, first, helper] = ["lead", "second", "first", "helper"].map((name) => `agent-${name}`);
      assert.ok(lead && second && first && helper);
      const enqueue = async (from: string, to: string, key: string, replyToMessageId: string | null = null) => {
        const receipt = await runCauseEffect(
          mailbox.enqueue({
            sender: { kind: "agent", agentId: from },
            recipientAgentIds: [to],
            text: key,
            replyToMessageId,
            expectsReply: replyToMessageId === null,
            idempotencyKey: key,
          }),
        );
        const delivery = mailbox.getDelivery(receipt.deliveries[0]?.id ?? "")?.delivery;
        assert.ok(delivery, "The message has a delivery.");
        return delivery;
      };
      const start = async (deliveryId: string, turnId: string, second: number) => {
        await runCauseEffect(mailbox.markStarting(deliveryId));
        await runCauseEffect(mailbox.markRunning(deliveryId, turnId, `2026-01-01T10:00:0${second}.000Z`));
      };
      const read = async (deliveryId: string, turnId: string, second: number) => {
        await start(deliveryId, turnId, second);
        await runCauseEffect(mailbox.markTerminal(deliveryId, "completed"));
      };
      const request = await enqueue(lead, second, "send:lead-turn:1");
      await start(request.id, "request-turn", 1);
      const toFirst = await enqueue(second, first, "send:request-turn:1");
      const toHelper = await enqueue(second, helper, "send:request-turn:2");
      await runCauseEffect(mailbox.markTerminal(request.id, "completed"));
      await read(toFirst.id, "first-turn", 2);
      const answer = await enqueue(first, second, `auto-result:first-turn:${toFirst.messageId}`, toFirst.messageId);
      await read(answer.id, "answer-turn", 3);
      const resume = { turnId: "request-turn", workSteps: "", previousTurnIds: ["request-turn"] };
      await runCauseEffect(mailbox.requeueRefused(request.id, resume, true));
      await read(request.id, "resumed-turn", 4);
      await read(toHelper.id, "helper-turn", 5);
      const last = await enqueue(helper, second, `auto-result:helper-turn:${toHelper.messageId}`, toHelper.messageId);
      await read(last.id, "last-turn", 6);
      const [result] = mailbox.handedOnResults(second, [last.messageId]);
      assert.deepEqual(result?.heldTurnIds, ["answer-turn", "last-turn"], "The result has both answers.");
      return { heldTurnIds: result.heldTurnIds };
    } finally {
      database.close();
    }
  });

  const setAutoContinue = (agentId: string, autoContinue: boolean) =>
    runCauseEffect(current.service.updateAgent({ agentId, autoContinue }));

  await check("an agent with automatic continuation off stops after its reply, also after a restart", async () => {
    const agent = await createAgent("Stopper");
    await setAutoContinue(agent.id, false);
    const copy = await runCauseEffect(current.service.duplicateAgent(agent.id));
    assert.equal(copy.autoContinue, false, "A copy of the agent keeps the choice.");
    const unfinished = `Rename the files. ${verdicts({ verdict: "continue", missing: "Rename b.ts." })} ${plan(
      { steps: [], commands: ["mv a.ts c.ts"], answer: "I renamed a.ts." },
      { steps: [], commands: ["mv b.ts d.ts"], answer: "I renamed b.ts too." },
    )}`;
    const requests = {
      "open plan steps": `Build it. ${plan(...BUILD_TURNS)}`,
      "a named next step": `Fix the bug. ${plan(
        { steps: [], answer: "I found the cause in the parser. Let me fix it in src/parser.ts." },
        { steps: [], answer: "The fix is in." },
      )}`,
      "a finish check": unfinished,
    };
    const turnNotes: Record<string, boolean[]> = {};
    for (const restarted of [false, true]) {
      if (restarted) {
        await runCauseEffect(current.service.stop());
        current.database.close();
        current = openService();
        await runCauseEffect(current.service.initialize());
      }
      for (const [name, request] of Object.entries(requests)) {
        const mark = loggedTurns().length;
        const checks = loggedChecks().length;
        assert.equal(await settled(await send(agent.id, request)), "completed");
        const notes = turnsSince(mark).map((turn) => turn.note);
        turnNotes[restarted ? `${name}, after a restart` : name] = notes;
        assert.deepEqual(notes, [false], `${name}: no second turn runs.`);
        assert.equal(loggedChecks().length, checks, `${name}: no finish check runs.`);
      }
    }
    assert.equal(continuationLines(agent.id).length, 0, "No continuation line shows.");
    assert.equal(stopLines(agent.id).length, 0, "No stop line shows.");
    await setAutoContinue(agent.id, true);
    const mark = loggedTurns().length;
    assert.equal(await settled(await send(agent.id, unfinished)), "completed");
    turnNotes["turned on again"] = turnsSince(mark).map((turn) => turn.note);
    assert.deepEqual(turnNotes["turned on again"], [false, true], "The agent continues again.");
    return turnNotes;
  });

  await check("an agent with automatic continuation off still goes on after a lost connection", async () => {
    const agent = await createAgent("Recoverer");
    await setAutoContinue(agent.id, false);
    const mark = loggedTurns().length;
    const id = await send(
      agent.id,
      `Explain it. ${plan({ steps: [], cutOff: STREAM_DROPPED }, { steps: [], answer: "The complete answer." })}`,
    );
    assert.equal(await settled(id), "completed");
    assert.deepEqual(
      turnsSince(mark).map((turn) => turn.note),
      [false, true],
      "One recovery turn runs.",
    );
    assert.ok(chatMessages(agent.id).some((message) => message.text === "The complete answer."));
    return { turns: 2 };
  });

  await check("a routine run of an agent with automatic continuation off ends after one turn", async () => {
    const run = await runRoutine(
      "Oneturn",
      `Report the prices. ${verdicts(sendsNext("price"))} ${plan(collected, { steps: [], answer: "Unused." })}`,
      async (agent) => {
        await setAutoContinue(agent.id, false);
      },
    );
    assert.deepEqual(
      run.turns.map((turn) => turn.note),
      [false],
    );
    assert.deepEqual(run.chat, ["I collected the prices."], "The first answer is the report.");
    return { turns: run.turns.length, report: run.chat };
  });

  await check(
    "a provider stop after a result with no link does not tell the lead that no answer came (#45200)",
    async () => {
      const sends = (text: string, replyToMessageId?: string) => ({
        tool: "send_message",
        arguments: {
          recipientAgentIds: ["$REQUESTER"],
          text,
          expectsReply: false,
          ...(replyToMessageId ? { replyToMessageId } : {}),
        },
      });
      const never = join(root, "never-released");
      const unlinked = await delegate("Unlinked", [{ steps: [], calls: [sends(DELEGATED_RESULT)], holdUntil: never }]);
      const linked = await delegate("Linked", [
        { steps: [], calls: [sends(DELEGATED_RESULT, "$REQUEST")], holdUntil: never },
      ]);
      const silent = await delegate("Silent", [{ steps: [], holdUntil: never }]);
      const runs = ({ worker }: typeof silent) =>
        current.service.listQueue(worker.id).deliveries.some(({ status }) => status === "running");
      await waitFor(
        "both results and three open turns",
        () => unlinked.toLead().length === 1 && linked.toLead().length === 1 && [unlinked, linked, silent].every(runs),
      );
      const providerPid = Number(unlinked.turnsOfWorker()[0]?.turnId.split("-")[1]);
      assert.ok(providerPid > 0, "The turn names the provider process.");
      process.kill(providerPid, "SIGKILL");
      await waitFor("both notes", () => unlinked.toLead().length === 2 && silent.toLead().length === 1);
      await Promise.all([unlinked, linked, silent].map(({ idle }) => idle()));
      const [result, note = ""] = unlinked.toLead();
      assert.equal(result, DELEGATED_RESULT);
      assert.match(note, /^Status: partial\n.*sent you a message in the same turn/u);
      assert.doesNotMatch(note, /before the teammate answered/u);
      assert.deepEqual(linked.toLead(), [DELEGATED_RESULT], "A linked result gets no note.");
      assert.match(silent.toLead()[0] ?? "", /^Status: blocked\n.*before the teammate answered/u);
      return { note };
    },
  );
  for (const finishCheck of [true, false])
    await check(
      `an open plan waits at a question above a list when the finish check is ${finishCheck ? "not clear" : "off"}`,
      async () => {
        const dataPath = join(root, finishCheck ? "options-checked" : "options-unchecked");
        const restart = async () => {
          await runCauseEffect(current.service.stop());
          current.database.close();
          current = openService(dataPath, null, finishCheck);
          await runCauseEffect(current.service.initialize());
        };
        await restart();
        const agent = await createAgent(finishCheck ? "Optionschecked" : "Optionsunchecked");
        const asks = "Can I apply the migration?\n\n- Only the test table: 40 rows\n- All tables: 9000 rows";
        const goesOn = "Shall I continue?\n\n- Apply the migration\n- Verify the rows";
        const unclear: Verdict[] = finishCheck
          ? [{ verdict: "done", waitsForUser: false }, "I cannot tell."]
          : [{ verdict: "done" }];
        const cases: { name: string; answer: string; verdict: Verdict; waits: boolean; idle?: boolean }[] = [
          ...unclear.map((verdict, index) => ({ name: `asks ${index}`, answer: asks, verdict, waits: true })),
          ...unclear.map((verdict, index) => ({
            name: `asks again ${index}`,
            answer: asks,
            verdict,
            waits: true,
            idle: true,
          })),
          { name: "asks to go on", answer: goesOn, verdict: { verdict: "done" }, waits: false },
          { name: "no question", answer: asks.replace("?", "."), verdict: { verdict: "done" }, waits: false },
          ...[
            ["text after the question", "It takes 5 minutes. Here are the options:"],
            ["options that start with no", "Non-destructive options:"],
            ["yes and no as options", "(yes, no)"],
            ["answered second question", "Is it reversible? Yes. Options:"],
          ].map(([name = "", text = ""]) => ({
            name,
            answer: asks.replace("?", `? ${text}`),
            verdict: { verdict: "done" as const, waitsForUser: false },
            waits: true,
          })),
          ...[
            ["address with a query", "Fetched https://api.example.com/items?page=1:"],
            ["optional field in code", "I made `name?: string` optional in:"],
            ["condition in code", "I replaced `a ? b : c` in:"],
            ["code block", "The new line:\n\n```ts\nconst rows = test ? 40 : 9000;\n```"],
            ["answered question", "Did the tests pass? Yes. Next steps:"],
            ["answer with a second no", "Did the tests pass? Yes, no errors. Next steps:"],
            ["asks to go on, then text", "Shall I continue? Remaining steps:"],
          ].map(([name = "", line = ""]) => ({
            name,
            answer: `${line}\n\n- The test table\n- All tables`,
            verdict: { verdict: "done" as const, waitsForUser: false },
            waits: false,
          })),
          { name: "text below", answer: `${asks}\n\nStep 1 is ready.`, verdict: { verdict: "done" }, waits: false },
          ...(finishCheck
            ? [{ name: "continue", answer: asks, verdict: { verdict: "continue" as const }, waits: false }]
            : []),
        ];
        for (const { name, answer, verdict, waits, idle } of cases) {
          const mark = loggedTurns().length;
          const lines = continuationLines(agent.id).length;
          const key = `${name}, ${finishCheck}`;
          const steps = (second: StepStatus, third: StepStatus): FakeTurn["steps"] => [
            [`Prepare: ${key}`, "completed"],
            [`Apply: ${key}`, second],
            [`Verify: ${key}`, third],
          ];
          const answered = typeof verdict === "string" ? `${verdict} ${key}` : { ...verdict, missing: key };
          const first: Verdict[] = idle ? [{ verdict: "continue", missing: `Go on: ${key}` }] : [];
          const id = await send(
            agent.id,
            `Migrate: ${key}. ${verdicts(...first, answered)} ${plan(
              ...(idle ? [{ steps: steps("pending", "pending"), commands: [key], answer: "Step 1 is ready." }] : []),
              { steps: steps("pending", "pending"), answer },
              ...(waits ? [] : [{ steps: steps("completed", "completed"), answer: "The migration is verified." }]),
            )}`,
          );
          assert.equal(await settled(id), "completed");
          const notes = idle ? [false, true] : [false];
          assert.deepEqual(
            turnsSince(mark).map((turn) => turn.note),
            waits ? notes : [...notes, true],
            `${key}: the turns.`,
          );
          assert.equal(continuationLines(agent.id).length - lines, waits ? notes.length - 1 : 1, `${key}: the lines.`);
          assert.equal(stopLines(agent.id).length, 0, `${key}: no stop line shows.`);
          if (!waits) continue;
          if (name === "asks 0") await restart();
          const replied = loggedTurns().length;
          const reply = await send(
            agent.id,
            `Only the test table: ${key}. ${verdicts({ verdict: "done", missing: `replied ${key}` })} ${plan(
              { steps: steps("completed", "pending"), answer: "The migration is applied." },
              { steps: steps("completed", "completed"), answer: "The migration is verified." },
            )}`,
          );
          assert.equal(await settled(reply), "completed");
          assert.deepEqual(
            turnsSince(replied).map((turn) => turn.note),
            [false, true],
            `${key}: the later step goes on after the answer.`,
          );
        }
        return { cases: cases.map(({ name, waits }) => ({ name, waits })) };
      },
    );

  await check("the finish check gets the text of a card that the user read, without typed answers", async () => {
    await runCauseEffect(current.service.stop());
    current.database.close();
    current = openService(join(root, "draft-card-user-data"));
    await runCauseEffect(current.service.initialize());
    const agent = await createAgent("DraftCard");
    const release = join(root, "draft-card-release");
    const typed = "Typed answer 45249";
    const draft = `Hello, we accept January 4. ${"Please confirm the time. ".repeat(100)}Kind regards`;
    const confirm = (title: string, preview: string): UiBlockSpec => ({
      type: "confirm",
      title,
      preview,
      actions: [
        { id: "send", label: "Send" },
        { id: "keep", label: "Keep draft" },
      ],
    });
    const menu: UiBlockSpec = {
      type: "confirm",
      title: "Book the delivery?",
      fields: [{ select: "day", label: "Day", options: ["Monday", "Friday"] }],
      actions: [{ id: "book", label: "Book" }],
    };
    const questions = [
      { id: "tone", header: "Tone", question: "Which tone fits the note?" },
      { id: "length", header: "Length", question: "How long is it?" },
    ];
    const skippedQuestions = [{ id: "color", header: "Color", question: "Which color fits?" }];
    const secretQuestions = [{ id: "pin", header: "PIN", question: "Which private PIN opens it?", isSecret: true }];
    const id = await send(
      agent.id,
      `Prepare the supplier reply. ${plan({
        steps: [],
        calls: [
          { tool: "ask_ui", arguments: { block: confirm("Keep the first reply?", `First draft. ${ROUTINE_TOKEN}`) } },
          { tool: "ask_user", arguments: { questions } },
          { tool: "ask_user", arguments: { questions: secretQuestions } },
          { tool: "ask_ui", arguments: { block: menu } },
          { tool: "ask_user", arguments: { questions: skippedQuestions } },
          { tool: "ask_ui", arguments: { block: confirm("Send this reply?", draft) } },
        ],
        takesSteer: true,
        holdUntil: release,
        commands: ["read mail"],
        answer: "You take over. I sent nothing.",
      })}`,
    );
    const prompt = () =>
      waitFor("the card", () => current.service.pendingPrompts().find((pending) => pending.agentId === agent.id));
    const replies: Record<string, string[]>[] = [
      { action: ["Keep draft"] },
      { tone: [typed], length: [] },
      { pin: ["4711-45249"] },
      {},
      { color: [] },
    ];
    for (const answers of replies) {
      const { requestId } = await prompt();
      await runCauseEffect(current.service.respondToPrompt({ requestId, answers }));
    }
    await prompt();
    const takeover = await send(agent.id, "I will write to them myself.");
    await waitFor("the message to join the turn", () =>
      loggedEntries<{ method: string; text: string }>("steer").some((entry) =>
        entry.text.includes("write to them myself"),
      ),
    );
    await writeFile(release, "");
    assert.equal(await settled(id), "completed");
    assert.equal(await settled(takeover), "completed");
    const ran = loggedChecks().filter((entry) => entry.text.includes("Prepare the supplier reply."));
    assert.equal(ran.length, 1);
    const text = ran[0]?.text ?? "";
    const shown = [...text.matchAll(/<shown-message>\n([\s\S]*?)\n<\/shown-message>/g)].map((match) => match[1]);
    assert.equal(shown.length, 5);
    const buttons = 'Card with the buttons "Send", "Keep draft".';
    assert.ok(
      shown[0]?.startsWith(`${buttons} The user answered it: "Keep draft".\n\nKeep the first reply?\n\nFirst draft.`),
      shown[0],
    );
    assert.ok(!text.includes(ROUTINE_TOKEN), "The check gets no key from a card.");
    assert.deepEqual(shown.slice(1), [
      'Question to the user. The user answered a part of it and skipped "Length".\n\nWhich tone fits the note?\n\nHow long is it?',
      'Card with the buttons "Book". The user closed it without an answer.\n\nBook the delivery?\n\nDay (options): Monday, Friday',
      "Question to the user. The user closed it without an answer.\n\nWhich color fits?",
      `${buttons} The user closed it with a new message.\n\nSend this reply?\n\n${draft}`,
    ]);
    const skipped = /<skipped-forms>\n([\s\S]*?)\n<\/skipped-forms>/.exec(text)?.[1];
    assert.equal(
      skipped,
      '- question "Length"\n- card "Book the delivery?"\n- question "Color"',
      "Only what the user skipped is dismissed.",
    );
    const answered = /<completed-forms>[\s\S]*<\/completed-forms>/.exec(text)?.[0] ?? "";
    assert.ok(!shown.join().includes(typed) && !answered.includes(typed), "The check gets no typed answer.");
    await runCauseEffect(current.service.deleteAgent(agent.id));
    return { shown: shown.length };
  });

  report.passed = true;
} catch (error) {
  report.error = error instanceof Error ? (error.stack ?? error.message) : String(error);
  process.exitCode = 1;
} finally {
  await runCauseEffect(current.service.stop()).catch(() => {});
  report.checkedAt = new Date().toISOString();
  current.database.close();
  mkdirSync(OUT, { recursive: true });
  writeFileSync(reportFile, `${JSON.stringify(report, null, 2)}\n`);
  await rm(root, { recursive: true, force: true });
  for (const entry of report.checks) process.stdout.write(`PASS ${entry.name}\n`);
  process.stdout.write(`${report.passed ? "PASS" : "FAIL"} ${reportFile}\n`);
  if (report.error) process.stdout.write(`${report.error}\n`);
}
