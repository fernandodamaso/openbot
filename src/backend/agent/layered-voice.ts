import { randomUUID } from "node:crypto";
import { isNarrationItemId, isProgressBubbleItemId } from "@openbot/contracts/conversation-narration";
import {
  type AgentEvent,
  type AgentPromptQuestion,
  type AgentSummary,
  type ConversationSnapshot,
  type LayeredVoiceAsk,
  type LayeredVoiceEvent,
  type LayeredVoiceSession,
  type LayeredVoiceStart,
  LIVE_VOICE_APPROVAL_NOTICE,
} from "@openbot/contracts/ipc";
import { joinDottedTokens, speechTextFromMarkdown } from "@openbot/contracts/speech-text";
import type { SpokenReplyEvent } from "@openbot/contracts/team-protocol/spoken-reply-v1";
import { sourceText } from "@openbot/i18n/source";
import { createOpenBotLogger } from "@openbot/logging";
import { Deferred, Effect, Exit, Fiber, Result, Schema } from "effect";
import {
  isWholeAnswer,
  type LiveVoiceOwner,
  type LiveVoiceRelayed,
  type LiveVoiceReply,
  spokenCard,
} from "./live-voice";
import { type LiveVoiceLine, promptCall } from "./live-voice-lines";
import { openBotVoicePersonality } from "./openbot-personality";
import { spokenLanguagesInstruction } from "./spoken-languages";

const GENERATE_TIMEOUT_MS = 10_000;
const UPDATE_SILENCE_MS = 20_000;
const NEW_PROGRESS_SILENCE_MS = 2_000;
const PLACE_AFTER_END_MS = 60_000;
const KEEP_WARM_MS = 2 * 60_000;
const SPOKEN_CHARACTERS_PER_SECOND = 14;
const SHORT_RESULT_LENGTH = 200;
const FALLBACK_LENGTH = 600;
const RESULT_LIMIT = 24_000;
const KEPT_RESULT_LIMIT = 8_000;
const BEGINNING_LENGTH = 300;
const PROGRESS_LIMIT = 1_000;
const RECENT_NOTE_LIMIT = 4;
const HEARD_LINE_LIMIT = 80;
const KEPT_REPORT_LIMIT = 10;
const NEWS_CALL = "news:";
const ACTIONS = ["WAIT", "IGNORE", "ANSWER", "DELEGATE", "CHANGE", "STOP", "QUIET", "SAY"] as const;
const LEADING_WORD = /^\s*([A-Za-z]+)[\s:]*/;
const COMPLETE_SENTENCE = /(?:[!?]|\p{L}{3}\.)["'”’»)]*\s*$/u;

const OVER_REPLY_NOTE =
  'The user said this while you spoke, so the user possibly did not hear the end of your last words. If the user only shows that they listen, use IGNORE: you then go on with your words. If the user wants to speak or does not agree, such as "no", "wait", "but" or "so", never use IGNORE: use WAIT when only these words came. Words that tell you to stop, to be quiet or to wait a moment are a complete request: use STOP or QUIET at once, never WAIT.';
const SILENT_NOTE =
  "The user has been silent for some seconds after these words. If they are a request or a question, act on it now. If they are only the start of a sentence, use WAIT and then at most five words that invite the user to go on.";

const QUIET_NOTE =
  'You are silent now because the user asked for it. If these words let you speak again, such as "go on" or "I am back", use ANSWER: go on with what you did not finish, or say in a few words that you listen. Never use IGNORE for such words.';
const outdatedNote = (words: string) =>
  `After this request, the user said: ${JSON.stringify(words)}. Check these words first. If they drop or replace the subject of this text, reply only with IGNORE. If they drop one part of it, use SAY for the other parts only. If they are about something else, use SAY. Never say that you leave something out or that this text is older.`;
const MISSED_NOTE =
  "The user did not hear this yet, because the user spoke first. You then answered the user: see the last words in the call. If these words drop, replace or narrow the subject of this text, or if your answer already told it, use IGNORE. Also use IGNORE if this text only confirms or repeats earlier words, only says that something was checked, or has no fact that the user still needs. If it has such a fact and the words of the user are about something else, use SAY. Never say that you repeat something or that this text is older.";

const CUT_NOTE =
  "The user interrupted it and has moved on. Do not say it now, also not at the end of your answer, unless the new words ask for it.";
const LOST_ANSWER_NOTE =
  "The user heard nothing of it. If it has a fact that the user asked for and the new words do not replace that question, put this fact in your answer in a few words. Else do not say it.";

const OFFER_DETAILS =
  "If you leave out facts that the user needs, end with one short question that offers them and names them. Else ask nothing.";

type LayerAction = (typeof ACTIONS)[number];

const logger = createOpenBotLogger("layered-voice");

class LayeredVoiceFailed extends Schema.TaggedError<LayeredVoiceFailed>()("LayeredVoiceFailed", {
  cause: Schema.Defect(),
}) {}

export interface ShownVoiceLine extends LiveVoiceLine {
  readonly recordingIds: readonly string[];
  readonly createdAt: string;
  readonly turnId: string | null;
  readonly owner: LiveVoiceOwner | null;
}

export interface LayeredVoiceHooks {
  agent(agentId: string): AgentSummary;
  requireThread(agentId: string, taskId: string): void;
  prepare(agentId: string): Effect.Effect<void, { readonly cause: unknown }>;
  generate(
    agentId: string,
    prompt: string,
    onText: (text: string) => void,
  ): Effect.Effect<string, { readonly cause: unknown }>;
  send(
    agentId: string,
    relayed: LiveVoiceRelayed,
    owner: LiveVoiceOwner | null,
    taskId: string | null,
    recordingId: string | null,
  ): Effect.Effect<string, { readonly cause: unknown }>;
  cancel(agentId: string, deliveryId: string): Effect.Effect<void, { readonly cause: unknown }>;
  interrupt(agentId: string, turnId: string, taskId: string | null): Effect.Effect<void, { readonly cause: unknown }>;
  provider(agentId: string): AgentSummary["provider"] | null;
  thread(agentId: string, taskId: string | null): string | null;
  answer(agentId: string, threadId: string, turnId: string, taskId: string | null): string | null;
  sentAt(deliveryId: string): string | null;
  runsInBackground(agentId: string, taskId: string | null): boolean;
  reply(agentId: string, deliveryId: string): LiveVoiceReply | null;
  inFinishCheck(deliveryId: string): boolean;
  turn(deliveryId: string): string | null;
  written(agentId: string, threadId: string, messageId: string): string | null;
  unfinished(messageId: string): boolean;
  questions(agentId: string, turnId: string, requestId: string | number): readonly AgentPromptQuestion[] | null;
  waitsForApproval(requestId: string | number): boolean;
  busy(agentId: string, taskId: string | null): boolean;
  showsNotes(): boolean;
  show(agentId: string, taskId: string | null, line: ShownVoiceLine): Effect.Effect<void, { readonly cause: unknown }>;
  joinRecordings(recordingIds: readonly string[]): Effect.Effect<string | null>;
  discardRecordings(recordingIds: readonly string[]): Effect.Effect<void>;
  emit(event: LayeredVoiceEvent, memberId: string | null): void;
  redact(text: string): string;
  redactForAgent(text: string): string;
}

interface VoiceNote {
  readonly text: string;
  readonly inChat: boolean;
}

interface VoiceProgress {
  latest: string | null;
  recent: string[];
  requests: number;
  unsaidNotes: VoiceNote[];
  told: string | null;
  toldRunning: boolean;
  toldLength: number;
  answered: string | null;
  asked: number;
}

interface VoiceWork {
  readonly request: string | null;
  readonly since: number;
  progress: VoiceProgress;
}

interface VoiceBeginning {
  readonly text: string;
  told: boolean;
  ignored: boolean;
}

interface VoiceNews {
  prompt(): string | null;
  readonly spoken: string;
  readonly unworded?: string;
  readonly updateOf?: VoiceProgress;
  readonly notes?: readonly VoiceNote[];
  readonly beginning?: VoiceBeginning;
  readonly shownFor?: string | null;
  missed?: boolean;
  toldAgain?: boolean;
  readonly needed?: true;
  isOpen?(): boolean;
}

interface HeardWords {
  readonly words: string;
  readonly recordingId: string | null;
}

interface VoiceDraft {
  readonly turn: VoiceTurn;
  readonly fiber: Fiber.Fiber<void>;
}

interface LayeredSession {
  readonly id: string;
  readonly agentId: string;
  readonly taskId: string | null;
  readonly owner: LiveVoiceOwner | null;
  readonly personality: string;
  readonly calls: Set<string>;
  readonly lines: LiveVoiceLine[];
  readonly heard: LiveVoiceLine[];
  readonly pending: HeardWords[];
  readonly work: Map<string, VoiceWork>;
  readonly stopping: Map<string, VoiceWork>;
  readonly chat: Map<string, VoiceWork>;
  readonly turns: Map<string, VoiceProgress>;
  readonly routineTurns: Set<string>;
  sending: Fiber.Fiber<string | null> | null;
  stops: number;
  asked: number;
  quiet: boolean;
  unplaced: { readonly deliveryId: string; readonly text: string; readonly createdAt: string }[];
  news: VoiceNews[];
  missed: VoiceNews[];
  reports: { readonly news: VoiceNews; readonly callId: string }[];
  readonly toldResults: Set<string>;
  readonly written: Map<string, { part: number; text: string }>;
  readonly beginnings: Map<string, VoiceBeginning>;
  readonly toldCards: Set<string | number>;
  readonly warm: ReturnType<typeof setInterval>;
  speaking: Fiber.Fiber<void> | null;
  answering: boolean;
  wording: VoiceProgress | null;
  draft: VoiceDraft | null;
  quietUntil: number;
  silence: ReturnType<typeof setTimeout> | null;
  result: { readonly request: string | null; readonly text: string } | null;
}

function newProgress(asked: number): VoiceProgress {
  return {
    latest: null,
    recent: [],
    requests: 1,
    unsaidNotes: [],
    told: null,
    toldRunning: false,
    toldLength: 0,
    answered: null,
    asked,
  };
}

function isFiller({ updateOf, notes }: VoiceNews): boolean {
  return updateOf !== undefined && (notes === undefined || updateOf.requests < 2);
}

function laterThan(createdAt: string, sentAt: string | null): string {
  const earliest = sentAt === null ? Number.NaN : Date.parse(sentAt) + 1;
  return Date.parse(createdAt) < earliest ? new Date(earliest).toISOString() : createdAt;
}

function recordingsOf(heard: readonly HeardWords[]): string[] {
  return heard.flatMap(({ recordingId }) => recordingId ?? []);
}

class VoiceTurn {
  readonly callId: string;
  readonly heard: string;
  readonly words: string;
  readonly count: number;
  readonly overReply: boolean;
  readonly silent: boolean;
  unheard: string;
  unheardCallIds: readonly string[];
  readonly #confirmed = Deferred.makeUnsafe<void>();
  #held: (() => void)[] | null = [];
  generating = true;
  failed = false;

  constructor(
    callId: string,
    heard: string,
    pending: readonly HeardWords[],
    how: Pick<LayeredVoiceAsk, "overReply" | "silent" | "unheard" | "unheardCallIds"> = {},
  ) {
    const all = [...pending.map(({ words }) => words), heard];
    this.overReply = how.overReply === true;
    this.silent = how.silent === true;
    this.unheard = how.unheard ?? "";
    this.unheardCallIds = how.unheardCallIds ?? [];
    this.callId = callId;
    this.heard = heard;
    this.words = all.join(" ");
    this.count = all.length;
  }

  get lostAnswer(): boolean {
    return this.unheardCallIds.some((callId) => !callId.startsWith(NEWS_CALL));
  }

  get confirmed(): boolean {
    return this.#held === null;
  }

  run(step: () => void): void {
    if (this.#held) this.#held.push(step);
    else step();
  }

  confirm(): void {
    const held = this.#held ?? [];
    this.#held = null;
    for (const step of held) step();
    Deferred.doneUnsafe(this.#confirmed, Effect.void);
  }

  untilConfirmed(): Effect.Effect<void> {
    return Deferred.await(this.#confirmed);
  }
}

function sentencesOf(text: string): string[] {
  return joinDottedTokens(
    Array.from(new Intl.Segmenter(undefined, { granularity: "sentence" }).segment(text), ({ segment }) => segment),
  );
}

function finishedSentences(text: string): string {
  const line = text.lastIndexOf("\n") + 1;
  const sentences = sentencesOf(text.slice(line));
  if (!COMPLETE_SENTENCE.test(sentences.at(-1) ?? "")) sentences.pop();
  return text.slice(0, line) + sentences.join("");
}

function withoutUnheard(lines: LiveVoiceLine[], unheard: string): void {
  let left = unheard;
  for (let index = lines.length - 1; index >= 0 && left; index -= 1) {
    const line = lines[index];
    if (line?.role !== "assistant") continue;
    if (left.endsWith(line.text)) {
      lines.splice(index, 1);
      left = left.slice(0, -line.text.length).trimEnd();
      continue;
    }
    if (line.text.endsWith(left)) lines[index] = { ...line, text: `${line.text.slice(0, -left.length).trimEnd()} …` };
    return;
  }
}

class LayerLine {
  readonly #onAction: (action: LayerAction) => void;
  readonly #onSentence: (text: string) => void;
  #action: LayerAction | null = null;
  #taken = 0;

  constructor(onAction: (action: LayerAction) => void, onSentence: (text: string) => void) {
    this.#onAction = onAction;
    this.#onSentence = onSentence;
  }

  read(text: string, complete: boolean): LayerAction | null {
    const lead = LEADING_WORD.exec(text);
    if (!lead || (!complete && lead[0].length === text.length)) return this.#action;
    if (!this.#action) {
      const action = ACTIONS.find((known) => known === lead[1]);
      if (!action) return null;
      this.#action = action;
      this.#onAction(action);
    }
    const sentences = sentencesOf(text.slice(lead[0].length + this.#taken));
    if (!complete && !COMPLETE_SENTENCE.test(sentences.at(-1) ?? "")) sentences.pop();
    for (const sentence of sentences) {
      this.#taken += sentence.length;
      this.#onSentence(sentence);
    }
    return this.#action;
  }
}

function memberIdOf(session: LayeredSession): string | null {
  return session.owner?.memberId ?? null;
}

function disconnected(): LayeredVoiceFailed {
  return new LayeredVoiceFailed({ cause: new Error(sourceText("error.voice.live.disconnected")) });
}

export class LayeredVoice {
  readonly #hooks: LayeredVoiceHooks;
  readonly #sessions = new Map<string, LayeredSession>();
  readonly #starts = new Map<string | null, number>();
  readonly #finishing = new Set<Fiber.Fiber<void>>();
  readonly #unplaced = new Map<LayeredSession, NodeJS.Timeout>();

  constructor(hooks: LayeredVoiceHooks) {
    this.#hooks = hooks;
  }

  readonly start = Effect.fn("LayeredVoice.start")(function* (
    this: LayeredVoice,
    input: LayeredVoiceStart,
    owner: LiveVoiceOwner | null = null,
  ) {
    const taskId = input.taskId ?? null;
    const memberId = owner?.memberId ?? null;
    const agent = yield* Effect.try({
      try: () => {
        const found = this.#hooks.agent(input.agentId);
        if (taskId !== null) this.#hooks.requireThread(found.id, taskId);
        return found;
      },
      catch: (cause) => new LayeredVoiceFailed({ cause }),
    });
    for (const session of [...this.#sessions.values()]) if (memberIdOf(session) === memberId) this.#end(session, true);
    const start = (this.#starts.get(memberId) ?? 0) + 1;
    this.#starts.set(memberId, start);
    yield* this.#hooks
      .prepare(agent.id)
      .pipe(Effect.mapError((failure) => new LayeredVoiceFailed({ cause: failure.cause })));
    if (start !== this.#starts.get(memberId)) return yield* disconnected();
    const warm = setInterval(
      () => void Effect.runFork(this.#hooks.prepare(agent.id).pipe(Effect.ignore)),
      KEEP_WARM_MS,
    );
    const session: LayeredSession = {
      id: randomUUID(),
      agentId: agent.id,
      taskId,
      owner,
      personality: `${openBotVoicePersonality(this.#hooks.redact(agent.name), "conversation")}${spokenLanguagesInstruction(input.languages)}`,
      calls: new Set(),
      lines: [],
      heard: [],
      pending: [],
      work: new Map(),
      stopping: new Map(),
      chat: new Map(),
      turns: new Map(),
      routineTurns: new Set(),
      sending: null,
      stops: 0,
      asked: 0,
      quiet: false,
      unplaced: [],
      news: [],
      missed: [],
      reports: [],
      toldResults: new Set(),
      written: new Map(),
      beginnings: new Map(),
      toldCards: new Set(),
      warm,
      speaking: null,
      answering: false,
      wording: null,
      draft: null,
      quietUntil: 0,
      silence: null,
      result: null,
    };
    this.#sessions.set(session.id, session);
    return { sessionId: session.id } satisfies LayeredVoiceSession;
  });

  readonly ask = Effect.fn("LayeredVoice.ask")(function* (
    this: LayeredVoice,
    input: LayeredVoiceAsk,
    memberId: string | null = null,
  ) {
    const session = this.#sessions.get(input.sessionId);
    if (!session || memberIdOf(session) !== memberId) return yield* disconnected();
    const words = input.text.trim();
    if (!words || session.calls.has(input.callId)) return;
    if (input.early) {
      this.#draft(session, input, words);
      return;
    }
    session.calls.add(input.callId);
    if (input.silent) {
      yield* this.#endPause(session, input.callId);
      return;
    }
    if (input.overReply) session.quietUntil = 0;
    const { draft } = session;
    session.draft = null;
    session.pending.push({ words, recordingId: input.recordingDraftId ?? null });
    while (session.speaking) yield* Fiber.interrupt(session.speaking);
    const ended = !this.#sessions.has(session.id);
    if (session.pending.length === 0 || ended) {
      if (draft) yield* Fiber.interrupt(draft.fiber);
      if (ended) return yield* disconnected();
      return;
    }
    const draftFits =
      draft?.turn.callId === input.callId &&
      draft.turn.heard === words &&
      draft.turn.count === session.pending.length &&
      !draft.turn.failed;
    if (draft && draftFits) {
      draft.turn.unheard = input.unheard ?? "";
      draft.turn.unheardCallIds = input.unheardCallIds ?? [];
      draft.turn.confirm();
      this.#follow(session, draft.fiber, "words");
      return;
    }
    const turn = new VoiceTurn(input.callId, words, session.pending.slice(0, -1), input);
    turn.confirm();
    this.#follow(session, Effect.runFork(this.#instead(draft, this.#answer(session, turn))), "words");
  });

  readonly #endPause = Effect.fnUntraced(function* (this: LayeredVoice, session: LayeredSession, callId: string) {
    while (session.speaking) yield* Fiber.await(session.speaking);
    const words = session.pending.at(-1)?.words;
    if (words === undefined) {
      this.#say(session, callId, "", true);
      return;
    }
    if (session.draft?.turn.generating) {
      this.#emit({ type: "waiting", sessionId: session.id, callId, text: "" });
      return;
    }
    const turn = new VoiceTurn(callId, words, session.pending.slice(0, -1), { silent: true });
    turn.confirm();
    this.#follow(session, Effect.runFork(this.#answer(session, turn)), "pause");
  });

  #draft(session: LayeredSession, input: LayeredVoiceAsk, words: string): void {
    if (session.speaking) return;
    const turn = new VoiceTurn(input.callId, words, session.pending, input);
    session.draft = { turn, fiber: Effect.runFork(this.#instead(session.draft, this.#answer(session, turn))) };
  }

  #instead(draft: VoiceDraft | null, task: Effect.Effect<void>): Effect.Effect<void> {
    return draft ? Fiber.interrupt(draft.fiber).pipe(Effect.uninterruptible, Effect.andThen(task)) : task;
  }

  stop(sessionId: string, memberId: string | null = null, finishesRequest = false): Effect.Effect<void> {
    return Effect.sync(() => {
      const session = this.#sessions.get(sessionId);
      if (session && memberIdOf(session) === memberId) this.#end(session, finishesRequest);
    });
  }

  dispose(): void {
    for (const session of [...this.#sessions.values()]) this.#end(session, false);
    for (const fiber of this.#finishing) Effect.runFork(Fiber.interrupt(fiber));
    for (const session of [...this.#unplaced.keys()]) this.#place(session, true);
  }

  observe(event: AgentEvent): void {
    for (const session of [...this.#unplaced.keys()]) this.#place(session);
    if (this.#sessions.size === 0) return;
    if (event.type === "turn-started" && event.origin === "routine")
      for (const session of this.#sessions.values()) {
        if (session.agentId !== event.agentId) continue;
        session.routineTurns.add(event.turnId);
        session.chat.delete(event.turnId);
      }
    if (event.type === "conversation") this.#readProgress(event.snapshot);
    if (event.type === "conversation-delta" && event.itemType !== "commentary")
      for (const session of this.#sessions.values()) {
        if (session.agentId !== event.agentId || session.work.size === 0) continue;
        if (this.#hooks.provider(event.agentId) === "claude") continue;
        const text = this.#hooks.written(event.agentId, event.threadId, event.messageId);
        if (!text) continue;
        session.written.set(event.turnId, { part: 0, text });
        this.#begin(session, event.turnId, text);
      }
    if (event.type === "queue-changed" || event.type === "turn-completed") {
      const agentId = event.type === "queue-changed" ? event.snapshot.agentId : event.agentId;
      for (const session of this.#sessions.values()) if (session.agentId === agentId) this.#settle(session);
    }
    if (event.type === "turn-completed")
      for (const session of this.#sessions.values())
        if (session.agentId === event.agentId) this.#endTurn(session, event);
    if (event.type === "prompt") {
      const { agentId, turnId, requestId } = event;
      for (const session of this.#workingOn(agentId, turnId, requestId)) {
        const questions = this.#hooks.questions(agentId, turnId, requestId);
        if (questions)
          this.#tell(session, {
            prompt: () => null,
            spoken: spokenCard(questions),
            needed: true,
            isOpen: () => this.#hooks.questions(agentId, turnId, requestId) !== null,
          });
      }
    }
    if (event.type === "approval") {
      const { agentId, turnId, requestId } = event.approval;
      for (const session of this.#workingOn(agentId, turnId, requestId))
        this.#tell(session, {
          prompt: () => `Say this in one short sentence in the user's language: ${LIVE_VOICE_APPROVAL_NOTICE}`,
          spoken: LIVE_VOICE_APPROVAL_NOTICE,
          needed: true,
          isOpen: () => this.#hooks.waitsForApproval(requestId),
        });
    }
  }

  hearWriting({ agentId, turnId, part, offset, text }: SpokenReplyEvent): void {
    for (const session of this.#sessions.values()) {
      if (session.agentId !== agentId) continue;
      const known = session.written.get(turnId);
      const written = (known?.part === part ? known.text : "").slice(0, offset) + text;
      session.written.set(turnId, { part, text: written });
      this.#begin(session, turnId, written);
    }
  }

  #begin(session: LayeredSession, turnId: string, written: string): void {
    const earlier = session.beginnings.get(turnId);
    if (earlier && !(earlier.ignored && written.length > earlier.text.length * 2)) return;
    const work = [...session.work].findLast(([deliveryId]) => this.#hooks.turn(deliveryId) === turnId)?.[1];
    if (!work || work.progress.answered !== null) return;
    const text = finishedSentences(written);
    if (text.length < BEGINNING_LENGTH || this.#speech(text).length < BEGINNING_LENGTH) return;
    const beginning: VoiceBeginning = { text, told: false, ignored: false };
    session.beginnings.set(turnId, beginning);
    this.#tell(session, {
      prompt: () =>
        [
          "The agent started to write the answer to a request. It still writes.",
          `Request: ${this.#request(work)}`,
          `Beginning of the answer: ${JSON.stringify(this.#hooks.redact(text))}`,
          "If this beginning has a fact that answers the request, use SAY and tell the user the main point in one or two short spoken sentences. Start with the fact itself. Use only facts from it, do not say that the answer is complete, and ask nothing. If it is only an introduction or a plan, use IGNORE.",
        ].join("\n"),
      spoken: "",
      beginning,
    });
  }

  #workingOn(agentId: string, turnId: string | null, requestId: string | number): LayeredSession[] {
    return [...this.#sessions.values()].filter((session) => {
      if (session.agentId !== agentId || session.toldCards.has(requestId)) return false;
      const inChat = turnId !== null && session.chat.has(turnId);
      if (!inChat && ![...session.work.keys()].some((deliveryId) => this.#hooks.turn(deliveryId) === turnId))
        return false;
      session.toldCards.add(requestId);
      return true;
    });
  }

  #link(session: LayeredSession): void {
    for (const [deliveryId, work] of [...session.work, ...session.stopping]) {
      const turnId = this.#hooks.turn(deliveryId);
      if (turnId === null) continue;
      session.chat.delete(turnId);
      const shared = session.turns.get(turnId);
      if (shared === work.progress) continue;
      if (!shared) {
        session.turns.set(turnId, work.progress);
        continue;
      }
      shared.answered = null;
      shared.requests += work.progress.requests;
      shared.asked = Math.max(shared.asked, work.progress.asked);
      work.progress = shared;
    }
  }

  #watchChatTurn(session: LayeredSession, { activeTurnId, threadId }: ConversationSnapshot): void {
    if (!activeTurnId || session.sending || session.turns.has(activeTurnId)) return;
    if (session.routineTurns.has(activeTurnId)) return;
    if (threadId !== this.#hooks.thread(session.agentId, session.taskId)) return;
    const progress = newProgress(session.asked);
    session.turns.set(activeTurnId, progress);
    session.chat.set(activeTurnId, { request: null, since: Date.now(), progress });
  }

  #readProgress(snapshot: ConversationSnapshot): void {
    const provider = this.#hooks.provider(snapshot.agentId);
    if (provider === null) return;
    for (const session of this.#sessions.values()) {
      if (session.agentId !== snapshot.agentId) continue;
      this.#place(session);
      this.#link(session);
      this.#watchChatTurn(session, snapshot);
      const running = [...session.work].map(([deliveryId, work]) => [this.#hooks.turn(deliveryId), work] as const);
      for (const [turnId, { since, progress }] of [...running, ...session.chat]) {
        if (!turnId) continue;
        const note = snapshot.messages.findLast(
          (message) =>
            message.turnId === turnId &&
            message.author === "assistant" &&
            message.status === "completed" &&
            message.itemType === "commentary" &&
            isNarrationItemId(message.id, provider) &&
            !this.#hooks.unfinished(message.id),
        );
        if (!note || Date.parse(note.createdAt) < since) continue;
        const known = progress.latest;
        progress.latest = speechTextFromMarkdown(this.#hooks.redact(note.text)).slice(0, PROGRESS_LIMIT) || known;
        const inChat = this.#hooks.showsNotes() && isProgressBubbleItemId(note.id, provider);
        const beginning = session.beginnings.get(turnId);
        if (beginning && note.text.startsWith(beginning.text)) {
          if (beginning.told) progress.told = progress.latest;
          session.beginnings.delete(turnId);
          session.news = session.news.filter((news) => news.beginning !== beginning);
        }
        if (progress.latest === known || progress.latest === null) continue;
        progress.recent = [...progress.recent, progress.latest].slice(-RECENT_NOTE_LIMIT);
        if ((inChat || progress.requests > 1) && progress.latest !== progress.told)
          progress.unsaidNotes.push({ text: progress.latest, inChat });
        if (!session.speaking) this.#watchSilence(session);
      }
    }
  }

  #settle(session: LayeredSession): void {
    this.#link(session);
    for (const [deliveryId, work] of [...session.work, ...session.stopping]) {
      const reply = this.#hooks.reply(session.agentId, deliveryId);
      if (!reply) continue;
      const inCheck = this.#hooks.inFinishCheck(deliveryId);
      if (inCheck && (session.stopping.has(deliveryId) || !isWholeAnswer(reply))) continue;
      const stopped = session.stopping.delete(deliveryId);
      const { progress } = work;
      const requests = this.#requestsWith(session, work);
      if (!inCheck) session.work.delete(deliveryId);
      this.#dropUpdates(session, progress);
      if (stopped && !reply.success) continue;
      const answered = this.#hooks.redact(reply.text).slice(0, KEPT_RESULT_LIMIT);
      const key = `${reply.turnId ?? deliveryId}\n${reply.text}`;
      if (session.toldResults.has(key)) {
        progress.answered = answered;
        continue;
      }
      session.toldResults.add(key);
      const beginning = reply.turnId ? session.beginnings.get(reply.turnId) : undefined;
      if (reply.turnId) session.written.delete(reply.turnId);
      if (beginning) session.news = session.news.filter((news) => news.beginning !== beginning);
      if (reply.success && !reply.note) session.result = { request: work.request, text: answered };
      const unsaid = progress.requests > 1 ? progress.unsaidNotes.map(({ text }) => text) : [];
      const news = this.#resultNews(session, work, reply, stopped, beginning, requests, unsaid);
      progress.answered = answered;
      progress.told = progress.latest;
      progress.unsaidNotes = [];
      this.#tell(session, news);
      session.news.push(...session.missed.splice(0));
    }
  }

  #endTurn(session: LayeredSession, event: Extract<AgentEvent, { type: "turn-completed" }>): void {
    const { turnId, threadId } = event;
    const work = session.chat.get(turnId);
    if (!work && session.turns.has(turnId)) return;
    session.chat.delete(turnId);
    if (work) this.#dropUpdates(session, work.progress);
    if (event.status !== "completed" || event.quiet || event.continues) return;
    const answer = this.#hooks.answer(session.agentId, threadId, turnId, session.taskId);
    if (!answer) return;
    session.toldResults.add(`${turnId}\n${answer}`);
    const text = this.#hooks.redact(answer);
    session.result = { request: null, text: text.slice(0, KEPT_RESULT_LIMIT) };
    const speech = speechTextFromMarkdown(text) || text;
    const short = !text.includes("](") && speech.length <= SHORT_RESULT_LENGTH;
    const { asked } = session;
    const outdated = () => session.asked !== asked;
    this.#tell(session, {
      prompt: () =>
        short && !outdated()
          ? null
          : [
              "The agent wrote a new message in the chat. It is possibly the late result of earlier work.",
              `Message: ${JSON.stringify(text.slice(0, RESULT_LIMIT))}`,
              `Use SAY. Tell the user the main point in one or two short spoken sentences, at most thirty words in total. Use only facts from the message, and do not repeat a fact that you already told in this call. ${OFFER_DETAILS}`,
              ...(outdated() ? [this.#outdated(session)] : []),
            ].join("\n"),
      get spoken() {
        return outdated() ? "" : speech.slice(0, FALLBACK_LENGTH);
      },
      unworded: speech.slice(0, FALLBACK_LENGTH),
    });
  }

  #requestsWith(session: LayeredSession, work: VoiceWork): string {
    const together = [...session.work.values()].filter(({ progress }) => progress === work.progress);
    return (together.length > 1 ? together : [work]).map((item) => this.#request(item)).join(" and ");
  }

  #dropUpdates(session: LayeredSession, progress: VoiceProgress): void {
    const waiting = session.news.filter(({ updateOf }) => updateOf === progress);
    progress.unsaidNotes.unshift(...waiting.flatMap(({ notes }) => notes ?? []));
    session.news = session.news.filter(({ updateOf }) => updateOf !== progress);
    if (session.wording === progress && session.speaking) Effect.runFork(Fiber.interrupt(session.speaking));
  }

  #resultNews(
    session: LayeredSession,
    work: VoiceWork,
    reply: LiveVoiceReply,
    stopped: boolean,
    beginning: VoiceBeginning | undefined,
    requests: string,
    unsaid: readonly string[],
  ): VoiceNews {
    const text = this.#hooks.redact(reply.text);
    const speech = speechTextFromMarkdown(text) || text;
    const { progress } = work;
    const { answered } = progress;
    if (answered !== null && reply.success)
      return {
        prompt: () =>
          [
            "You already told the user the result of a request. The agent then checked its work and wrote again.",
            `Request: ${requests}`,
            `Earlier result: ${JSON.stringify(answered)}`,
            `New text: ${JSON.stringify(text.slice(0, RESULT_LIMIT))}`,
            "If the new text corrects the earlier result or adds an important fact, use SAY and tell only that in one or two short spoken sentences. If it only confirms or repeats the earlier result, use IGNORE.",
          ].join("\n"),
        spoken: "",
      };
    const hasLinks = text.includes("](");
    const saysAsWritten =
      !stopped &&
      reply.success &&
      !reply.note &&
      !hasLinks &&
      unsaid.length === 0 &&
      speech.length <= SHORT_RESULT_LENGTH;
    const outdated = () => reply.success && progress.asked < session.asked;
    const { redact } = this.#hooks;
    const continues = () => beginning?.told === true && reply.success && reply.text.startsWith(beginning.text);
    return {
      prompt: () => {
        if (saysAsWritten && !outdated()) return null;
        return [
          reply.success ? "The agent finished a request." : "The agent could not finish a request.",
          ...(stopped ? ["The user asked to stop it, but it finished first. Say that."] : []),
          `Request: ${requests}`,
          ...(unsaid.length > 0
            ? [
                `Progress notes that the user did not hear: ${JSON.stringify(unsaid)}`,
                "If a note has the result of a request and the result below does not have it, tell it first. Do not tell the other notes.",
              ]
            : []),
          `Result: ${JSON.stringify(text.slice(0, RESULT_LIMIT))}`,
          continues()
            ? `You already told the user the beginning of this result. Use SAY and go on from your last words: tell in one or two short spoken sentences, at most thirty words in total, the most important facts that you did not tell yet. Correct your words if the complete result does not agree with them. Never repeat a fact, and do not say that the agent finished. ${OFFER_DETAILS} If nothing important is left, use IGNORE.`
            : `Use SAY. Tell the user the result in one or two short spoken sentences, at most thirty words in total. Lead with what the user asked for. Use only facts from the result, and do not repeat a fact that you already told in this call unless it changed. ${OFFER_DETAILS}`,
          ...(outdated() ? [this.#outdated(session)] : []),
        ].join("\n");
      },
      get spoken() {
        return continues() || outdated() ? "" : [...unsaid, speech].join(" ").slice(0, FALLBACK_LENGTH);
      },
      get unworded() {
        const told = continues() ? redact(beginning?.text ?? "") : "";
        const rest = told && text.startsWith(told) ? speechTextFromMarkdown(text.slice(told.length)) : speech;
        return [...unsaid, rest].join(" ").slice(0, FALLBACK_LENGTH);
      },
    };
  }

  #tell(session: LayeredSession, news: VoiceNews): void {
    session.news.push(news);
    this.#next(session);
  }

  #outdated({ lines }: LayeredSession): string {
    return outdatedNote(this.#hooks.redact(lines.findLast(({ role }) => role === "user")?.text ?? ""));
  }

  #dropOldNews(session: LayeredSession): void {
    session.news = session.news.filter((news) => !isFiller(news));
    for (const [id, work] of [...session.work, ...session.chat]) {
      const { progress } = work;
      const notes = progress.unsaidNotes.splice(0);
      if (progress.requests > 1 && notes.length > 0) session.news.push(this.#notesNews(id, work, notes));
      progress.told = progress.latest;
    }
    for (const news of session.news) if (!news.needed) news.missed = true;
  }

  #notesNews(id: string, work: VoiceWork, notes: readonly VoiceNote[]): VoiceNews {
    const text = notes.map((note) => note.text).join(" ");
    const base = { notes, updateOf: work.progress };
    if (notes.every(({ inChat }) => inChat))
      return {
        ...base,
        prompt: () =>
          text.length <= SHORT_RESULT_LENGTH
            ? null
            : [
                `The agent still works on: ${this.#request(work)}`,
                `The chat shows its progress: ${JSON.stringify(text)}`,
                "Use SAY. Tell the user this progress in one short spoken sentence of at most twenty words. Use only this progress.",
              ].join("\n"),
        spoken: text.slice(0, FALLBACK_LENGTH),
      };
    return { ...base, prompt: () => this.#progressPrompt(work, text), spoken: "", shownFor: id };
  }

  #progressPrompt(work: VoiceWork, text: string): string {
    return [
      `The agent still works on: ${this.#request(work)}`,
      `Its latest progress: ${JSON.stringify(text)}`,
      "If it has a fact or a problem that the user did not hear yet, use SAY and tell only that in one short spoken sentence of at most twenty words. Use only this progress. If it only says that the work starts, what the next step is, or that something was found without the fact itself, use IGNORE.",
    ].join("\n");
  }

  #tellAgain(session: LayeredSession, unheardCallIds: readonly string[], afterResult: boolean): void {
    const missed = session.reports.filter(
      ({ news, callId }) => (news.needed || !news.toldAgain) && unheardCallIds.includes(callId),
    );
    session.reports = session.reports.filter((report) => !missed.includes(report));
    for (const { news } of missed) {
      news.toldAgain = true;
      if (!news.needed) news.missed = true;
      if (news.beginning) news.beginning.told = false;
    }
    if (afterResult) session.missed.push(...missed.map(({ news }) => news));
    else session.news.unshift(...missed.map(({ news }) => news));
  }

  #next(session: LayeredSession): void {
    if (session.speaking || session.draft?.turn.generating || !this.#sessions.has(session.id)) return;
    if (session.quiet) for (const { updateOf } of [...session.news]) if (updateOf) this.#dropUpdates(session, updateOf);
    session.news = session.news.filter((news) => news.isOpen?.() !== false);
    const news = session.news.shift();
    if (news) this.#follow(session, Effect.runFork(this.#report(session, news)), "news");
    else this.#watchSilence(session);
  }

  #follow(session: LayeredSession, fiber: Fiber.Fiber<void>, tells: "words" | "pause" | "news"): void {
    if (session.silence) clearTimeout(session.silence);
    session.silence = null;
    session.speaking = fiber;
    session.answering = tells !== "news";
    fiber.addObserver(() => {
      if (session.speaking !== fiber) return;
      session.speaking = null;
      if (tells === "pause" || session.pending.length === 0) this.#next(session);
    });
  }

  #newWriting(session: LayeredSession, deliveryId: string): string | null {
    const turnId = this.#hooks.turn(deliveryId);
    const written = turnId ? session.written.get(turnId) : undefined;
    if (!turnId || !written) return null;
    const beginning = session.beginnings.get(turnId);
    const told = Math.max(
      session.work.get(deliveryId)?.progress.toldLength ?? 0,
      beginning?.told && written.text.startsWith(beginning.text) ? beginning.text.length : 0,
    );
    const text = finishedSentences(written.text);
    return text.length - told >= BEGINNING_LENGTH ? text : null;
  }

  #watchSilence(session: LayeredSession): void {
    if (session.silence) clearTimeout(session.silence);
    session.silence = null;
    if (session.quiet) return;
    this.#link(session);
    const open = [
      ...[...session.work].filter(([, { progress }]) => progress.answered === null || progress.unsaidNotes.length > 0),
      ...[...session.chat].filter(([, { progress }]) => progress.unsaidNotes.length > 0),
    ].map(([id, work]) => ({ id, work, progress: work.progress }));
    if (open.length === 0) return;
    const quietIn = session.quietUntil - Date.now();
    const hasNewProgress = open.some(({ progress: { latest, told } }) => latest !== null && latest !== told);
    const hasUnsaidNotes = open.some(({ progress }) => progress.unsaidNotes.length > 0);
    const delay = hasNewProgress
      ? Math.max(0, quietIn + (hasUnsaidNotes ? 0 : NEW_PROGRESS_SILENCE_MS))
      : Math.max(0, quietIn) + UPDATE_SILENCE_MS;
    session.silence = setTimeout(() => {
      session.silence = null;
      const next =
        open.findLast(({ progress: { latest, told } }) => latest !== null && latest !== told) ??
        open.findLast(({ id, progress }) => !progress.toldRunning || this.#newWriting(session, id) !== null);
      if (!next) {
        this.#watchSilence(session);
        return;
      }
      const { id: deliveryId, work, progress } = next;
      if (progress.latest !== null && progress.latest !== progress.told) {
        const { latest } = progress;
        progress.told = latest;
        const notes = progress.unsaidNotes.splice(0);
        this.#tell(
          session,
          notes.length > 0
            ? this.#notesNews(deliveryId, work, notes)
            : {
                prompt: () => this.#progressPrompt(work, latest),
                spoken: "",
                updateOf: progress,
                shownFor: deliveryId,
              },
        );
        return;
      }
      progress.toldRunning = true;
      const writing = this.#newWriting(session, deliveryId);
      if (writing !== null) {
        progress.toldLength = writing.length;
        this.#tell(session, {
          prompt: () =>
            [
              "The agent still writes the answer to a request.",
              `Request: ${this.#request(work)}`,
              `Written so far: ${JSON.stringify(this.#hooks.redact(writing).slice(0, RESULT_LIMIT))}`,
              "Use SAY and tell the user one important fact from it that you did not tell yet, in one short spoken sentence. Start with the fact itself, and ask nothing. If it has no such fact, use IGNORE.",
            ].join("\n"),
          spoken: "",
          updateOf: progress,
        });
        return;
      }
      this.#tell(session, {
        prompt: () =>
          [
            `The agent still works on: ${this.#request(work)}`,
            progress.latest === null
              ? "It gave no progress yet."
              : `Its latest progress: ${JSON.stringify(progress.latest)}`,
            "Use SAY. In one short spoken sentence of at most fifteen words, tell the user that it takes a little longer. Use only this progress, and use other words than before.",
          ].join("\n"),
        spoken: "",
        updateOf: progress,
        shownFor: deliveryId,
      });
    }, delay);
  }

  readonly #answer = Effect.fnUntraced(function* (this: LayeredVoice, session: LayeredSession, turn: VoiceTurn) {
    yield* this.#decide(session, turn).pipe(
      Effect.ensuring(
        Effect.sync(() => {
          turn.generating = false;
          if (session.draft?.turn === turn && session.news.length > 0) this.#next(session);
        }),
      ),
    );
    yield* turn.untilConfirmed();
  });

  readonly #decide = Effect.fnUntraced(function* (this: LayeredVoice, session: LayeredSession, turn: VoiceTurn) {
    const { callId, words, count } = turn;
    const prompt = this.#prompt(
      session,
      [
        `The user now says: ${JSON.stringify(this.#hooks.redact(words))}`,
        ...(turn.overReply ? [OVER_REPLY_NOTE] : []),
        ...(turn.unheard
          ? [
              `The user did not hear this end of your words: ${JSON.stringify(this.#hooks.redact(turn.unheard))}. ${turn.lostAnswer ? LOST_ANSWER_NOTE : CUT_NOTE}`,
            ]
          : []),
        ...(turn.silent ? [SILENT_NOTE] : []),
        ...(session.quiet ? [QUIET_NOTE] : []),
        "Reply with one line.",
      ].join("\n"),
      true,
    );
    let taken = false;
    let shown = false;
    let recordingIds: string[] = [];
    let action: LayerAction | null = null;
    const take = (own: boolean) => {
      if (taken) return false;
      taken = true;
      shown = own;
      const hushed = action === "QUIET" && turn.overReply;
      const afterResult = action === "CHANGE";
      turn.run(() => {
        session.quiet = false;
        this.#dropOldNews(session);
        if (!hushed) this.#tellAgain(session, turn.unheardCallIds, afterResult);
        recordingIds = recordingsOf(session.pending.splice(0, count));
        for (const lines of [session.lines, session.heard]) withoutUnheard(lines, turn.unheard);
        this.#keep(session, { role: "user", text: words });
        if (own) this.#show(session, "user", words, recordingIds);
      });
      return true;
    };
    let sending: Fiber.Fiber<string | null> | null = null;
    const delegate = (steers = false) => {
      if (!take(false)) return;
      turn.run(() => {
        session.asked += 1;
        sending = this.#delegate(session, words, recordingIds, steers);
      });
    };
    const said: string[] = [];
    const keepSaid = () => {
      const text = said.join(" ");
      if (text && shown) this.#show(session, "assistant", text);
      else if (text && sending)
        sending.addObserver((sent) => this.#showFor(session, Exit.isSuccess(sent) ? sent.value : null, text));
      this.#keepSaid(session, said);
    };
    const invitation: string[] = [];
    const line = new LayerLine(
      (chosen) => {
        action = chosen;
        if (chosen === "DELEGATE") delegate();
        if (chosen === "CHANGE") delegate(true);
        if (chosen === "STOP") {
          if (this.#onlyInBackground(session)) delegate(true);
          else if (take(true)) turn.run(() => this.#cancelWork(session));
        }
        if (chosen === "QUIET" && take(true))
          turn.run(() => {
            session.quiet = true;
          });
      },
      (text) => {
        const speech = action === "IGNORE" ? "" : this.#speech(text);
        if (!speech) return;
        if (action === "WAIT") {
          invitation.push(speech);
          return;
        }
        take(true);
        said.push(speech);
        this.#say(session, callId, speech, false);
        turn.run(() => this.#expectSpeech(session, speech));
      },
    );
    const outcome = yield* this.#hooks
      .generate(session.agentId, prompt, (text) => {
        void line.read(text, false);
      })
      .pipe(Effect.timeout(GENERATE_TIMEOUT_MS), Effect.result, Effect.ensuring(Effect.sync(() => turn.run(keepSaid))));
    if (Result.isFailure(outcome) && !turn.confirmed && said.length === 0) {
      turn.failed = true;
      return;
    }
    const decided = Result.isSuccess(outcome) ? line.read(outcome.success, true) : null;
    if (Result.isFailure(outcome)) logger.warn("The voice model did not answer. The agent gets the request.");
    turn.run(keepSaid);
    const sessionId = session.id;
    if (decided === "IGNORE" && (turn.silent || count === 1)) {
      turn.run(() => this.#discard(session.pending.splice(0, count)));
      this.#emit({ type: "ignored", sessionId, callId });
      return;
    }
    if (decided === "IGNORE" || decided === "WAIT") {
      if (decided === "IGNORE") turn.run(() => this.#discard(session.pending.splice(count - 1, 1)));
      else if (!this.#sessions.has(sessionId))
        turn.run(() => this.#show(session, "user", words, recordingsOf(session.pending.splice(0, count))));
      this.#emit({ type: "waiting", sessionId, callId, text: turn.silent ? invitation.join(" ") : "" });
      return;
    }
    delegate();
    this.#say(session, callId, "", true);
  });

  readonly #report = Effect.fnUntraced(function* (this: LayeredVoice, session: LayeredSession, news: VoiceNews) {
    const callId = `${NEWS_CALL}${randomUUID()}`;
    const said: string[] = [];
    const { updateOf } = news;
    const onlyInSilence = isFiller(news);
    session.wording = onlyInSilence ? (updateOf ?? null) : null;
    const say = (text: string) => {
      const speech = this.#speech(text);
      if (!speech) return;
      said.push(speech);
      session.wording = null;
      if (updateOf) updateOf.toldRunning = true;
      if (news.beginning) news.beginning.told = true;
      this.#say(session, callId, speech, false, onlyInSilence);
      this.#expectSpeech(session, speech);
    };
    const tell = Effect.gen({ self: this }, function* () {
      const written = news.prompt();
      const prompt = news.missed
        ? `${written ?? `News for the user: ${JSON.stringify(news.spoken)}\nUse SAY and tell it in one or two short spoken sentences.`}\n${MISSED_NOTE}`
        : written;
      if (prompt === null) say(news.spoken);
      else {
        let ignored = false;
        const line = new LayerLine(
          (action) => {
            ignored = action === "IGNORE";
          },
          (text) => {
            if (!ignored) say(text);
          },
        );
        const outcome = yield* this.#hooks
          .generate(session.agentId, this.#prompt(session, prompt), (text) => void line.read(text, false))
          .pipe(Effect.timeout(GENERATE_TIMEOUT_MS), Effect.result);
        if (Result.isSuccess(outcome)) line.read(outcome.success, true);
        else logger.warn("The voice model did not word an update.");
        if (said.length === 0 && !(ignored && news.missed))
          say(news.spoken || (Result.isFailure(outcome) ? (news.unworded ?? "") : ""));
        if (news.beginning) news.beginning.ignored = said.length === 0;
      }
      this.#say(session, callId, "", true, onlyInSilence);
    });
    yield* tell.pipe(
      Effect.onInterrupt(() =>
        Effect.sync(() => {
          if (said.length > 0) this.#say(session, callId, "", true, onlyInSilence);
          else if (!onlyInSilence) session.news.unshift(news);
        }),
      ),
      Effect.ensuring(
        Effect.sync(() => {
          session.wording = null;
          if (said.length > 0 && !onlyInSilence)
            session.reports = [...session.reports, { news, callId }].slice(-KEPT_REPORT_LIMIT);
          if (news.shownFor !== undefined && said.length > 0) this.#showFor(session, news.shownFor, said.join(" "));
          this.#keepSaid(session, said);
        }),
      ),
    );
  });

  #prompt(session: LayeredSession, event: string, withResult = false): string {
    const { lines } = promptCall(session.lines.map(({ role, text }) => ({ role, text: this.#hooks.redact(text) })));
    this.#link(session);
    const work = [...session.work.values(), ...session.chat.values()].map((item, index, all) => {
      const { recent, answered } = item.progress;
      if (answered !== null) return `- ${this.#request(item)}: answered. The agent only checks its answer.`;
      const seconds = Math.round((Date.now() - item.since) / 1_000);
      const started = `- ${this.#request(item)}, started ${seconds} seconds ago.`;
      if (all.findIndex(({ progress }) => progress === item.progress) < index)
        return `${started} It shares the progress above.`;
      if (recent.length === 0) return `${started} No progress reported yet.`;
      return `${started} Progress, newest last: ${JSON.stringify(recent)}`;
    });
    const otherWork = session.chat.size === 0 && this.#hooks.busy(session.agentId, session.taskId);
    return [
      session.personality,
      "",
      "The call so far:",
      ...(lines.length > 0 ? lines : ["Nothing yet."]),
      "",
      "Current work of the agent:",
      ...(work.length > 0 ? work : ["None from this call."]),
      ...(otherWork ? ["The agent also has other work from the chat."] : []),
      ...(this.#hooks.runsInBackground(session.agentId, session.taskId)
        ? [
            "A command or a helper that the agent started still runs in the background. The agent tells its result later.",
          ]
        : []),
      ...(session.result && withResult
        ? [
            "",
            `Latest result of the agent for ${this.#request(session.result)}. The user can read it in the chat:`,
            JSON.stringify(session.result.text),
          ]
        : []),
      "",
      event,
    ].join("\n");
  }

  #request({ request }: Pick<VoiceWork, "request">): string {
    return request === null ? "work from the chat" : JSON.stringify(this.#hooks.redact(request));
  }

  #onlyInBackground(session: LayeredSession): boolean {
    if (session.sending || session.chat.size > 0) return false;
    if ([...session.work.values()].some(({ progress }) => progress.answered === null)) return false;
    return this.#hooks.runsInBackground(session.agentId, session.taskId);
  }

  #delegate(
    session: LayeredSession,
    words: string,
    recordingIds: readonly string[],
    steers: boolean,
  ): Fiber.Fiber<string | null> {
    const heard = session.heard.splice(0).map(({ role, text }) => ({ role, text: this.#hooks.redactForAgent(text) }));
    const request = this.#hooks.redactForAgent(words);
    const since = Date.now();
    const { stops, asked, sending: earlier } = session;
    const fiber = Effect.runFork(
      Effect.gen({ self: this }, function* () {
        if (earlier) yield* Fiber.await(earlier);
        const recordingId = yield* this.#hooks.joinRecordings(recordingIds);
        const relayed = {
          shown: request,
          request,
          heard,
          repeats: null,
          heardWhileWritten: true as const,
          ...(steers ? { steers: true as const } : {}),
        };
        return yield* this.#hooks
          .send(session.agentId, relayed, session.owner, session.taskId, recordingId)
          .pipe(Effect.tapError(() => this.#hooks.discardRecordings(recordingId === null ? [] : [recordingId])));
      }).pipe(
        Effect.match({
          onSuccess: (deliveryId) => {
            const work = { request: words, since, progress: newProgress(asked) };
            if (session.stops !== stops) {
              this.#cancelDelivery(session, deliveryId, work);
              return deliveryId;
            }
            if (!this.#sessions.has(session.id)) return deliveryId;
            session.work.set(deliveryId, work);
            this.#settle(session);
            if (!session.speaking) this.#watchSilence(session);
            return deliveryId;
          },
          onFailure: ({ cause }) => {
            const text = this.#hooks.redact(cause instanceof Error ? cause.message : String(cause));
            logger.warn("The agent did not get a voice request.");
            this.#show(session, "user", words);
            if (!this.#sessions.has(session.id)) {
              this.#show(session, "assistant", text);
              return null;
            }
            this.#tell(session, {
              prompt: () =>
                `The request ${JSON.stringify(this.#hooks.redact(words))} did not reach the agent: ${JSON.stringify(text)}\nUse SAY. Tell the user this in one short sentence.`,
              spoken: text,
              needed: true,
              shownFor: null,
            });
            return null;
          },
        }),
      ),
    );
    session.sending = fiber;
    fiber.addObserver(() => {
      if (session.sending === fiber) session.sending = null;
    });
    return fiber;
  }

  #cancelWork(session: LayeredSession): void {
    session.stops += 1;
    session.news.length = 0;
    session.missed.length = 0;
    const works = [...session.work];
    session.work.clear();
    for (const [deliveryId, work] of works) this.#cancelDelivery(session, deliveryId, work);
    const turnIds = [...session.chat.keys()];
    session.chat.clear();
    for (const turnId of turnIds)
      Effect.runFork(
        this.#hooks
          .interrupt(session.agentId, turnId, session.taskId)
          .pipe(Effect.catch(() => Effect.sync(() => logger.warn("The work from the chat did not stop.", { turnId })))),
      );
  }

  #cancelDelivery(session: LayeredSession, deliveryId: string, work: VoiceWork): void {
    session.stopping.set(deliveryId, work);
    Effect.runFork(
      this.#hooks.cancel(session.agentId, deliveryId).pipe(
        Effect.catch(() => Effect.sync(() => logger.warn("A voice request did not stop.", { deliveryId }))),
        Effect.andThen(Effect.sync(() => this.#settle(session))),
      ),
    );
  }

  #speech(text: string): string {
    return speechTextFromMarkdown(this.#hooks.redact(text));
  }

  #emit(event: LayeredVoiceEvent): void {
    const session = this.#sessions.get(event.sessionId);
    if (session) this.#hooks.emit(event, memberIdOf(session));
  }

  #say(session: LayeredSession, callId: string, text: string, last: boolean, onlyInSilence = false): void {
    this.#emit({
      type: "say",
      sessionId: session.id,
      callId,
      text,
      last,
      ...(onlyInSilence ? { onlyInSilence } : {}),
    });
  }

  #show(
    session: LayeredSession,
    role: LiveVoiceLine["role"],
    text: string,
    recordingIds: readonly string[] = [],
    { createdAt = new Date().toISOString(), turnId = null }: { createdAt?: string; turnId?: string | null } = {},
  ): void {
    Effect.runFork(
      this.#hooks
        .show(session.agentId, session.taskId, { role, text, recordingIds, createdAt, turnId, owner: session.owner })
        .pipe(Effect.catch(() => Effect.sync(() => logger.warn("The chat did not get a line of the voice call.")))),
    );
  }

  #showFor(session: LayeredSession, deliveryId: string | null, text: string): void {
    if (deliveryId === null) {
      this.#show(session, "assistant", text);
      return;
    }
    session.unplaced.push({ deliveryId, text, createdAt: new Date().toISOString() });
    this.#place(session);
  }

  #place(session: LayeredSession, atOnce = false): void {
    const waiting = session.unplaced;
    session.unplaced = [];
    for (const line of waiting) {
      const turnId = this.#hooks.turn(line.deliveryId);
      if (turnId === null && !atOnce) session.unplaced.push(line);
      else {
        const createdAt = laterThan(line.createdAt, this.#hooks.sentAt(line.deliveryId));
        this.#show(session, "assistant", line.text, [], { createdAt, turnId });
      }
    }
    if (session.unplaced.length === 0) {
      clearTimeout(this.#unplaced.get(session));
      this.#unplaced.delete(session);
    } else if (!this.#sessions.has(session.id) && !this.#unplaced.has(session))
      this.#unplaced.set(
        session,
        setTimeout(() => this.#place(session, true), PLACE_AFTER_END_MS),
      );
  }

  #discard(heard: readonly HeardWords[]): void {
    Effect.runFork(this.#hooks.discardRecordings(recordingsOf(heard)));
  }

  #expectSpeech(session: LayeredSession, text: string): void {
    session.quietUntil =
      Math.max(session.quietUntil, Date.now()) + (text.length / SPOKEN_CHARACTERS_PER_SECOND) * 1_000;
  }

  #keepSaid(session: LayeredSession, said: string[]): void {
    if (said.length > 0) this.#keep(session, { role: "assistant", text: said.splice(0).join(" ") });
  }

  #keep(session: LayeredSession, line: LiveVoiceLine): void {
    for (const lines of [session.lines, session.heard]) {
      lines.push(line);
      lines.splice(0, lines.length - HEARD_LINE_LIMIT);
    }
  }

  #end(session: LayeredSession, finishesRequest: boolean): void {
    if (!this.#sessions.delete(session.id)) return;
    if (session.silence) clearTimeout(session.silence);
    clearInterval(session.warm);
    const { speaking } = session;
    if (speaking && session.answering && finishesRequest) {
      this.#finishing.add(speaking);
      speaking.addObserver(() => {
        this.#finishing.delete(speaking);
        this.#discard(session.pending.splice(0));
      });
    } else {
      this.#discard(session.pending.splice(0));
      if (speaking) Effect.runFork(Fiber.interrupt(speaking));
    }
    this.#place(session);
    if (session.draft) Effect.runFork(Fiber.interrupt(session.draft.fiber));
    this.#hooks.emit({ type: "ended", sessionId: session.id, error: null }, memberIdOf(session));
  }
}
