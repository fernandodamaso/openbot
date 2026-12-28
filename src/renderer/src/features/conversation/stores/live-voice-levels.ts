import { samplesAreSilent } from "@openbot/ui/voice-recording";
import { SPEECH_LEVEL_COUNT } from "../../speech/speech-playback";
import { microphoneName, silentMicrophoneText } from "../voice-status";

export const LEVEL_INTERVAL_MS = 80;
const LEVEL_FLOOR_DB = -60;
const LEVEL_RANGE_DB = 50;
const SILENT_MICROPHONE_MS = 8_000;
const SILENT_HOLD_MS = 1_000;

export type LiveStep = "starting" | "listening" | "thinking" | "speaking";

export interface LiveState {
  step: LiveStep;
  muted: boolean;
  error: string | null;
  levels: number[];
}

export interface LiveConversationDeps {
  agentId: string;
  taskId: string | null;
  serverId: string;
  agentName: () => string | undefined;
  end: () => void;
}

export function quietLevels(): number[] {
  return new Array(SPEECH_LEVEL_COUNT).fill(0);
}

export function loudness(analyser: AnalyserNode, samples: Float32Array<ArrayBuffer>): number {
  analyser.getFloatTimeDomainData(samples);
  let sum = 0;
  for (const sample of samples) sum += sample * sample;
  const rms = Math.sqrt(sum / samples.length);
  const db = rms > 0 ? 20 * Math.log10(rms) : Number.NEGATIVE_INFINITY;
  return Math.min(1, Math.max(0, (db - LEVEL_FLOOR_DB) / LEVEL_RANGE_DB));
}

export function createSilentMicrophoneNotice(deps: {
  microphone: () => MediaStream | undefined;
  error: () => string | null;
  setError: (error: string | null) => void;
}) {
  let silentFor = 0;
  let heardSound = false;
  let notice: string | null = null;

  function show(): void {
    if (deps.error() !== null) return;
    notice = silentMicrophoneText(microphoneName(deps.microphone()));
    deps.setError(notice);
  }

  function clear(): void {
    const shown = notice;
    notice = null;
    if (shown !== null && deps.error() === shown) deps.setError(null);
  }

  return {
    listen(samples: Float32Array, { holding, countsSilence }: { holding: boolean; countsSilence: boolean }): void {
      if (!samplesAreSilent(samples)) {
        silentFor = 0;
        heardSound = true;
        clear();
        return;
      }
      if (!countsSilence) return;
      silentFor += LEVEL_INTERVAL_MS;
      if (!holding && silentFor >= SILENT_MICROPHONE_MS) show();
    },
    heldInSilence: () => !heardSound && silentFor >= SILENT_HOLD_MS,
    show,
    reset(): void {
      silentFor = 0;
      heardSound = false;
      clear();
    },
  };
}
