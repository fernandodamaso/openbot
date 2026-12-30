import {
  isSpeechLanguage,
  SPEECH_LIMITS,
  SPEECH_SPEEDS,
  SPEECH_VOICES,
  type SpeechLanguage,
  type SpeechSpeed,
  type SpeechVoice,
} from "@openbot/contracts/ipc";
import { speechLanguageOf, writtenInNorwegian } from "@openbot/contracts/speech-language";
import { SUPERTONIC_DENOISING_STEPS } from "@openbot/contracts/speech-models";
import { speechTextFromMarkdown } from "@openbot/contracts/speech-text";
import type { MobileTextKey } from "@openbot/i18n/mobile";
import { createSpeechFeed, soundsFinished } from "@/features/chat/model/live-conversation";
import { AUTOMATIC_DICTATION_LANGUAGE, useDictationLanguage } from "@/features/settings/model/dictation-language";
import { supportLog, supportLogValue } from "@/features/support/model/support-log";
import { phoneLanguages } from "@/shared/lib/phone-languages";
import { currentText } from "@/shared/lib/text";
import { ELEVENLABS_SAMPLE_RATE, ElevenLabsError, elevenLabsSpeech } from "./elevenlabs";
import { pcmChunks } from "./pcm-stream";
import { registerPhoneAudioUse, returnPhoneAudioSoon } from "./phone-audio";
import { speechNative } from "./speech-native";
import { createSpeechPace, nextSpeechStep } from "./speech-pace";
import { supertonicModel, useSupertonicModel } from "./supertonic-model";
import { useVoiceServer, VoiceServerError, voiceServerSpeech } from "./voice-server";
import { type ElevenLabsVoice, readElevenLabsKey, useVoiceSettings } from "./voice-settings";
import { watchAudioActive } from "./watch-audio";

const SUPERTONIC_THREADS = 4;
const SYNTHESIS_LEAD_CHARACTERS = 320;
const STALLED_PLAYBACK_MS = 30_000;
const FAST_DENOISING_STEPS = 5;
const SPEAKER_START_LIMIT_MS = 10_000;
const SYNTHESIS_START_LIMIT_MS = 60_000;
const SLOWEST_SPEED = Math.min(...SPEECH_SPEEDS);
const SLOWEST_CHARACTERS_PER_SECOND = 4;
const PCM_BYTES_PER_SAMPLE = 2;

export type ReplyVoiceFailure =
  | "not-ready"
  | "language"
  | "speech"
  | "speaker"
  | "invalid-key"
  | "permission"
  | "network"
  | "timeout"
  | "voice-server";

const REPLY_VOICE_FAILURE_TEXT = {
  "not-ready": "mobile.chat.liveVoice.voiceNotReady",
  language: "mobile.chat.liveVoice.languageUnsupported",
  speech: "mobile.chat.liveVoice.speakFailed",
  speaker: "mobile.chat.liveVoice.speakerDidNotStart",
  "invalid-key": "mobile.chat.liveVoice.elevenLabsKeyInvalid",
  permission: "mobile.chat.liveVoice.elevenLabsPermission",
  network: "mobile.chat.liveVoice.networkNeeded",
  timeout: "mobile.chat.liveVoice.elevenLabsTimeout",
  "voice-server": "mobile.chat.liveVoice.voiceServerFailed",
} as const satisfies Record<ReplyVoiceFailure, MobileTextKey>;

export function replyVoiceFailureText(failure: ReplyVoiceFailure, reason: string | null): string {
  const { t, errorMessage } = currentText();
  const text = t(REPLY_VOICE_FAILURE_TEXT[failure]);
  if (!reason) return text;
  if (failure !== "voice-server") return t("mobile.settings.voice.elevenLabs.refused", { reason });
  const cause = errorMessage(reason, text);
  return cause === text ? text : `${cause}\n${text}`;
}

export type ReplyVoiceChoice =
  | { engine: "supertonic"; supertonicVoice: SpeechVoice }
  | { engine: "elevenlabs"; elevenLabsVoice: ElevenLabsVoice }
  | { engine: "voice-server"; voice: string };

export interface ReplyReading {
  stop: () => void;
  pause: () => void;
  caughtUp: () => boolean;
  update: (markdown: string, complete: boolean, settled?: boolean) => void;
}

type ReplyHandlers = {
  onPart: (text: string) => void;
  onPartDone?: () => void;
  onCaughtUp?: () => void;
  onDone: () => void;
  onError: (failure: ReplyVoiceFailure, reason: string | null) => void;
};

export function replyVoiceReady(engine = useVoiceSettings.getState().engine): boolean {
  if (!speechNative) return false;
  const settings = useVoiceSettings.getState();
  if (engine === "elevenlabs") return settings.hasElevenLabsKey && settings.elevenLabsVoice !== null;
  if (engine === "voice-server") return useVoiceServer.getState().server?.routes.speech === true;
  return useSupertonicModel.getState().phase === "ready";
}

export function prepareReplyVoice(): void {
  const { engine } = useVoiceSettings.getState();
  if (engine === "elevenlabs") {
    void readElevenLabsKey().catch(() => undefined);
    return;
  }
  const directory = engine === "supertonic" ? supertonicModel.uri() : null;
  if (directory) void speechNative?.load(directory, SUPERTONIC_THREADS).catch(() => undefined);
}

function fallbackLanguage(): SpeechLanguage {
  const chosen = useDictationLanguage.getState().value;
  const candidates = chosen === AUTOMATIC_DICTATION_LANGUAGE ? phoneLanguages() : [chosen];
  for (const locale of candidates) {
    const language = locale.split(/[-_]/)[0]?.toLowerCase();
    if (isSpeechLanguage(language)) return language;
  }
  return "en";
}

type Listener = {
  ready: (id: string, seconds: number) => void;
  start: (id: string) => void;
  done: (id: string) => void;
  error: (id: string) => void;
  interrupted: () => void;
};
const listeners = new Set<Listener>();
let unheardReading: number | null = null;

function stopSound(): void {
  unheardReading = null;
  try {
    speechNative?.stop();
  } catch (error) {
    supportLog.add("warn", "app", `Voice: the sound did not stop (${supportLogValue(error)})`);
  }
}

function stopsLateSound(id: string): boolean {
  if (unheardReading === null || !id.startsWith(`${unheardReading}:`)) return false;
  stopSound();
  return true;
}

if (speechNative) {
  speechNative.addListener("onSpeechReady", ({ id, seconds }) => {
    for (const listener of listeners) listener.ready(id, seconds);
  });
  speechNative.addListener("onSpeechStart", ({ id }) => {
    if (stopsLateSound(id)) return;
    for (const listener of listeners) listener.start(id);
  });
  speechNative.addListener("onSpeechDone", ({ id }) => {
    if (stopsLateSound(id)) return;
    for (const listener of listeners) listener.done(id);
  });
  speechNative.addListener("onSpeechError", ({ id }) => {
    for (const listener of listeners) listener.error(id);
  });
  speechNative.addListener("onInterruption", () => {
    for (const listener of listeners) listener.interrupted();
  });
}

export const canChangeReplySpeed = speechNative !== null;

let nativeSpeed: SpeechSpeed = 1;
function applySpeed({ speed }: { speed: SpeechSpeed }): void {
  if (speed === nativeSpeed) return;
  nativeSpeed = speed;
  speechNative?.setSpeed(speed);
}
applySpeed(useVoiceSettings.getState());
useVoiceSettings.subscribe(applySpeed);

function elevenLabsFailure(code: ElevenLabsError["code"]): ReplyVoiceFailure {
  if (code === "invalid-key" || code === "network" || code === "timeout") return code;
  return code === "failed" ? "speech" : "permission";
}

let nextReading = 0;
let replaceActive: (() => void) | null = null;

export function replyReadingActive(): boolean {
  return replaceActive !== null;
}
registerPhoneAudioUse(replyReadingActive);

export function stopActiveReading(): void {
  stopSound();
  replaceActive?.();
}

export function readReply(
  markdown: string,
  handlers: ReplyHandlers,
  choice?: ReplyVoiceChoice,
  knownLanguage?: SpeechLanguage,
): ReplyReading {
  const reading = streamReply(handlers, choice, knownLanguage);
  reading.update(markdown, true);
  return reading;
}

export function streamReply(
  handlers: ReplyHandlers,
  choice?: ReplyVoiceChoice,
  knownLanguage?: SpeechLanguage,
  opensEarly = false,
): ReplyReading {
  const native = speechNative;
  const reading = ++nextReading;
  const abort = new AbortController();
  let ended = false;
  let started = false;
  let complete = false;
  let markdownSoFar = "";
  const feed = createSpeechFeed(SPEECH_LIMITS.maximumTextLength, opensEarly);
  const parts: string[] = [];
  const lengths = new Map<number, number>();
  let settledMarkdown = "";
  let lastDone = -1;
  let lastReady = -1;
  let wake: (() => void) | null = null;
  const streams = new Map<number, { playing: number; ended: boolean }>();
  let soundQueued = false;
  let firstSoundSeconds = 0;
  let speakerTimer: ReturnType<typeof setTimeout> | null = null;
  const forgetSpeakerLimit = () => {
    if (speakerTimer) clearTimeout(speakerTimer);
    speakerTimer = null;
  };
  const limitSpeaker = (limitMs: number) => {
    forgetSpeakerLimit();
    speakerTimer = setTimeout(() => {
      supportLog.add("warn", "app", `Voice: no sound from the speaker in ${Math.round(limitMs)} ms`);
      end("speaker");
    }, limitMs);
  };
  const expectSound = (seconds: number, limitMs: number) => {
    if (soundQueued) return;
    soundQueued = true;
    firstSoundSeconds = seconds;
    limitSpeaker(limitMs);
  };
  const idOf = (index: number, chunk = 0) => (chunk === 0 ? `${reading}:${index}` : `${reading}:${index}:${chunk}`);
  const indexOf = (id: string) => {
    const [owner, index] = id.split(":");
    return owner === String(reading) ? Number(index) : -1;
  };
  const partDone = (index: number) => {
    lastDone = index;
    wake?.();
    if (ended || index !== parts.length - 1 || feed.available) return;
    if (complete) end();
    else if (settledMarkdown === markdownSoFar) handlers.onCaughtUp?.();
  };
  const close = (): boolean => {
    if (ended) return false;
    ended = true;
    forgetSpeakerLimit();
    if (replaceActive === replace) {
      replaceActive = null;
      returnPhoneAudioSoon();
    }
    listeners.delete(listener);
    abort.abort();
    wake?.();
    return true;
  };
  const end = (failure?: ReplyVoiceFailure, reason: string | null = null) => {
    if (!close()) return;
    if (failure) {
      if (failure === "speaker") unheardReading = reading;
      else stopSound();
      handlers.onError(failure, reason);
    } else handlers.onDone();
  };
  const listener: Listener = {
    ready: (id, seconds) => {
      const index = indexOf(id);
      if (index < 0 || ended) return;
      lastReady = index;
      lengths.set(index, seconds / nativeSpeed);
      pace.made();
      pace.queue(seconds / nativeSpeed);
      wake?.();
    },
    start: (id) => {
      const index = indexOf(id);
      if (index < 0) return;
      if (speakerTimer) limitSpeaker(SPEAKER_START_LIMIT_MS + (firstSoundSeconds / SLOWEST_SPEED) * 1_000);
      if (ended || id !== idOf(index)) return;
      if (lengths.has(index)) {
        pace.plays([...lengths].reduce((total, [part, seconds]) => (part < index ? total : total + seconds), 0));
      }
      handlers.onPart(parts[index] ?? "");
    },
    done: (id) => {
      const index = indexOf(id);
      if (index < 0) return;
      forgetSpeakerLimit();
      handlers.onPartDone?.();
      const stream = streams.get(index);
      if (stream) {
        stream.playing -= 1;
        if (stream.playing > 0 || !stream.ended) return;
      }
      partDone(index);
    },
    error: (id) => {
      if (indexOf(id) >= 0) end("speech");
    },
    interrupted: forgetSpeakerLimit,
  };
  const stop = () => {
    if (close()) stopSound();
  };
  const pause = () => {
    forgetSpeakerLimit();
    native?.pausePlayback();
  };
  const replace = () => {
    if (close()) handlers.onDone();
  };
  const settings = useVoiceSettings.getState();
  const engine = choice?.engine ?? settings.engine;
  const pace = createSpeechPace(engine, watchAudioActive());
  const elevenLabsVoice = choice?.engine === "elevenlabs" ? choice.elevenLabsVoice : settings.elevenLabsVoice;
  const elevenLabsModel = settings.elevenLabsModel;
  const supertonicVoice = choice?.engine === "supertonic" ? choice.supertonicVoice : settings.supertonicVoice;
  const serverVoice = choice?.engine === "voice-server" ? choice.voice : undefined;
  const ready =
    engine === "elevenlabs"
      ? settings.hasElevenLabsKey && elevenLabsVoice !== null
      : replyVoiceReady(engine === "voice-server" ? "voice-server" : "supertonic");
  if (!native || !ready) {
    queueMicrotask(() => end("not-ready"));
    return { stop, pause, caughtUp: () => true, update: () => undefined };
  }
  stopActiveReading();
  replaceActive = replace;
  listeners.add(listener);

  function woken(waitSeconds: number | null = null): Promise<void> {
    return new Promise<void>((resolve) => {
      const timer = waitSeconds === null ? null : setTimeout(resolve, waitSeconds * 1_000);
      wake = () => {
        if (timer) clearTimeout(timer);
        resolve();
      };
    });
  }

  async function nextPart(): Promise<string | null> {
    while (!ended) {
      const step = nextSpeechStep(feed, pace, complete);
      if (step === "end") return null;
      if ("part" in step) {
        parts.push(step.part);
        return step.part;
      }
      await woken(step.waitSeconds);
    }
    return null;
  }

  async function untilReady(index: number): Promise<void> {
    while (!ended && lastReady < index && lastDone < index) await woken();
  }

  async function untilLeadIsShort(index: number): Promise<void> {
    const leadIsLong = () => parts.slice(lastDone + 2, index).join("").length >= SYNTHESIS_LEAD_CHARACTERS;
    if (!leadIsLong()) return;
    let stalled = false;
    const timer = setTimeout(() => {
      stalled = true;
      wake?.();
    }, STALLED_PLAYBACK_MS);
    while (!ended && !stalled && leadIsLong()) await woken();
    clearTimeout(timer);
  }

  async function playStream(index: number, bytes: AsyncIterable<Uint8Array>, sampleRate: number): Promise<void> {
    const stream = { playing: 0, ended: false };
    streams.set(index, stream);
    let chunk = 0;
    for await (const pcm of pcmChunks(bytes, sampleRate)) {
      if (ended) return;
      if (chunk === 0) pace.made();
      pace.queue(pcm.byteLength / PCM_BYTES_PER_SAMPLE / sampleRate / nativeSpeed);
      stream.playing += 1;
      expectSound(pcm.byteLength / PCM_BYTES_PER_SAMPLE / sampleRate, SPEAKER_START_LIMIT_MS);
      native?.playPcm(idOf(index, chunk), pcm, sampleRate);
      chunk += 1;
    }
    stream.ended = true;
    if (!ended && stream.playing === 0) partDone(index);
  }

  async function playElevenLabs(): Promise<void> {
    const key = await readElevenLabsKey();
    const voice = elevenLabsVoice;
    if (!key || !voice) return end("not-ready");
    for (let index = 0; ; index++) {
      const part = await nextPart();
      if (part === null) return;
      pace.ask(part.length, false);
      await playStream(
        index,
        elevenLabsSpeech(key, voice.id, elevenLabsModel, part, abort.signal),
        ELEVENLABS_SAMPLE_RATE,
      );
      if (ended) return;
    }
  }

  async function playVoiceServer(): Promise<void> {
    for (let index = 0; ; index++) {
      const part = await nextPart();
      if (part === null) return;
      pace.ask(part.length, false);
      const audio = await voiceServerSpeech(part, abort.signal, serverVoice);
      if (ended) return;
      await playStream(index, audio.bytes, audio.sampleRate);
      if (ended) return;
    }
  }

  async function playSupertonic(): Promise<void> {
    const directory = supertonicModel.uri();
    if (!directory) return end("not-ready");
    await native?.load(directory, SUPERTONIC_THREADS);
    const speaker = SPEECH_VOICES.indexOf(supertonicVoice);
    let language: SpeechLanguage | null = null;
    let norwegian = false;
    let heard = "";
    let sentence = "";
    for (let index = 0; ; index++) {
      const part = await nextPart();
      if (part === null) return;
      sentence = sentence && !soundsFinished(sentence) ? `${sentence} ${part}` : part;
      const text = index === 0 ? speechTextFromMarkdown(markdownSoFar) : sentence;
      const detected: SpeechLanguage | null = knownLanguage ?? speechLanguageOf(text, language ?? fallbackLanguage());
      const scandinavian: boolean = detected === "da" || detected === "sv";
      heard = `${heard} ${index === 0 ? text : part}`;
      norwegian ||= scandinavian && writtenInNorwegian(heard);
      language = norwegian && scandinavian ? "da" : (detected ?? (language === "ja" ? "ja" : null));
      if (!language) return end("language");
      await untilLeadIsShort(index);
      if (ended) return;
      const fast = index === 0 ? opensEarly : pace.isTight(part.length);
      pace.ask(part.length, fast);
      expectSound(part.length / SLOWEST_CHARACTERS_PER_SECOND, SYNTHESIS_START_LIMIT_MS);
      native?.speak(idOf(index), part, language, speaker, fast ? FAST_DENOISING_STEPS : SUPERTONIC_DENOISING_STEPS);
      await untilReady(index);
    }
  }

  async function play(): Promise<void> {
    try {
      await (engine === "elevenlabs"
        ? playElevenLabs()
        : engine === "voice-server"
          ? playVoiceServer()
          : playSupertonic());
    } catch (error) {
      if (ended) return;
      if (error instanceof ElevenLabsError) end(elevenLabsFailure(error.code), error.reason);
      else if (error instanceof VoiceServerError) end("voice-server", error.message);
      else end("speech");
    }
  }

  const update = (markdown: string, isComplete: boolean, settled = false) => {
    if (ended || complete) return;
    markdownSoFar = markdown;
    feed.update(markdown, isComplete || settled);
    if (settled) settledMarkdown = markdown;
    complete = isComplete;
    if (complete && lastDone === parts.length - 1 && !feed.available) {
      queueMicrotask(() => end());
      return;
    }
    if (!started && feed.available) {
      started = true;
      void play();
    }
    wake?.();
  };
  return { stop, pause, caughtUp: () => lastDone === parts.length - 1 && !feed.available, update };
}
