import { execFileSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import type { LocalVoiceModelId } from "@openbot/contracts/ipc";
import {
  LOMASUB_OPEN_MODEL_DIRECTORY,
  PARAKEET_ULTRA_MODEL_DIRECTORY,
  PARAKEET_UNIFIED_MODEL_DIRECTORY,
  QWEN3_ASR_MODEL_DIRECTORY,
  SENSE_VOICE_MODEL_DIRECTORY,
  WHISPER_TURBO_MODEL_DIRECTORY,
  ZIPFORMER_THAI_MODEL_DIRECTORY,
} from "@openbot/contracts/speech-models";
import { TINYASR_MODEL_DIRECTORY } from "@openbot/contracts/tinyasr-models";
import {
  BARK_PLUS_MODEL_DIRECTORY,
  COHERE_NANO_MODEL_DIRECTORY,
  COHERE_TRANSCRIBE_MODEL_DIRECTORY,
} from "../src/main/voice-model-service";

export const VOICE_RESOURCES_ROOT = resolve(".openbot-build/voice");
export const VOICE_MODEL_DIRECTORIES: Record<LocalVoiceModelId, string> = {
  tinyasr: join(VOICE_RESOURCES_ROOT, TINYASR_MODEL_DIRECTORY),
  "parakeet-tdt-0.6b-v3": join(VOICE_RESOURCES_ROOT, "model"),
  "parakeet-unified-en-0.6b": join(VOICE_RESOURCES_ROOT, PARAKEET_UNIFIED_MODEL_DIRECTORY),
  "bark-3.0-plus": join(VOICE_RESOURCES_ROOT, BARK_PLUS_MODEL_DIRECTORY),
  "whisper-turbo": join(VOICE_RESOURCES_ROOT, WHISPER_TURBO_MODEL_DIRECTORY),
  "cohere-transcribe-03-2026": join(VOICE_RESOURCES_ROOT, COHERE_TRANSCRIBE_MODEL_DIRECTORY),
  "parakeet-ultra": join(VOICE_RESOURCES_ROOT, PARAKEET_ULTRA_MODEL_DIRECTORY),
  "qwen3-asr-0.6b": join(VOICE_RESOURCES_ROOT, QWEN3_ASR_MODEL_DIRECTORY),
  "sense-voice-small": join(VOICE_RESOURCES_ROOT, SENSE_VOICE_MODEL_DIRECTORY),
  "zipformer-thai": join(VOICE_RESOURCES_ROOT, ZIPFORMER_THAI_MODEL_DIRECTORY),
  "lomasub-open": join(VOICE_RESOURCES_ROOT, LOMASUB_OPEN_MODEL_DIRECTORY),
  "cohere-transcribe-2-nano": join(VOICE_RESOURCES_ROOT, COHERE_NANO_MODEL_DIRECTORY),
};

export const PCM_FROM_JSON = `data:text/javascript,process.prependListener("message",(m)=>{if(m&&typeof m==="object"&&Array.isArray(m.pcm))m.pcm=Uint8Array.from(m.pcm)});`;

export function bundleVoiceTranscriptionHost(directory: string): string {
  const outfile = join(directory, "voice-transcription-host.cjs");
  execFileSync(process.execPath, [
    "build",
    resolve("src/main/voice-transcription-host.ts"),
    "--target=node",
    "--format=cjs",
    "--external=electron",
    `--outfile=${outfile}`,
  ]);
  return outfile;
}

export function bundleVoiceSpeechHost(directory: string): string {
  const outfile = join(directory, "voice-speech-host.cjs");
  execFileSync(process.execPath, [
    "build",
    resolve("src/main/voice-speech-host.ts"),
    "--target=node",
    "--format=cjs",
    "--external=electron",
    "--external=koffi",
    `--outfile=${outfile}`,
  ]);
  return outfile;
}

export async function spokenPcm(text: string, voice: string, directory: string): Promise<Uint8Array> {
  const path = join(directory, "spoken.wav");
  execFileSync("say", ["-v", voice, "-o", path, "--data-format=LEI16@16000", "--channels=1", text]);
  const file = await readFile(path);
  const view = new DataView(file.buffer, file.byteOffset, file.byteLength);
  let offset = 12;
  while (offset + 8 <= file.byteLength) {
    const id = file.toString("ascii", offset, offset + 4);
    const size = view.getUint32(offset + 4, true);
    if (id === "data") return Uint8Array.from(file.subarray(offset + 8, offset + 8 + size));
    offset += 8 + size + (size % 2);
  }
  throw new Error("`say` wrote a WAV file with no data chunk.");
}
