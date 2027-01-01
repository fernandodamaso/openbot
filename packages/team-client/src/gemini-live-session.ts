import {
  GEMINI_LIVE_ANSWERED_MARK,
  GEMINI_LIVE_LONG_ANSWER_MARK,
  type GeminiLiveAsk,
  type GeminiLiveEvent,
  type GeminiLiveLine,
  type GeminiLiveSession,
  type GeminiLiveStart,
  type GeminiLiveStop,
  LIVE_VOICE_APPROVAL_NOTICE,
} from "@openbot/contracts/ipc";
import {
  comparableWords,
  type GoodbyeWait,
  voiceCallEnding,
  waitForGoodbye,
} from "@openbot/contracts/voice-call-ending";
import { Option, Schema } from "effect";
import { startsReply, withoutReplyEcho } from "./reply-echo";

const GEMINI_LIVE_URL =
  "wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContentConstrained";
export const GEMINI_LIVE_INPUT_RATE = 16_000;
export const GEMINI_LIVE_OUTPUT_RATE = 24_000;
const ASK_TOOL = "ask_agent";
const HEARD_LIMIT = 40;
const HEARD_LINE_LIMIT = 4_000;
const SENT_LINE_LIMIT = 20;
const SPOKEN_LINE_LIMIT = 980;
const PROMPT_LINE_LIMIT = 1_000;
const PROMPT_CALL_LIMIT = 4_000;
const PROMPT_SPEAKERS = { user: "User: ", assistant: "Voice assistant: " } as const;
const REQUEST_LIMIT = 20_000;
const RECONNECT_LIMIT = 3;
const TRANSCRIPT_QUIET_MS = 700;
const TRANSCRIPT_WAIT_MS = 2_000;
const SAME_SPEECH_CALLS_MS = 3_000;
const QUICK_SPEECH_MS = 10_000;
const ECHO_START_MS = 1_500;
const GOODBYE_RESULT = "The user ended the call. Say only a short goodbye in the user's language.";
const REFUSED_CLOSE_CODES: ReadonlySet<number> = new Set([1007, 1008]);
const SCHEDULING_REFUSAL = /\bscheduling\b/i;
const CONTINUE_REFUSAL = /\bwill_?continue\b/i;
const LANGUAGE_CODES_FIELD = '"languageCodes"';

export interface GeminiLivePort {
  startGeminiLive: (input: GeminiLiveStart, serverId: string) => Promise<GeminiLiveSession>;
  askGeminiLive: (input: GeminiLiveAsk) => Promise<void>;
  stopGeminiLive: (input: GeminiLiveStop) => Promise<void>;
  onGeminiLiveEvent: (listener: (event: GeminiLiveEvent) => void) => () => void;
}

export type GeminiLiveStep = "starting" | "listening" | "thinking" | "speaking";

export interface GeminiLiveAudio {
  openMicrophone: () => Promise<void>;
  prepare: () => void;
  started: () => void;
  capture: () => void;
  setMicrophone: (enabled: boolean) => void;
  play: (data: string) => boolean;
  playing: () => boolean;
  stopPlayback: () => void;
  close: () => void;
}

export interface GeminiLiveView {
  step: (step: GeminiLiveStep) => void;
  transcript?: (role: GeminiLiveLine["role"], text: string) => void;
  muted: (muted: boolean) => void;
  failed: (message: string | null) => void;
  ended: (wordsKept: boolean) => void;
  endedReason: (message: string) => void;
  wordsKept: () => void;
  restarting: () => void;
  microphoneFailure: (error: unknown) => string;
  startFailure: (error: unknown) => string;
}

export interface GeminiLiveText {
  disconnected: () => string;
  connectionLost: () => string;
  failed: (reason: string) => string;
  message: (error: unknown, fallback: string) => string;
}

export interface GeminiLiveSessionDeps {
  port: GeminiLivePort;
  audio: GeminiLiveAudio;
  view: GeminiLiveView;
  text: GeminiLiveText;
  agentId: string;
  taskId: string | null;
  serverId: string;
  agentName: () => string | undefined;
  keepWords: (words: string) => void;
  end: () => void;
  startMuted?: boolean;
  restart?: (start: () => Promise<void>) => Promise<void>;
}

interface SettlingAsk {
  readonly callId: string;
  readonly request: string;
  readonly calledAt: number;
  timer: ReturnType<typeof setTimeout> | undefined;
}

interface SpokenReply {
  words: string;
  startedAt: number;
  hasSound: boolean;
}

interface UserSpeech {
  words: string;
  starts: number;
  isAnswered: boolean;
  calledAt: number;
  activeAt: number;
  passedStarts: number;
  passedWords: string | null;
  readonly requests: Set<string>;
}

interface DoubtfulAsk {
  readonly callId: string;
  readonly request: string;
  readonly calledAt: number;
  words: string;
  isItsSpeech: boolean;
  hasNewerCall: boolean;
  timer: ReturnType<typeof setTimeout> | undefined;
}

interface LastCall {
  readonly callId: string;
  readonly carried: string;
}

interface RefusedAsk {
  readonly request: string;
  readonly words: readonly string[];
  readonly lines: readonly GeminiLiveLine[];
}

interface ToolAnswer {
  readonly id: string;
  readonly name: string;
  readonly response: Readonly<Record<string, string>>;
  readonly silent?: boolean;
  readonly outcome?: { readonly words: string; readonly isAnswered: boolean };
  readonly willContinue?: boolean;
}

const Transcription = Schema.Struct({ text: Schema.optionalKey(Schema.String) });
const ServerContent = Schema.Struct({
  modelTurn: Schema.optionalKey(
    Schema.Struct({
      parts: Schema.optionalKey(
        Schema.Array(
          Schema.Struct({ inlineData: Schema.optionalKey(Schema.Struct({ data: Schema.optionalKey(Schema.String) })) }),
        ),
      ),
    }),
  ),
  inputTranscription: Schema.optionalKey(Transcription),
  outputTranscription: Schema.optionalKey(Transcription),
  interrupted: Schema.optionalKey(Schema.Boolean),
  turnComplete: Schema.optionalKey(Schema.Boolean),
});
const FunctionCall = Schema.Struct({
  id: Schema.optionalKey(Schema.String),
  name: Schema.optionalKey(Schema.String),
  args: Schema.optionalKey(Schema.Struct({ request: Schema.optionalKey(Schema.Unknown) })),
});
const ServerMessage = Schema.Struct({
  setupComplete: Schema.optionalKey(Schema.Unknown),
  sessionResumptionUpdate: Schema.optionalKey(
    Schema.Struct({
      newHandle: Schema.optionalKey(Schema.NullOr(Schema.String)),
      resumable: Schema.optionalKey(Schema.Boolean),
    }),
  ),
  toolCall: Schema.optionalKey(Schema.Struct({ functionCalls: Schema.optionalKey(Schema.Array(FunctionCall)) })),
  serverContent: Schema.optionalKey(ServerContent),
  voiceActivity: Schema.optionalKey(Schema.Struct({ type: Schema.optionalKey(Schema.String) })),
});
const decodeServerMessage = Schema.decodeUnknownOption(Schema.fromJsonString(ServerMessage));

function serverMessage(data: unknown): typeof ServerMessage.Type | null {
  const raw = typeof data === "string" ? data : data instanceof ArrayBuffer ? new TextDecoder().decode(data) : null;
  return raw === null ? null : Option.getOrNull(decodeServerMessage(raw));
}

type GeminiServerContent = typeof ServerContent.Type;
type GeminiFunctionCall = typeof FunctionCall.Type;

function joinedResult(parts: readonly string[]): string {
  const split = parts.map((part) => {
    const [mark, reminder, ...text] = part.split("\n");
    return mark === GEMINI_LIVE_LONG_ANSWER_MARK
      ? { header: `${mark}\n${reminder}\n`, text: text.join("\n") }
      : { header: "", text: part };
  });
  const header = split.find((part) => part.header)?.header ?? "";
  return header + split.map((part) => part.text).join("\n\n");
}

function speechPartLength(text: string): number {
  const part = text.slice(0, SPOKEN_LINE_LIMIT);
  const sentences = /^.*(?:[.!?](?=\s)|[。！？])/su.exec(part)?.[0].length;
  const words = part.lastIndexOf(" ");
  return sentences ?? (words > 0 ? words : SPOKEN_LINE_LIMIT);
}

function heardLines(role: GeminiLiveLine["role"], text: string): GeminiLiveLine[] {
  const lines: GeminiLiveLine[] = [];
  let rest = text.trim();
  while (role === "user" && rest.length > SPOKEN_LINE_LIMIT) {
    const end = speechPartLength(rest);
    lines.push({ role, text: rest.slice(0, end) });
    rest = rest.slice(end).trim();
  }
  if (rest) lines.push({ role, text: rest.slice(0, HEARD_LINE_LIMIT) });
  return lines;
}

function wordsInPrompt(lines: readonly GeminiLiveLine[]): string[] {
  const said: string[] = [];
  let length = 0;
  for (const [index, line] of [...lines].reverse().entries()) {
    length += Math.min(PROMPT_SPEAKERS[line.role].length + line.text.length, PROMPT_LINE_LIMIT) + 1;
    if (length > PROMPT_CALL_LIMIT && index > 0) break;
    if (line.role === "user") said.unshift(line.text);
  }
  return said;
}

const sameWords = (one: string, other: string) => comparableWords(one) === comparableWords(other);
const newReply = (): SpokenReply => ({ words: "", startedAt: Number.NEGATIVE_INFINITY, hasSound: false });
const newSpeech = (starts = 0): UserSpeech => ({
  words: "",
  starts,
  isAnswered: false,
  calledAt: 0,
  activeAt: 0,
  passedStarts: 0,
  passedWords: "",
  requests: new Set(),
});
const includesWords = (request: string, said: string) =>
  ` ${comparableWords(request)} `.includes(` ${comparableWords(said)} `);

function withResumption(setup: string, handle: string | null): string {
  if (!handle) return setup;
  return JSON.stringify(
    JSON.parse(setup, (key: string, value: unknown) => (key === "sessionResumption" ? { handle } : value)),
  );
}

export function createGeminiLiveSession(deps: GeminiLiveSessionDeps) {
  const { port, audio, view, text } = deps;
  let disposed = false;
  let failed = false;
  let starting = false;
  let sessionId: string | null = null;
  let token = "";
  let setup = "";
  let resumeHandle: string | null = null;
  let reconnects = 0;
  let recovering = false;
  let languageChoice: { languages?: string[] } = {};
  let setUp = false;
  let socket: WebSocket | null = null;
  let ready = false;
  const endedEarly = new Map<string, string | null>();
  let turnDone = true;
  let silenced = false;
  const asking = new Map<string, string>();
  const answered = new Set<string>();
  const answeredRequests = new Set<string>();
  const doubtfulAsks = new Map<string, DoubtfulAsk>();
  const endedDoubts: Promise<void>[] = [];
  let speech = newSpeech();
  const heldResponses: ToolAnswer[] = [];
  const openCalls = new Map<string, string>();
  const heldParts = new Map<string, string[]>();
  let answersToResend: ToolAnswer[] = [];
  let silentRefused = false;
  let continueRefused = false;
  let heard: GeminiLiveLine[] = [];
  let userLine = "";
  let assistantLine = "";
  let reply: SpokenReply = newReply();
  let replyDone = true;
  let overheard: SpokenReply | null = null;
  let echoHeard = false;
  let unheardSince = Number.NEGATIVE_INFINITY;
  let heardAt = 0;
  let unsentWords: string[] = [];
  let refusedAsks: RefusedAsk[] = [];
  let lastCall: LastCall | null = null;
  let spokeSinceRequest = false;
  let reportsSpeech = false;
  let hearing = false;
  let transcriptDue = false;
  let keptWords = false;
  let settling: SettlingAsk | null = null;
  let step: GeminiLiveStep = "starting";
  let muted = deps.startMuted === true;
  let interruptedTurn = false;
  let ending: GoodbyeWait | null = null;

  function setStep(next: GeminiLiveStep): void {
    step = next;
    view.step(next);
  }

  function settledStep(): GeminiLiveStep {
    return asking.size > 0 ? "thinking" : "listening";
  }

  function keepWords(lines: readonly string[]): boolean {
    const words = lines.filter((line) => /[\p{L}\p{N}]/u.test(line) && !isGoodbye(line)).join(" ");
    if (!words) return false;
    deps.keepWords(words);
    if (disposed || !failed) {
      view.wordsKept();
      return true;
    }
    keptWords = true;
    view.ended(keptWords);
    return true;
  }

  function wasSent(text: string): boolean {
    return lastCall !== null && !spokeSinceRequest && includesWords(lastCall.carried, text);
  }

  function fail(message: string | null): void {
    failed = true;
    release();
    setStep("listening");
    muted = true;
    view.failed(message);
  }

  function failEnded(error: string | null): void {
    if (ending) {
      deps.end();
      return;
    }
    fail(null);
    view.ended(keptWords);
    view.endedReason(error ? text.message(new Error(error), text.disconnected()) : text.disconnected());
  }

  const stopEvents = port.onGeminiLiveEvent((event: GeminiLiveEvent) => {
    if (disposed) return;
    if (event.sessionId !== sessionId) {
      if (event.type === "ended" && starting) endedEarly.set(event.sessionId, event.error);
      return;
    }
    if (event.type === "ended") {
      sessionId = null;
      failEnded(event.error);
      return;
    }
    if (event.success && event.text !== GEMINI_LIVE_ANSWERED_MARK) answered.add(event.callId);
    if (!reportsSpeech && lastCall?.callId === event.callId) lastCall = null;
    const request = asking.get(event.callId) ?? openCalls.get(event.callId);
    asking.delete(event.callId);
    const open = openCalls.delete(event.callId);
    if (request === undefined) return;
    if (event.more) openCalls.set(event.callId, request);
    const words = comparableWords(request);
    const stillWaits =
      event.text === LIVE_VOICE_APPROVAL_NOTICE || [...asking.values()].some((waiting) => sameWords(waiting, request));
    const answer = {
      id: event.callId,
      name: ASK_TOOL,
      ...(event.more || open ? { willContinue: event.more === true } : {}),
      ...(words && !stillWaits ? { outcome: { words, isAnswered: event.success } } : {}),
    };
    respond(
      event.text === GEMINI_LIVE_ANSWERED_MARK
        ? { ...answer, response: { result: event.text }, silent: true }
        : { ...answer, response: { result: event.text, scheduling: "WHEN_IDLE" } },
    );
    if (asking.size === 0 && step === "thinking") setStep("listening");
  });

  function send(message: unknown): void {
    if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message));
  }

  function respond(answer: ToolAnswer): void {
    if (ready && socket?.readyState === WebSocket.OPEN) sendAnswers([answer]);
    else heldResponses.push(answer);
  }

  function sendHeldResponses(): void {
    const answers = heldResponses.splice(0);
    if (answers.length > 0) sendAnswers(answers);
  }

  function joinedParts(answer: ToolAnswer): ToolAnswer[] {
    const { willContinue, ...whole } = answer;
    if (willContinue === undefined) return [answer];
    const result = answer.response.result;
    const joins = result && !answer.silent && result !== LIVE_VOICE_APPROVAL_NOTICE;
    const parts = [...(heldParts.get(answer.id) ?? []), ...(joins ? [result] : [])];
    if (willContinue) {
      heldParts.set(answer.id, parts);
      return [];
    }
    heldParts.delete(answer.id);
    if (parts.length === 0) return [whole];
    return [{ id: answer.id, name: answer.name, response: { result: joinedResult(parts), scheduling: "WHEN_IDLE" } }];
  }

  function sendAnswers(given: readonly ToolAnswer[]): void {
    const answers = continueRefused ? given.flatMap(joinedParts) : given;
    for (const { outcome } of given) {
      if (outcome?.isAnswered) answeredRequests.add(outcome.words);
      else if (outcome) answeredRequests.delete(outcome.words);
    }
    if (answers.length === 0) return;
    const functionResponses = answers.map(({ silent, outcome: _outcome, ...answer }) =>
      silent && !silentRefused ? { ...answer, scheduling: "SILENT" } : answer,
    );
    if (answersToResend.length > 0 || answers.some((answer) => answer.silent || answer.willContinue !== undefined))
      answersToResend.push(...answers);
    send({ toolResponse: { functionResponses } });
  }

  function forgetSpokenAnswers(): void {
    answersToResend = answersToResend.filter((answer) => answer.silent);
  }

  function resendAfterRefusal(event: CloseEvent): boolean {
    const refusesContinue = !continueRefused && CONTINUE_REFUSAL.test(event.reason);
    if (!refusesContinue && (silentRefused || !SCHEDULING_REFUSAL.test(event.reason))) return false;
    const refused = answersToResend.findIndex((answer) =>
      refusesContinue ? answer.willContinue !== undefined : answer.silent,
    );
    if (refused < 0) return false;
    if (refusesContinue) continueRefused = true;
    else silentRefused = true;
    heldResponses.unshift(...answersToResend.slice(refused));
    return true;
  }

  function dropEcho(): void {
    const own = overheard ? withoutReplyEcho(userLine, overheard.words) : userLine;
    if (own === userLine) return;
    userLine = own;
    echoHeard = true;
  }

  function mayBeEcho(): boolean {
    return overheard !== null && startsReply(userLine, overheard.words);
  }

  function ownRequest(asked: string): string {
    const own = overheard && echoHeard ? withoutReplyEcho(asked, overheard.words) : asked;
    return isGoodbye(own) ? asked : own;
  }

  function startReply(): void {
    if (!replyDone) return;
    replyDone = false;
    reply = newReply();
  }

  function startLine(): void {
    const now = performance.now();
    dropEcho();
    const isReplyStart = now - reply.startedAt <= ECHO_START_MS;
    const wordsWait = userLine.trim() !== "" || unsentWords.length > 0 || now - unheardSince <= QUICK_SPEECH_MS;
    overheard = isReplyStart && !wordsWait ? reply : null;
    echoHeard = false;
    unheardSince = now;
  }

  function flushLines(): void {
    dropEcho();
    const said = userLine.trim();
    if (said && !wasSent(said)) unsentWords.push(said);
    heard.push(...heardLines("user", userLine), ...heardLines("assistant", assistantLine));
    userLine = "";
    assistantLine = "";
    if (heard.length > HEARD_LIMIT) heard = heard.slice(-HEARD_LIMIT);
  }

  function settleTranscript(pending: SettlingAsk): void {
    clearTimeout(pending.timer);
    const quietFrom = Math.max(heardAt, pending.calledAt);
    const sendAt = Math.min(quietFrom + TRANSCRIPT_QUIET_MS, pending.calledAt + TRANSCRIPT_WAIT_MS);
    const wait = sendAt - performance.now();
    if (wait <= 0) {
      endOrSendSettled();
      return;
    }
    pending.timer = setTimeout(endOrSendSettled, wait);
  }

  function endOrSendSettled(): void {
    const pending = settling;
    if (!pending) return;
    const said = userLine.trim() || pending.request;
    void sendSettled();
    endWhenAsked(said);
  }

  function isGoodbye(said: string): boolean {
    return voiceCallEnding(said, deps.agentName()) !== null;
  }

  function endWhenAsked(said: string): void {
    if (disposed || failed || ending || !isGoodbye(said)) return;
    ending = waitForGoodbye(deps.end, step === "speaking");
    updateMicrophone();
    if (ready) send({ realtimeInput: { audioStreamEnd: true } });
  }

  function updateMicrophone(): void {
    audio.setMicrophone(!muted && !ending);
  }

  function replyPlayed(): void {
    if (step === "speaking") setStep(settledStep());
    ending?.replyDone();
  }

  function sendSettled(): Promise<void> | undefined {
    const pending = settling;
    if (!pending) return;
    clearTimeout(pending.timer);
    settling = null;
    if (!isGoodbye(pending.request) || (userLine.trim() && !isGoodbye(userLine)))
      return ask(pending.callId, pending.request);
    asking.delete(pending.callId);
    flushLines();
    lastCall = null;
    respond({ id: pending.callId, name: ASK_TOOL, response: { result: GOODBYE_RESULT, scheduling: "WHEN_IDLE" } });
  }

  function isRepeat(request: string): boolean {
    const words = comparableWords(request);
    if (!answeredRequests.has(words) || [...asking.values()].some((waiting) => sameWords(waiting, request)))
      return false;
    if (speech.requests.size === 0) return speech.starts === 0 && !speech.words.trim();
    if (speech.requests.has(words)) return true;
    if (speech.requests.size < speech.starts) return false;
    const isAnswering = [...asking.values()].some((waiting) => speech.requests.has(comparableWords(waiting)));
    const isNextCall = isAnswering && performance.now() - speech.calledAt <= SAME_SPEECH_CALLS_MS;
    return !isNextCall && !includesWords(speech.words, request);
  }

  function skipAsk(callId: string): void {
    respond({ id: callId, name: ASK_TOOL, response: { result: GEMINI_LIVE_ANSWERED_MARK }, silent: true });
  }

  function onRepeat(callId: string, request: string): void {
    for (const doubtful of doubtfulAsks.values())
      if (sameWords(doubtful.request, request)) void settleDoubtful(doubtful, false);
    if (reportsSpeech) {
      skipAsk(callId);
      return;
    }
    doubtfulAsks.set(callId, {
      callId,
      request,
      calledAt: performance.now(),
      words: "",
      isItsSpeech: false,
      hasNewerCall: false,
      timer: undefined,
    });
  }

  function settleDoubtful(doubtful: DoubtfulAsk, wasSaid: boolean): Promise<void> | undefined {
    const { callId, request, timer } = doubtful;
    clearTimeout(timer);
    doubtfulAsks.delete(callId);
    if (!wasSaid) {
      skipAsk(callId);
      return;
    }
    startAsk(callId, request, !doubtful.hasNewerCall);
    return ask(callId, request);
  }

  function endDoubtful(): void {
    const since = performance.now() - TRANSCRIPT_WAIT_MS;
    for (const doubtful of doubtfulAsks.values()) {
      const sent = settleDoubtful(doubtful, doubtful.words.trim() ? wasSaid(doubtful) : doubtful.calledAt > since);
      if (sent) endedDoubts.push(sent);
    }
  }

  function wasSaid({ request, words, isItsSpeech, hasNewerCall }: DoubtfulAsk): boolean {
    if (isGoodbye(words)) return false;
    if (includesWords(words, request)) return true;
    return !hasNewerCall && (isItsSpeech || includesWords(request, words));
  }

  function hearDoubtful(text: string): void {
    const now = performance.now();
    for (const doubtful of doubtfulAsks.values()) {
      doubtful.words += text;
      if (now - doubtful.calledAt <= TRANSCRIPT_WAIT_MS) doubtful.isItsSpeech = true;
      clearTimeout(doubtful.timer);
      doubtful.timer = setTimeout(() => void settleDoubtful(doubtful, wasSaid(doubtful)), TRANSCRIPT_QUIET_MS);
    }
  }

  function hearSpeech(text: string): void {
    const now = performance.now();
    const isLateTranscript =
      settling !== null ||
      now - heardAt <= TRANSCRIPT_QUIET_MS ||
      (!speech.words.trim() && now - speech.calledAt <= TRANSCRIPT_WAIT_MS);
    if (!reportsSpeech && speech.requests.size > 0 && !isLateTranscript) speech = newSpeech();
    speech.words += text;
    hearDoubtful(text);
  }

  function startAsk(callId: string, request: string, isNewest = true): void {
    asking.set(callId, request);
    if (step !== "speaking") setStep("thinking");
    if (isNewest) {
      lastCall = { callId, carried: request };
      spokeSinceRequest = hearing;
    }
    const isOfEarlierStart = hearing && speech.starts > 1;
    usePassedStart(request);
    speech.requests.add(comparableWords(request));
    speech.calledAt = performance.now();
    if (isOfEarlierStart) speech = nextSpeech(speech.starts - 1);
  }

  function nextSpeech(starts: number): UserSpeech {
    const { passedStarts, passedWords } = speech;
    return { ...newSpeech(starts), passedStarts, passedWords };
  }

  function usePassedStart(request: string): void {
    const { passedStarts, passedWords, requests, words } = speech;
    if (passedStarts === 0 || requests.has(comparableWords(request))) return;
    if (passedWords !== null && includesWords(words, request) && !includesWords(passedWords, request)) {
      speech.passedStarts = 0;
      return;
    }
    speech.passedStarts -= 1;
    speech.starts += 1;
  }

  function startSpeech(): void {
    const { starts, requests, isAnswered, activeAt, passedStarts, passedWords, words } = speech;
    const now = performance.now();
    const unused = Math.max(0, starts - requests.size);
    if (isAnswered) {
      speech = newSpeech();
      if (passedStarts + unused > 0 && now - activeAt <= QUICK_SPEECH_MS) {
        speech.passedStarts = passedStarts + unused;
        speech.passedWords = passedWords !== null && words.trim() ? `${passedWords} ${words}` : null;
      }
    } else if (requests.size > 0) speech = nextSpeech(unused);
    speech.starts += 1;
    speech.words += " ";
    speech.activeAt = now;
  }

  function hold(callId: string, asked: string): void {
    void sendSettled();
    const request = ownRequest(asked) || asked;
    if (isRepeat(request)) {
      onRepeat(callId, request);
      return;
    }
    if (!userLine.trim()) flushLines();
    for (const doubtful of doubtfulAsks.values()) doubtful.hasNewerCall = true;
    startAsk(callId, request);
    settling = { callId, request, calledAt: performance.now(), timer: undefined };
    settleTranscript(settling);
  }

  function takeRetried(request: string): RefusedAsk[] {
    const carried = `${userLine} ${request}`;
    const retried = refusedAsks.filter(
      (refused) => sameWords(refused.request, request) || includesWords(carried, refused.words.join(" ")),
    );
    refusedAsks = refusedAsks.filter((refused) => !retried.includes(refused));
    return retried;
  }

  function requestWords(request: string, retried: readonly RefusedAsk[]): string[] {
    const retriedWords = retried.flatMap((refused) => refused.words);
    const words = [...retriedWords, ...unsentWords];
    const said = userLine.trim();
    if (said && !retriedWords.some((line) => sameWords(line, said))) words.push(said);
    const transcriptArrived = said !== "" && (hearing || !transcriptDue);
    const requestKept = words.some((line) => sameWords(line, request)) || sameWords(words.join(" "), request);
    if (!transcriptArrived && !requestKept) words.push(request);
    return words;
  }

  function carriedBy(callId: string, request: string, lines: readonly GeminiLiveLine[]): string {
    if (!request.trim()) return "";
    const joinsWaitingRequest = [...asking].some(([id, waiting]) => id !== callId && sameWords(waiting, request));
    const said = joinsWaitingRequest ? [] : wordsInPrompt(lines);
    return [request.slice(0, REQUEST_LIMIT), ...said].join(" ");
  }

  function ask(callId: string, asked: string): Promise<void> | undefined {
    if (!asking.has(callId)) return;
    dropEcho();
    const own = ownRequest(asked);
    if (asked && !own && !userLine.trim() && unsentWords.length === 0) {
      skipEcho(callId, asked);
      return;
    }
    const request = own || asked;
    asking.set(callId, request);
    if (request !== asked) speech.requests.add(comparableWords(request));
    const current = sessionId;
    const retried = takeRetried(request);
    const words = requestWords(request, retried);
    flushLines();
    unsentWords = words;
    if (!current) return;
    const lines = [...retried.flatMap((refused) => refused.lines), ...heard].slice(-SENT_LINE_LIMIT);
    heard = [];
    const carried = carriedBy(callId, request, lines);
    if (lastCall?.callId === callId) lastCall = { callId, carried };
    const sentWords = words.filter((line) => includesWords(carried, line));
    unsentWords = words.filter((line) => !includesWords(carried, line));
    return port
      .askGeminiLive({ sessionId: current, callId, request: request.slice(0, REQUEST_LIMIT), heard: lines })
      .catch((error: unknown) => {
        if (!answered.has(callId)) refuse(current, { request, words: sentWords, lines });
        if (lastCall?.callId === callId) lastCall = null;
        if (current === sessionId && !answered.has(callId)) answeredRequests.delete(comparableWords(request));
        if (current !== sessionId || !asking.delete(callId)) return;
        respond({
          id: callId,
          name: ASK_TOOL,
          response: { error: text.message(error, text.disconnected()) },
        });
      });
  }

  function skipEcho(callId: string, asked: string): void {
    asking.delete(callId);
    speech.requests.delete(comparableWords(asked));
    if (lastCall?.callId === callId) lastCall = null;
    skipAsk(callId);
    if (step === "thinking") setStep(settledStep());
  }

  function refuse(askedIn: string, refused: RefusedAsk): void {
    if (askedIn === sessionId) refusedAsks.push(refused);
    else keepWords(refused.words);
  }

  function onToolCall(calls: readonly GeminiFunctionCall[]): void {
    for (const call of calls) {
      if (!call.id) continue;
      const request = call.args?.request;
      if (call.name !== ASK_TOOL || typeof request !== "string") {
        respond({ id: call.id, name: call.name ?? ASK_TOOL, response: { error: "Only ask_agent is available." } });
        continue;
      }
      hold(call.id, request);
    }
  }

  function play(data: string): void {
    const wasPlaying = audio.playing();
    if (!audio.play(data)) return;
    if (!reply.hasSound && !wasPlaying) reply.startedAt = performance.now();
    reply.hasSound = true;
    if (step !== "speaking") setStep("speaking");
    ending?.replyStarted();
  }

  function playbackEnded(): void {
    if (turnDone) replyPlayed();
  }

  function onContent(content: GeminiServerContent): void {
    if (content.interrupted === true) {
      void sendSettled();
      replyDone = true;
      audio.stopPlayback();
      silenced = false;
      interruptedTurn = true;
      spokeSinceRequest = true;
      if (step === "speaking") setStep(settledStep());
    }
    const heardText = content.inputTranscription?.text;
    if (heardText) {
      if (!settling && assistantLine.trim() && !mayBeEcho()) flushLines();
      unheardSince = Number.NEGATIVE_INFINITY;
      userLine += heardText;
      if (!hearing) transcriptDue = false;
      hearSpeech(heardText);
      heardAt = performance.now();
      view.transcript?.("user", userLine);
      if (settling) settleTranscript(settling);
    }
    const spoken = content.outputTranscription?.text;
    if (spoken && !silenced) {
      startReply();
      reply.words += spoken;
      assistantLine += spoken;
      view.transcript?.("assistant", assistantLine);
    }
    if (!hearing && !interruptedTurn && (spoken || content.turnComplete === true)) speech.isAnswered = true;
    for (const part of content.modelTurn?.parts ?? []) {
      const speech = part.inlineData?.data;
      if (speech && turnDone) forgetSpokenAnswers();
      if (speech && !silenced) {
        turnDone = false;
        interruptedTurn = false;
        startReply();
        play(speech);
      }
    }
    if (content.turnComplete === true) {
      if (!settling && !interruptedTurn) {
        endWhenAsked(userLine);
        if (!(hearing && mayBeEcho())) flushLines();
      }
      replyDone = true;
      interruptedTurn = false;
      silenced = false;
      turnDone = true;
      if (!audio.playing()) replyPlayed();
    }
  }

  function onVoiceActivity(type: string | undefined): void {
    if (type === "ACTIVITY_END") {
      hearing = false;
      speech.activeAt = performance.now();
    }
    if (type !== "ACTIVITY_START") return;
    void sendSettled();
    startLine();
    if (/\S$/u.test(userLine)) userLine += " ";
    startSpeech();
    reportsSpeech = true;
    hearing = true;
    transcriptDue = true;
    spokeSinceRequest = true;
  }

  function onMessage(data: unknown): void {
    const message = serverMessage(data);
    if (!message) return;
    if (message.setupComplete !== undefined) {
      ready = true;
      setUp = true;
      replyDone = true;
      reconnects = 0;
      recovering = false;
      audio.capture();
      sendHeldResponses();
      if (step === "starting") setStep("listening");
    }
    const update = message.sessionResumptionUpdate;
    if (update?.newHandle && update.resumable !== false) resumeHandle = update.newHandle;
    if (message.voiceActivity) onVoiceActivity(message.voiceActivity.type);
    if (message.toolCall?.functionCalls) onToolCall(message.toolCall.functionCalls);
    if (message.serverContent) onContent(message.serverContent);
  }

  function connect(): void {
    const next = new WebSocket(`${GEMINI_LIVE_URL}?access_token=${encodeURIComponent(token)}`);
    next.binaryType = "arraybuffer";
    socket = next;
    ready = false;
    const resuming = resumeHandle !== null;
    answersToResend = [];
    next.addEventListener("open", () => {
      try {
        next.send(withResumption(setup, resumeHandle));
      } catch {
        next.close();
      }
    });
    next.addEventListener("message", (event) => {
      if (socket === next) onMessage(event.data);
    });
    next.addEventListener("close", (event) => {
      if (socket !== next) return;
      const resumeFailed = resuming && !ready;
      socket = null;
      ready = false;
      if (disposed || failed) return;
      endDoubtful();
      answeredRequests.clear();
      if (!setUp && REFUSED_CLOSE_CODES.has(event.code) && setup.includes(LANGUAGE_CODES_FIELD)) {
        void startWithoutLanguages();
        return;
      }
      const canReconnect = !REFUSED_CLOSE_CODES.has(event.code) || resendAfterRefusal(event);
      if (resumeHandle && reconnects < RECONNECT_LIMIT && canReconnect) {
        reconnects += 1;
        connect();
        return;
      }
      if (resumeFailed && !recovering) {
        void startFreshSession();
        return;
      }
      failEnded(event.reason && !recovering ? text.failed(event.reason) : text.connectionLost());
    });
  }

  async function startWithoutLanguages(): Promise<void> {
    languageChoice = { languages: [] };
    sessionId = null;
    await reopenSession();
  }

  async function startFreshSession(): Promise<void> {
    if (ending || isGoodbye(userLine.trim() || settling?.request || "")) {
      deps.end();
      return;
    }
    recovering = true;
    resumeHandle = null;
    reconnects = 0;
    audio.stopPlayback();
    silenced = false;
    interruptedTurn = false;
    turnDone = true;
    const lastAsk = sendSettled();
    flushLines();
    lastCall = null;
    spokeSinceRequest = false;
    hearing = false;
    transcriptDue = false;
    asking.clear();
    openCalls.clear();
    heldParts.clear();
    heldResponses.length = 0;
    setStep("starting");
    const previous = sessionId;
    sessionId = null;
    await Promise.all([lastAsk, ...endedDoubts.splice(0)]);
    if (previous) void port.stopGeminiLive({ sessionId: previous }).catch(() => undefined);
    if (disposed) return;
    await reopenSession();
  }

  async function reopenSession(): Promise<void> {
    try {
      await openSession();
    } catch (error) {
      if (disposed || failed) return;
      failEnded(text.message(error, text.connectionLost()));
    }
  }

  async function openSession(): Promise<boolean> {
    starting = true;
    endedEarly.clear();
    const thread = deps.taskId === null ? {} : { taskId: deps.taskId };
    const session = await port
      .startGeminiLive({ agentId: deps.agentId, ...thread, ...languageChoice }, deps.serverId)
      .finally(() => {
        starting = false;
      });
    if (disposed) {
      void port.stopGeminiLive({ sessionId: session.sessionId }).catch(() => undefined);
      return false;
    }
    if (endedEarly.has(session.sessionId)) {
      failEnded(endedEarly.get(session.sessionId) ?? null);
      endedEarly.clear();
      return false;
    }
    endedEarly.clear();
    sessionId = session.sessionId;
    token = session.token;
    setup = session.setup;
    connect();
    return true;
  }

  function acceptsAudio(): boolean {
    return !muted && !ending && ready;
  }

  function sendAudio(data: string): void {
    if (!acceptsAudio()) return;
    send({ realtimeInput: { audio: { data, mimeType: `audio/pcm;rate=${GEMINI_LIVE_INPUT_RATE}` } } });
  }

  async function start(): Promise<void> {
    failed = false;
    silenced = false;
    interruptedTurn = false;
    turnDone = true;
    resumeHandle = null;
    reconnects = 0;
    recovering = false;
    languageChoice = {};
    setUp = false;
    heard = [];
    userLine = "";
    assistantLine = "";
    reply = newReply();
    replyDone = true;
    overheard = null;
    echoHeard = false;
    unheardSince = Number.NEGATIVE_INFINITY;
    heardAt = 0;
    unsentWords = [];
    refusedAsks = [];
    lastCall = null;
    spokeSinceRequest = false;
    reportsSpeech = false;
    hearing = false;
    transcriptDue = false;
    keptWords = false;
    asking.clear();
    openCalls.clear();
    heldParts.clear();
    answered.clear();
    answeredRequests.clear();
    speech = newSpeech();
    try {
      await audio.openMicrophone();
    } catch (error) {
      if (!disposed) fail(view.microphoneFailure(error));
      return;
    }
    if (disposed) {
      release();
      return;
    }
    updateMicrophone();
    try {
      audio.prepare();
      if (await openSession()) audio.started();
    } catch (error) {
      if (!disposed) fail(view.startFailure(error));
    }
  }

  function keepLateWords(from: WebSocket, usesRequest: boolean): void {
    const carried = spokeSinceRequest ? null : lastCall?.carried;
    let transcript = "";
    let request = "";
    let timer = setTimeout(finish, TRANSCRIPT_WAIT_MS);
    const until = performance.now() + TRANSCRIPT_WAIT_MS;
    function finish(): void {
      clearTimeout(timer);
      from.removeEventListener("message", listen);
      from.removeEventListener("close", finish);
      from.close();
      const said = transcript.trim();
      const line =
        (overheard ? withoutReplyEcho(said, overheard.words) : said) || (usesRequest && !said ? request : "");
      if (line && !(carried && includesWords(carried, line))) keepWords([line]);
    }
    function listen(event: MessageEvent): void {
      const message = serverMessage(event.data);
      const heardText = message?.serverContent?.inputTranscription?.text;
      for (const call of message?.toolCall?.functionCalls ?? [])
        if (call.name === ASK_TOOL && typeof call.args?.request === "string") request = call.args.request;
      if (!heardText) return;
      transcript += heardText;
      clearTimeout(timer);
      timer = setTimeout(finish, Math.min(TRANSCRIPT_QUIET_MS, until - performance.now()));
    }
    from.addEventListener("message", listen);
    from.addEventListener("close", finish);
    from.send(JSON.stringify({ realtimeInput: { audioStreamEnd: true } }));
  }

  function release(): void {
    const saidGoodbye = ending !== null;
    ending?.cancel();
    ending = null;
    const lastAsk = sendSettled();
    endDoubtful();
    const lastAsks = [...endedDoubts.splice(0), ...(lastAsk ? [lastAsk] : [])];
    flushLines();
    const keptEarlier = keepWords([...refusedAsks.splice(0).flatMap(({ words }) => words), ...unsentWords.splice(0)]);
    const stopping = sessionId;
    sessionId = null;
    if (stopping) {
      const stop = () => port.stopGeminiLive({ sessionId: stopping }).catch(() => undefined);
      void (lastAsks.length > 0 ? Promise.all(lastAsks).then(stop) : stop());
    }
    const closing = socket;
    const awaitsWords = ready && !saidGoodbye && (transcriptDue || !reportsSpeech);
    socket = null;
    ready = false;
    if (closing && awaitsWords && closing.readyState === WebSocket.OPEN)
      keepLateWords(closing, reportsSpeech || !keptEarlier);
    else closing?.close();
    audio.close();
    asking.clear();
    openCalls.clear();
    heldParts.clear();
    heldResponses.length = 0;
  }

  function setMuted(next: boolean): void {
    muted = next;
    updateMicrophone();
    view.muted(muted);
    if (muted && ready) send({ realtimeInput: { audioStreamEnd: true } });
    if (!muted && failed && !disposed) {
      failed = false;
      view.restarting();
      setStep("starting");
      void (deps.restart ? deps.restart(start) : start());
    }
  }

  function interrupt(): void {
    if (ending) {
      deps.end();
      return;
    }
    if (step !== "speaking") return;
    audio.stopPlayback();
    silenced = !turnDone;
    assistantLine = "";
    setStep(settledStep());
  }

  function dispose(): void {
    if (disposed) return;
    disposed = true;
    stopEvents();
    release();
  }

  return {
    start: () => void start(),
    step: () => step,
    muted: () => muted,
    failed: () => failed,
    ending: () => ending !== null,
    acceptsAudio,
    sendAudio,
    playbackEnded,
    setMuted,
    interrupt,
    dispose,
  };
}
