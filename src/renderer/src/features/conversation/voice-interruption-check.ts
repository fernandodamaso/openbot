import { VOICE_AUDIO_LIMITS } from "@openbot/contracts/ipc";
import { encodePcm16 } from "@openbot/ui/voice-recording";

const CHECK_INTERVAL_MS = 160;
const ANSWER_LIMIT_MS = 400;
const WARM_INTERVAL_MS = 30_000;
const WINDOW_SAMPLES = 16_384;
const NORMAL_PEAK = 0.5;
const MAXIMUM_GAIN = 20;

export interface InterruptionCheck {
  keepWarm: () => void;
  check: (onSpeech: () => void) => void;
  checking: () => boolean;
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
  try {
    context = new AudioContext({ sampleRate: VOICE_AUDIO_LIMITS.sampleRate });
    analyser = context.createAnalyser();
    analyser.fftSize = WINDOW_SAMPLES;
    context.createMediaStreamSource(stream).connect(analyser);
  } catch {
    void context?.close();
    return undefined;
  }
  const openContext = context;
  const samples = new Float32Array(WINDOW_SAMPLES);
  let askedAt = Number.NEGATIVE_INFINITY;
  let checking = false;

  function ask(): Promise<boolean> {
    askedAt = performance.now();
    analyser.getFloatTimeDomainData(samples);
    return hasSpeech(encodePcm16(atNormalLevel(samples)));
  }

  async function speechUnlessRefused(): Promise<boolean> {
    let limit: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        ask(),
        new Promise<boolean>((resolve) => {
          limit = setTimeout(() => resolve(true), ANSWER_LIMIT_MS);
        }),
      ]);
    } catch {
      return true;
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
      void speechUnlessRefused().then((speech) => {
        checking = false;
        if (speech) onSpeech();
      });
    },
    checking: () => checking,
    close() {
      void openContext.close();
    },
  };
}
