import { VOICE_AUDIO_LIMITS } from "@openbot/contracts/ipc";
import { encodePcm16 } from "@openbot/ui/voice-recording";
import type { VoiceTap } from "./voice-tap";

const CHECK_AFTER_MS = 240;
export const SMART_TURN_MINIMUM_PAUSE_MS = 400;
const COMPLETE_PROBABILITY = 0.7;
const TURN_MS = (VOICE_AUDIO_LIMITS.turnSamples * 1_000) / VOICE_AUDIO_LIMITS.sampleRate;

export function createSmartTurn(tap: VoiceTap, predict: (pcm: Uint8Array) => Promise<number | null>) {
  let pause: { complete: boolean } | undefined;

  function check(quietMs: number, turnMs: number): boolean {
    if (quietMs < CHECK_AFTER_MS) return false;
    if (pause) return pause.complete && quietMs >= SMART_TURN_MINIMUM_PAUSE_MS;
    const samples = tap.latest(Math.min(turnMs, TURN_MS));
    if (samples.length === 0) return false;
    const pending = { complete: false };
    pause = pending;
    const pcm = encodePcm16(samples);
    samples.fill(0);
    void predict(pcm)
      .then((probability) => {
        if (pause !== pending) return;
        if (probability === null) pause = undefined;
        else pending.complete = probability >= COMPLETE_PROBABILITY;
      })
      .catch(() => undefined)
      .finally(() => pcm.fill(0));
    return false;
  }

  return {
    check,
    resume() {
      pause = undefined;
    },
  };
}
