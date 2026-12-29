import {
  isSpeechLanguage,
  SPEECH_LIMITS,
  SPEECH_VOICES,
  type SpeechLanguage,
  type SpeechSpeed,
  type SpeechVoice,
} from "@openbot/contracts/ipc";
import { speechLanguageOf, writtenInNorwegian } from "@openbot/contracts/speech-language";
import { SUPERTONIC_DENOISING_STEPS } from "@openbot/contracts/speech-models";
import { speechTextFromMarkdown } from "@openbot/contracts/speech-text";
import type { MobileTextKey } from "@openbot/i18n/mobile";
import { createSpeechFeed } from "@/features/chat/model/live-conversation";
import { AUTOMATIC_DICTATION_LANGUAGE, useDictationLanguage } from "@/features/settings/model/dictation-language";
import { phoneLanguages } from "@/shared/lib/phone-languages";
import { currentText } from "@/shared/lib/text";
import { ELEVENLABS_SAMPLE_RATE, ElevenLabsError, elevenLabsSpeech } from "./elevenlabs";
import { pcmChunks } from "./pcm-stream";
import { registerPhoneAudioUse, returnPhoneAudioSoon } from "./phone-audio";
import { speechNative } from "./speech-native";
import { supertonicModel, useSupertonicModel } from "./supertonic-model";
import { useVoiceServer, VoiceServerError, voiceServerSpeech } from "./voice-server";
import { type ElevenLabsVoice, readElevenLabsKey, useVoiceSettings } from "./voice-settings";

const SUPERTONIC_THREADS = 4;
const SYNTHESIS_LEAD_CHARACTERS = 320;
const STALLED_PLAYBACK_MS = 30_000;
const OPENING_DENOISING_STEPS = 5;

export type ReplyVoiceFailure =
  | "not-ready"
  | "language"
  | "speech"
  | "invalid-key"
  | "permission"
  | "network"
  | "voice-server";

const REPLY_VOICE_FAILURE_TEXT = {
  "not-ready": "mobile.chat.liveVoice.voiceNotReady",
  language: "mobile.chat.liveVoice.languageUnsupported",
  speech: "mobile.chat.liveVoice.speakFailed",
  "invalid-key": "mobile.chat.liveVoice.elevenLabsKeyInvalid",
  permission: "mobile.chat.liveVoice.elevenLabsPermission",
  network: "mobile.chat.liveVoice.networkNeeded",
  "voice-server": "mobile.chat.liveVoice.voiceServerFailed",
} as const satisfies Record<ReplyVoiceFailure, MobileTextKey>;

export function replyVoiceFailureText(failure: ReplyVoiceFailure, reason: string | null): string {
  const { t } = currentText();
  return reason ? t("mobile.settings.voice.elevenLabs.refused", { reason }) : t(REPLY_VOICE_FAILURE_TEXT[failure]);
}

export type ReplyVoiceChoice =
  | { engine: "supertonic"; supertonicVoice: SpeechVoice }
  | { engine: "elevenlabs"; elevenLabsVoice: ElevenLabsVoice }
  | { engine: "voice-server"; voice: string };

export interface ReplyReading {
  stop: () => void;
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

type Listener = { start: (id: string) => void; done: (id: string) => void; error: (id: string) => void };
const listeners = new Set<Listener>();
if (speechNative) {
  speechNative.addListener("onSpeechStart", ({ id }) => {
    for (const listener of listeners) listener.start(id);
  });
  speechNative.addListener("onSpeechDone", ({ id }) => {
    for (const listener of listeners) listener.done(id);
  });
  speechNative.addListener("onSpeechError", ({ id }) => {
    for (const listener of listeners) listener.error(id);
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
  if (code === "invalid-key" || code === "network") return code;
  return code === "failed" ? "speech" : "permission";
}

let nextReading = 0;
let replaceActive: (() => void) | null = null;

export function replyReadingActive(): boolean {
  return replaceActive !== null;
}
registerPhoneAudioUse(replyReadingActive);

export function stopActiveReading(): void {
  speechNative?.stop();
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
  const { parts } = feed;
  let settledMarkdown = "";
  let lastDone = -1;
  let wake: (() => void) | null = null;
  const streams = new Map<number, { playing: number; ended: boolean }>();
  const idOf = (index: number, chunk = 0) => (chunk === 0 ? `${reading}:${index}` : `${reading}:${index}:${chunk}`);
  const indexOf = (id: string) => {
    const [owner, index] = id.split(":");
    return owner === String(reading) ? Number(index) : -1;
  };
  const partDone = (index: number) => {
    lastDone = index;
    wake?.();
    if (ended || index !== parts.length - 1) return;
    if (complete) end();
    else if (settledMarkdown === markdownSoFar) handlers.onCaughtUp?.();
  };
  const close = (): boolean => {
    if (ended) return false;
    ended = true;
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
      native?.stop();
      handlers.onError(failure, reason);
    } else handlers.onDone();
  };
  const listener: Listener = {
    start: (id) => {
      const index = indexOf(id);
      if (index >= 0 && !ended && id === idOf(index)) handlers.onPart(parts[index] ?? "");
    },
    done: (id) => {
      const index = indexOf(id);
      if (index < 0) return;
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
  };
  const stop = () => {
    if (close()) native?.stop();
  };
  const replace = () => {
    if (close()) handlers.onDone();
  };
  const settings = useVoiceSettings.getState();
  const engine = choice?.engine ?? settings.engine;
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
    return { stop, caughtUp: () => true, update: () => undefined };
  }
  stopActiveReading();
  replaceActive = replace;
  listeners.add(listener);

  async function nextPart(index: number): Promise<string | null> {
    while (!ended && index >= parts.length) {
      if (complete) return null;
      await new Promise<void>((resolve) => {
        wake = resolve;
      });
    }
    return ended ? null : (parts[index] ?? null);
  }

  async function untilLeadIsShort(index: number): Promise<void> {
    const leadIsLong = () => parts.slice(lastDone + 2, index).join("").length >= SYNTHESIS_LEAD_CHARACTERS;
    if (!leadIsLong()) return;
    let stalled = false;
    const timer = setTimeout(() => {
      stalled = true;
      wake?.();
    }, STALLED_PLAYBACK_MS);
    while (!ended && !stalled && leadIsLong()) {
      await new Promise<void>((resolve) => {
        wake = resolve;
      });
    }
    clearTimeout(timer);
  }

  async function playStream(index: number, bytes: AsyncIterable<Uint8Array>, sampleRate: number): Promise<void> {
    const stream = { playing: 0, ended: false };
    streams.set(index, stream);
    let chunk = 0;
    for await (const pcm of pcmChunks(bytes, sampleRate)) {
      if (ended) return;
      stream.playing += 1;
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
      const part = await nextPart(index);
      if (part === null) return;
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
      const part = await nextPart(index);
      if (part === null) return;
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
    for (let index = 0; ; index++) {
      const part = await nextPart(index);
      if (part === null) return;
      const text = index === 0 ? speechTextFromMarkdown(markdownSoFar) : part;
      const detected: SpeechLanguage | null = knownLanguage ?? speechLanguageOf(text, language ?? fallbackLanguage());
      const scandinavian: boolean = detected === "da" || detected === "sv";
      heard = `${heard} ${text}`;
      norwegian ||= scandinavian && writtenInNorwegian(heard);
      language = norwegian && scandinavian ? "da" : (detected ?? (language === "ja" ? "ja" : null));
      if (!language) return end("language");
      await untilLeadIsShort(index);
      if (ended) return;
      const steps = index === 0 && opensEarly ? OPENING_DENOISING_STEPS : SUPERTONIC_DENOISING_STEPS;
      native?.speak(idOf(index), part, language, speaker, steps);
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
      else end(error instanceof VoiceServerError ? "voice-server" : "speech");
    }
  }

  const update = (markdown: string, isComplete: boolean, settled = false) => {
    if (ended || complete) return;
    markdownSoFar = markdown;
    feed.update(markdown, isComplete || settled);
    if (settled) settledMarkdown = markdown;
    complete = isComplete;
    if (complete && lastDone === parts.length - 1) {
      queueMicrotask(() => end());
      return;
    }
    if (!started && parts.length > 0) {
      started = true;
      void play();
    }
    wake?.();
  };
  return { stop, caughtUp: () => lastDone === parts.length - 1, update };
}
