import { encodePcm16 } from "@openbot/ui/voice-recording";
import type { VoiceTap } from "./voice-tap";

export const SPEECH_CHECK_WINDOW_MS = 480;
const NOISE_ANSWERS = 2;
const NOISE_ANSWERS_AFTER_SPEECH = 6;
const MISSING_ANSWERS = 4;
const BUSY_ANSWERS = 30;
const TAIL_CHECK_AFTER_MS = 320;
const WORD_FADE_MS = 120;
const SOFT_SPEECH_LIMIT = 3;
const SPEECH_NOTICED_MS = 320;
const NO_SPEECH_CERTAIN_MS = 640;

export function createSpeechCheck(tap: Pick<VoiceTap, "latest">, detect: (pcm: Uint8Array) => Promise<boolean | null>) {
  let asking: symbol | undefined;
  let speaking = false;
  let missing = 0;
  let answered = false;
  let noiseAnswers = 0;
  let heard = false;
  let softSpeech = false;
  let softSpeechCount = 0;
  let noSpeechSince: number | undefined;
  let noSpeechMs = 0;

  function detectIn(milliseconds: number, answer: (speech: boolean | null) => void): void {
    if (asking) return;
    const samples = tap.latest(milliseconds);
    if (samples.length === 0) {
      answer(null);
      return;
    }
    const own = Symbol();
    asking = own;
    const pcm = encodePcm16(samples);
    samples.fill(0);
    void detect(pcm)
      .catch(() => null)
      .then((speech) => {
        if (asking !== own) return;
        asking = undefined;
        answer(speech);
      })
      .finally(() => pcm.fill(0));
  }

  function ask(): void {
    softSpeechCount = 0;
    const askedAt = performance.now();
    detectIn(SPEECH_CHECK_WINDOW_MS, (speech) => {
      speaking = speech === true;
      missing = speech === null ? missing + 1 : 0;
      noiseAnswers = speech === false ? noiseAnswers + 1 : 0;
      if (speech) heard = true;
      if (speech !== null) answered = true;
      if (speech === false) {
        noSpeechSince ??= askedAt - SPEECH_CHECK_WINDOW_MS;
        noSpeechMs = askedAt - noSpeechSince - SPEECH_NOTICED_MS;
      } else if (speech || missing >= MISSING_ANSWERS) forgetNoSpeech();
    });
  }

  function forgetNoSpeech(): void {
    noSpeechSince = undefined;
    noSpeechMs = 0;
  }

  function continuesSoftly(quietMs: number): boolean {
    if (quietMs < TAIL_CHECK_AFTER_MS) {
      softSpeech = false;
      return false;
    }
    if (softSpeechCount >= SOFT_SPEECH_LIMIT) return false;
    if (softSpeech) {
      softSpeech = false;
      softSpeechCount += 1;
      return true;
    }
    detectIn(Math.min(quietMs - WORD_FADE_MS, SPEECH_CHECK_WINDOW_MS), (speech) => {
      softSpeech = speech === true;
    });
    return false;
  }

  return {
    ask,
    continuesSoftly,
    speech: () => speaking,
    unavailable: () => missing >= (answered ? BUSY_ANSWERS : MISSING_ANSWERS),
    noise: () => noiseAnswers >= (heard ? NOISE_ANSWERS_AFTER_SPEECH : NOISE_ANSWERS),
    heard: () => heard,
    noSpeechFor: () => (heard && noSpeechMs >= NO_SPEECH_CERTAIN_MS ? noSpeechMs : 0),
    reset() {
      asking = undefined;
      speaking = false;
      missing = 0;
      noiseAnswers = 0;
      heard = false;
      softSpeech = false;
      softSpeechCount = 0;
      forgetNoSpeech();
    },
  };
}
