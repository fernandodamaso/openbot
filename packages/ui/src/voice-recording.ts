import { VOICE_AUDIO_LIMITS } from "@openbot/contracts/ipc";
import { encodeVoiceServerWav } from "@openbot/contracts/voice-server";

export function appendVoiceTranscript(draft: string, transcript: string): string {
  const text = transcript.trim();
  if (!text) return draft;
  if (!draft || /\s$/u.test(draft)) return `${draft}${text}`;
  return `${draft} ${text}`;
}

export async function recordingToWav(recording: Blob): Promise<Uint8Array> {
  return samplesToWav(await recordingToSamples(recording));
}

export function samplesToWav(samples: Float32Array): Uint8Array {
  return encodeVoiceServerWav(encodePcm16(samples), VOICE_AUDIO_LIMITS.sampleRate);
}

const SPOKEN_FRAME_SAMPLES = VOICE_AUDIO_LIMITS.sampleRate / 50;
const SPOKEN_FRAME_SHARE = 0.05;
const SPOKEN_MARGIN_FRAMES = 15;

export function withoutOuterSilence(samples: Float32Array): Float32Array {
  const levels: number[] = [];
  for (let start = 0; start < samples.length; start += SPOKEN_FRAME_SAMPLES) {
    const frame = samples.subarray(start, start + SPOKEN_FRAME_SAMPLES);
    let sum = 0;
    for (const sample of frame) sum += sample * sample;
    levels.push(Math.sqrt(sum / frame.length));
  }
  const spoken = levels.reduce((loudest, level) => Math.max(loudest, level), 0) * SPOKEN_FRAME_SHARE;
  const first = levels.findIndex((level) => level >= spoken);
  const last = levels.findLastIndex((level) => level >= spoken);
  return samples.subarray(
    Math.max(0, first - SPOKEN_MARGIN_FRAMES) * SPOKEN_FRAME_SAMPLES,
    (last + 1 + SPOKEN_MARGIN_FRAMES) * SPOKEN_FRAME_SAMPLES,
  );
}

const DECODE_CONTEXT_IDLE_MS = 30_000;
let decodeContext: AudioContext | undefined;
let decodeContextUsers = 0;
let decodeContextIdleTimer: ReturnType<typeof setTimeout> | undefined;

function acquireDecodeContext(): AudioContext {
  if (decodeContextIdleTimer !== undefined) {
    clearTimeout(decodeContextIdleTimer);
    decodeContextIdleTimer = undefined;
  }
  if (!decodeContext || decodeContext.state === "closed" || !(decodeContext instanceof AudioContext)) {
    const stale = decodeContext;
    decodeContext = new AudioContext();
    if (stale && stale.state !== "closed") void stale.close().catch(() => undefined);
  }
  decodeContextUsers += 1;
  return decodeContext;
}

function releaseDecodeContext(): void {
  decodeContextUsers = Math.max(0, decodeContextUsers - 1);
  const active = decodeContext;
  if (decodeContextUsers === 0 && active && active.state !== "closed") {
    if (decodeContextIdleTimer !== undefined) clearTimeout(decodeContextIdleTimer);
    const timer = setTimeout(() => {
      decodeContextIdleTimer = undefined;
      if (decodeContextUsers > 0 || decodeContext !== active) return;
      decodeContext = undefined;
      void active.close().catch(() => undefined);
    }, DECODE_CONTEXT_IDLE_MS);
    if (typeof timer === "object" && timer !== null && "unref" in timer && typeof timer.unref === "function")
      timer.unref();
    decodeContextIdleTimer = timer;
  }
}

export async function recordingToSamples(recording: Blob): Promise<Float32Array> {
  const context = acquireDecodeContext();
  try {
    const decoded = await context.decodeAudioData(await recording.arrayBuffer());
    const mono = mixToMono(decoded);
    const resampled = resample(mono, decoded.sampleRate, VOICE_AUDIO_LIMITS.sampleRate);
    return resampled.subarray(0, VOICE_AUDIO_LIMITS.sampleRate * VOICE_AUDIO_LIMITS.maximumSeconds);
  } finally {
    releaseDecodeContext();
  }
}

export function encodePcm16(samples: Float32Array): Uint8Array {
  const output = new Uint8Array(samples.length * 2);
  const view = new DataView(output.buffer);
  for (let index = 0; index < samples.length; index += 1) {
    const sample = Math.max(-1, Math.min(1, samples[index] ?? 0));
    view.setInt16(index * 2, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true);
  }
  return output;
}

function mixToMono(audio: AudioBuffer): Float32Array {
  const mono = new Float32Array(audio.length);
  for (let channel = 0; channel < audio.numberOfChannels; channel += 1) {
    const input = audio.getChannelData(channel);
    for (let index = 0; index < input.length; index += 1)
      mono[index] = (mono[index] ?? 0) + (input[index] ?? 0) / audio.numberOfChannels;
  }
  return mono;
}

function resample(input: Float32Array, sourceRate: number, targetRate: number): Float32Array {
  if (sourceRate === targetRate) return input;
  const output = new Float32Array(Math.floor((input.length * targetRate) / sourceRate));
  const ratio = sourceRate / targetRate;
  for (let index = 0; index < output.length; index += 1) {
    const position = index * ratio;
    const lower = Math.floor(position);
    const upper = Math.min(lower + 1, input.length - 1);
    const fraction = position - lower;
    output[index] = (input[lower] ?? 0) * (1 - fraction) + (input[upper] ?? 0) * fraction;
  }
  return output;
}

export const VOICE_LEVEL_COUNT = 24;
const VOICE_LEVEL_INTERVAL_MS = 80;
const VOICE_DIGITAL_SILENCE_DB = -90;
const VOICE_NOISE_RISE_DB = 0.1;
const VOICE_NOISE_FALL_DB = 2;
const VOICE_STARTUP_DIP_DB = -65;
const VOICE_BACKGROUND_CEILING_DB = -35;
const VOICE_STARTUP_SETTLE_TICKS = 25;
const VOICE_STEADY_NOISE_WINDOW = 8;
const VOICE_STEADY_NOISE_SPREAD_DB = 4;
const VOICE_STEADY_NOISE_RISE_FACTOR = 0.4;
const VOICE_AMBIENT_SETTLE_GAP_DB = 1;
const VOICE_AMBIENT_FALL_DB = 0.5;
const VOICE_NOISE_MARGIN_DB = 6;
const VOICE_PEAK_FALL_DB = 0.05;
const VOICE_MIN_RANGE_DB = 12;
const VOICE_DIGITAL_SILENCE_PEAK = 10 ** (VOICE_DIGITAL_SILENCE_DB / 20);
const VOICE_SILENT_MICROPHONE_MS = 8_000;

export function samplesAreSilent(samples: Float32Array): boolean {
  return samples.length > 0 && samples.every((sample) => Math.abs(sample) <= VOICE_DIGITAL_SILENCE_PEAK);
}

export async function isDigitallySilent(recording: Blob): Promise<boolean> {
  try {
    return samplesAreSilent(await recordingToSamples(recording));
  } catch {
    return false;
  }
}

export function createLoudnessTracker(analyser: AnalyserNode) {
  const samples = new Float32Array(analyser.fftSize);
  const recent = new Float32Array(VOICE_STEADY_NOISE_WINDOW);
  let recentIndex = 0;
  let recentCount = 0;
  let audibleTicks = 0;
  let startupDip = false;
  let startupSettled = false;
  let ambientDb = Number.NEGATIVE_INFINITY;
  let noiseDb = Number.POSITIVE_INFINITY;
  let peakDb = Number.NEGATIVE_INFINITY;
  let shown = 0;
  return (resetNoise = false) => {
    analyser.getFloatTimeDomainData(samples);
    let sum = 0;
    for (const sample of samples) sum += sample * sample;
    const db = 20 * Math.log10(Math.max(Math.sqrt(sum / samples.length), 1e-5));
    const audible = db > VOICE_DIGITAL_SILENCE_DB;
    if (audible) {
      audibleTicks += 1;
      if (resetNoise || !Number.isFinite(noiseDb)) {
        noiseDb = db;
        if (resetNoise) {
          ambientDb = db;
          startupDip = false;
          startupSettled = true;
        } else {
          startupDip = db <= VOICE_STARTUP_DIP_DB;
          if (!startupDip && db <= VOICE_BACKGROUND_CEILING_DB) ambientDb = db;
        }
        recentIndex = 0;
        recentCount = 0;
      } else {
        if (db > VOICE_BACKGROUND_CEILING_DB) {
          startupDip = false;
          startupSettled = true;
          if (!Number.isFinite(ambientDb) && noiseDb <= VOICE_BACKGROUND_CEILING_DB) ambientDb = noiseDb;
        }
        recent[recentIndex] = db;
        recentIndex = (recentIndex + 1) % VOICE_STEADY_NOISE_WINDOW;
        if (recentCount < VOICE_STEADY_NOISE_WINDOW) recentCount += 1;
        let windowMin = Number.POSITIVE_INFINITY;
        let windowMax = Number.NEGATIVE_INFINITY;
        let steady = false;
        if (recentCount === VOICE_STEADY_NOISE_WINDOW) {
          for (const value of recent) {
            if (value < windowMin) windowMin = value;
            if (value > windowMax) windowMax = value;
          }
          steady = windowMax - windowMin <= VOICE_STEADY_NOISE_SPREAD_DB;
        }
        if (db < noiseDb) {
          noiseDb = Number.isFinite(ambientDb) ? Math.max(db, noiseDb - VOICE_NOISE_FALL_DB) : db;
          if (steady && Number.isFinite(ambientDb) && windowMax < ambientDb) {
            ambientDb = Math.max(windowMax, ambientDb - VOICE_AMBIENT_FALL_DB);
          }
        } else {
          let rise = VOICE_NOISE_RISE_DB;
          let target = db;
          const isBackgroundBand = windowMax <= VOICE_BACKGROUND_CEILING_DB;
          if (steady && isBackgroundBand && windowMin > noiseDb) {
            const inStartup =
              startupDip &&
              !startupSettled &&
              audibleTicks <= VOICE_STARTUP_SETTLE_TICKS &&
              (!Number.isFinite(peakDb) || peakDb <= VOICE_BACKGROUND_CEILING_DB);
            if (inStartup) {
              rise = Math.max(VOICE_NOISE_RISE_DB, (windowMin - noiseDb) * VOICE_STEADY_NOISE_RISE_FACTOR);
              target = windowMin;
            } else if (Number.isFinite(ambientDb) && noiseDb < ambientDb) {
              const recoveryTarget = Math.min(windowMin, ambientDb);
              if (recoveryTarget > noiseDb) {
                rise = Math.max(VOICE_NOISE_RISE_DB, (recoveryTarget - noiseDb) * VOICE_STEADY_NOISE_RISE_FACTOR);
                target = recoveryTarget;
              }
            }
          }
          noiseDb = Math.min(target, noiseDb + rise);
          if (
            steady &&
            isBackgroundBand &&
            startupDip &&
            !startupSettled &&
            audibleTicks <= VOICE_STARTUP_SETTLE_TICKS &&
            (!Number.isFinite(peakDb) || peakDb <= VOICE_BACKGROUND_CEILING_DB)
          ) {
            ambientDb = Math.max(ambientDb, noiseDb);
            if (windowMin - noiseDb <= VOICE_AMBIENT_SETTLE_GAP_DB) {
              startupDip = false;
              startupSettled = true;
            }
          }
        }
        if (steady && !Number.isFinite(ambientDb) && windowMax <= VOICE_BACKGROUND_CEILING_DB) ambientDb = noiseDb;
        if (audibleTicks > VOICE_STARTUP_SETTLE_TICKS) {
          startupDip = false;
          startupSettled = true;
        }
      }
      peakDb = Math.max(db, peakDb - VOICE_PEAK_FALL_DB);
    } else {
      recentIndex = 0;
      recentCount = 0;
    }
    const loudnessAgainst = (loudestDb: number) => {
      const range = Math.max(VOICE_MIN_RANGE_DB, loudestDb - noiseDb - VOICE_NOISE_MARGIN_DB);
      return Math.min(1, Math.max(0, (db - noiseDb - VOICE_NOISE_MARGIN_DB) / range));
    };
    const loudness = loudnessAgainst(peakDb);
    const level = loudness * loudness;
    shown += (level - shown) * (level > shown ? 0.7 : 0.45);
    return { audible, db, noiseDb, loudness, loudnessAgainst, shown };
  };
}

export function startVoiceMeter(
  stream: MediaStream,
  onLevels: (levels: number[]) => void,
  onSilentMicrophone?: (silent: boolean) => void,
): (() => void) | null {
  let levels: number[] = new Array(VOICE_LEVEL_COUNT).fill(0);
  onLevels(levels);
  let context: AudioContext | undefined;
  let analyser: AnalyserNode;
  try {
    context = new AudioContext();
    analyser = context.createAnalyser();
    analyser.fftSize = 512;
    context.createMediaStreamSource(stream).connect(analyser);
  } catch {
    void context?.close();
    return null;
  }
  const measure = createLoudnessTracker(analyser);
  let digitalSilenceFor = 0;
  const meterContext = context;
  const timer = setInterval(() => {
    const { audible, shown } = measure();
    if (audible) {
      if (digitalSilenceFor >= VOICE_SILENT_MICROPHONE_MS) onSilentMicrophone?.(false);
      digitalSilenceFor = 0;
    } else if (meterContext.state === "running" && digitalSilenceFor < VOICE_SILENT_MICROPHONE_MS) {
      digitalSilenceFor += VOICE_LEVEL_INTERVAL_MS;
      if (digitalSilenceFor >= VOICE_SILENT_MICROPHONE_MS) onSilentMicrophone?.(true);
    }
    levels = [...levels.slice(1), shown];
    onLevels(levels);
  }, VOICE_LEVEL_INTERVAL_MS);
  return () => {
    clearInterval(timer);
    void meterContext.close();
  };
}
