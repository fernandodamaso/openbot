import {
  LAYERED_VOICE_LIMITS,
  type LayeredVoiceAsk,
  type LayeredVoiceEvent,
  type SpeechLanguage,
} from "@openbot/contracts/ipc";
import { speechLanguageOf } from "@openbot/contracts/speech-language";
import { currentText } from "@openbot/ui/text";
import { heardSpeechLength, type SpeechAgent, speechReading, type UpcomingReading } from "../../speech/speech-playback";
import { speechPort } from "../../speech/speech-port";
import {
  claimVoiceLines,
  endVoiceLines,
  prepareVoiceLine,
  sayVoiceLine,
  startVoiceLines,
} from "../../speech/speech-replies";
import { savedVoiceLanguages } from "../voice-languages";

const QUIET_CHECK_MS = 200;
const PAUSE_END_MS = 1_500;
const INVITATION_MS = 2_500;
const PAUSE_ATTEMPTS = 3;
const HEARD_MINIMUM_LENGTH = 20;

type LayeredVoiceLine = Extract<LayeredVoiceEvent, { type: "say" }>;
type LayeredVoiceAnswer = Exclude<LayeredVoiceEvent, { type: "ended" }>;

interface HeldReply {
  answered(): void;
  ignored(): void;
}

interface ReplyInDoubt extends HeldReply {
  readonly calls: ReadonlySet<string>;
}

interface UnheardSpeech {
  readonly text: string;
  readonly callIds: readonly string[];
}

const ALL_HEARD: UnheardSpeech = { text: "", callIds: [] };

interface VoicePause {
  readonly words: string;
  readonly invitation: string | null;
  readonly attempt: number;
  quietMs: number;
}

interface EarlyAsk {
  readonly callId: string;
  readonly text: string;
  readonly language: SpeechLanguage;
  readonly lines: LayeredVoiceAnswer[];
  first?: UpcomingReading | undefined;
}

function sameWords(one: string, other: string): boolean {
  const words = (text: string) =>
    text
      .toLowerCase()
      .replace(/[^\p{L}\p{M}\p{N}]+/gu, " ")
      .trim();
  return words(one) === words(other);
}

export interface LayeredVoiceCall {
  start(): Promise<void>;
  askEarly(text: string, overReply: boolean): void;
  ask(text: string, recording: Promise<string | undefined>, held?: HeldReply): Promise<boolean>;
  asksUser(): boolean;
  missedSpeech(): void;
  forgetLines(unwanted?: boolean): void;
  dispose(): void;
}

export function createLayeredVoiceCall(
  target: SpeechAgent,
  userSpeaks: () => boolean,
  keepWords: (words: string) => void,
): LayeredVoiceCall {
  const { voice } = speechPort();
  const release = claimVoiceLines(target);
  const obsolete = new Set<string>();
  const speaking = new Set<string>();
  const heldNews: LayeredVoiceLine[] = [];
  const returned = new Set<string>();
  const unread = new Set<{ readonly callId: string; readonly text: string }>();
  const heardCalls = new Set<string>();
  let cut = ALL_HEARD;
  let quietTimer: ReturnType<typeof setInterval> | undefined;
  let pause: VoicePause | undefined;
  let pauseEnd: { callId: string; words: string; attempt: number } | undefined;
  let inDoubt: ReplyInDoubt | undefined;
  let lastSpoken = "";
  let lastAsked = "";
  let unfinished = "";
  let sent = "";
  let askedToRepeat = false;
  let opening: Promise<string> | undefined;
  let sessionId: string | undefined;
  let asked: string | undefined;
  let early: EarlyAsk | undefined;
  let language: SpeechLanguage = "en";
  let disposed = false;

  async function open(): Promise<string> {
    const languages = await savedVoiceLanguages(voice);
    const session = await voice.startLayeredVoice(
      { agentId: target.agentId, languages, ...(target.taskId === undefined ? {} : { taskId: target.taskId }) },
      target.serverId,
    );
    if (disposed) {
      void voice.stopLayeredVoice(session).catch(() => undefined);
      throw new Error("The voice call ended.");
    }
    sessionId = session.sessionId;
    return session.sessionId;
  }

  function session(): Promise<string> {
    if (opening) return opening;
    const own = open();
    opening = own;
    own.catch(() => {
      if (opening === own) opening = undefined;
    });
    return own;
  }

  function unreadSpeech(): UnheardSpeech {
    const lines = [...unread];
    const [current] = lines;
    if (!current) return cut;
    const heard = heardSpeechLength(target);
    if (heard < HEARD_MINIMUM_LENGTH)
      return {
        text: lines.map(({ text }) => text).join(" "),
        callIds: [...new Set(lines.map(({ callId }) => callId))].filter((callId) => !heardCalls.has(callId)),
      };
    heardCalls.add(current.callId);
    const rest = current.text.slice(heard).replace(/^\S+\s*/u, "");
    return {
      text: [rest, ...lines.slice(1).map(({ text }) => text)].filter(Boolean).join(" "),
      callIds: [...new Set(lines.map(({ callId }) => callId))].filter((callId) => !heardCalls.has(callId)),
    };
  }

  function unheard({ text, callIds }: UnheardSpeech, news: readonly LayeredVoiceLine[]): Partial<LayeredVoiceAsk> {
    const words = [text, ...news.map((line) => line.text)].filter(Boolean).join(" ");
    const calls = [...new Set([...callIds, ...news.map(({ callId }) => callId)])].slice(
      -LAYERED_VOICE_LIMITS.maximumUnheardCalls,
    );
    return { ...(words ? { unheard: words } : {}), ...(calls.length > 0 ? { unheardCallIds: calls } : {}) };
  }

  function dropReturned(): void {
    for (const callId of returned) obsolete.add(callId);
    returned.clear();
    for (let index = heldNews.length - 1; index >= 0; index -= 1)
      if (obsolete.has(heldNews[index]?.callId ?? "")) heldNews.splice(index, 1);
  }

  function read(callId: string, text: string, prepared?: UpcomingReading): void {
    const line = { callId, text };
    const done = () => {
      unread.delete(line);
      heardCalls.add(callId);
    };
    unread.add(line);
    sayVoiceLine(target, text, language, prepared).then(done, done);
  }

  function settleReply(outcome: keyof HeldReply): void {
    const own = inDoubt;
    if (!own) return;
    inDoubt = undefined;
    for (const callId of own.calls) {
      obsolete.add(callId);
      speaking.delete(callId);
      if (outcome === "ignored") endVoiceLines(target);
    }
    own[outcome]();
  }

  function play(line: LayeredVoiceLine, prepared?: UpcomingReading): void {
    const { callId, text, last } = line;
    if (obsolete.has(callId)) return;
    const answersUser = callId === asked;
    if (answersUser) {
      settleReply("answered");
      dropReturned();
    }
    if (text) {
      if (!answersUser && !speaking.has(callId)) startVoiceLines(target);
      speaking.add(callId);
      lastSpoken = text;
      cut = ALL_HEARD;
      read(callId, text, prepared);
    }
    if (!last) return;
    if (answersUser || speaking.has(callId)) endVoiceLines(target);
    speaking.delete(callId);
    obsolete.add(callId);
    if (answersUser) asked = undefined;
  }

  function answer(event: LayeredVoiceAnswer, prepared?: UpcomingReading): void {
    if (event.type === "say") {
      if (event.callId === pauseEnd?.callId) unfinished = "";
      play(event, prepared);
      return;
    }
    const { callId } = event;
    const own = pauseEnd?.callId === callId ? pauseEnd : undefined;
    if (own) pauseEnd = undefined;
    const answersUser = callId === asked;
    obsolete.add(callId);
    if (answersUser) asked = undefined;
    if (event.type === "ignored") {
      if (own) unfinished = "";
      if (answersUser && inDoubt) settleReply("ignored");
      else if (answersUser) endVoiceLines(target);
      return;
    }
    if (answersUser) {
      settleReply("answered");
      endVoiceLines(target);
      unfinished = sent;
      startPause({ words: lastAsked, invitation: null, attempt: 1, quietMs: 0 });
    } else if (own && event.text) startPause({ ...own, invitation: event.text, quietMs: 0 });
    else if (own && own.attempt < PAUSE_ATTEMPTS)
      startPause({ words: own.words, invitation: null, attempt: own.attempt + 1, quietMs: 0 });
  }

  function startPause(next: VoicePause): void {
    pause = next;
    watchQuiet();
  }

  function watchQuiet(): void {
    quietTimer ??= setInterval(useQuiet, QUIET_CHECK_MS);
  }

  function useQuiet(): void {
    if (asked !== undefined || userSpeaks()) {
      if (pause) pause.quietMs = 0;
      return;
    }
    for (const line of heldNews.splice(0)) play(line);
    if (!pause) {
      clearInterval(quietTimer);
      quietTimer = undefined;
      return;
    }
    pause.quietMs = speechReading() || speaking.size > 0 ? 0 : pause.quietMs + QUIET_CHECK_MS;
    if (pause.quietMs < (pause.invitation === null ? PAUSE_END_MS : INVITATION_MS)) return;
    const { invitation, words, attempt } = pause;
    pause = undefined;
    const callId = crypto.randomUUID();
    if (invitation !== null) {
      play({ type: "say", sessionId: sessionId ?? "", callId, text: invitation, last: true });
      return;
    }
    if (!sessionId) return;
    pauseEnd = { callId, words, attempt };
    voice.askLayeredVoice({ sessionId, callId, text: words, silent: true }).catch(() => {
      if (pauseEnd?.callId !== callId) return;
      pauseEnd = undefined;
      if (disposed && unfinished) keepWords(unfinished);
    });
  }

  function hear(event: LayeredVoiceEvent): void {
    if (event.sessionId !== sessionId) return;
    if (event.type === "ended") {
      opening = undefined;
      sessionId = undefined;
      early = undefined;
      pause = undefined;
      pauseEnd = undefined;
      if (unfinished) keepWords(unfinished);
      unfinished = "";
      if (asked === undefined) return;
      settleReply("answered");
      obsolete.add(asked);
      asked = undefined;
      endVoiceLines(target);
      return;
    }
    if (obsolete.has(event.callId)) return;
    if (event.callId === early?.callId) {
      early.lines.push(event);
      if (event.type === "say" && event.text) early.first ??= prepareVoiceLine(target, event.text, early.language);
      return;
    }
    const waits = heldNews.length > 0 || asked !== undefined || userSpeaks();
    if (event.type !== "say" || event.callId === asked || speaking.has(event.callId) || !waits) {
      answer(event);
      return;
    }
    if (event.onlyInSilence) {
      obsolete.add(event.callId);
      return;
    }
    heldNews.push(event);
    watchQuiet();
  }

  const stopEvents = voice.onLayeredVoiceEvent(hear);

  function forgetLines(unwanted = false): void {
    cut = unwanted ? ALL_HEARD : unreadSpeech();
    if (unwanted) for (const { callId } of heldNews.splice(0)) obsolete.add(callId);
    inDoubt = undefined;
    for (const callId of speaking) obsolete.add(callId);
    speaking.clear();
    if (asked) obsolete.add(asked);
    asked = undefined;
  }

  function forgetPause(): void {
    pause = undefined;
    if (!pauseEnd) return;
    const { callId } = pauseEnd;
    pauseEnd = undefined;
    for (let index = heldNews.length - 1; index >= 0; index -= 1)
      if (heldNews[index]?.callId === callId) heldNews.splice(index, 1);
    if (!speaking.has(callId)) obsolete.add(callId);
  }

  function keepReplyInDoubt(held: HeldReply): void {
    const calls = new Set([...speaking, ...(inDoubt?.calls ?? []), ...(asked ? [asked] : [])]);
    asked = undefined;
    inDoubt = { calls, answered: held.answered, ignored: held.ignored };
  }

  function askEarly(text: string, overReply: boolean): void {
    if (!sessionId || (early && sameWords(early.text, text))) return;
    if (early) obsolete.add(early.callId);
    const own: EarlyAsk = {
      callId: crypto.randomUUID(),
      text,
      language: speechLanguageOf(text, language) ?? language,
      lines: [],
    };
    early = own;
    voice
      .askLayeredVoice({
        sessionId,
        callId: own.callId,
        text,
        early: true,
        overReply,
        ...unheard(unreadSpeech(), heldNews),
      })
      .catch(() => {
        if (early === own) early = undefined;
      });
  }

  function takeEarly(text: string): EarlyAsk {
    const own = early;
    early = undefined;
    if (own && sameWords(own.text, text)) return own;
    if (own) obsolete.add(own.callId);
    return { callId: crypto.randomUUID(), text, language: speechLanguageOf(text, language) ?? language, lines: [] };
  }

  return {
    async start() {
      await session();
    },
    askEarly,
    async ask(words, recording, held) {
      askedToRepeat = false;
      forgetPause();
      if (held) keepReplyInDoubt(held);
      else forgetLines();
      const missed = unreadSpeech();
      const news = [...heldNews];
      returned.clear();
      for (const { callId: held } of news) returned.add(held);
      const { callId: firstCallId, text, lines, first, ...spoken } = takeEarly(words);
      let callId = firstCallId;
      asked = callId;
      lastAsked = text;
      const earlier = unfinished;
      const heardIn = sessionId;
      const whole = [earlier, text].filter(Boolean).join(" ");
      sent = whole;
      unfinished = "";
      language = spoken.language;
      const firstSpoken = lines.find((line) => line.type === "say" && line.text);
      for (const line of lines) answer(line, line === firstSpoken ? first : undefined);
      const send = async (voiceSessionId: string, recordingDraftId: string | undefined): Promise<void> =>
        voice.askLayeredVoice({
          sessionId: voiceSessionId,
          callId,
          text: voiceSessionId === heardIn ? text : whole,
          ...(recordingDraftId ? { recordingDraftId } : {}),
          ...(held ? { overReply: true } : {}),
          ...unheard(missed, news),
        });
      try {
        const recordingDraftId = await recording;
        const openSession = await session();
        for (const line of heldNews) {
          if (news.includes(line)) continue;
          news.push(line);
          returned.add(line.callId);
        }
        if (firstSpoken) dropReturned();
        try {
          await send(openSession, recordingDraftId);
        } catch (error) {
          if (disposed || sessionId === openSession || (asked !== undefined && asked !== callId)) throw error;
          callId = crypto.randomUUID();
          asked = callId;
          await send(await session(), recordingDraftId);
        }
        return true;
      } catch {
        if (!disposed && sessionId === heardIn) unfinished = earlier;
        else if (earlier) keepWords(earlier);
        if (asked === callId) {
          settleReply("answered");
          asked = undefined;
        }
        return false;
      }
    },
    asksUser: () => /[?？؟]/u.test(lastSpoken),
    missedSpeech() {
      if (askedToRepeat || disposed || asked !== undefined || speaking.size > 0 || userSpeaks()) return;
      askedToRepeat = true;
      const text = currentText().t("composer.voice.notUnderstood");
      play({ type: "say", sessionId: sessionId ?? "", callId: crypto.randomUUID(), text, last: true });
    },
    forgetLines,
    dispose() {
      if (disposed) return;
      disposed = true;
      if (unfinished && !pauseEnd) keepWords(unfinished);
      early = undefined;
      pause = undefined;
      clearInterval(quietTimer);
      stopEvents();
      release();
      if (sessionId) void voice.stopLayeredVoice({ sessionId }).catch(() => undefined);
    },
  };
}
