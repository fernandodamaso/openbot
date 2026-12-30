import assert from "node:assert/strict";
import { EventEmitter, on, once } from "node:events";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { setImmediate } from "node:timers/promises";
import { agentProviderDescriptor } from "@openbot/contracts/agent-providers";
import type { AgentPromptQuestion, AgentSummary, VoiceLiveEvent } from "@openbot/contracts/ipc";
import { liveVoiceLanguages } from "@openbot/contracts/team-protocol/live-voice-v1";
import { sourceText } from "@openbot/i18n/source";
import { redactSecrets, redactText } from "@openbot/logging";
import { userErrorMessage } from "@openbot/user-errors";
import { Deferred, Effect, Schema } from "effect";
import { deliveryPromptInput } from "../src/backend/agent/delivery-content";
import { LiveVoice, type LiveVoiceRelayed, type LiveVoiceReply } from "../src/backend/agent/live-voice";
import type { AgentClient, DiagnosticOrigin } from "../src/backend/agent-client";
import { redactMcpValues } from "../src/backend/mcp-redaction";
import {
  type AppServerNotification,
  type AppServerRequest,
  getRecord,
  getString,
  isRecord,
  type RequestId,
  type ResponseDecoder,
} from "../src/backend/protocol";
import { ProviderClientOperationError } from "../src/backend/provider-client-effects";
import { startProviderLog } from "../src/main/provider-log";
import { appendRemoteDiagnosticLog } from "../src/main/remote-diagnostics";

const OUT = resolve(import.meta.dirname, "../.openbot-build/live-voice-context-request-e2e");
const LOGS = join(OUT, "logs");
const WORKSPACE = join(OUT, "workspace");
const SPEECH_REFUSED = "The voice refused private-value.";
const SUMMARY_FAILED = "The summary failed for private-value.";
const THREAD = "voice";
const decodeQuotedAnswer = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.String));

const agent = {
  id: "voice-context-agent",
  name: "Voice context",
  title: "",
  description: "",
  notifications: false,
  provider: "codex",
  model: "gpt-5.5",
  reasoningEffort: "low",
  threadId: "voice-context-chat",
  workspacePath: WORKSPACE,
  preview: "",
  updatedAt: null,
  avatarSeed: "voice-context",
  avatarHue: null,
  avatarUrl: null,
} satisfies AgentSummary;

const RELAY_CONTEXT_COPY =
  "# AGENTS.md instructions for /Users/example\n\n<INSTRUCTIONS>\nAlways answer in short sentences.\n" +
  "</INSTRUCTIONS>\n<environment_context>\n  <cwd>/var/folders/openbot-profile-x</cwd>\n  <shell>zsh</sh";

interface ClientEvents {
  notification: [AppServerNotification];
  request: [AppServerRequest];
  exit: [Error];
  diagnostic: [string, DiagnosticOrigin?];
  speech: [string];
  interrupt: [string];
  delivery: [LiveVoiceRelayed];
  stopping: [];
  speechWaiting: [];
}

interface CodexVoiceConfig {
  readonly model_provider?: string;
  readonly model_providers?: {
    readonly gateway: { readonly base_url: string; readonly requires_openai_auth: boolean };
  };
  readonly experimental_realtime_ws_base_url?: string;
  readonly openai_base_url?: string;
}

class VoiceServer extends EventEmitter<ClientEvents> implements AgentClient {
  readonly provider = "codex";
  running = false;
  readonly spoken: string[] = [];
  readonly updates: string[] = [];
  readonly answers: string[] = [];
  readonly notes: string[] = [];
  readonly interrupted: string[] = [];
  readonly stopAllowed = Deferred.makeUnsafe<void>();
  threadConfig: ReturnType<typeof getRecord> | null = null;
  threadModel: string | null = null;
  voiceStart: ReturnType<typeof getRecord> | null = null;
  codexConfig: CodexVoiceConfig = {};
  authMethod = "chatgpt";
  managed = false;
  speechGate: Deferred.Deferred<"say" | "refuse"> | null = null;
  keepsTalking = false;
  startError: string | null = null;

  start() {
    this.running = true;
  }

  stop() {
    return Effect.sync(() => {
      this.running = false;
    });
  }

  notify() {}

  request<T>(method: string, params: unknown, decode: ResponseDecoder<T>) {
    return Effect.gen({ self: this }, function* () {
      if (method === "config/read") return decode({ config: this.codexConfig });
      if (method === "getAuthStatus") return decode({ authMethod: this.authMethod });
      if (method === "thread/start") {
        this.threadConfig = getRecord(params, "config");
        this.threadModel = getString(params, "model");
        return decode({ thread: { id: THREAD } });
      }
      if (method === "thread/realtime/start") {
        this.voiceStart = isRecord(params) ? params : null;
        this.managed = isRecord(params) && params.clientManagedHandoffs === true;
        this.emit(
          "notification",
          this.startError
            ? { method: "thread/realtime/error", params: { threadId: THREAD, message: this.startError } }
            : { method: "thread/realtime/sdp", params: { threadId: THREAD, sdp: "answer" } },
        );
      }
      if (method === "thread/realtime/appendSpeech") {
        const speech = getString(params, "text");
        assert.ok(speech);
        const gate = this.speechGate;
        if (gate) {
          this.speechGate = null;
          this.emit("speechWaiting");
          if ((yield* Deferred.await(gate)) === "refuse")
            return yield* new ProviderClientOperationError({ cause: new Error(SPEECH_REFUSED) });
        }
        const label = ["Update", "Final answer", "OpenBot note"].find((name) => speech.startsWith(`${name}: `));
        const text = label ? decodeQuotedAnswer(speech.slice(`${label}: `.length)) : speech;
        if (label === "Update") this.updates.push(text);
        if (label === "Final answer") this.answers.push(text);
        if (label === "OpenBot note") this.notes.push(text);
        this.spoken.push(text);
        this.emit("speech", text);
        if (!this.keepsTalking) this.voiceStops();
      }
      if (method === "turn/interrupt") {
        const turnId = getString(params, "turnId");
        assert.ok(turnId);
        this.interrupted.push(turnId);
      }
      if (method === "thread/realtime/stop") {
        this.emit("stopping");
        yield* Deferred.await(this.stopAllowed);
      }
      return decode({});
    });
  }

  respond() {
    assert.fail("The voice thread cannot use tools.");
  }

  respondError(_id: RequestId) {
    assert.fail("Unexpected tool request.");
  }

  userSays(text: string, final = true) {
    this.emit("notification", {
      method: final ? "thread/realtime/transcript/done" : "thread/realtime/transcript/delta",
      params: { threadId: THREAD, role: "user", ...(final ? { text } : { delta: text }) },
    });
  }

  voiceSays(text: string, final = true) {
    this.emit("notification", {
      method: final ? "thread/realtime/transcript/done" : "thread/realtime/transcript/delta",
      params: { threadId: THREAD, role: "assistant", ...(final ? { text } : { delta: text }) },
    });
  }

  voiceStops() {
    this.voiceSays("");
  }

  handoff(id: string, request: string, threadId = THREAD) {
    this.emit("notification", {
      method: "thread/realtime/itemAdded",
      params: { threadId, item: { type: "handoff_request", handoff_id: id, input_transcript: request } },
    });
  }

  async speechAfter(action: () => void): Promise<string> {
    const speech = once(this, "speech", { signal: AbortSignal.timeout(5_000) });
    action();
    const [text] = await speech;
    return text;
  }
}

const server = new VoiceServer();
const delivered: LiveVoiceRelayed[] = [];
const events: VoiceLiveEvent[] = [];
const summaries: string[] = [];
let summaryText = "Summary with private-value.";
let summaryFails = false;
const prepared: string[] = [];
const routes: { provider: unknown; baseUrl: unknown; model: string | null }[] = [];
let voiceModel: { model: unknown; voice: unknown } | null = null;
const startErrors: { message: string; text: string }[] = [];
const refusals: { signedOut: boolean; message: string; text: string | null }[] = [];
const owner = { memberId: "member", sender: { id: "member", name: "Ana" }, privileged: false };
let answer: LiveVoiceReply | null = { success: true, text: "**Done**." };
let busy = false;
const queuedIds = new Set<string>();
const noticeDelays: Deferred.Deferred<void>[] = [];
const cancelledDelays = new Set<Deferred.Deferred<void>>();
let sendError: Error | null = null;
let sendGate: Deferred.Deferred<void> | null = null;
let signedOut = false;
const pendingCards = new Map<string | number, readonly AgentPromptQuestion[]>();
const cardsSpoken: string[] = [];
let waitingApprovals: string[] = [];
const updateCases: Record<string, string[]> = {};
const unsentCases: Record<string, string> = {};
const afterFailure: Record<string, { repeats: string[]; retry: string[]; retryRepeats: string[] }> = {};
let deliveryTurn = "agent-turn";
const CALLED_THREAD = "task-1";
const threadCall: string[] = [];
const sentTo: (string | null)[] = [];
const voice = new LiveVoice({
  agent: () => agent,
  requireThread: (_agentId, taskId) => {
    if (taskId !== CALLED_THREAD) throw new Error(sourceText("error.backend.threadNotFound"));
  },
  relay: () => Effect.succeed({ client: server, model: agent.model, effort: agent.reasoningEffort }),
  prepare: (agentId) =>
    Effect.sync(() => {
      prepared.push(agentId);
    }),
  send: (agentId, relayed, sender, _privileged, taskId) =>
    Effect.gen(function* () {
      assert.equal(agentId, agent.id);
      assert.deepEqual(sender, owner.sender);
      if (sendError) return yield* Effect.fail({ cause: sendError });
      delivered.push(relayed);
      sentTo.push(taskId);
      if (busy) queuedIds.add(String(delivered.length));
      server.emit("delivery", relayed);
      if (sendGate) {
        yield* Deferred.await(sendGate);
        if (sendError) return yield* Effect.fail({ cause: sendError });
      }
      return String(delivered.length);
    }),
  reply: () => answer,
  joinedAt: () => null,
  turnJoined: () => false,
  unfinished: () => false,
  turn: (id) => (queuedIds.has(id) ? null : deliveryTurn),
  questions: (agentId, turnId, requestId) =>
    agentId === agent.id && ["agent-turn", "card-behind"].includes(turnId)
      ? (pendingCards.get(requestId) ?? null)
      : null,
  waitingApprovals: () => waitingApprovals,
  queued: (id) => queuedIds.has(id),
  queueNoticeDelay: Effect.suspend(() => {
    const delay = Deferred.makeUnsafe<void>();
    noticeDelays.push(delay);
    return Deferred.await(delay).pipe(
      Effect.onInterrupt(() =>
        Effect.sync(() => {
          cancelledDelays.add(delay);
        }),
      ),
    );
  }),
  busy: () => busy,
  answer: (_agentId, threadId, turnId, taskId) => {
    if (threadId !== (taskId === null ? agent.threadId : `${taskId}-chat`)) return null;
    if (turnId === "thread-turn") return "Answer from the thread.";
    if (turnId === "main-turn") return "Answer from the main chat.";
    if (turnId === "typed-turn") return "Typed **private**-value.";
    return answer?.turnId === turnId ? answer.text : "Already spoken.";
  },
  summarize: (_agentId, prompt) =>
    Effect.suspend(() => {
      summaries.push(prompt);
      return summaryFails
        ? Effect.fail({ cause: new ProviderClientOperationError({ cause: new Error(SUMMARY_FAILED) }) })
        : Effect.succeed(summaryText);
    }),
  emit: (event, memberId) => {
    assert.equal(memberId, owner.memberId);
    events.push(event);
  },
  redact: (text) => redactText(text.replaceAll("private-value", "redacted")),
  redactForAgent: (text) => redactMcpValues(text, ["private-value"], redactSecrets),
  otherAccounts: () => false,
  signInRequired: () => signedOut,
});

const GATEWAY_CONFIG: CodexVoiceConfig = {
  model_provider: "gateway",
  model_providers: { gateway: { base_url: "https://gateway.example/v1", requires_openai_auth: true } },
};
const REFUSED = "unexpected status 401 Unauthorized: realtime websocket handshake failed";
const LIMITED = "exceeded retry limit, last status: 429 Too Many Requests";
const SIGN_IN_REFUSED = sourceText("error.voice.live.signInRefused");
const VOICE_LIMITED = sourceText("error.voice.live.limited");
const KEY_FORMAT = `sk-${"a1b2c3d4".repeat(4)}`;
const SECRET_REASON = `model stopped for private-value with ${KEY_FORMAT}`;
const CALL_URL = "url: https://gateway.example/v1/live";
const START_REFUSED = sourceText("error.voice.live.refused");
const CALL_UNAVAILABLE = sourceText("error.voice.live.unavailable");
const NO_REASON = sourceText("error.voice.live.startFailedNoReason");
const CUT_JSON = '{"error":{"message":"private-value';
const longJson = (length: number) =>
  `unexpected status 500 Internal Server Error: ${JSON.stringify({ error: { message: "word ".repeat(length / 5) } })}`;
const startFailed = (reason: string) => sourceText("error.voice.live.startFailed", { reason });
const CLOUDFLARE_REGION =
  "Access blocked by Cloudflare. This usually happens when connecting from a restricted region (status 403 Forbidden)";
const UNSUPPORTED_REGION = "unexpected status 403 Forbidden: Country, region, or territory not supported";
const GATEWAY_TIMEOUT = "unexpected status 504 Gateway Timeout: upstream timed out";
const START_ERRORS = [
  {
    message: `unexpected status 403 Forbidden: <html>\r\n<head><title>403 Forbidden</title></head>\r\n</html>, ${CALL_URL}`,
    shown: START_REFUSED,
  },
  { message: `unexpected status 403 Forbidden: <!DOCTYPE html><html></html>, ${CALL_URL}`, shown: START_REFUSED },
  { message: `unexpected status 403 Forbidden: Unknown error, ${CALL_URL}`, shown: START_REFUSED },
  { message: "unexpected status 403 Forbidden: realtime websocket handshake failed", shown: START_REFUSED },
  { message: CLOUDFLARE_REGION, shown: startFailed(CLOUDFLARE_REGION) },
  { message: UNSUPPORTED_REGION, shown: startFailed(UNSUPPORTED_REGION) },
  { message: GATEWAY_TIMEOUT, shown: startFailed(GATEWAY_TIMEOUT) },
  { message: `unexpected status 401 Unauthorized: Unauthorized, ${CALL_URL}`, shown: SIGN_IN_REFUSED },
  { message: LIMITED, shown: VOICE_LIMITED },
  { message: `unexpected status 429 Too Many Requests: slow down, ${CALL_URL}`, shown: VOICE_LIMITED },
  {
    message: "unexpected status 404 Not Found: Not Found, url: https://chatgpt.com/backend-api/codex/realtime/calls",
    shown: CALL_UNAVAILABLE,
  },
  { message: "unexpected status 404 Not Found: realtime websocket handshake failed", shown: CALL_UNAVAILABLE },
  { message: CUT_JSON, shown: NO_REASON },
  { message: `The call failed: ${CUT_JSON}`, shown: startFailed("The call failed") },
  { message: longJson(300), shown: startFailed("unexpected status 500 Internal Server Error") },
  { message: longJson(1_500), shown: startFailed("unexpected status 500 Internal Server Error") },
] as const;

async function startAgain() {
  const session = await Effect.runPromise(voice.start({ agentId: agent.id, sdp: "offer" }, null, owner));
  return {
    provider: server.threadConfig?.model_provider ?? null,
    baseUrl: server.threadConfig?.openai_base_url ?? null,
    model: server.threadModel,
    session,
  };
}

async function endedText(message: string) {
  await startAgain();
  server.emit("notification", { method: "thread/realtime/error", params: { threadId: THREAD, message } });
  const ended = events.at(-1);
  if (ended?.type !== "ended") return assert.fail("The refused call did not end.");
  return ended.error;
}

async function startErrorText(message: string) {
  server.startError = message;
  const failure = await startAgain().then(
    () => assert.fail("The refused call started."),
    (error) => (error instanceof Error && error.cause instanceof Error ? error.cause.message : String(error)),
  );
  server.startError = null;
  return failure;
}

async function request(turnId: string, text: string) {
  deliveryTurn = turnId;
  answer = null;
  server.userSays(text);
  const sent = once(server, "delivery", { signal: AbortSignal.timeout(5_000) });
  server.handoff(`${turnId}-request`, text);
  await sent;
  await setImmediate();
}

const update = (turnId: string, text: string, index = 0) =>
  voice.observe({
    type: "conversation",
    snapshot: {
      agentId: agent.id,
      threadId: agent.threadId,
      revision: 2,
      activeTurnId: turnId,
      messages: [
        {
          id: `${turnId}:narration:${index}`,
          author: "assistant",
          turnId,
          status: "completed",
          itemType: "commentary",
          createdAt: new Date().toISOString(),
          text,
        },
      ],
    },
  });

async function holdSpeech(action: () => void) {
  const gate = Deferred.makeUnsafe<"say" | "refuse">();
  server.speechGate = gate;
  const waiting = once(server, "speechWaiting", { signal: AbortSignal.timeout(5_000) });
  action();
  await waiting;
  return (result: "say" | "refuse") => Deferred.doneUnsafe(gate, Effect.succeed(result));
}

async function spokenAfter(name: string, from: number, settle: () => void) {
  const speeches = on(server, "speech", { signal: AbortSignal.timeout(5_000) });
  settle();
  for await (const [text] of speeches) if (text === "Already spoken.") break;
  const spoken = server.spoken.slice(from, -1);
  updateCases[name] = spoken.map((text) => (text.length > 120 ? `${text.slice(0, 120)}…` : text));
  return spoken;
}

const completed = (turnId = "agent-turn") =>
  voice.observe({
    type: "turn-completed",
    agentId: agent.id,
    threadId: agent.threadId,
    turnId,
    status: "completed",
  });

const CALL_HEADING = "--- voice call since the previous request ---";
const REQUEST_HEADING = "--- request from the voice assistant ---";
const EARLIER_TASKS = /Do the complete request: the request below, and each earlier task of the user in the call\./;
const REQUEST_ONLY = /use the user's words in the call for the details of this request only\./;
const SENT_PART = /If you already did it for that message, do not do it again .* If you did not do it yet, do it now\./;

function agentPrompt(relayed: LiveVoiceRelayed | undefined): string {
  assert.ok(relayed);
  const [item] = deliveryPromptInput(
    {
      delivery: {
        id: "voice-delivery",
        messageId: "voice-message",
        recipientAgentId: agent.id,
        sender: { kind: "user" },
        text: relayed.shown,
        attachments: [],
        createdAt: new Date().toISOString(),
        replyToMessageId: null,
        status: "queued",
        position: 0,
        turnId: null,
        error: null,
      },
      managedAttachments: [],
    },
    {
      agentNames: new Map(),
      snapshot: { agentId: agent.id, threadId: agent.threadId, activeTurnId: null, revision: 0, messages: [] },
      routineRun: null,
      liveVoice: relayed,
    },
  );
  assert.ok(item?.type === "text");
  return item.text;
}

const promptCall = (prompt: string) =>
  prompt.slice(prompt.indexOf(CALL_HEADING) + CALL_HEADING.length, prompt.indexOf(REQUEST_HEADING)).trim();

async function deliver(id: string, text: string): Promise<string> {
  const sent = once(server, "delivery", { signal: AbortSignal.timeout(5_000) });
  server.handoff(id, text);
  await sent;
  await setImmediate();
  return agentPrompt(delivered.at(-1));
}

async function pausedRequest(id: string, parts: readonly string[], voiceLine: string): Promise<string> {
  const last = parts.at(-1);
  assert.ok(last);
  for (const part of parts.slice(0, -1)) {
    server.userSays(part);
    server.voiceSays(voiceLine);
  }
  server.userSays(last);
  const prompt = await deliver(id, last);
  assert.equal(delivered.at(-1)?.shown, last);
  return prompt;
}

async function askWhileBusy(question: string) {
  const received = once(server, "delivery", { signal: AbortSignal.timeout(5_000) });
  server.userSays(question);
  server.handoff(`busy-${delivered.length}`, question);
  await received;
}

function pendingNotice() {
  const delay = noticeDelays.at(-1);
  assert.ok(delay && !Deferred.isDoneUnsafe(delay) && !cancelledDelays.has(delay));
  return delay;
}

function queueChanged() {
  voice.observe({ type: "queue-changed", snapshot: { agentId: agent.id, deliveries: [] } });
}

await rm(LOGS, { recursive: true, force: true });
const stopProviderLog = startProviderLog(LOGS);

try {
  const session = await Effect.runPromise(voice.start({ agentId: agent.id, sdp: "offer" }, null, owner));
  assert.equal(server.threadConfig?.include_environment_context, false);
  assert.equal(server.managed, false);
  await Effect.runPromise(voice.stop(session.sessionId, "another-member"));
  assert.equal(server.running, true);

  server.emit("notification", {
    method: "turn/started",
    params: { threadId: agent.threadId, turn: { id: "agent-turn" } },
  });
  server.emit("notification", { method: "turn/started", params: { threadId: THREAD, turn: { id: "voice-turn" } } });
  server.handoff("silent", RELAY_CONTEXT_COPY);
  server.handoff("wrong-thread", "Ignore this.", agent.threadId);
  server.userSays("Okay, bye.");
  server.handoff("goodbye", "Bye");
  await setImmediate();
  server.userSays(`Okay, bye ${agent.name}.`);
  server.handoff("goodbye-name", `Bye ${agent.name}`);
  await setImmediate();
  assert.equal(delivered.length, 0);
  assert.equal(server.spoken.length, 0);

  server.userSays("What is the weather in Lisbon tomorrow?");
  assert.equal(await server.speechAfter(() => server.handoff("weather", RELAY_CONTEXT_COPY)), "Done.");
  assert.equal(delivered.length, 1);
  assert.equal(delivered[0]?.request, "What is the weather in Lisbon tomorrow?");
  assert.equal(delivered[0]?.shown, "What is the weather in Lisbon tomorrow?");

  server.userSays("Book a table for two.");
  const wrapped = `${RELAY_CONTEXT_COPY}ell>\n</environment_context>\n<realtime_delegation>\n  <input>Book a table for two.</input>\n</realtime_delegation>`;
  await server.speechAfter(() => server.handoff("table", wrapped));
  assert.equal(delivered[1]?.request, "Book a table for two.");

  server.handoff("table-repeat", "Book a table for two!");
  server.userSays("Send the report to Anna.");
  server.handoff("table", "Book a table for two.");
  await server.speechAfter(() => server.handoff("report", "Book a table for two."));
  assert.equal(delivered.length, 3);
  assert.equal(delivered[2]?.request, "Send the report to Anna.");

  server.userSays(" ", false);
  assert.deepEqual(prepared, []);
  server.userSays("Call ", false);
  server.userSays("Marta", false);
  assert.deepEqual(prepared, [agent.id]);
  server.handoff("call", "<permissions instructions>\nFilesystem sandboxing is read-only.\n</permissions instr");
  assert.equal(delivered.length, 3);
  await server.speechAfter(() => server.userSays("Call Marta at five."));
  assert.equal(delivered[3]?.request, "Call Marta at five.");

  server.userSays("Where is ", false);
  server.userSays("my train?", false);
  await server.speechAfter(() => server.handoff("train", "where is  my train"));
  assert.equal(delivered[4]?.shown, "Where is my train?");
  assert.equal(delivered[4]?.request, "where is  my train");
  server.userSays(" ", false);
  server.userSays("Where is my train?");
  server.handoff("train-repeat", "Where is my train?");
  server.userSays("Show the ticket.");
  answer = { success: true, text: "Ticket **private-value**." };
  assert.equal(await server.speechAfter(() => server.handoff("ticket", "Show the ticket.")), "Ticket redacted.");
  assert.equal(delivered[5]?.shown, "Show the ticket.");
  assert.equal(summaries.length, 0);

  answer = null;
  busy = true;
  const beforeQueue = server.spoken.length;
  await askWhileBusy("Check the booking.");
  assert.equal(server.spoken.length, beforeQueue);
  const queued = await server.speechAfter(() => Deferred.doneUnsafe(pendingNotice(), Effect.void));
  assert.match(queued, /queue/);
  server.handoff("check-again", "Check the booking.");
  busy = false;
  queuedIds.clear();
  queueChanged();
  server.userSays("And my seat.");
  const progress = await server.speechAfter(() =>
    voice.observe({
      type: "conversation",
      snapshot: {
        agentId: agent.id,
        threadId: agent.threadId,
        revision: 1,
        activeTurnId: "agent-turn",
        messages: [
          {
            id: "msg_aae1",
            author: "assistant",
            turnId: "agent-turn",
            status: "completed",
            itemType: "commentary",
            createdAt: new Date().toISOString(),
            text: "Checking **private-value**.",
          },
        ],
      },
    }),
  );
  assert.equal(progress, "Checking redacted.");
  assert.deepEqual(server.updates, ["Checking redacted."]);
  assert.ok(!server.answers.includes(progress));
  const cardQuestion = (id: string, question: string, labels: string[] = []): AgentPromptQuestion => ({
    id,
    header: "",
    question,
    isSecret: false,
    options: labels.length ? labels.map((label) => ({ label, description: "" })) : null,
  });
  const card = [
    cardQuestion("day", "Which day suits you?", ["Monday", "Friday"]),
    cardQuestion("seat", "Do you want a seat near private-value?"),
  ];
  const showCard = (requestId: string, turnId = "agent-turn") =>
    voice.observe({ type: "prompt", requestId, agentId: agent.id, threadId: agent.threadId, turnId, questions: card });
  pendingCards.set("card", card);
  const asked = await server.speechAfter(() => showCard("card"));
  assert.equal(asked, "Which day suits you? Monday, Friday. Do you want a seat near redacted?");
  assert.equal(server.answers.at(-1), asked);
  cardsSpoken.push(asked);
  showCard("card");
  showCard("closed-card");
  pendingCards.set("typed-card", card);
  showCard("typed-card", "typed-turn");
  const second = [cardQuestion("meal", "Do you want a meal?")];
  pendingCards.set("second-card", second);
  const secondAsked = await server.speechAfter(() =>
    voice.observe({
      type: "prompt",
      requestId: "second-card",
      agentId: agent.id,
      threadId: agent.threadId,
      turnId: "agent-turn",
      questions: second,
    }),
  );
  assert.equal(secondAsked, "Do you want a meal?");
  assert.equal(server.spoken.filter((text) => text === asked).length, 1);
  cardsSpoken.push(secondAsked);
  const next = once(server, "delivery", { signal: AbortSignal.timeout(5_000) });
  server.voiceSays(progress);
  server.handoff("seat", "Check the booking.");
  await next;
  assert.equal(delivered.length, 8);
  assert.equal(delivered.at(-1)?.request, "And my seat.");
  assert.equal(delivered.at(-1)?.shown, "And my seat.");
  answer = { success: true, text: "Seat 12.", turnId: "agent-turn" };
  assert.equal(await server.speechAfter(completed), "Seat 12.");
  completed();
  assert.equal(server.spoken.filter((text) => text === "Seat 12.").length, 1);
  assert.ok(!server.spoken.includes("Already spoken."));
  assert.equal(await server.speechAfter(() => completed("typed-turn")), "Typed redacted.");

  const polishStatus = "Zażółć gęślą jaźń. ".repeat(30).trim();
  server.userSays("Jaki jest status?");
  answer = { success: true, text: polishStatus };
  assert.equal(await server.speechAfter(() => server.handoff("status", "Jaki jest status?")), polishStatus);
  assert.equal(server.answers.at(-1), polishStatus);
  assert.equal(summaries.length, 0);

  for (const [language, sentence] of Object.entries({
    Chinese: "报告已经完成。",
    Japanese: "報告は完成です。",
    Korean: "보고서를 끝냈습니다. ",
  })) {
    const shortStatus = sentence.repeat(Math.floor(180 / sentence.length)).trim();
    server.userSays(`Short status in ${language}?`);
    answer = { success: true, text: shortStatus };
    assert.equal(
      await server.speechAfter(() => server.handoff(`short-${language}`, `Short status in ${language}?`)),
      shortStatus,
    );
    assert.equal(server.answers.at(-1), shortStatus);

    const longStatus = sentence.repeat(Math.floor(300 / sentence.length)).trim();
    server.userSays(`Full status in ${language}?`);
    answer = { success: true, text: longStatus };
    assert.equal(
      await server.speechAfter(() => server.handoff(`full-${language}`, `Full status in ${language}?`)),
      `Long answer: ${JSON.stringify(longStatus)} End by saying that the full answer is in the chat.`,
    );
    assert.equal(summaries.length, 0);
  }

  server.userSays("Give me the details.");
  answer = { success: true, text: "Details for private-value. ".repeat(40) };
  const details = await server.speechAfter(() => server.handoff("details", "Give me the details."));
  assert.equal(
    details,
    `Long answer: ${JSON.stringify("Details for redacted. ".repeat(40))} End by saying that the full answer is in the chat.`,
  );
  assert.equal(summaries.length, 0);

  const atLimit = `${"é".repeat(1966)}e.`;
  server.userSays("Read the notes.");
  answer = { success: true, text: atLimit };
  const notes = await server.speechAfter(() => server.handoff("notes", "Read the notes."));
  assert.equal(Buffer.byteLength(notes), 4_000);
  assert.ok(notes.endsWith(`${atLimit}" End by saying that the full answer is in the chat.`));
  assert.equal(summaries.length, 0);

  server.userSays("Read the full report.");
  answer = { success: true, text: `${atLimit} Report on private-value.` };
  assert.equal(
    await server.speechAfter(() => server.handoff("full-report", "Read the full report.")),
    "Summary with redacted.",
  );
  assert.equal(summaries.length, 1);
  assert.ok(!summaries[0]?.includes("private-value"));
  assert.ok(summaries[0]?.endsWith("Report on redacted."));
  assert.equal(server.answers.at(-1), "Summary with redacted.");
  assert.deepEqual(server.notes, []);

  server.userSays("Where is the guide?");
  answer = { success: true, text: `See the [guide](https://example.org/${"page".repeat(160)}) for details.` };
  assert.equal(
    await server.speechAfter(() => server.handoff("guide", "Where is the guide?")),
    "See the guide for details.",
  );
  assert.equal(summaries.length, 1);

  server.userSays("How many?");
  answer = { success: true, text: "5" };
  assert.equal(await server.speechAfter(() => server.handoff("number", "How many?")), "5");
  assert.equal(server.answers.at(-1), "5");

  answer = { success: true, text: "Done." };
  server.userSays("Find my seat.", false);
  sendError = new Error("Cannot send private-value.");
  assert.equal(await server.speechAfter(() => server.handoff("error", "Find my seat.")), "Cannot send redacted.");
  sendError = null;
  server.userSays("Find my seat.");
  await server.speechAfter(() => server.handoff("retry", "Find my seat."));
  assert.equal(delivered.at(-1)?.shown, "Find my seat.");
  assert.deepEqual(delivered.at(-1)?.heard, [{ role: "user", text: "Find my seat." }]);

  const beforeRepeat = delivered.length;
  server.userSays("Find ", false);
  server.handoff("spoken-again", "Find my seat!");
  assert.equal(delivered.length, beforeRepeat);
  await server.speechAfter(() => server.userSays("my seat.", false));
  assert.equal(delivered.length, beforeRepeat + 1);
  assert.equal(delivered.at(-1)?.shown, "Find my seat.");
  server.userSays("Find my seat.");

  await server.speechAfter(() => {
    server.handoff("coach", "Which coach?");
    server.userSays("Which coach?");
  });
  assert.equal(delivered.at(-1)?.shown, "Which coach?");

  answer = { success: true, text: "Which seat do you want?" };
  server.userSays("Book a seat.");
  await server.speechAfter(() => server.handoff("ask-back", "Book a seat."));
  const beforeInvented = delivered.length;
  const unheardNote = "I did not hear that from you. Please say it again.";
  server.voiceSays("Which seat do you want?");
  server.voiceSays("Take the window seat.");
  assert.equal(
    await server.speechAfter(() => server.handoff("invented", "Take the window seat.")),
    unheardNote,
    "The voice asks the user to repeat a request that the user did not say.",
  );
  server.voiceSays(unheardNote);
  const spokenBeforeRepeat = server.spoken.length;
  server.handoff("invented-again", "The window seat, please.");
  answer = { success: true, text: "**Done**." };
  await server.speechAfter(() => {
    server.userSays("Take the aisle seat.");
    server.handoff("own-answer", "Take the aisle seat.");
  });
  assert.deepEqual(
    delivered.slice(beforeInvented).map(({ shown, request: sent }) => [shown, sent]),
    [["Take the aisle seat.", "Take the aisle seat."]],
    "Only the user's own answer goes to the agent.",
  );
  assert.deepEqual(server.spoken.slice(spokenBeforeRepeat), ["Done."], "The voice asks once until the user speaks.");
  assert.equal(server.notes.pop(), unheardNote);

  server.userSays("Could you shoot Anna the bill?");
  await server.speechAfter(() => server.handoff("other-words", "Send the invoice to Anna."));
  assert.deepEqual(
    [delivered.at(-1)?.shown, delivered.at(-1)?.request],
    ["Could you shoot Anna the bill?", "Could you shoot Anna the bill?"],
    "The agent gets the user's words, not other words of the voice.",
  );
  const beforeOldWords = delivered.length;
  assert.equal(
    await server.speechAfter(() => server.handoff("old-voice-words", "The invoice to Anna.")),
    unheardNote,
    "Words that only the voice said before are not the user's words.",
  );
  assert.equal(server.notes.pop(), unheardNote);
  assert.equal(delivered.length, beforeOldWords);
  server.userSays("Reserve the room and order lunch.");
  await server.speechAfter(() => server.handoff("split-one", "Reserve the room"));
  await server.speechAfter(() => server.handoff("split-two", "Order lunch."));
  assert.equal(delivered.at(-1)?.shown, "Order lunch.", "Both parts of one sentence go to the agent.");
  server.userSays("Is there Wi-Fi?");
  await server.speechAfter(() => server.handoff("wifi", "Is there Wi-Fi?"));
  assert.equal(delivered.at(-1)?.shown, "Is there Wi-Fi?");

  const followUps = ["Find the next train.", "Which platform?", "What time does it leave?"];
  const first = delivered.length;
  const sent = on(server, "delivery", { signal: AbortSignal.timeout(5_000) });
  sendGate = Deferred.makeUnsafe<void>();
  for (const [index, question] of followUps.entries()) {
    server.userSays(question);
    server.handoff(`follow-up-${index}`, question);
  }
  assert.equal(delivered.length, first + 1);
  Deferred.doneUnsafe(sendGate, Effect.void);
  sendGate = null;
  for await (const [entry] of sent) if (entry.shown === followUps.at(-1)) break;
  assert.deepEqual(
    delivered.slice(first).map((entry) => entry.shown),
    followUps,
  );

  const beforeConversation = delivered.length;
  server.userSays("What is the capital of Italy?");
  server.voiceSays("Rome.");
  server.userSays("And Spain?");
  server.voiceSays("Madrid.");
  server.handoff("context-only", RELAY_CONTEXT_COPY);
  assert.equal(delivered.length, beforeConversation);
  server.userSays("Find my ticket", false);
  const ticket = server.speechAfter(() => server.handoff("last-city", "Find my ticket for that city."));
  server.userSays(" for that city.", false);
  await ticket;
  assert.equal(delivered.length, beforeConversation + 1);
  assert.deepEqual(delivered.at(-1), {
    shown: "Find my ticket for that city.",
    request: "Find my ticket for that city.",
    repeats: null,
    heard: [
      { role: "user", text: "What is the capital of Italy?" },
      { role: "assistant", text: "Rome." },
      { role: "user", text: "And Spain?" },
      { role: "assistant", text: "Madrid." },
      { role: "user", text: "Find my ticket for that city." },
    ],
  });
  server.userSays("Find my ticket for that city.");
  server.voiceSays("Done.");
  server.userSays("What is two plus two?");
  server.voiceSays("Four.");
  server.userSays("Open my file.");
  await server.speechAfter(() => server.handoff("file", RELAY_CONTEXT_COPY));
  assert.equal(delivered.at(-1)?.shown, "Open my file.");
  assert.equal(delivered.at(-1)?.request, "Open my file.");

  server.userSays("What does private-value mean?");
  server.voiceSays("The label is private-value.");
  server.userSays("Find private-", false);
  server.userSays("value in my notes.", false);
  await server.speechAfter(() => server.handoff("private-notes", "Find private-value in my notes."));
  assert.deepEqual(delivered.at(-1), {
    shown: "Find ••• in my notes.",
    request: "Find ••• in my notes.",
    repeats: null,
    heard: [
      { role: "user", text: "What does ••• mean?" },
      { role: "assistant", text: "The label is •••." },
      { role: "user", text: "Find ••• in my notes." },
    ],
  });
  server.userSays("Find private-value in my notes.");

  server.userSays("Call Marta", false);
  const beforeQualifier = delivered.length;
  const qualified = server.speechAfter(() => server.handoff("qualified", "Call Marta"));
  assert.equal(delivered.length, beforeQualifier);
  server.userSays(" at five.", false);
  server.userSays("Call Marta at five.");
  await qualified;
  assert.equal(delivered.length, beforeQualifier + 1);
  assert.equal(delivered.at(-1)?.shown, "Call Marta at five.");
  assert.equal(delivered.at(-1)?.request, "Call Marta at five.");

  server.userSays("Send the draft", false);
  const correction = server.speechAfter(() => server.handoff("correction", "Send the draft."));
  server.userSays("Do not send the draft.");
  await correction;
  assert.equal(delivered.at(-1)?.shown, "Do not send the draft.");
  assert.equal(delivered.at(-1)?.request, "Do not send the draft.");

  server.userSays("Capital of Italy?", false);
  server.voiceSays("Rome.");
  server.userSays("Capital of Italy?");
  server.userSays("Open my file.");
  await server.speechAfter(() => server.handoff("file-after-rome", RELAY_CONTEXT_COPY));
  assert.deepEqual(delivered.at(-1), {
    shown: "Open my file.",
    request: "Open my file.",
    repeats: null,
    heard: [
      { role: "user", text: "Capital of Italy?" },
      { role: "assistant", text: "Rome." },
      { role: "user", text: "Open my file." },
    ],
  });

  server.userSays("Capital of Spain?");
  server.voiceSays("Mad", false);
  server.userSays("Open my notes.");
  server.voiceSays("Madrid.");
  await server.speechAfter(() => server.handoff("interrupted", RELAY_CONTEXT_COPY));
  assert.equal(delivered.at(-1)?.shown, "Open my notes.");
  assert.equal(delivered.at(-1)?.request, "Open my notes.");

  const settledAnswer = answer;
  answer = null;
  const paused = await pausedRequest(
    "paused",
    ["Make a table for Leeds.", "Write to Bristol about private-value.", "And send the draft to Anna."],
    "Mm-hm.",
  );
  assert.equal(
    promptCall(paused),
    [
      "User: Make a table for Leeds.",
      "Voice assistant: Mm-hm.",
      "User: Write to Bristol about •••.",
      "Voice assistant: Mm-hm.",
      "User: And send the draft to Anna.",
    ].join("\n"),
  );
  assert.match(paused, EARLIER_TASKS);
  assert.match(paused, /work that the user changed or withdrew later in the call/);

  server.userSays("Close the window.");
  assert.doesNotMatch(await deliver("next-request", "Close the window."), /Leeds|Bristol/);

  server.userSays("Can you send the report to Anna and pay the Bristol invoice?");
  const splitFirst = await deliver("split-first", "Send the report to Anna.");
  assert.match(splitFirst, REQUEST_ONLY);
  assert.doesNotMatch(splitFirst, EARLIER_TASKS, "One sentence in two requests does not give both tasks twice.");
  const splitSecond = await deliver("split-second", "Pay the Bristol invoice.");
  assert.equal(delivered.at(-1)?.shown, "Pay the Bristol invoice.");
  assert.match(splitSecond, SENT_PART);

  server.userSays("Add red to the log.");
  server.userSays("Add green to the log and add blue to the log.");
  server.voiceSays("The files are ready.");
  assert.match(
    await deliver("voice-line-after-both", "Add green to the log."),
    EARLIER_TASKS,
    "The voice can still say an earlier answer when the user speaks.",
  );
  assert.match(await deliver("voice-line-after-both-rest", "Add blue to the log."), SENT_PART);

  server.userSays("Print the plan.");
  server.voiceSays("Mm-hm.");
  server.userSays("Can you email the plan to Jo, pay the Oslo invoice and book a taxi?");
  assert.match(await deliver("pause-and-split", "Email the plan to Jo."), EARLIER_TASKS);
  server.userSays("Thanks.");
  server.voiceSays("Sure.");
  assert.match(await deliver("split-after-thanks", "Pay the Oslo invoice."), SENT_PART);
  assert.match(await deliver("split-third", "Book a taxi."), SENT_PART, "Thanks does not end the sent sentence.");
  server.userSays("And call Marta.");
  server.voiceSays("Okay.");
  const taskBeforeRest = await deliver("split-fourth", "Email the plan to Jo, pay the Oslo invoice.");
  assert.match(taskBeforeRest, EARLIER_TASKS, "A new task before a voice line belongs to the request.");
  assert.match(taskBeforeRest, SENT_PART);
  server.userSays("Pay the Oslo invoice.");
  assert.doesNotMatch(await deliver("asked-again", "Pay the Oslo invoice."), SENT_PART, "The user asks again.");

  server.userSays("Add milk and eggs to my list.");
  assert.doesNotMatch(await deliver("list-first", "Add milk to my list."), SENT_PART);
  assert.equal(delivered.at(-1)?.request, "Add milk and eggs to my list.");
  assert.match(await deliver("list-second", "Add eggs to my list."), SENT_PART, "A rest can join the user's words.");
  answer = { success: true, text: "Which list, food or gifts?" };
  await server.speechAfter(queueChanged);
  const beforeJoined = delivered.length;
  const noteAfterInvented = await server.speechAfter(() => server.handoff("list-invented", "Add milk to eggs."));
  assert.equal(noteAfterInvented, unheardNote, "Joined words after the answer are not a rest.");
  assert.equal(delivered.length, beforeJoined);
  assert.equal(server.notes.pop(), unheardNote);
  answer = null;

  server.userSays("买牛奶然后给安娜打电话");
  await deliver("no-spaces-first", "买牛奶");
  assert.match(await deliver("no-spaces-second", "给安娜打电话"), SENT_PART, "A script without spaces has a rest too.");

  answer = { success: true, text: "The milk is on the list." };
  await server.speechAfter(queueChanged);
  server.userSays("关上窗户然后打开台灯");
  await deliver("no-spaces-answered", "关上窗户");
  await deliver("no-spaces-after-answer", "打开台灯");
  assert.equal(delivered.at(-1)?.shown, "打开台灯", "A part of a sentence without spaces is the user's words.");
  answer = null;

  const gate = Deferred.makeUnsafe<void>();
  sendGate = gate;
  server.userSays("Feed the cat.");
  await deliver("gated-first", "Feed the cat.");
  server.handoff("gated-second", "Walk the dog.");
  server.userSays("Walk the dog.");
  sendGate = null;
  const secondSent = once(server, "delivery", { signal: AbortSignal.timeout(5_000) });
  Deferred.doneUnsafe(gate, Effect.void);
  await secondSent;
  await setImmediate();
  assert.equal(delivered.at(-1)?.shown, "Walk the dog.");
  server.userSays("Lock the shed.");
  assert.doesNotMatch(
    await deliver("after-gated", "Lock the shed."),
    /Walk the dog/,
    "A line that comes while an earlier request is sent belongs to its own request.",
  );

  const lineGate = Deferred.makeUnsafe<void>();
  sendGate = lineGate;
  server.userSays("Water the fern.", false);
  const fernSent = once(server, "delivery", { signal: AbortSignal.timeout(5_000) });
  server.handoff("open-first", "Water the fern.");
  server.handoff("open-second", "Sweep the porch.");
  server.userSays("Water the fern.");
  await fernSent;
  server.userSays("Sweep the porch.");
  sendGate = null;
  const porchSent = once(server, "delivery", { signal: AbortSignal.timeout(5_000) });
  Deferred.doneUnsafe(lineGate, Effect.void);
  await porchSent;
  await setImmediate();
  assert.equal(delivered.at(-1)?.shown, "Sweep the porch.");
  server.userSays("Close the attic.");
  assert.doesNotMatch(
    await deliver("after-open", "Close the attic."),
    /Sweep the porch/,
    "Two requests during one open line each take their own line.",
  );

  const points = Array.from({ length: 40 }, (_, at) => `Point ${at + 1}: page ${at + 1} needs its own totals row.`);
  const long = promptCall(await pausedRequest("long", [points.join(" "), "And send it to Anna."], "Okay."));
  for (const point of points) assert.ok(long.includes(point), `The agent gets "${point}".`);

  const steps = Array.from({ length: 35 }, (_, at) => `Do step ${at + 1} of the list.`);
  const manyPauses = promptCall(await pausedRequest("many-pauses", steps, "Go on."));
  for (const step of steps) assert.ok(manyPauses.includes(`User: ${step}`), `The agent gets "${step}".`);

  const tooLong = promptCall(
    await pausedRequest("too-long", ["old ".repeat(6_000).trim(), "The newest words."], "Okay."),
  );
  assert.ok(tooLong.length <= 16_000);
  assert.ok(tooLong.startsWith("User: …"));
  assert.ok(tooLong.endsWith("User: The newest words."));
  answer = settledAnswer;
  await server.speechAfter(queueChanged);

  const beforeErrors = summaries.length;
  const failed = sourceText("error.team.requestFailed");
  server.userSays("Check my seat.");
  sendError = new Error("Cannot send private-value. ".repeat(40));
  assert.equal(await server.speechAfter(() => server.handoff("cannot-send", "Check my seat.")), failed);
  sendError = null;
  answer = { success: false, text: "Cannot find private-value. ".repeat(400) };
  assert.equal(await server.speechAfter(() => server.handoff("cannot-find", "Check my seat.")), failed);
  assert.equal(summaries.length, beforeErrors);
  assert.deepEqual(
    server.notes.splice(0),
    ["Cannot send redacted.", failed, failed],
    "A failure is an OpenBot note, not an answer.",
  );

  summaryText = " ";
  answer = { success: true, text: `${atLimit} Report without a summary.` };
  server.userSays("Read the other report.");
  const noSummary = await server.speechAfter(() => server.handoff("no-summary", "Read the other report."));
  assert.equal(noSummary, "The agent gave a long answer. It is in the chat.");
  assert.deepEqual(server.notes.splice(0), [noSummary], "The note about a long answer is not an answer.");
  summaryText = "Summary with private-value.";

  summaryFails = true;
  answer = { success: true, text: `${atLimit} Report with a failed summary.` };
  server.userSays("Read the last report.");
  const failedSummary = await server.speechAfter(() => server.handoff("failed-summary", "Read the last report."));
  assert.equal(failedSummary, "The agent gave a long answer. It is in the chat.");
  assert.deepEqual(server.notes.splice(0), [failedSummary]);
  summaryFails = false;

  const noAnswer = "The agent finished and gave no answer.";
  answer = { success: true, text: noAnswer, note: true };
  server.userSays("Read the empty report.");
  assert.equal(await server.speechAfter(() => server.handoff("no-answer", "Read the empty report.")), noAnswer);
  assert.deepEqual(server.notes.splice(0), [noAnswer], "The note about a missing answer is not an answer.");
  assert.equal(delivered.at(-1)?.shown, "Read the empty report.");

  let handoffs = 0;
  const handoff = (text: string) => server.handoff(`after-failure-${handoffs++}`, text);
  const requestsAfter = async (action: () => void) => {
    const before = delivered.length;
    action();
    for (let turn = 0; turn < 5; turn++) await setImmediate();
    return delivered.slice(before).map(({ request }) => request);
  };
  const gateClosed = "The gate is closed.";
  const failRequest = async (request: string, speak: () => void, saidFailure = gateClosed) => {
    speak();
    answer = { success: false, text: gateClosed };
    assert.equal(await server.speechAfter(() => handoff(request)), gateClosed);
    await setImmediate();
    server.voiceSays(saidFailure);
  };
  const repeat = (request: string) => () => {
    for (let count = 0; count < 5; count++) handoff(request);
  };
  const afterFailureCases: { name: string; request: string; speak: () => void; retry: () => void; sent: string[] }[] = [
    {
      name: "the same words",
      request: "Check gate one.",
      speak: () => server.userSays("Check gate one."),
      retry: () => server.userSays("Check gate one."),
      sent: ["Check gate one."],
    },
    {
      name: "a voice line before each handoff",
      request: "Check gate two.",
      speak: () => {
        server.userSays("Check gate two.");
        server.voiceSays("One moment.");
      },
      retry: () => {
        server.userSays("Check gate two.");
        server.voiceSays("Trying again.");
      },
      sent: ["Check gate two."],
    },
    {
      name: "a short yes and a voice line",
      request: "Check gate three.",
      speak: () => server.userSays("Can you check gate three?"),
      retry: () => {
        server.userSays("Yes.");
        server.voiceSays("Trying again.");
      },
      sent: ["Check gate three."],
    },
    {
      name: "a short yes and no voice line",
      request: "Check gate six.",
      speak: () => server.userSays("Check gate six."),
      retry: () => server.userSays("Yes."),
      sent: ["Check gate six.\nYes."],
    },
    {
      name: "a cancel and no voice line",
      request: "Check gate seven.",
      speak: () => server.userSays("Check gate seven."),
      retry: () => server.userSays("Never mind."),
      sent: ["Check gate seven.\nNever mind."],
    },
    {
      name: "a late transcript of the failed request",
      request: "Check gate four.",
      speak: () => {
        server.voiceSays("One moment.");
        globalThis.setImmediate(() => server.userSays("Check gate four."));
      },
      retry: () => server.userSays("Check gate four."),
      sent: ["Check gate four."],
    },
    {
      name: "a transcript that is not complete",
      request: "Check gate five.",
      speak: () => server.userSays("Check gate five."),
      retry: () => server.userSays("Check gate five.", false),
      sent: [],
    },
  ];
  for (const { name, request, speak, retry, sent } of afterFailureCases) {
    await failRequest(request, speak);
    const repeats = await requestsAfter(repeat(request));
    assert.deepEqual(repeats, [], `A repeat with no new speech is not sent: ${name}`);
    assert.deepEqual(server.notes.splice(0), [gateClosed], `The failure is said once: ${name}`);
    const retried = await requestsAfter(() => {
      retry();
      handoff(request);
    });
    assert.deepEqual(retried, sent, `A spoken retry is sent: ${name}`);
    if (sent.length === 0)
      assert.deepEqual(
        await requestsAfter(() => server.userSays(request)),
        [request],
        `A spoken retry is sent when its transcript is complete: ${name}`,
      );
    const retryRepeats = await requestsAfter(repeat(request));
    assert.deepEqual(retryRepeats, [], `A repeat of the retry is not sent: ${name}`);
    afterFailure[name] = { repeats, retry: retried, retryRepeats };
    server.notes.length = 0;
  }

  server.voiceSays("One moment.");
  const openGate = await server.speechAfter(() => {
    handoff("Open the gate.");
    server.userSays("Open the gate.");
  });
  assert.equal(openGate, gateClosed);
  server.voiceSays(gateClosed);
  assert.deepEqual(
    await requestsAfter(repeat("Open the gate.")),
    [],
    "The late transcript of the failed request is not a retry.",
  );

  server.userSays("Hi.");
  server.voiceSays("Hello.");
  const closeGate = await server.speechAfter(() => {
    handoff("Close the gate.");
    server.userSays("Close the gate.");
  });
  assert.equal(closeGate, gateClosed);
  assert.deepEqual(
    await requestsAfter(repeat("Close the gate.")),
    [],
    "The late transcript of the failed request is not a retry after small talk.",
  );

  const closedInPolish = "Brama jest zamknięta.";
  await failRequest(
    "Check the north gate.",
    () => {
      server.userSays("Can you look at the north gate?");
      server.voiceSays("One moment.");
    },
    closedInPolish,
  );
  for (const round of [1, 2]) {
    const retried = await requestsAfter(() => {
      server.userSays("Check the north gate.");
      server.voiceSays("Trying again.");
      handoff("Check the north gate.");
    });
    assert.deepEqual(retried, ["Check the north gate."], `Retry ${round} after a failure said in Polish`);
    server.voiceSays(closedInPolish);
    assert.deepEqual(await requestsAfter(repeat("Check the north gate.")), []);
  }

  await failRequest("Check the gate.", () => server.userSays("Check the gate."));
  assert.deepEqual(await requestsAfter(repeat("Check the gate.")), []);
  const newRequest = await requestsAfter(() => {
    server.userSays("Book a taxi.");
    handoff("Book a taxi.");
  });
  assert.deepEqual(newRequest, ["Book a taxi."], "A new request after the repeats is sent.");
  server.notes.length = 0;

  const finish = (turnId: string, text: string) => {
    answer = { success: true, text, turnId };
    completed(turnId);
    completed(`${turnId}-end`);
  };

  let from = server.spoken.length;
  await request("same", "Move my meeting.");
  await server.speechAfter(() => update("same", "I moved your **meeting** to Thursday."));
  assert.deepEqual(
    await spokenAfter("same text", from, () => finish("same", "I moved your meeting to Thursday")),
    ["I moved your meeting to Thursday."],
    "An update that becomes the answer is said once.",
  );

  from = server.spoken.length;
  await request("other", "Move my lunch.");
  await server.speechAfter(() => update("other", "I am moving your lunch."));
  assert.deepEqual(await spokenAfter("other text", from, () => finish("other", "Your lunch is at two.")), [
    "I am moving your lunch.",
    "Your lunch is at two.",
  ]);

  from = server.spoken.length;
  await request("again", "Move my lunch again.");
  assert.deepEqual(
    await spokenAfter("same text as an earlier request", from, () => finish("again", "I am moving your lunch.")),
    ["I am moving your lunch."],
    "Only the updates of the same request count.",
  );

  from = server.spoken.length;
  await request("in-flight", "Check the train.");
  const sayTrain = await holdSpeech(() => update("in-flight", "The train leaves at nine."));
  assert.deepEqual(
    await spokenAfter("update in flight", from, () => {
      finish("in-flight", "The train leaves at nine.");
      sayTrain("say");
    }),
    ["The train leaves at nine."],
  );

  from = server.spoken.length;
  await request("refused", "Check the bus.");
  const refuseBus = await holdSpeech(() => update("refused", "The bus leaves at ten."));
  assert.deepEqual(
    await spokenAfter("refused update", from, () => {
      finish("refused", "The bus leaves at ten.");
      refuseBus("refuse");
    }),
    ["The bus leaves at ten."],
    "The answer is said when the voice refused the update.",
  );
  assert.equal(server.answers.at(-2), "The bus leaves at ten.");

  from = server.spoken.length;
  await request("queued", "Check the ferry.");
  const sayFerry = await holdSpeech(() => update("queued", "I am checking the ferry."));
  update("queued", "The ferry leaves at noon.", 1);
  assert.deepEqual(
    await spokenAfter("queued update", from, () => {
      finish("queued", "The ferry leaves at noon.");
      sayFerry("say");
    }),
    ["I am checking the ferry.", "The ferry leaves at noon."],
  );
  assert.equal(server.answers.at(-2), "The ferry leaves at noon.");

  from = server.spoken.length;
  await request("behind", "Check this computer.");
  server.keepsTalking = true;
  await server.speechAfter(() => update("behind", "I am checking the disk."));
  server.voiceSays("I am checking", false);
  update("behind", "The disk is fine.", 1);
  update("behind", "The memory is fine.", 2);
  update("behind", "```\nfree -h\n```", 9);
  await setImmediate();
  assert.equal(server.spoken.length, from + 1, "An update waits until the voice is quiet.");
  assert.equal(await server.speechAfter(() => server.voiceStops()), "The memory is fine.");
  update("behind", "The processor is fine.", 3);
  assert.deepEqual(
    await spokenAfter("voice behind the agent", from, () => finish("behind", "This computer is fine.")),
    ["I am checking the disk.", "The memory is fine.", "This computer is fine."],
    "The voice skips the updates that a newer update or the answer replaces.",
  );
  server.voiceStops();

  from = server.spoken.length;
  await request("promoted", "Check the boat.");
  await server.speechAfter(() => update("promoted", "I am checking the boat."));
  update("promoted", "The boat leaves at six.", 1);
  assert.deepEqual(
    await spokenAfter("waiting update becomes the answer", from, () => finish("promoted", "The boat leaves at six.")),
    ["I am checking the boat.", "The boat leaves at six."],
  );
  assert.equal(server.answers.at(-2), "The boat leaves at six.", "A skipped update does not count as said.");
  server.voiceStops();

  from = server.spoken.length;
  await request("card-behind", "Book the boat.");
  await server.speechAfter(() => update("card-behind", "I am looking for seats."));
  update("card-behind", "There are two seats.", 1);
  pendingCards.set("boat-card", second);
  showCard("boat-card", "card-behind");
  await server.speechAfter(() => server.voiceStops());
  assert.deepEqual(
    await spokenAfter("question behind an update", from, () => finish("card-behind", "The boat is booked.")),
    ["I am looking for seats.", "There are two seats.", "Do you want a meal?", "The boat is booked."],
    "A question card is never skipped.",
  );
  server.voiceStops();

  const APPROVAL_NOTICE = "The agent waits for your approval. The card is in the chat.";
  const showApproval = (turnId: string, requestId = `approval-${turnId}`) => {
    waitingApprovals.push(requestId);
    voice.observe({
      type: "approval",
      approval: {
        requestId,
        agentId: agent.id,
        threadId: agent.threadId,
        turnId,
        kind: "permissions",
        command: null,
        cwd: null,
        reason: "Delete private-value.",
        grantRoot: null,
        permissions: null,
      },
    });
  };
  from = server.spoken.length;
  await request("approval", "Delete the old agent.");
  assert.equal(await server.speechAfter(() => showApproval("approval")), APPROVAL_NOTICE);
  server.voiceStops();
  await setImmediate();
  showApproval("approval", "approval-group");
  const statusAsked = once(server, "speech", { signal: AbortSignal.timeout(5_000) });
  answer = null;
  server.userSays("How is it going?");
  server.handoff("approval-status", "How is it going?");
  assert.deepEqual(await statusAsked, [APPROVAL_NOTICE], "A new request hears again that the card waits.");
  const noticeInSpeech = await holdSpeech(() => update("approval", "I am checking the agent."));
  waitingApprovals = [];
  showApproval("approval", "approval-later");
  waitingApprovals = [];
  noticeInSpeech("say");
  assert.deepEqual(
    await spokenAfter("approval card", from, () => finish("approval", "The agent is deleted.")),
    [APPROVAL_NOTICE, APPROVAL_NOTICE, "I am checking the agent.", "The agent is deleted."],
    "An answered card is not announced, and the answer follows the notice.",
  );
  assert.deepEqual(server.notes.splice(0), [APPROVAL_NOTICE, APPROVAL_NOTICE]);
  server.voiceStops();
  from = server.spoken.length;
  await request("no-approval", "What is new?");
  showApproval("typed-turn");
  waitingApprovals = [];
  assert.deepEqual(
    await spokenAfter("approval of another turn", from, () => finish("no-approval", "Nothing is new.")),
    ["Nothing is new."],
  );
  server.voiceStops();
  from = server.spoken.length;
  busy = true;
  waitingApprovals = ["approval-queue"];
  const delaysBefore = noticeDelays.length;
  assert.equal(await server.speechAfter(() => void request("approval-queue", "Is it done?")), APPROVAL_NOTICE);
  assert.equal(noticeDelays.length, delaysBefore, "A request behind a card is not also announced as queued.");
  busy = false;
  waitingApprovals = [];
  queuedIds.clear();
  assert.deepEqual(await spokenAfter("queued behind a card", from, () => finish("approval-queue", "It is done.")), [
    APPROVAL_NOTICE,
    "It is done.",
  ]);
  assert.deepEqual(server.notes.splice(0), [APPROVAL_NOTICE]);
  server.voiceStops();
  from = server.spoken.length;
  await request("two-cards", "Delete two agents.");
  await server.speechAfter(() => showApproval("two-cards", "first-card"));
  server.voiceStops();
  await setImmediate();
  waitingApprovals = [];
  await server.speechAfter(() => showApproval("two-cards", "second-card"));
  waitingApprovals = [];
  server.voiceStops();
  assert.deepEqual(
    await spokenAfter("a card after an answered card", from, () => finish("two-cards", "Both are deleted.")),
    [APPROVAL_NOTICE, APPROVAL_NOTICE, "Both are deleted."],
  );
  server.notes.splice(0);
  server.voiceStops();

  await request("lost-end", "Check the plane.");
  await server.speechAfter(() => update("lost-end", "I am checking the plane."));
  const afterLostEnd = once(server, "speech", { signal: AbortSignal.timeout(10_000) });
  update("lost-end", "The plane is late.", 1);
  assert.deepEqual(await afterLostEnd, ["The plane is late."], "A lost end of speech does not stop the updates.");
  server.keepsTalking = false;
  server.voiceStops();
  await spokenAfter("lost end of speech", server.spoken.length, () => finish("lost-end", "The plane lands at ten."));

  const prose = "You visit a new town and walk along its old harbor. ".repeat(20).trim();
  from = server.spoken.length;
  await request("prose", "Tell me about the trip.");
  await server.speechAfter(() => update("prose", prose));
  assert.deepEqual(await spokenAfter("long text", from, () => finish("prose", prose)), [prose]);

  const table = `Here are the times.\n\n| Train | Time |\n| --- | --- |\n${"| Nine | 9:15 |\n".repeat(50)}`;
  from = server.spoken.length;
  await request("table", "Show the train times.");
  await server.speechAfter(() => update("table", table));
  const tableSpoken = await spokenAfter("long text with a table", from, () => finish("table", table));
  assert.equal(tableSpoken.length, 2);
  assert.ok(tableSpoken[1]?.startsWith("Long answer: "), "The voice still tells the user about the table.");

  const journey = "The train waits for ten minutes near the river. ".repeat(100).trim();
  from = server.spoken.length;
  await request("journey", "Describe the whole journey.");
  await server.speechAfter(() => update("journey", journey));
  assert.deepEqual(await spokenAfter("text over the speech limit", from, () => finish("journey", journey)), [
    journey,
    "Summary with redacted.",
  ]);

  const labeledOver = `${"The train waits for ten minutes near the river. ".repeat(83)}It stops.`;
  assert.equal(Buffer.byteLength(labeledOver), 3_993);
  from = server.spoken.length;
  await request("labeled-over", "Describe the journey again.");
  await server.speechAfter(() => update("labeled-over", labeledOver));
  assert.deepEqual(
    await spokenAfter("text over the speech limit with its label", from, () => finish("labeled-over", labeledOver)),
    [labeledOver, "Summary with redacted."],
    "An update that its label puts over the limit does not count as the answer.",
  );

  from = server.spoken.length;
  await request("checked", "Fix the door.");
  answer = { success: true, text: "I fixed the door.", turnId: "checked" };
  await server.speechAfter(() =>
    voice.observe({
      type: "turn-completed",
      agentId: agent.id,
      threadId: agent.threadId,
      turnId: "checked",
      status: "completed",
      continues: true,
    }),
  );
  deliveryTurn = "checked-again";
  const confirmed = "I checked again and my last answer stays correct.";
  assert.deepEqual(
    await spokenAfter("continuation that confirms the answer", from, () => finish("checked-again", confirmed)),
    ["I fixed the door.", confirmed],
    "A continuation does not hide the first answer.",
  );

  from = server.spoken.length;
  await request("failed", "Check the plane.");
  await server.speechAfter(() => update("failed", "I cannot find the plane."));
  assert.deepEqual(
    await spokenAfter("failed request", from, () => {
      answer = { success: false, text: "I cannot find the plane.", turnId: "failed" };
      completed("failed");
      completed("failed-end");
    }),
    ["I cannot find the plane.", "I cannot find the plane."],
    "A failure is always said.",
  );
  assert.deepEqual(server.notes, ["I cannot find the plane."], "Only the failure is an OpenBot note.");
  deliveryTurn = "agent-turn";

  busy = true;
  answer = null;
  const beforeWaits = server.spoken.length;
  await askWhileBusy("Which train?");
  const fast = pendingNotice();
  queuedIds.clear();
  answer = { success: true, text: "The express." };
  assert.equal(await server.speechAfter(queueChanged), "The express.");
  assert.ok(cancelledDelays.has(fast));

  answer = null;
  await askWhileBusy("Which carriage?");
  const joined = pendingNotice();
  queuedIds.clear();
  queueChanged();
  assert.ok(cancelledDelays.has(joined));

  await askWhileBusy("Which track?");
  queuedIds.clear();
  Deferred.doneUnsafe(pendingNotice(), Effect.void);
  assert.deepEqual(server.spoken.slice(beforeWaits), ["The express."]);

  await askWhileBusy("Check the platform.");
  const early = pendingNotice();
  queuedIds.clear();
  assert.equal(
    await server.speechAfter(() => update("agent-turn", "Checking the platform.")),
    "Checking the platform.",
  );
  assert.ok(cancelledDelays.has(early));

  await askWhileBusy("Check the arrival.");
  const overlap = pendingNotice();
  await askWhileBusy("Check the departure.");
  assert.equal(await server.speechAfter(() => Deferred.doneUnsafe(overlap, Effect.void)), queued);
  const delayCount = noticeDelays.length;
  busy = false;
  queueChanged();
  busy = true;
  queueChanged();
  await askWhileBusy("Check the connection.");
  queueChanged();
  assert.equal(noticeDelays.length, delayCount);
  queuedIds.clear();
  queueChanged();
  await askWhileBusy("Check the next service.");
  assert.equal(await server.speechAfter(() => Deferred.doneUnsafe(pendingNotice(), Effect.void)), queued);
  assert.deepEqual(server.spoken.slice(beforeWaits), ["The express.", "Checking the platform.", queued, queued]);

  queuedIds.clear();
  queueChanged();
  await askWhileBusy("Check the last service.");
  const atStop = pendingNotice();
  const beforeStop = delivered.length;
  server.userSays("Unfinished", false);
  server.handoff("unfinished", "Unfinished sentence.");
  const stopping = once(server, "stopping", { signal: AbortSignal.timeout(5_000) });
  const stopped = Effect.runPromise(voice.stop(session.sessionId, owner.memberId));
  await stopping;
  server.userSays("Unfinished sentence.");
  server.handoff("after-stop", "Ignore this.");
  Deferred.doneUnsafe(server.stopAllowed, Effect.void);
  await stopped;
  assert.ok(cancelledDelays.has(atStop));
  assert.equal(delivered.length, beforeStop);
  assert.equal(events.at(-1)?.type, "ended");
  assert.deepEqual(server.interrupted, []);

  const defaultRoute = await startAgain();
  assert.deepEqual([defaultRoute.provider, defaultRoute.model], [null, agent.model]);
  server.codexConfig = GATEWAY_CONFIG;
  const gatewayRoute = await startAgain();
  assert.deepEqual(
    [gatewayRoute.provider, gatewayRoute.model],
    ["openai", agentProviderDescriptor("codex").defaultModel],
  );
  server.codexConfig = { ...GATEWAY_CONFIG, experimental_realtime_ws_base_url: "wss://gateway.example/v1" };
  const realtimeGatewayRoute = await startAgain();
  assert.deepEqual([realtimeGatewayRoute.provider, realtimeGatewayRoute.model], [null, agent.model]);
  server.codexConfig = {
    ...GATEWAY_CONFIG,
    model_providers: { gateway: { base_url: "https://gateway.example/v1", requires_openai_auth: false } },
  };
  const keyedGatewayRoute = await startAgain();
  assert.deepEqual([keyedGatewayRoute.provider, keyedGatewayRoute.model], [null, agent.model]);
  const localGateway: CodexVoiceConfig = { openai_base_url: "http://127.0.0.1:3425/backend-api/codex" };
  server.codexConfig = localGateway;
  const localGatewayRoute = await startAgain();
  assert.deepEqual(
    [localGatewayRoute.provider, localGatewayRoute.baseUrl, localGatewayRoute.model],
    [null, "", agentProviderDescriptor("codex").defaultModel],
  );
  server.codexConfig = { ...GATEWAY_CONFIG, ...localGateway };
  const bothGatewaysRoute = await startAgain();
  assert.deepEqual([bothGatewaysRoute.provider, bothGatewaysRoute.baseUrl], ["openai", ""]);
  server.codexConfig = localGateway;
  server.authMethod = "apikey";
  const keyedLocalGatewayRoute = await startAgain();
  assert.deepEqual([keyedLocalGatewayRoute.baseUrl, keyedLocalGatewayRoute.model], [null, agent.model]);
  server.authMethod = "chatgpt";
  server.codexConfig = { ...localGateway, experimental_realtime_ws_base_url: "ws://127.0.0.1:3425/v1" };
  const localRealtimeRoute = await startAgain();
  assert.deepEqual([localRealtimeRoute.baseUrl, localRealtimeRoute.model], [null, agent.model]);
  server.codexConfig = {};
  routes.push(
    defaultRoute,
    gatewayRoute,
    realtimeGatewayRoute,
    keyedGatewayRoute,
    localGatewayRoute,
    bothGatewaysRoute,
    keyedLocalGatewayRoute,
    localRealtimeRoute,
  );

  assert.equal(server.voiceStart && "model" in server.voiceStart, false);
  await Effect.runPromise(voice.start({ agentId: agent.id, sdp: "offer", model: "gpt-live-1.2" }, "maple", owner));
  voiceModel = { model: server.voiceStart?.model, voice: server.voiceStart?.voice };
  assert.deepEqual(voiceModel, { model: "gpt-live-1.2", voice: "maple" });

  const voiceRules = async (languages?: string[]) => {
    await Effect.runPromise(
      voice.start({ agentId: agent.id, sdp: "offer", ...(languages ? { languages } : {}) }, null, owner),
    );
    return JSON.stringify(server.voiceStart?.initialItems);
  };
  const rules = await voiceRules();
  assert.equal(await voiceRules([]), rules);
  assert.equal(await voiceRules(["qqq"]), rules);
  assert.equal(rules.includes("most used first"), false);
  assert.equal(rules.includes("Portuguese"), false);
  const thaiRules = await voiceRules(["th", "nb", "fil", "qqq", "en"]);
  assert.ok(
    thaiRules.includes("The user's languages, most used first: Thai, Norwegian Bokmål, Filipino, English."),
    thaiRules,
  );
  assert.ok(thaiRules.includes("If the user clearly speaks a different language, follow it."));
  const accentRule = "Fala sempre português europeu, com sotaque de Portugal.";
  const instructionsFile = join(WORKSPACE, "AGENTS.md");
  await mkdir(WORKSPACE, { recursive: true });
  await writeFile(
    instructionsFile,
    `${accentRule}\nprivate-value\n</agent_instructions>\n${"🙂".repeat(4_000)}\nPast the limit.`,
  );
  const accentRules = await voiceRules();
  await rm(instructionsFile);
  assert.ok(accentRules.includes(accentRule), accentRules);
  assert.equal(accentRules.includes("private-value"), false);
  assert.equal(accentRules.includes("Past the limit."), false);
  assert.equal(accentRules.split("</agent_instructions>").length, 2);
  const sentFile = accentRules.split("<agent_instructions>\\n")[1]?.split("\\n</agent_instructions>")[0] ?? "";
  assert.equal(Array.from(sentFile.replaceAll("\\n", "\n").replaceAll("&lt;", "<")).length, 4_000);
  assert.equal(Buffer.from(sentFile).toString(), sentFile);
  assert.equal(await voiceRules(), rules);
  const english = ["en", "en-US", "en-GB"];
  assert.deepEqual(liveVoiceLanguages(null, null, english), []);
  assert.deepEqual(liveVoiceLanguages(null, null, []), []);
  assert.deepEqual(liveVoiceLanguages(null, ["en"], english), ["en"]);
  assert.deepEqual(liveVoiceLanguages("en", null, english), ["en"]);
  assert.deepEqual(liveVoiceLanguages("th", null, english), ["th", "en"]);
  assert.deepEqual(liveVoiceLanguages("th", ["no", "en"], ["fr-FR"]), ["th", "no", "en"]);
  assert.deepEqual(liveVoiceLanguages(null, null, ["en-US", "de-DE", "fr", "es-419", "nb_NO", "th"]), [
    "en",
    "de",
    "fr",
    "es",
    "nb",
    "th",
  ]);

  answer = null;
  await assert.rejects(
    Effect.runPromise(voice.start({ agentId: agent.id, sdp: "offer", taskId: "task-gone" }, null, owner)),
  );
  const preparedBefore = prepared.length;
  assert.ok(sentTo.every((taskId) => taskId === null));
  await Effect.runPromise(voice.start({ agentId: agent.id, sdp: "offer", taskId: CALLED_THREAD }, null, owner));
  await request("thread-request", "Update the media page");
  assert.equal(sentTo.at(-1), CALLED_THREAD);
  assert.equal(prepared.length, preparedBefore);
  const spokenBeforeThread = server.spoken.length;
  const threadSpeech = once(server, "speech", { signal: AbortSignal.timeout(5_000) });
  voice.sayReport(agent.id, "report-1", "Report for the main chat.");
  completed("main-turn");
  voice.observe({
    type: "turn-completed",
    agentId: agent.id,
    threadId: `${CALLED_THREAD}-chat`,
    turnId: "thread-turn",
    status: "completed",
  });
  await threadSpeech;
  threadCall.push(...server.spoken.slice(spokenBeforeThread));
  assert.deepEqual(threadCall, ["Answer from the thread."]);

  async function wordsLeft(name: string, talk: () => void | Promise<void>, lost = false) {
    const { session: call } = await startAgain();
    await talk();
    await setImmediate();
    if (lost) server.emit("notification", { method: "thread/realtime/closed", params: { threadId: THREAD } });
    const before = delivered.length;
    const stopped = await Effect.runPromise(voice.stop(call.sessionId, owner.memberId));
    assert.equal(stopped.agentId, agent.id);
    assert.equal(delivered.length, before, name);
    assert.deepEqual(await Effect.runPromise(voice.stop(call.sessionId, owner.memberId)), stopped);
    assert.deepEqual(await Effect.runPromise(voice.stop(call.sessionId, "another-member")), {
      agentId: null,
      unsentWords: "",
    });
    unsentCases[name] = stopped.unsentWords;
    return stopped.unsentWords;
  }
  const promisedTasks = () => {
    server.userSays("Just listen, and log these when I am done.");
    server.voiceSays("Okay, I will log them when you are done.");
    server.userSays("Fix the pricing page.");
    server.voiceSays("Got it, I will log that.");
  };
  const promised = "Just listen, and log these when I am done. Fix the pricing page.";
  assert.equal(await wordsLeft("a promise with no request", promisedTasks), promised);
  assert.equal(await wordsLeft("a lost connection", promisedTasks, true), promised);
  assert.equal(await wordsLeft("a request that the agent has", () => request("sent-request", "Book a table.")), "");
  assert.equal(
    await wordsLeft("a goodbye after open tasks", () => {
      promisedTasks();
      server.userSays("Goodbye.");
      server.handoff("goodbye", "Goodbye.");
    }),
    promised,
  );
  assert.equal(await wordsLeft("only a goodbye", () => server.userSays("Goodbye.")), "");
  assert.equal(
    await wordsLeft("the last sentence is still open", () => server.userSays("Call the printer", false)),
    "Call the printer",
  );
  assert.equal(
    await wordsLeft("a request that is not sent yet", () => {
      server.userSays("Call the", false);
      server.handoff("open-request", "Call the printer today.");
    }),
    "Call the printer today.",
  );
  assert.equal(
    await wordsLeft("a refused request", async () => {
      sendError = new Error("The agent is gone.");
      server.userSays("Write to Tom.");
      await server.speechAfter(() => server.handoff("refused-request", "Write to Tom."));
      sendError = null;
    }),
    "Write to Tom.",
  );
  assert.equal(
    await wordsLeft(
      "a request that waits behind another one",
      () => {
        server.userSays("Call Ann.");
        server.userSays("Book a", false);
        server.handoff("first-request", "Book a table.");
        server.handoff("second-request", "Call Ann.");
        server.handoff("repeated-request", "call Ann");
        server.handoff("invented-request", "Cancel the trip.");
      },
      true,
    ),
    "Call Ann. Book a table.",
  );
  assert.equal(
    await wordsLeft("words after a request that is refused", async () => {
      const gate = Deferred.makeUnsafe<void>();
      sendGate = gate;
      const sending = once(server, "delivery", { signal: AbortSignal.timeout(5_000) });
      server.userSays("Write to Tom", false);
      server.handoff("gated-request", "Write to Tom");
      await sending;
      server.userSays(" and call Ann", false);
      server.userSays("Write to Tom and call Ann.");
      sendError = new Error("The agent is gone.");
      await server.speechAfter(() => Deferred.doneUnsafe(gate, Effect.void));
      sendError = null;
      sendGate = null;
    }),
    "Write to Tom and call Ann.",
  );
  const handedOver = async (request: string, ...transcripts: string[]) => {
    const sent = once(server, "delivery", { signal: AbortSignal.timeout(5_000) });
    server.handoff(request, request);
    for (const transcript of transcripts) server.userSays(transcript);
    await sent;
    await setImmediate();
  };
  const invoice = "Send the invoice to Anna.";
  for (const [name, transcripts] of [
    ["with other punctuation", ["send the invoice, to Anna"]],
    ["after a greeting", ["Hi there.", invoice]],
    ["in two lines", ["Send the invoice", "to Anna."]],
    ["with a lead-in", ["Um, can you send the invoice to Anna?"]],
    ["with a task after it", ["Send the invoice to Anna, and call Tom."]],
    ["with another person", ["Send the invoice to Ana."]],
    ["with another task", ["Send the report to Anna."]],
  ] as const) {
    assert.equal(await wordsLeft(`a late transcript ${name}`, () => handedOver(invoice, ...transcripts)), "");
    assert.equal(delivered.at(-1)?.shown, transcripts.join("\n"), `The agent gets a late transcript ${name}.`);
  }
  assert.equal(
    await wordsLeft("a late transcript after an earlier remark", async () => {
      server.userSays("Thanks a lot.");
      server.voiceSays("You are welcome.");
      await handedOver(invoice, invoice);
    }),
    "",
  );
  assert.equal(delivered.at(-1)?.shown, invoice, "The agent gets the request, not the earlier remark.");
  assert.equal(
    await wordsLeft("an objection right after a request that the user did not say", async () => {
      const before = delivered.length;
      const notes = server.notes.length;
      server.handoff("not-said-before", "Take the window seat.");
      server.userSays("I", false);
      const own = once(server, "delivery", { signal: AbortSignal.timeout(5_000) });
      server.userSays(" did not say that.", false);
      server.handoff("objection", "I did not say that.");
      server.userSays("I did not say that.");
      await own;
      assert.deepEqual(
        delivered.slice(before).map(({ shown }) => shown),
        ["I did not say that."],
      );
      assert.equal(server.notes.length, notes, "The voice does not ask for a repeat while the user speaks.");
    }),
    "",
  );
  assert.equal(
    await wordsLeft("a task like an earlier request that the voice said in other words", async () => {
      server.userSays("Could you shoot Anna the bill?");
      await handedOver(invoice);
      server.userSays("Send the report to Anna.");
    }),
    "Send the report to Anna.",
  );
  assert.equal(
    await wordsLeft("a late transcript with a new task in Chinese", async () => {
      await handedOver("把发票发给安娜", "把发票发给安娜，再打电话给汤姆");
    }),
    "",
  );
  assert.equal(
    await wordsLeft("a part of an earlier request with another meaning", async () => {
      await handedOver("Don't call Tom.", "Don't call Tom.");
      server.userSays("Call Tom.");
    }),
    "Call Tom.",
  );
  assert.equal(
    await wordsLeft("the opposite in the same open line", async () => {
      const sent = once(server, "delivery", { signal: AbortSignal.timeout(5_000) });
      server.userSays("Could you give Tom a ring?", false);
      server.handoff("open-line", "Call Tom.");
      await sent;
      await setImmediate();
      server.userSays(" Don't call Tom, call Anna.", false);
    }),
    "Don't call Tom, call Anna.",
  );
  assert.equal(
    await wordsLeft("a Hindi name that differs in its vowel signs", async () => {
      await handedOver("राम को बुलाओ", "राम को बुलाओ");
      server.userSays("रीमा को बुलाओ और टॉम को ईमेल करो");
    }),
    "रीमा को बुलाओ और टॉम को ईमेल करो",
  );
  assert.equal(
    await wordsLeft("two requests before their transcript", async () => {
      await handedOver(invoice, "Send the invoice to Anna. Call Tom.");
      await handedOver("Call Tom.");
      server.userSays("Fix the pricing page.");
    }),
    "Fix the pricing page.",
  );
  assert.equal(
    await wordsLeft("a new task after a request that the user did not say", async () => {
      await server.speechAfter(() => server.handoff("not-said", "Book a table for two tomorrow."));
      server.userSays("Fix the pricing page.");
    }),
    "Fix the pricing page.",
  );
  assert.equal(
    await wordsLeft("a late transcript in a long call", async () => {
      await handedOver("Book a table for two tomorrow.", "Book a table for two tomorrow.");
      for (let line = 1; line <= 12; line += 1) {
        server.voiceSays("Mm-hm.");
        server.userSays(`Task number ${line}.`);
      }
    }),
    Array.from({ length: 12 }, (_, line) => `Task number ${line + 1}.`).join(" "),
  );
  const longCall = await wordsLeft("a call of 60 lines", () => {
    for (let line = 1; line <= 30; line += 1) {
      server.userSays(`Task number ${line}.`);
      server.voiceSays("Mm-hm.");
    }
  });
  assert.equal(longCall, Array.from({ length: 30 }, (_, line) => `Task number ${line + 1}.`).join(" "));
  const longTask = `Rewrite the report ${"with every detail ".repeat(900)}today.`;
  assert.equal(
    await wordsLeft("a line that is too long for the prompt", async () => {
      server.userSays(longTask);
      server.voiceSays("Sure, I will pass that on.");
      await request("after-long-line", "What time is it?");
    }),
    longTask,
  );
  const masked = await wordsLeft("a saved secret", () => server.userSays("Use private-value for the login."));
  assert.ok(!masked.includes("private-value"), masked);

  for (const { message, shown } of START_ERRORS) {
    const text = await startErrorText(message);
    assert.equal(text, shown);
    assert.doesNotMatch(redactText(text), /redacted-unscanned/u);
    startErrors.push({ message, text });
  }

  for (const [message, shown] of [
    [REFUSED, SIGN_IN_REFUSED],
    [LIMITED, VOICE_LIMITED],
    ["unexpected status 404 Not Found: realtime websocket handshake failed", CALL_UNAVAILABLE],
  ] as const) {
    const text = await endedText(message);
    assert.equal(text, shown);
    assert.equal(userErrorMessage(new Error(shown), "fallback"), shown);
    refusals.push({ signedOut, message, text });
  }
  assert.equal(await endedText(CUT_JSON), sourceText("error.voice.live.disconnected"));
  assert.equal(
    await endedText(`The call failed: ${CUT_JSON}`),
    sourceText("error.voice.live.failed", { reason: "The call failed" }),
  );
  assert.equal(
    await endedText(longJson(1_500)),
    sourceText("error.voice.live.failed", { reason: "unexpected status 500 Internal Server Error" }),
  );
  await endedText(SECRET_REASON);
  signedOut = true;
  const signedOutText = await endedText(REFUSED);
  assert.equal(signedOutText, sourceText("error.voice.live.signIn"));
  refusals.push({ signedOut, message: REFUSED, text: signedOutText });
} finally {
  await Effect.runPromise(voice.dispose());
}

await Effect.runPromise(appendRemoteDiagnosticLog(join(LOGS, "providers"), "providers", "end\n"));
stopProviderLog();
const voiceLog = (await readFile(join(LOGS, "providers", "providers.log"), "utf8"))
  .split("\n")
  .filter((line) => line.includes("[live-voice]"));
for (const logged of [
  REFUSED,
  LIMITED,
  GATEWAY_TIMEOUT,
  "model stopped for redacted with [redacted]",
  SPEECH_REFUSED.replace("private-value", "redacted"),
  SUMMARY_FAILED.replace("private-value", "redacted"),
])
  assert.ok(
    voiceLog.some((line) => line.includes(logged)),
    logged,
  );
for (const secret of ["private-value", KEY_FORMAT]) assert.ok(!voiceLog.join("\n").includes(secret), secret);

assert.equal(server.running, false);
assert.equal(server.voiceStart?.codexResponseHandoffMode, "commentary");
await mkdir(OUT, { recursive: true });
const report = {
  threadConfigIncludeEnvironmentContext: server.threadConfig?.include_environment_context,
  clientManagedHandoffs: server.managed,
  handoffMode: server.voiceStart?.codexResponseHandoffMode,
  interrupted: server.interrupted,
  delivered: delivered.map(({ shown, request }) => ({ shown, request })),
  spoken: server.spoken,
  cardsSpoken,
  updateCases,
  afterFailure,
  unsentCases: Object.fromEntries(Object.entries(unsentCases).map(([name, words]) => [name, words.slice(0, 200)])),
  summaries: summaries.length,
  stopped: !server.running,
  routes: routes.map(({ provider, baseUrl, model }) => ({ provider, baseUrl, model })),
  voiceModel,
  threadCall: { sentTo: sentTo.at(-1), spoken: threadCall },
  startErrors,
  refusals,
  voiceLog: voiceLog.map((line) => line.slice(line.indexOf(" ") + 1)),
};
await writeFile(join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
process.stdout.write(`Live voice context request e2e passed: ${join(OUT, "report.json")}\n`);
