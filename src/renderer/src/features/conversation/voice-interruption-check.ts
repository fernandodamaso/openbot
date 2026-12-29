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

function atNormalLevel(samples: Float32Array): Float32Array {
  const peak = samples.reduce((highest, sample) => Math.max(highest, Math.abs(sample)), NORMAL_PEAK / MAXIMUM_GAIN);
  return samples.map((sample) => (sample * NORMAL_PEAK) / peak);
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
  let askedAt = Number.NEGATIVE_INFINITY;
  let checking = false;
  let quietSpeechAskedAt = Number.NEGATIVE_INFINITY;
  let checkingQuietSpeech = false;

  async function ask(): Promise<boolean> {
    askedAt = performance.now();
    analyser.getFloatTimeDomainData(samples);
    return hasSpeech(encodePcm16(atNormalLevel(samples)));
  }

  async function askQuietSpeech(): Promise<boolean> {
    quietSpeechAskedAt = performance.now();
    const quietSpeechSamples = new Float32Array(QUIET_SPEECH_WINDOW_SAMPLES);
    quietSpeechAnalyser.getFloatTimeDomainData(quietSpeechSamples);
    return hasSpeech(encodePcm16(atNormalLevel(quietSpeechSamples)));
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
      if (performance.now() - askedAt >= WARM_INTERVAL_MS) void ask().catch(() => undefined);
    },
    check(onSpeech) {
      if (checking || performance.now() - askedAt < CHECK_INTERVAL_MS) return;
      checking = true;
      void answerWithin(ask(), ANSWER_LIMIT_MS, true).then((speech) => {
        checking = false;
        if (speech) onSpeech();
      });
    },
    checking: () => checking,
    checkQuietSpeech(recordingStartedAt, onAnswer) {
      const checkedUntil = Math.max(quietSpeechAskedAt, recordingStartedAt);
      if (checkingQuietSpeech || performance.now() - checkedUntil < QUIET_SPEECH_INTERVAL_MS) return;
      checkingQuietSpeech = true;
      void answerWithin(askQuietSpeech(), QUIET_SPEECH_ANSWER_LIMIT_MS, false).then((speech) => {
        checkingQuietSpeech = false;
        onAnswer(speech);
      });
    },
    close() {
      void openContext.close();
    },
  };
}
