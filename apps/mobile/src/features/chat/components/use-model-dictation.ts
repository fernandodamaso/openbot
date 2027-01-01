import { concatBytes } from "@openbot/contracts/bytes";
import { sourceText } from "@openbot/i18n/source";
import { base64ToBytes } from "@openbot/team-client/base64";
import { referenceFrom } from "@openbot/user-errors";
import { CodedError } from "expo";
import { useCallback, useEffect, useRef, useState } from "react";
import type { AlertButton } from "react-native";
import { useSharedValue, withTiming } from "react-native-reanimated";
import { reportMobileNotification, showFailureAlert } from "@/features/analytics/failure-reports";
import { mobileAnalytics } from "@/features/analytics/mobile-analytics";
import { AUTOMATIC_DICTATION_LANGUAGE, useDictationLanguage } from "@/features/settings/model/dictation-language";
import { ElevenLabsError, scribeToken } from "@/features/voice/model/elevenlabs";
import { GroqError, transcribeWithGroq } from "@/features/voice/model/groq";
import {
  MicrophoneStartTimeout,
  microphoneRefused,
  retryMicrophoneStart,
  withMicrophoneStartLimit,
} from "@/features/voice/model/microphone-start";
import { returnPhoneAudioSoon } from "@/features/voice/model/phone-audio";
import { setRecognizerLanguage } from "@/features/voice/model/recognition-language";
import { type LocalRecognition, loadLocalRecognizer } from "@/features/voice/model/recognition-models";
import { withoutRepeatLoop } from "@/features/voice/model/repeat-loop";
import { type ScribeFailure, ScribeRealtimeSession } from "@/features/voice/model/scribe-realtime";
import { speechNative } from "@/features/voice/model/speech-native";
import { transcribeWithVoiceServer, useVoiceServer, VoiceServerError } from "@/features/voice/model/voice-server";
import { readElevenLabsKey, useVoiceSettings } from "@/features/voice/model/voice-settings";
import { showWatchVoiceNotice, watchAudioActive } from "@/features/voice/model/watch-audio";
import { haptics } from "@/shared/lib/haptics";
import { isIOS } from "@/shared/lib/platform";
import { requestMicrophoneAccess, requestRecognitionAccess, speechRecognition } from "@/shared/lib/speech-recognition";
import { showPermissionSheet } from "@/shared/lib/state-feedback";
import { currentText } from "@/shared/lib/text";
import { useAppForeground } from "@/shared/lib/use-app-foreground";
import {
  applyDictationResult,
  type DictationEnd,
  type DictationNotice,
  type DictationPhase,
  type DictationTranscript,
  dictationDraft,
  dictationFailedNotice,
  dictationLanguageCode,
  dictationNotice,
  emptyDictationTranscript,
  microphoneNotStartedNotice,
  microphoneOffNotice,
  microphoneUnavailableNotice,
  noWordsNotice,
  spokenText,
  withoutSentText,
} from "../model/voice-dictation";
import type { VoiceDictation } from "./use-voice-dictation";

export type ModelRecognition = LocalRecognition | "elevenlabs" | "voice-server" | "groq" | "speech";

const LOCAL_MODEL_THREADS = 4;
const WHISPER_ENGINES: readonly ModelRecognition[] = ["whisper-turbo", "lomasub-open"];
const STOP_TIMEOUT_MS = {
  tinyasr: 8_000,
  parakeet: 8_000,
  "parakeet-unified": 8_000,
  "qwen3-asr": 20_000,
  "whisper-turbo": 30_000,
  "parakeet-ultra": 8_000,
  "zipformer-thai": 8_000,
  "lomasub-open": 15_000,
  "sense-voice": 8_000,
  elevenlabs: 12_000,
  "voice-server": 125_000,
  groq: 65_000,
  speech: 8_000,
} as const;
const MODEL_LOAD_TIMEOUT_MS = 30_000;
const RECORDING_BYTES_PER_MS = 32;
const EARLY_TRANSCRIPTION_QUIET_MS = 250;
const EARLY_TRANSCRIPTIONS_PER_TURN = 3;
const groqKeyNotice: DictationNotice = {
  title: "mobile.chat.dictation.stopped",
  message: "mobile.settings.voice.groq.keyRefused",
};

const SCRIBE_NOTICES: Record<ScribeFailure | ElevenLabsError["code"], DictationNotice> = {
  network: { title: "mobile.chat.dictation.stopped", message: "mobile.chat.liveVoice.networkNeeded" },
  timeout: { title: "mobile.chat.dictation.stopped", message: "mobile.chat.liveVoice.elevenLabsTimeout" },
  "invalid-key": { title: "mobile.chat.dictation.stopped", message: "mobile.chat.liveVoice.elevenLabsKeyInvalid" },
  "missing-transcription-permission": {
    title: "mobile.chat.dictation.stopped",
    message: "mobile.chat.dictation.elevenLabsPermission",
  },
  "missing-voices-permission": {
    title: "mobile.chat.dictation.stopped",
    message: "mobile.chat.liveVoice.elevenLabsPermission",
  },
  "missing-speech-permission": {
    title: "mobile.chat.dictation.stopped",
    message: "mobile.chat.liveVoice.elevenLabsPermission",
  },
  quota: { title: "mobile.chat.dictation.stopped", message: "mobile.chat.dictation.elevenLabsQuota" },
  "rate-limited": { title: "mobile.chat.dictation.stopped", message: "mobile.chat.dictation.elevenLabsBusy" },
  terms: { title: "mobile.chat.dictation.stopped", message: "mobile.chat.dictation.elevenLabsTerms" },
  failed: dictationFailedNotice,
};

const SPEECH_CAPTURE_ERRORS = ["service-not-allowed", "audio-capture", "busy", "network", "not-allowed"] as const;

function speechCaptureNotice(error: string): DictationNotice {
  const code = SPEECH_CAPTURE_ERRORS.find((item) => item === error);
  return (code && dictationNotice(code)) ?? dictationFailedNotice;
}

const modelLoadNotice: DictationNotice = {
  title: "mobile.chat.dictation.unavailable",
  message: "mobile.chat.dictation.modelLoadFailed",
};

interface CaptureSession {
  engine: ModelRecognition;
  base: string;
  transcript: DictationTranscript;
  spoken: string;
  scribe: ScribeRealtimeSession | null;
  recording: Uint8Array[] | null;
  audio: Uint8Array | null;
  spokeAt: number | null;
  early: { spokeAt: number; text: Promise<string> } | null;
  earlyCount: number;
  sentText: string;
  wasSplit: boolean;
  fullSpoken: string;
  abort: AbortController;
  ready: Promise<{ error: unknown } | null>;
  loading: boolean;
  native: boolean;
  heard: boolean;
  listeningAt: number | null;
  stoppingAt: number | null;
  ending: "cancelled" | "permission_denied" | "operation_failed" | null;
  cutShort: boolean;
}

function showSpeechServiceNotice(error: VoiceServerError | GroqError, buttons?: AlertButton[]): void {
  const text = currentText();
  if (watchAudioActive()) {
    showWatchVoiceNotice(text.errorMessage(error, text.t("mobile.chat.dictation.tryAgain")));
    return;
  }
  showFailureAlert(
    error,
    "voice",
    text.t("mobile.chat.dictation.stopped"),
    text.errorMessage(error, text.t("mobile.chat.dictation.tryAgain")),
    buttons,
  );
}

function showTranscriptionFailure(failure: unknown, buttons?: AlertButton[]): void {
  if (failure instanceof VoiceServerError) showSpeechServiceNotice(failure, buttons);
  else if (failure instanceof GroqError && failure.code === "invalid-key")
    showNotice(groqKeyNotice, undefined, buttons);
  else if (failure instanceof GroqError && failure.code === "refused") showSpeechServiceNotice(failure, buttons);
  else showNotice(dictationFailedNotice, failure, buttons);
}

function voiceServerLanguage(): string | null {
  const chosen = useDictationLanguage.getState().value;
  if (chosen === AUTOMATIC_DICTATION_LANGUAGE) return null;
  return dictationLanguageCode(chosen) || null;
}

const SCRIBE_LANGUAGE_CODES: Readonly<Record<string, string>> = { jw: "jv" };

function scribeLanguage(): string | null {
  const language = voiceServerLanguage();
  return language ? (SCRIBE_LANGUAGE_CODES[language] ?? language) : null;
}

export function showNotice(notice: DictationNotice, error?: unknown, buttons?: AlertButton[]): void {
  const { t } = currentText();
  if (watchAudioActive()) {
    showWatchVoiceNotice(t(notice.message));
    return;
  }
  if (notice.openSettings) {
    reportMobileNotification(error, "voice", "alert");
    showPermissionSheet("microphone", t(notice.message));
    return;
  }
  showFailureAlert(error, "voice", t(notice.title), t(notice.message), buttons);
}

export function trackTurn(
  current: Pick<CaptureSession, "heard" | "listeningAt" | "stoppingAt" | "ending">,
  transcription: "cloud" | "local" | undefined,
): void {
  const now = performance.now();
  const failed = current.ending === "permission_denied" || current.ending === "operation_failed";
  mobileAnalytics.track("voice_turn", {
    server_kind: "remote",
    transcription,
    result: failed ? "failed" : current.ending === "cancelled" || !current.heard ? "cancelled" : "succeeded",
    failure_code: !failed
      ? undefined
      : current.ending === "permission_denied"
        ? "permission_denied"
        : "operation_failed",
    audio_duration_seconds:
      current.listeningAt === null ? 0 : ((current.stoppingAt ?? now) - current.listeningAt) / 1_000,
    duration_ms: current.stoppingAt === null ? undefined : now - current.stoppingAt,
  });
}

export const modelCaptureAvailable = (): boolean => speechNative !== null && speechRecognition !== null;

export const speechCaptureAvailable = (): boolean =>
  modelCaptureAvailable() && typeof speechNative?.keepMicrophone === "function";

function captureTranscription(engine: ModelRecognition): "cloud" | "local" | undefined {
  if (engine === "speech") return undefined;
  return engine === "elevenlabs" || engine === "voice-server" || engine === "groq" ? "cloud" : "local";
}

function recordsUntilEnd(engine: ModelRecognition | null): boolean {
  return engine === "voice-server" || engine === "groq";
}

function captureMode(engine: ModelRecognition): "transcribe" | "stream" | "speech" {
  if (engine === "speech") return "speech";
  return engine === "elevenlabs" || engine === "voice-server" || engine === "groq" ? "stream" : "transcribe";
}

async function transcribeSpeech(engine: ModelRecognition, pcm: Uint8Array, signal: AbortSignal): Promise<string> {
  const transcribe = engine === "groq" ? transcribeWithGroq : transcribeWithVoiceServer;
  return withoutRepeatLoop(await transcribe(pcm, voiceServerLanguage(), signal));
}

async function requestCaptureAccess(
  recognizer: NonNullable<typeof speechRecognition>,
  engine: ModelRecognition,
): Promise<boolean> {
  const permission = await (engine === "speech"
    ? requestRecognitionAccess(recognizer)
    : requestMicrophoneAccess(recognizer));
  return permission.granted;
}

let owner: symbol | null = null;

export function modelDictationRunning(): boolean {
  return owner !== null;
}

export function useModelDictation({
  engine,
  enabled,
  onDraft,
  endsOnPause = false,
  background = false,
  retriesFirstStart = false,
  speechLocale,
  readRetryDraft,
}: {
  engine: ModelRecognition | null;
  enabled: boolean;
  onDraft: (text: string, settled?: boolean) => void;
  endsOnPause?: boolean;
  background?: boolean;
  retriesFirstStart?: boolean;
  speechLocale: () => Promise<string>;
  readRetryDraft?: () => string;
}): VoiceDictation {
  const [id] = useState(() => Symbol("model-dictation"));
  const available = engine !== null && modelCaptureAvailable();
  const [phase, setPhase] = useState<DictationPhase>("idle");
  const phaseRef = useRef<DictationPhase>("idle");
  const level = useSharedValue(0);
  const session = useRef<CaptureSession | null>(null);
  const listenedOnce = useRef(false);
  const finished = useRef<((end: DictationEnd) => void)[]>([]);
  const stopTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const onDraftRef = useRef(onDraft);
  const endsOnPauseRef = useRef(endsOnPause);
  const readRetryDraftRef = useRef(readRetryDraft);
  const retryRef = useRef<(kept: CaptureSession, failure: unknown) => void>(() => {});
  const limitStopRef = useRef<(current: CaptureSession) => void>(() => {});
  const finishRef = useRef<() => Promise<DictationEnd>>(() => Promise.resolve("complete"));
  useEffect(() => {
    onDraftRef.current = onDraft;
    endsOnPauseRef.current = endsOnPause;
    readRetryDraftRef.current = readRetryDraft;
  });

  const update = useCallback((next: DictationPhase) => {
    phaseRef.current = next;
    setPhase(next);
  }, []);

  const settle = useCallback(
    (delivered = true) => {
      const current = session.current;
      const complete = delivered && !current?.ending && !current?.cutShort;
      const empty = complete && current !== null && current.listeningAt !== null && !current.spoken.trim();
      const end: DictationEnd = !complete ? "incomplete" : empty ? "empty" : "complete";
      if (current) trackTurn(current, captureTranscription(current.engine));
      if (owner === id) {
        owner = null;
        returnPhoneAudioSoon();
      }
      session.current = null;
      if (stopTimer.current) clearTimeout(stopTimer.current);
      stopTimer.current = null;
      level.set(0);
      update("idle");
      for (const resolve of finished.current.splice(0)) resolve(end);
    },
    [id, level, update],
  );

  const fail = useCallback(
    (current: CaptureSession, notice: DictationNotice, error?: unknown) => {
      if (owner !== id || session.current !== current) return;
      current.ending = "operation_failed";
      speechNative?.cancelCapture();
      current.scribe?.cancel();
      settle();
      showNotice(notice, error);
    },
    [id, settle],
  );

  const showText = useCallback((current: CaptureSession, full: string, settled?: boolean) => {
    current.fullSpoken = full;
    const spoken = withoutSentText(full, current.sentText);
    current.heard ||= spoken.length > 0;
    current.spoken = spoken;
    onDraftRef.current(dictationDraft(current.base, spoken), settled);
  }, []);

  const reportTranscriptionFailure = useCallback((current: CaptureSession, failure: unknown) => {
    if (!current.audio || !readRetryDraftRef.current) {
      showTranscriptionFailure(failure);
      return;
    }
    const { t } = currentText();
    showTranscriptionFailure(failure, [
      { text: t("common.tryAgain"), onPress: () => retryRef.current(current, failure) },
      { text: t("common.close"), style: "cancel" },
    ]);
  }, []);

  const transcribeRecording = useCallback(
    (
      current: CaptureSession,
      audio: Uint8Array,
      onText: (text: string) => void,
      early: Promise<string> | null = null,
    ) => {
      const transcribe = () => transcribeSpeech(current.engine, audio, current.abort.signal);
      void (early ? early.catch(transcribe) : transcribe()).then(
        (text) => {
          if (session.current === current) onText(text);
        },
        (failure: unknown) => {
          if (session.current !== current || current.abort.signal.aborted) return;
          current.ending = "operation_failed";
          settle();
          reportTranscriptionFailure(current, failure);
        },
      );
    },
    [reportTranscriptionFailure, settle],
  );

  const transcribeEarly = useCallback(
    (current: CaptureSession, spokeAt: number) => {
      if (!current.recording || current.early?.spokeAt === spokeAt) return;
      if (current.earlyCount >= EARLY_TRANSCRIPTIONS_PER_TURN) return;
      const pcm = concatBytes(current.recording);
      if (pcm.byteLength === 0) return;
      current.earlyCount += 1;
      const text = transcribeSpeech(current.engine, pcm, current.abort.signal);
      const early = { spokeAt, text };
      current.early = early;
      text.then(
        (heard) => {
          if (session.current === current && current.early === early && phaseRef.current === "listening")
            showText(current, heard, current.spokeAt === spokeAt);
        },
        () => {
          if (current.early === early) current.early = null;
        },
      );
    },
    [showText],
  );

  useEffect(() => {
    const module = speechNative;
    if (!module) return;
    const subscriptions = [
      module.addListener("onCaptureLevel", ({ level: value, speaking }) => {
        const current = session.current;
        if (owner !== id || !current?.native) return;
        level.set(withTiming(Math.min(1, Math.max(0, value)), { duration: 100 }));
        if (!current.recording || !endsOnPauseRef.current || phaseRef.current !== "listening") return;
        const now = performance.now();
        if (speaking) current.spokeAt = now;
        else if (current.spokeAt !== null && now - current.spokeAt >= useVoiceSettings.getState().turnPauseMs)
          void finishRef.current();
        else if (current.spokeAt !== null && now - current.spokeAt >= EARLY_TRANSCRIPTION_QUIET_MS)
          transcribeEarly(current, current.spokeAt);
      }),
      module.addListener("onCaptureAudio", ({ pcm }) => {
        if (owner !== id || !session.current?.native) return;
        session.current.scribe?.append(pcm);
        session.current.recording?.push(base64ToBytes(pcm));
      }),
      module.addListener("onCaptureText", ({ text, final, settled }) => {
        const current = session.current;
        if (
          owner !== id ||
          !current?.native ||
          current.engine === "elevenlabs" ||
          current.engine === "voice-server" ||
          current.engine === "groq"
        )
          return;
        const heard = WHISPER_ENGINES.includes(current.engine) ? withoutRepeatLoop(text) : text;
        if (heard !== text && !final) return;
        current.transcript = applyDictationResult(current.transcript, { isFinal: final, text: heard });
        showText(current, spokenText(current.transcript), current.engine === "speech" ? settled : settled === true);
      }),
      module.addListener("onCaptureEnd", ({ error }) => {
        const current = session.current;
        if (owner !== id || !current?.native) return;
        current.native = false;
        const keepsRecording = Boolean(current.recording?.length && readRetryDraftRef.current);
        if (error === "interrupted" && !keepsRecording) {
          current.scribe?.cancel();
          settle(false);
          return;
        }
        if (error && error !== "interrupted" && phaseRef.current !== "stopping") {
          const notice =
            current.engine === "speech"
              ? speechCaptureNotice(error)
              : error === "permission"
                ? microphoneOffNotice
                : dictationFailedNotice;
          fail(current, notice, { reference: referenceFrom("speech", error) });
          return;
        }
        if (error) current.cutShort = true;
        if (phaseRef.current !== "stopping" && error) {
          current.stoppingAt = performance.now();
          update("stopping");
          limitStopRef.current(current);
        }
        if (current.scribe) void current.scribe.finish().then(() => session.current === current && settle());
        else if (current.recording) {
          const pcm = concatBytes(current.recording);
          const early = current.early?.spokeAt === current.spokeAt ? current.early.text : null;
          current.recording = [];
          if (pcm.byteLength === 0 || (current.wasSplit && current.spokeAt === null)) {
            settle();
            return;
          }
          current.audio = pcm;
          transcribeRecording(
            current,
            pcm,
            (text) => {
              showText(current, text);
              settle();
            },
            early,
          );
        } else
          void current.ready.then((failure) => {
            if (failure) fail(current, modelLoadNotice, failure.error);
            else if (session.current === current) settle();
          });
      }),
    ];
    return () => {
      for (const subscription of subscriptions) subscription.remove();
    };
  }, [fail, id, level, settle, showText, transcribeEarly, transcribeRecording, update]);

  const start = useCallback(
    (base: string): boolean => {
      const module = speechNative;
      const recognizer = speechRecognition;
      if (!module || !recognizer || !engine || owner || phaseRef.current !== "idle") return false;
      owner = id;
      const current: CaptureSession = {
        engine,
        base,
        transcript: emptyDictationTranscript,
        spoken: "",
        scribe: null,
        recording: recordsUntilEnd(engine) ? [] : null,
        audio: null,
        spokeAt: null,
        early: null,
        earlyCount: 0,
        sentText: "",
        wasSplit: false,
        fullSpoken: "",
        abort: new AbortController(),
        ready: Promise.resolve(null),
        loading: false,
        native: false,
        heard: false,
        listeningAt: null,
        stoppingAt: null,
        ending: null,
        cutShort: false,
      };
      session.current = current;
      const startedAt = performance.now();
      update("starting");
      const stillCurrent = () => owner === id && session.current === current && phaseRef.current === "starting";
      void (async () => {
        try {
          const granted = watchAudioActive() || (await requestCaptureAccess(recognizer, engine));
          if (!stillCurrent()) return;
          if (!granted) {
            current.ending = "permission_denied";
            settle();
            showNotice(microphoneOffNotice);
            return;
          }
          let locale: string | undefined;
          if (engine === "speech") locale = await speechLocale();
          else if (engine === "voice-server") {
            if (!useVoiceServer.getState().server?.routes.dictation)
              throw new VoiceServerError("address", sourceText("error.voice.server.routeOff"));
          } else if (engine === "groq") {
            if (!useVoiceSettings.getState().hasGroqKey) throw new GroqError("invalid-key");
          } else if (engine !== "elevenlabs") {
            current.loading = true;
            setRecognizerLanguage(engine, useDictationLanguage.getState().value);
            current.ready = loadLocalRecognizer(engine, LOCAL_MODEL_THREADS)
              .then(
                () => null,
                (error: unknown) => ({ error }),
              )
              .finally(() => {
                current.loading = false;
              });
          } else {
            const key = await readElevenLabsKey();
            if (!key) throw new ElevenLabsError("invalid-key");
            const token = await scribeToken(key, current.abort.signal);
            if (!stillCurrent()) return;
            current.scribe = new ScribeRealtimeSession({
              token,
              language: scribeLanguage(),
              onText: (text) => {
                if (session.current === current) showText(current, text);
              },
              onFailure: (failure) =>
                fail(current, SCRIBE_NOTICES[failure], { reference: referenceFrom("speech", failure) }),
            });
          }
          if (!stillCurrent()) {
            current.scribe?.cancel();
            return;
          }
          const mode = captureMode(engine);
          const startMicrophone = async () => {
            current.native = true;
            try {
              await withMicrophoneStartLimit(
                locale === undefined ? module.startCapture(mode) : module.startCapture(mode, locale),
              );
            } catch (error) {
              current.native = false;
              throw error;
            }
          };
          if (isIOS && retriesFirstStart && !listenedOnce.current)
            await retryMicrophoneStart(startMicrophone, stillCurrent, startedAt);
          else await startMicrophone();
          if (!stillCurrent()) return;
          listenedOnce.current = true;
          current.listeningAt = performance.now();
          update("listening");
          void haptics.impact("light");
          void current.ready.then((failure) => failure && fail(current, modelLoadNotice, failure.error));
        } catch (error) {
          if (session.current !== current) return;
          if (error instanceof MicrophoneStartTimeout) module.cancelCapture();
          current.native = false;
          current.scribe?.cancel();
          current.ending = "operation_failed";
          settle();
          if (error instanceof ElevenLabsError)
            showNotice(SCRIBE_NOTICES[error.code], { reference: referenceFrom("speech", error.code) });
          else if (error instanceof VoiceServerError) showSpeechServiceNotice(error);
          else if (error instanceof GroqError && error.code === "invalid-key") showNotice(groqKeyNotice);
          else if (error instanceof MicrophoneStartTimeout) showNotice(microphoneNotStartedNotice, error);
          else if (error instanceof CodedError && error.code === "ERR_CAPTURE_PERMISSION")
            showNotice(microphoneOffNotice);
          else if (microphoneRefused(error))
            showNotice(
              engine === "speech" && !recognizer.isRecognitionAvailable()
                ? speechCaptureNotice("service-not-allowed")
                : microphoneUnavailableNotice,
              error,
            );
          else showNotice(dictationFailedNotice, error);
        }
      })();
      return true;
    },
    [engine, fail, id, retriesFirstStart, settle, showText, update, speechLocale],
  );

  const cancelNative = useCallback((current: CaptureSession) => {
    current.abort.abort();
    if (current.native) speechNative?.cancelCapture();
    current.native = false;
    current.scribe?.cancel();
  }, []);

  const limitStop = useCallback(
    (current: CaptureSession) => {
      stopTimer.current = setTimeout(
        () => {
          if (owner !== id || session.current !== current) return;
          cancelNative(current);
          settle(false);
          if (current.audio && readRetryDraftRef.current) reportTranscriptionFailure(current, undefined);
        },
        STOP_TIMEOUT_MS[current.engine] + (current.loading ? MODEL_LOAD_TIMEOUT_MS : 0),
      );
    },
    [cancelNative, id, reportTranscriptionFailure, settle],
  );

  retryRef.current = (kept, failure) => {
    const audio = kept.audio;
    if (!audio) return;
    if (owner || phaseRef.current !== "idle") {
      reportTranscriptionFailure(kept, failure);
      return;
    }
    owner = id;
    const now = performance.now();
    const current: CaptureSession = {
      ...kept,
      abort: new AbortController(),
      heard: false,
      listeningAt: now - audio.byteLength / RECORDING_BYTES_PER_MS,
      stoppingAt: now,
      ending: null,
    };
    session.current = current;
    update("stopping");
    limitStop(current);
    transcribeRecording(current, audio, (text) => {
      current.base = readRetryDraftRef.current?.() ?? current.base;
      showText(current, text);
      settle();
      if (!text.trim()) showNotice(noWordsNotice);
    });
  };

  const split = useCallback((): boolean => {
    const current = session.current;
    if (owner !== id || !current?.native || phaseRef.current !== "listening") return false;
    current.wasSplit = true;
    if (current.engine === "elevenlabs" || current.engine === "speech") current.sentText = current.fullSpoken;
    else if (current.recording) {
      current.recording = [];
      current.early = null;
      current.earlyCount = 0;
      current.spokeAt = null;
    } else {
      if (!speechNative?.splitCapture) return false;
      speechNative.splitCapture();
      current.transcript = emptyDictationTranscript;
    }
    return true;
  }, [id]);

  const finish = useCallback(
    (quiet = false): Promise<DictationEnd> => {
      const current = session.current;
      if (owner !== id || !current) return Promise.resolve("complete");
      if (phaseRef.current === "starting") {
        cancelNative(current);
        settle();
        return Promise.resolve("incomplete");
      }
      return new Promise((resolve) => {
        finished.current.push(resolve);
        if (phaseRef.current === "stopping") return;
        current.stoppingAt = performance.now();
        update("stopping");
        if (!quiet) void haptics.selection();
        speechNative?.finishCapture();
        limitStop(current);
      });
    },
    [cancelNative, id, limitStop, settle, update],
  );

  finishRef.current = finish;
  limitStopRef.current = limitStop;

  const cancel = useCallback(
    (quiet = false) => {
      const current = session.current;
      if (owner !== id || !current) return;
      current.ending = "cancelled";
      cancelNative(current);
      onDraftRef.current(current.base);
      if (!quiet) void haptics.selection();
      settle();
    },
    [cancelNative, id, settle],
  );

  const foreground = useAppForeground() || background;
  useEffect(() => {
    if (owner !== id) return;
    if (!enabled || (!foreground && phaseRef.current !== "starting")) void finish();
  }, [enabled, foreground, finish, id]);

  useEffect(
    () => () => {
      for (const resolve of finished.current.splice(0)) resolve("incomplete");
      if (owner !== id) return;
      if (session.current) cancelNative(session.current);
      owner = null;
      returnPhoneAudioSoon();
      if (stopTimer.current) clearTimeout(stopTimer.current);
    },
    [cancelNative, id],
  );

  return { available, capture: true, liveText: !recordsUntilEnd(engine), phase, level, start, split, finish, cancel };
}
