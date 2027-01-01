import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { isDeepStrictEqual } from "node:util";
import {
  type AgentSummary,
  AUTOMATIC_VOICE_LANGUAGE,
  GEMINI_LIVE_ANSWERED_MARK,
  GEMINI_LIVE_LONG_ANSWER_MARK,
  type GeminiLiveAsk,
  type GeminiLiveEvent,
  type GeminiLiveLine,
  type GeminiLiveSession,
  type GeminiLiveStart,
  LIVE_VOICE_APPROVAL_NOTICE,
  multilingualVoiceModelId,
  type QueueDelivery,
} from "@openbot/contracts/ipc";

import { stopLiveCall } from "@openbot/contracts/live-voice-stop";
import { isDynamicRecord } from "@openbot/contracts/runtime-values";
import { LIVE_VOICE_ROUTES } from "@openbot/contracts/team-protocol/live-voice-v1";
import { voiceCallEnding } from "@openbot/contracts/voice-call-ending";
import type { TeamApiRequest } from "@openbot/team-client/team-api-requests";
import { plugin } from "bun";
import { Effect } from "effect";
import { deliveryPromptInput } from "../src/backend/agent/delivery-content";
import { GeminiLiveVoice, type GeminiLiveVoiceHooks } from "../src/backend/agent/gemini-live-voice";
import type { LiveVoiceReply } from "../src/backend/agent/live-voice";

const OUT = resolve(import.meta.dirname, "../.openbot-build/gemini-live-transcript-settle-e2e");
const GEMINI_LIVE_STORE = resolve(
  import.meta.dirname,
  "../src/renderer/src/features/conversation/stores/gemini-live-conversation-store.ts",
);

const WEB_LIVE_VOICE = resolve(import.meta.dirname, "../src/renderer/src/features/web-client/web-live-voice.ts");

let keptNotices = 0;
const shownErrors: string[] = [];
plugin({
  name: "gemini-live-transcript-settle-shared-ui",
  setup(build) {
    build.module("@openbot/ui", () => ({
      loader: "object",
      exports: {
        toast: {
          error: (text: string) => shownErrors.push(text),
          info: () => (keptNotices += 1),
          dismiss: () => undefined,
        },
      },
    }));
  },
});

const agent = {
  id: "gemini-voice-agent",
  name: "Ada",
  title: "",
  description: "",
  notifications: false,
  provider: "codex",
  model: "gpt-5.5",
  reasoningEffort: "low",
  threadId: "gemini-voice-chat",
  workspacePath: "",
  preview: "",
  updatedAt: null,
  avatarSeed: "gemini-voice",
  avatarHue: null,
  avatarUrl: null,
} satisfies AgentSummary;

const checks: { name: string; passed: boolean }[] = [];
function check(name: string, passed: boolean, detail?: unknown): void {
  checks.push({ name, passed });
  process.stdout.write(`${passed ? "PASS" : "FAIL"} ${name}\n`);
  if (!passed) assert.fail(`${name}: ${JSON.stringify(detail)}`);
}

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
const isObject = (value: Json | undefined): value is { [key: string]: Json } =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const field = (value: Json | undefined, ...path: string[]): Json | undefined =>
  path.reduce<Json | undefined>((at, key) => (isObject(at) ? at[key] : undefined), value);

const tokenBodies: Json[] = [];
function geminiVoice(refuseTurnEnd: boolean, hooks: Partial<GeminiLiveVoiceHooks> = {}): GeminiLiveVoice {
  return new GeminiLiveVoice({
    agent: () => agent,
    requireThread: () => undefined,
    apiKey: () => "gemini-test-key",
    send: () => Effect.succeed("delivery"),
    reply: () => null,
    inFinishCheck: () => false,
    earlierTurns: () => [],
    answer: () => null,
    textsBeforeAnswer: () => [],
    turn: () => null,
    waitingApprovals: () => [],
    emit: () => undefined,
    redact: (text) => text,
    fetch: async (_input, init) => {
      const body: Json = JSON.parse(String(init.body));
      tokenBodies.push(body);
      const tuned = field(body, "bidiGenerateContentSetup", "realtimeInputConfig") !== undefined;
      if (refuseTurnEnd && tuned)
        return Response.json(
          {
            error: {
              code: 400,
              message:
                "Invalid JSON payload received. Unknown name \"realtimeInputConfig\" at 'bidi_generate_content_setup'.",
              status: "INVALID_ARGUMENT",
            },
          },
          { status: 400 },
        );
      return Response.json({ name: `auth_tokens/token-${tokenBodies.length}` });
    },
    ...hooks,
  });
}

const tuned = await Effect.runPromise(geminiVoice(false).start({ agentId: agent.id }));
const tunedSetup: Json = JSON.parse(tuned.setup);
const turnEnd = field(tunedSetup, "setup", "realtimeInputConfig", "automaticActivityDetection");
check(
  "the locked Gemini setup waits longer through a pause before it ends the user's turn",
  field(turnEnd, "endOfSpeechSensitivity") === "END_SENSITIVITY_LOW" &&
    field(turnEnd, "silenceDurationMs") === 1_500 &&
    field(turnEnd, "startOfSpeechSensitivity") === undefined &&
    JSON.stringify(field(tokenBodies[0], "bidiGenerateContentSetup")) === JSON.stringify(field(tunedSetup, "setup")),
  turnEnd,
);

tokenBodies.length = 0;
const refusingVoice = geminiVoice(true);
const fallback = await Effect.runPromise(refusingVoice.start({ agentId: agent.id }));
check(
  "a Google refusal of the turn-end setting starts the call with Google's default instead of failing",
  tokenBodies.length === 2 &&
    field(tokenBodies[1], "bidiGenerateContentSetup", "realtimeInputConfig") === undefined &&
    field(JSON.parse(fallback.setup), "setup", "realtimeInputConfig") === undefined &&
    fallback.token === "auth_tokens/token-2",
  tokenBodies.length,
);
await Effect.runPromise(refusingVoice.start({ agentId: agent.id }));
check(
  "after one refusal the next call asks Google only once",
  tokenBodies.length === 3 && field(tokenBodies[2], "bidiGenerateContentSetup", "realtimeInputConfig") === undefined,
  tokenBodies.length,
);

let now = 0;
let nextTimer = 1;
const timers = new Map<number, { at: number; run: () => void }>();
function advance(ms: number): void {
  const end = now + ms;
  for (;;) {
    const due = [...timers].filter(([, timer]) => timer.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
    if (!due) break;
    timers.delete(due[0]);
    now = due[1].at;
    due[1].run();
  }
  now = end;
}
Object.defineProperty(performance, "now", { value: () => now, configurable: true });
Object.assign(globalThis, {
  setTimeout: (run: () => void, ms = 0) => {
    const id = nextTimer++;
    timers.set(id, { at: now + ms, run });
    return id;
  },
  clearTimeout: (id: number | undefined) => {
    if (id !== undefined) timers.delete(id);
  },
  setInterval: () => nextTimer++,
  clearInterval: () => undefined,
});

class AudioNodeStub {
  readonly gain = { value: 1 };
  connect(): void {}
  disconnect(): void {}
  addEventListener(): void {}
  getFloatTimeDomainData(): void {}
}
class AudioContextStub {
  readonly currentTime = 0;
  readonly sampleRate = 48_000;
  readonly destination = new AudioNodeStub();
  createAnalyser = () => new AudioNodeStub();
  createGain = () => new AudioNodeStub();
  createMediaStreamSource = () => new AudioNodeStub();
  createScriptProcessor = () => new AudioNodeStub();
  createBuffer = (_channels: number, length: number, rate: number) => ({
    duration: length / rate,
    copyToChannel: () => undefined,
  });
  createBufferSource = () => Object.assign(new AudioNodeStub(), { start: () => undefined, stop: () => undefined });
  close = async () => undefined;
}
const track = { enabled: true, stop: () => undefined, addEventListener(): void {} };
Object.defineProperty(globalThis, "navigator", {
  value: {
    mediaDevices: { getUserMedia: async () => ({ getAudioTracks: () => [track], getTracks: () => [track] }) },
  },
  configurable: true,
});

let socketOpened: (socket: SocketStub) => void = () => undefined;
class SocketStub {
  static readonly OPEN = 1;
  readyState = 0;
  binaryType = "blob";
  readonly sent: string[] = [];
  readonly #listeners = new Map<string, ((event: { data?: string; code?: number; reason?: string }) => void)[]>();
  constructor() {
    queueMicrotask(() => socketOpened(this));
  }
  addEventListener(type: string, listener: (event: { data?: string }) => void): void {
    this.#listeners.set(type, [...(this.#listeners.get(type) ?? []), listener]);
  }
  removeEventListener(type: string, listener: (event: { data?: string }) => void): void {
    this.#listeners.set(
      type,
      (this.#listeners.get(type) ?? []).filter((entry) => entry !== listener),
    );
  }
  send(data: string): void {
    this.sent.push(data);
  }
  close(): void {
    this.readyState = 3;
  }
  emit(type: string, event: { data?: string; code?: number; reason?: string } = {}): void {
    for (const listener of this.#listeners.get(type) ?? []) listener(event);
  }
  open(): void {
    this.readyState = SocketStub.OPEN;
    this.emit("open");
  }
  receive(message: Json): void {
    this.emit("message", { data: JSON.stringify(message) });
  }
}
const sharedReplies = new Map<string, LiveVoiceReply>();
const sharedEvents: string[][] = [];
let sharedSends = 0;
let sharedChecking = true;
const sharedVoice = geminiVoice(false, {
  send: () => Effect.sync(() => `shared-${++sharedSends}`),
  reply: (_agentId, deliveryId) => sharedReplies.get(deliveryId) ?? null,
  inFinishCheck: (deliveryId) => sharedChecking && deliveryId !== "shared-3",
  turn: (deliveryId) => (deliveryId === "shared-3" ? "turn-b" : "turn-a"),
  emit: (event) => {
    if (event.type === "answer") sharedEvents.push([event.callId, event.text, ...(event.more ? ["more"] : [])]);
  },
});
const sharedCall = await Effect.runPromise(sharedVoice.start({ agentId: agent.id }));
const askShared = (callId: string, request: string) =>
  Effect.runPromise(sharedVoice.ask({ sessionId: sharedCall.sessionId, callId, request, heard: [] }));
const settleShared = () =>
  sharedVoice.observe({ type: "queue-changed", snapshot: { agentId: agent.id, deliveries: [] } });
await askShared("shared-a", "Fix a.ts");
await askShared("shared-b", "Use tabs");
for (const id of ["shared-1", "shared-2"]) sharedReplies.set(id, { success: true, text: "I fixed a.ts." });
settleShared();
await askShared("shared-c", "Fix a.ts");
sharedChecking = false;
sharedReplies.set("shared-3", { success: true, text: "It is fixed already." });
settleShared();
check(
  "a request that the user repeats during the finish check gets its own answer when another call got the first one",
  sharedSends === 3 &&
    isDeepStrictEqual(sharedEvents, [
      ["shared-b", "I fixed a.ts.", "more"],
      ["shared-a", GEMINI_LIVE_ANSWERED_MARK],
      ["shared-b", GEMINI_LIVE_ANSWERED_MARK],
      ["shared-c", "It is fixed already."],
    ]),
  { sharedSends, sharedEvents },
);

Object.assign(globalThis, { AudioContext: AudioContextStub, WebSocket: SocketStub });

const { createRoot } = await import("solid-js");

const asks: GeminiLiveAsk[] = [];
const stops: string[] = [];
const kept: string[] = [];
let conversation: LiveConversation | undefined;
let refuseAsk = false;
let hostAsk: ((input: GeminiLiveAsk) => Promise<void>) | undefined;
let hostEvent: (event: GeminiLiveEvent) => void = () => undefined;
let lastAskArrived: () => void = () => undefined;
let holdAsk: Promise<void> | undefined;
const session: GeminiLiveSession = { sessionId: "gemini-session", token: tuned.token, setup: tuned.setup };
const startedWith: (string[] | undefined)[] = [];
let nextSession = session;
const port = {
  startGeminiLive: async ({ languages }: Pick<GeminiLiveStart, "languages">) => {
    startedWith.push(languages);
    return languages?.length === 0 ? session : nextSession;
  },
  askGeminiLive: async (input: GeminiLiveAsk) => {
    asks.push(input);
    await holdAsk;
    if (refuseAsk) throw new Error("The server is not connected.");
    await hostAsk?.(input);
  },
  stopGeminiLive: async ({ sessionId }: { sessionId: string }) => {
    stops.push(sessionId);
  },
  onGeminiLiveEvent: (listener: (event: GeminiLiveEvent) => void) => {
    hostEvent = listener;
    return () => undefined;
  },
};

let disposeConversation: () => void = () => undefined;
interface LiveConversation {
  phase(): string;
  error(): string | null;
  toggleMute(): void;
  interrupt(): void;
}
interface GeminiLiveStoreModule {
  createGeminiLiveConversation(deps: {
    agentId: string;
    serverId: string;
    agentName: () => string;
    end: () => void;
    keepWords: (words: string) => void;
    port?: typeof port;
  }): LiveConversation;
}
function isGeminiLiveStoreModule(value: unknown): value is GeminiLiveStoreModule {
  return isDynamicRecord(value) && typeof value.createGeminiLiveConversation === "function";
}
function geminiLiveStoreModule(value: unknown): GeminiLiveStoreModule {
  assert.ok(isGeminiLiveStoreModule(value), "The Gemini live store has no expected exports.");
  return value;
}
const { createGeminiLiveConversation } = geminiLiveStoreModule(await import(pathToFileURL(GEMINI_LIVE_STORE).href));

let endings = 0;
async function startCall(): Promise<SocketStub> {
  const opened = await new Promise<SocketStub>((resolveSocket) => {
    socketOpened = resolveSocket;
    createRoot((dispose) => {
      conversation = createGeminiLiveConversation({
        agentId: agent.id,
        serverId: "local",
        agentName: () => agent.name,
        end: () => {
          endings += 1;
          dispose();
        },
        keepWords: (words) => kept.push(words),
        port,
      });
      disposeConversation = dispose;
    });
  });
  opened.open();
  opened.receive({ setupComplete: {} });
  return opened;
}
const socket = await startCall();
check(
  "the call sends the turn-end setting to Google",
  field(JSON.parse(socket.sent[0] ?? "null"), "setup", "realtimeInputConfig", "automaticActivityDetection") !==
    undefined,
  socket.sent[0],
);

const heardUser = (ask: GeminiLiveAsk | undefined) =>
  ask?.heard
    .filter((line) => line.role === "user")
    .map((line) => line.text)
    .join(" ");
const toolCall = (id: string, request: string): Json => ({
  toolCall: { functionCalls: [{ id, name: "ask_agent", args: { request } }] },
});
const transcript = (text: string): Json => ({ serverContent: { inputTranscription: { text } } });

socket.receive(transcript("ช่วยเช็ค "));
socket.receive(toolCall("call-1", "check the build"));
socket.receive(transcript("build status แล้วบอกฉันเป็นภาษาไทย"));
check("a tool call waits for the transcript before it sends the request", asks.length === 0, asks);
advance(699);
check("the request waits until the transcript is quiet", asks.length === 0, asks);
advance(1);
check(
  "the transcript that arrives after the tool call stays in the same request",
  asks.length === 1 && asks[0]?.callId === "call-1" && heardUser(asks[0]) === "ช่วยเช็ค build status แล้วบอกฉันเป็นภาษาไทย",
  asks,
);

socket.receive(toolCall("call-2", "keep talking"));
for (let spoken = 0; spoken < 6; spoken += 1) {
  advance(300);
  socket.receive(transcript(`word${spoken} `));
}
advance(199);
check("a long transcript still waits less than 2 s", asks.length === 1, asks.length);
advance(1);
check("the request goes 2 s after the tool call when the transcript does not stop", asks.length === 2, asks.length);

socket.receive(toolCall("call-3", "first question"));
socket.receive(transcript("first question"));
socket.receive(toolCall("call-4", "second question"));
socket.receive(transcript("second question"));
advance(700);
check(
  "each tool call keeps its own transcript",
  asks.length === 4 &&
    asks[2]?.callId === "call-3" &&
    heardUser(asks[2])?.endsWith("first question") === true &&
    asks[3]?.callId === "call-4" &&
    heardUser(asks[3]) === "second question",
  asks.slice(2),
);

const turnComplete: Json = { serverContent: { turnComplete: true } };
const speechStarts: Json = { voiceActivity: { type: "ACTIVITY_START", audioOffset: "1.520s" } };
const speechEnds: Json = { voiceActivity: { type: "ACTIVITY_END", audioOffset: "5.640s" } };
const filler: Json = { serverContent: { outputTranscription: { text: "Let me check." } } };
socket.receive(speechStarts);
socket.receive(transcript("check the build status"));
socket.receive(toolCall("call-5", "check the build status and tell me in Thai"));
socket.receive(turnComplete);
socket.receive(filler);
socket.receive(transcript(" and tell me in Thai"));
socket.receive(speechEnds);
check("the end of Gemini's turn does not cut the wait for the transcript", asks.length === 4, asks.slice(4));
advance(700);
check(
  "words that arrive after Gemini's turn ends stay in one line of their own request",
  asks.length === 5 &&
    asks[4]?.callId === "call-5" &&
    asks[4].heard.filter((line) => line.role === "user").length === 1 &&
    heardUser(asks[4]) === "check the build status and tell me in Thai",
  asks.slice(4),
);

socket.receive(toolCall("call-6", "deploy it"));
socket.receive(turnComplete);
socket.receive(transcript("deploy it"));
advance(200);
socket.receive(speechStarts);
check(
  "new speech sends the waiting request at once",
  asks.length === 6 && asks[5]?.callId === "call-6" && heardUser(asks[5]) === "deploy it",
  asks.slice(5),
);
socket.receive(speechEnds);
socket.receive(transcript("and then run the tests"));
socket.receive(toolCall("call-7", "run the tests"));
socket.receive({ serverContent: { interrupted: true, inputTranscription: { text: "no, stop" } } });
check(
  "new speech stays out of the earlier request, and an interruption sends the waiting request first",
  asks.length === 7 && asks[6]?.callId === "call-7" && heardUser(asks[6]) === "and then run the tests",
  asks.slice(6),
);
advance(2_000);

holdAsk = new Promise((resolveAsk) => {
  lastAskArrived = resolveAsk;
});
socket.receive(toolCall("call-8", "last words"));
socket.receive(transcript("words before the call ends"));
disposeConversation();
await Bun.sleep(0);
check(
  "ending the call sends the waiting request before the call stops",
  asks.length === 8 &&
    asks[7]?.callId === "call-8" &&
    heardUser(asks[7])?.endsWith("words before the call ends") === true &&
    stops.length === 0 &&
    timers.size === 0,
  { asks: asks.slice(7), stops, timers: timers.size },
);
lastAskArrived();
await Bun.sleep(0);
advance(5_000);
check(
  "the call stops after the host has the last request, and the request goes once",
  asks.length === 8 && stops.length === 1 && stops[0] === session.sessionId,
  { asks: asks.length, stops },
);

const endingPhrases = [
  "Bye!",
  "Okay, bye Ada.",
  "Hang up",
  "End the call, please.",
  "That's all, thanks.",
  "Thanks, I'm good.",
  "Tschüss!",
  "Na shledanou",
  "Zavěs",
  "Dobře, na shledanou Ada.",
  "Do widzenia",
  "Dobra, na razie",
  "Пока!",
];
const otherPhrases = [
  "Thanks",
  "Thanks for the help.",
  "Say bye to Tom in the chat",
  "Hang up the poster in the plan",
  "Bye the way, check the build",
  "Don't hang up",
  "No thanks, I'm good.",
  "Yes, that's it, thanks.",
  "Ja, bis morgen",
  "Ahoj",
  "Ne, zatím ne",
  "Děkuji za pomoc",
  "Nie, na razie nie",
  "Нет, пока нет",
  "好的，先这样吧",
  "",
];
check(
  "a clear goodbye ends the call",
  endingPhrases.every((phrase) => voiceCallEnding(phrase, agent.name) !== null),
  endingPhrases.filter((phrase) => !voiceCallEnding(phrase, agent.name)),
);
check(
  "thanks alone and a request with a goodbye word do not end the call",
  otherPhrases.every((phrase) => voiceCallEnding(phrase, agent.name) === null),
  otherPhrases.filter((phrase) => voiceCallEnding(phrase, agent.name)),
);

const goodbyeSocket = await startCall();
goodbyeSocket.receive(transcript("thanks for the help"));
goodbyeSocket.receive(turnComplete);
advance(10_000);
check("thanks alone keeps the call and the microphone on", endings === 0 && track.enabled, endings);
goodbyeSocket.receive(transcript("okay, "));
goodbyeSocket.receive(toolCall("call-9", "end the call"));
goodbyeSocket.receive(transcript("bye Ada"));
advance(700);
check(
  "a spoken goodbye is not sent to the agent and turns the microphone off",
  asks.length === 8 && !track.enabled && goodbyeSocket.sent.some((message) => message.includes("call-9")),
  { asks: asks.length, microphone: track.enabled },
);
advance(10_000);
await Bun.sleep(0);
check(
  "the call ends once after the goodbye",
  endings === 1 && stops.length === 2 && timers.size === 0 && goodbyeSocket.readyState === 3,
  { endings, stops, timers: timers.size },
);

track.enabled = true;
const failingSocket = await startCall();
failingSocket.receive(transcript("hang up"));
failingSocket.receive(turnComplete);
failingSocket.emit("close");
await Bun.sleep(0);
check(
  "a connection that closes during the goodbye ends the call without an error",
  endings === 2 && stops.length === 3 && timers.size === 0,
  { endings, stops, timers: timers.size },
);

track.enabled = true;
const continuedSocket = await startCall();
continuedSocket.receive(transcript("bye"));
continuedSocket.receive(toolCall("call-10", "Bye"));
continuedSocket.receive({ voiceActivity: { type: "ACTIVITY_START" } });
check(
  "a goodbye is not sent to the agent when the user continues to speak",
  asks.length === 8 && endings === 2 && continuedSocket.sent.some((message) => message.includes("call-10")),
  { asks: asks.length, endings },
);
continuedSocket.receive(transcript("check the mail"));
continuedSocket.receive(turnComplete);
continuedSocket.receive(toolCall("call-11", "Check the mail"));
continuedSocket.receive(transcript("bye"));
advance(700);
check(
  "a request before the goodbye is sent to the agent",
  asks.length === 9 && asks.at(-1)?.request === "Check the mail" && !track.enabled,
  { asks: asks.length, microphone: track.enabled },
);
advance(10_000);
await Bun.sleep(0);
check("the call ends after the request and the goodbye", endings === 3 && timers.size === 0, {
  endings,
  timers: timers.size,
});

track.enabled = true;
const answeredSocket = await startCall();
const answerCall = (callId: string, text: string) => {
  answeredSocket.receive(toolCall(callId, `request ${callId}`));
  advance(700);
  hostEvent({ type: "answer", sessionId: session.sessionId, callId, success: true, text });
};
const toolResponses = (from: SocketStub): Json[] =>
  from.sent.flatMap((message) => {
    const responses = field(JSON.parse(message), "toolResponse", "functionResponses");
    return Array.isArray(responses) ? responses : [];
  });
answerCall("call-12", "You have two mails.");
answeredSocket.receive({ sessionResumptionUpdate: { newHandle: "resume-1", resumable: true } });
answerCall("call-13", GEMINI_LIVE_ANSWERED_MARK);
answerCall("call-14", "Your table is booked.");
const [spoken, silent] = toolResponses(answeredSocket);
check(
  "Google speaks the agent's answer, and starts no speech for a call that another call answers",
  field(spoken, "response", "result") === "You have two mails." &&
    field(spoken, "scheduling") === undefined &&
    field(silent, "id") === "call-13" &&
    field(silent, "response", "result") === GEMINI_LIVE_ANSWERED_MARK &&
    field(silent, "scheduling") === "SILENT",
  toolResponses(answeredSocket),
);
const endingsBeforeRefusal = endings;
const resumed = new Promise<SocketStub>((resolveSocket) => {
  socketOpened = resolveSocket;
});
answeredSocket.emit("close", {
  code: 1007,
  reason: "Function response scheduling is not supported for this model",
});
const resumedSocket = await resumed;
resumedSocket.open();
resumedSocket.receive({ setupComplete: {} });
hostEvent({ type: "answer", sessionId: session.sessionId, callId: "call-13", success: true, text: "twice" });
check(
  "a Google refusal of a silent result resumes the call and sends the refused result and the answers after it again",
  JSON.stringify(toolResponses(resumedSocket)) ===
    JSON.stringify([
      { id: "call-13", name: "ask_agent", response: { result: GEMINI_LIVE_ANSWERED_MARK } },
      {
        id: "call-14",
        name: "ask_agent",
        response: { result: "Your table is booked.", scheduling: "WHEN_IDLE" },
      },
    ]) &&
    field(JSON.parse(resumedSocket.sent[0] ?? "null"), "setup", "sessionResumption", "handle") === "resume-1" &&
    endings === endingsBeforeRefusal,
  resumedSocket.sent,
);
disposeConversation();
await Bun.sleep(0);
advance(5_000);

track.enabled = true;
const partsSocket = await startCall();
partsSocket.receive({ sessionResumptionUpdate: { newHandle: "resume-parts", resumable: true } });
const hostPart = (callId: string, text: string, more?: true) =>
  hostEvent({ type: "answer", sessionId: session.sessionId, callId, success: true, text, ...(more ? { more } : {}) });
const askParts = (to: SocketStub, callId: string) => {
  to.receive(toolCall(callId, `request ${callId}`));
  advance(700);
};
const spokenResult = (id: string, result: string, willContinue?: boolean): Json => ({
  id,
  name: "ask_agent",
  ...(willContinue === undefined ? {} : { willContinue }),
  response: { result, scheduling: "WHEN_IDLE" },
});
const sameResponses = (from: SocketStub, expected: Json[]) => isDeepStrictEqual(toolResponses(from), expected);
askParts(partsSocket, "early-1");
const phaseBefore = conversation?.phase();
hostPart("early-1", "I fixed a.ts.", true);
check(
  "an early answer goes to Google at once, keeps its call open and ends the thinking state",
  phaseBefore === "thinking" &&
    conversation?.phase() === "listening" &&
    sameResponses(partsSocket, [spokenResult("early-1", "I fixed a.ts.", true)]),
  { phaseBefore, phase: conversation?.phase(), responses: toolResponses(partsSocket) },
);
hostPart("early-1", "I fixed b.ts.");
hostPart("early-1", "A closed call gets nothing more.");
askParts(partsSocket, "early-2");
hostPart("early-2", "You have two mails.", true);
hostPart("early-2", GEMINI_LIVE_ANSWERED_MARK);
check(
  "a later part closes the call and is spoken; a check that finds nothing closes the call with no speech",
  sameResponses(partsSocket, [
    spokenResult("early-1", "I fixed a.ts.", true),
    spokenResult("early-1", "I fixed b.ts.", false),
    spokenResult("early-2", "You have two mails.", true),
    {
      id: "early-2",
      name: "ask_agent",
      willContinue: false,
      response: { result: GEMINI_LIVE_ANSWERED_MARK },
      scheduling: "SILENT",
    },
  ]),
  toolResponses(partsSocket),
);
disposeConversation();
await Bun.sleep(0);
advance(5_000);
track.enabled = true;
const refusingSocket = await startCall();
refusingSocket.receive({ sessionResumptionUpdate: { newHandle: "resume-refused", resumable: true } });
askParts(refusingSocket, "refused-1");
hostPart("refused-1", "I fixed a.ts.", true);
const endingsBeforeParts = endings;
const resumedParts = new Promise<SocketStub>((resolveSocket) => {
  socketOpened = resolveSocket;
});
refusingSocket.emit("close", { code: 1007, reason: 'Unknown name "willContinue" at function_responses[0]' });
const wholeSocket = await resumedParts;
wholeSocket.open();
wholeSocket.receive({ setupComplete: {} });
const waitedForWhole = toolResponses(wholeSocket).length === 0;
hostPart("refused-1", "I fixed b.ts.");
askParts(wholeSocket, "refused-2");
hostPart("refused-2", "You have two mails.", true);
hostPart("refused-2", GEMINI_LIVE_ANSWERED_MARK);
const longHeader = `${GEMINI_LIVE_LONG_ANSWER_MARK}\nSay that the full answer is in the chat.\n`;
askParts(wholeSocket, "refused-3");
hostPart("refused-3", "I fixed c.ts.", true);
hostPart("refused-3", `${longHeader}A long report.\nIts second line.`);
askParts(wholeSocket, "refused-4");
hostPart("refused-4", LIVE_VOICE_APPROVAL_NOTICE, true);
hostPart("refused-4", "The agent is deleted.");
check(
  "when Google refuses a call with more than one result, the call resumes and each answer goes out once, as one result",
  waitedForWhole &&
    endings === endingsBeforeParts &&
    sameResponses(wholeSocket, [
      spokenResult("refused-1", "I fixed a.ts.\n\nI fixed b.ts."),
      spokenResult("refused-2", "You have two mails."),
      spokenResult("refused-3", `${longHeader}I fixed c.ts.\n\nA long report.\nIts second line.`),
      spokenResult("refused-4", "The agent is deleted."),
    ]),
  { waitedForWhole, responses: toolResponses(wholeSocket) },
);
disposeConversation();
await Bun.sleep(0);
advance(5_000);
track.enabled = true;
const lateSocket = await startCall();
lateSocket.receive({ sessionResumptionUpdate: { newHandle: "resume-late", resumable: true } });
const googleSpeaks = (to: SocketStub, text: string) => {
  to.receive({
    serverContent: { modelTurn: { parts: [{ inlineData: { data: "AAA=" } }] }, outputTranscription: { text } },
  });
  to.receive({ serverContent: { turnComplete: true } });
};
askParts(lateSocket, "late-1");
hostPart("late-1", "You have two mails.", true);
googleSpeaks(lateSocket, "You have two mails.");
hostPart("late-1", GEMINI_LIVE_ANSWERED_MARK);
askParts(lateSocket, "late-2");
hostPart("late-2", "I fixed a.ts.", true);
googleSpeaks(lateSocket, "I fixed a.ts.");
hostPart("late-2", "I fixed b.ts.");
googleSpeaks(lateSocket, "I fixed b.ts.");
askParts(lateSocket, "late-3");
hostPart("late-3", "Your table is booked.", true);
const endingsBeforeLate = endings;
const resumedLate = new Promise<SocketStub>((resolveSocket) => {
  socketOpened = resolveSocket;
});
lateSocket.emit("close", { code: 1007, reason: 'Unknown name "willContinue" at function_responses[0]' });
const afterLateSocket = await resumedLate;
afterLateSocket.open();
afterLateSocket.receive({ setupComplete: {} });
hostPart("late-3", GEMINI_LIVE_ANSWERED_MARK);
const spokenAgain = toolResponses(afterLateSocket).filter((response) => field(response, "scheduling") !== "SILENT");
check(
  "a late refusal of a call with more than one result sends only the answer again that Google did not speak",
  endings === endingsBeforeLate && isDeepStrictEqual(spokenAgain, [spokenResult("late-3", "Your table is booked.")]),
  toolResponses(afterLateSocket),
);
disposeConversation();
await Bun.sleep(0);
advance(5_000);

const heardAs = (text: string): Json[] => [speechStarts, speechEnds, transcript(text)];
const say = (to: SocketStub, text: string) => {
  for (const message of heardAs(text)) to.receive(message);
};
const voiceSays = (to: SocketStub, text: string) => {
  to.receive({ serverContent: { outputTranscription: { text } } });
  to.receive(turnComplete);
};
const audioEnds = (from: SocketStub) => from.sent.filter((message) => message.includes("audioStreamEnd")).length;
async function keptBy(run: (call: SocketStub) => void | Promise<void>): Promise<string[]> {
  kept.length = 0;
  asks.length = 0;
  track.enabled = true;
  const call = await startCall();
  await run(call);
  await Bun.sleep(0);
  const words = [...kept];
  disposeConversation();
  await Bun.sleep(0);
  advance(5_000);
  assert.deepEqual(kept, words, "The end of a dropped call keeps no words twice.");
  return words;
}
const longTask = ["First rename the report.", "Then move it to the archive.", "After that write to Tom."];

const noticesBefore = keptNotices;
const wordsAtEnd = await keptBy((call) => {
  for (const part of longTask) say(call, part);
  disposeConversation();
});
check(
  "ending the call puts the words that the agent did not get in the message box, with a notice",
  wordsAtEnd.join() === longTask.join(" ") && asks.length === 0 && keptNotices === noticesBefore + 1,
  { wordsAtEnd, keptNotices },
);

const veryLong = Array.from({ length: 60 }, (_, part) => `part ${part} ${"word ".repeat(200)}`.trim());
const longWords = await keptBy((call) => {
  for (const part of veryLong) say(call, part);
  disposeConversation();
});
check("a very long request is kept complete", longWords.join() === veryLong.join(" "), longWords.join().length);

let endedBar: { phase: string | undefined; error: string | null | undefined } | undefined;
const wordsAtDrop = await keptBy(async (call) => {
  say(call, "Water the plants.");
  call.emit("close", { code: 1008, reason: "session not found" });
  await Bun.sleep(0);
  endedBar = { phase: conversation?.phase(), error: conversation?.error() };
});
check(
  "a dropped connection keeps the words once, and the voice bar says that the call ended",
  wordsAtDrop.join() === "Water the plants." &&
    endedBar?.phase === "ended" &&
    endedBar.error?.includes("message box") === true,
  { wordsAtDrop, endedBar },
);

let restarted: { phase: string | undefined; error: string | null | undefined } | undefined;
const wordsAfterRestart = await keptBy(async (call) => {
  call.emit("close", { code: 1008, reason: "" });
  await Bun.sleep(0);
  const emptyDrop = conversation?.error();
  const next = new Promise<SocketStub>((resolveSocket) => {
    socketOpened = resolveSocket;
  });
  conversation?.toggleMute();
  const again = await next;
  again.open();
  again.receive({ setupComplete: {} });
  await Bun.sleep(0);
  restarted = { phase: conversation?.phase(), error: conversation?.error() };
  assert.ok(emptyDrop && !emptyDrop.includes("message box"), String(emptyDrop));
});
check(
  "a drop with no words left says only that the call ended, and a restart clears it",
  wordsAfterRestart.length === 0 && restarted?.phase === "listening" && restarted.error === null,
  { wordsAfterRestart, restarted },
);

const wordsAtHostEnd = await keptBy((call) => {
  say(call, "Feed the cat.");
  call.receive(toolCall("call-20", "Feed the cat."));
  hostEvent({ type: "ended", sessionId: session.sessionId, error: null });
});
check(
  "a request that waits when the host ends the session is kept",
  wordsAtHostEnd.join() === "Feed the cat." && asks.length === 0,
  { wordsAtHostEnd, asks },
);

const wordsAfterResume = await keptBy(async (call) => {
  call.receive({ sessionResumptionUpdate: { newHandle: "resume-2", resumable: true } });
  say(call, "Before the reconnect.");
  const next = new Promise<SocketStub>((resolveSocket) => {
    socketOpened = resolveSocket;
  });
  call.emit("close", { code: 1011, reason: "" });
  const again = await next;
  again.open();
  again.receive({ setupComplete: {} });
  say(again, "After it.");
  disposeConversation();
});
check("a reconnect keeps the words", wordsAfterResume.join() === "Before the reconnect. After it.", wordsAfterResume);

let lateCall: SocketStub | undefined;
const lateWords = await keptBy((call) => {
  lateCall = call;
  say(call, "Buy milk.");
  call.receive(speechStarts);
  disposeConversation();
  assert.ok(!call.readyState || call.readyState === SocketStub.OPEN);
  advance(500);
  call.receive(speechEnds);
  call.receive(transcript("And also bread."));
  advance(700);
});
check(
  "the end of the call waits shortly for the last sentence",
  lateWords.join("|") === "Buy milk.|And also bread." &&
    lateCall?.readyState === 3 &&
    lateCall !== undefined &&
    audioEnds(lateCall) === 1,
  { lateWords, state: lateCall?.readyState },
);

let silentCall: SocketStub | undefined;
const silentWords = await keptBy((call) => {
  silentCall = call;
  call.receive(speechStarts);
  disposeConversation();
  advance(2_000);
});
check(
  "the wait for the last sentence ends after 2 s",
  silentWords.length === 0 && silentCall?.readyState === 3 && timers.size === 0,
  { silentWords, state: silentCall?.readyState, timers: timers.size },
);

const sentWords = await keptBy(async (call) => {
  say(call, "Check the calendar.");
  call.receive(toolCall("call-21", "Check the calendar."));
  advance(700);
  await Bun.sleep(0);
  call.receive(transcript("Check the calendar."));
  call.receive(turnComplete);
  disposeConversation();
});
const rewordedWords = await keptBy(async (call) => {
  call.receive(transcript("uh check the, the calendar please"));
  call.receive(toolCall("call-26", "Check my calendar."));
  advance(700);
  await Bun.sleep(0);
  disposeConversation();
});
check(
  "a request that the agent got is not kept, also with a late transcript or other words",
  sentWords.length === 0 && rewordedWords.length === 0 && asks.length === 1,
  { sentWords, rewordedWords, asks: asks.length },
);

refuseAsk = true;
const refusedWords = await keptBy(async (call) => {
  say(call, "Call the bank.");
  call.receive(toolCall("call-22", "Call the bank."));
  disposeConversation();
  await Bun.sleep(0);
});
refuseAsk = false;
check("a last request that the host refuses is kept", refusedWords.join() === "Call the bank.", refusedWords);

const task = "Rename the report and move it to the archive.";
const voiceLines = [
  "Okay.",
  "Okay, go ahead, I'm listening.",
  "Got it, please continue.",
  "Sure, I'll pass that on to Ada.",
  "好的，请继续说。",
  "はい、続けてください。",
  "Dobrze, słucham dalej, mów.",
];
const afterVoiceLines: string[] = [];
for (const line of voiceLines)
  for (const end of ["button", "drop"]) {
    const words = await keptBy((call) => {
      say(call, task);
      voiceSays(call, line);
      say(call, "After that write to Tom.");
      if (end === "button") disposeConversation();
      else call.emit("close", { code: 1008, reason: "" });
    });
    afterVoiceLines.push(words.join("|"));
  }
check(
  "no line of the voice drops words that the agent did not get",
  afterVoiceLines.length === 14 && afterVoiceLines.every((words) => words === `${task} After that write to Tom.`),
  afterVoiceLines,
);

const interruptedWords = await keptBy((call) => {
  say(call, "First rename the report.");
  call.receive({
    serverContent: {
      modelTurn: { parts: [{ inlineData: { data: "AAAAAAAA" } }] },
      outputTranscription: { text: "Sure, I will do" },
    },
  });
  assert.equal(conversation?.phase(), "speaking");
  conversation?.interrupt();
  call.receive({ serverContent: { outputTranscription: { text: " that." } } });
  call.receive(turnComplete);
  say(call, "Then send it.");
  voiceSays(call, "Sure, I will do that too.");
  call.receive(speechStarts);
  call.receive({ serverContent: { interrupted: true } });
  call.receive(turnComplete);
  call.receive(speechEnds);
  call.receive(transcript("And call Ann."));
  disposeConversation();
});
check(
  "the Interrupt button and an interruption by speech drop no words",
  interruptedWords.join() === "First rename the report. Then send it. And call Ann.",
  interruptedWords,
);

const overlappedWords = await keptBy(async (call) => {
  say(call, "First rename the report.");
  call.receive(speechStarts);
  call.receive(toolCall("call-23", "Rename the report."));
  advance(2_000);
  await Bun.sleep(0);
  call.receive(speechEnds);
  call.receive(transcript("Then move it to the archive."));
  disposeConversation();
});
check(
  "a sentence that the user says while Gemini hands over the one before is kept",
  overlappedWords.join() === "Then move it to the archive." && asks.length === 1,
  { overlappedWords, asks },
);

const refusedEarlierWords = await keptBy(async (call) => {
  refuseAsk = true;
  say(call, "Call the bank.");
  call.receive(toolCall("call-24", "Call the bank."));
  advance(700);
  await Bun.sleep(0);
  refuseAsk = false;
  say(call, "Check my mail.");
  call.receive(toolCall("call-25", "Check my mail."));
  advance(700);
  await Bun.sleep(0);
  disposeConversation();
});
check(
  "a refused request is kept, also when a later request reaches the agent",
  refusedEarlierWords.join() === "Call the bank." && asks.length === 2,
  { refusedEarlierWords, asks: asks.length },
);

const retriedWords = await keptBy(async (call) => {
  for (const [callId, refused] of [
    ["call-26", true],
    ["call-27", true],
    ["call-28", false],
  ] as const) {
    refuseAsk = refused;
    if (refused) say(call, "Call the bank.");
    call.receive(toolCall(callId, "Please call the bank now."));
    advance(700);
    await Bun.sleep(0);
  }
  disposeConversation();
});
check(
  "a refused request that reaches the agent on a retry is not kept",
  retriedWords.length === 0 && asks.length === 3,
  { retriedWords, asks: asks.length },
);

const shortAnswers = await keptBy((call) => {
  say(call, "Send it now.");
  voiceSays(call, "Should I also send it to Tom?");
  say(call, "No.");
  call.receive(toolCall("call-30", "No."));
  hostEvent({ type: "ended", sessionId: session.sessionId, error: null });
});
check(
  "a short answer is kept, also when an earlier word has the same letters",
  shortAnswers.join() === "Send it now. No.",
  shortAnswers,
);

const requestWithoutTranscript = await keptBy(async (call) => {
  say(call, "First rename the report.");
  voiceSays(call, "Okay.");
  call.receive(speechStarts);
  call.receive(speechEnds);
  call.receive(toolCall("call-29", "Then send it to Tom."));
  hostEvent({ type: "ended", sessionId: session.sessionId, error: null });
});
check(
  "a request with no transcript yet is kept when the host ends the session",
  requestWithoutTranscript.join() === "First rename the report. Then send it to Tom.",
  requestWithoutTranscript,
);

const endingsBeforeButton = endings;
const wordsAfterCutGoodbye = await keptBy(async (call) => {
  say(call, "Rename the report.");
  voiceSays(call, "Okay.");
  say(call, "Bye!");
  call.receive({
    serverContent: {
      modelTurn: { parts: [{ inlineData: { data: "AAAAAAAA" } }] },
      outputTranscription: { text: "Goodbye, and have a great" },
    },
  });
  conversation?.interrupt();
  call.receive(turnComplete);
  advance(10_000);
  await Bun.sleep(0);
});
check(
  "the Interrupt button during the voice's goodbye still ends the call and drops no words",
  endings === endingsBeforeButton + 1 && wordsAfterCutGoodbye.join() === "Rename the report.",
  { endings, endingsBeforeButton, wordsAfterCutGoodbye },
);

const spokenErrors: string[] = [];
const signedOutHost = geminiVoice(false, {
  send: () => Effect.fail({ cause: new Error("Sign in to Codex.") }),
  emit: (event) => {
    if (event.type === "answer") spokenErrors.push(event.text);
    hostEvent({ ...event, sessionId: session.sessionId });
  },
});
const hostSession = await Effect.runPromise(signedOutHost.start({ agentId: agent.id }));
const undeliveredWords: string[] = [];
for (const endsAtOnce of [false, true]) {
  const words = await keptBy(async (call) => {
    hostAsk = (input) =>
      Effect.runPromise(
        signedOutHost
          .ask({ ...input, callId: `${input.callId}-${endsAtOnce}`, sessionId: hostSession.sessionId })
          .pipe(Effect.mapError((failure) => failure.cause)),
      );
    say(call, "Call the bank.");
    call.receive(toolCall("call-31", "Call the bank."));
    if (!endsAtOnce) advance(700);
    if (!endsAtOnce) await Bun.sleep(5);
    disposeConversation();
    await Bun.sleep(5);
  });
  hostAsk = undefined;
  undeliveredWords.push(words.join("|"));
}
check(
  "a request that the host cannot give to the agent is kept, and the voice still gets the reason",
  undeliveredWords.length === 2 &&
    undeliveredWords.every((words) => words === "Call the bank.") &&
    spokenErrors.length === 2 &&
    spokenErrors.every((text) => text === "Sign in to Codex."),
  { undeliveredWords, spokenErrors },
);

let failSend: () => void = () => undefined;
const slowHost = geminiVoice(false, {
  send: () =>
    Effect.callback<never, { cause: unknown }>((resume) => {
      failSend = () => resume(Effect.fail({ cause: new Error("Sign in to Codex.") }));
    }),
  emit: (event) => hostEvent({ ...event, sessionId: session.sessionId }),
});
const slowSession = await Effect.runPromise(slowHost.start({ agentId: agent.id }));
const repeatedThenFailedWords = await keptBy(async (call) => {
  hostAsk = (input) =>
    Effect.runPromise(
      slowHost.ask({ ...input, sessionId: slowSession.sessionId }).pipe(Effect.mapError((failure) => failure.cause)),
    );
  say(call, "Call the bank.");
  for (const callId of ["call-39", "call-40"]) {
    call.receive(toolCall(callId, "Call the bank."));
    advance(700);
    await Bun.sleep(5);
  }
  failSend();
  await Bun.sleep(5);
  disposeConversation();
});
hostAsk = undefined;
check(
  "a request that Gemini repeats while the host still sends it is kept when the send fails",
  repeatedThenFailedWords.join() === "Call the bank." && asks.length === 2,
  { repeatedThenFailedWords, asks: asks.length },
);

const failedTurnWords = await keptBy(async (call) => {
  say(call, "Call the bank.");
  call.receive(toolCall("call-32", "Call the bank."));
  advance(700);
  await Bun.sleep(0);
  hostEvent({ type: "answer", sessionId: session.sessionId, callId: "call-32", success: false, text: "It stopped." });
  disposeConversation();
});
check("a request in the chat whose turn failed is not kept", failedTurnWords.length === 0, failedTurnWords);

const speech = (sentences: number) =>
  Array.from({ length: sentences }, (_, at) => `Step ${at} moves file number ${at} to the archive.`).join(" ");
async function longSpeech(text: string): Promise<{ kept: string; prompt: string; lines: readonly GeminiLiveLine[] }> {
  const words = await keptBy(async (call) => {
    say(call, text);
    voiceSays(call, "Okay.");
    say(call, "Start now.");
    call.receive(toolCall("call-33", "Start now."));
    advance(700);
    await Bun.sleep(0);
    disposeConversation();
  });
  const [ask] = asks;
  assert.ok(ask, "The request reaches the host.");
  const delivery: QueueDelivery = {
    id: "delivery",
    messageId: "message",
    recipientAgentId: agent.id,
    sender: { kind: "user" },
    text: ask.heard.flatMap((line) => (line.role === "user" ? [line.text] : [])).join("\n"),
    attachments: [],
    replyToMessageId: null,
    status: "queued",
    position: null,
    turnId: null,
    error: null,
    createdAt: "2026-12-24T00:00:00.000Z",
  };
  const prompt = deliveryPromptInput(
    { delivery, managedAttachments: [] },
    {
      agentNames: new Map(),
      snapshot: { agentId: agent.id, threadId: null, activeTurnId: null, revision: 0, messages: [] },
      routineRun: null,
      liveVoice: { shown: delivery.text, request: ask.request, heard: ask.heard, repeats: null },
    },
  ).flatMap((item) => (item.type === "text" ? [item.text] : []));
  return { kept: words.join("|"), prompt: prompt.join("\n"), lines: ask.heard };
}
const minutes = speech(75);
const longCall = await longSpeech(minutes);
const tooLong = speech(150);
const tooLongCall = await longSpeech(tooLong);
check(
  "the agent reads each sentence of a long speech, and a speech over the limit of its prompt is kept",
  minutes.length > 3_000 &&
    longCall.kept === "" &&
    minutes.split(/(?<=\.) /u).every((sentence) => longCall.prompt.includes(sentence)) &&
    longCall.lines.every((line) => /[.]$/u.test(line.text)) &&
    tooLong.length > 6_000 &&
    tooLongCall.kept === tooLong,
  {
    kept: longCall.kept.length,
    lines: longCall.lines.map((line) => line.text.length),
    tooLong: tooLongCall.kept.length,
  },
);

const manyLines = Array.from({ length: 30 }, (_, line) => `Task number ${line} here.`);
const manyLineWords = await keptBy(async (call) => {
  for (const line of manyLines) {
    say(call, line);
    voiceSays(call, "Okay.");
  }
  say(call, "Start now.");
  call.receive(toolCall("call-34", "Start now."));
  advance(700);
  await Bun.sleep(0);
  disposeConversation();
});
const sentLines = asks[0]?.heard ?? [];
check(
  "lines over the limit of the host are kept",
  sentLines.length === 20 &&
    manyLines.every((line) => manyLineWords.join().includes(line) !== sentLines.some((sent) => sent.text === line)),
  { sentLines: sentLines.length, manyLineWords },
);

const repeatedWords: string[] = [];
for (const [request, next] of [
  ["Run the tests.", "Run the tests."],
  ["Rename the report and send it to Tom.", "Send it to Tom."],
]) {
  const words = await keptBy(async (call) => {
    call.receive(transcript(request ?? ""));
    call.receive(toolCall("call-35", request ?? ""));
    advance(700);
    await Bun.sleep(0);
    hostEvent({ type: "answer", sessionId: session.sessionId, callId: "call-35", success: true, text: "Done." });
    voiceSays(call, "Done.");
    call.receive(transcript(next ?? ""));
    voiceSays(call, "Sure, I will do that.");
    disposeConversation();
  });
  repeatedWords.push(words.join("|"));
}
check(
  "with no speech events, a new request with words of an answered request is kept",
  repeatedWords.join("|") === "Run the tests.|Send it to Tom.",
  repeatedWords,
);

const answers = (callId: string, success = true) =>
  hostEvent({ type: "answer", sessionId: session.sessionId, callId, success, text: success ? "Done." : "It stopped." });
const handOver = async (to: SocketStub, callId: string, request: string) => {
  to.receive(toolCall(callId, request));
  advance(700);
  await Bun.sleep(0);
};
async function requestsOf(run: (call: SocketStub) => Promise<void>): Promise<{ sent: string; kept: string }> {
  const words = await keptBy(async (call) => {
    await run(call);
    disposeConversation();
  });
  return { sent: asks.map((ask) => ask.request).join("|"), kept: words.join("|") };
}
const [mail, bank] = ["Check my mail.", "Call the bank."];
let repeatCall: SocketStub | undefined;
let phaseAfterRepeat: string | undefined;
const repeatsAfterAnswer = await requestsOf(async (call) => {
  repeatCall = call;
  for (const [callId, request] of [
    ["call-50", mail],
    ["call-51", bank],
  ] as const) {
    say(call, request);
    await handOver(call, callId, request);
    answers(callId);
    voiceSays(call, "Done.");
  }
  for (const [callId, request] of [
    ["call-52", bank],
    ["call-53", "check my mail"],
    ["call-54", bank],
  ] as const)
    await handOver(call, callId, request);
  phaseAfterRepeat = conversation?.phase();
});
const repeatResults = repeatCall ? toolResponses(repeatCall).slice(2) : [];
check(
  "a request that Gemini repeats after its answer, with no new speech, is not sent again and starts no speech (#40679)",
  repeatsAfterAnswer.sent === `${mail}|${bank}` &&
    repeatsAfterAnswer.kept === "" &&
    phaseAfterRepeat === "listening" &&
    repeatResults.length === 3 &&
    repeatResults.every(
      (result) =>
        field(result, "scheduling") === "SILENT" && field(result, "response", "result") === GEMINI_LIVE_ANSWERED_MARK,
    ),
  { repeatsAfterAnswer, phaseAfterRepeat, repeatResults },
);

const repeatAfterLateTranscript = await requestsOf(async (call) => {
  call.receive(speechStarts);
  call.receive(speechEnds);
  await handOver(call, "call-55", mail);
  answers("call-55");
  call.receive(transcript(mail));
  await handOver(call, "call-56", mail);
  advance(5_000);
});
const saidWithNoTranscript = await requestsOf(async (call) => {
  say(call, "Yes.");
  await handOver(call, "call-57", "Yes.");
  answers("call-57");
  voiceSays(call, "Shall I also send it to Tom?");
  call.receive(speechStarts);
  call.receive(speechEnds);
  await handOver(call, "call-94", "Yes.");
  answers("call-94");
  await handOver(call, "call-95", "Yes.");
  advance(5_000);
});
check(
  "the late transcript of an answered request does not send it again, and speech with no transcript sends it one time",
  repeatAfterLateTranscript.sent === mail && saidWithNoTranscript.sent === "Yes.|Yes.",
  { repeatAfterLateTranscript, saidWithNoTranscript },
);

const saidTwice: { sent: string; kept: string }[] = [];
for (const order of ["events", "no events", "late", "late with no events"])
  saidTwice.push(
    await requestsOf(async (call) => {
      const events = !order.includes("no events");
      const speak = () => {
        if (!events) return;
        call.receive(speechStarts);
        call.receive(speechEnds);
      };
      speak();
      call.receive(transcript("Yes."));
      await handOver(call, "call-58", "Yes.");
      answers("call-58");
      voiceSays(call, "Shall I also send it to Tom?");
      speak();
      if (!order.startsWith("late")) call.receive(transcript("Yes."));
      await handOver(call, "call-59", "Yes.");
      if (!order.startsWith("late")) return;
      advance(3_000);
      call.receive(transcript("Yes."));
      advance(700);
      await Bun.sleep(0);
    }),
  );
check(
  "the same answer that the user says again is sent again, also with a transcript that comes 3 s late",
  saidTwice.length === 4 && saidTwice.every(({ sent, kept }) => sent === "Yes.|Yes." && kept === ""),
  saidTwice,
);

const otherLateWords = await requestsOf(async (call) => {
  call.receive(transcript(mail));
  await handOver(call, "call-60", mail);
  answers("call-60");
  voiceSays(call, "Done.");
  await handOver(call, "call-61", mail);
  call.receive(transcript(bank));
  await handOver(call, "call-62", bank);
  answers("call-62");
  voiceSays(call, "Done.");
  await handOver(call, "call-71", mail);
  call.receive(transcript(bank));
  await handOver(call, "call-72", bank);
});
const retriedAfterFailure = await requestsOf(async (call) => {
  say(call, mail);
  await handOver(call, "call-63", mail);
  answers("call-63");
  say(call, mail);
  await handOver(call, "call-64", mail);
  answers("call-64", false);
  await handOver(call, "call-65", mail);
});
const splitSentence = await requestsOf(async (call) => {
  say(call, mail);
  await handOver(call, "call-66", mail);
  answers("call-66");
  say(call, "Call the bank. Check my mail.");
  await handOver(call, "call-67", bank);
  await handOver(call, "call-68", mail);
});
check(
  "a repeat never takes the next words of the user, and a request that failed or that the user says again in a longer sentence is sent",
  otherLateWords.sent === `${mail}|${bank}|${bank}` &&
    retriedAfterFailure.sent === `${mail}|${mail}|${mail}` &&
    splitSentence.sent === `${mail}|${bank}|${mail}`,
  { otherLateWords, retriedAfterFailure, splitSentence },
);

const speaks = (to: SocketStub) => {
  to.receive(speechStarts);
  to.receive(speechEnds);
};
const answeredWithNoEvents = async (to: SocketStub) => {
  to.receive(transcript(mail));
  await handOver(to, "before", mail);
  answers("before");
  advance(5_000);
};
const answeredBefore = async (to: SocketStub, ...requests: string[]) => {
  for (const [at, request] of requests.entries()) {
    say(to, request);
    await handOver(to, `before-${at}`, request);
    answers(`before-${at}`);
  }
};
const callsAtOnce = (to: SocketStub, ...requests: string[]) =>
  to.receive({
    toolCall: {
      functionCalls: requests.map((request, at) => ({ id: `at-once-${at}`, name: "ask_agent", args: { request } })),
    },
  });
const plants = "Water the plants.";
const beforeTranscript: Record<string, { sent: string; kept: string }> = {};
const wordsAfter = async (to: SocketStub, text: string) => {
  to.receive(transcript(text));
  advance(700);
  await Bun.sleep(0);
};
beforeTranscript.cough = await requestsOf(async (call) => {
  await answeredBefore(call, mail);
  speaks(call);
  call.receive(toolCall("call-73", mail));
  advance(300);
  speaks(call);
  await wordsAfter(call, mail);
});
beforeTranscript.interrupted = await requestsOf(async (call) => {
  await answeredBefore(call, mail);
  speaks(call);
  call.receive(toolCall("call-74", mail));
  advance(300);
  call.receive({ serverContent: { interrupted: true } });
  await wordsAfter(call, mail);
});
beforeTranscript.resumed = await requestsOf(async (call) => {
  call.receive({ sessionResumptionUpdate: { newHandle: "resume-4", resumable: true } });
  await answeredBefore(call, mail);
  speaks(call);
  await handOver(call, "call-75", mail);
  const next = new Promise<SocketStub>((resolveSocket) => {
    socketOpened = resolveSocket;
  });
  call.emit("close", { code: 1011, reason: "" });
  (await next).open();
  await Bun.sleep(0);
});
beforeTranscript.hostEnds = await requestsOf(async (call) => {
  await answeredBefore(call, mail);
  speaks(call);
  call.receive(toolCall("call-76", mail));
  advance(200);
  hostEvent({ type: "ended", sessionId: session.sessionId, error: null });
});
check(
  "a request that the user says again is not lost when a sound, an interruption, a new connection or the end comes before its transcript",
  ["cough", "interrupted", "resumed"].every((name) => beforeTranscript[name]?.sent === `${mail}|${mail}`) &&
    beforeTranscript.hostEnds?.sent === mail &&
    beforeTranscript.hostEnds.kept === mail,
  beforeTranscript,
);

const oneSentence: Record<string, string> = {};
oneSentence.both = (
  await requestsOf(async (call) => {
    await answeredBefore(call, mail, bank);
    speaks(call);
    callsAtOnce(call, mail, bank);
    advance(200);
    await wordsAfter(call, `${mail} ${bank}`);
  })
).sent;
oneSentence.third = (
  await requestsOf(async (call) => {
    await answeredBefore(call, bank);
    say(call, `${mail} ${plants} ${bank}`);
    callsAtOnce(call, mail, plants, bank);
    advance(700);
  })
).sent;
oneSentence.otherWords = (
  await requestsOf(async (call) => {
    await answeredBefore(call, "Check the calendar.");
    say(call, "Check my mail and the calendar.");
    callsAtOnce(call, mail, "Check the calendar.");
    advance(700);
  })
).sent;
oneSentence.noEvents = (
  await requestsOf(async (call) => {
    call.receive(transcript(mail));
    await handOver(call, "call-77", mail);
    answers("call-77");
    advance(5_000);
    call.receive(transcript(`${bank} ${mail}`));
    await handOver(call, "call-78", bank);
    answers("call-78");
    advance(5_000);
    await handOver(call, "call-79", mail);
  })
).sent;
check(
  "each request of one sentence is sent, also when the agent answered it before",
  oneSentence.both === [mail, bank, mail, bank].join("|") &&
    oneSentence.third === [bank, mail, plants, bank].join("|") &&
    oneSentence.otherWords === ["Check the calendar.", mail, "Check the calendar."].join("|") &&
    oneSentence.noEvents === [mail, bank, mail].join("|"),
  oneSentence,
);

const otherWording = await requestsOf(async (call) => {
  call.receive(transcript(mail));
  await handOver(call, "call-80", mail);
  answers("call-80");
  advance(5_000);
  await handOver(call, "call-81", mail);
  await wordsAfter(call, "Schau noch mal in meine Post.");
});
const lateFirstTranscript: string[] = [];
for (const events of [false, true])
  lateFirstTranscript.push(
    (
      await requestsOf(async (call) => {
        if (events) call.receive(speechStarts);
        await handOver(call, "call-82", mail);
        if (events) call.receive(speechEnds);
        advance(200);
        call.receive(transcript(mail));
        answers("call-82");
        advance(5_000);
        await handOver(call, "call-83", mail);
        advance(5_000);
      })
    ).sent,
  );
check(
  "a late transcript in other words sends the request, and the late transcript of an answered request does not",
  otherWording.sent === `${mail}|${mail}` && lateFirstTranscript.every((sent) => sent === mail),
  { otherWording, lateFirstTranscript },
);

const nextWords: Record<string, { sent: string; kept: string; firstWords: string | undefined }> = {};
for (const [name, waits, words] of [
  ["much later", 60_000, bank],
  ["other language", 300, "โทรหาธนาคาร"],
] as const) {
  const result = await requestsOf(async (call) => {
    call.receive(transcript(mail));
    await handOver(call, "call-84", mail);
    answers("call-84");
    advance(5_000);
    call.receive(toolCall("call-85", mail));
    advance(waits);
    if (name === "other language") call.receive(transcript(words));
    call.receive(toolCall("call-86", bank));
    advance(200);
    if (name === "much later") call.receive(transcript(words));
    advance(700);
    await Bun.sleep(0);
  });
  nextWords[name] = { ...result, firstWords: heardUser(asks[1]) };
}
const goodbyeAfterRepeat = await requestsOf(async (call) => {
  await answeredWithNoEvents(call);
  call.receive(toolCall("call-87", mail));
  advance(300);
  call.receive(transcript("Goodbye."));
  call.receive(turnComplete);
  advance(700);
  await Bun.sleep(0);
});
const endAfterRepeat = await requestsOf(async (call) => {
  call.receive(transcript(mail));
  await handOver(call, "call-88", mail);
  answers("call-88");
  advance(5_000);
  call.receive(toolCall("call-89", mail));
  advance(1_000);
  call.receive(toolCall("call-90", bank));
  advance(200);
  disposeConversation();
  call.receive(transcript(bank));
  advance(700);
});
check(
  "words after a waiting repeat go with the request that they belong to, and only there",
  Object.values(nextWords).every(({ sent, kept }) => sent === `${mail}|${bank}` && kept === "") &&
    nextWords["much later"]?.firstWords === bank &&
    nextWords["other language"]?.firstWords === "โทรหาธนาคาร" &&
    goodbyeAfterRepeat.sent === mail &&
    endAfterRepeat.kept === "",
  { nextWords, goodbyeAfterRepeat, endAfterRepeat },
);

const stopsBefore = stops.length;
let finishAsk: () => void = () => undefined;
let stoppedTooEarly = true;
const closedWhileWaiting = await requestsOf(async (call) => {
  await answeredBefore(call, mail);
  speaks(call);
  call.receive(toolCall("call-91", mail));
  advance(200);
  holdAsk = new Promise((resolveAsk) => {
    finishAsk = resolveAsk;
  });
  call.emit("close", { code: 1011, reason: "" });
  await Bun.sleep(5);
  stoppedTooEarly = stops.length > stopsBefore;
  finishAsk();
  holdAsk = undefined;
  await Bun.sleep(5);
});
check(
  "a lost connection sends the request that the user says again before the call stops",
  closedWhileWaiting.sent === `${mail}|${mail}` && !stoppedTooEarly && stops.length === stopsBefore + 1,
  { closedWhileWaiting, stoppedTooEarly, stops: stops.length - stopsBefore },
);

const lateWordsAtClose = await requestsOf(async (call) => {
  await answeredWithNoEvents(call);
  call.receive(toolCall("call-92", mail));
  advance(3_000);
  call.receive(transcript(mail));
  advance(200);
  call.emit("close", { code: 1011, reason: "" });
  await Bun.sleep(0);
});
const goodbyeAtEnd = await requestsOf(async (call) => {
  await answeredWithNoEvents(call);
  call.receive(toolCall("call-93", mail));
  advance(300);
  call.receive(transcript("Goodbye."));
  advance(200);
});
check(
  "words that came just before the end of the call decide if a waiting request is sent",
  lateWordsAtClose.sent === `${mail}|${mail}` && lateWordsAtClose.kept === "" && goodbyeAtEnd.sent === mail,
  { lateWordsAtClose, goodbyeAtEnd },
);

const twoSpeeches: string[] = [];
for (const [pieces, secondRequest, secondWords] of [
  [["Call the", " bank."], mail, "And look at my inbox again."],
  [["Call the", " bank."], mail, ""],
  [["", bank], bank, ""],
  [["", bank], mail, ""],
] as const)
  twoSpeeches.push(
    (
      await requestsOf(async (call) => {
        await answeredBefore(call, mail);
        speaks(call);
        call.receive({ serverContent: { interrupted: true } });
        call.receive(turnComplete);
        if (pieces[0]) call.receive(transcript(pieces[0]));
        call.receive(speechStarts);
        call.receive(transcript(pieces[1]));
        await handOver(call, "call-102", bank);
        call.receive(speechEnds);
        if (secondWords) call.receive(transcript(secondWords));
        answers("call-102");
        advance(5_000);
        await handOver(call, "call-103", secondRequest);
      })
    ).sent,
  );
const threeSpeeches: string[] = [];
for (const bankCallsInThird of [true, false])
  threeSpeeches.push(
    (
      await requestsOf(async (call) => {
        await answeredBefore(call, mail);
        speaks(call);
        speaks(call);
        call.receive(transcript(bank));
        if (!bankCallsInThird) call.receive(toolCall("call-104", bank));
        call.receive(speechStarts);
        if (bankCallsInThird) call.receive(toolCall("call-104", bank));
        call.receive(speechEnds);
        call.receive(transcript(plants));
        await handOver(call, "call-105", plants);
        call.receive(transcript("And look at my inbox again."));
        answers("call-104");
        answers("call-105");
        advance(5_000);
        await handOver(call, "call-106", mail);
      })
    ).sent,
  );
check(
  "speeches close together send all their requests, also when a late transcript of the first comes between",
  twoSpeeches.join() === [mail, mail, bank, mail].map((second) => [mail, bank, second].join("|")).join() &&
    threeSpeeches.every((sent) => sent === [mail, bank, plants, mail].join("|")),
  { twoSpeeches, threeSpeeches },
);

const voiceBetween: Record<string, string> = {};
for (const [name, first, late, second, secondCalledEarly] of [
  ["words before", bank, "", "", false],
  ["words late", "", bank, "", false],
  ["no words", "", "", "", false],
  ["other words", bank, "", "And look at my inbox again.", false],
  ["both late", "", bank, "And look at my inbox again.", false],
  ["called in the second", bank, "", "", true],
  ["late and called in the second", "", bank, "", true],
] as const)
  voiceBetween[name] = (
    await requestsOf(async (call) => {
      await answeredBefore(call, mail);
      speaks(call);
      if (first) call.receive(transcript(first));
      voiceSays(call, "You have two letters.");
      call.receive(speechStarts);
      if (!secondCalledEarly) call.receive(speechEnds);
      if (late) call.receive(transcript(late));
      await handOver(call, "call-107", bank);
      if (secondCalledEarly) call.receive(speechEnds);
      if (second) call.receive(transcript(second));
      answers("call-107");
      advance(5_000);
      await handOver(call, "call-108", mail);
      answers("call-108");
      await handOver(call, "call-109", mail);
      await handOver(call, "call-110", bank);
    })
  ).sent;
const oldRepeatAfterSmallTalk: string[] = [];
for (const [smallTalk, request, waits] of [
  ["Hello.", bank, 1_000],
  ["", "", 15_000],
] as const)
  oldRepeatAfterSmallTalk.push(
    (
      await requestsOf(async (call) => {
        await answeredBefore(call, mail);
        speaks(call);
        if (smallTalk) call.receive(transcript(smallTalk));
        voiceSays(call, "Hi, what can I do?");
        advance(waits);
        speaks(call);
        if (request) call.receive(transcript(request));
        await handOver(call, "call-111", bank);
        answers("call-111");
        voiceSays(call, "Done.");
        await handOver(call, "call-112", mail);
        await handOver(call, "call-113", bank);
      })
    ).sent,
  );
check(
  "two sentences with the voice between them send both requests, and small talk lets no repeat through",
  Object.values(voiceBetween).every((sent) => sent === [mail, bank, mail].join("|")) &&
    oldRepeatAfterSmallTalk.every((sent) => sent === [mail, bank].join("|")),
  { voiceBetween, oldRepeatAfterSmallTalk },
);

const answersPart = (callId: string, text: string) =>
  hostEvent({ type: "answer", sessionId: session.sessionId, callId, success: true, text, more: true });
const repeatAfterFirstPart = await requestsOf(async (call) => {
  say(call, mail);
  await handOver(call, "call-114", mail);
  answersPart("call-114", "You have two letters.");
  await handOver(call, "call-115", mail);
  answers("call-114");
  await handOver(call, "call-116", mail);
});
const repeatDuringApproval = await requestsOf(async (call) => {
  say(call, mail);
  await handOver(call, "call-117", mail);
  answersPart("call-117", LIVE_VOICE_APPROVAL_NOTICE);
  await handOver(call, "call-118", mail);
});
const failsAfterFirstPart = await requestsOf(async (call) => {
  say(call, mail);
  await handOver(call, "call-119", mail);
  answersPart("call-119", "You have two letters.");
  answers("call-119", false);
  await handOver(call, "call-120", mail);
});
check(
  "a repeat after the first part of an answer is not sent, and a repeat while an approval waits or after a failure is",
  repeatAfterFirstPart.sent === mail &&
    repeatDuringApproval.sent === `${mail}|${mail}` &&
    failsAfterFirstPart.sent === `${mail}|${mail}`,
  { repeatAfterFirstPart, repeatDuringApproval, failsAfterFirstPart },
);

const failsWhileReconnecting = await requestsOf(async (call) => {
  call.receive({ sessionResumptionUpdate: { newHandle: "resume-5", resumable: true } });
  say(call, mail);
  await handOver(call, "call-121", mail);
  const next = new Promise<SocketStub>((resolveSocket) => {
    socketOpened = resolveSocket;
  });
  call.emit("close", { code: 1011, reason: "" });
  answersPart("call-121", "You have two letters.");
  answers("call-121", false);
  const again = await next;
  again.open();
  again.receive({ setupComplete: {} });
  await handOver(again, "call-122", mail);
});
const rejectedAfterAnswer = await requestsOf(async (call) => {
  let rejectAsk: () => void = () => undefined;
  holdAsk = new Promise((resolveAsk) => {
    rejectAsk = resolveAsk;
  });
  refuseAsk = true;
  say(call, mail);
  await handOver(call, "call-123", mail);
  answers("call-123");
  rejectAsk();
  await Bun.sleep(5);
  holdAsk = undefined;
  refuseAsk = false;
  await handOver(call, "call-124", mail);
});
const joinedDuringApproval = await requestsOf(async (call) => {
  say(call, mail);
  await handOver(call, "call-125", mail);
  await handOver(call, "call-126", mail);
  hostEvent({
    type: "answer",
    sessionId: session.sessionId,
    callId: "call-125",
    success: true,
    text: GEMINI_LIVE_ANSWERED_MARK,
  });
  answersPart("call-126", LIVE_VOICE_APPROVAL_NOTICE);
  await handOver(call, "call-127", mail);
  answers("call-126");
  answers("call-127");
  await handOver(call, "call-128", mail);
});
const lateOutcomes = { failsWhileReconnecting, rejectedAfterAnswer, joinedDuringApproval };
check(
  "only the last outcome of a request decides if a repeat is sent",
  failsWhileReconnecting.sent === `${mail}|${mail}` &&
    rejectedAfterAnswer.sent === mail &&
    joinedDuringApproval.sent === `${mail}|${mail}|${mail}`,
  lateOutcomes,
);

const callBeforeSpeechEnds: string[] = [];
for (const [first, rest] of [
  [mail, ""],
  ["Check my", " mail."],
] as const)
  callBeforeSpeechEnds.push(
    (
      await requestsOf(async (call) => {
        call.receive(speechStarts);
        call.receive(transcript(first));
        await handOver(call, "call-96", mail);
        call.receive(speechEnds);
        if (rest) call.receive(transcript(rest));
        answers("call-96");
        advance(5_000);
        await handOver(call, "call-97", mail);
      })
    ).sent,
  );
const callAfterSmallTalk: string[] = [];
for (const [smallTalk, turnEnds] of [
  ["Hello.", true],
  ["Hello.", false],
  [mail, true],
  [mail, false],
] as const)
  callAfterSmallTalk.push(
    (
      await requestsOf(async (call) => {
        say(call, smallTalk);
        call.receive({ serverContent: { outputTranscription: { text: "Hi, what can I do?" } } });
        if (turnEnds) call.receive(turnComplete);
        call.receive(speechStarts);
        call.receive(toolCall("call-100", mail));
        call.receive(speechEnds);
        await wordsAfter(call, mail);
        answers("call-100");
        advance(5_000);
        await handOver(call, "call-101", mail);
      })
    ).sent,
  );
const speechAfterCall: string[] = [];
for (const [words, answer] of [
  [mail, ""],
  ["Look at my inbox.", "Ja."],
] as const)
  speechAfterCall.push(
    (
      await requestsOf(async (call) => {
        await answeredBefore(call, "Yes.");
        say(call, words);
        call.receive(speechStarts);
        await handOver(call, "call-98", mail);
        call.receive(speechEnds);
        if (answer) call.receive(transcript(answer));
        answers("call-98");
        advance(5_000);
        await handOver(call, "call-99", "Yes.");
      })
    ).sent,
  );
check(
  "a call that comes before the end of its speech is not sent again, and the next speech is",
  callBeforeSpeechEnds.every((sent) => sent === mail) &&
    callAfterSmallTalk.every((sent) => sent === mail) &&
    speechAfterCall.every((sent) => sent === `Yes.|${mail}|Yes.`),
  { callBeforeSpeechEnds, callAfterSmallTalk, speechAfterCall },
);

const repeatOnNewConnection = await requestsOf(async (call) => {
  call.receive({ sessionResumptionUpdate: { newHandle: "resume-3", resumable: true } });
  say(call, mail);
  await handOver(call, "call-69", mail);
  answers("call-69");
  const next = new Promise<SocketStub>((resolveSocket) => {
    socketOpened = resolveSocket;
  });
  call.emit("close", { code: 1011, reason: "" });
  const again = await next;
  again.open();
  again.receive({ setupComplete: {} });
  await handOver(again, "call-70", mail);
});
check(
  "after a lost connection the request is sent again, because Gemini can miss the answer",
  repeatOnNewConnection.sent === `${mail}|${mail}`,
  repeatOnNewConnection,
);

const joinedWords = await keptBy(async (call) => {
  say(call, "Check my mail.");
  call.receive(toolCall("call-36", "Check my mail."));
  advance(700);
  await Bun.sleep(0);
  say(call, "And call Ann.");
  voiceSays(call, "Okay.");
  call.receive(toolCall("call-37", "Check my mail."));
  advance(700);
  await Bun.sleep(0);
  disposeConversation();
});
const lateWordsOfRequest = await keptBy(async (call) => {
  call.receive(speechStarts);
  call.receive(speechEnds);
  call.receive(toolCall("call-38", "Rename the report."));
  advance(2_000);
  await Bun.sleep(0);
  disposeConversation();
  call.receive(transcript("Rename the report and move it to the archive."));
  advance(700);
});
check(
  "words that a repeated hand-off or a short request leaves out are kept",
  joinedWords.join() === "And call Ann." &&
    lateWordsOfRequest.join() === "Rename the report and move it to the archive.",
  { joinedWords, lateWordsOfRequest },
);

const goodbyeWords = await keptBy((call) => {
  say(call, "Bye!");
  call.receive(speechStarts);
  call.receive(speechEnds);
  call.receive(transcript("..."));
  disposeConversation();
});
check("a goodbye and a line with no words are not kept", goodbyeWords.length === 0, goodbyeWords);
const wordsBeforeGoodbye = await keptBy(async (call) => {
  say(call, "Rename the report.");
  voiceSays(call, "Okay.");
  say(call, "Bye!");
  voiceSays(call, "Goodbye, and have a great day!");
  advance(10_000);
  await Bun.sleep(0);
});
check(
  "the voice's goodbye does not drop words",
  wordsBeforeGoodbye.join() === "Rename the report.",
  wordsBeforeGoodbye,
);

const setupHandle = (of: SocketStub) => field(JSON.parse(of.sent[0] ?? "null"), "setup", "sessionResumption", "handle");
const nextSocket = () =>
  new Promise<SocketStub>((resolveSocket) => {
    socketOpened = resolveSocket;
  });
async function closed(call: SocketStub, code: number, reason: string): Promise<SocketStub> {
  const next = nextSocket();
  call.emit("close", { code, reason });
  const opened = await next;
  opened.open();
  return opened;
}
const SESSION_GONE = "BidiGenerateContent session not found or expired";
async function resumeAfterDrop(call: SocketStub): Promise<SocketStub> {
  call.receive({ sessionResumptionUpdate: { newHandle: "resume-gone", resumable: true } });
  const resumed = await closed(call, 1011, "Internal error encountered.");
  assert.equal(setupHandle(resumed), "resume-gone");
  return resumed;
}

let freshCall:
  | {
      handle: Json | undefined;
      phase: string | undefined;
      error: string | null | undefined;
      heard: string | undefined;
    }
  | undefined;
const errorsBeforeFresh = shownErrors.length;
const wordsAfterFresh = await keptBy(async (call) => {
  say(call, "Rename the report.");
  const fresh = await closed(await resumeAfterDrop(call), 1008, SESSION_GONE);
  fresh.receive({ setupComplete: {} });
  freshCall = {
    handle: setupHandle(fresh),
    phase: conversation?.phase(),
    error: conversation?.error(),
    heard: undefined,
  };
  say(fresh, "Then send it to Tom.");
  fresh.receive(toolCall("call-40", "Then send it to Tom."));
  advance(2_000);
  await Bun.sleep(0);
  freshCall.heard = heardUser(asks.at(-1));
});
check(
  "a resume that Google refuses starts a new session, and the call keeps its words",
  freshCall?.handle === undefined &&
    freshCall?.phase === "listening" &&
    freshCall.error === null &&
    freshCall.heard === "Rename the report. Then send it to Tom." &&
    wordsAfterFresh.length === 0 &&
    shownErrors.length === errorsBeforeFresh,
  { freshCall, wordsAfterFresh, shownErrors },
);

let retriedHandles: (Json | undefined)[] = [];
await keptBy(async (call) => {
  const first = await resumeAfterDrop(call);
  const second = await closed(first, 1011, "Internal error encountered.");
  const third = await closed(second, 1011, "Internal error encountered.");
  const fresh = await closed(third, 1011, "Internal error encountered.");
  fresh.receive({ setupComplete: {} });
  retriedHandles = [first, second, third, fresh].map(setupHandle);
});
check(
  "a short Google error retries the same session three times before a new session starts",
  retriedHandles.slice(0, 3).every((handle) => handle === "resume-gone") && retriedHandles[3] === undefined,
  retriedHandles,
);

let askedBeforeStop: { asks: number; stops: number } | undefined;
await keptBy(async (call) => {
  const stopsBefore = stops.length;
  let hostTakes: () => void = () => undefined;
  holdAsk = new Promise((resolveAsk) => {
    hostTakes = resolveAsk;
  });
  say(call, "Water the plants.");
  call.receive(toolCall("call-41", "Water the plants."));
  const resumed = await resumeAfterDrop(call);
  const next = nextSocket();
  resumed.emit("close", { code: 1008, reason: SESSION_GONE });
  await Bun.sleep(0);
  askedBeforeStop = { asks: asks.length, stops: stops.length - stopsBefore };
  hostTakes();
  holdAsk = undefined;
  const fresh = await next;
  fresh.open();
  fresh.receive({ setupComplete: {} });
  assert.equal(conversation?.phase(), "listening");
});
check(
  "a waiting request reaches the host before the old session ends",
  askedBeforeStop?.asks === 1 && askedBeforeStop.stops === 0,
  askedBeforeStop,
);

let failedTwice: { phase: string | undefined; toast: string | undefined } | undefined;
const wordsAfterTwoFailures = await keptBy(async (call) => {
  say(call, "Feed the cat.");
  const fresh = await closed(await resumeAfterDrop(call), 1008, SESSION_GONE);
  fresh.emit("close", { code: 1008, reason: SESSION_GONE });
  await Bun.sleep(0);
  failedTwice = { phase: conversation?.phase(), toast: shownErrors.at(-1) };
});
check(
  "when the new session fails too, the call ends with the unmute text and keeps the words once",
  failedTwice?.phase === "ended" &&
    failedTwice.toast === "Gemini live voice lost its connection. Unmute the microphone to start it again." &&
    wordsAfterTwoFailures.join() === "Feed the cat.",
  { failedTwice, wordsAfterTwoFailures },
);

const endingsBeforeGone = endings;
for (const handOff of [[toolCall("call-42", "Bye!")], []])
  await keptBy(async (call) => {
    say(call, "Bye!");
    for (const message of handOff) call.receive(message);
    (await resumeAfterDrop(call)).emit("close", { code: 1008, reason: SESSION_GONE });
    await Bun.sleep(0);
  });
check(
  "a goodbye, with or without a hand-off, ends the call and starts no new session",
  endings === endingsBeforeGone + 2,
  endings - endingsBeforeGone,
);

interface WebLiveVoiceModule {
  webLiveVoicePort(
    request: () => TeamApiRequest,
    callRequest: () => () => TeamApiRequest | undefined,
    onHostEvent: () => () => void,
    liveModel: () => null,
    hostTakesLanguages: () => boolean,
  ): {
    startLive(input: { agentId: string; sdp: string }): Promise<unknown>;
    stopLive(input: { sessionId: string }): Promise<string | undefined>;
  };
}
function isWebLiveVoiceModule(value: unknown): value is WebLiveVoiceModule {
  return isDynamicRecord(value) && typeof value.webLiveVoicePort === "function";
}
function webLiveVoiceModule(value: unknown): WebLiveVoiceModule {
  assert.ok(isWebLiveVoiceModule(value), "The web live voice module has no expected exports.");
  return value;
}
const { webLiveVoicePort } = webLiveVoiceModule(await import(pathToFileURL(WEB_LIVE_VOICE).href));
const stopsSent: string[] = [];
const hostOf =
  (name: string, unsentWords?: string): TeamApiRequest =>
  async (_method, path, decode) => {
    if (path === LIVE_VOICE_ROUTES.stop) stopsSent.push(name);
    return decode(path === LIVE_VOICE_ROUTES.start ? { sessionId: "web-call", sdp: "answer" } : { unsentWords });
  };
const hostsOnline = new Map<string, TeamApiRequest>([
  ["first", hostOf("first", "Fix the pricing page.")],
  ["second", hostOf("second")],
]);
let selectedHost = "first";
const hostRequest = (name: string) => hostsOnline.get(name) ?? hostOf(name);
const webPort = webLiveVoicePort(
  () => hostRequest(selectedHost),
  () => {
    const name = selectedHost;
    return () => hostsOnline.get(name);
  },
  () => () => undefined,
  () => null,
  () => false,
);
const webWords: string[] = [];
const firstHost = hostRequest("first");
await webPort.startLive({ agentId: agent.id, sdp: "offer" });
selectedHost = "second";
hostsOnline.delete("first");
const webStop = stopLiveCall(
  () => webPort.stopLive({ sessionId: "web-call" }),
  (words) => webWords.push(words),
);
await Bun.sleep(0);
const wordsWhileOffline = webWords.length;
hostsOnline.set("first", firstHost);
advance(1_000);
await webStop;
check(
  "in the web client, a call that ends after a change of server gets its words from the server of the call (#39102)",
  wordsWhileOffline === 0 && webWords.join() === "Fix the pricing page." && stopsSent.join() === "first",
  { webWords, stopsSent },
);

const hintedSetup: Json = JSON.parse(session.setup, (key: string, value: Json) =>
  key === "inputAudioTranscription" ? { languageCodes: ["ru-RU"] } : value,
);
const refuseConnection = async (refusals: number) => {
  nextSession = { ...session, sessionId: "gemini-hinted", setup: JSON.stringify(hintedSetup) };
  startedWith.length = 0;
  const sockets: SocketStub[] = [];
  socketOpened = (opened) => {
    sockets.push(opened);
    opened.open();
    if (sockets.length <= refusals) opened.emit("close", { code: 1007, reason: "Unsupported language code." });
    else opened.receive({ setupComplete: {} });
  };
  createRoot((dispose) => {
    conversation = createGeminiLiveConversation({
      agentId: agent.id,
      serverId: "local",
      agentName: () => agent.name,
      end: dispose,
      keepWords: () => undefined,
      port,
    });
    disposeConversation = dispose;
  });
  for (let turn = 0; turn < 20; turn += 1) await Bun.sleep(0);
  const result = {
    startedWith: [...startedWith],
    sentCodes: sockets.map((opened) => (opened.sent[0] ?? "").includes("languageCodes")),
    phase: conversation?.phase(),
  };
  disposeConversation();
  nextSession = session;
  return result;
};
const accepted = await refuseConnection(0);
const refusedOnce = await refuseConnection(1);
const refusedTwice = await refuseConnection(2);
check(
  "a call that Google refuses at the connection with language codes starts once more without them (#40031)",
  JSON.stringify(accepted.sentCodes) === "[true]" &&
    accepted.phase === "listening" &&
    JSON.stringify(refusedOnce.startedWith) === JSON.stringify([null, []]) &&
    JSON.stringify(refusedOnce.sentCodes) === JSON.stringify([true, false]) &&
    refusedOnce.phase === "listening",
  { accepted, refusedOnce },
);
check(
  "a second refusal ends the call (#40031)",
  refusedTwice.startedWith.length === 2 && refusedTwice.phase === "ended",
  refusedTwice,
);

const languagesSentBy = async (languages: string[]) => {
  const before = { window: globalThis.window, navigator: globalThis.navigator };
  const voice = {
    ...port,
    getSettings: async () => ({
      language: AUTOMATIC_VOICE_LANGUAGE,
      modelId: multilingualVoiceModelId([]),
      preferredLanguages: null,
    }),
    getServer: async () => null,
  };
  startedWith.length = 0;
  Object.defineProperty(globalThis, "navigator", { configurable: true, value: { ...before.navigator, languages } });
  Object.assign(globalThis, { window: { openbot: { voice } } });
  createRoot((dispose) => {
    conversation = createGeminiLiveConversation({
      agentId: agent.id,
      serverId: "local",
      agentName: () => agent.name,
      end: dispose,
      keepWords: () => undefined,
    });
    disposeConversation = dispose;
  });
  for (let turn = 0; turn < 20; turn += 1) await Bun.sleep(0);
  disposeConversation();
  Object.defineProperty(globalThis, "navigator", { configurable: true, value: before.navigator });
  Object.assign(globalThis, { window: before.window });
  return startedWith.at(-1);
};
const sentFor: Record<string, string[] | undefined> = {};
for (const locales of [
  "zh-TW",
  "zh-Hant-TW",
  "zh-HK",
  "zh-Hant-MO",
  "zh-CN",
  "zh-Hans-HK",
  "zh",
  "zh-CN zh zh-TW zh-HK",
  "zh-TW zh-HK zh-CN",
  "zh-Hant en-HK zh-HK",
  "zh-Hant",
  "ru-RU",
  "en-GB",
])
  sentFor[locales] = await languagesSentBy(locales.split(" "));
check(
  "a call sends the Chinese script and Cantonese of the computer, and no list when it knows only English (#40031)",
  isDeepStrictEqual(sentFor, {
    "zh-TW": ["en", "zh-Hant"],
    "zh-Hant-TW": ["en", "zh-Hant"],
    "zh-HK": ["en", "yue", "zh-Hant"],
    "zh-Hant-MO": ["en", "yue", "zh-Hant"],
    "zh-CN": ["en", "zh"],
    "zh-Hans-HK": ["en", "zh"],
    zh: ["en", "zh"],
    "zh-CN zh zh-TW zh-HK": ["en", "zh"],
    "zh-TW zh-HK zh-CN": ["en", "zh-Hant"],
    "zh-Hant en-HK zh-HK": ["en", "yue", "zh-Hant"],
    "zh-Hant": ["en", "zh-Hant"],
    "ru-RU": ["en", "ru"],
    "en-GB": [],
  }),
  sentFor,
);

const meetings = "Your first meeting is at ten in the big room, and lunch with Tom is at one.";
const replyPart = (to: SocketStub, text: string) =>
  to.receive({
    serverContent: { modelTurn: { parts: [{ inlineData: { data: "AAA=" } }] }, outputTranscription: { text } },
  });
const interrupts: Json = { serverContent: { interrupted: true } };
async function overReply(reply: string, run: (call: SocketStub) => Promise<void> | void) {
  let echoCall: SocketStub | undefined;
  const result = await requestsOf(async (call) => {
    echoCall = call;
    say(call, mail);
    await handOver(call, "asked", mail);
    answers("asked");
    replyPart(call, reply);
    await run(call);
  });
  return {
    sent: result.sent.split("|").slice(1).join("|"),
    kept: result.kept,
    said: asks.slice(1).map(heardUser).join("|"),
    silent: (echoCall ? toolResponses(echoCall) : []).some(
      (answer) => field(answer, "id") === "echo" && field(answer, "scheduling") === "SILENT",
    ),
    phase: conversation?.phase(),
  };
}
const hearsBack = (reply: string, text: string, request = text) =>
  overReply(reply, async (call) => {
    for (const message of [speechStarts, interrupts, speechEnds, transcript(text)]) call.receive(message);
    await handOver(call, "echo", request);
  });
const dropped = { sent: "", kept: "", said: "", silent: true, phase: "listening" };
const [chineseReply, thaiReply] = [
  "你的第一个会议十点在大会议室开始，中午和汤姆吃饭。",
  "การประชุมแรกของคุณเริ่มสิบโมงที่ห้องใหญ่",
];
const receiveAll = (to: SocketStub, ...messages: Json[]) => {
  for (const message of messages) to.receive(message);
};
const echoes = {
  whole: await hearsBack(meetings, meetings),
  cutOff: await hearsBack(meetings, "Your first meeting is at ten in the"),
  chinese: await hearsBack(chineseReply, "你的第一个会议十点在大会议室开始"),
  thai: await hearsBack(thaiReply, thaiReply),
  voiceTalksBetween: await overReply(meetings, async (call) => {
    for (const message of [speechStarts, interrupts, speechEnds, transcript(meetings)]) call.receive(message);
    advance(3_000);
    replyPart(call, "Let me check.");
    await handOver(call, "echo", meetings);
  }).then((result) => ({ ...result, phase: "listening" })),
};
check(
  "a reply that the microphone hears from the speakers is not sent as a request of the user (#46673)",
  Object.values(echoes).every((echo) => isDeepStrictEqual(echo, dropped)),
  echoes,
);

const piecesOfEcho = await overReply(meetings, async (call) => {
  call.receive(speechStarts);
  call.receive(transcript("Your first "));
  replyPart(call, " Your second meeting ");
  call.receive(transcript("meeting is at "));
  replyPart(call, "is at two.");
  call.receive(turnComplete);
  for (const message of [transcript("ten in the big room"), interrupts, speechEnds]) call.receive(message);
});
const movedMeeting = "Please move it to eleven.";
const withNewWords = {
  after: await hearsBack(meetings, `Your first meeting is at ten in the big room. ${movedMeeting}`),
  requestOnly: await hearsBack(meetings, `Your first meeting is at ten in the big room. ${movedMeeting}`, movedMeeting),
};
check(
  "an echo that comes in parts leaves nothing in the message box, and the new words of the user after an echo are sent alone (#46673)",
  piecesOfEcho.sent === "" &&
    piecesOfEcho.kept === "" &&
    Object.values(withNewWords).every(
      ({ sent, said, kept }) => sent === movedMeeting && said === movedMeeting && kept === "",
    ),
  { piecesOfEcho, withNewWords },
);

const report = "Send the report to Tom tomorrow morning.";
const agrees = "Okay, I will send the report to Tom tomorrow morning.";
const [echoStart, heardEcho] = [
  "Your first meeting is at ten in the big room.",
  [speechStarts, interrupts, speechEnds],
];
const voiceAgrees = {
  before: await overReply(meetings, async (call) => {
    receiveAll(call, speechStarts, interrupts, transcript(report), speechEnds);
    replyPart(call, agrees);
    await handOver(call, "echo", report);
  }),
  after: await overReply(meetings, async (call) => {
    receiveAll(call, speechStarts, interrupts, transcript(report), speechEnds, toolCall("echo", report));
    advance(200);
    replyPart(call, agrees);
    advance(500);
    await Bun.sleep(0);
  }),
  cough: await overReply(meetings, async (call) => {
    receiveAll(call, interrupts, speechStarts, speechEnds);
    replyPart(call, agrees);
    receiveAll(call, speechStarts, speechEnds, transcript(report));
    await handOver(call, "echo", report);
  }),
};
const agreesInParts = await overReply(meetings, async (call) => {
  receiveAll(call, speechStarts, interrupts, transcript(report));
  replyPart(call, "Send the report ");
  replyPart(call, "to Tom tomorrow morning. I will do that.");
  await handOver(call, "echo", report);
});
const coughOverAgreement = await overReply("Done.", async (call) => {
  advance(5_000);
  receiveAll(call, speechStarts, transcript("Send "), speechEnds);
  replyPart(call, `${report} I will do that.`);
  receiveAll(call, speechStarts, interrupts, speechEnds, transcript("the report to Tom tomorrow morning."));
  await handOver(call, "echo", report);
});
const saysYes = await overReply(`${report} Is that right?`, async (call) => {
  receiveAll(call, speechStarts, interrupts, transcript("Yes please."), speechEnds);
  await handOver(call, "echo", report);
});
const yesInUnsent = await overReply(`${report} Is that right?`, async (call) => {
  receiveAll(call, ...heardEcho, transcript(`${report} Yes please.`));
  replyPart(call, "Okay.");
  call.receive(turnComplete);
  await handOver(call, "echo", report);
});
const secondCall = await overReply(meetings, async (call) => {
  receiveAll(call, turnComplete, ...heardEcho, transcript(meetings));
  callsAtOnce(call, meetings, mail);
  advance(300);
  call.receive(transcript(` ${mail}`));
  advance(2_000);
  await Bun.sleep(0);
});
const oldReply = await overReply(`Shall I? ${report}`, async (call) => {
  call.receive(turnComplete);
  conversation?.interrupt();
  advance(4_000);
  call.receive({ serverContent: { modelTurn: { parts: [{ inlineData: { data: "AAA=" } }] } } });
  receiveAll(call, ...heardEcho, transcript(report));
  await handOver(call, "echo", report);
});
const agreedAtEnd = await overReply(meetings, (call) => {
  receiveAll(call, speechStarts, interrupts, transcript(report), speechEnds);
  replyPart(call, agrees);
  call.receive(turnComplete);
});
const changes = {
  name: await hearsBack(
    "Should I send the weekly report to Tom tomorrow morning?",
    "Send the weekly report to Ann tomorrow morning.",
  ),
  time: await hearsBack(meetings, "No, your first meeting is at eleven in the big room."),
  more: await hearsBack(
    "Should I send the report to Tom tomorrow morning?",
    "Send the report to Tom tomorrow morning but without the prices.",
  ),
};
const signs = [];
for (const [reply, text] of [
  ["Set the temperature to 5 degrees?", "Set the temperature to -5 degrees."],
  ["Write the small app in C?", "Write the small app in C#."],
  ["Set the new price to $50?", "Set the new price to €50."],
] as const)
  signs.push({ text, sent: (await hearsBack(reply, text)).sent });
const cancelsLunch = await hearsBack(meetings, "Your first meeting is at ten in the big room. Cancel lunch with Tom.");
check(
  "a request over a reply is not lost when the voice then repeats it, or when the user changes a word of the reply (#46673)",
  Object.values(voiceAgrees).every(({ sent }) => sent === report) &&
    agreesInParts.sent === report &&
    coughOverAgreement.sent === report &&
    saysYes.sent === report &&
    saysYes.said === "Yes please." &&
    yesInUnsent.sent === report &&
    secondCall.sent === mail &&
    oldReply.sent === report &&
    signs.every(({ text, sent }) => sent === text) &&
    agreedAtEnd.kept === report &&
    changes.name.sent === "Send the weekly report to Ann tomorrow morning." &&
    changes.time.sent === "No, your first meeting is at eleven in the big room." &&
    changes.more.sent === "Send the report to Tom tomorrow morning but without the prices." &&
    cancelsLunch.sent === "Cancel lunch with Tom.",
  {
    voiceAgrees,
    agreesInParts,
    coughOverAgreement,
    saysYes,
    yesInUnsent,
    secondCall,
    oldReply,
    signs,
    agreedAtEnd,
    changes,
    cancelsLunch,
  },
);

const repeatedEcho = await overReply(meetings, async (call) => {
  receiveAll(call, ...heardEcho, transcript(`${echoStart} ${movedMeeting}`));
  await handOver(call, "echo", `${echoStart} ${movedMeeting}`);
  answers("echo");
  voiceSays(call, "Done.");
  await handOver(call, "again", `${echoStart} ${movedMeeting}`);
});
const endingsBeforeEcho = endings;
const goodbyeEcho = await overReply(`${echoStart} Goodbye!`, async (call) => {
  receiveAll(call, ...heardEcho, transcript(`${echoStart} Bye.`), turnComplete);
  call.receive(toolCall("echo", `${echoStart} Bye.`));
  advance(5_000);
});
const laterBye = await overReply(meetings, (call) => {
  receiveAll(
    call,
    speechStarts,
    transcript("Tell me later."),
    turnComplete,
    transcript(" Bye!"),
    speechEnds,
    turnComplete,
  );
});
check(
  "an echo sends no request twice and does not change how a goodbye ends the call (#46673)",
  repeatedEcho.sent === movedMeeting && endings === endingsBeforeEcho && laterBye.kept === "Tell me later.",
  { repeatedEcho, goodbyeEcho, laterBye, endings: endings - endingsBeforeEcho },
);

const options =
  "I can do one of these. Reply to Anna about the budget. Move the meeting to Friday. Cancel the trip to Rome. Which one do you want?";
const picked: { text: string; sent: string }[] = [];
for (const [reply, text, after] of [
  [options, "Move the meeting to Friday.", 5_000],
  [options, "Reply to Anna about the budget. Say yes.", 5_000],
  [options, "Cancel the trip to Rome.", 0],
  ["Send the report to Tom and Ann. Is that right?", "Send the report to Tom.", 2_000],
  ["Delete the old photos from June and July?", "Delete the old photos from June.", 1_600],
  ["Send it to Tom this evening, or wait until Monday?", "Send it to Tom this evening.", 3_000],
] as const) {
  const { sent } = await overReply(reply, async (call) => {
    advance(after);
    receiveAll(call, speechStarts, interrupts, speechEnds, transcript(text));
    await handOver(call, "echo", text);
  });
  picked.push({ text, sent });
}
check(
  "the user can pick an option from the reply or shorten its sentence while it plays (#46673)",
  picked.every(({ text, sent }) => sent === text),
  picked,
);

const choice = "Should I send the report to Tom tomorrow morning, or wait until Monday?";
const ownRequests: Record<string, string> = {};
for (const text of [
  "Lunch with Tom.",
  "Stop.",
  "Move lunch with Tom to two and cancel the first meeting.",
  "No, the first meeting is at eleven in the big room.",
])
  ownRequests[text] = (await hearsBack(meetings, text)).sent;
const chosen = "Send the report to Tom tomorrow morning.";
const answersTheVoice = await overReply(choice, async (call) => {
  call.receive(turnComplete);
  conversation?.interrupt();
  advance(300);
  say(call, chosen);
  await handOver(call, "echo", chosen);
});
check(
  "the user can still interrupt with a short or changed part of the reply, and can answer with its words when it is over (#46673)",
  Object.entries(ownRequests).every(([text, sent]) => sent === text) && answersTheVoice.sent === chosen,
  { ownRequests, answersTheVoice },
);

await mkdir(OUT, { recursive: true });
await writeFile(join(OUT, "report.json"), `${JSON.stringify({ checks, asks }, null, 2)}\n`);
process.stdout.write(
  `Gemini live transcript settle E2E passed: ${checks.length} checks. Report: ${join(OUT, "report.json")}\n`,
);
