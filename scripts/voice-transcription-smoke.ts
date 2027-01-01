import { fork } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import {
  AUTOMATIC_VOICE_LANGUAGE,
  isLocalVoiceModelId,
  type LocalVoiceModelId,
  VOICE_MODELS,
  type VoiceLanguage,
} from "@openbot/contracts/ipc";
import { encodeVoiceServerWav } from "@openbot/contracts/voice-server";
import { createOpenBotLogger } from "@openbot/logging";
import { Effect } from "effect";
import { VoiceApiKeyStore } from "../src/main/voice-api-key-store";
import { openScribeSocket } from "../src/main/voice-cloud-stream";
import { VoicePreferenceStore } from "../src/main/voice-preference-store";
import type {
  VoiceTranscriptionFailure,
  VoiceTranscriptionHostProcess,
  VoiceTranscriptionResponse,
} from "../src/main/voice-transcription-protocol";
import { VoiceTranscriptionService } from "../src/main/voice-transcription-service";
import {
  bundleVoiceTranscriptionHost,
  PCM_FROM_JSON,
  spokenPcm,
  VOICE_MODEL_DIRECTORIES,
  VOICE_RESOURCES_ROOT,
} from "./voice-model-support";

const OUTPUT = resolve(".openbot-build/voice-transcription-smoke");
const ELECTRON = resolve("node_modules/electron/dist/Electron.app/Contents/MacOS/Electron");
const NO_SPEECH_MODELS: readonly LocalVoiceModelId[] = [
  "whisper-turbo",
  "qwen3-asr-0.6b",
  "lomasub-open",
  "cohere-transcribe-2-nano",
];
const THAI_ONLY_MODELS: readonly LocalVoiceModelId[] = ["zipformer-thai", "lomasub-open"];
const CHARACTER_LANGUAGES: readonly VoiceLanguage[] = ["th"];
const FIRST_WORD_CHARACTERS = 4;
const MAXIMUM_WORD_ERROR_RATE = 0.15;
const FAILURES: readonly VoiceTranscriptionFailure[] = ["runtime-unavailable", "model-load-failed", "inference-failed"];

const logger = createOpenBotLogger("voice-transcription-smoke");

const BRIEFING_SENTENCES = [
  "Please open the settings and turn on dark mode.",
  "Read the latest reply from the team and summarize it for me.",
  "Yes, send the report to everyone on the project.",
  "Can you check why the build failed on the main branch this morning? I think the new test for the login page is flaky, so please run it again and tell me what you find.",
];
const NO_SPEECH_SECONDS = 3;
const noise = (index: number) => (Math.sin(index * 12.9898) * 43_758.5453) % 1;
const NO_SPEECH_SAMPLES: Readonly<Record<string, (index: number) => number>> = {
  silence: () => 0,
  "room noise": (index) => 0.02 * noise(index),
  hum: (index) => 0.1 * Math.sin((2 * Math.PI * 120 * index) / 16_000) + 0.01 * noise(index),
  "noise bursts": (index) => (Math.floor(index / 3_200) % 3 === 0 ? 0.3 : 0.005) * noise(index),
};
const NO_SPEECH_LANGUAGES: readonly VoiceLanguage[] = ["pt", AUTOMATIC_VOICE_LANGUAGE];
const BRIEFING = Array.from({ length: 27 }, () => BRIEFING_SENTENCES).flat();
const BRIEFING_MINIMUM_SECONDS = 500;
const WAV_BYTES_PER_SECOND = 32_000;

interface Sample {
  name: string;
  text: string;
  spoken?: string;
  minimumSeconds?: number;
  voice: string;
  language: VoiceLanguage;
}

const SAMPLES: readonly Sample[] = [
  {
    name: "settings",
    text: "Please open the settings and turn on dark mode.",
    voice: "Samantha",
    language: AUTOMATIC_VOICE_LANGUAGE,
  },
  {
    name: "reply",
    text: "Read the latest reply from the team and summarize it for me.",
    voice: "Samantha",
    language: AUTOMATIC_VOICE_LANGUAGE,
  },
  {
    name: "report",
    text: "Yes, send the report to everyone on the project.",
    voice: "Samantha",
    language: AUTOMATIC_VOICE_LANGUAGE,
  },
  {
    name: "long",
    text: "Can you check why the build failed on the main branch this morning? I think the new test for the login page is flaky, so please run it again and tell me what you find.",
    voice: "Samantha",
    language: AUTOMATIC_VOICE_LANGUAGE,
  },
  {
    name: "german",
    text: "Bitte öffne die Einstellungen und schalte den dunklen Modus ein.",
    voice: "Anna",
    language: "de",
  },
  {
    name: "polish",
    text: "Proszę otworzyć ustawienia i włączyć tryb ciemny.",
    voice: "Ewa",
    language: "pl",
  },
  {
    name: "thai settings",
    text: "กรุณาเปิดการตั้งค่าแล้วเปิดโหมดมืด",
    voice: "Kanya",
    language: "th",
  },
  {
    name: "thai report",
    text: "ส่งรายงานนี้ให้ทุกคนในโครงการด้วยนะคะ",
    voice: "Kanya",
    language: "th",
  },
  {
    name: "briefing",
    text: BRIEFING.join(" "),
    spoken: BRIEFING.join(" [[slnc 700]] "),
    minimumSeconds: BRIEFING_MINIMUM_SECONDS,
    voice: "Samantha",
    language: AUTOMATIC_VOICE_LANGUAGE,
  },
];

function spawnHost(hostPath: string): VoiceTranscriptionHostProcess {
  const child = fork(hostPath, [], {
    execPath: ELECTRON,
    execArgv: ["--import", "tsx", "--import", PCM_FROM_JSON],
    env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
    serialization: "json",
    stdio: "inherit",
  });
  return {
    send: (request) => child.send({ ...request, pcm: Array.from(request.pcm) }),
    onResponse: (listener) => {
      child.on("message", (message: unknown) => listener(responseFromJson(message)));
    },
    onExit: (listener) => {
      child.once("exit", () => listener());
    },
    kill: () => {
      child.kill();
    },
  };
}

function responseFromJson(message: unknown): VoiceTranscriptionResponse {
  if (typeof message !== "object" || message === null || !("id" in message) || typeof message.id !== "number")
    throw new Error("The host sent a message with no id.");
  if ("error" in message) {
    const failure = FAILURES.find((category) => category === message.error);
    if (!failure) throw new Error("The host sent an unknown error.");
    return { id: message.id, error: failure };
  }
  if ("probability" in message && typeof message.probability === "number")
    return { id: message.id, probability: message.probability };
  if ("speech" in message && typeof message.speech === "boolean") return { id: message.id, speech: message.speech };
  if (!("text" in message) || typeof message.text !== "string") throw new Error("The host sent no text.");
  return { id: message.id, text: message.text };
}

function noSpeechWav(sample: (index: number) => number): Uint8Array {
  const pcm = new Uint8Array(NO_SPEECH_SECONDS * WAV_BYTES_PER_SECOND);
  const view = new DataView(pcm.buffer);
  for (let index = 0; index < pcm.byteLength / 2; index += 1)
    view.setInt16(index * 2, Math.round(Math.max(-1, Math.min(1, sample(index))) * 32_767), true);
  return encodeVoiceServerWav(pcm, 16_000);
}

function words(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s']/gu, " ")
    .split(/\s+/)
    .filter(Boolean);
}

function units(text: string, language: VoiceLanguage): string[] {
  if (!CHARACTER_LANGUAGES.includes(language)) return words(text);
  return Array.from(text.replace(/[^\p{L}\p{M}\p{N}]/gu, ""));
}

function firstWord(text: string, language: VoiceLanguage): string {
  const count = CHARACTER_LANGUAGES.includes(language) ? FIRST_WORD_CHARACTERS : 1;
  return units(text, language).slice(0, count).join("");
}

function samplesFor(modelId: LocalVoiceModelId): readonly Sample[] {
  if (THAI_ONLY_MODELS.includes(modelId)) return SAMPLES.filter((sample) => sample.language === "th");
  const supportsLanguage = VOICE_MODELS.find((model) => model.id === modelId)?.supportsLanguage === true;
  return SAMPLES.filter(
    (sample) => sample.language !== "th" && (supportsLanguage || sample.language === AUTOMATIC_VOICE_LANGUAGE),
  );
}

function errorRate(expected: string, actual: string, language: VoiceLanguage): number {
  const reference = units(expected, language);
  const hypothesis = units(actual, language);
  let previous = Array.from({ length: hypothesis.length + 1 }, (_, index) => index);
  for (let row = 1; row <= reference.length; row += 1) {
    const current = [row];
    for (let column = 1; column <= hypothesis.length; column += 1) {
      const substitution = (previous[column - 1] ?? 0) + (reference[row - 1] === hypothesis[column - 1] ? 0 : 1);
      current.push(Math.min(substitution, (previous[column] ?? 0) + 1, (current[column - 1] ?? 0) + 1));
    }
    previous = current;
  }
  return (previous[hypothesis.length] ?? 0) / reference.length;
}

async function checkSmartTurn(voice: VoiceTranscriptionService, directory: string) {
  const spoken = await spokenPcm("Please open the settings and turn on dark mode.", "Samantha", directory);
  const samples = new Int16Array(spoken.buffer, spoken.byteOffset, spoken.length / 2);
  const last = samples.findLastIndex((sample) => Math.abs(sample) > 100);
  if (last < 16_000) throw new Error("The Smart Turn sample is too short.");
  const predict = (fraction: number) => {
    const length = Math.floor((last + 1) * fraction) * 2;
    const pcm = new Uint8Array(length + WAV_BYTES_PER_SECOND * 0.24);
    pcm.set(spoken.subarray(0, length));
    return Effect.runPromise(voice.predictTurnEnd(pcm));
  };
  const coldStart = await Effect.runPromise(voice.predictTurnEnd(new Uint8Array(WAV_BYTES_PER_SECOND)));
  const partial = await predict(0.7);
  const complete = await predict(1);
  const silence = await Effect.runPromise(voice.predictTurnEnd(new Uint8Array(WAV_BYTES_PER_SECOND * 8)));
  const ok =
    partial !== null && partial < 0.7 && complete !== null && complete >= 0.7 && silence !== null && silence < 0.7;
  return { sample: "smart-turn", coldStart, partial, complete, silence, ok };
}

async function main(): Promise<void> {
  const requested = process.argv.slice(2);
  const modelIds =
    requested.length === 0 ? ["parakeet-unified-en-0.6b"] : requested.filter((id) => id !== "--smart-turn");
  const unknown = modelIds.find((modelId) => !isLocalVoiceModelId(modelId));
  if (unknown) throw new Error(`Not a local dictation model: ${unknown}`);
  await mkdir(OUTPUT, { recursive: true });
  const temporary = await mkdtemp(join(OUTPUT, "openbot-transcription-smoke-"));
  const hostPath = bundleVoiceTranscriptionHost(temporary);
  const voice = new VoiceTranscriptionService({
    resourcesRoot: VOICE_RESOURCES_ROOT,
    modelDirectories: VOICE_MODEL_DIRECTORIES,
    preferences: new VoicePreferenceStore(join(temporary, "voice-preference.json")),
    apiKeys: {
      elevenlabs: new VoiceApiKeyStore({
        path: join(temporary, "voice-api-key.json"),
        cipher: { canPersist: () => false, encrypt: () => Buffer.alloc(0), decrypt: () => "" },
      }),
      groq: new VoiceApiKeyStore({
        path: join(temporary, "groq-api-key.json"),
        cipher: { canPersist: () => false, encrypt: () => Buffer.alloc(0), decrypt: () => "" },
      }),
    },
    spawnHost: () => spawnHost(hostPath),
    openStreamSocket: openScribeSocket,
  });
  const results: unknown[] = [];
  let failed = false;
  try {
    if (requested.includes("--smart-turn")) {
      const result = await checkSmartTurn(voice, temporary);
      results.push(result);
      failed ||= !result.ok;
    }
    const audio = new Map<string, Uint8Array>();
    for (const modelId of modelIds.filter(isLocalVoiceModelId)) {
      const samples = samplesFor(modelId);
      const downloadStartedAt = Date.now();
      const status = await Effect.runPromise(voice.downloadModel(modelId));
      if (status.phase !== "ready") throw new Error(`${modelId} is not ready: ${status.phase} ${status.message ?? ""}`);
      const downloadMs = Date.now() - downloadStartedAt;
      for (const sample of samples) {
        const wavBytes =
          audio.get(sample.name) ??
          encodeVoiceServerWav(await spokenPcm(sample.spoken ?? sample.text, sample.voice, temporary), 16_000);
        audio.set(sample.name, wavBytes);
        await Effect.runPromise(voice.setSettings({ modelId, language: sample.language, preferredLanguages: null }));
        const startedAt = Date.now();
        const { text } = await Effect.runPromise(voice.transcribe(wavBytes));
        const transcriptionMs = Date.now() - startedAt;
        const wer = errorRate(sample.text, text, sample.language);
        const firstWordMatches = firstWord(text, sample.language) === firstWord(sample.text, sample.language);
        const audioSeconds = (wavBytes.byteLength - 44) / WAV_BYTES_PER_SECOND;
        const longEnough = audioSeconds >= (sample.minimumSeconds ?? 0);
        const ok = wer <= MAXIMUM_WORD_ERROR_RATE && firstWordMatches && longEnough;
        failed ||= !ok;
        results.push({
          modelId,
          sample: sample.name,
          language: sample.language,
          expected: sample.text,
          text,
          wer,
          firstWord: firstWordMatches,
          audioSeconds,
          longEnough,
          ok,
          transcriptionMs,
          downloadMs,
        });
        logger.info(
          `${modelId} ${sample.name} ${audioSeconds.toFixed(1)} s: "${text}" (WER ${(wer * 100).toFixed(1)} %, ${transcriptionMs} ms)`,
        );
      }
      if (!NO_SPEECH_MODELS.includes(modelId)) continue;
      for (const language of NO_SPEECH_LANGUAGES) {
        await Effect.runPromise(voice.setSettings({ modelId, language, preferredLanguages: null }));
        for (const [name, sample] of Object.entries(NO_SPEECH_SAMPLES)) {
          const { text } = await Effect.runPromise(voice.transcribe(noSpeechWav(sample)));
          const ok = text === "";
          failed ||= !ok;
          results.push({ modelId, sample: name, language, expected: "", text, ok });
          logger.info(`${modelId} ${name} (${language}) with no speech: "${text}"`);
        }
      }
    }
    await writeFile(
      join(OUTPUT, "report.json"),
      `${JSON.stringify({ ok: !failed, at: new Date().toISOString(), maximumWordErrorRate: MAXIMUM_WORD_ERROR_RATE, results }, null, 2)}\n`,
    );
    logger.info(`Report: ${join(OUTPUT, "report.json")}`);
  } finally {
    await Effect.runPromise(voice.shutdown());
    await rm(temporary, { recursive: true, force: true });
  }
  if (failed)
    throw new Error(
      "A Smart Turn check failed or a transcription missed its first word, had too many word errors, had too little audio, or wrote words from a recording with no speech.",
    );
}

await main();
