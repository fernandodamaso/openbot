import assert from "node:assert/strict";
import { fork } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { setTimeout } from "node:timers/promises";
import {
  DEFAULT_SPEECH_SETTINGS,
  isLocalSpeechModelId,
  type LocalSpeechModelId,
  type SpeechAudio,
  type SpeechLanguage,
  type SpeechModelStatus,
  type SpeechSettings,
  type SpeechVoice,
  VOICE_TURN_PAUSES,
  type WhisperLanguage,
} from "@openbot/contracts/ipc";
import {
  POKKA_MINI_MODEL_DIRECTORY,
  POKKA_MINI_MODEL_FILES,
  POKKA_MODEL_DIRECTORY,
} from "@openbot/contracts/pokka-models";
import { SUPERTONIC_MODEL_DIRECTORY, SUPERTONIC_MODEL_FILES } from "@openbot/contracts/speech-models";
import { encodeVoiceServerWav } from "@openbot/contracts/voice-server";
import { createOpenBotLogger } from "@openbot/logging";
import { Effect } from "effect";
import { parseSpeechInput, parseSpeechSettings } from "../src/main/ipc/voice-inputs";
import { SelectionSpeech } from "../src/main/selection-speech";
import { createSpeechDefaults } from "../src/main/speech-model-default";
import { SpeechPreferenceStore } from "../src/main/speech-preference-store";
import { VoiceApiKeyStore } from "../src/main/voice-api-key-store";
import { POKKA_RUNTIME_LIBRARY } from "../src/main/voice-model-service";
import type { VoiceSpeechHostProcess, VoiceSpeechResponse } from "../src/main/voice-speech-protocol";
import { VoiceSpeechService } from "../src/main/voice-speech-service";
import { bundleVoiceSpeechHost } from "./voice-model-support";

const RESOURCES_ROOT = resolve(".openbot-build/voice");
const NO_CIPHER = { canPersist: () => false, encrypt: () => Buffer.alloc(0), decrypt: () => "" };
const OUTPUT = resolve(".openbot-build/voice-speech-smoke");
const ELECTRON = resolve("node_modules/electron/dist/Electron.app/Contents/MacOS/Electron");

const logger = createOpenBotLogger("voice-speech-smoke");

const SAMPLES: readonly {
  name: string;
  language: SpeechLanguage;
  voice: SpeechVoice;
  text: string;
  startOfVoiceReply?: boolean;
}[] = [
  {
    name: "voice-reply-en-f1",
    language: "en",
    voice: "F1",
    text: "Friday morning.",
    startOfVoiceReply: true,
  },
  {
    name: "en-f1",
    language: "en",
    voice: "F1",
    text: "I found two failing tests. Both read the old settings file, so I updated the fixture and they pass now.",
  },
  {
    name: "pl-m1",
    language: "pl",
    voice: "M1",
    text: "Znalazłem dwa testy, które nie przechodzą. Poprawiłem plik z danymi i teraz oba działają.",
  },
];

function spawnHost(hostPath: string): VoiceSpeechHostProcess {
  const child = fork(hostPath, [], {
    execPath: ELECTRON,
    env: { ...process.env, ELECTRON_RUN_AS_NODE: "1", NODE_PATH: resolve("node_modules") },
    serialization: "json",
    stdio: "inherit",
  });
  return {
    send: (request) => child.send(request),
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

function responseFromJson(message: unknown): VoiceSpeechResponse {
  if (typeof message !== "object" || message === null || !("id" in message) || typeof message.id !== "number")
    throw new Error("The host sent a message with no id.");
  if ("error" in message) {
    const error = message.error;
    if (error === "runtime-unavailable" || error === "model-load-failed" || error === "inference-failed")
      return { id: message.id, error };
    throw new Error("The host sent an unknown error.");
  }
  if (!("pcm" in message) || typeof message.pcm !== "object" || message.pcm === null)
    throw new Error("The host sent no audio.");
  if (!("sampleRate" in message) || typeof message.sampleRate !== "number")
    throw new Error("The host sent no sample rate.");
  const bytes = Object.values(message.pcm);
  if (!bytes.every((byte) => typeof byte === "number")) throw new Error("The host sent audio that is not bytes.");
  return { id: message.id, pcm: Uint8Array.from(bytes), sampleRate: message.sampleRate };
}

function levels({ pcm, sampleRate }: SpeechAudio) {
  const view = new DataView(pcm.buffer, pcm.byteOffset, pcm.byteLength);
  let loudest = 0;
  let onsetMs: number | undefined;
  let tailMs: number | undefined;
  for (let offset = 0; offset + 1 < pcm.byteLength; offset += 2) {
    const level = Math.abs(view.getInt16(offset, true)) / 32_768;
    loudest = Math.max(loudest, level);
    if (level >= 0.005) {
      onsetMs ??= Math.round((offset * 500) / sampleRate);
      tailMs = Math.round(((pcm.byteLength - offset - 2) * 500) / sampleRate);
    }
  }
  return { loudest, onsetMs, tailMs };
}

async function writeEmptyFiles(directory: string, names: readonly string[]): Promise<void> {
  for (const name of names) {
    await mkdir(dirname(join(directory, name)), { recursive: true });
    await writeFile(join(directory, name), "");
  }
}

async function checkDefaultModel(root: string): Promise<number> {
  const withLibrary = join(root, "with-library");
  await writeEmptyFiles(join(withLibrary, "runtime"), [POKKA_RUNTIME_LIBRARY]);
  const modelDirectories = (name: string): Record<LocalSpeechModelId, string> => ({
    "supertonic-3": join(root, name, SUPERTONIC_MODEL_DIRECTORY),
    "pokka-mini": join(root, name, POKKA_MINI_MODEL_DIRECTORY),
    pokka: join(root, name, POKKA_MODEL_DIRECTORY),
  });
  const appleMac = { platform: "darwin", arch: "arm64" } as const;
  const intelMac = { platform: "darwin", arch: "x64" } as const;
  const windows = { platform: "win32", arch: "x64" } as const;
  const linux = { platform: "linux", arch: "x64" } as const;
  const defaultsFor = (
    computer: { platform: NodeJS.Platform; arch: string },
    languages: readonly WhisperLanguage[],
    options: { resourcesRoot?: string; models?: string } = {},
  ) =>
    createSpeechDefaults({
      ...computer,
      resourcesRoot: options.resourcesRoot ?? withLibrary,
      modelDirectories: modelDirectories(options.models ?? "no-models"),
      languages: () => languages,
    });
  const expected: readonly [{ platform: NodeJS.Platform; arch: string }, readonly WhisperLanguage[], string][] = [
    [appleMac, ["en"], "pokka-mini"],
    [intelMac, ["en"], "pokka-mini"],
    [windows, ["en"], "pokka-mini"],
    [linux, ["en", "de"], "pokka-mini"],
    [appleMac, ["pl"], "pokka"],
    [appleMac, ["en", "pl"], "pokka"],
    [intelMac, ["pl"], "supertonic-3"],
    [windows, ["pl"], "supertonic-3"],
    [linux, ["en", "pl"], "supertonic-3"],
    [appleMac, ["no"], "supertonic-3"],
    [appleMac, ["ja"], "supertonic-3"],
  ];
  for (const [computer, languages, modelId] of expected)
    assert.equal(
      defaultsFor(computer, languages)().modelId,
      modelId,
      `${computer.platform} ${computer.arch} ${languages.join(",")}`,
    );
  assert.equal(defaultsFor(appleMac, ["en"], { resourcesRoot: join(root, "no-library") })().modelId, "supertonic-3");

  const installed = modelDirectories("installed");
  await writeEmptyFiles(
    installed["supertonic-3"],
    SUPERTONIC_MODEL_FILES.map((file) => file.name),
  );
  const upgraded = defaultsFor(appleMac, ["en"], { models: "installed" });
  assert.deepEqual(upgraded(), { modelId: "supertonic-3", recommendedModelId: "pokka-mini" });
  await writeEmptyFiles(
    installed["pokka-mini"],
    POKKA_MINI_MODEL_FILES.map((file) => file.name),
  );
  assert.equal(upgraded().modelId, "supertonic-3");
  assert.equal(defaultsFor(appleMac, ["en"], { models: "installed" })().modelId, "pokka-mini");

  let languages: readonly WhisperLanguage[] = ["en"];
  const defaults = createSpeechDefaults({
    ...appleMac,
    resourcesRoot: withLibrary,
    modelDirectories: modelDirectories("no-models"),
    languages: () => languages,
  });
  const path = join(root, "default-preference.json");
  const load = async () => {
    const store = new SpeechPreferenceStore(path, defaults);
    await Effect.runPromise(store.load());
    return store;
  };
  const unsaved = await load();
  assert.equal(unsaved.get().modelId, "pokka-mini");
  languages = ["pl"];
  assert.equal(unsaved.get().modelId, "pokka");
  await Effect.runPromise(unsaved.set({ ...unsaved.get(), readReplies: true }));
  languages = ["en"];
  assert.equal((await load()).get().modelId, "pokka");
  await Effect.runPromise(unsaved.set({ ...unsaved.get(), modelId: "supertonic-3" }));
  assert.equal((await load()).get().modelId, "supertonic-3");
  await writeFile(path, JSON.stringify({ version: 1, readReplies: true, voice: "M3" }));
  const older = (await load()).get();
  assert.equal(older.modelId, "supertonic-3");
  assert.equal(older.voice, "M3");
  return expected.length;
}

function checkKeptReaderModel(): (LocalSpeechModelId | null)[] {
  let defaultModelId: LocalSpeechModelId = "pokka-mini";
  const kept: (LocalSpeechModelId | null)[] = [];
  const unused = () => assert.fail("The kept model check does not read text.");
  const webContents = {
    getURL: unused,
    isDestroyed: () => false,
    isLoadingMainFrame: () => false,
    mainFrame: { detached: false, isDestroyed: () => false },
    on: () => undefined,
    send: unused,
  };
  const reader = new SelectionSpeech({
    available: true,
    getMainWindow: () => ({ webContents, once: () => undefined, isDestroyed: () => false }),
    presentMainWindow: unused,
    read: unused,
    popup: null,
    locale: () => "en",
    shortcuts: { isRegistered: () => false, register: () => true, unregister: () => undefined },
    shortcutInUse: () => false,
    watchKeyDown: () => null,
    speech: {
      getDefaults: () => ({ modelId: defaultModelId, recommendedModelId: defaultModelId }),
      getSettings: () => ({ ...DEFAULT_SPEECH_SETTINGS }),
      noteSelectionReading: unused,
      prepareLocalModel: unused,
      savedKeys: unused,
      setKeepLoaded: (modelId) => kept.push(modelId),
      speakCloud: unused,
      speakLocal: unused,
    },
    notify: unused,
  });
  const keptAfter = (modelId: LocalSpeechModelId) => {
    defaultModelId = modelId;
    reader.refreshKeptModel();
    return kept.at(-1);
  };
  assert.equal(keptAfter("pokka"), null, "the reader is off");
  reader.configure({ shortcut: null, controls: null, keepLoaded: true });
  assert.equal(kept.at(-1), "pokka", "the reader is on");
  assert.equal(keptAfter("pokka-mini"), "pokka-mini", "the default model changed");
  const { speed, voice, elevenLabsVoice, xaiVoice } = DEFAULT_SPEECH_SETTINGS;
  const controls = { modelId: "supertonic-3", speed, voice, elevenLabsVoice, xaiVoice } as const;
  reader.configure({ shortcut: null, controls, keepLoaded: true });
  assert.equal(keptAfter("pokka"), "supertonic-3", "the person chose a model");
  reader.configure({ shortcut: null, controls: null, keepLoaded: false });
  assert.equal(keptAfter("pokka-mini"), null, "Keep the model loaded is off");
  reader.destroy();
  assert.equal(keptAfter("pokka"), null, "the reader is closed");
  return kept;
}

async function checkAutoInstall(root: string): Promise<LocalSpeechModelId[]> {
  await mkdir(root, { recursive: true });
  const languages: readonly WhisperLanguage[] = ["en"];
  const modelDirectories: Record<LocalSpeechModelId, string> = {
    "supertonic-3": join(root, SUPERTONIC_MODEL_DIRECTORY),
    "pokka-mini": join(root, POKKA_MINI_MODEL_DIRECTORY),
    pokka: join(root, POKKA_MODEL_DIRECTORY),
  };
  const preferences = new SpeechPreferenceStore(
    join(root, "speech-preference.json"),
    createSpeechDefaults({
      platform: "darwin",
      arch: "arm64",
      resourcesRoot: RESOURCES_ROOT,
      modelDirectories,
      languages: () => languages,
    }),
  );
  const speech = new VoiceSpeechService({
    resourcesRoot: RESOURCES_ROOT,
    modelDirectories,
    preferences,
    spawnHost: () => {
      throw new Error("The download check does not read text.");
    },
    apiKeys: {
      elevenlabs: new VoiceApiKeyStore({ path: join(root, "elevenlabs-key.json"), cipher: NO_CIPHER }),
      xai: new VoiceApiKeyStore({ path: join(root, "xai-key.json"), cipher: NO_CIPHER }),
    },
    modelFetch: () => Promise.reject(new Error("No network in this check.")),
    autoInstall: { enabled: () => true, suppressedPath: join(root, "speech-auto-install-disabled") },
  });
  const started: LocalSpeechModelId[] = [];
  let ended = Promise.withResolvers<void>();
  speech.on("localModelStatus", (status) => {
    if (status.phase === "downloading" && isLocalSpeechModelId(status.modelId)) started.push(status.modelId);
    if (status.phase === "missing") ended.resolve();
  });
  const save = (change: Partial<SpeechSettings>) =>
    Effect.runPromise(speech.setSettings({ ...speech.getSettings(), ...change }));
  const ensure = async (expected: LocalSpeechModelId | null, reason: string) => {
    started.length = 0;
    ended = Promise.withResolvers<void>();
    await Effect.runPromise(speech.ensureDefaultModel());
    await (expected ? ended.promise : setTimeout(100));
    assert.deepEqual(started, expected ? [expected] : [], reason);
    if (expected) installed.push(expected);
  };
  const installed: LocalSpeechModelId[] = [];
  try {
    await ensure(null, "Read replies aloud is off");
    await save({ readReplies: true });
    await ensure("pokka-mini", "the default model of this computer");
    await save({ autoUpdateModel: false });
    await ensure(null, "automatic updates are off");
    await save({ autoUpdateModel: true, modelId: "pokka" });
    await ensure(null, "a chosen model that is not the default");
    await save({ modelId: "supertonic-3" });
    await ensure("supertonic-3", "the default of earlier versions");
    await save({ modelId: "pokka-mini" });
    await Effect.runPromise(speech.removeModel("supertonic-3"));
    await ensure("pokka-mini", "the removed model is not the selected model");
    await Effect.runPromise(speech.removeModel("pokka-mini"));
    await ensure(null, "the person removed the default model");
  } finally {
    await Effect.runPromise(speech.shutdown());
  }
  return installed;
}

async function main(): Promise<void> {
  await mkdir(OUTPUT, { recursive: true });
  const preferencesDirectory = await mkdtemp(join(tmpdir(), "openbot-speech-smoke-"));
  const preferencesPath = join(preferencesDirectory, "speech-preference.json");
  const preferences = new SpeechPreferenceStore(preferencesPath);
  const freshModel = process.argv.includes("--fresh-model");
  const hostPath = bundleVoiceSpeechHost(preferencesDirectory);
  const speechRoot = freshModel ? preferencesDirectory : RESOURCES_ROOT;
  const speech = new VoiceSpeechService({
    resourcesRoot: RESOURCES_ROOT,
    modelDirectories: {
      "supertonic-3": join(speechRoot, SUPERTONIC_MODEL_DIRECTORY),
      "pokka-mini": join(speechRoot, POKKA_MINI_MODEL_DIRECTORY),
      pokka: join(speechRoot, POKKA_MODEL_DIRECTORY),
    },
    preferences,
    spawnHost: () => spawnHost(hostPath),
    apiKeys: {
      elevenlabs: new VoiceApiKeyStore({ path: join(preferencesDirectory, "elevenlabs-key.json"), cipher: NO_CIPHER }),
      xai: new VoiceApiKeyStore({ path: join(preferencesDirectory, "xai-key.json"), cipher: NO_CIPHER }),
    },
  });
  const results: unknown[] = [];
  try {
    const defaultModelCases = await checkDefaultModel(join(preferencesDirectory, "default-model"));
    const autoInstalled = await checkAutoInstall(join(preferencesDirectory, "auto-install"));
    const keptReaderModels = checkKeptReaderModel();
    const defaultPauseMs = preferences.get().turnPauseMs;
    if (defaultPauseMs !== 1_500) throw new Error("The default pause changed.");
    const savedPauses: number[] = [];
    for (const turnPauseMs of [99, 750.5, 10_001, Number.NaN, Number.POSITIVE_INFINITY, "750"]) {
      assert.throws(() => parseSpeechSettings({ ...DEFAULT_SPEECH_SETTINGS, turnPauseMs }));
    }
    for (const turnPauseMs of [100, 750, 1_234, 10_000, ...VOICE_TURN_PAUSES]) {
      await Effect.runPromise(speech.setSettings(parseSpeechSettings({ ...DEFAULT_SPEECH_SETTINGS, turnPauseMs })));
      const restored = new SpeechPreferenceStore(preferencesPath);
      await Effect.runPromise(restored.load());
      const saved = restored.get().turnPauseMs;
      if (saved !== turnPauseMs) throw new Error(`The saved pause changed from ${turnPauseMs} to ${saved} ms.`);
      savedPauses.push(saved);
    }
    const replySettings = { ...DEFAULT_SPEECH_SETTINGS, modelId: "elevenlabs-flash-v2.5" } as const;
    if (!freshModel) await Effect.runPromise(speech.setSettings(replySettings));
    const downloadStartedAt = Date.now();
    let downloads = 0;
    const prepare = () => Effect.runPromise(speech.prepareLocalModel(() => downloads++));
    const downloading = Promise.withResolvers<boolean>();
    const onStatus = (status: SpeechModelStatus) => {
      if (status.phase === "downloading") downloading.resolve(true);
    };
    if (freshModel) speech.on("modelStatus", onStatus);
    const first = prepare();
    if (freshModel) {
      assert.equal(await Promise.race([downloading.promise, first]), true);
      speech.off("modelStatus", onStatus);
      await Effect.runPromise(speech.setSettings(replySettings));
    }
    assert.equal(await first, "ready");
    const downloadMs = Date.now() - downloadStartedAt;
    if (freshModel) assert.equal(downloads, 1);
    const firstDownloads = downloads;
    assert.equal(await prepare(), "ready");
    assert.equal(downloads, firstDownloads);
    const selected = await Effect.runPromise(
      speech.speakLocal({ text: "Read this selection.", language: "en", selectionSpeed: 2 }),
    );
    const { loudest: peak, onsetMs, tailMs } = levels(selected);
    assert.ok(peak >= 0.05);
    assert.ok(onsetMs !== undefined && onsetMs >= 40 && onsetMs <= 150);
    assert.ok(tailMs !== undefined && tailMs >= 80 && tailMs <= 250);
    assert.deepEqual(speech.getSettings(), replySettings);
    assert.equal((await Effect.runPromise(speech.getModelStatus())).modelId, replySettings.modelId);
    const selection = {
      downloads,
      switchedReplyModelWhileDownloading: freshModel,
      replyModel: replySettings.modelId,
      peak,
      onsetMs,
      tailMs,
      sampleRate: selected.sampleRate,
    };
    await Effect.runPromise(speech.setSettings(DEFAULT_SPEECH_SETTINGS));
    const status = await Effect.runPromise(speech.downloadModel());
    if (status.phase !== "ready") throw new Error(`The model is not ready: ${status.phase} ${status.message ?? ""}`);
    await Effect.runPromise(speech.warm());
    for (const sample of SAMPLES) {
      await Effect.runPromise(
        speech.setSettings({
          ...DEFAULT_SPEECH_SETTINGS,
          readReplies: true,
          voice: sample.voice,
        }),
      );
      const startedAt = Date.now();
      const input = parseSpeechInput({
        text: sample.text,
        language: sample.language,
        startOfVoiceReply: sample.startOfVoiceReply,
        localOnly: sample.startOfVoiceReply,
      });
      const audio = await Effect.runPromise(speech.speak(input));
      const synthesisMs = Date.now() - startedAt;
      const seconds = audio.pcm.byteLength / 2 / audio.sampleRate;
      const { loudest, onsetMs, tailMs } = levels(audio);
      if (seconds < 0.5 || loudest < 0.05 || onsetMs === undefined || tailMs === undefined)
        throw new Error(`${sample.name} is silent or too short.`);
      const [shortestOnsetMs, longestOnsetMs] = sample.startOfVoiceReply ? [20, 80] : [40, 150];
      if (onsetMs < shortestOnsetMs || onsetMs > longestOnsetMs)
        throw new Error(`${sample.name} needs a short pause before speech. Got ${onsetMs}ms.`);
      if (tailMs < 80 || tailMs > 250)
        throw new Error(`${sample.name} needs a short pause after speech. Got ${tailMs}ms.`);
      const file = join(OUTPUT, `${sample.name}.wav`);
      await writeFile(file, encodeVoiceServerWav(audio.pcm, audio.sampleRate));
      results.push({
        ...sample,
        file,
        sampleRate: audio.sampleRate,
        seconds,
        peak: loudest,
        synthesisMs,
        onsetMs,
        tailMs,
      });
      logger.info(`${sample.name}: ${seconds.toFixed(1)}s of audio in ${synthesisMs}ms.`);
    }
    await writeFile(
      join(OUTPUT, "report.json"),
      `${JSON.stringify({ ok: true, at: new Date().toISOString(), defaultModelCases, autoInstalled, keptReaderModels, defaultPauseMs, savedPauses, downloadMs, selection, results }, null, 2)}\n`,
    );
    logger.info(`Report: ${join(OUTPUT, "report.json")}`);
  } finally {
    await Effect.runPromise(speech.shutdown());
    await rm(preferencesDirectory, { recursive: true, force: true });
  }
}

await main();
