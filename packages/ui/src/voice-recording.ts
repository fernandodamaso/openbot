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

export async function recordingToSamples(recording: Blob): Promise<Float32Array> {
  const context = new AudioContext();
  try {
    const decoded = await context.decodeAudioData(await recording.arrayBuffer());
    const mono = mixToMono(decoded);
    const resampled = resample(mono, decoded.sampleRate, VOICE_AUDIO_LIMITS.sampleRate);
    return resampled.subarray(0, VOICE_AUDIO_LIMITS.sampleRate * VOICE_AUDIO_LIMITS.maximumSeconds);
  } finally {
    await context.close();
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
  const samples = new Float32Array(analyser.fftSize);
  let noiseDb = Number.POSITIVE_INFINITY;
  let peakDb = Number.NEGATIVE_INFINITY;
  let shown = 0;
  let digitalSilenceFor = 0;
  const meterContext = context;
  const timer = setInterval(() => {
    analyser.getFloatTimeDomainData(samples);
    let sum = 0;
    for (const sample of samples) sum += sample * sample;
    const db = 20 * Math.log10(Math.max(Math.sqrt(sum / samples.length), 1e-5));
    if (db > VOICE_DIGITAL_SILENCE_DB) {
      noiseDb = db < noiseDb ? db : Math.min(db, noiseDb + VOICE_NOISE_RISE_DB);
      peakDb = Math.max(db, peakDb - VOICE_PEAK_FALL_DB);
      if (digitalSilenceFor >= VOICE_SILENT_MICROPHONE_MS) onSilentMicrophone?.(false);
      digitalSilenceFor = 0;
    } else if (meterContext.state === "running" && digitalSilenceFor < VOICE_SILENT_MICROPHONE_MS) {
      digitalSilenceFor += VOICE_LEVEL_INTERVAL_MS;
      if (digitalSilenceFor >= VOICE_SILENT_MICROPHONE_MS) onSilentMicrophone?.(true);
    }
    const range = Math.max(VOICE_MIN_RANGE_DB, peakDb - noiseDb - VOICE_NOISE_MARGIN_DB);
    const loudness = Math.min(1, Math.max(0, (db - noiseDb - VOICE_NOISE_MARGIN_DB) / range));
    const level = loudness * loudness;
    shown += (level - shown) * (level > shown ? 0.7 : 0.45);
    levels = [...levels.slice(1), shown];
    onLevels(levels);
  }, VOICE_LEVEL_INTERVAL_MS);
  return () => {
    clearInterval(timer);
    void meterContext.close();
  };
}
