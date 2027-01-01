import { randomUUID } from "node:crypto";
import {
  type AgentEvent,
  type AgentSummary,
  GEMINI_LIVE_ANSWERED_MARK,
  GEMINI_LIVE_LONG_ANSWER_MARK,
  GEMINI_LIVE_PROVIDER_NAME,
  type GeminiLiveAsk,
  type GeminiLiveEvent,
  type GeminiLiveLine,
  type GeminiLiveSession,
  type GeminiLiveStart,
  LIVE_VOICE_APPROVAL_NOTICE,
} from "@openbot/contracts/ipc";
import { speechTextFromMarkdown } from "@openbot/contracts/speech-text";
import { sourceText } from "@openbot/i18n/source";
import { createOpenBotLogger } from "@openbot/logging";
import { Effect, Option, Result, Schema } from "effect";
import { readLimitedBody } from "../limited-body";
import {
  isReadInFull,
  isWholeAnswer,
  type LiveVoiceOwner,
  type LiveVoiceRelayed,
  type LiveVoiceReply,
  UNHEARD_REQUEST_NOTE,
} from "./live-voice";
import {
  hasMostlyNewWords,
  hasNewWords,
  includesWords,
  type LiveVoiceRepeat,
  requestWords,
  userWords,
} from "./live-voice-lines";
import { openBotVoicePersonality } from "./openbot-personality";
import { onlyAnnouncesNextStep } from "./plan-continuation";
import { googleLanguageTags, googleSpeechLanguage, spokenLanguagesInstruction } from "./spoken-languages";

const GEMINI_LIVE_MODEL = "gemini-4-live";
const GEMINI_API_URL = "https://generativelanguage.googleapis.com";
const TOKEN_TIMEOUT_MS = 20_000;
const TOKEN_BODY_LIMIT = 64 * 1024;
const SESSION_TOKEN_MS = 30 * 60_000;
const NEW_SESSION_TOKEN_MS = 60_000;
const REASON_LIMIT = 160;
const VOICE_NAME_LIMIT = 80;
const ANSWER_LIMIT = 100_000;
const ASK_TOOL = "ask_agent";
const EMPTY_REQUEST = "The request is empty.";
const TURN_END_DETECTION = {
  automaticActivityDetection: { endOfSpeechSensitivity: "END_SENSITIVITY_LOW", silenceDurationMs: 1_500 },
};
const TURN_END_REFUSAL =
  /\b(?:realtime_?input_?config|automatic_?activity_?detection|end_?of_?speech_?sensitivity|silence_?duration_?ms)\b/i;
const LANGUAGES_REFUSAL = /\b(?:input_?audio_?transcription|speech_?config|languages?|language_?codes?)\b/i;
const SUMMARY_RULES =
  "its most important facts in 150 words or fewer, in the language of the answer. " +
  "Use only facts from the answer, and never add or change one. " +
  "Use plain sentences without links, lists, formatting or code. ";
const CHAT_REMINDER = "End with one sentence that says that the full answer is in the chat.";
const RELAY_INSTRUCTIONS =
  "You relay requests. For every user request, call ask_agent exactly once with the user's complete request " +
  "in the user's own words, as you heard them. Do not shorten or summarize it, and add no question of your own. " +
  "There is one exception: when the user only says goodbye or asks to end this call, do not call ask_agent. " +
  "Say one short goodbye in the user's language. " +
  "Never answer anything else on your own. After the call, say nothing until its result comes, unless the user speaks again. " +
  "The result is the agent's answer, and you say it aloud. " +
  `If the first line of the result is ${GEMINI_LIVE_LONG_ANSWER_MARK}, the answer is too long for the voice: say ` +
  SUMMARY_RULES +
  "If the answer covers more than one task, start with the reply to the user's request. " +
  "Then do what the second line of the result says. " +
  "If the result has no such first line, say the complete result word for word and nothing else: " +
  "do not shorten it, and do not change its form. " +
  "A call can get another result later: it is a new part of the answer, so say it too, and do not repeat an earlier part. " +
  `When the complete result is "${LIVE_VOICE_APPROVAL_NOTICE}", say it in the user's language. ` +
  `Only when the complete result is ${GEMINI_LIVE_ANSWERED_MARK}, the result of another call has this answer: say nothing for it.`;

const logger = createOpenBotLogger("gemini-live-voice");

class GeminiLiveVoiceFailed extends Schema.TaggedError<GeminiLiveVoiceFailed>()("GeminiLiveVoiceFailed", {
  cause: Schema.Defect(),
}) {}

class GeminiLiveOptionRefused extends Schema.TaggedError<GeminiLiveOptionRefused>()("GeminiLiveOptionRefused", {
  option: Schema.Literals(["turnEndDetection", "speechLanguage", "languageTags"]),
  cause: Schema.Defect(),
}) {}

interface GeminiLiveOptions {
  readonly turnEndDetection: boolean;
  readonly speechLanguage: string | null;
  readonly languageTags: readonly string[];
}

const failure = (text: string) => new GeminiLiveVoiceFailed({ cause: new Error(text) });

const decodeToken = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Struct({ name: Schema.String })));
const decodeGoogleError = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({
      error: Schema.Struct({
        message: Schema.optionalKey(Schema.String),
        status: Schema.optionalKey(Schema.String),
      }),
    }),
  ),
);

export type GeminiLiveFetch = (input: string, init: RequestInit) => Promise<Response>;

export interface GeminiLiveVoiceHooks {
  agent(agentId: string): AgentSummary;
  requireThread(agentId: string, taskId: string): void;
  apiKey(): string | null;
  send(
    agentId: string,
    relayed: LiveVoiceRelayed,
    sender: LiveVoiceOwner["sender"],
    privileged: boolean,
    taskId: string | null,
  ): Effect.Effect<string, { readonly cause: unknown }>;
  reply(agentId: string, deliveryId: string): LiveVoiceReply | null;
  inFinishCheck(deliveryId: string): boolean;
  earlierTurns(deliveryId: string): readonly string[];
  answer(agentId: string, turnId: string): string | null;
  textsBeforeAnswer(agentId: string, deliveryId: string, turnId: string): readonly string[];
  turn(deliveryId: string): string | null;
  waitingApprovals(agentId: string, taskId: string | null): readonly (string | number)[];
  emit(event: GeminiLiveEvent, memberId: string | null): void;
  redact(text: string): string;
  fetch?: GeminiLiveFetch;
  apiUrl?: string;
}

interface GeminiSession {
  readonly id: string;
  readonly agentId: string;
  readonly taskId: string | null;
  readonly owner: LiveVoiceOwner | null;
  readonly earlyAnswers: boolean;
  readonly calls: Set<string>;
  readonly turnAnswers: Set<string>;
  spoken: string;
  saidUnheard: boolean;
  wordsAreLate: boolean;
}

interface PendingAsk {
  readonly session: GeminiSession;
  callId: string;
  deliveryId: string | null;
  readonly words: string;
  readonly said: Set<string>;
  approvalNotice?: { readonly callId: string; readonly cards: readonly (string | number)[] };
}

interface RequestAnswer {
  readonly key: string | null;
  readonly success: boolean;
  readonly text: string;
}

function geminiLiveSetup(
  agentName: string,
  languages: readonly string[] | undefined,
  { turnEndDetection, speechLanguage, languageTags }: GeminiLiveOptions,
) {
  return {
    model: `models/${GEMINI_LIVE_MODEL}`,
    generationConfig: {
      responseModalities: ["AUDIO"],
      ...(speechLanguage === null ? {} : { speechConfig: { languageCode: speechLanguage } }),
    },
    systemInstruction: {
      parts: [
        {
          text: `${RELAY_INSTRUCTIONS}\n\n${openBotVoicePersonality(agentName)}${spokenLanguagesInstruction(languages)}`,
        },
      ],
    },
    tools: [
      {
        functionDeclarations: [
          {
            name: ASK_TOOL,
            description: "Pass the user's spoken request to the agent. The result is the agent's answer.",
            behavior: "NON_BLOCKING",
            parameters: {
              type: "OBJECT",
              properties: { request: { type: "STRING", description: "The user's request, verbatim." } },
              required: ["request"],
            },
          },
        ],
      },
    ],
    ...(turnEndDetection ? { realtimeInputConfig: TURN_END_DETECTION } : {}),
    inputAudioTranscription: languageTags.length > 0 ? { languageCodes: languageTags } : {},
    outputAudioTranscription: {},
    sessionResumption: {},
    contextWindowCompression: { slidingWindow: {} },
  };
}

export class GeminiLiveVoice {
  readonly #hooks: GeminiLiveVoiceHooks;
  readonly #sessions = new Map<string, GeminiSession>();
  readonly #asks = new Set<PendingAsk>();
  readonly #starts = new Map<string | null, number>();
  readonly #keptTurns = new Set<string>();
  #turnEndRefused = false;

  constructor(hooks: GeminiLiveVoiceHooks) {
    this.#hooks = hooks;
  }

  available(): boolean {
    return this.#hooks.apiKey() !== null;
  }

  readonly start = Effect.fn("GeminiLiveVoice.start")(function* (
    this: GeminiLiveVoice,
    input: GeminiLiveStart,
    owner: LiveVoiceOwner | null = null,
    earlyAnswers = owner === null,
  ) {
    const taskId = input.taskId ?? null;
    const agent = yield* Effect.try({
      try: () => {
        const found = this.#hooks.agent(input.agentId);
        if (taskId !== null) this.#hooks.requireThread(found.id, taskId);
        return found;
      },
      catch: (cause) => new GeminiLiveVoiceFailed({ cause }),
    });
    const key = this.#hooks.apiKey();
    if (!key)
      return yield* failure(
        owner
          ? sourceText("error.voice.geminiLive.serverKeyRequired")
          : sourceText("error.voice.cloud.keyRequired", { provider: GEMINI_LIVE_PROVIDER_NAME }),
      );
    const memberId = owner?.memberId ?? null;
    for (const session of [...this.#sessions.values()])
      if ((session.owner?.memberId ?? null) === memberId) this.#end(session);
    const start = (this.#starts.get(memberId) ?? 0) + 1;
    this.#starts.set(memberId, start);
    const name = this.#hooks
      .redact(agent.name.replace(/["\s]+/g, " ").trim())
      .slice(0, VOICE_NAME_LIMIT)
      .trim();
    const lockedToken = (
      options: GeminiLiveOptions,
    ): Effect.Effect<{ setup: ReturnType<typeof geminiLiveSetup>; token: string }, GeminiLiveVoiceFailed> => {
      const setup = geminiLiveSetup(name, input.languages, options);
      return this.#token(key, setup, options, owner !== null).pipe(
        Effect.map((token) => ({ setup, token })),
        Effect.catchTag("GeminiLiveOptionRefused", ({ option }) => {
          if (option === "speechLanguage") return lockedToken({ ...options, speechLanguage: null });
          if (option === "languageTags") return lockedToken({ ...options, languageTags: [] });
          this.#turnEndRefused = true;
          return lockedToken({ ...options, turnEndDetection: false });
        }),
      );
    };
    const { setup, token } = yield* lockedToken({
      turnEndDetection: !this.#turnEndRefused,
      speechLanguage: googleSpeechLanguage(input.languages),
      languageTags: googleLanguageTags(input.languages),
    });
    if (start !== this.#starts.get(memberId)) return yield* failure(sourceText("error.voice.live.disconnected"));
    const session: GeminiSession = {
      id: randomUUID(),
      agentId: agent.id,
      taskId,
      owner,
      earlyAnswers,
      calls: new Set(),
      turnAnswers: new Set(),
      spoken: "",
      saidUnheard: false,
      wordsAreLate: false,
    };
    this.#sessions.set(session.id, session);
    return { sessionId: session.id, token, setup: JSON.stringify({ setup }) } satisfies GeminiLiveSession;
  });

  readonly ask = Effect.fn("GeminiLiveVoice.ask")(function* (
    this: GeminiLiveVoice,
    input: GeminiLiveAsk,
    memberId: string | null = null,
  ) {
    const session = this.#sessions.get(input.sessionId);
    if (!session || (session.owner?.memberId ?? null) !== memberId)
      return yield* failure(sourceText("error.voice.live.disconnected"));
    if (session.calls.has(input.callId)) return;
    session.calls.add(input.callId);
    const request = input.request.trim();
    if (!request) {
      this.#answer(session, input.callId, { success: false, text: EMPTY_REQUEST });
      return;
    }
    const words = requestWords(request);
    const same = [...this.#asks].find((ask) => ask.session === session && ask.said.size === 0 && ask.words === words);
    if (same) {
      this.#sendResult(session, same.callId, true, GEMINI_LIVE_ANSWERED_MARK);
      same.callId = input.callId;
      this.#asks.delete(same);
      this.#asks.add(same);
      this.#tellWaitingApproval(same);
      return;
    }
    const heard = heardLines(input.heard);
    const said = userWords(heard);
    if (!said && this.#isUnheard(session, request)) {
      this.#sayUnheard(session, input.callId);
      return;
    }
    const repeats = this.#repeats(session, request, said);
    const { wordsAreLate } = session;
    if (said) {
      session.spoken = `${repeats === "sent-part" ? session.spoken : ""} ${said} ${request}`;
      session.saidUnheard = false;
    }
    if (repeats !== "sent-part") session.wordsAreLate = hasMostlyNewWords(request, said);
    const pending: PendingAsk = { session, callId: input.callId, deliveryId: null, words, said: new Set() };
    this.#asks.add(pending);
    const sent = yield* this.#hooks
      .send(
        session.agentId,
        { shown: said || request, request, heard, repeats },
        session.owner?.sender,
        session.owner?.privileged ?? true,
        session.taskId,
      )
      .pipe(Effect.result);
    if (Result.isFailure(sent)) {
      session.wordsAreLate = wordsAreLate;
      const cause = sent.failure.cause;
      const text = cause instanceof Error ? cause.message : String(cause);
      if (this.#asks.delete(pending)) this.#answer(session, pending.callId, { success: false, text });
      return yield* failure(this.#hooks.redact(text));
    }
    if (!this.#asks.has(pending)) return;
    pending.deliveryId = sent.success;
    this.#settle();
    this.#tellWaitingApproval(pending);
  });

  stop(sessionId: string, memberId: string | null = null): Effect.Effect<void> {
    return Effect.sync(() => {
      const session = this.#sessions.get(sessionId);
      if (session && (session.owner?.memberId ?? null) === memberId) this.#end(session);
    });
  }

  observe(event: AgentEvent): void {
    if (this.#asks.size === 0) return;
    if (event.type === "queue-changed" || event.type === "turn-completed") this.#settle();
    if (event.type !== "approval") return;
    const { agentId, turnId } = event.approval;
    for (const session of this.#sessions.values()) {
      if (session.agentId !== agentId) continue;
      const ask = [...this.#asks].findLast(
        ({ session: asking, deliveryId }) =>
          asking === session && deliveryId !== null && this.#hooks.turn(deliveryId) === turnId,
      );
      if (ask) this.#tellWaitingApproval(ask);
    }
  }

  keepAnswerOf(turnId: string): void {
    if (this.#asks.size === 0) this.#keptTurns.clear();
    else this.#keptTurns.add(turnId);
  }

  dispose(): void {
    for (const session of [...this.#sessions.values()]) this.#end(session);
  }

  #settle(): void {
    const settled = [...this.#asks].flatMap((ask) => {
      const { agentId } = ask.session;
      const reply = ask.deliveryId === null ? null : this.#hooks.reply(agentId, ask.deliveryId);
      if (!reply || ask.deliveryId === null) return [];
      const { deliveryId } = ask;
      const more = this.#hooks.inFinishCheck(ask.deliveryId);
      if (more && !(ask.session.earlyAnswers && isWholeAnswer(reply))) return [];
      if (!more) this.#asks.delete(ask);
      const textsOf = (turnId: string) =>
        this.#hooks.textsBeforeAnswer(agentId, deliveryId, turnId).map((text) => successfulAnswer(turnId, text));
      const earlier = this.#hooks.earlierTurns(deliveryId).flatMap((turnId) => {
        const text = this.#keptTurns.has(turnId) ? this.#hooks.answer(agentId, turnId) : null;
        const answer = text === null || onlyAnnouncesNextStep(text) ? [] : [successfulAnswer(turnId, text)];
        return [...textsOf(turnId), ...answer];
      });
      const turnId = this.#hooks.turn(deliveryId);
      const texts = reply.success && turnId !== null ? textsOf(turnId) : [];
      return [{ ask, more, answers: requestAnswers([...earlier, ...texts], reply, turnId) }];
    });
    for (const [index, { ask, more, answers }] of settled.entries()) {
      const { session, callId, said } = ask;
      const later = settled.slice(index + 1).filter((other) => other.ask.session === session);
      const answeredByOther = ({ key }: RequestAnswer) =>
        key !== null &&
        (session.turnAnswers.has(key) || later.some((other) => other.answers.some((answer) => answer.key === key)));
      const unsaid = answers.filter((answer) => !said.has(answer.text) && !answeredByOther(answer));
      if (unsaid.length === 0) {
        if (more) for (const { text } of answers) said.add(text);
        else this.#sendResult(session, callId, true, GEMINI_LIVE_ANSWERED_MARK);
        continue;
      }
      for (const { key, text } of unsaid) {
        said.add(text);
        if (key !== null) session.turnAnswers.add(key);
      }
      const reply = {
        success: unsaid.some((answer) => answer.success),
        text: unsaid.map((answer) => answer.text).join("\n\n"),
      };
      this.#answer(session, callId, reply, more);
    }
  }

  #tellWaitingApproval(ask: PendingAsk): void {
    const { session, callId } = ask;
    if (!session.earlyAnswers || !this.#asks.has(ask)) return;
    const waiting = this.#hooks.waitingApprovals(session.agentId, session.taskId);
    const told = ask.approvalNotice;
    if (waiting.length === 0 || (told?.callId === callId && told.cards.some((card) => waiting.includes(card)))) return;
    ask.approvalNotice = { callId, cards: waiting };
    this.#sendResult(session, callId, true, LIVE_VOICE_APPROVAL_NOTICE, true);
  }

  #hasOpenAsk(session: GeminiSession): boolean {
    return [...this.#asks].some((ask) => ask.session === session && ask.said.size === 0);
  }

  #isUnheard(session: GeminiSession, request: string): boolean {
    return session.spoken !== "" && !this.#hasOpenAsk(session) && !includesWords(session.spoken, request);
  }

  #repeats(session: GeminiSession, request: string, said: string): LiveVoiceRepeat {
    if (this.#hasOpenAsk(session) && hasNewWords(request, said) && !hasNewWords(request, session.spoken))
      return "sent-part";
    return session.wordsAreLate && said ? "late-words" : null;
  }

  #sayUnheard(session: GeminiSession, callId: string): void {
    if (session.saidUnheard) {
      this.#sendResult(session, callId, true, GEMINI_LIVE_ANSWERED_MARK);
      return;
    }
    session.saidUnheard = true;
    logger.warn("The voice made a request that the user did not say.");
    this.#answer(session, callId, { success: false, text: UNHEARD_REQUEST_NOTE });
  }

  #answer(session: GeminiSession, callId: string, reply: LiveVoiceReply, more = false): void {
    const text = toolText({ ...reply, text: this.#hooks.redact(reply.text) }).slice(0, ANSWER_LIMIT);
    this.#sendResult(session, callId, reply.success, text, more);
  }

  #sendResult(session: GeminiSession, callId: string, success: boolean, text: string, more = false): void {
    if (!this.#sessions.has(session.id)) return;
    this.#hooks.emit(
      { type: "answer", sessionId: session.id, callId, success, text, ...(more ? { more } : {}) },
      session.owner?.memberId ?? null,
    );
  }

  #end(session: GeminiSession): void {
    if (!this.#sessions.delete(session.id)) return;
    for (const ask of this.#asks) if (ask.session === session) this.#asks.delete(ask);
    this.#hooks.emit({ type: "ended", sessionId: session.id, error: null }, session.owner?.memberId ?? null);
  }

  #token(
    key: string,
    setup: ReturnType<typeof geminiLiveSetup>,
    options: GeminiLiveOptions,
    serverKey: boolean,
  ): Effect.Effect<string, GeminiLiveVoiceFailed | GeminiLiveOptionRefused> {
    const fetcher = this.#hooks.fetch ?? fetch;
    const url = `${this.#hooks.apiUrl ?? GEMINI_API_URL}/v1beta/auth_tokens`;
    const now = Date.now();
    const body = JSON.stringify({
      uses: 1,
      expireTime: new Date(now + SESSION_TOKEN_MS).toISOString(),
      newSessionExpireTime: new Date(now + NEW_SESSION_TOKEN_MS).toISOString(),
      bidiGenerateContentSetup: setup,
    });
    const unreadable = () => failure(sourceText("error.voice.geminiLive.badAnswer"));
    return Effect.acquireUseRelease(
      Effect.sync(() => new AbortController()),
      (controller) =>
        Effect.gen({ self: this }, function* () {
          const response = yield* Effect.tryPromise({
            try: () =>
              fetcher(url, {
                method: "POST",
                headers: { "x-goog-api-key": key, "Content-Type": "application/json" },
                body,
                redirect: "manual",
                signal: controller.signal,
              }),
            catch: () => failure(sourceText("error.voice.speech.providerUnreachable", { provider: "Google" })),
          });
          const text = (yield* readLimitedBody(response, TOKEN_BODY_LIMIT, unreadable)).toString("utf8");
          if (!response.ok) return yield* this.#refusal(response.status, text, key, options, serverKey);
          return yield* Option.match(decodeToken(text), {
            onNone: () => Effect.fail(unreadable()),
            onSome: ({ name }) => (name ? Effect.succeed(name) : Effect.fail(unreadable())),
          });
        }).pipe(
          Effect.timeoutOrElse({
            duration: TOKEN_TIMEOUT_MS,
            orElse: () =>
              Effect.fail(failure(sourceText("error.voice.speech.providerUnreachable", { provider: "Google" }))),
          }),
        ),
      (controller) => Effect.sync(() => controller.abort()),
    );
  }

  #refusal(
    status: number,
    body: string,
    key: string,
    options: GeminiLiveOptions,
    serverKey: boolean,
  ): Effect.Effect<never, GeminiLiveVoiceFailed | GeminiLiveOptionRefused> {
    const detail = Option.getOrUndefined(decodeGoogleError(body))?.error;
    const message = this.#hooks.redact((detail?.message ?? "").replaceAll(key, "…")).trim();
    logger.warn(`Google refused a Gemini live voice token with HTTP ${status}.`, {
      status: detail?.status ?? null,
      reason: message.slice(0, 1_000),
    });
    const provider = GEMINI_LIVE_PROVIDER_NAME;
    if (status === 401 || (status === 400 && /\bapi key\b/i.test(message)))
      return Effect.fail(
        failure(
          serverKey
            ? sourceText("error.voice.geminiLive.serverKeyRejected")
            : sourceText("error.voice.cloud.keyRejected", { provider }),
        ),
      );
    if (status === 429)
      return Effect.fail(
        failure(
          sourceText(/\bquota\b/i.test(message) ? "error.voice.cloud.quotaExceeded" : "error.voice.cloud.rateLimited", {
            provider,
          }),
        ),
      );
    if (status === 404) return Effect.fail(failure(sourceText("error.voice.geminiLive.unavailable")));
    const reason = Array.from(message || `HTTP ${status}`)
      .slice(0, REASON_LIMIT)
      .join("");
    const failed = failure(sourceText("error.voice.geminiLive.failed", { reason }));
    if (status === 400 && options.turnEndDetection && TURN_END_REFUSAL.test(message))
      return Effect.fail(new GeminiLiveOptionRefused({ option: "turnEndDetection", cause: failed.cause }));
    if (status === 400 && options.languageTags.length > 0 && LANGUAGES_REFUSAL.test(message))
      return Effect.fail(
        new GeminiLiveOptionRefused({
          option: options.speechLanguage === null ? "languageTags" : "speechLanguage",
          cause: failed.cause,
        }),
      );
    return Effect.fail(failed);
  }
}

function heardLines(lines: readonly GeminiLiveLine[]): GeminiLiveLine[] {
  return lines.map((line) => ({ role: line.role, text: line.text.trim() })).filter((line) => line.text);
}

function successfulAnswer(turnId: string, text: string): RequestAnswer {
  return { key: `${turnId}\n${text}`, success: true, text };
}

function requestAnswers(
  earlier: readonly RequestAnswer[],
  reply: LiveVoiceReply,
  turnId: string | null,
): RequestAnswer[] {
  if (reply.note && earlier.length > 0) return [...earlier];
  const last = { key: turnId === null ? null : `${turnId}\n${reply.text}`, success: reply.success, text: reply.text };
  const answers = [...earlier, last];
  return answers.filter((answer, index) => !answers.slice(index + 1).some((later) => later.text === answer.text));
}

function toolText(reply: LiveVoiceReply): string {
  if (reply.success && !isReadInFull(reply.text))
    return `${GEMINI_LIVE_LONG_ANSWER_MARK}\n${CHAT_REMINDER}\n${reply.text}`;
  return (reply.success && speechTextFromMarkdown(reply.text)) || reply.text;
}
