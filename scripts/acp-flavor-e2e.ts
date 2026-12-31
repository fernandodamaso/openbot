import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import {
  AGENT_PROVIDERS,
  type AgentModelOption,
  CONVERSATION_PLAN_ITEM_TYPE,
  type ConversationMessage,
  PLAN_CONTINUATION_ITEM_TYPE,
  TURN_FAILURE_NOTICE_ITEM_TYPE,
} from "@openbot/contracts/ipc";
import { sourceText } from "@openbot/i18n/source";
import { projectChatMessages } from "../apps/mobile/src/features/chat/model/chat-messages";
import { AcpAgentClient } from "../src/backend/acp-client";
import {
  type AcpFlavor,
  COPILOT_ACP_FLAVOR,
  CURSOR_ACP_FLAVOR,
  customAgentFlavor,
  HERMES_ACP_FLAVOR,
} from "../src/backend/acp-flavor";
import { acpSessionSteers, steerAcpSession } from "../src/backend/acp-session-steering";
import { turnAnswerOrAnnouncement } from "../src/backend/agent/next-step-note";
import { generateTextWithoutTools } from "../src/backend/agent/profile-generation";
import { isMissingProviderSessionError } from "../src/backend/agent/thread-items";
import type { AgentClient } from "../src/backend/agent-client";
import { AgentService } from "../src/backend/agent-service";
import { AgentStore } from "../src/backend/agent-store";
import { runCauseEffect } from "../src/backend/effect-boundary";
import { MailboxStore } from "../src/backend/mailbox-store";
import { OpenBotDatabase } from "../src/backend/openbot-database";
import { type AppServerNotification, getRecord, getString, isRecord } from "../src/backend/protocol";
import { requireProviderDriver } from "../src/backend/provider-drivers";
import { CustomAgentStore } from "../src/main/custom-agent-store";
import {
  idleAgentBrowser,
  installFakeAgent,
  readJsonl,
  runTurn,
  startThread,
  stopClients,
  type TurnResult,
  waitForProvider,
  xorCipher,
} from "./provider-fakes/host";

const DESKTOP_PROJECTION_MODULE = "../src/renderer/src/app-message-projection";
const {
  toAgentMessages,
}: { toAgentMessages(messages: readonly ConversationMessage[]): { kind: string; body: string }[] } = await import(
  DESKTOP_PROJECTION_MODULE
);

const OUT = resolve(import.meta.dirname, "../.openbot-build/acp-flavor-e2e");

const COMMANDS = ["omp", "other-agent"] as const;
type Command = (typeof COMMANDS)[number];
const LOAD_COMMANDS = [...COMMANDS, "droid"] as const;
type LoadCommand = (typeof LOAD_COMMANDS)[number];
type Outcome = "replaced" | "kept" | "restored";
type Expected = readonly [Outcome, number];
const BOTH_REPLACED: Readonly<Record<Command, Expected>> = { omp: ["replaced", 1], "other-agent": ["replaced", 1] };
const BOTH_KEPT: Readonly<Record<Command, Expected>> = { omp: ["kept", 1], "other-agent": ["kept", 1] };
const CUSTOM_AGENT_ONLY: Readonly<Record<Command, Expected>> = { omp: ["kept", 1], "other-agent": ["replaced", 1] };
const REFUSED_TWICE: Readonly<Record<Command, Expected>> = { omp: ["kept", 1], "other-agent": ["replaced", 2] };
const LOAD_ERRORS = [
  ["unsupported", BOTH_REPLACED],
  ["unsupported-other", BOTH_KEPT],
  ["not-found", BOTH_REPLACED],
  ["session-not-found", BOTH_REPLACED],
  ["session-not-found-other", BOTH_KEPT],
  ["internal", BOTH_KEPT],
  ["model-refused", REFUSED_TWICE],
  ["model-refused-once", { omp: ["kept", 1], "other-agent": ["restored", 2] }],
  ["model-refused-then-not-found", { omp: ["kept", 1], "other-agent": ["replaced", 2] }],
  ["model-refused-sign-in", BOTH_KEPT],
  ["model-refused-unavailable", BOTH_KEPT],
  ["model-refused-usage-limit", BOTH_KEPT],
  ["model-refused-locked", BOTH_KEPT],
  ["model-refused-disk", BOTH_KEPT],
  ["model-refused-mcp", BOTH_KEPT],
  ["session-refused-locked", BOTH_KEPT],
  ["model-refused-disk-full", BOTH_KEPT],
  ["model-refused-mcp-connect", BOTH_KEPT],
  ["model-refused-tagged", REFUSED_TWICE],
  ["model-refused-because", BOTH_KEPT],
  ["model-refused-parenthesis", BOTH_KEPT],
  ["model-refused-in-message", REFUSED_TWICE],
  ["model-refused-alias", REFUSED_TWICE],
  ["model-list-failed", BOTH_KEPT],
  ["damaged-store", BOTH_REPLACED],
  ["damaged-store-bare", CUSTOM_AGENT_ONLY],
  ["stack-overflow", BOTH_REPLACED],
  ["internal-classified", BOTH_KEPT],
  ["unreadable-store", BOTH_REPLACED],
  ["unreadable-store-on-resume", BOTH_REPLACED],
  ["full-store", BOTH_REPLACED],
  ["full-store-on-resume", BOTH_REPLACED],
  ["other-31002", BOTH_KEPT],
  ["other-31002-on-resume", BOTH_KEPT],
  ["invalid-id", CUSTOM_AGENT_ONLY],
  ["invalid-id-other", BOTH_KEPT],
  ["unknown-id", CUSTOM_AGENT_ONLY],
  ["unknown-id-other", BOTH_KEPT],
  ["droid-unknown", BOTH_KEPT],
  ["droid-unknown-internal", BOTH_KEPT],
  ["droid-other-params", BOTH_KEPT],
  ["history-only", CUSTOM_AGENT_ONLY],
] as const satisfies readonly (readonly [string, Readonly<Record<Command, Expected>>])[];
type LoadError = (typeof LOAD_ERRORS)[number][0];

function expectedFor(
  command: LoadCommand,
  loadError: LoadError,
  expected: Readonly<Record<Command, Expected>>,
): Expected {
  if (command !== "droid") return expected[command];
  return loadError === "droid-unknown" ? ["replaced", 1] : expected["other-agent"];
}

const BUDGET_NOTICE =
  "No response was returned because static system messages and tool definitions exceed this model's context budget.";
const CHECK_NOTICE =
  "That content did not pass our automated check. Try asking again - a small rephrase usually helps.";
const QUOTA_ERROR = sourceText("error.provider.antigravityQuotaLocked", {
  detail:
    "Third-party quota reached. Please switch to Gemini models or upgrade your subscription to increase your limits. Resets in 167h47m26s.",
});
const QUOTA_PERIOD_ERROR = sourceText("error.provider.antigravityQuotaReached", {
  detail: "You have reached your current quota for this period. Your limit will reset in 6 days, 22 hours.",
});
const NO_WORK_FLAVORS = ["hermes", "copilot", "agy", "omp", "other-agent"] as const;
const RESENT_NOTICE = "BUDGET_RESENT";
const NO_WORK_CASES = [
  ["BUDGET", "context_too_long", BUDGET_NOTICE],
  ["CHECK", "content_blocked", CHECK_NOTICE],
  ["CHECK_USAGE", "content_blocked", CHECK_NOTICE],
  ["BUDGET_QUOTED", null, null],
  ["QUOTA", "usage_limit", QUOTA_ERROR],
  ["QUOTA_CODED", "usage_limit", QUOTA_ERROR],
  ["QUOTA_HEADED", "usage_limit", QUOTA_ERROR],
  ["QUOTA_PERIOD", "usage_limit", QUOTA_PERIOD_ERROR],
  ["QUOTA_HEADED_QUOTED", null, null],
  ["QUOTA_QUOTED", null, null],
  ["QUOTA_MENTIONED", null, null],
  ["TEXT_ONLY", null, null],
] as const;

const CURSOR_SSL_ERROR =
  "RetriableError: [internal] 00D311FC01000000:error:0A000119:SSL routines:tls_get_more_records:decryption failed or bad record mac:../deps/openssl/openssl/ssl/record/methods/tls_common.c:874:";
const CURSOR_LOST = sourceText("error.provider.acpServerLost", { provider: "Cursor" });
const CURSOR_CONNECTION_CASES = [
  ["SSL reply", `SAY:Error: ${CURSOR_SSL_ERROR}`, true],
  ["SSL refusal", `REFUSE:${CURSOR_SSL_ERROR}`, true],
  ["reset reply", "SAY:Error: RetriableError: [aborted] read ECONNRESET", true],
  ["agent loop reply", "SAY:Error: RetriableError: [internal] Failed to run step, exceeded max retries", false],
  ["quoted SSL error", `SAY:The last run stopped with Error: ${CURSOR_SSL_ERROR}`, false],
  ["explained SSL error", `SAY:Error: ${CURSOR_SSL_ERROR}\nThis means that the connection broke.`, false],
] as const;
const CURSOR_FAILED = sourceText("error.provider.acpProviderFailed", { provider: "Cursor" });
const CURSOR_MISSING_RESOURCE =
  "NonRetriableError: Provider Error We're having trouble finding the resource you requested. If the problem persists, please contact support.";
const CURSOR_DISK_FULL = "NonRetriableError: Out of disk space. Free some space and try again.";
const CURSOR_PROVIDER_CASES = [
  ["provider error reply", `SAY:Error: ${CURSOR_MISSING_RESOURCE}`, "provider_internal_error", CURSOR_FAILED],
  ["provider error refusal", `REFUSE:${CURSOR_MISSING_RESOURCE}`, "provider_internal_error", CURSOR_FAILED],
  ["quoted provider error", `SAY:The last run stopped with Error: ${CURSOR_MISSING_RESOURCE}`, null, null],
  ["disk-full reply", `SAY:Error: ${CURSOR_DISK_FULL}`, null, null],
  [
    "disk-full refusal",
    `REFUSE:${CURSOR_DISK_FULL}`,
    "provider_internal_error",
    `RequestError: Internal error: ${CURSOR_DISK_FULL}`,
  ],
] as const;
const CURSOR_PLAN_CASES = [
  ["used-up plan notice", "Upgrade your plan to continue", "error.provider.acpPlanUsedUp"],
  ["payment notice", "Add a payment method to continue", "error.provider.acpPaymentNeeded"],
  ["quoted payment notice", "Cursor said: Add a payment method to continue", null],
] as const;
const CURSOR_FOLLOW_UP = "The background build passed.";
const COPILOT_CREDITS =
  "You've run out of your included AI credits for the month. Manage budget: https://github.com/settings/copilot/features";
const COPILOT_PLAN_USED_UP = sourceText("error.provider.acpPlanUsedUp", { provider: "Copilot" });
const COPILOT_FLAVORS = [
  { name: "built-in", provider: "copilot", flavor: COPILOT_ACP_FLAVOR },
  { name: "custom", provider: "acp", flavor: customAgentFlavor("copilot") },
] as const;
const COPILOT_STALL_MS = 1_500;
const COPILOT_BACKGROUND_WORK_MS = 1_000;
const COPILOT_ERROR_CASES = [
  ["used-up credits", `COPILOT quota:${COPILOT_CREDITS}`, "usage_limit", COPILOT_PLAN_USED_UP, ""],
  ["other error", "COPILOT query:The model failed.", "unknown", "The model failed.", ""],
  ["recovered quota error", "COPILOT quota:No credits.THEN: Done.", null, null, "Error: No credits. Done."],
] as const;
const {
  mcpServersLoadWithSession: _waitsForMcpServers,
  enableMcpServers: _changesCursorSettings,
  trustFolder: _writesCursorTrust,
  ...CURSOR_FAKE_FLAVOR
} = CURSOR_ACP_FLAVOR;

const PROMPT_ERRORS = [
  ["history-only", true],
  ["internal", false],
] as const;

interface PromptCaseResult {
  promptError: string;
  status: string | null;
  error: string | null;
  loadedAgain: boolean;
  missingSession: boolean;
}

interface CaseResult {
  command: LoadCommand;
  loadError: LoadError;
  loads: number;
  outcome: Outcome;
  diagnostics: string[];
}

const HERMES_FLAVORS: readonly { name: string; provider: "hermes" | "acp"; flavor: AcpFlavor }[] = [
  { name: "built-in", provider: "hermes", flavor: HERMES_ACP_FLAVOR },
  { name: "custom", provider: "acp", flavor: customAgentFlavor("hermes") },
];
const HERMES_LABEL = "Hermes";
const NO_ANSWER = sourceText("error.provider.acpNoAnswer", { provider: HERMES_LABEL });
const PARTIAL_WITH_NOTICE =
  "The release notes\n\n⚠️ No reply: scripted didn't produce a reply this time, even after retries. Send `continue` to try again, or switch models with /model.";
const HERMES_TURNS = [
  { prompt: "NOTICE", answerOptional: false, status: "failed", reply: "", error: NO_ANSWER },
  { prompt: "EMPTY", answerOptional: true, taskUpdate: true, status: "completed", reply: "", error: null },
  { prompt: "NOTICE", answerOptional: true, taskUpdate: true, status: "completed", reply: "", error: null },
  { prompt: "TOOL NOTICE", answerOptional: true, taskUpdate: true, status: "failed", reply: "", error: NO_ANSWER },
  { prompt: "ANSWER", answerOptional: true, taskUpdate: true, status: "completed", reply: "Done.", error: null },
  { prompt: "GERMAN", answerOptional: false, status: "failed", reply: "", error: NO_ANSWER },
  { prompt: "PREFIXLESS", answerOptional: false, status: "failed", reply: "", error: NO_ANSWER },
  { prompt: "TOOL NOTICE", answerOptional: false, status: "failed", reply: "", error: NO_ANSWER },
  { prompt: "TOOL NOTICE", answerOptional: true, status: "completed", reply: "", error: null },
  { prompt: "TOOL ANSWER", answerOptional: false, status: "completed", reply: "Done.", error: null },
  { prompt: "PARTIAL", answerOptional: false, status: "completed", reply: PARTIAL_WITH_NOTICE, error: null },
] as const;

const HERMES_ACCEPTED_MODEL = "openai-codex:gpt-6.2-astra";
const HERMES_REFUSED_MODELS = {
  "openai-codex:gpt-6.2-luna": "a model that Hermes does not know",
  "openai-codex:gpt-6.2-sol": "a provider whose sign-in expired",
  "openai-codex:gpt-6.2-terra": "a model change that was not confirmed",
  "custom:removed:qwen": "a model of an endpoint that Hermes no longer has",
};
const HERMES_NEVER_ASKED_MODEL = "custom:removed:qwen";

const HERMES_FAILURES = [
  ["context_overflow", "context_too_long"],
  ["model_not_found", "model_not_found"],
  ["model_entitlement", "permission"],
  ["content_policy_blocked", "content_blocked"],
  ["guardrail_blocked", "content_blocked"],
  ["data_policy_denied", "permission"],
  ["ssl_cert_verification", "network"],
  ["image_too_large", "attachment_too_large"],
  ["image_corrupt", "attachment_type_unsupported"],
  ["format_error", "invalid_request"],
  ["rate_limit", "rate_limit"],
  ["upstream_rate_limit", "rate_limit"],
  ["billing", "billing"],
  ["auth", "authentication"],
  ["server_error", "provider_unavailable"],
  ["timeout", "timeout"],
  ["incomplete_response", "empty_answer"],
  ["truncated", "turn_limit"],
  ["THROTTLED", "rate_limit"],
  ["TIMED", "timeout"],
  ["FILTERED", "content_blocked"],
  ["LARGE", "context_too_long"],
  ["PARTIAL_FAILURE", "provider_unavailable"],
  ["PLAN", "usage_limit"],
  ["CREDITS", "billing"],
  ["CREDITS_GUIDE", "billing"],
  ["CREDITS_402", "billing"],
  ["CREDITS_UNVERIFIED", "billing"],
  ["CREDITS_AFTER_TEXT", "billing"],
  ["CREDITS_LIMIT", "usage_limit"],
  ["CREDITS_THEN_LIMIT", "usage_limit"],
  ["CREDITS_THEN_LARGE", "context_too_long"],
  ["CREDITS_MENTIONED", "provider_internal_error"],
  ["SECRET", "permission"],
  ["PRIOR", "provider_internal_error"],
  ["__proto__", "provider_internal_error"],
  ["unknown", "provider_internal_error"],
] as const;

const HERMES_NOT_READY = sourceText("error.provider.acpNotReadyBeforeStart", { provider: HERMES_LABEL });
const HERMES_LOST = sourceText("error.provider.hermesConnectionLost");
const HERMES_REFUSALS = [
  { name: "STARTING", start: HERMES_NOT_READY, turn: HERMES_NOT_READY },
  { name: "DRAINING", start: HERMES_NOT_READY, turn: HERMES_NOT_READY },
  { name: "TIMED_OUT", start: HERMES_NOT_READY, turn: HERMES_LOST },
  { name: "NO_DATA", start: HERMES_NOT_READY, turn: HERMES_LOST },
  { name: "INACCESSIBLE", start: "Gateway inaccessible: authorization", turn: "Gateway inaccessible: authorization" },
  { name: "LOST_TURN", start: "Send `/discard lost-1` here", turn: "Send `/discard lost-1` here" },
] as const;

const HERMES_REPORTS_ONLY: ReadonlySet<string> = new Set([
  "THROTTLED",
  "TIMED",
  "FILTERED",
  "CREDITS",
  "CREDITS_GUIDE",
  "CREDITS_402",
  "CREDITS_UNVERIFIED",
  "CREDITS_LIMIT",
  "CREDITS_THEN_LIMIT",
]);

const HERMES_REPLY_CASES = [
  ["DENIED", "permission"],
  ["LIMIT", "rate_limit"],
  ["BILLING", "billing"],
  ["BILLING_404", "billing"],
  ["BILLING_LIMIT", "usage_limit"],
  ["BUSY", "provider_unavailable"],
  ["MODEL", "model_not_found"],
  ["QUOTED", null],
  ["FOLLOWUP", null],
  ["WITH_USAGE", null],
  ["OTHER", null],
] as const;

const BLOCK_ANSWER = "The answer is 42.";
const HERMES_REASONING_BLOCK_CASES = [
  ["STREAMED", BLOCK_ANSWER, []],
  ["SINGLE", BLOCK_ANSWER, []],
  ["UNSTREAMED", BLOCK_ANSWER, []],
  ["QUOTE", BLOCK_ANSWER, []],
  ["SUBTEXT", BLOCK_ANSWER, []],
  ["THOUGHT", BLOCK_ANSWER, ["weigh it"]],
  ["NEW_TEXT", "Checked.\n\nSomething else.", []],
  ["NOT_BLOCK", "💭 **Idea:** cache the result.\n\nThen reuse it.", []],
  ["INDENTED", "    bun install", []],
  ["BLOCK_INDENTED", "    bun install", []],
] as const;

const RESENT_ANSWER = `${BLOCK_ANSWER}\n\n⚠️ File-mutation verifier: 1 file edit(s) FAILED this turn.`;
const RESENT_CASES = [
  ["CHUNKS", RESENT_ANSWER, `\n${BLOCK_ANSWER}\n\n${RESENT_ANSWER}`],
  ["ONE_CHUNK", RESENT_ANSWER, `\n${BLOCK_ANSWER}\n\n${RESENT_ANSWER}`],
  ["SHORT", "ha ha", "ha ha"],
  ["HEADING", "Plan A\n\nPlan A is ready.", "Plan A\n\nPlan A is ready."],
  ["MORE_TEXT", `${BLOCK_ANSWER}\n\nSend it on Monday.`, `${BLOCK_ANSWER}\n\nSend it on Monday.`],
] as const;
const RESENT_AGENTS = [
  { command: "hermes", agentName: "hermes-agent", resends: true },
  { command: "run-hermes", agentName: "hermes-agent", resends: true },
  { command: "python3", agentName: "hermes-agent", resends: true },
  { command: "other-agent", agentName: "other-agent", resends: false },
] as const;

interface HermesBlockCase {
  flavor: string;
  prompt: string;
  status: string | null;
  error: string | null;
  answers: string[];
  thoughts: string[];
}

const HERMES_LATE_REPLY = "The subagent finished. The project has 42 files.";
const HERMES_LATE_AGENTS = [
  { name: "built-in", provider: "hermes", flavor: HERMES_ACP_FLAVOR, agentName: "hermes-agent", shown: true },
  { name: "custom", provider: "acp", flavor: customAgentFlavor("hermes"), agentName: "hermes-agent", shown: true },
  { name: "wrapper", provider: "acp", flavor: customAgentFlavor("my-agent"), agentName: "hermes-agent", shown: true },
  { name: "other", provider: "acp", flavor: customAgentFlavor("my-agent"), agentName: "my-agent", shown: false },
] as const;

interface HermesLateReply {
  agent: string;
  heldAfter: Record<string, boolean>;
  lateTurns: { status: string | null; text: string }[];
  afterStop: { lateTurns: number; permission: string | null; nextReply: string; laterTurns: number } | null;
}

function watchLateTurns(client: AgentClient, threadId: string) {
  const turns: { id: string; status: string | null; text: string }[] = [];
  client.on("notification", (notification: AppServerNotification) => {
    if (getString(notification.params, "threadId") !== threadId) return;
    const turn = getRecord(notification.params, "turn");
    const id = getString(turn, "id") ?? getString(notification.params, "turnId");
    if (notification.method === "turn/started" && isRecord(notification.params) && notification.params.unprompted)
      turns.push({ id: id ?? "", status: null, text: "" });
    const late = turns.find((candidate) => candidate.id === id);
    if (!late) return;
    if (notification.method === "item/completed")
      late.text += getString(getRecord(notification.params, "item"), "text") ?? "";
    if (notification.method === "turn/completed") late.status = getString(turn, "status");
  });
  return turns;
}

async function runCopilotSessionWork(
  name: string,
  executable: string,
  cwd: string,
  provider: "copilot" | "acp",
  flavor: AcpFlavor,
) {
  const client = new AcpAgentClient({ executable, version: "1.0.129", source: "managed" }, 20_000, {
    provider,
    flavor,
    argv: ["--acp"],
    env: {},
    label: "Copilot",
    signInMessage: "Sign in to the fake Copilot.",
    turnStallMs: COPILOT_STALL_MS,
    steer: steerAcpSession,
    steers: acpSessionSteers,
  });
  clients.push(client);
  const subagents = new Map<string, { status: string | null; text: string }>();
  const ownTurns: { reply: string; status: string | null }[] = [];
  const steps: (string | null)[] = [];
  const waits: boolean[] = [];
  let ownTurn: string | null = null;
  let ownReply = "";
  let ownTurnEnded = Promise.withResolvers<void>();
  client.on("notification", ({ method, params }) => {
    const turnId = getString(getRecord(params, "turn"), "id") ?? getString(params, "turnId");
    if (method === "turn/subagents/updated" && isRecord(params) && Array.isArray(params.subagents))
      for (const subagent of params.subagents)
        subagents.set(getString(subagent, "title") ?? "", {
          status: getString(subagent, "status"),
          text: isRecord(subagent) && Array.isArray(subagent.steps) ? String(subagent.steps.at(-1)?.text ?? "") : "",
        });
    if (method === "openbot/background-work" && isRecord(params)) waits.push(params.running === true);
    if (method === "turn/started" && isRecord(params) && params.unprompted === true) {
      ownTurn = turnId;
      ownReply = "";
    }
    if (method === "item/completed" && getString(getRecord(params, "item"), "type") === "toolCall")
      steps.push(getString(getRecord(params, "item"), "name"));
    if (turnId === null || turnId !== ownTurn) return;
    if (method === "item/completed") ownReply += getString(getRecord(params, "item"), "text") ?? "";
    if (method !== "turn/completed") return;
    ownTurns.push({ reply: ownReply, status: getString(getRecord(params, "turn"), "status") });
    ownTurnEnded.resolve();
    ownTurnEnded = Promise.withResolvers();
  });
  client.on("request", (request) => client.respond(request.id, { decision: "decline" }));
  const exited = new Promise<void>((done) => {
    client.on("exit", () => done());
  });
  client.start();
  const thread = await startThread(client, { cwd });
  const run = (text: string) => runTurn(client, thread, { text, timeoutMs: 10_000 });

  const parallel = await run("PARALLEL");
  assert.equal(parallel.reply, "Both agents are done.", `${name}: no subagent text in the reply.`);
  for (const agent of ["Task alpha", "Task beta"])
    assert.deepEqual(subagents.get(agent), { status: "completed", text: "Two agents write." }, `${name}: ${agent}.`);

  const wakesFirst = ownTurnEnded.promise;
  const background = await run(`BACKGROUND FINISHES ${COPILOT_BACKGROUND_WORK_MS}`);
  assert.deepEqual(background, { reply: "The agent works.", error: null, status: "completed" }, `${name}: background.`);
  assert.equal(client.runsBackgroundWork(), true, `${name}: a background agent keeps the process.`);
  assert.equal(subagents.get("Task gamma")?.status, "running", `${name}: the agent works after the reply.`);
  await wakesFirst;
  assert.deepEqual(ownTurns, [{ reply: "The agent found 42.", status: "completed" }], `${name}: the later reply.`);
  assert.deepEqual(subagents.get("Task gamma"), { status: "completed", text: "The result is 42." }, `${name}: result.`);
  assert.equal(client.runsBackgroundWork(), false, `${name}: no work is left.`);

  const wakesAfterFailure = ownTurnEnded.promise;
  const failed = await run(`BACKGROUND FAILS FINISHES ${COPILOT_BACKGROUND_WORK_MS}`);
  assert.deepEqual(failed, { reply: "", error: "The model failed.", status: "failed" }, `${name}: a failed reply.`);
  assert.equal(subagents.get("Task gamma")?.status, "running", `${name}: a failed reply keeps its agent.`);
  await wakesAfterFailure;
  assert.equal(ownTurns.length, 2, `${name}: the agent reports after a failed reply.`);

  const cards = new Map<string, Map<string, string | null>>();
  client.on("notification", ({ method, params }) => {
    if (method !== "turn/subagents/updated" || !isRecord(params) || !Array.isArray(params.subagents)) return;
    const chat = getString(params, "threadId") ?? "";
    const shown = cards.get(chat) ?? new Map<string, string | null>();
    cards.set(chat, shown);
    for (const subagent of params.subagents) shown.set(getString(subagent, "id") ?? "", getString(subagent, "status"));
  });
  const otherThread = await startThread(client, { cwd });
  const wakesTogether = ownTurnEnded.promise;
  await run(`BACKGROUND FINISHES ${COPILOT_BACKGROUND_WORK_MS * 2}`);
  await runTurn(client, otherThread, { text: "BACKGROUND", timeoutMs: 10_000 });
  await wakesTogether;
  assert.deepEqual([...(cards.get(thread)?.values() ?? [])], ["completed"], `${name}: the first chat's agent ends.`);
  assert.deepEqual(
    [...(cards.get(otherThread)?.values() ?? [])],
    ["running"],
    `${name}: the other chat's agent works.`,
  );
  await runCauseEffect(client.stopBackgroundWork(otherThread));

  const server = await run("SERVER");
  assert.deepEqual(server, { reply: "The server runs.", error: null, status: "completed" }, `${name}: a server.`);
  const during = await run("HELLO");
  assert.deepEqual(during, { reply: "A plain answer.", error: null, status: "completed" }, `${name}: during a server.`);
  assert.equal(waits.at(-1), true, `${name}: the chat shows the background work.`);
  await runCauseEffect(client.stopBackgroundWork(thread));
  assert.equal(waits.at(-1), false, `${name}: Stop ends the background work.`);
  assert.equal(client.runsBackgroundWork(), false, `${name}: Stop leaves no work.`);

  let slowTurn: string | null = null;
  const slowStarted = new Promise<void>((started) => {
    client.on("notification", ({ method, params }) => {
      if (method !== "item/started" || getString(getRecord(params, "item"), "id") !== "slow-1") return;
      slowTurn = getString(params, "turnId");
      started();
    });
  });
  const slow = run("SLOW");
  await slowStarted;
  const steer = { threadId: thread, expectedTurnId: slowTurn, input: [{ type: "text", text: "Use blue." }] };
  await runCauseEffect(client.request("turn/steer", steer, (value) => value));
  const steered = await slow;
  assert.deepEqual(steered, { reply: "I read: Use blue.", error: null, status: "completed" }, `${name}: a steer.`);

  const declined = await run("WRITE");
  assert.equal(declined.reply, "I went on without the file.", `${name}: the agent continues after a decline.`);
  await run("APP");
  assert.equal(steps.at(-1), "Run mcp_books_lookup", `${name}: an app tool names its app.`);

  const lost = await run("LOST");
  assert.equal(lost.status, "failed", `${name}: a lost session fails the message.`);
  let reopened: { refused: string; afterLost: TurnResult; afterRefusal: TurnResult } | null = null;
  if (provider === "copilot") await exited;
  else {
    const afterLost = await run("HELLO");
    assert.equal(afterLost.reply, "A plain answer.", `${name}: the chat answers after a lost session.`);
    await runCauseEffect(client.releaseIdleThreads());
    const refused = await runCauseEffect(
      client.request("thread/resume", { threadId: thread, model: "refused", cwd }, (value) => value),
    ).then(
      () => "opened",
      (error: Error) => error.message,
    );
    assert.match(refused, /fetch failed/u, `${name}: a refused model setting fails the opening of a saved chat.`);
    await runCauseEffect(client.request("thread/resume", { threadId: thread, cwd }, (value) => value));
    const afterRefusal = await run("HELLO");
    assert.equal(afterRefusal.reply, "A plain answer.", `${name}: the chat answers after the refused setting.`);
    reopened = { refused, afterLost, afterRefusal };
  }
  return {
    name,
    parallel,
    background,
    failed,
    server,
    during,
    steered,
    declined,
    lost,
    reopened,
    ownTurns,
    steps,
    waits,
  };
}

async function runHermesLateReply(
  directory: string,
  workspace: string,
  agent: (typeof HERMES_LATE_AGENTS)[number],
): Promise<HermesLateReply> {
  const executable = join(directory, "bin", "hermes");
  const log = join(directory, "log.jsonl");
  await installFakeAgent(executable, "hermes-late-reply", { FAKE_LOG: log, FAKE_AGENT_NAME: agent.agentName });
  const client = new AcpAgentClient({ executable, version: "1.0.3", source: "managed" }, 20_000, {
    provider: agent.provider,
    flavor: agent.flavor,
    argv: ["acp"],
    env: {},
    label: HERMES_LABEL,
    signInMessage: "Sign in to the fake Hermes.",
  });
  try {
    client.start();
    const heldAfter: Record<string, boolean> = {};
    for (const work of ["INLINE", "COMMAND", "DELEGATE"]) {
      const thread = await startThread(client, { cwd: workspace });
      await runTurn(client, thread, { text: work, timeoutMs: 10_000 });
      heldAfter[work] = client.backgroundWorkThreads().includes(thread);
    }
    const thread = await startThread(client, { cwd: workspace });
    const lateTurns = watchLateTurns(client, thread);
    await runTurn(client, thread, { text: "LATE", timeoutMs: 10_000 });
    const result = { agent: agent.name, heldAfter, lateTurns, afterStop: null };
    if (!agent.shown) {
      await new Promise((next) => setTimeout(next, 3_000));
      return result;
    }
    const stopThread = await startThread(client, { cwd: workspace });
    const stopped = watchLateTurns(client, stopThread);
    await runTurn(client, stopThread, { text: "STOP", timeoutMs: 10_000 });
    await waitForProvider("the late turn to start", () => stopped.length === 1);
    await runCauseEffect(
      client.request("turn/interrupt", { threadId: stopThread, turnId: stopped[0]?.id }, (value) => value),
    );
    const permission = async () =>
      (await readJsonl<{ event: string; answer?: string }>(log)).find((entry) => entry.event === "permission");
    await waitForProvider("the answer of the late approval", async () => (await permission()) !== undefined);
    const turnsAfterStop = stopped.length;
    const next = await runTurn(client, stopThread, { text: "PING LATE", timeoutMs: 10_000 });
    await waitForProvider("the late turn after the next message", () => stopped.length > turnsAfterStop);
    await waitForProvider("the late turn to end", () => lateTurns[0]?.status === "completed");
    return {
      ...result,
      afterStop: {
        lateTurns: turnsAfterStop,
        permission: (await permission())?.answer ?? null,
        nextReply: next.reply,
        laterTurns: stopped.length - turnsAfterStop,
      },
    };
  } finally {
    await stopClients([client]);
  }
}

const HERMES_DELETE_PREFIXES: Readonly<Record<string, string>> = {
  "built-in": "sessions delete local-",
  custom: "--profile acp sessions delete local-",
  "custom-profile-last": "--profile work sessions delete local-",
};

const HERMES_SESSION_AGENTS: readonly {
  name: string;
  provider: "hermes" | "acp";
  flavor: AcpFlavor;
  argv: readonly string[];
  env: Readonly<Record<string, string>>;
}[] = [
  { name: "built-in", provider: "hermes", flavor: HERMES_ACP_FLAVOR, argv: ["acp"], env: {} },
  {
    name: "custom",
    provider: "acp",
    flavor: customAgentFlavor("hermes"),
    argv: ["--profile", "acp", "acp", "--yolo"],
    env: {},
  },
  {
    name: "custom-profile-last",
    provider: "acp",
    flavor: customAgentFlavor("hermes"),
    argv: ["acp", "--yolo", "--profile", "work"],
    env: {},
  },
  { name: "hermes-acp", provider: "acp", flavor: customAgentFlavor("hermes-acp"), argv: [], env: {} },
  {
    name: "deletes over ACP",
    provider: "hermes",
    flavor: HERMES_ACP_FLAVOR,
    argv: ["acp"],
    env: { FAKE_DELETES: "1" },
  },
];

interface HermesHelperSessions {
  agent: string;
  created: number;
  kept: number;
  chatKept: boolean;
  chatReply: string;
  helperReply: string;
  failedHelper: boolean;
  commands: string[];
}

async function runHermesHelperSessions(
  directory: string,
  workspace: string,
  agent: (typeof HERMES_SESSION_AGENTS)[number],
): Promise<HermesHelperSessions> {
  const executable = join(directory, "bin", "hermes");
  const log = join(directory, "log.jsonl");
  const store = join(directory, "sessions");
  await installFakeAgent(executable, "hermes-saved-sessions", { FAKE_LOG: log, FAKE_STORE: store, ...agent.env });
  const createClient = (profileGeneration: boolean) =>
    new AcpAgentClient({ executable, version: "1.0.3", source: "managed" }, 20_000, {
      provider: agent.provider,
      flavor: agent.flavor,
      argv: agent.argv,
      env: {},
      label: HERMES_LABEL,
      signInMessage: "Sign in to the fake Hermes.",
      profileGeneration,
    });
  const model: AgentModelOption = {
    provider: agent.provider,
    id: "scripted",
    name: "Scripted",
    description: "",
    supportedReasoningEfforts: [],
    defaultReasoningEffort: "medium",
    reasoningEffortConfigurable: false,
  };
  const helper = (prompt: string) => runCauseEffect(generateTextWithoutTools(createClient(true), model, prompt));
  const client = createClient(false);
  try {
    client.start();
    const chat = await startThread(client, { cwd: workspace });
    await runTurn(client, chat, { text: "hello", timeoutMs: 10_000 });
    const helperReply = await helper("OpenBot finish check.");
    await helper("OpenBot finish check. BUSY");
    const failedHelper = await helper("OpenBot finish check. FAIL").then(
      () => false,
      () => true,
    );
    const cleans = agent.name !== "hermes-acp";
    if (cleans)
      await waitForProvider(
        `the ${agent.name} agent to keep only the chat session`,
        async () => (await readdir(store)).length === 1,
        30_000,
      );
    const chatReply = (await runTurn(client, chat, { text: "again", timeoutMs: 10_000 })).reply;
    const entries = await readJsonl<{ event: string; args?: string[]; sessionId?: string }>(log);
    const kept = await readdir(store);
    return {
      agent: agent.name,
      created: entries.filter((entry) => entry.event === "created").length,
      kept: kept.length,
      chatKept: kept.includes(chat),
      chatReply,
      helperReply,
      failedHelper,
      commands: entries.flatMap((entry) => (entry.event === "command" ? [(entry.args ?? []).join(" ")] : [])),
    };
  } finally {
    await stopClients([client]);
  }
}

async function runItemsTurn(client: AgentClient, threadId: string, text: string): Promise<HermesBlockCase> {
  const items: { phase: string | null; text: string }[] = [];
  const listener = (notification: AppServerNotification) => {
    if (notification.method !== "item/completed" || getString(notification.params, "threadId") !== threadId) return;
    const item = getRecord(notification.params, "item");
    items.push({ phase: getString(item, "phase"), text: getString(item, "text") ?? "" });
  };
  client.on("notification", listener);
  try {
    const result = await runTurn(client, threadId, { text, timeoutMs: 10_000 });
    return {
      flavor: "",
      prompt: text,
      status: result.status,
      error: result.error,
      answers: items.filter((item) => item.phase === "final_answer").map((item) => item.text),
      thoughts: items.filter((item) => item.phase === "commentary").map((item) => item.text),
    };
  } finally {
    client.off("notification", listener);
  }
}

interface HermesCase {
  flavor: string;
  prompt: string;
  answerOptional: boolean;
  taskUpdate?: boolean;
  status: string | null;
  reply: string;
  error: string | null;
}

interface HermesUnlistedModel {
  flavor: string;
  ranOn: string[];
  sets: number;
  refusals: Record<string, string | null>;
}

interface NextStepNotes {
  kind: string;
  desktop: string[];
  phone: string[];
  notes: string[];
  checked: string[];
  history: string[];
  preview: string;
  hiddenNotes: number;
  steps: string[];
}

interface RelayPlanContinuation {
  status: string | null;
  prompts: number;
  errors: string[];
  notes: string[];
  unansweredErrors: string[];
  teammateResult: { status: string; teammateWorks: boolean; errors: string[] } | null;
  nextSteps: NextStepNotes[];
  chatAppAnswers: (string | null)[];
  shortReplies: ShortReplyChat[];
  channelWork: ChannelWork[];
}

interface ShortReplyChat {
  requests: string[];
  status: string;
  shown: string[];
  errors: string[];
}

interface ChannelWork {
  kind: string;
  state: string;
  error: string | null;
  shown: string[];
  failures: number;
}

const NOTHING_CONTINUED: RelayPlanContinuation = {
  status: null,
  prompts: 0,
  errors: [],
  notes: [],
  unansweredErrors: [],
  teammateResult: null,
  nextSteps: [],
  chatAppAnswers: [],
  shortReplies: [],
  channelWork: [],
};

const KIRO_LABEL = "Kiro CLI";
const KIRO_SCHEMA_REFUSAL = "input_schema does not support oneOf, allOf, or anyOf at the top level";
const KIRO_CASES = [
  { id: "kiro-default", args: ["acp"], guided: true },
  { id: "kiro-v3", args: ["acp", "--agent-engine", "v3"], guided: false },
  { id: "kiro-v2", args: ["acp", "--agent-engine=v2"], guided: false },
] as const;

interface KiroCase {
  args: string;
  status: string | null;
  error: string | null;
}

interface Report {
  passed: boolean;
  cases: CaseResult[];
  promptCases: PromptCaseResult[];
  hermesEmptyReply: HermesCase[];
  hermesFailures: { flavor: string; reason: string; cause: string | null }[];
  hermesRefusals: { flavor: string; name: string; start: string; turn: string | null }[];
  noWorkNotices: { flavor: string; reply: string; status: string | null; cause: string | null; error: string | null }[];
  cursorConnection: {
    name: string;
    status: string | null;
    cause: string | null;
    reply: string;
    error: string | null;
  }[];
  copilotSessionWork: Awaited<ReturnType<typeof runCopilotSessionWork>>[];
  copilotErrors: { flavor: string; name: string; cause: string | null; status: string | null; error: string | null }[];
  hermesReasoningBlocks: HermesBlockCase[];
  resentAnswers: { command: string; prompt: string; answers: string[] }[];
  hermesUnlistedModels: HermesUnlistedModel[];
  hermesLateReplies: HermesLateReply[];
  hermesHelperSessions: HermesHelperSessions[];
  relayPlanContinuation: RelayPlanContinuation | null;
  cursorPlanContinuation: RelayPlanContinuation | null;
  cursorLateSteps: Record<string, string | null>;
  cursorCommands: Record<string, { status: string | null; error: string | null }>;
  checkedRelay: RelayPlanContinuation | null;
  checkedOpenCode: RelayPlanContinuation | null;
  antigravityStepList: RelayPlanContinuation | null;
  antigravitySubagents: RelayPlanContinuation | null;
  kiroToolSchema: KiroCase[];
}

const RELAY_AGENT_ID = "relay-agent";
const RELAY_MODEL = `${RELAY_AGENT_ID}/relay`;
const RELAY_REQUEST = "DISPATCH the report job";
const UNANSWERED_REQUEST = "Stay silent";
const CURSOR_VERSION = "2026.12.02-5c6ebdc";
const ANTIGRAVITY_VERSION = "1.6.1";
const ANTIGRAVITY_WAKING_AFTER_PROMPT = "1.5.14";
const SETTLED = ["completed", "failed", "interrupted", "cancelled"];

async function runRelayPlanContinuation(
  parent: string,
  provider: "acp" | "cursor" | "antigravity" | "opencode",
  model: string,
  finishCheck = false,
  antigravityVersion = ANTIGRAVITY_VERSION,
): Promise<RelayPlanContinuation> {
  const wakesAfterPrompt = antigravityVersion === ANTIGRAVITY_WAKING_AFTER_PROMPT;
  const root = join(
    parent,
    `${provider}-relay${finishCheck ? "-check" : ""}${wakesAfterPrompt ? "-waking-after-prompt" : ""}`,
  );
  const executable = join(root, "bin", "relay");
  const log = join(root, "relay.jsonl");
  const release = join(root, "release");
  const userData = join(root, "user-data");
  await installFakeAgent(executable, "acp-plan-relay", {
    FAKE_LOG: log,
    FAKE_RELEASE: release,
    FAKE_VERSION: provider === "antigravity" ? antigravityVersion : CURSOR_VERSION,
    ...(provider === "antigravity" ? { FAKE_AGENT_VERSION: antigravityVersion } : {}),
  });
  process.env.OPENBOT_CURSOR_PATH = executable;
  process.env.OPENBOT_ANTIGRAVITY_PATH = executable;
  process.env.OPENBOT_OPENCODE_PATH = executable;
  process.env.GEMINI_HOME = join(root, "gemini");
  process.env.CURSOR_DATA_DIR = join(root, "cursor-data");
  const customAgents = new CustomAgentStore({ path: join(root, "agents.json"), cipher: xorCipher });
  await runCauseEffect(customAgents.load());
  await runCauseEffect(
    customAgents.save({ id: RELAY_AGENT_ID, name: "Relay", command: executable, args: [], env: [], usagePrompt: null }),
  );
  const database = new OpenBotDatabase(userData);
  const store = new AgentStore(userData, join(root, "home"), database);
  const agents = new AgentService({
    store,
    mailbox: new MailboxStore(userData, store.sharedRoot, store.database),
    browser: idleAgentBrowser,
    preferredProvider: provider,
    offProviders: AGENT_PROVIDERS.filter((other) => other !== provider),
    credentials: {
      apiKey: () => null,
      customProviders: () => [],
      mcpServers: () => [],
      customAgents: () => customAgents.configs(),
    },
    cacheExpiryCompaction: () => false,
    finishCheck,
  });
  const errors: string[] = [];
  agents.on("event", (event) => {
    if (event.type === "error") errors.push(event.message);
  });
  const idle = (agentId: string) =>
    !agents
      .listQueue(agentId)
      .deliveries.some((delivery) => ["queued", "starting", "running"].includes(delivery.status));
  const prompts = async () =>
    (await readJsonl<{ method: string; text?: string }>(log)).filter((entry) => entry.method === "session/prompt");
  try {
    await runCauseEffect(agents.initialize());
    const createAgent = async (name: string) => {
      const created = await runCauseEffect(
        agents.createAgent({
          name,
          description: "Sends work to a webhook.",
          avatarSeed: "relay",
          avatarHue: null,
          initialMessage: "ANSWER the first message",
          provider,
          model,
        }),
      );
      await waitForProvider(
        `the first turn of ${name} to end`,
        () => idle(created.id) && agents.listQueue(created.id).deliveries.length,
      );
      return created;
    };
    const readNotesTurns = async (kind: string): Promise<NextStepNotes> => {
      const reader = await createAgent(`Reader ${kind}`);
      const readerThread = store.list().find((item) => item.id === reader.id)?.threadId ?? "";
      const readerPrompts = (await prompts()).length;
      const text = `READ ${kind}`;
      await runCauseEffect(agents.sendMessage({ agentId: reader.id, text }));
      if (kind === "LATER" || kind === "STOP") {
        const turnId = await waitForProvider(
          "the reader to continue",
          async () =>
            (await prompts()).at(-1)?.text?.includes("Automatic continuation 1 of 30") &&
            database.readActiveTurnId(reader.id, readerThread),
        );
        if (kind === "STOP") await runCauseEffect(agents.interrupt(reader.id, turnId));
        else {
          await runCauseEffect(agents.sendMessage({ agentId: reader.id, text: "ANSWER this first" }));
          await writeFile(release, "");
        }
      }
      const messages = () => {
        const page = database.readConversationPage(reader.id, readerThread, { type: "latest" }, 200).messages;
        return page.slice(page.findLastIndex((message) => message.author === "user" && message.text === text) + 1);
      };
      if (finishCheck)
        await waitForProvider("the final answer", () => messages().some(({ text }) => text === "The notes say hello."));
      await waitForProvider(`the request "${text}" to settle`, () => {
        const found = agents.listQueue(reader.id).deliveries.find((item) => item.text === text);
        return found && SETTLED.includes(found.status) && idle(reader.id);
      });
      const saved = messages();
      return {
        kind,
        desktop: toAgentMessages(saved).flatMap((row) => (row.kind === "text" ? [row.body] : [])),
        phone: projectChatMessages(saved).flatMap((row) => (row.kind === "message" ? [row.body] : [])),
        notes: saved.flatMap((message) => (message.itemType === "commentary" ? [message.text] : [])),
        checked: [...new Set(saved.flatMap((message) => message.turnId ?? []))].flatMap(
          (turnId) => turnAnswerOrAnnouncement(saved, turnId, provider)?.text ?? [],
        ),
        history: database
          .readAgentHistory(reader.id, readerThread, { limit: 50, progressNotes: true })
          .messages.map((row) => row.message.text),
        preview: store.list().find((item) => item.id === reader.id)?.preview ?? "",
        hiddenNotes: (await prompts())
          .slice(readerPrompts)
          .filter((prompt) => prompt.text?.includes("Your last message does not stay in the chat")).length,
        steps: saved.flatMap((message) =>
          (message.trace?.steps ?? []).flatMap((step) =>
            step.kind === "tool" ? [step.endedAt === null ? "unfinished" : "finished"] : [],
          ),
        ),
      };
    };
    const readShortReplies = async (
      requests: readonly { text: string; ends: string }[],
      inThread = false,
    ): Promise<ShortReplyChat> => {
      const texts = requests.map(({ text }) => text);
      const writer = await createAgent(texts.join(", "));
      let threadId = store.list().find((item) => item.id === writer.id)?.threadId ?? "";
      let taskId: string | undefined;
      const errorsBefore = errors.length;
      const shownAfter = (request: string) => {
        const saved = database.readConversationPage(writer.id, threadId, { type: "latest" }, 200).messages;
        const sentAt = saved.findLastIndex((message) => message.author === "user" && message.text === request);
        const shown = saved
          .slice(sentAt + 1)
          .flatMap(({ itemType, text }) => (itemType === "commentary" || !text ? [] : [`${itemType}: ${text}`]));
        return { status: saved[sentAt]?.delivery?.status ?? saved[sentAt]?.status ?? "", shown };
      };
      for (const { text, ends } of requests) {
        if (inThread && taskId === undefined) {
          const task = await runCauseEffect(agents.startTask({ agentId: writer.id, text }));
          taskId = task.id;
          threadId = task.threadId;
        } else await runCauseEffect(agents.sendMessage({ agentId: writer.id, text, ...(taskId ? { taskId } : {}) }));
        await waitForProvider(`the request "${text}" to end with "${ends}"`, () => {
          const { status, shown } = shownAfter(text);
          return shown.at(-1)?.endsWith(ends) && SETTLED.includes(status) && idle(writer.id);
        });
      }
      const last = texts.at(-1) ?? "";
      return { requests: texts, ...shownAfter(last), errors: errors.slice(errorsBefore) };
    };
    const readRepeatedResult = async (): Promise<ShortReplyChat> => {
      const [lead, helper] = [await createAgent("Lead"), await createAgent("Helper")];
      const threadId = store.list().find((item) => item.id === lead.id)?.threadId ?? "";
      const errorsBefore = errors.length;
      const results = () => agents.listQueue(lead.id).deliveries.filter((delivery) => delivery.sender.kind === "agent");
      const settled = (count: number) =>
        results().length === count && results().every(({ status }) => SETTLED.includes(status)) && idle(lead.id);
      await runCauseEffect(agents.sendMessage({ agentId: lead.id, text: `DELEGATE ${helper.id} ${lead.id}` }));
      await waitForProvider("the lead to answer the first result", () => settled(1));
      await writeFile(release, "");
      await waitForProvider("the second result to settle", () => settled(2) && idle(helper.id));
      const saved = database.readConversationPage(lead.id, threadId, { type: "latest" }, 200).messages;
      return {
        requests: results().map(({ text }) => text),
        status: results().at(-1)?.status ?? "",
        shown: saved.flatMap(({ itemType, text }) =>
          itemType === "no-answer-notice" || itemType === "turn-failure-notice" ? [`${itemType}: ${text}`] : [],
        ),
        errors: errors.slice(errorsBefore),
      };
    };
    if (provider === "opencode") {
      const work = { text: "DOT WORK", ends: "The report is ready." };
      const sent = "The report was sent.";
      const noAnswer = sourceText("error.provider.opencodeReasoningWithoutAnswer");
      const shortReplies: ShortReplyChat[] = [];
      for (const requests of [
        [{ text: "DOT FIRST", ends: noAnswer }],
        [work, { text: "DOT NEXT", ends: sent }],
        [work, { text: "DOT DONE", ends: noAnswer }],
        [{ text: "DOT STEP", ends: sent }],
      ])
        shortReplies.push(await readShortReplies(requests));
      shortReplies.push(await readShortReplies([work, { text: "DOT DONE", ends: noAnswer }], true));
      shortReplies.push(await readRepeatedResult());
      return { ...NOTHING_CONTINUED, shortReplies };
    }
    const workInChannel = async (kind: string, earlier?: string): Promise<ChannelWork[]> => {
      const { id: agentId } = await createAgent(`Channel ${kind}`);
      const person = { id: "local", name: "Alex" };
      const channelId = randomUUID();
      const command = (input: Parameters<typeof agents.channels.command>[0]) =>
        runCauseEffect(agents.channels.command(input, person));
      let failures = 0;
      const count = () => {
        failures += 1;
      };
      agents.on("channelWorkFailed", count);
      await command({
        type: "save",
        operationId: randomUUID(),
        channelId,
        draft: { name: kind, title: "", instructions: "", members: [{ agentId }], leadAgentId: agentId },
      });
      const settled = async (work: string) => {
        const task = await waitForProvider(`the ${work} channel task to end`, () =>
          agents.channels.store
            .tasks(channelId)
            .find(
              ({ state, instruction }) =>
                instruction === `CHANNELWORK ${work}` && ["completed", "failed", "paused"].includes(state),
            ),
        );
        const shown = agents.channels.store
          .messages(channelId)
          .filter(({ author, message }) => author.kind === "agent" && message.itemType !== CONVERSATION_PLAN_ITEM_TYPE)
          .filter(({ message }) => message.itemType !== "commentary")
          .map(({ message }) => message.text.trim());
        return { id: task.id, result: { kind, state: task.state, error: task.error, shown, failures } };
      };
      const send = async (work: string) => {
        await command({
          type: "send",
          operationId: randomUUID(),
          channelId,
          text: `CHANNELWORK ${work}`,
          recipientAgentId: agentId,
          replyToMessageId: null,
          attachmentDraftIds: [],
        });
        return settled(work);
      };
      if (earlier) await send(earlier);
      const first = await send(kind);
      const runs = [first.result];
      if (first.result.state === "failed") {
        await writeFile(release, "");
        await command({
          type: "resume",
          operationId: randomUUID(),
          channelId,
          taskId: first.id,
          recipientAgentId: null,
        });
        runs.push((await settled(kind)).result);
      }
      agents.off("channelWorkFailed", count);
      return runs;
    };
    const nextSteps: NextStepNotes[] = [];
    if (finishCheck) {
      for (const kind of ["NOTES", "QUOTE", "PLAN", "PRICE"]) nextSteps.push(await readNotesTurns(kind));
      return { ...NOTHING_CONTINUED, nextSteps };
    }
    if (wakesAfterPrompt) {
      const channelWork = [...(await workInChannel("SUBAGENT")), ...(await workInChannel("BLANK", "SUBAGENT"))];
      return { ...NOTHING_CONTINUED, channelWork };
    }
    if (provider === "antigravity") {
      for (const kind of ["STEPS", "OPENSTEPS", "CLOSEDSTEPS", "CLOSEDWORKEDSTEPS", "WORKEDSTEPS", "RESULTSTEPS"])
        nextSteps.push(await readNotesTurns(kind));
      const channelWork = [...(await workInChannel("COMMAND")), ...(await workInChannel("REPLY"))];
      return { ...NOTHING_CONTINUED, nextSteps, channelWork };
    }
    const agent = await createAgent("Relay");
    const threadId = store.list().find((item) => item.id === agent.id)?.threadId;
    if (!threadId) throw new Error("The relay agent has no chat thread.");
    const promptsBefore = (await prompts()).length;
    const errorsBefore = errors.length;
    await runCauseEffect(agents.sendMessage({ agentId: agent.id, text: RELAY_REQUEST }));
    const settle = (text: string) =>
      waitForProvider(`the request "${text}" to settle`, () => {
        const found = agents.listQueue(agent.id).deliveries.find((item) => item.text === text);
        return found && SETTLED.includes(found.status) && idle(agent.id) ? found : null;
      });
    const delivery = await settle(RELAY_REQUEST);
    const shown = database.readConversationPage(agent.id, threadId, { type: "latest" }, 200).messages;
    const turnStart = shown.findLastIndex((message) => message.author === "user" && message.text === RELAY_REQUEST);
    const promptCount = (await prompts()).length - promptsBefore;
    const errorsAfterPlan = errors.length;
    await runCauseEffect(agents.sendMessage({ agentId: agent.id, text: UNANSWERED_REQUEST }));
    await settle(UNANSWERED_REQUEST);
    const unansweredErrors = errors.slice(errorsAfterPlan);
    const readTeammateResult = async () => {
      const [quick, slow] = [await createAgent("Quick"), await createAgent("Slow")];
      const errorsBeforeTeam = errors.length;
      await runCauseEffect(agents.sendMessage({ agentId: agent.id, text: `TEAM ${quick.id} ${slow.id}` }));
      const result = await waitForProvider("the turn for the first teammate result to settle", () => {
        const found = agents.listQueue(agent.id).deliveries.find((item) => item.sender.kind === "agent");
        return found && SETTLED.includes(found.status) && idle(agent.id) ? found : null;
      });
      const teammate = {
        status: result.status,
        teammateWorks: !idle(slow.id),
        errors: errors.slice(errorsBeforeTeam),
      };
      await writeFile(release, "");
      await waitForProvider("the slow teammate to end", () => idle(slow.id) && idle(agent.id));
      return teammate;
    };
    const teammateResult = provider === "cursor" ? await readTeammateResult() : null;
    if (provider === "acp")
      for (const kind of ["NOTES", "RESULT", "EMPTY", "FAIL", "STOP", "LATER"])
        nextSteps.push(await readNotesTurns(kind));
    if (provider === "cursor") for (const kind of ["OPENREAD", "DONEREAD"]) nextSteps.push(await readNotesTurns(kind));
    const readMainChatLinkAnswers = async () => {
      const reader = await createAgent("Reader CHAT");
      const answers: (string | null)[] = [];
      agents.messaging.onActivity((activity) => {
        if (activity.type === "finished") answers.push(activity.answer);
      });
      const { connectionId } = agents.messaging.store.ensureConnection("telegram", "bot-e2e", "OpenBot e2e");
      const place = {
        connectionId,
        agentId: reader.id,
        platformChannelId: "chat-e2e",
        threadKey: "chat-e2e",
        isDirect: true,
        title: "Relay chat",
      };
      const { linkId } = agents.messaging.store.ensureLink(place);
      database.connection
        .prepare("UPDATE projection_messaging_threads SET thread_id = ? WHERE link_id = ?")
        .run(store.list().find((item) => item.id === reader.id)?.threadId ?? "", linkId);
      await runCauseEffect(
        agents.messaging.receive({
          ...place,
          text: "READ NOTES",
          sourcePaths: [],
          origin: { authorId: "author-e2e", authorName: "Author", platformMessageId: "message-1" },
          idempotencyKey: "messaging:chat-e2e:message-1",
        }),
      );
      await waitForProvider("the chat app to get the result", () => answers.includes("The notes say hello."));
      return answers;
    };
    const chatAppAnswers = provider === "acp" ? await readMainChatLinkAnswers() : [];
    return {
      status: delivery.status,
      prompts: promptCount,
      errors: errors.slice(errorsBefore, errorsAfterPlan),
      unansweredErrors,
      teammateResult,
      nextSteps,
      shortReplies: [],
      channelWork: [],
      chatAppAnswers,
      notes: shown
        .slice(turnStart + 1)
        .filter(
          (message) =>
            message.itemType === PLAN_CONTINUATION_ITEM_TYPE || message.itemType === TURN_FAILURE_NOTICE_ITEM_TYPE,
        )
        .map((message) => message.text),
    };
  } finally {
    await runCauseEffect(agents.stop()).catch(() => {});
    database.close();
  }
}

const root = await mkdtemp(join(tmpdir(), "openbot-acp-flavor-e2e-"));
const report: Report = {
  passed: false,
  cases: [],
  promptCases: [],
  hermesEmptyReply: [],
  hermesFailures: [],
  hermesRefusals: [],
  cursorConnection: [],
  copilotSessionWork: [],
  copilotErrors: [],
  hermesReasoningBlocks: [],
  resentAnswers: [],
  hermesUnlistedModels: [],
  hermesLateReplies: [],
  hermesHelperSessions: [],
  noWorkNotices: [],
  relayPlanContinuation: null,
  cursorPlanContinuation: null,
  cursorLateSteps: {},
  cursorCommands: {},
  checkedRelay: null,
  checkedOpenCode: null,
  antigravityStepList: null,
  antigravitySubagents: null,
  kiroToolSchema: [],
};
const clients: AgentClient[] = [];

try {
  const workspace = join(root, "workspace");
  await mkdir(workspace);
  const stores: CustomAgentStore[] = [];
  const agents: {
    id: string;
    command: LoadCommand;
    loadError: LoadError;
    outcome: Outcome;
    loads: number;
    log: string;
  }[] = [];
  for (const command of LOAD_COMMANDS) {
    const executable = join(root, "bin", command);
    await installFakeAgent(executable, "session-errors");
    for (const [loadError, expected] of LOAD_ERRORS) {
      const [outcome, loads] = expectedFor(command, loadError, expected);
      const store = new CustomAgentStore({
        path: join(root, `${command}-${loadError}-agents.json`),
        cipher: xorCipher,
      });
      await runCauseEffect(store.load());
      stores.push(store);
      const agent = {
        id: `${command}-${loadError}`,
        command,
        loadError,
        outcome,
        loads,
        log: join(root, `${command}-${loadError}.jsonl`),
      };
      agents.push(agent);
      await runCauseEffect(
        store.save({
          id: agent.id,
          name: agent.id,
          command: executable,
          args: ["acp"],
          env: [
            { name: "FAKE_LOAD_ERROR", value: loadError },
            { name: "FAKE_LOG", value: agent.log },
          ],
          usagePrompt: null,
        }),
      );
    }
  }
  for (const [promptError] of PROMPT_ERRORS) {
    const id = `prompt-${promptError}`;
    const store = new CustomAgentStore({ path: join(root, `${id}-agents.json`), cipher: xorCipher });
    await runCauseEffect(store.load());
    stores.push(store);
    await runCauseEffect(
      store.save({
        id,
        name: id,
        command: join(root, "bin", "other-agent"),
        args: ["acp"],
        env: [
          { name: "FAKE_PROMPT_ERROR", value: promptError },
          { name: "FAKE_LOG", value: join(root, `${id}.jsonl`) },
        ],
        usagePrompt: null,
      }),
    );
  }

  const driver = requireProviderDriver("acp");
  const context = {
    apiKey: () => null,
    customProviders: () => [],
    mcpServers: () => [],
    customAgents: () => stores.flatMap((store) => store.configs()),
  };
  const cli = await runCauseEffect(driver.resolveCli());
  const open = () => {
    const client = driver.createClient(cli, 20_000, context, undefined);
    clients.push(client);
    client.start();
    return client;
  };

  let client = open();
  const threads = new Map<string, string>();
  for (const agent of agents) {
    threads.set(agent.id, await startThread(client, { model: `${agent.id}/default`, cwd: workspace }));
  }
  await runCauseEffect(client.stop());
  client = open();
  const diagnostics: string[] = [];
  client.on("diagnostic", (message) => diagnostics.push(message));
  for (const agent of agents) {
    const threadId = threads.get(agent.id);
    const before = diagnostics.length;
    const resumed = await runCauseEffect(
      client.request("thread/resume", { threadId, model: `${agent.id}/default`, cwd: workspace }, (v) => v),
    ).then(
      () => null,
      (error: unknown) => error,
    );
    const requests = await readJsonl<{ method: string }>(agent.log);
    const result: CaseResult = {
      command: agent.command,
      loadError: agent.loadError,
      loads: requests.filter(({ method }) => method === "session/load" || method === "session/resume").length,
      outcome: resumed === null ? "restored" : isMissingProviderSessionError(resumed, "acp") ? "replaced" : "kept",
      diagnostics: diagnostics.slice(before),
    };
    report.cases.push(result);
    assert.ok(resumed === null || resumed instanceof Error, `${agent.id}: thread/resume works or fails with an error.`);
    assert.equal(result.loads, agent.loads, `${agent.id}: the new process loads the saved session ${agent.loads}x.`);
    assert.equal(result.outcome, agent.outcome, `${agent.id}: the ${agent.loadError} error.`);
    if (agent.outcome !== "kept") {
      assert.deepEqual(result.diagnostics, [], `${agent.id}: a recovered load reports no diagnostic.`);
    }
  }

  for (const [promptError, ended] of PROMPT_ERRORS) {
    const id = `prompt-${promptError}`;
    const model = `${id}/default`;
    const threadId = await startThread(client, { model, cwd: workspace });
    const turn = await runTurn(client, threadId, { model, text: "Hello", timeoutMs: 30_000 });
    const resumed = await runCauseEffect(
      client.request("thread/resume", { threadId, model, cwd: workspace }, (v) => v),
    ).then(
      () => null,
      (error: unknown) => error,
    );
    const requests = await readJsonl<{ method: string }>(join(root, `${id}.jsonl`));
    const result: PromptCaseResult = {
      promptError,
      status: turn.status,
      error: turn.error,
      loadedAgain: requests.some((request) => request.method === "session/load"),
      missingSession: isMissingProviderSessionError(resumed, "acp"),
    };
    report.promptCases.push(result);
    const sendAgain = sourceText("error.provider.acpTurnStuck", { provider: id });
    assert.equal(result.status, "failed", `${id}: the refused prompt fails the turn.`);
    assert.equal(result.error === sendAgain, ended, `${id}: the turn error tells the user to send again.`);
    assert.equal(result.missingSession, ended, `${id}: the next send ${ended ? "opens a new" : "keeps the"} session.`);
    if (ended) assert.equal(result.loadedAgain, false, `${id}: OpenBot does not load the ended session again.`);
  }

  const hermes = join(root, "hermes", "bin", "hermes");
  await installFakeAgent(hermes, "hermes-empty-reply", { FAKE_LOG: join(root, "hermes.jsonl") });
  for (const command of ["/opt/hermes/bin/hermes-acp", "C:\\hermes\\bin\\hermes-acp.cmd"])
    assert.equal(customAgentFlavor(command), customAgentFlavor("hermes"), `${command} gets the custom Hermes rules.`);
  for (const entry of HERMES_FLAVORS) {
    const hermesClient = new AcpAgentClient({ executable: hermes, version: "0.23.3", source: "managed" }, 20_000, {
      provider: entry.provider,
      flavor: entry.flavor,
      argv: ["acp"],
      env: {},
      label: HERMES_LABEL,
      signInMessage: "Sign in to the fake Hermes.",
      redactValues: () => ["test-secret-value"],
    });
    clients.push(hermesClient);
    hermesClient.start();
    const threadId = await startThread(hermesClient, { cwd: workspace });
    for (const turn of HERMES_TURNS) {
      const result = await runTurn(hermesClient, threadId, {
        text: turn.prompt,
        answerOptional: turn.answerOptional,
        taskUpdate: "taskUpdate" in turn,
        timeoutMs: 30_000,
      });
      report.hermesEmptyReply.push({
        flavor: entry.name,
        prompt: turn.prompt,
        answerOptional: turn.answerOptional,
        taskUpdate: "taskUpdate" in turn,
        ...result,
      });
      const name = `${entry.name} Hermes, ${turn.prompt}${turn.answerOptional ? ", answer optional" : ""}`;
      assert.equal(result.status, turn.status, `${name}: the turn status.`);
      assert.equal(result.reply, turn.reply, `${name}: the Hermes empty-reply notice is not the agent's reply.`);
      assert.equal(result.error, turn.error, `${name}: the turn error.`);
    }
    let cause: string | null = null;
    let reportOnly = false;
    hermesClient.on("notification", (n) => {
      if (n.method === "item/completed" && getRecord(n.params, "item")?.failureReport === true) reportOnly = true;
      if (n.method === "error") cause = getString(n.params, "causeCode");
    });
    const failedUpdate = await runTurn(hermesClient, threadId, {
      text: "FAIL:timeout",
      answerOptional: true,
      taskUpdate: true,
      timeoutMs: 10_000,
    });
    assert.equal(failedUpdate.status, "failed");
    assert.equal(cause, "timeout");
    for (const [reason, expected] of HERMES_FAILURES) {
      cause = null;
      reportOnly = false;
      const result = await runTurn(hermesClient, threadId, { text: `FAIL:${reason}`, timeoutMs: 10_000 });
      report.hermesFailures.push({ flavor: entry.name, reason, cause });
      assert.equal(result.status, "failed", reason);
      assert.equal(cause, expected, `${entry.name} ${reason}: ${result.error}`);
      assert.equal(reportOnly, HERMES_REPORTS_ONLY.has(reason), `${entry.name} ${reason}: the reply is only a report.`);
      assert.ok(result.error);
      if (reason.startsWith("CREDITS") && expected === "billing") assert.match(result.error, /HTTP 4\d\d: /u);
      assert.doesNotMatch(result.error, /test-secret-value|admitted_turn_failed|__proto__/u);
      if (expected === "provider_internal_error")
        assert.equal(result.error, sourceText("error.provider.hermesTurnFailed"));
      else assert.notEqual(result.error, sourceText("error.provider.hermesTurnFailed"));
      if (reason === "SECRET") assert.match(result.error, /HTTP 403 \[redacted\]/u);
      if (reason === "PARTIAL_FAILURE") assert.match(result.reply, /^I checked one service\./u);
    }
    for (const [reason, expected] of HERMES_REPLY_CASES) {
      cause = null;
      const result = await runTurn(hermesClient, threadId, {
        text: `LEGACY:${reason}`,
        answerOptional: reason === "LIMIT",
        timeoutMs: 10_000,
      });
      report.hermesFailures.push({ flavor: entry.name, reason: `LEGACY:${reason}`, cause });
      assert.equal(result.status, expected ? "failed" : "completed", reason);
      assert.equal(cause, expected, reason);
      if (!expected) {
        assert.match(result.reply, /Provider said: HTTP 403/u);
        assert.equal(result.error, null);
      } else {
        assert.equal(result.reply, "", reason);
        assert.match(result.error ?? "", /HTTP [45]\d\d/u);
        assert.doesNotMatch(result.error ?? "", /test-secret-value/u);
        if (reason === "BUSY") assert.match(result.error ?? "", /\[redacted\]/u);
        if (reason === "MODEL")
          assert.equal(
            result.error,
            sourceText("error.provider.hermesProviderFailed", { detail: "HTTP 404: model 'scripted' not found" }),
          );
      }
    }
    for (const [prompt, answer, thoughts] of HERMES_REASONING_BLOCK_CASES) {
      const result = { ...(await runItemsTurn(hermesClient, threadId, `BLOCK:${prompt}`)), flavor: entry.name };
      report.hermesReasoningBlocks.push(result);
      const name = `${entry.name} Hermes, reasoning block ${prompt}`;
      assert.equal(result.status, "completed", `${name}: the turn status.`);
      assert.deepEqual(result.answers, [answer], `${name}: the reply holds only the answer.`);
      assert.deepEqual(result.thoughts, thoughts, `${name}: the thinking stays a separate step.`);
    }
    const notice = { ...(await runItemsTurn(hermesClient, threadId, "BLOCK:NOTICE")), flavor: entry.name };
    report.hermesReasoningBlocks.push(notice);
    assert.equal(notice.status, "failed", `${entry.name} Hermes, empty-reply notice after a reasoning block.`);
    assert.equal(notice.error, NO_ANSWER, `${entry.name} Hermes, empty-reply notice after a reasoning block.`);
    assert.deepEqual(notice.answers, [], `${entry.name} Hermes, the notice is not the agent's reply.`);
    const recovery = await runTurn(hermesClient, threadId, { text: "ANSWER", timeoutMs: 10_000 });
    assert.deepEqual(recovery, { status: "completed", reply: "Done.", error: null });
    for (const refusal of HERMES_REFUSALS) {
      const start = await startThread(hermesClient, { cwd: join(workspace, `REFUSE-${refusal.name}`) }).then(
        () => "started",
        (error: unknown) => (error instanceof Error ? error.message : String(error)),
      );
      const turn = await runTurn(hermesClient, threadId, { text: `REFUSE-${refusal.name}`, timeoutMs: 10_000 });
      report.hermesRefusals.push({ flavor: entry.name, name: refusal.name, start, turn: turn.error });
      const name = `${entry.name} Hermes, ${refusal.name}`;
      assert.ok(start.includes(refusal.start), `${name} before the message: ${start}`);
      assert.ok(turn.error?.includes(refusal.turn), `${name} during the message: ${turn.error}`);
    }
    cause = null;
    const lost = await runTurn(hermesClient, threadId, { text: "FAIL:GATEWAY", timeoutMs: 10_000 });
    assert.equal(lost.error, HERMES_LOST);
    assert.equal(cause, "network");
  }

  const kiro = join(root, "kiro", "bin", "kiro-cli");
  await installFakeAgent(kiro, "kiro-tool-schema");
  const kiroStore = new CustomAgentStore({ path: join(root, "kiro-agents.json"), cipher: xorCipher });
  for (const entry of KIRO_CASES) {
    await runCauseEffect(
      kiroStore.save({
        id: entry.id,
        name: KIRO_LABEL,
        command: kiro,
        args: [...entry.args],
        env: [],
        usagePrompt: null,
      }),
    );
  }
  const kiroClient = driver.createClient(
    cli,
    20_000,
    { ...context, customAgents: () => kiroStore.configs() },
    undefined,
  );
  clients.push(kiroClient);
  kiroClient.start();
  const kiroGuidance = sourceText("error.provider.kiroNeedsV3Engine", { provider: KIRO_LABEL });
  for (const entry of KIRO_CASES) {
    const model = `${entry.id}/default`;
    const threadId = await startThread(kiroClient, { model, cwd: workspace });
    const result = await runTurn(kiroClient, threadId, { model, timeoutMs: 30_000 });
    report.kiroToolSchema.push({ args: entry.args.join(" "), status: result.status, error: result.error });
    const name = `Kiro CLI with "${entry.args.join(" ")}"`;
    assert.equal(result.status, "failed", `${name}: the refused turn fails.`);
    if (entry.guided) {
      assert.equal(result.error, kiroGuidance, `${name}: the user is told to run Kiro on its v3 engine.`);
    } else {
      assert.ok(result.error?.includes(KIRO_SCHEMA_REFUSAL), `${name}: an engine that the user chose keeps the error.`);
    }
  }

  for (const { command, agentName, resends } of RESENT_AGENTS) {
    const executable = join(root, "resent", command);
    await installFakeAgent(executable, "hermes-empty-reply", { FAKE_AGENT_NAME: agentName });
    const client = new AcpAgentClient({ executable, version: "1.0.3", source: "managed" }, 20_000, {
      provider: "acp",
      flavor: customAgentFlavor(executable),
      argv: ["acp"],
      env: {},
      label: "Custom agent",
      signInMessage: "Sign in to the fake agent.",
    });
    clients.push(client);
    client.start();
    const threadId = await startThread(client, { cwd: workspace });
    for (const [prompt, answer, received] of RESENT_CASES)
      for (const ids of ["ID", "NO_ID"]) {
        const result = await runItemsTurn(client, threadId, `RESENT:${prompt}:${ids}`);
        report.resentAnswers.push({ command, prompt: `${prompt}:${ids}`, answers: result.answers });
        const name = `${command} (${agentName}), ${prompt}, ${ids}`;
        assert.deepEqual(result.answers, [resends ? answer : received], `${name}: the saved answer.`);
      }
  }

  report.hermesHelperSessions = await Promise.all(
    HERMES_SESSION_AGENTS.map((agent) =>
      runHermesHelperSessions(join(root, `hermes-sessions-${agent.name.replaceAll(" ", "-")}`), workspace, agent),
    ),
  );
  for (const [index, agent] of HERMES_SESSION_AGENTS.entries()) {
    const found = report.hermesHelperSessions[index];
    const prefix = HERMES_DELETE_PREFIXES[agent.name];
    assert.equal(found?.created, 8, `${agent.name}: one chat, three helpers and four model lists open a session.`);
    assert.ok(found.chatKept, `${agent.name}: the chat session stays.`);
    assert.equal(found.chatReply, "Done.", `${agent.name}: the chat goes on.`);
    assert.equal(found.helperReply, "Done.", `${agent.name}: the helper answers.`);
    assert.ok(found.failedHelper, `${agent.name}: the failed helper reports its failure.`);
    assert.equal(found.kept, agent.name === "hermes-acp" ? 8 : 1, `${agent.name}: the sessions that stay.`);
    assert.equal(found.commands.length, prefix ? 8 : 0, `${agent.name}: seven deletes and one repeat.`);
    assert.ok(
      found.commands.every((command) => command.startsWith(prefix ?? "none")),
      `${agent.name}: the delete uses the profile of the agent.`,
    );
  }

  for (const [argv, profile] of [
    [
      ["acp", "-p", "work"],
      ["-p", "work"],
    ],
    [["acp", "--profile=work"], ["--profile=work"]],
    [
      ["-p", "work", "-m", "scripted", "acp"],
      ["-p", "work"],
    ],
  ] as const)
    assert.deepEqual(
      customAgentFlavor("hermes").sessionDeleteCommand?.argv(argv, "local-1"),
      [...profile, "sessions", "delete", "local-1", "--yes"],
      `hermes ${argv.join(" ")}: the delete uses the profile of the agent.`,
    );

  report.hermesLateReplies = await Promise.all(
    HERMES_LATE_AGENTS.map((agent) => runHermesLateReply(join(root, `hermes-late-${agent.name}`), workspace, agent)),
  );
  for (const [index, agent] of HERMES_LATE_AGENTS.entries()) {
    const late = report.hermesLateReplies[index];
    const name = `${agent.name} agent, a reply after the turn ended`;
    assert.deepEqual(
      late?.lateTurns.map(({ status, text }) => ({ status, text })),
      agent.shown ? [{ status: "completed", text: HERMES_LATE_REPLY }] : [],
      `${name}: only the new message opens a turn.`,
    );
    assert.deepEqual(
      late?.heldAfter,
      { INLINE: false, COMMAND: agent.shown, DELEGATE: agent.shown },
      `${name}: only background work of Hermes holds the session.`,
    );
    if (!agent.shown) continue;
    assert.equal(late?.afterStop?.lateTurns, 1, `${name}: a stopped late turn does not come back.`);
    assert.match(late?.afterStop?.permission ?? "", /cancelled/u, `${name}: a stopped late turn gets no approval.`);
    assert.equal(late?.afterStop?.nextReply, "PONG", `${name}: the next reply has no text of the stopped turn.`);
    assert.equal(late?.afterStop?.laterTurns, 1, `${name}: a reply after the next message shows again.`);
  }

  for (const entry of HERMES_FLAVORS) {
    const executable = join(root, `hermes-unlisted-${entry.name}`, "bin", "hermes");
    const log = join(root, `hermes-unlisted-${entry.name}.jsonl`);
    await installFakeAgent(executable, "hermes-unlisted-model", { FAKE_LOG: log });
    const client = new AcpAgentClient({ executable, version: "0.23.5", source: "managed" }, 20_000, {
      provider: entry.provider,
      flavor: entry.flavor,
      argv: ["acp"],
      env: {},
      label: HERMES_LABEL,
      signInMessage: "Sign in to the fake Hermes.",
    });
    clients.push(client);
    client.start();
    const accepted = await startThread(client, { cwd: workspace, model: HERMES_ACCEPTED_MODEL });
    const turns = [
      await runTurn(client, accepted, { model: HERMES_ACCEPTED_MODEL, timeoutMs: 10_000 }),
      await runTurn(client, accepted, { model: HERMES_ACCEPTED_MODEL, timeoutMs: 10_000 }),
    ];
    const refusals: HermesUnlistedModel["refusals"] = {};
    for (const model of Object.keys(HERMES_REFUSED_MODELS)) {
      const refused = await startThread(client, { cwd: workspace, model });
      refusals[model] = await runTurn(client, refused, { model, timeoutMs: 10_000 }).then(
        () => null,
        (error: unknown) => String(error),
      );
    }
    const allSets = await readJsonl<{ sessionId: string; value: string }>(log);
    const sets = allSets.filter(({ sessionId }) => sessionId === accepted);
    const probeSession = allSets.find(({ sessionId }) => sessionId.endsWith("-1"))?.sessionId;
    report.hermesUnlistedModels.push({
      flavor: entry.name,
      ranOn: turns.map(({ reply }) => reply),
      sets: sets.length,
      refusals,
    });
    assert.deepEqual(
      turns.map(({ status, reply }) => ({ status, reply })),
      Array(2).fill({ status: "completed", reply: HERMES_ACCEPTED_MODEL }),
      `${entry.name} Hermes: a model that the session leaves out runs when Hermes accepts it.`,
    );
    assert.equal(sets.length, 1, `${entry.name} Hermes: the next turn does not set the same model again.`);
    assert.ok(
      !allSets.some(({ sessionId, value }) => sessionId !== probeSession && value === HERMES_NEVER_ASKED_MODEL),
      `${entry.name} Hermes: OpenBot does not ask for a model that Hermes would send to its default endpoint.`,
    );
    for (const [model, reason] of Object.entries(HERMES_REFUSED_MODELS))
      assert.equal(
        refusals[model],
        `ProviderModelNotOfferedError: ${sourceText("error.provider.acpModelNotOffered", { provider: HERMES_LABEL, model })}`,
        `${entry.name} Hermes: ${reason} keeps the clear message and can move to the backup.`,
      );
  }

  for (const flavor of NO_WORK_FLAVORS) {
    const client = new AcpAgentClient({ executable: hermes, version: "0.23.3", source: "managed" }, 20_000, {
      provider: "acp",
      flavor: customAgentFlavor(flavor),
      argv: ["acp"],
      env: {},
      label: "Custom agent",
      signInMessage: "Sign in to the fake agent.",
      redactValues: () => ["test-secret-value"],
    });
    clients.push(client);
    client.start();
    const threadId = await startThread(client, { cwd: workspace });
    let cause: string | null = null;
    client.on("notification", (n) => {
      if (n.method === "error") cause = getString(n.params, "causeCode");
    });
    if (flavor === "hermes") {
      cause = null;
      const resent = await runTurn(client, threadId, { text: `NOWORK:${RESENT_NOTICE}`, timeoutMs: 10_000 });
      report.noWorkNotices.push({ flavor, reply: RESENT_NOTICE, status: resent.status, cause, error: resent.error });
      assert.equal(resent.status, "failed", "custom hermes: a notice that is streamed and then sent again fails.");
      assert.equal(cause, "context_too_long", "custom hermes: the cause of the resent notice.");
      assert.equal(resent.error, BUDGET_NOTICE, "custom hermes: the resent notice is the turn error once.");
    }
    for (const [reply, expectedCause, expectedError] of NO_WORK_CASES) {
      cause = null;
      const result = await runTurn(client, threadId, { text: `NOWORK:${reply}`, timeoutMs: 10_000 });
      report.noWorkNotices.push({ flavor, reply, status: result.status, cause, error: result.error });
      const name = `custom ${flavor}, ${reply}`;
      assert.equal(result.status, expectedCause ? "failed" : "completed", `${name}: the turn status.`);
      assert.equal(cause, expectedCause, `${name}: the failure cause.`);
      assert.equal(result.error, expectedError, `${name}: the turn error is the provider notice.`);
      if (expectedCause) assert.equal(result.reply, "", `${name}: the notice is not the agent's reply.`);
      else assert.ok(result.reply.length > 0, `${name}: the answer stays the agent's reply.`);
    }
  }

  const cursor = join(root, "cursor", "cursor-agent");
  await installFakeAgent(cursor, "acp-plan-relay", { FAKE_LOG: join(root, "cursor.jsonl") });
  const cursorClient = new AcpAgentClient({ executable: cursor, version: CURSOR_VERSION, source: "managed" }, 20_000, {
    provider: "cursor",
    flavor: CURSOR_FAKE_FLAVOR,
    argv: ["acp"],
    env: {},
    label: "Cursor",
    signInMessage: "Sign in to the fake Cursor.",
  });
  clients.push(cursorClient);
  cursorClient.start();
  const cursorThread = await startThread(cursorClient, { cwd: workspace });
  let cursorCause: string | null = null;
  cursorClient.on("notification", (n) => {
    if (n.method === "error") cursorCause = getString(n.params, "causeCode");
    const step = n.method === "item/completed" ? getRecord(n.params, "item") : null;
    const stepId = getString(step, "type") === "toolCall" ? getString(step, "id") : null;
    if (stepId) report.cursorLateSteps[stepId] = getString(step, "status");
  });
  for (const [name, text, lost] of CURSOR_CONNECTION_CASES) {
    cursorCause = null;
    const result = await runTurn(cursorClient, cursorThread, { text, timeoutMs: 10_000 });
    report.cursorConnection.push({ name, cause: cursorCause, ...result });
    assert.equal(result.status, lost ? "failed" : "completed", `Cursor ${name}: the turn status.`);
    assert.equal(cursorCause, lost ? "network" : null, `Cursor ${name}: the failure cause.`);
    assert.equal(result.error, lost ? CURSOR_LOST : null, `Cursor ${name}: the turn error.`);
    assert.equal(result.reply.trim(), lost ? "" : text.slice("SAY:".length), `Cursor ${name}: the agent's reply.`);
  }

  for (const [name, text, cause, error] of CURSOR_PROVIDER_CASES) {
    cursorCause = null;
    const result = await runTurn(cursorClient, cursorThread, { text, timeoutMs: 10_000 });
    report.cursorConnection.push({ name, cause: cursorCause, ...result });
    assert.equal(result.status, cause ? "failed" : "completed", `Cursor ${name}: the turn status.`);
    assert.equal(cursorCause, cause, `Cursor ${name}: the failure cause.`);
    assert.equal(result.error, error, `Cursor ${name}: the turn error.`);
    assert.equal(result.reply.trim(), cause ? "" : text.slice("SAY:".length), `Cursor ${name}: the agent's reply.`);
  }

  for (const [name, notice, key] of CURSOR_PLAN_CASES) {
    cursorCause = null;
    const result = await runTurn(cursorClient, cursorThread, { text: `CHUNK:${notice}`, timeoutMs: 10_000 });
    report.cursorConnection.push({ name, cause: cursorCause, ...result });
    assert.equal(result.status, key ? "failed" : "completed", `Cursor ${name}: the turn status.`);
    assert.equal(cursorCause, key ? "usage_limit" : null, `Cursor ${name}: the failure cause.`);
    assert.equal(result.error, key && sourceText(key, { provider: "Cursor" }), `Cursor ${name}: the turn error.`);
    assert.equal(result.reply.trim(), key ? "" : notice, `Cursor ${name}: the agent's reply.`);
  }

  cursorCause = null;
  const followUp = await runTurn(cursorClient, cursorThread, {
    text: `SAY:Error: ${CURSOR_MISSING_RESOURCE}THEN:${CURSOR_FOLLOW_UP}`,
    timeoutMs: 10_000,
  });
  report.cursorConnection.push({ name: "follow-up after a provider error", cause: cursorCause, ...followUp });
  assert.equal(followUp.status, "completed", "Cursor follow-up after a provider error: the turn completes.");
  assert.equal(followUp.error, null, "Cursor follow-up after a provider error: no turn error.");
  assert.equal(followUp.reply.trim(), CURSOR_FOLLOW_UP, "Cursor follow-up after a provider error: the agent's reply.");

  const declineCommand = ({ id }: { id: string | number }) => cursorClient.respond(id, { decision: "decline" });
  const readCommand = (n: { method: string; params: unknown }) => {
    const step = n.method === "item/completed" ? getRecord(n.params, "item") : null;
    const stepId = getString(step, "type") === "toolCall" ? getString(step, "id") : null;
    if (stepId) report.cursorCommands[stepId] = { status: getString(step, "status"), error: getString(step, "error") };
  };
  cursorClient.on("request", declineCommand);
  cursorClient.on("notification", readCommand);
  await runTurn(cursorClient, cursorThread, { text: "COMMANDRESULTS", timeoutMs: 10_000 });
  cursorClient.off("request", declineCommand);
  cursorClient.off("notification", readCommand);
  report.cursorLateSteps = {};
  const finished = { status: "completed", error: null };
  assert.deepEqual(
    report.cursorCommands,
    {
      "no-result": { status: "failed", error: sourceText("error.provider.cursorCommandNoResult") },
      declined: finished,
      "no-output": finished,
      "exit-1": finished,
      stdin: finished,
    },
    "Cursor: only a command that ended with no result, and that nobody declined, is a failed step.",
  );

  for (const { name: flavorName, provider, flavor } of COPILOT_FLAVORS) {
    const copilot = new AcpAgentClient({ executable: cursor, version: "1.0.129", source: "managed" }, 20_000, {
      provider,
      flavor,
      argv: ["--acp"],
      env: {},
      label: "Copilot",
      signInMessage: "Sign in to the fake Copilot.",
    });
    clients.push(copilot);
    copilot.start();
    const copilotThread = await startThread(copilot, { cwd: workspace });
    let copilotCause: string | null = null;
    copilot.on("notification", (n) => {
      if (n.method === "error") copilotCause = getString(n.params, "causeCode");
    });
    for (const [name, text, cause, error, reply] of COPILOT_ERROR_CASES) {
      copilotCause = null;
      const result = await runTurn(copilot, copilotThread, { text, timeoutMs: 10_000 });
      report.copilotErrors.push({
        flavor: flavorName,
        name,
        cause: copilotCause,
        status: result.status,
        error: result.error,
      });
      assert.equal(result.status, cause ? "failed" : "completed", `${flavorName} Copilot ${name}: the turn status.`);
      assert.equal(copilotCause, cause, `${flavorName} Copilot ${name}: the failure cause.`);
      assert.equal(result.error, error, `${flavorName} Copilot ${name}: the turn error.`);
      assert.equal(result.reply, reply, `${flavorName} Copilot ${name}: the agent's reply.`);
    }
  }

  const copilotWork = join(root, "copilot-work", "copilot");
  await installFakeAgent(copilotWork, "copilot-session-work");
  report.copilotSessionWork = await Promise.all(
    COPILOT_FLAVORS.map(({ name, provider, flavor }) =>
      runCopilotSessionWork(name, copilotWork, workspace, provider, flavor),
    ),
  );

  for (const kind of ["OPENREAD", "DONEREAD"]) {
    const lateStepThread = await startThread(cursorClient, { cwd: workspace });
    await runTurn(cursorClient, lateStepThread, { text: `READ ${kind}`, timeoutMs: 10_000 });
  }
  assert.deepEqual(
    report.cursorLateSteps,
    { "late-read-OPENREAD": "interrupted", "late-read-DONEREAD": "completed" },
    "Cursor: a step that is still open when the turn completes ends as interrupted.",
  );

  report.relayPlanContinuation = await runRelayPlanContinuation(root, "acp", RELAY_MODEL);
  report.checkedRelay = await runRelayPlanContinuation(root, "acp", RELAY_MODEL, true);
  report.checkedOpenCode = await runRelayPlanContinuation(root, "opencode", "relay", true);
  report.cursorPlanContinuation = await runRelayPlanContinuation(root, "cursor", "relay");
  report.antigravityStepList = await runRelayPlanContinuation(root, "antigravity", "relay");
  report.antigravitySubagents = await runRelayPlanContinuation(
    root,
    "antigravity",
    "relay",
    false,
    ANTIGRAVITY_WAKING_AFTER_PROMPT,
  );
  for (const { kind, desktop, phone, preview } of report.antigravityStepList.nextSteps) {
    const laterResult = new Map([
      ["WORKEDSTEPS", "I marked OPS-12 as done."],
      ["RESULTSTEPS", "The plan was updated on 3 May."],
    ]).get(kind);
    const shown = laterResult ? ["Part 1 is ready.", laterResult] : ["The notes say hello."];
    assert.deepEqual(desktop, shown, `${kind}: the desktop chat shows the reply before the last step list.`);
    assert.deepEqual(phone, shown, `${kind}: the phone chat shows the reply before the last step list.`);
    assert.equal(preview, shown.at(-1), `${kind}: the preview shows the reply.`);
  }
  const reply = "The notes say hello.";
  const stepsWithoutAnswer = sourceText("error.provider.channelStepsWithoutAnswer", { provider: "Gemini" });
  assert.deepEqual(
    [...report.antigravitySubagents.channelWork, ...report.antigravityStepList.channelWork],
    [
      { kind: "SUBAGENT", state: "completed", error: null, shown: [], failures: 0 },
      { kind: "BLANK", state: "failed", error: stepsWithoutAnswer, shown: [], failures: 1 },
      { kind: "BLANK", state: "completed", error: null, shown: [reply], failures: 1 },
      { kind: "COMMAND", state: "completed", error: null, shown: [reply], failures: 0 },
      { kind: "REPLY", state: "completed", error: null, shown: [reply], failures: 0 },
    ],
    "Gemini: only a blank answer with no work left stops the channel task, and Continue runs it again.",
  );
  for (const [provider, plan] of [
    ["Relay", report.relayPlanContinuation],
    ["Cursor", report.cursorPlanContinuation],
  ] as const) {
    const name = `${provider} plan`;
    assert.equal(plan.status, "completed", `${name}: the request ends as completed.`);
    assert.equal(plan.prompts, 2, `${name}: the agent gets the request and one automatic continuation.`);
    assert.deepEqual(plan.errors, [], `${name}: the empty automatic continuation shows no error.`);
    assert.deepEqual(
      plan.notes,
      [sourceText("status.agent.planContinues", { current: 1, limit: 30 }), sourceText("status.agent.planStopped")],
      `${name}: the chat shows the continuation and the plan stop, with no retry warning.`,
    );
    assert.deepEqual(
      plan.unansweredErrors,
      [sourceText("error.provider.acpNoAnswer", { provider })],
      `${provider}: a user message with no answer shows the no-answer error.`,
    );
  }
  assert.deepEqual(
    report.cursorPlanContinuation.teammateResult,
    { status: "completed", teammateWorks: true, errors: [] },
    "Cursor: an empty turn for a teammate result ends quietly while another teammate still works.",
  );

  const noAnswer = sourceText("error.provider.opencodeReasoningWithoutAnswer");
  const continued = { status: "completed", shown: ["final_answer: The report was sent."], errors: [] };
  assert.deepEqual(
    report.checkedOpenCode.shortReplies,
    [
      { requests: ["DOT FIRST"], status: "failed", shown: [`turn-failure-notice: ${noAnswer}`], errors: [noAnswer] },
      { requests: ["DOT WORK", "DOT NEXT"], ...continued },
      {
        requests: ["DOT WORK", "DOT DONE"],
        status: "completed",
        shown: [`no-answer-notice: ${noAnswer}`],
        errors: [noAnswer],
      },
      { requests: ["DOT STEP"], ...continued, shown: ["final_answer: .", ...continued.shown] },
      {
        requests: ["DOT WORK", "DOT DONE"],
        status: "completed",
        shown: [`no-answer-notice: ${noAnswer}`],
        errors: [],
      },
      {
        requests: ["The first part is done.", "All parts are done."],
        status: "completed",
        shown: [],
        errors: [],
      },
    ],
    "OpenCode: a reply of only punctuation continues through the finish check, or shows the no-answer notice, which a thread does not report to the main chat. It ends quietly for a second result of a handled request.",
  );

  const lateReads = new Map(report.cursorPlanContinuation.nextSteps.map((found) => [found.kind, found]));
  for (const [kind, shown, preview, step] of [
    ["OPENREAD", [reply], reply, "unfinished"],
    ["DONEREAD", [], "READ DONEREAD", "finished"],
  ] as const) {
    const found = lateReads.get(kind);
    assert.deepEqual(found?.desktop, shown, `Cursor ${kind}: the messages of the desktop chat.`);
    assert.deepEqual(found?.phone, shown, `Cursor ${kind}: the messages of the phone chat.`);
    assert.deepEqual(found?.notes, shown.length > 0 ? [] : [reply], `Cursor ${kind}: the step notes.`);
    assert.equal(found?.preview, preview, `Cursor ${kind}: the preview of the chat list.`);
    assert.deepEqual(found?.steps, [step], `Cursor ${kind}: the saved step.`);
  }

  const announced = (part: number) => `The user wants the notes. Now I will check part ${part} of the file.`;
  const results = [1, 2, 3, 4].map((part) => `Part ${part} costs 42 EUR. Now I will check the next part.`);
  const checkedSteps = new Map(report.checkedRelay.nextSteps.map((found) => [found.kind, found]));
  const nextSteps = new Map(report.relayPlanContinuation.nextSteps.map((found) => [found.kind, found]));
  for (const [kind, shown, hiddenNotes] of [
    ["NOTES", ["The notes say hello."], 4],
    ["RESULT", [...results, "The notes say hello."], 0],
    ["EMPTY", [announced(5)], 4],
    ["FAIL", [announced(3)], 2],
    ["STOP", [announced(2)], 1],
    ["LATER", [announced(3), "ANSWER this first", "Done."], 1],
  ] as const) {
    const found = nextSteps.get(kind);
    assert.ok(found, `${kind}: the case ran.`);
    const rows = (texts: readonly string[]) => (kind === "LATER" ? texts.toSorted() : texts);
    assert.deepEqual(rows(found.desktop), rows(shown), `${kind}: the messages of the desktop chat.`);
    assert.deepEqual(rows(found.phone), rows(shown), `${kind}: the messages of the phone chat.`);
    assert.equal(found.hiddenNotes, hiddenNotes, `${kind}: the agent knows which messages do not stay in the chat.`);
    assert.ok(found.preview === shown.at(-1), `${kind}: the preview shows the answer.`);
  }
  const prices = [1, 2, 3, 4].map(
    (part) => `The user asked for the price of part ${part} and it is 42 EUR. Now I will check the next part.`,
  );
  for (const [kind, shown] of [
    ["NOTES", ["The notes say hello."]],
    ["QUOTE", ["The notes say hello."]],
    ["PLAN", ["The notes say hello."]],
    ["PRICE", [...prices, "The notes say hello."]],
  ] as const) {
    const found = checkedSteps.get(kind);
    assert.deepEqual(found?.desktop, shown, `${kind} with a finish check: the messages of the desktop chat.`);
    assert.deepEqual(found?.phone, shown, `${kind} with a finish check: the messages of the phone chat.`);
  }
  const announcements = [2, 3, 4, 5].map(announced);
  const kept = nextSteps.get("NOTES");
  assert.deepEqual(
    kept?.notes.filter((note) => note.startsWith("The user")),
    announcements,
    "The announcements are step notes.",
  );
  assert.deepEqual(
    kept?.checked,
    [...announcements, "The notes say hello."],
    "The finish check gets the announcements.",
  );
  assert.deepEqual(
    report.relayPlanContinuation.chatAppAnswers,
    [...announcements, "The notes say hello."],
    "A chat app linked to the main chat gets the text of each turn, and no missing answer.",
  );
  for (const note of announcements) assert.ok(kept?.history.includes(note), "The agent can read its announcements.");

  report.passed = true;
} finally {
  await stopClients(clients);
  await rm(root, { recursive: true, force: true });
  await mkdir(OUT, { recursive: true });
  await writeFile(join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
}
