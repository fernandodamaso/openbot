import { createHash } from "node:crypto";
import { EventEmitter } from "node:events";
import { createReadStream, existsSync } from "node:fs";
import { mkdir, open, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { availableParallelism } from "node:os";
import { dirname, join } from "node:path";
import type { LocalSpeechModelId, LocalVoiceModelId, VoiceModelStatus } from "@openbot/contracts/ipc";
import { POKKA_MINI_MODEL_FILES, POKKA_MODEL_FILES } from "@openbot/contracts/pokka-models";
import {
  LOMASUB_OPEN_MODEL_FILES,
  PARAKEET_MODEL_FILES,
  PARAKEET_ULTRA_MODEL_FILES,
  PARAKEET_UNIFIED_MODEL_FILES,
  QWEN3_ASR_MODEL_FILES,
  SENSE_VOICE_MODEL_FILES,
  SUPERTONIC_MODEL_FILES,
  WHISPER_TURBO_MODEL_FILES,
  ZIPFORMER_THAI_MODEL_FILES,
} from "@openbot/contracts/speech-models";
import { sourceText } from "@openbot/i18n/source";
import { createOpenBotLogger } from "@openbot/logging";
import { Effect, Exit, Fiber, Option, Result, Schema, Scope, Stream } from "effect";
import { causeHelpers } from "../backend/effect-boundary";

const logger = createOpenBotLogger("voice-model-service");

export const VOICE_RUNTIME_ADDON = "sherpa-onnx.node";
export const VOICE_SPEECH_DETECTOR = "silero_vad_v5.onnx";
export const POKKA_RUNTIME_LIBRARY =
  process.platform === "darwin" ? "libpokka.dylib" : process.platform === "win32" ? "pokka.dll" : "libpokka.so";

export const VOICE_SESSION_CONFIGS = {
  "no-arena.cfg": "EnableCpuMemArena=0\n",
} as const;
export type VoiceSessionConfig = keyof typeof VOICE_SESSION_CONFIGS | "";

export const TRANSCRIPTION_SESSION_CONFIGS: Readonly<Record<LocalVoiceModelId, VoiceSessionConfig>> = {
  tinyasr: "",
  "parakeet-tdt-0.6b-v3": "no-arena.cfg",
  "parakeet-unified-en-0.6b": "no-arena.cfg",
  "bark-3.0-plus": "no-arena.cfg",
  "whisper-turbo": "",
  "cohere-transcribe-03-2026": "",
  "parakeet-ultra": "no-arena.cfg",
  "qwen3-asr-0.6b": "",
  "sense-voice-small": "no-arena.cfg",
  "zipformer-thai": "no-arena.cfg",
  "lomasub-open": "",
  "cohere-transcribe-2-nano": "",
};
export const SPEECH_SESSION_CONFIG: VoiceSessionConfig = "no-arena.cfg";

export const SPEECH_HOST_THREADS = 4;

export function transcriptionHostThreads(processors = availableParallelism()): number {
  return Math.min(processors, 6, Math.max(4, Math.floor(processors / 2)));
}

export interface VoiceModelFile {
  name: string;
  url: string;
  bytes: number;
  sha256: string;
}

const BARK_PLUS_MODEL_REVISION = "5f95a80a9da9d392a38df8e9a6609e25be643d07";
const BARK_PLUS_MODEL_BASE_URL = `https://huggingface.co/velddev/Underdog-Bark-3.0-Plus-sherpa-onnx/resolve/${BARK_PLUS_MODEL_REVISION}`;

export const BARK_PLUS_MODEL_DIRECTORY = "bark-3.0-plus-int8";

const BARK_PLUS_MODEL_FILES: readonly VoiceModelFile[] = [
  {
    name: "encoder.int8.onnx",
    url: `${BARK_PLUS_MODEL_BASE_URL}/encoder.int8.onnx`,
    bytes: 630_748_318,
    sha256: "c32c6964e13877500701f1699d2fa92a7f6bc3cd700370ba884c09901c183a16",
  },
  {
    name: "decoder.int8.onnx",
    url: `${BARK_PLUS_MODEL_BASE_URL}/decoder.int8.onnx`,
    bytes: 47_658_545,
    sha256: "89a081f0cf1500ec64e8a45f24f0bc10d1224aa334191e7f7e6f3226365b06b8",
  },
  {
    name: "joiner.int8.onnx",
    url: `${BARK_PLUS_MODEL_BASE_URL}/joiner.int8.onnx`,
    bytes: 6_123_465,
    sha256: "b8fe34824c5d2ec077489e4b4f66907cb47a971e1d34fe96915e9e5427df3c89",
  },
  {
    name: "tokens.txt",
    url: `${BARK_PLUS_MODEL_BASE_URL}/tokens.txt`,
    bytes: 93_939,
    sha256: "d58544679ea4bc6ac563d1f545eb7d474bd6cfa467f0a6e2c1dc1c7d37e3c35d",
  },
];

const COHERE_TRANSCRIBE_MODEL_REVISION = "156a470cf08eefe706a0004f3c52d9ee567ca7a0";
const COHERE_TRANSCRIBE_MODEL_BASE_URL = `https://huggingface.co/csukuangfj2/sherpa-onnx-cohere-transcribe-14-lang-int8-2026-04-01/resolve/${COHERE_TRANSCRIBE_MODEL_REVISION}`;

export const COHERE_TRANSCRIBE_MODEL_DIRECTORY = "cohere-transcribe-14-lang-int8";

const COHERE_TRANSCRIBE_MODEL_FILES: readonly VoiceModelFile[] = [
  {
    name: "encoder.int8.onnx",
    url: `${COHERE_TRANSCRIBE_MODEL_BASE_URL}/encoder.int8.onnx`,
    bytes: 3_090_822,
    sha256: "cf704f8cfa90e3f0a76f9ffc05998bdf00ba9ae983192c14a85a3a5eb008b367",
  },
  {
    name: "encoder.int8.onnx.data",
    url: `${COHERE_TRANSCRIBE_MODEL_BASE_URL}/encoder.int8.onnx.data`,
    bytes: 2_731_503_072,
    sha256: "bcf1b7148c8518ae52df1ad2d2fc2b4e89261ea23e6c874eef1d9f55bcbaa4a3",
  },
  {
    name: "decoder.int8.onnx",
    url: `${COHERE_TRANSCRIBE_MODEL_BASE_URL}/decoder.int8.onnx`,
    bytes: 153_250_705,
    sha256: "8372ca6c8ff4db8b916ca3592f5c757a715e691b9edec751ba19b29fc854baf9",
  },
  {
    name: "tokens.txt",
    url: `${COHERE_TRANSCRIBE_MODEL_BASE_URL}/tokens.txt`,
    bytes: 207_437,
    sha256: "013ede043ae2480e3a9205cc34550d9686100cc682bacc90f702facdfbb93035",
  },
];

const COHERE_NANO_MODEL_REVISION = "9bff1a1247b6d156ed361deecbebbc644faeba79";
const COHERE_NANO_MODEL_BASE_URL = `https://huggingface.co/Sporer/sherpa-onnx-cohere-transcribe-2.0-nano-int8/resolve/${COHERE_NANO_MODEL_REVISION}`;

export const COHERE_NANO_MODEL_DIRECTORY = "cohere-transcribe-2-nano-int8";

const COHERE_NANO_MODEL_FILES: readonly VoiceModelFile[] = [
  {
    name: "encoder.int8.onnx",
    url: `${COHERE_NANO_MODEL_BASE_URL}/encoder.onnx`,
    bytes: 2_434_985,
    sha256: "c4ef6ee9a3f15c99b3ee709de848e1336fc1cc4d64480ab2edae7abecf9bf76c",
  },
  {
    name: "encoder.onnx.data",
    url: `${COHERE_NANO_MODEL_BASE_URL}/encoder.onnx.data`,
    bytes: 371_791_872,
    sha256: "3598ea22525ec29c7a4f59b13833fd98c68efb9df9cb84702de1c848307ddece",
  },
  {
    name: "decoder.int8.onnx",
    url: `${COHERE_NANO_MODEL_BASE_URL}/decoder.onnx`,
    bytes: 452_998,
    sha256: "0550d6079c2e8e8dcf459efc915d31592a711d627bf4e480d1ae7bb74d160a4f",
  },
  {
    name: "decoder.onnx.data",
    url: `${COHERE_NANO_MODEL_BASE_URL}/decoder.onnx.data`,
    bytes: 143_052_800,
    sha256: "edcf36a57a2e885e1c1b0af3748481a068bc768226ec23b06d9307e14482a866",
  },
  {
    name: "tokens.txt",
    url: `${COHERE_NANO_MODEL_BASE_URL}/tokens.txt`,
    bytes: 207_432,
    sha256: "21ab6cd6f8e45f78021764f2e904e66434ff3a82508463a7f0a218eada320899",
  },
];

type DownloadedModelId = Exclude<LocalVoiceModelId, "tinyasr"> | LocalSpeechModelId;

const VOICE_MODEL_FILES: Record<DownloadedModelId, readonly VoiceModelFile[]> = {
  "parakeet-tdt-0.6b-v3": PARAKEET_MODEL_FILES,
  "parakeet-unified-en-0.6b": PARAKEET_UNIFIED_MODEL_FILES,
  "bark-3.0-plus": BARK_PLUS_MODEL_FILES,
  "whisper-turbo": WHISPER_TURBO_MODEL_FILES,
  "cohere-transcribe-03-2026": COHERE_TRANSCRIBE_MODEL_FILES,
  "parakeet-ultra": PARAKEET_ULTRA_MODEL_FILES,
  "qwen3-asr-0.6b": QWEN3_ASR_MODEL_FILES,
  "sense-voice-small": SENSE_VOICE_MODEL_FILES,
  "zipformer-thai": ZIPFORMER_THAI_MODEL_FILES,
  "lomasub-open": LOMASUB_OPEN_MODEL_FILES,
  "cohere-transcribe-2-nano": COHERE_NANO_MODEL_FILES,
  "supertonic-3": SUPERTONIC_MODEL_FILES,
  "pokka-mini": POKKA_MINI_MODEL_FILES,
  pokka: POKKA_MODEL_FILES,
};

export function hasVoiceModelFiles(modelId: DownloadedModelId, directory: string): boolean {
  return VOICE_MODEL_FILES[modelId].every((file) => existsSync(join(directory, file.name)));
}

const RETIRED_MODEL_FILES: Partial<Record<DownloadedModelId, readonly string[]>> = {
  "whisper-turbo": ["turbo-decoder.int8.onnx"],
};

type VoiceModelFileVersion = Pick<VoiceModelFile, "bytes" | "sha256">;

const PREVIOUS_MODEL_FILES: Partial<Record<DownloadedModelId, Readonly<Record<string, VoiceModelFileVersion>>>> = {
  "parakeet-tdt-0.6b-v3": {
    "encoder.int8.onnx": {
      bytes: 652_184_281,
      sha256: "acfc2b4456377e15d04f0243af540b7fe7c992f8d898d751cf134c3a55fd2247",
    },
    "decoder.int8.onnx": {
      bytes: 11_845_275,
      sha256: "179e50c43d1a9de79c8a24149a2f9bac6eb5981823f2a2ed88d655b24248db4e",
    },
    "joiner.int8.onnx": {
      bytes: 6_355_277,
      sha256: "3164c13fc2821009440d20fcb5fdc78bff28b4db2f8d0f0b329101719c0948b3",
    },
  },
};

export type DownloadedModelStatus<Id extends DownloadedModelId> = Omit<VoiceModelStatus, "modelId"> & { modelId: Id };

interface VoiceModelEvents<Id extends DownloadedModelId> {
  status: [status: DownloadedModelStatus<Id>];
}

interface VoiceModelServiceOptions<Id extends DownloadedModelId> {
  modelId: Id;
  directory: string;
  fetch?: ((input: string | URL | Request, init?: RequestInit) => Promise<Response>) | undefined;
  autoUpdateEnabled?: (() => boolean) | undefined;
}

const VERIFIED_CACHE_FILE = ".verified.json";
const VERIFIED_CACHE_VERSION = 1;

interface VerifiedFile {
  size: number;
  mtimeMs: number;
  sha256: string;
  previous: boolean;
}

const PersistedVerifiedEntrySchema = Schema.Struct({
  size: Schema.Finite,
  mtimeMs: Schema.Finite,
  sha256: Schema.String,
});

const PersistedVerifiedCacheSchema = Schema.Struct({
  version: Schema.Literal(VERIFIED_CACHE_VERSION),
  modelId: Schema.String,
  directory: Schema.String,
  files: Schema.Record(Schema.String, PersistedVerifiedEntrySchema),
});

type PersistedVerifiedEntry = typeof PersistedVerifiedEntrySchema.Type;
type PersistedVerifiedCache = typeof PersistedVerifiedCacheSchema.Type;

const decodePersistedVerifiedCache = Schema.decodeUnknownOption(Schema.fromJsonString(PersistedVerifiedCacheSchema));

function parsePersistedVerifiedCache(
  raw: string,
  modelId: string,
  directory: string,
): Map<string, PersistedVerifiedEntry> {
  const entries = new Map<string, PersistedVerifiedEntry>();
  const decoded = decodePersistedVerifiedCache(raw);
  if (Option.isNone(decoded)) return entries;
  if (decoded.value.modelId !== modelId || decoded.value.directory !== directory) return entries;
  for (const [name, entry] of Object.entries(decoded.value.files)) entries.set(name, entry);
  return entries;
}

export class VoiceModelService<Id extends DownloadedModelId> extends EventEmitter<VoiceModelEvents<Id>> {
  readonly modelId: Id;
  readonly #directory: string;
  readonly #files: readonly VoiceModelFile[];
  readonly #totalBytes: number;
  readonly #fetch: (input: string | URL | Request, init?: RequestInit) => Promise<Response>;
  readonly #autoUpdateEnabled: () => boolean;
  readonly #verified = new Map<string, VerifiedFile>();
  readonly #persisted = new Map<string, PersistedVerifiedEntry>();
  #persistedLoaded = false;
  #status: Omit<VoiceModelStatus, "modelId"> = { phase: "missing", progress: null, message: null };
  #preparation: Fiber.Fiber<DownloadedModelStatus<Id>, VoiceOperationError> | null = null;
  #completenessCheck: Fiber.Fiber<boolean, VoiceOperationError> | null = null;
  #removal: Fiber.Fiber<DownloadedModelStatus<Id>, VoiceOperationError> | null = null;
  readonly #scope = Scope.makeUnsafe();
  #abortController: AbortController | null = null;
  #replacement: { fiber: Fiber.Fiber<void>; controller: AbortController } | null = null;
  #triedToReplace = false;
  #stopping = false;
  #cancelled = false;
  #backgroundOnly = false;

  constructor(options: VoiceModelServiceOptions<Id>) {
    super();
    this.modelId = options.modelId;
    this.#directory = options.directory;
    this.#files = VOICE_MODEL_FILES[this.modelId];
    this.#totalBytes = this.#files.reduce((total, file) => total + file.bytes, 0);
    this.#fetch = options.fetch ?? fetch;
    this.#autoUpdateEnabled = options.autoUpdateEnabled ?? (() => true);
  }

  get directory(): string {
    return this.#directory;
  }

  readonly getStatus = Effect.fn("VoiceModel.getStatus")(function* (this: VoiceModelService<Id>) {
    if (this.#status.phase === "downloading" || this.#removal) return this.#copyStatus();
    if (this.#status.phase === "error" && !(yield* this.#isComplete())) return this.#copyStatus();
    return yield* this.#readStatus();
  }).bind(this);

  readonly removeRetiredFiles = Effect.fn("VoiceModel.removeRetiredFiles")(function* (this: VoiceModelService<Id>) {
    const retired = (RETIRED_MODEL_FILES[this.modelId] ?? [])
      .map((name) => join(this.#directory, name))
      .filter((path) => existsSync(path));
    if (retired.length === 0) return;
    if (this.#files.some((file) => !existsSync(join(this.#directory, file.name)))) return;
    if (!(yield* this.#isComplete())) return;
    for (const path of retired) yield* voiceIO(() => rm(path, { force: true }));
  }).bind(this);

  readonly prepare = Effect.fn("VoiceModel.prepare")(function* (
    this: VoiceModelService<Id>,
    options?: { background?: boolean | undefined },
  ) {
    const background = options?.background === true;
    if (this.#removal) yield* Fiber.await(this.#removal);
    if (this.#preparation) {
      if (!background) this.#backgroundOnly = false;
      return yield* Fiber.join(this.#preparation);
    }
    this.#cancelled = false;
    this.#backgroundOnly = background;
    const fiber = yield* Effect.forkIn(
      Effect.gen({ self: this }, function* () {
        if (yield* this.#isComplete()) {
          if (this.#status.phase !== "ready") this.#setStatus({ phase: "ready", progress: 100, message: null });
          yield* this.#replacePreviousFiles();
          return this.#copyStatus();
        }
        if (this.#stopping) {
          if (!this.#backgroundOnly)
            this.#setStatus({ phase: "error", progress: null, message: sourceText("error.voice.downloadStopped") });
          return this.#copyStatus();
        }
        if (this.#cancelled) {
          this.#setStatus({ phase: "missing", progress: null, message: null });
          return this.#copyStatus();
        }
        const controller = new AbortController();
        this.#abortController = controller;
        this.#setStatus({ phase: "downloading", progress: 0, message: null });
        const downloaded = yield* Effect.result(
          Effect.gen({ self: this }, function* () {
            yield* voiceIO(() => mkdir(this.#directory, { recursive: true, mode: 0o700 }));
            let completedBytes = 0;
            for (const file of this.#files) {
              const path = join(this.#directory, file.name);
              if (!(yield* this.#isVerified(file))) {
                yield* voiceIO(() => rm(path, { force: true }));
                yield* this.#download(file, path, controller.signal, completedBytes);
              }
              completedBytes += file.bytes;
            }
            this.#setStatus({ phase: "ready", progress: 100, message: null });
          }).pipe(Effect.ensuring(Effect.sync(() => controller.abort()))),
        );
        if (Result.isSuccess(downloaded)) yield* this.#removeRetiredFilesOrWarn();
        if (Result.isFailure(downloaded) && this.#cancelled) {
          this.#setStatus({ phase: "missing", progress: null, message: null });
        } else if (Result.isFailure(downloaded)) {
          const cause = downloaded.failure.cause;
          const stopped = cause instanceof Error && cause.name === "AbortError";
          const reason = downloadFailureReason(cause);
          if (!stopped)
            logger.warn(
              this.#backgroundOnly
                ? `Could not download the ${this.modelId} model in the background.`
                : `Could not download the ${this.modelId} model.`,
              reason,
            );
          this.#setStatus(
            this.#backgroundOnly
              ? { phase: "missing", progress: null, message: null }
              : {
                  phase: "error",
                  progress: null,
                  message: stopped ? sourceText("error.voice.downloadStopped") : downloadFailureMessage(reason),
                },
          );
        }
        return this.#copyStatus();
      }).pipe(Effect.uninterruptible),
      this.#scope,
      { startImmediately: true },
    );
    this.#preparation = fiber;
    fiber.addObserver(() => {
      if (this.#preparation === fiber) {
        this.#preparation = null;
        this.#abortController = null;
      }
    });
    return yield* Fiber.join(fiber);
  }).bind(this);

  readonly cancel = Effect.fn("VoiceModel.cancel")(function* (this: VoiceModelService<Id>) {
    const preparation = this.#preparation;
    if (!preparation) return yield* this.getStatus();
    this.#cancelled = true;
    this.#abortController?.abort();
    yield* Fiber.await(preparation);
    return this.#copyStatus();
  }).bind(this);

  readonly remove = Effect.fn("VoiceModel.remove")(function* (
    this: VoiceModelService<Id>,
    endHost: Effect.Effect<void>,
  ) {
    if (this.#removal) return yield* Fiber.join(this.#removal);
    const fiber = yield* Effect.forkIn(
      Effect.gen({ self: this }, function* () {
        if (this.#preparation) yield* this.cancel();
        yield* this.#stopReplacement();
        yield* endHost;
        const removed = yield* Effect.result(voiceIO(() => rm(this.#directory, { recursive: true, force: true })));
        if (Result.isFailure(removed)) {
          yield* this.#readStatus();
          return yield* new VoiceOperationError({ cause: new Error(sourceText("error.voice.removeFailed")) });
        }
        this.#verified.clear();
        this.#persisted.clear();
        this.#persistedLoaded = false;
        this.#setStatus({ phase: "missing", progress: null, message: null });
        return this.#copyStatus();
      }).pipe(Effect.uninterruptible),
      this.#scope,
      { startImmediately: true },
    );
    this.#removal = fiber;
    fiber.addObserver(() => {
      if (this.#removal === fiber) this.#removal = null;
    });
    return yield* Fiber.join(fiber);
  }).bind(this);

  readonly shutdown = Effect.fn("VoiceModel.shutdown")(function* (this: VoiceModelService<Id>) {
    this.#stopping = true;
    this.#abortController?.abort();
    if (this.#preparation) yield* Fiber.await(this.#preparation);
    if (this.#removal) yield* Fiber.await(this.#removal);
    yield* this.#stopReplacement();
    yield* Scope.close(this.#scope, Exit.void);
  }, Effect.uninterruptible).bind(this);

  #replacePreviousFiles(): Effect.Effect<void> {
    return Effect.gen({ self: this }, function* () {
      const previous = this.#files.filter((file) => this.#verified.get(file.name)?.previous);
      if (this.#triedToReplace || this.#stopping || previous.length === 0 || !this.#autoUpdateEnabled()) return;
      this.#triedToReplace = true;
      const controller = new AbortController();
      const fiber = yield* Effect.forkIn(
        Effect.gen({ self: this }, function* () {
          for (const file of previous)
            yield* this.#download(file, join(this.#directory, file.name), controller.signal, null);
          logger.info(`Replaced the previous files of the ${this.modelId} model.`);
        }).pipe(
          Effect.catch((error) =>
            Effect.sync(() =>
              logger.warn(`Kept the previous files of the ${this.modelId} model.`, downloadFailureReason(error.cause)),
            ),
          ),
          Effect.uninterruptible,
        ),
        this.#scope,
      );
      this.#replacement = { fiber, controller };
    });
  }

  #stopReplacement(): Effect.Effect<void> {
    return Effect.suspend(() => {
      if (!this.#replacement) return Effect.void;
      const { fiber, controller } = this.#replacement;
      this.#replacement = null;
      controller.abort();
      return Effect.asVoid(Fiber.await(fiber));
    });
  }

  #download(
    file: VoiceModelFile,
    path: string,
    signal: AbortSignal,
    completedBytes: number | null,
  ): Effect.Effect<void, VoiceOperationError> {
    const partialPath = `${path}.part`;
    let committed = false;
    let stall: StallDeadline | undefined;
    return Effect.gen({ self: this }, function* () {
      yield* voiceIO(() => mkdir(dirname(path), { recursive: true }));
      yield* voiceIO(() => rm(partialPath, { force: true }));
      const deadline = startStallDeadline();
      stall = deadline;
      const response = yield* voiceIO(() =>
        deadline.race(this.#fetch(file.url, { signal: AbortSignal.any([signal, deadline.signal]) })),
      );
      if (!response.ok || !response.body)
        return yield* new VoiceOperationError({ cause: new Error(`download-status-${response.status}`) });
      const body = response.body;
      const hash = createHash("sha256");
      let receivedBytes = 0;
      let lastProgress = -1;
      yield* Effect.acquireUseRelease(
        voiceIO(() => open(partialPath, "wx", 0o600)),
        (destination) =>
          Effect.acquireUseRelease(
            Effect.sync(() => body.getReader()),
            (reader) =>
              Effect.gen({ self: this }, function* () {
                while (true) {
                  const { done, value } = yield* voiceIO(() => deadline.race(reader.read()));
                  if (done) break;
                  deadline.extend();
                  receivedBytes += value.byteLength;
                  if (receivedBytes > file.bytes)
                    return yield* new VoiceOperationError({ cause: new Error("download-too-large") });
                  hash.update(value);
                  let writtenBytes = 0;
                  while (writtenBytes < value.byteLength) {
                    const result = yield* voiceIO(() =>
                      destination.write(value, writtenBytes, value.byteLength - writtenBytes),
                    );
                    writtenBytes += result.bytesWritten;
                  }
                  deadline.extend();
                  if (completedBytes === null) continue;
                  const progress = Math.min(
                    100,
                    Math.floor(((completedBytes + receivedBytes) / this.#totalBytes) * 100),
                  );
                  if (progress !== lastProgress) {
                    lastProgress = progress;
                    this.#setStatus({ phase: "downloading", progress, message: null });
                  }
                }
              }),
            (reader) =>
              voiceIO(() => deadline.race(reader.cancel())).pipe(
                Effect.catch(() => Effect.void),
                Effect.ensuring(Effect.sync(() => reader.releaseLock())),
              ),
          ),
        (destination) => voiceIO(() => destination.close()).pipe(Effect.orDie),
      );
      if (receivedBytes !== file.bytes || hash.digest("hex") !== file.sha256)
        return yield* new VoiceOperationError({ cause: new Error("download-integrity-failed") });
      yield* voiceIO(() => rename(partialPath, path));
      committed = true;
      const { size, mtimeMs } = yield* voiceIO(() => stat(path));
      this.#verified.set(file.name, { size, mtimeMs, sha256: file.sha256, previous: false });
      this.#persisted.set(file.name, { size, mtimeMs, sha256: file.sha256 });
      yield* this.#savePersistedCache();
    }).pipe(
      Effect.ensuring(Effect.sync(() => stall?.clear())),
      Effect.ensuring(
        Effect.suspend(() =>
          committed ? Effect.void : voiceIO(() => rm(partialPath, { force: true })).pipe(Effect.orDie),
        ),
      ),
    );
  }

  #removeRetiredFilesOrWarn(): Effect.Effect<void> {
    return this.removeRetiredFiles().pipe(
      Effect.catch((error) =>
        Effect.sync(() =>
          logger.warn(
            `Could not remove the old files of the ${this.modelId} model.`,
            downloadFailureReason(error.cause),
          ),
        ),
      ),
    );
  }

  #readStatus(): Effect.Effect<DownloadedModelStatus<Id>, VoiceOperationError> {
    return Effect.gen({ self: this }, function* () {
      const ready = yield* this.#isComplete();
      if (!ready && (this.#preparation || this.#status.phase === "downloading")) return this.#copyStatus();
      this.#setStatus({ phase: ready ? "ready" : "missing", progress: ready ? 100 : null, message: null });
      return this.#copyStatus();
    });
  }

  #isComplete(): Effect.Effect<boolean, VoiceOperationError> {
    return Effect.gen({ self: this }, function* () {
      if (this.#completenessCheck) return yield* Fiber.join(this.#completenessCheck);
      const fiber = yield* Effect.forkIn(this.#verifyFiles(), this.#scope, { startImmediately: true });
      this.#completenessCheck = fiber;
      fiber.addObserver(() => {
        if (this.#completenessCheck === fiber) this.#completenessCheck = null;
      });
      return yield* Fiber.join(fiber);
    });
  }

  #verifyFiles(): Effect.Effect<boolean, VoiceOperationError> {
    return Effect.gen({ self: this }, function* () {
      for (const file of this.#files) if (!(yield* this.#isVerified(file))) return false;
      return true;
    });
  }

  #loadPersistedCache(): Effect.Effect<void> {
    return Effect.gen({ self: this }, function* () {
      if (this.#persistedLoaded) return;
      this.#persistedLoaded = true;
      const cachePath = join(this.#directory, VERIFIED_CACHE_FILE);
      if (!existsSync(cachePath)) return;
      const raw = yield* voiceIO(() => readFile(cachePath, "utf8")).pipe(Effect.orElseSucceed(() => null));
      if (raw === null) return;
      const parsed = parsePersistedVerifiedCache(raw, this.modelId, this.#directory);
      for (const [name, entry] of parsed) this.#persisted.set(name, entry);
    });
  }

  #savePersistedCache(): Effect.Effect<void> {
    return Effect.gen({ self: this }, function* () {
      const cachePath = join(this.#directory, VERIFIED_CACHE_FILE);
      const partialPath = `${cachePath}.part`;
      const files: Record<string, PersistedVerifiedEntry> = {};
      for (const [name, entry] of this.#persisted) files[name] = entry;
      const payload: PersistedVerifiedCache = {
        version: VERIFIED_CACHE_VERSION,
        modelId: this.modelId,
        directory: this.#directory,
        files,
      };
      yield* voiceIO(async () => {
        await writeFile(partialPath, `${JSON.stringify(payload)}\n`, { mode: 0o600 });
        await rename(partialPath, cachePath);
      }).pipe(
        Effect.catch(() => voiceIO(() => rm(partialPath, { force: true })).pipe(Effect.catch(() => Effect.void))),
      );
    });
  }

  #isVerified(file: VoiceModelFile): Effect.Effect<boolean, VoiceOperationError> {
    return Effect.gen({ self: this }, function* () {
      const path = join(this.#directory, file.name);
      if (!existsSync(path)) {
        this.#verified.delete(file.name);
        return false;
      }
      const { size, mtimeMs } = yield* voiceIO(() => stat(path));
      const known = this.#verified.get(file.name);
      if (known && known.size === size && known.mtimeMs === mtimeMs) return true;
      this.#verified.delete(file.name);
      yield* this.#loadPersistedCache();
      const previous = PREVIOUS_MODEL_FILES[this.modelId]?.[file.name];
      const versions = previous ? [file, previous] : [file];
      const cached = this.#persisted.get(file.name);
      if (cached && cached.size === size && cached.mtimeMs === mtimeMs) {
        const matched = versions.find((version) => version.bytes === size && version.sha256 === cached.sha256);
        if (matched) {
          this.#verified.set(file.name, {
            size,
            mtimeMs,
            sha256: matched.sha256,
            previous: matched === previous,
          });
          return true;
        }
      }
      this.#persisted.delete(file.name);
      for (const version of versions) {
        if (size !== version.bytes || !(yield* hasSha256(path, version.sha256))) continue;
        this.#verified.set(file.name, { size, mtimeMs, sha256: version.sha256, previous: version === previous });
        this.#persisted.set(file.name, { size, mtimeMs, sha256: version.sha256 });
        yield* this.#savePersistedCache();
        return true;
      }
      return false;
    });
  }

  #setStatus(status: Omit<VoiceModelStatus, "modelId">): void {
    this.#status = status;
    this.emit("status", this.#copyStatus());
  }

  #copyStatus(): DownloadedModelStatus<Id> {
    return { modelId: this.modelId, ...this.#status };
  }
}

export class VoiceOperationError extends Schema.TaggedError<VoiceOperationError>()("VoiceOperationError", {
  cause: Schema.Defect(),
}) {}

export function isNotUnderstood(cause: unknown): boolean {
  return cause instanceof Error && cause.message === sourceText("error.voice.notUnderstood");
}

const { io: voiceIO } = causeHelpers(VoiceOperationError);

const DOWNLOAD_STALL_MS = 60_000;

export interface StallDeadline {
  readonly signal: AbortSignal;
  readonly extend: () => void;
  readonly clear: () => void;
  readonly race: <T>(work: Promise<T>) => Promise<T>;
}

export function startStallDeadline(): StallDeadline {
  const controller = new AbortController();
  const stalled = new Error("download-stalled");
  let timer: ReturnType<typeof setTimeout> | undefined;
  const extend = () => {
    clearTimeout(timer);
    timer = setTimeout(() => controller.abort(stalled), DOWNLOAD_STALL_MS);
  };
  extend();
  return {
    signal: controller.signal,
    extend,
    clear: () => clearTimeout(timer),
    race: <T>(work: Promise<T>) =>
      new Promise<T>((resolve, reject) => {
        const stop = () => reject(stalled);
        work
          .then(resolve, (error: unknown) => reject(controller.signal.aborted ? stalled : error))
          .finally(() => controller.signal.removeEventListener("abort", stop));
        if (controller.signal.aborted) stop();
        else controller.signal.addEventListener("abort", stop, { once: true });
      }),
  };
}

export function downloadFailureReason(cause: unknown): string {
  if (!(cause instanceof Error)) return "unknown";
  if (/^download-[a-z0-9-]+$/.test(cause.message)) return cause.message;
  const network = /net::ERR_[A-Z_]+/.exec(cause.message);
  if (network) return network[0];
  for (const error of [cause, cause.cause]) {
    if (
      error instanceof Error &&
      "code" in error &&
      typeof error.code === "string" &&
      /^[A-Z][A-Z0-9_]+$/.test(error.code)
    )
      return error.code;
  }
  return "unknown";
}

const UNREACHABLE_ERROR_CODES = new Set([
  "EAI_AGAIN",
  "ECONNABORTED",
  "ECONNREFUSED",
  "ECONNRESET",
  "EHOSTUNREACH",
  "ENETDOWN",
  "ENETUNREACH",
  "ENOTFOUND",
  "EPIPE",
  "ETIMEDOUT",
]);

export function downloadFailureMessage(reason: string): string {
  if (reason === "download-stalled" || reason.startsWith("net::ERR_") || UNREACHABLE_ERROR_CODES.has(reason))
    return sourceText("error.voice.downloadUnreachable");
  if (reason === "ENOSPC" || reason === "EDQUOT") return sourceText("error.voice.downloadDiskSpace");
  if (reason === "download-integrity-failed" || reason === "download-too-large")
    return sourceText("error.voice.downloadDamaged");
  if (/^download-status-(429|5\d\d)$/.test(reason)) return sourceText("error.voice.downloadUnavailable");
  return sourceText("error.voice.downloadFailed");
}

export const removeLegacyWhisperCache = Effect.fn("VoiceModel.removeLegacyWhisperCache")(function* (directory: string) {
  yield* voiceIO(() => rm(directory, { recursive: true, force: true }));
});

const hasSha256 = Effect.fn("VoiceModel.validate")(function* (path: string, expectedSha256: string) {
  const hash = createHash("sha256");
  yield* Effect.acquireUseRelease(
    Effect.sync(() => createReadStream(path, { highWaterMark: 1024 * 1024 })),
    (stream) =>
      Stream.fromAsyncIterable(stream, (cause) => new VoiceOperationError({ cause })).pipe(
        Stream.runForEach((chunk) =>
          Effect.sync(() => {
            hash.update(chunk);
          }),
        ),
      ),
    (stream) =>
      Effect.sync(() => {
        stream.destroy();
      }),
  );
  return hash.digest("hex") === expectedSha256;
});
