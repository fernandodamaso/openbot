import { isDynamicRecord } from "./runtime-values";

const SCRIBE_REALTIME_URL = "wss://api.elevenlabs.io/v1/speech-to-text/realtime";
const SAMPLE_RATE = 16_000;

export interface ScribeMessage {
  type: string;
  text: string | null;
}

export function scribeRealtimeAddress(languageCode: string | null): URL {
  const url = new URL(SCRIBE_REALTIME_URL);
  url.searchParams.set("model_id", "scribe_v2_realtime");
  url.searchParams.set("audio_format", "pcm_16000");
  url.searchParams.set("commit_strategy", "vad");
  if (languageCode) url.searchParams.set("language_code", languageCode);
  return url;
}

export function scribeAudioChunk(audio: string, commit: boolean): string {
  return JSON.stringify({ message_type: "input_audio_chunk", audio_base_64: audio, commit, sample_rate: SAMPLE_RATE });
}

export function readScribeMessage(raw: string): ScribeMessage | null {
  let message: unknown;
  try {
    message = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!isDynamicRecord(message) || typeof message.message_type !== "string") return null;
  return { type: message.message_type, text: typeof message.text === "string" ? message.text : null };
}
