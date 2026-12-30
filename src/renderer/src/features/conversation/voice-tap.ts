import { VOICE_AUDIO_LIMITS } from "@openbot/contracts/ipc";
import { samplesToWav } from "@openbot/ui/voice-recording";
import workletUrl from "./voice-tap-worklet.js?url&no-inline";

const TAP_SECONDS = 20;
const SAMPLES_PER_MS = VOICE_AUDIO_LIMITS.sampleRate / 1_000;
const COMMAND_LEAD_MS = 400;
const TRIM_LEAD = SAMPLES_PER_MS * 320;
const TRIM_TAIL = SAMPLES_PER_MS * 450;
const TAP_DELAY_MS = 200;
const aboveSilence = (sample: number) => Math.abs(sample) > 0.001;

export function screenCommandWav(samples: Float32Array): Uint8Array {
  const first = samples.findIndex(aboveSilence);
  if (first < 0) return samplesToWav(samples);
  const last = samples.findLastIndex(aboveSilence);
  return samplesToWav(samples.subarray(Math.max(0, first - TRIM_LEAD), last + 1 + TRIM_TAIL));
}

export function createVoiceTap(context: AudioContext, source: MediaStreamAudioSourceNode) {
  const ring = new Float32Array(VOICE_AUDIO_LIMITS.sampleRate * TAP_SECONDS);
  const sink = context.createGain();
  sink.gain.value = 0;
  let cursor = 0;
  let length = 0;
  let processor: AudioWorkletNode | undefined;
  let disposed = false;

  function hear({ data: samples }: MessageEvent<Float32Array<ArrayBuffer>>): void {
    if (disposed) return;
    const first = Math.min(ring.length - cursor, samples.length);
    ring.set(samples.subarray(0, first), cursor);
    ring.set(samples.subarray(first));
    cursor = (cursor + samples.length) % ring.length;
    length = Math.min(ring.length, length + samples.length);
    samples.fill(0);
  }

  async function connect(): Promise<void> {
    await context.audioWorklet.addModule(workletUrl);
    if (disposed) return;
    processor = new AudioWorkletNode(context, "openbot-voice-tap", { channelCount: 1, channelCountMode: "explicit" });
    processor.port.onmessage = hear;
    source.connect(processor);
    processor.connect(sink);
    sink.connect(context.destination);
  }

  void connect().catch(() => undefined);

  function latest(milliseconds: number): Float32Array {
    const count = Math.min(length, Math.round(milliseconds * SAMPLES_PER_MS));
    const start = (cursor + ring.length - count) % ring.length;
    const samples = new Float32Array(count);
    const first = ring.subarray(start, start + count);
    samples.set(first);
    samples.set(ring.subarray(0, count - first.length), first.length);
    return samples;
  }

  function command(spokenMs: number): Uint8Array | undefined {
    if (spokenMs + COMMAND_LEAD_MS > TAP_SECONDS * 1_000) return undefined;
    if (length === 0 || length / SAMPLES_PER_MS < spokenMs - TAP_DELAY_MS) return undefined;
    const samples = latest(spokenMs + COMMAND_LEAD_MS);
    const wav = screenCommandWav(samples);
    samples.fill(0);
    return wav;
  }

  function clear(): void {
    ring.fill(0);
    cursor = 0;
    length = 0;
  }

  return {
    latest,
    command,
    clear,
    dispose() {
      disposed = true;
      if (processor) {
        processor.port.onmessage = null;
        source.disconnect(processor);
        processor.disconnect();
        sink.disconnect();
      }
      clear();
    },
  };
}

export type VoiceTap = ReturnType<typeof createVoiceTap>;
