import { VOICE_AUDIO_LIMITS } from "@openbot/contracts/ipc";
import { encodePcm16 } from "@openbot/ui/voice-recording";

const CHECK_INTERVAL_MS = 160;
const ANSWER_LIMIT_MS = 400;
const WARM_INTERVAL_MS = 30_000;
const WINDOW_SAMPLES = 16_384;
const QUIET_SPEECH_WINDOW_SAMPLES = 32_768;
const QUIET_SPEECH_INTERVAL_MS = 1_920;
const QUIET_SPEECH_ANSWER_LIMIT_MS = 1_500;
const NORMAL_PEAK = 0.5;
const MAXIMUM_GAIN = 20;

export interface InterruptionCheck {
  keepWarm: () => void;
  check: (onSpeech: () => void) => void;
  checking: () => boolean;
  checkQuietSpeech: (recordingStartedAt: number, onAnswer: (speech: boolean) => void) => void;
  close: () => void;
}

export function normalizeInto(samples: Float32Array, target: Float32Array): Float32Array {
  let peak = NORMAL_PEAK / MAXIMUM_GAIN;
  for (let index = 0; index < samples.length; index += 1) {
    const abs = Math.abs(samples[index] ?? 0);
    if (abs > peak) peak = abs;
  }
  const scale = NORMAL_PEAK / peak;
  for (let index = 0; index < samples.length; index += 1) target[index] = (samples[index] ?? 0) * scale;
  return target;
}

export function createInterruptionCheck(
  stream: MediaStream,
  hasSpeech: (pcm: Uint8Array) => Promise<boolean>,
): InterruptionCheck | undefined {
  let context: AudioContext | undefined;
  let analyser: AnalyserNode;
  let quietSpeechAnalyser: AnalyserNode;
  try {
    context = new AudioContext({ sampleRate: VOICE_AUDIO_LIMITS.sampleRate });
    analyser = context.createAnalyser();
    analyser.fftSize = WINDOW_SAMPLES;
    quietSpeechAnalyser = context.createAnalyser();
    quietSpeechAnalyser.fftSize = QUIET_SPEECH_WINDOW_SAMPLES;
    const source = context.createMediaStreamSource(stream);
    source.connect(analyser);
    source.connect(quietSpeechAnalyser);
  } catch {
    void context?.close();
    return undefined;
  }
  const openContext = context;
  const samples = new Float32Array(WINDOW_SAMPLES);
  const normalized = new Float32Array(WINDOW_SAMPLES);
  const quietSpeechSamples = new Float32Array(QUIET_SPEECH_WINDOW_SAMPLES);
  const quietNormalized = new Float32Array(QUIET_SPEECH_WINDOW_SAMPLES);
  let askedAt = Number.NEGATIVE_INFINITY;
  let warmedAt = Number.NEGATIVE_INFINITY;
  let checking = false;
  let quietSpeechAskedAt = Number.NEGATIVE_INFINITY;
  let checkingQuietSpeech = false;
  let inFlightCheck: Promise<boolean> | null = null;
  let inFlightQuiet: Promise<boolean> | null = null;
  let inFlightWarm: Promise<boolean> | null = null;

  function ask(): Promise<boolean> {
    askedAt = performance.now();
    analyser.getFloatTimeDomainData(samples);
    const request = hasSpeech(encodePcm16(normalizeInto(samples, normalized)));
    inFlightCheck = request;
    void request
      .catch(() => false)
      .finally(() => {
        if (inFlightCheck === request) inFlightCheck = null;
      });
    return request;
  }

  function askWarm(): Promise<boolean> {
    warmedAt = performance.now();
    analyser.getFloatTimeDomainData(samples);
    const request = hasSpeech(encodePcm16(normalizeInto(samples, normalized)));
    inFlightWarm = request;
    void request
      .catch(() => false)
      .finally(() => {
        if (inFlightWarm === request) inFlightWarm = null;
      });
    return request;
  }

  function askQuietSpeech(): Promise<boolean> {
    quietSpeechAskedAt = performance.now();
    quietSpeechAnalyser.getFloatTimeDomainData(quietSpeechSamples);
    const request = hasSpeech(encodePcm16(normalizeInto(quietSpeechSamples, quietNormalized)));
    inFlightQuiet = request;
    void request
      .catch(() => false)
      .finally(() => {
        if (inFlightQuiet === request) inFlightQuiet = null;
      });
    return request;
  }

  async function answerWithin(asked: Promise<boolean>, limitMs: number, otherwise: boolean): Promise<boolean> {
    let limit: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        asked,
        new Promise<boolean>((resolve) => {
          limit = setTimeout(() => resolve(otherwise), limitMs);
        }),
      ]);
    } catch {
      return otherwise;
    } finally {
      clearTimeout(limit);
    }
  }

  return {
    keepWarm() {
      if (
        inFlightWarm ||
        inFlightCheck ||
        inFlightQuiet ||
        performance.now() - Math.max(askedAt, warmedAt) < WARM_INTERVAL_MS
      )
        return;
      void askWarm().catch(() => undefined);
    },
    check(onSpeech) {
      if (checking || performance.now() - askedAt < CHECK_INTERVAL_MS) return;
      checking = true;
      const pending = inFlightCheck ?? ask();
      if (pending === inFlightCheck) askedAt = performance.now();
      void answerWithin(pending, ANSWER_LIMIT_MS, true).then((speech) => {
        checking = false;
        if (speech) onSpeech();
      });
    },
    checking: () => checking,
    checkQuietSpeech(recordingStartedAt, onAnswer) {
      const checkedUntil = Math.max(quietSpeechAskedAt, recordingStartedAt);
      if (checkingQuietSpeech || performance.now() - checkedUntil < QUIET_SPEECH_INTERVAL_MS) return;
      checkingQuietSpeech = true;
      const pending = inFlightQuiet ?? askQuietSpeech();
      if (pending === inFlightQuiet) quietSpeechAskedAt = performance.now();
      void answerWithin(pending, QUIET_SPEECH_ANSWER_LIMIT_MS, false).then((speech) => {
        checkingQuietSpeech = false;
        onAnswer(speech);
      });
    },
    close() {
      void openContext.close();
    },
  };
}
