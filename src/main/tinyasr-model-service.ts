import { createHash } from "node:crypto";
import { EventEmitter } from "node:events";
import { existsSync } from "node:fs";
import { mkdir, open, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import type { VoiceModelStatus } from "@openbot/contracts/ipc";
import {
  TINYASR_DEFAULT_PACK_ID,
  TINYASR_PACKS,
  type TinyAsrGzFile,
  tinyAsrFilesForLanguages,
  tinyAsrPackById,
  tinyAsrPacksForLanguages,
} from "@openbot/contracts/tinyasr-models";
import { sourceText } from "@openbot/i18n/source";
import { createOpenBotLogger } from "@openbot/logging";
import { Effect, Exit, Fiber, Result, Scope, Semaphore } from "effect";
import {
  downloadFailureMessage,
  downloadFailureReason,
  type StallDeadline,
  startStallDeadline,
  VoiceOperationError,
} from "./voice-model-service";

const logger = createOpenBotLogger("tinyasr-model-service");
const TINYASR_DEFAULT_LANGUAGE = "en";
const LANGUAGES_RETRY_MS = 600_000;

type TinyAsrModelStatus = Omit<VoiceModelStatus, "modelId"> & { modelId: "tinyasr" };

interface TinyAsrModelEvents {
  status: [status: TinyAsrModelStatus];
}

interface TinyAsrModelServiceOptions {
  directory: string;
  targetLanguages: () => readonly string[];
  explicitLanguage?: (() => string | null | undefined) | undefined;
  fetch?: ((input: string | URL | Request, init?: RequestInit) => Promise<Response>) | undefined;
}

interface VerifiedEntry {
  size: number;
  mtimeMs: number;
  sha256: string;
}

function tinyAsrIO<A>(work: () => Promise<A>): Effect.Effect<A, VoiceOperationError> {
  return Effect.tryPromise({ try: work, catch: (cause) => new VoiceOperationError({ cause }) });
}

export class TinyAsrModelService extends EventEmitter<TinyAsrModelEvents> {
  readonly modelId = "tinyasr" as const;
  readonly #directory: string;
  readonly #targetLanguages: () => readonly string[];
  readonly #explicitLanguage: (() => string | null | undefined) | undefined;
  readonly #fetch: (input: string | URL | Request, init?: RequestInit) => Promise<Response>;
  readonly #verified = new Map<string, VerifiedEntry>();
  #status: Omit<VoiceModelStatus, "modelId"> = { phase: "missing", progress: null, message: null };
  #preparation: Fiber.Fiber<TinyAsrModelStatus, VoiceOperationError> | null = null;
  #removal: Fiber.Fiber<TinyAsrModelStatus, VoiceOperationError> | null = null;
  #packRemoval: Fiber.Fiber<string[], VoiceOperationError> | null = null;
  readonly #scope = Scope.makeUnsafe();
  #abortController: AbortController | null = null;
  readonly #languageDownloads = Semaphore.makeUnsafe(1);
  #languageAbort: AbortController | null = null;
  readonly #languageRetryAt = new Map<string, number>();
  #languageRemovals = 0;
  #stopping = false;
  #cancelled = false;
  #backgroundOnly = false;

  constructor(options: TinyAsrModelServiceOptions) {
    super();
    this.#directory = options.directory;
    this.#targetLanguages = options.targetLanguages;
    this.#explicitLanguage = options.explicitLanguage;
    this.#fetch = options.fetch ?? fetch;
  }

  get directory(): string {
    return this.#directory;
  }

  #requiredFiles(explicitLanguage?: string | null): TinyAsrGzFile[] {
    return tinyAsrFilesForLanguages(this.#targetLanguages(), {
      explicitLanguage: explicitLanguage !== undefined ? explicitLanguage : this.#explicitLanguage?.(),
    });
  }

  readonly getStatus = Effect.fn("TinyAsrModel.getStatus")(function* (
    this: TinyAsrModelService,
    explicitLanguage?: string | null,
  ) {
    if (this.#status.phase === "downloading" || this.#removal || this.#packRemoval) return this.#copyStatus();
    if (this.#status.phase === "error" && !(yield* this.#isComplete(this.#requiredFiles(explicitLanguage))))
      return this.#copyStatus();
    return yield* this.#readStatus(explicitLanguage);
  }).bind(this);

  readonly removeRetiredFiles = () => Effect.void;

  readonly prepare = Effect.fn("TinyAsrModel.prepare")(function* (
    this: TinyAsrModelService,
    explicitLanguage?: string | null,
    options?: { background?: boolean | undefined },
  ) {
    const background = options?.background === true;
    while (this.#removal || this.#packRemoval || this.#preparation) {
      if (this.#removal) {
        yield* Fiber.await(this.#removal);
        continue;
      }
      if (this.#packRemoval) {
        yield* Fiber.await(this.#packRemoval);
        continue;
      }
      const preparation = this.#preparation;
      if (!preparation) continue;
      if (!background) this.#backgroundOnly = false;
      const running = yield* Fiber.join(preparation);
      if (running.phase !== "ready" || (yield* this.#isComplete(this.#requiredFiles(explicitLanguage)))) return running;
    }
    this.#cancelled = false;
    this.#backgroundOnly = background;
    const fiber = yield* Effect.forkIn(
      Effect.gen({ self: this }, function* () {
        if (yield* this.#isComplete(this.#requiredFiles(explicitLanguage))) {
          if (this.#status.phase !== "ready") this.#setStatus({ phase: "ready", progress: 100, message: null });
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
            yield* tinyAsrIO(() => mkdir(this.#directory, { recursive: true, mode: 0o700 }));
            while (true) {
              const currentFiles = this.#requiredFiles(explicitLanguage);
              const batchBytes = currentFiles.reduce((sum, file) => sum + file.bytes, 0);
              let completedBytes = 0;
              let downloadedAny = false;
              for (const file of currentFiles) {
                if (!(yield* this.#isVerified(file))) {
                  yield* this.#downloadAndUnpack(file, controller.signal, { completedBytes, totalBytes: batchBytes });
                  downloadedAny = true;
                }
                completedBytes += file.bytes;
              }
              if (!downloadedAny || (yield* this.#isComplete(this.#requiredFiles(explicitLanguage)))) break;
            }
            this.#setStatus({ phase: "ready", progress: 100, message: null });
          }).pipe(Effect.ensuring(Effect.sync(() => controller.abort()))),
        );
        if (Result.isFailure(downloaded) && this.#cancelled) {
          this.#setStatus({ phase: "missing", progress: null, message: null });
        } else if (Result.isFailure(downloaded)) {
          const cause = downloaded.failure.cause;
          const stopped = cause instanceof Error && cause.name === "AbortError";
          const reason = downloadFailureReason(cause);
          if (!stopped)
            logger.warn(
              this.#backgroundOnly
                ? "Could not download the tinyasr model in the background."
                : "Could not download the tinyasr model.",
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

  readonly addLanguages = Effect.fn("TinyAsrModel.addLanguages")(function* (
    this: TinyAsrModelService,
    languages: readonly string[],
  ) {
    const removals = this.#languageRemovals;
    const files = tinyAsrFilesForLanguages([TINYASR_DEFAULT_LANGUAGE, ...languages]);
    const wanted = Effect.filter(files, (file) =>
      Date.now() < (this.#languageRetryAt.get(file.name) ?? 0)
        ? Effect.succeed(false)
        : this.#isVerified(file).pipe(Effect.map((verified) => !verified)),
    );
    if ((yield* wanted).length === 0) return;
    const download = Effect.gen({ self: this }, function* () {
      const missing = yield* wanted;
      if (!(yield* this.#isComplete(tinyAsrPacksForLanguages([TINYASR_DEFAULT_LANGUAGE])))) return;
      const controller = new AbortController();
      this.#languageAbort = controller;
      for (const file of missing) {
        if (this.#stopping || removals !== this.#languageRemovals) return;
        yield* this.#downloadAndUnpack(file, controller.signal).pipe(
          Effect.catch((error) =>
            Effect.sync(() => {
              if (controller.signal.aborted) return;
              this.#languageRetryAt.set(file.name, Date.now() + LANGUAGES_RETRY_MS);
              logger.warn(`Could not download ${file.name} for a dictation.`, downloadFailureReason(error.cause));
            }),
          ),
        );
      }
    });
    yield* this.#languageDownloads.withPermit(Effect.uninterruptible(download));
  }).bind(this);

  #withoutLanguageDownload<A, E>(work: Effect.Effect<A, E>): Effect.Effect<A, E> {
    return Effect.suspend(() => {
      this.#languageRemovals += 1;
      this.#languageAbort?.abort();
      return this.#languageDownloads.withPermit(work);
    });
  }

  readonly cancel = Effect.fn("TinyAsrModel.cancel")(function* (this: TinyAsrModelService) {
    const preparation = this.#preparation;
    if (!preparation) return yield* this.getStatus();
    this.#cancelled = true;
    this.#abortController?.abort();
    yield* Fiber.await(preparation);
    return this.#copyStatus();
  }).bind(this);

  readonly downloadedPackIds = Effect.fn("TinyAsrModel.downloadedPackIds")(function* (this: TinyAsrModelService) {
    const ids: string[] = [];
    for (const entry of TINYASR_PACKS) {
      if (yield* this.#isVerified(entry)) ids.push(entry.id);
    }
    return ids;
  }).bind(this);

  readonly removePack = Effect.fn("TinyAsrModel.removePack")(function* (
    this: TinyAsrModelService,
    packId: string,
    endHost: Effect.Effect<void>,
  ) {
    const entry = tinyAsrPackById(packId);
    if (!entry || entry.id === TINYASR_DEFAULT_PACK_ID) return yield* this.downloadedPackIds();
    while (this.#removal || this.#packRemoval) {
      if (this.#removal) yield* Fiber.await(this.#removal);
      if (this.#packRemoval) yield* Fiber.await(this.#packRemoval);
    }
    const fiber = yield* Effect.forkIn(
      Effect.gen({ self: this }, function* () {
        if (this.#preparation) yield* this.cancel();
        yield* endHost;
        const unpackedPath = join(this.#directory, entry.unpackedName);
        const markerPath = `${unpackedPath}.sha256`;
        yield* this.#withoutLanguageDownload(
          tinyAsrIO(() => Promise.all([rm(unpackedPath, { force: true }), rm(markerPath, { force: true })])),
        );
        this.#verified.delete(entry.unpackedName);
        yield* this.#readStatus();
        return yield* this.downloadedPackIds();
      }).pipe(Effect.uninterruptible),
      this.#scope,
      { startImmediately: true },
    );
    this.#packRemoval = fiber;
    fiber.addObserver(() => {
      if (this.#packRemoval === fiber) this.#packRemoval = null;
    });
    return yield* Fiber.join(fiber);
  }).bind(this);

  readonly remove = Effect.fn("TinyAsrModel.remove")(function* (
    this: TinyAsrModelService,
    endHost: Effect.Effect<void>,
  ) {
    if (this.#removal) return yield* Fiber.join(this.#removal);
    const fiber = yield* Effect.forkIn(
      Effect.gen({ self: this }, function* () {
        if (this.#packRemoval) yield* Fiber.await(this.#packRemoval);
        if (this.#preparation) yield* this.cancel();
        yield* endHost;
        const removed = yield* Effect.result(
          this.#withoutLanguageDownload(tinyAsrIO(() => rm(this.#directory, { recursive: true, force: true }))),
        );
        if (Result.isFailure(removed)) {
          yield* this.#readStatus();
          return yield* new VoiceOperationError({ cause: new Error(sourceText("error.voice.removeFailed")) });
        }
        this.#verified.clear();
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

  readonly shutdown = Effect.fn("TinyAsrModel.shutdown")(function* (this: TinyAsrModelService) {
    this.#stopping = true;
    this.#abortController?.abort();
    if (this.#preparation) yield* Fiber.await(this.#preparation);
    if (this.#packRemoval) yield* Fiber.await(this.#packRemoval);
    if (this.#removal) yield* Fiber.await(this.#removal);
    yield* this.#withoutLanguageDownload(Effect.void);
    yield* Scope.close(this.#scope, Exit.void);
  }, Effect.uninterruptible).bind(this);

  #downloadAndUnpack(
    file: TinyAsrGzFile,
    signal: AbortSignal,
    batch?: { completedBytes: number; totalBytes: number },
  ): Effect.Effect<void, VoiceOperationError> {
    const unpackedPath = join(this.#directory, file.unpackedName);
    const markerPath = `${unpackedPath}.sha256`;
    const partial = batch ? "part" : "language.part";
    const partialGzPath = `${unpackedPath}.gz.${partial}`;
    const partialUnpackedPath = `${unpackedPath}.${partial}`;
    let stall: StallDeadline | undefined;
    return Effect.gen({ self: this }, function* () {
      yield* tinyAsrIO(() => rm(partialGzPath, { force: true }));
      yield* tinyAsrIO(() => rm(partialUnpackedPath, { force: true }));
      const deadline = startStallDeadline();
      stall = deadline;
      const response = yield* tinyAsrIO(() =>
        deadline.race(this.#fetch(file.url, { signal: AbortSignal.any([signal, deadline.signal]) })),
      );
      if (!response.ok || !response.body)
        return yield* new VoiceOperationError({ cause: new Error(`download-status-${response.status}`) });
      const body = response.body;
      const hash = createHash("sha256");
      let receivedBytes = 0;
      let lastProgress = -1;
      yield* Effect.acquireUseRelease(
        tinyAsrIO(() => open(partialGzPath, "wx", 0o600)),
        (destination) =>
          Effect.acquireUseRelease(
            Effect.sync(() => body.getReader()),
            (reader) =>
              Effect.gen({ self: this }, function* () {
                while (true) {
                  const { done, value } = yield* tinyAsrIO(() => deadline.race(reader.read()));
                  if (done) break;
                  deadline.extend();
                  receivedBytes += value.byteLength;
                  if (receivedBytes > file.bytes)
                    return yield* new VoiceOperationError({ cause: new Error("download-too-large") });
                  hash.update(value);
                  let writtenBytes = 0;
                  while (writtenBytes < value.byteLength) {
                    const result = yield* tinyAsrIO(() =>
                      destination.write(value, writtenBytes, value.byteLength - writtenBytes),
                    );
                    writtenBytes += result.bytesWritten;
                  }
                  deadline.extend();
                  if (!batch) continue;
                  const progress = Math.min(
                    99,
                    Math.round(((batch.completedBytes + receivedBytes) / batch.totalBytes) * 100),
                  );
                  if (progress !== lastProgress) {
                    lastProgress = progress;
                    this.#setStatus({ phase: "downloading", progress, message: null });
                  }
                }
              }),
            (reader) =>
              tinyAsrIO(() => deadline.race(reader.cancel())).pipe(
                Effect.catch(() => Effect.void),
                Effect.ensuring(Effect.sync(() => reader.releaseLock())),
              ),
          ),
        (destination) => Effect.promise(() => destination.close().catch(() => undefined)),
      );
      if (receivedBytes !== file.bytes || hash.digest("hex") !== file.sha256)
        return yield* new VoiceOperationError({ cause: new Error("download-integrity-failed") });
      const compressed = yield* tinyAsrIO(() => readFile(partialGzPath));
      const unpacked = yield* Effect.try({
        try: () => gunzipSync(compressed),
        catch: () => new VoiceOperationError({ cause: new Error("download-integrity-failed") }),
      });
      yield* tinyAsrIO(() => writeFile(partialUnpackedPath, unpacked, { mode: 0o600 }));
      yield* tinyAsrIO(() => rename(partialUnpackedPath, unpackedPath));
      yield* tinyAsrIO(() => writeFile(markerPath, `${file.sha256}\n`, { mode: 0o600 }));
      const stats = yield* tinyAsrIO(() => stat(unpackedPath));
      this.#verified.set(file.unpackedName, { size: stats.size, mtimeMs: stats.mtimeMs, sha256: file.sha256 });
    }).pipe(
      Effect.ensuring(
        Effect.sync(() => {
          stall?.clear();
        }).pipe(
          Effect.andThen(Effect.promise(() => rm(partialGzPath, { force: true }).catch(() => undefined))),
          Effect.andThen(Effect.promise(() => rm(partialUnpackedPath, { force: true }).catch(() => undefined))),
        ),
      ),
    );
  }

  #readStatus(explicitLanguage?: string | null): Effect.Effect<TinyAsrModelStatus, VoiceOperationError> {
    return this.#isComplete(this.#requiredFiles(explicitLanguage)).pipe(
      Effect.map((complete) => {
        if (!complete && (this.#preparation || this.#removal || this.#status.phase === "downloading"))
          return this.#copyStatus();
        this.#status = complete
          ? { phase: "ready", progress: 100, message: null }
          : { phase: "missing", progress: null, message: null };
        return this.#copyStatus();
      }),
    );
  }

  #isComplete(files: readonly TinyAsrGzFile[]): Effect.Effect<boolean, VoiceOperationError> {
    return Effect.gen({ self: this }, function* () {
      for (const file of files) {
        if (!(yield* this.#isVerified(file))) return false;
      }
      return true;
    });
  }

  #isVerified(file: TinyAsrGzFile): Effect.Effect<boolean, VoiceOperationError> {
    const unpackedPath = join(this.#directory, file.unpackedName);
    const markerPath = `${unpackedPath}.sha256`;
    if (!existsSync(unpackedPath)) {
      this.#verified.delete(file.unpackedName);
      return Effect.succeed(false);
    }
    return tinyAsrIO(async () => {
      const stats = await stat(unpackedPath);
      if (stats.size <= 0) {
        this.#verified.delete(file.unpackedName);
        return false;
      }
      const cached = this.#verified.get(file.unpackedName);
      if (cached && cached.size === stats.size && cached.mtimeMs === stats.mtimeMs && cached.sha256 === file.sha256)
        return true;
      if (!existsSync(markerPath)) return false;
      const recorded = (await readFile(markerPath, "utf8")).trim();
      if (recorded !== file.sha256) {
        this.#verified.delete(file.unpackedName);
        return false;
      }
      this.#verified.set(file.unpackedName, { size: stats.size, mtimeMs: stats.mtimeMs, sha256: file.sha256 });
      return true;
    });
  }

  #setStatus(next: Omit<VoiceModelStatus, "modelId">): void {
    this.#status = next;
    this.emit("status", this.#copyStatus());
  }

  #copyStatus(): TinyAsrModelStatus {
    return { modelId: this.modelId, ...this.#status };
  }
}
