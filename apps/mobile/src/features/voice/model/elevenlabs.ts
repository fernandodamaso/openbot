import { isDynamicRecord, isString } from "@openbot/contracts/runtime-values";
import { fetch } from "expo/fetch";
import { supportLog } from "@/features/support/model/support-log";
import { bodyBytes } from "./pcm-stream";
import type { ElevenLabsSpeechModelId, ElevenLabsVoice } from "./voice-settings";

const API = "https://api.elevenlabs.io";
const SPEECH_MODELS: Record<ElevenLabsSpeechModelId, string> = {
  "elevenlabs-flash-v2.5": "eleven_flash_v2_5",
  "elevenlabs-multilingual-v2": "eleven_multilingual_v2",
  "elevenlabs-v3": "eleven_v3",
  "elevenlabs-v4-turbo": "eleven_v4_turbo",
  "elevenlabs-v4": "eleven_v4",
};
export const ELEVENLABS_SAMPLE_RATE = 24_000;
const ALICE: ElevenLabsVoice = { id: "Xb7hH8MSUJpSbSDYk0k2", name: "Alice" };

type ElevenLabsPermission = "voices_read" | "text_to_speech" | "speech_to_text";

const MISSING_PERMISSION = {
  voices_read: "missing-voices-permission",
  text_to_speech: "missing-speech-permission",
  speech_to_text: "missing-transcription-permission",
} as const;

type ElevenLabsFailure =
  | "invalid-key"
  | (typeof MISSING_PERMISSION)[ElevenLabsPermission]
  | "network"
  | "timeout"
  | "failed";

const REASON_MAX_LENGTH = 300;
const SPEECH_WAIT_LIMIT_MS = 30_000;
const TOKEN_WAIT_LIMIT_MS = 15_000;

export class ElevenLabsError extends Error {
  constructor(
    readonly code: ElevenLabsFailure,
    readonly reason: string | null = null,
  ) {
    super(code);
  }
}

function errorDetail(body: string, key: string): { status: string | null; reason: string | null } {
  let answer: unknown;
  try {
    answer = JSON.parse(body);
  } catch {
    return { status: null, reason: null };
  }
  const detail = isDynamicRecord(answer) ? answer.detail : null;
  const status = isDynamicRecord(detail) && isString(detail.status) ? detail.status : null;
  const message = isString(detail) ? detail : isDynamicRecord(detail) && isString(detail.message) ? detail.message : "";
  const reason = (key ? message.replaceAll(key, "…") : message).trim().slice(0, REASON_MAX_LENGTH);
  return { status, reason: reason || null };
}

function answerLimit(stopped: AbortSignal, limitMs: number) {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let expired = false;
  const stop = () => controller.abort();
  const restart = () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      expired = true;
      supportLog.add("warn", "app", `Voice: no answer from ElevenLabs in ${limitMs} ms`);
      controller.abort();
    }, limitMs);
  };
  stopped.addEventListener("abort", stop);
  if (stopped.aborted) stop();
  else restart();
  return {
    signal: controller.signal,
    restart,
    failure: (error: unknown) => (expired ? new ElevenLabsError("timeout") : error),
    clear: () => {
      clearTimeout(timer);
      stopped.removeEventListener("abort", stop);
    },
  };
}

async function request(
  path: string,
  key: string,
  permission: ElevenLabsPermission,
  init: { method?: string; headers?: Record<string, string>; body?: string; signal?: AbortSignal } = {},
): Promise<Response> {
  let response: Response;
  try {
    response = await fetch(`${API}${path}`, { ...init, headers: { ...init.headers, "xi-api-key": key } });
  } catch (error) {
    if (init.signal?.aborted) throw error;
    throw new ElevenLabsError("network");
  }
  if (response.ok) return response;
  const body = await response.text().catch(() => "");
  const { status, reason } = errorDetail(body, key);
  if (response.status === 401 || response.status === 403) {
    if (body.includes("missing_permissions") || body.includes(permission))
      throw new ElevenLabsError(MISSING_PERMISSION[permission]);
    if (status === "invalid_api_key" || !reason) throw new ElevenLabsError("invalid-key");
  }
  throw new ElevenLabsError("failed", reason);
}

async function readVoicePage(
  key: string,
  token: string | null,
): Promise<{ voices: ElevenLabsVoice[]; next: string | null }> {
  const query = new URLSearchParams({ page_size: "100", include_total_count: "false" });
  if (token) query.set("next_page_token", token);
  const response = await request(`/v2/voices?${query.toString()}`, key, "voices_read");
  const body = await response.json().catch(() => null);
  if (!isDynamicRecord(body) || !Array.isArray(body.voices)) throw new ElevenLabsError("failed");
  return {
    voices: body.voices.flatMap((voice) =>
      isDynamicRecord(voice) && isString(voice.voice_id) && isString(voice.name)
        ? [{ id: voice.voice_id, name: voice.name }]
        : [],
    ),
    next: body.has_more === true && isString(body.next_page_token) ? body.next_page_token : null,
  };
}

export async function listElevenLabsVoices(key: string): Promise<ElevenLabsVoice[]> {
  const voices = new Map<string, ElevenLabsVoice>();
  const readTokens = new Set<string>();
  let token: string | null = null;
  do {
    if (token) readTokens.add(token);
    const page = await readVoicePage(key, token);
    for (const voice of page.voices) if (!voices.has(voice.id)) voices.set(voice.id, voice);
    token = page.next;
  } while (token && !readTokens.has(token));
  return [...voices.values()];
}

export async function* elevenLabsSpeech(
  key: string,
  voiceId: string,
  model: ElevenLabsSpeechModelId,
  text: string,
  signal: AbortSignal,
): AsyncGenerator<Uint8Array, void, undefined> {
  const limit = answerLimit(signal, SPEECH_WAIT_LIMIT_MS);
  try {
    const response = await request(
      `/v1/text-to-speech/${encodeURIComponent(voiceId)}/stream?output_format=pcm_${ELEVENLABS_SAMPLE_RATE}`,
      key,
      "text_to_speech",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text, model_id: SPEECH_MODELS[model] }),
        signal: limit.signal,
      },
    );
    for await (const bytes of bodyBytes(response)) {
      limit.restart();
      yield bytes;
    }
  } catch (error) {
    throw limit.failure(error);
  } finally {
    limit.clear();
  }
}

export async function scribeToken(key: string, signal: AbortSignal): Promise<string> {
  const limit = answerLimit(signal, TOKEN_WAIT_LIMIT_MS);
  try {
    const response = await request("/v1/single-use-token/realtime_scribe", key, "speech_to_text", {
      method: "POST",
      signal: limit.signal,
    });
    const body = await response.json().catch(() => null);
    if (!isDynamicRecord(body) || !isString(body.token)) throw new ElevenLabsError("failed");
    return body.token;
  } catch (error) {
    throw limit.failure(error);
  } finally {
    limit.clear();
  }
}

export function aliceElevenLabsVoice(voices: readonly ElevenLabsVoice[]): ElevenLabsVoice {
  return voices.find((voice) => voice.id === ALICE.id) ?? ALICE;
}

export function elevenLabsVoiceParts(name: string): { title: string; description: string | null } {
  const at = name.indexOf(" - ");
  return at > 0 ? { title: name.slice(0, at), description: name.slice(at + 3) } : { title: name, description: null };
}
