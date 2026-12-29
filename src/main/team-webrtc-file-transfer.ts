import { createHash, randomUUID } from "node:crypto";
import { createWriteStream } from "node:fs";
import { type FileHandle, mkdir, open, readFile, rename, rm, rmdir, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { ReadableStream } from "node:stream/web";
import { isString } from "@openbot/contracts/runtime-values";
import {
  decodeTeamProtocolV2FileChunk,
  decodeTeamProtocolV2FileControlFrame,
  encodeTeamProtocolV2FileChunk,
  encodeTeamProtocolV2Frame,
  TEAM_PROTOCOL_V2_MAX_FILE_BYTES,
  TEAM_PROTOCOL_V2_MAX_FILE_SET_BYTES,
  type TeamProtocolV2FileControlFrame,
} from "@openbot/contracts/team-protocol/v2";
import { sourceText } from "@openbot/i18n/source";
import { Deferred, Effect, Result, Semaphore } from "effect";
import { sha256File } from "../backend/file-hash";
import { recordRestartActivity } from "../backend/restart-activity";
import { RemoteRequestError } from "./remote-server-errors";
import { RemoteWorkflowError, remoteCall, remoteDecode, toRemoteWorkflowError } from "./remote-service-effects";
import type { TeamWebRtcBridge, TeamWebRtcChannel } from "./team-webrtc-bridge";
import type { PartialUpload, TeamWebRtcHeldUploads } from "./team-webrtc-held-uploads";

const FILE_CHUNK_BYTES = 60 * 1024;
const FILE_PART_BYTES = FILE_CHUNK_BYTES * 16;
const ACK_INTERVAL_BYTES = 1024 * 1024;
const MEMORY_TRANSFER_BYTES = 4 * 1024 * 1024;
const WRITE_COALESCE_BYTES = FILE_PART_BYTES;
const MAX_OUT_OF_ORDER_BYTES = 16 * 1024 * 1024;
const MAX_IN_FLIGHT_BYTES = 12 * 1024 * 1024;
const WINDOW_RECHECK_MS = 250;
const PARALLEL_RESEND_IDLE_MS = 5_000;
const FILE_HASH_CACHE_LIMIT = 256;
export const TRANSFER_RESUME_MILLISECONDS = 10 * 60_000;
const DOWNLOAD_IDLE_MILLISECONDS = 60_000;
const STOPPED_WATCH_MILLISECONDS = 60_000;
const SPOOL_BYTES = TEAM_PROTOCOL_V2_MAX_FILE_SET_BYTES + TEAM_PROTOCOL_V2_MAX_FILE_BYTES;

const fileHashCache = new Map<string, string>();

function cachedFileHash(key: string): string | null {
  const existing = fileHashCache.get(key);
  if (!existing) return null;
  fileHashCache.delete(key);
  fileHashCache.set(key, existing);
  return existing;
}

function storeFileHash(key: string, digest: string): void {
  if (fileHashCache.has(key)) fileHashCache.delete(key);
  else if (fileHashCache.size >= FILE_HASH_CACHE_LIMIT) {
    const oldest = fileHashCache.keys().next().value;
    if (oldest !== undefined) fileHashCache.delete(oldest);
  }
  fileHashCache.set(key, digest);
}

async function readExact(file: FileHandle, position: number, length: number): Promise<Uint8Array> {
  const bytes = new Uint8Array(length);
  let offset = 0;
  while (offset < length) {
    const { bytesRead } = await file.read(bytes, offset, length - offset, position + offset);
    if (bytesRead <= 0) throw new Error("The outgoing WebRTC file is incomplete.");
    offset += bytesRead;
  }
  return bytes;
}

async function sha256Range(file: FileHandle, start: number, size: number): Promise<string> {
  const hash = createHash("sha256");
  const buffer = new Uint8Array(Math.min(size, FILE_PART_BYTES));
  let offset = 0;
  while (offset < size) {
    const toRead = Math.min(buffer.byteLength, size - offset);
    const { bytesRead } = await file.read(buffer, 0, toRead, start + offset);
    if (bytesRead <= 0) throw new Error("The outgoing WebRTC file is incomplete.");
    hash.update(buffer.subarray(0, bytesRead));
    offset += bytesRead;
  }
  return hash.digest("hex");
}

async function sha256BytesAsync(bytes: Uint8Array): Promise<string> {
  if (bytes.byteLength >= MEMORY_TRANSFER_BYTES && globalThis.crypto?.subtle) {
    const view: Uint8Array<ArrayBuffer> =
      bytes.buffer instanceof ArrayBuffer
        ? new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength)
        : new Uint8Array(bytes);
    const digest = new Uint8Array(await globalThis.crypto.subtle.digest("SHA-256", view));
    return Buffer.from(digest).toString("hex");
  }
  return createHash("sha256").update(bytes).digest("hex");
}

function outgoingSource(body: AsyncIterable<Uint8Array> | Iterable<Uint8Array>) {
  if (body instanceof Readable) return body;
  if (body instanceof ReadableStream) return Readable.fromWeb(body);
  return Readable.from(body);
}

interface SpoolReservation {
  peerId: string;
  size: number;
  reserved: number;
}

function spoolReservation(expectedSize: number | undefined): number {
  if (expectedSize === undefined || !Number.isSafeInteger(expectedSize) || expectedSize < 0)
    return TEAM_PROTOCOL_V2_MAX_FILE_BYTES;
  return Math.min(expectedSize, TEAM_PROTOCOL_V2_MAX_FILE_BYTES);
}

type FileOpenFrame = Extract<TeamProtocolV2FileControlFrame, { type: "file-open" }>;
type FileChannelListener = (peerId: string, channel: TeamWebRtcChannel, data: string | ArrayBuffer) => void;

interface TransferPort extends Pick<TeamWebRtcBridge, "send" | "disconnectPeer"> {
  sendBatch?: TeamWebRtcBridge["sendBatch"];
  hasParallelLanes?: (peerId: string) => boolean;
  on(event: "data", listener: FileChannelListener): void;
  on(event: "disconnected", listener: (peerId: string) => void): void;
  off(event: "data", listener: FileChannelListener): void;
  off(event: "disconnected", listener: (peerId: string) => void): void;
}

interface SessionUploads {
  held: TeamWebRtcHeldUploads;
  sessionId: () => string | null;
}

interface IncomingTransfer {
  peerId: string;
  sessionId: string | null;
  transferId: string;
  name: string;
  mimeType: string;
  size: number;
  sha256: string;
  path: string;
  file: FileHandle | null;
  bytes: Uint8Array | null;
  hash: ReturnType<typeof createHash> | null;
  received: number;
  lastAcknowledged: number;
  writeBufferStart: number;
  writeBufferParts: Uint8Array[];
  writeBufferBytes: number;
  outOfOrder: Map<number, Uint8Array>;
  outOfOrderBytes: number;
  completeReceived: boolean;
}

interface OutgoingTransfer {
  peerId: string;
  transferId: string;
  name: string;
  mimeType: string;
  size: number;
  read: (offset: number, length: number) => Promise<Uint8Array>;
  sha256: string;
  acknowledged: number;
  acknowledgementGeneration: number;
  awaitingOpenReply: boolean;
  lastProgressAt: number;
  cancelled: Error | null;
  onProgress?: ((acknowledged: number, size: number) => void) | undefined;
  requestId?: string | undefined;
  idleMilliseconds?: number | undefined;
}

interface IncomingWatch {
  requestId: string;
  lastProgressAt: number;
  verifying: boolean;
  peerId: string;
  size: number;
  onProgress: (received: number, size: number) => void;
  transferId: string | null;
  taken: string[];
  stopped: boolean;
}

export interface IncomingFileWatch {
  stalled: Effect.Effect<never, RemoteWorkflowError>;
  retry: (requestId: string) => void;
  end: (answered: string | null) => void;
  stop: Effect.Effect<void>;
}

export interface ReceivedWebRtcFile {
  peerId: string;
  transferId: string;
  name: string;
  mimeType: string;
  size: number;
  path: string;
}

interface CompletedTransfer extends ReceivedWebRtcFile {
  sha256: string;
  bytes?: Uint8Array | undefined;
}

export class TeamFileTooLargeError extends Error {}

export class TeamFileStalledError extends Error {}

export class TeamFileChangedError extends Error {}

export function isUploadStall(cause: unknown): boolean {
  return (
    cause instanceof TeamFileStalledError || (cause instanceof RemoteRequestError && cause.code === "remote_timeout")
  );
}

export class TeamWebRtcFileTransfer {
  readonly #bridge: TransferPort;
  readonly #writingAbort = new AbortController();
  readonly #operations = new Set<Deferred.Deferred<void>>();
  readonly #directory: string;
  readonly #resumeMilliseconds: number;
  readonly #acceptPeer: (peerId: string) => boolean;
  readonly #uploads: SessionUploads | null;
  readonly #requestPending: ((peerId: string, requestId: string) => boolean) | undefined;
  readonly #incoming = new Map<string, IncomingTransfer>();
  readonly #outgoing = new Map<string, OutgoingTransfer>();
  readonly #writing = new Set<SpoolReservation>();
  readonly #spoolWaiting = new Set<SpoolReservation>();
  readonly #completed = new Map<string, CompletedTransfer>();
  readonly #waitingOpens = new Map<string, { peerId: string; frame: FileOpenFrame }>();
  readonly #watches = new Set<IncomingWatch>();
  readonly #expirationTimers = new Map<string, ReturnType<typeof setTimeout>>();
  readonly #waiters = new Map<
    string,
    {
      resolve: (file: CompletedTransfer) => void;
      reject: (error: Error) => void;
      timer: ReturnType<typeof setTimeout>;
    }
  >();
  #frames = Semaphore.makeUnsafe(1);
  readonly #incomingQueue: Array<{ peerId: string; data: string | ArrayBuffer }> = [];
  #drainingIncoming = false;
  readonly #connectedPeers = new Set<string>();
  readonly #stateWaiters = new Set<() => void>();
  #stopped = false;

  constructor(
    bridge: TransferPort,
    directory: string,
    resumeMilliseconds = TRANSFER_RESUME_MILLISECONDS,
    acceptPeer: (peerId: string) => boolean = () => true,
    uploads: SessionUploads | null = null,
    requestPending?: (peerId: string, requestId: string) => boolean,
  ) {
    this.#bridge = bridge;
    this.#directory = directory;
    this.#resumeMilliseconds = resumeMilliseconds;
    this.#acceptPeer = acceptPeer;
    this.#uploads = uploads;
    this.#requestPending = requestPending;
    bridge.on("data", this.#onData);
    bridge.on("disconnected", this.#onDisconnected);
  }

  setPeerAuthenticated(peerId: string, authenticated: boolean): void {
    if (authenticated) this.#connectedPeers.add(peerId);
    else this.#connectedPeers.delete(peerId);
    this.#notifyStateChange();
  }

  hasActiveTransfers(): boolean {
    return (
      this.#incoming.size > 0 ||
      this.#outgoing.size > 0 ||
      this.#writing.size > 0 ||
      this.#spoolWaiting.size > 0 ||
      this.#waitingOpens.size > 0
    );
  }

  readonly send = Effect.fn("TeamFileTransfer.send")(function* (
    this: TeamWebRtcFileTransfer,
    peerId: string,
    input: {
      name: string;
      mimeType: string;
      bytes: Uint8Array;
      onProgress?: ((acknowledged: number, size: number) => void) | undefined;
      idleMilliseconds?: number | undefined;
    },
  ): Effect.fn.Return<string, RemoteWorkflowError> {
    return yield* this.#owned(
      Effect.gen({ self: this }, function* () {
        const { bytes } = input;
        yield* remoteDecode(() => this.#checkOutgoing(bytes.byteLength));
        const digest = yield* remoteCall(() => sha256BytesAsync(bytes));
        return yield* this.#sendOutgoingEffect(peerId, {
          name: input.name,
          mimeType: input.mimeType,
          size: bytes.byteLength,
          sha256: digest,
          read: async (offset, length) => bytes.subarray(offset, offset + length),
          onProgress: input.onProgress,
          idleMilliseconds: input.idleMilliseconds,
        });
      }),
    );
  }).bind(this);

  readonly sendLocalFile = Effect.fn("TeamFileTransfer.sendLocalFile")(function* (
    this: TeamWebRtcFileTransfer,
    peerId: string,
    input: {
      path: string;
      start: number;
      size: number;
      mtimeMs: number;
      fullFile: boolean;
      name: string;
      mimeType: string;
      sha256?: string | undefined;
      requestId?: string | undefined;
    },
  ): Effect.fn.Return<{ transferId: string; size: number }, RemoteWorkflowError> {
    return yield* this.#owned(
      Effect.gen({ self: this }, function* () {
        if (this.#stopped)
          return yield* new RemoteWorkflowError({
            cause: new Error(sourceText("error.remote.fileTransportIsStopped")),
          });
        if (
          !Number.isSafeInteger(input.start) ||
          input.start < 0 ||
          !Number.isSafeInteger(input.size) ||
          input.size < 0
        ) {
          return yield* new RemoteWorkflowError({ cause: new Error("The outgoing WebRTC file range is invalid.") });
        }
        yield* remoteDecode(() => this.#checkOutgoing(input.size));
        const deadline = Date.now() + this.#resumeMilliseconds;
        return yield* Effect.acquireUseRelease(
          remoteCall(() => open(input.path, "r")),
          (source) =>
            Effect.gen({ self: this }, function* () {
              const metadata = yield* remoteCall(() => source.stat());
              if (metadata.mtimeMs !== input.mtimeMs) {
                return yield* new RemoteWorkflowError({
                  cause: new TeamFileChangedError("The file changed after its information was read."),
                });
              }
              if (input.start + input.size > metadata.size) {
                return yield* new RemoteWorkflowError({ cause: new Error("The outgoing WebRTC file is incomplete.") });
              }
              const isWholeFile = input.fullFile && input.start === 0 && input.size === metadata.size;
              const cacheKey = `${input.path}\0${input.start}\0${input.size}\0${metadata.mtimeMs}`;
              let digest = (isWholeFile ? input.sha256 : undefined) ?? cachedFileHash(cacheKey);
              if (!digest) {
                digest =
                  isWholeFile && input.size >= MEMORY_TRANSFER_BYTES
                    ? yield* sha256File(input.path, input.size).pipe(toRemoteWorkflowError)
                    : yield* remoteCall(() => sha256Range(source, input.start, input.size));
                storeFileHash(cacheKey, digest);
              }
              const transferId = yield* this.#sendOutgoingEffect(
                peerId,
                {
                  name: input.name,
                  mimeType: input.mimeType,
                  size: input.size,
                  sha256: digest,
                  requestId: input.requestId,
                  read: (offset, length) => readExact(source, input.start + offset, length),
                },
                deadline,
              );
              return { transferId, size: input.size };
            }),
          (source) => remoteCall(() => source.close()).pipe(Effect.catch(() => Effect.void)),
        );
      }),
    );
  }).bind(this);

  readonly sendStream = Effect.fn("TeamFileTransfer.sendStream")(function* (
    this: TeamWebRtcFileTransfer,
    peerId: string,
    input: {
      name: string;
      mimeType: string;
      body: AsyncIterable<Uint8Array> | Iterable<Uint8Array>;
      expectedSize?: number | undefined;
      requestId?: string | undefined;
    },
  ): Effect.fn.Return<{ transferId: string; size: number }, RemoteWorkflowError> {
    return yield* this.#owned(
      Effect.gen({ self: this }, function* () {
        if (this.#stopped)
          return yield* new RemoteWorkflowError({
            cause: new Error(sourceText("error.remote.fileTransportIsStopped")),
          });
        const { expectedSize } = input;
        if (expectedSize !== undefined) yield* remoteDecode(() => this.#checkOutgoing(expectedSize));
        const deadline = Date.now() + this.#resumeMilliseconds;
        if (
          expectedSize !== undefined &&
          Number.isSafeInteger(expectedSize) &&
          expectedSize >= 0 &&
          expectedSize <= MEMORY_TRANSFER_BYTES
        ) {
          return yield* Effect.acquireUseRelease(
            Effect.sync(() => this.#queueSpool(peerId, expectedSize)),
            (pending) =>
              Effect.gen({ self: this }, function* () {
                yield* this.#waitUntilEffect(() => this.#reserveSpool(pending), deadline).pipe(
                  Effect.mapError((error) => this.#noRoomError(error)),
                );
                const hash = createHash("sha256");
                const buffer = new Uint8Array(expectedSize);
                const signal = this.#writingAbort.signal;
                yield* remoteCall(async () => {
                  const source = outgoingSource(input.body);
                  const onAbort = () => source.destroy(new Error(sourceText("error.remote.fileTransportIsStopped")));
                  if (signal.aborted) {
                    onAbort();
                    throw new Error(sourceText("error.remote.fileTransportIsStopped"));
                  }
                  signal.addEventListener("abort", onAbort, { once: true });
                  try {
                    for await (const raw of source) {
                      const chunk = raw instanceof Uint8Array ? raw : Buffer.from(raw);
                      const nextSize = pending.size + chunk.byteLength;
                      this.#checkSpool(pending, nextSize);
                      if (nextSize > expectedSize)
                        throw new Error("The outgoing WebRTC file exceeded its expected size.");
                      buffer.set(chunk, pending.size);
                      pending.size = nextSize;
                      hash.update(chunk);
                    }
                    if (signal.aborted) throw new Error(sourceText("error.remote.fileTransportIsStopped"));
                  } finally {
                    signal.removeEventListener("abort", onAbort);
                  }
                });
                const size = pending.size;
                const data = size === expectedSize ? buffer : buffer.subarray(0, size);
                yield* remoteDecode(() => this.#checkOutgoing(size));
                const transferId = yield* this.#sendOutgoingEffect(
                  peerId,
                  {
                    name: input.name,
                    mimeType: input.mimeType,
                    size,
                    sha256: hash.digest("hex"),
                    requestId: input.requestId,
                    read: async (offset, length) => data.subarray(offset, offset + length),
                  },
                  deadline,
                );
                return { transferId, size };
              }),
            (pending) =>
              Effect.sync(() => {
                this.#spoolWaiting.delete(pending);
                this.#writing.delete(pending);
                this.#notifyStateChange();
              }),
          );
        }
        yield* remoteCall(() => mkdir(this.#directory, { recursive: true, mode: 0o700 }));
        const path = join(this.#directory, `${randomUUID()}.outgoing`);
        let file: FileHandle | null = null;
        return yield* Effect.acquireUseRelease(
          Effect.sync(() => this.#queueSpool(peerId, expectedSize)),
          (pending) =>
            Effect.gen({ self: this }, function* () {
              yield* this.#waitUntilEffect(() => this.#reserveSpool(pending), deadline).pipe(
                Effect.mapError((error) => this.#noRoomError(error)),
              );
              const hash = createHash("sha256");
              const check = (size: number) => this.#checkSpool(pending, size);
              yield* remoteCall(() =>
                pipeline(
                  outgoingSource(input.body),
                  async function* (chunks: AsyncIterable<Uint8Array>) {
                    for await (const chunk of chunks) {
                      pending.size += chunk.byteLength;
                      check(pending.size);
                      hash.update(chunk);
                      yield chunk;
                    }
                  },
                  createWriteStream(path, { flags: "wx", mode: 0o600 }),
                  { signal: this.#writingAbort.signal },
                ),
              );
              const size = pending.size;
              const source = yield* remoteCall(() => open(path, "r"));
              file = source;
              yield* remoteDecode(() => this.#checkOutgoing(size));
              const transferId = yield* this.#sendOutgoingEffect(
                peerId,
                {
                  name: input.name,
                  mimeType: input.mimeType,
                  size,
                  sha256: hash.digest("hex"),
                  requestId: input.requestId,
                  read: (offset, length) => readExact(source, offset, length),
                },
                deadline,
              );
              return { transferId, size };
            }),
          (pending) =>
            Effect.gen({ self: this }, function* () {
              this.#spoolWaiting.delete(pending);
              this.#writing.delete(pending);
              this.#notifyStateChange();
              yield* remoteCall(() => (file ? file.close() : Promise.resolve())).pipe(Effect.catch(() => Effect.void));
              yield* remoteCall(() => rm(path, { force: true }));
            }),
        );
      }),
    );
  }).bind(this);

  #queueSpool(peerId: string, expectedSize: number | undefined): SpoolReservation {
    const reservation = { peerId, size: 0, reserved: spoolReservation(expectedSize) };
    this.#spoolWaiting.add(reservation);
    recordRestartActivity();
    return reservation;
  }

  #checkOutgoing(size: number): void {
    if (this.#stopped) throw new Error(sourceText("error.remote.fileTransportIsStopped"));
    if (size > TEAM_PROTOCOL_V2_MAX_FILE_BYTES)
      throw new TeamFileTooLargeError(sourceText("error.remote.fileTooLarge"));
  }

  #heldSpoolBytes(peerId: string, except: SpoolReservation): number {
    return [...this.#writing]
      .filter((item) => item !== except && item.peerId === peerId)
      .reduce((sum, item) => sum + Math.max(item.size, item.reserved), 0);
  }

  #reserveSpool(pending: SpoolReservation): boolean {
    if (this.#heldSpoolBytes(pending.peerId, pending) + pending.reserved > SPOOL_BYTES) return false;
    this.#spoolWaiting.delete(pending);
    this.#writing.add(pending);
    return true;
  }

  #checkSpool(own: SpoolReservation, size: number): void {
    this.#checkOutgoing(size);
    if (this.#heldSpoolBytes(own.peerId, own) + size > SPOOL_BYTES)
      throw new Error(sourceText("error.remote.fileSetBusy"));
  }

  #noRoomError(error: RemoteWorkflowError): RemoteWorkflowError {
    return this.#stopped
      ? error
      : new RemoteWorkflowError({ cause: new Error(sourceText("error.remote.fileSetBusy")) });
  }

  #reserveOutgoing(transfer: OutgoingTransfer): boolean {
    const activeBytes = [...this.#outgoing.values()]
      .filter((item) => item.peerId === transfer.peerId)
      .reduce((sum, item) => sum + item.size, 0);
    if (activeBytes + transfer.size > TEAM_PROTOCOL_V2_MAX_FILE_SET_BYTES) return false;
    transfer.lastProgressAt = Date.now();
    this.#outgoing.set(transferKey(transfer.peerId, transfer.transferId), transfer);
    return true;
  }

  readonly #sendOutgoingEffect = Effect.fn("TeamFileTransfer.sendOutgoing")(function* (
    this: TeamWebRtcFileTransfer,
    peerId: string,
    input: Pick<
      OutgoingTransfer,
      "name" | "mimeType" | "size" | "sha256" | "read" | "onProgress" | "requestId" | "idleMilliseconds"
    >,
    deadline?: number,
  ): Effect.fn.Return<string, RemoteWorkflowError> {
    const transferId = randomUUID();
    const transfer: OutgoingTransfer = {
      peerId,
      transferId,
      name: basename(input.name) || "file",
      mimeType: input.mimeType || "application/octet-stream",
      size: input.size,
      read: input.read,
      sha256: input.sha256,
      acknowledged: 0,
      acknowledgementGeneration: 0,
      awaitingOpenReply: false,
      lastProgressAt: Date.now(),
      cancelled: null,
      onProgress: input.onProgress,
      requestId: input.requestId,
      idleMilliseconds: input.idleMilliseconds,
    };
    return yield* Effect.gen({ self: this }, function* () {
      yield* this.#waitUntilEffect(
        () => this.#reserveOutgoing(transfer),
        deadline ?? Date.now() + this.#resumeMilliseconds,
      ).pipe(Effect.mapError((error) => this.#noRoomError(error)));
      recordRestartActivity();
      yield* this.#sendWithResumeEffect(transfer);
      return transferId;
    }).pipe(
      Effect.ensuring(
        Effect.sync(() => {
          this.#outgoing.delete(transferKey(peerId, transferId));
          this.#notifyStateChange();
        }),
      ),
    );
  });

  watchIncoming(
    peerId: string,
    requestId: string,
    size: number,
    onProgress: (received: number, size: number) => void,
  ): IncomingFileWatch {
    const watch: IncomingWatch = {
      peerId,
      requestId,
      size,
      onProgress,
      transferId: null,
      taken: [],
      stopped: false,
      lastProgressAt: performance.now(),
      verifying: false,
    };
    for (const item of this.#watches)
      if (item.stopped && item.peerId === peerId && item.size === size && item.transferId === null)
        this.#watches.delete(item);
    this.#watches.add(watch);
    const refuseLater = (transferId: string) => {
      const error = new Error(sourceText("error.remote.downloadStopped"));
      void Effect.runPromise(
        this.#owned(
          Effect.all(
            [
              this.#frames.withPermit(this.#cancelEffect(transferKey(peerId, transferId), error)),
              this.#sendCancel(peerId, transferId, error),
            ],
            { concurrency: "unbounded" },
          ),
        ),
      ).catch(() => undefined);
    };
    return {
      retry: (id) => {
        watch.requestId = id;
      },
      stalled: Effect.gen({ self: this }, function* () {
        while (!watch.verifying) {
          const remaining = watch.lastProgressAt + DOWNLOAD_IDLE_MILLISECONDS - performance.now();
          if (remaining > 0) yield* Effect.sleep(Math.ceil(remaining));
          else if (!this.#connectedPeers.has(peerId) || !this.#acceptPeer(peerId))
            yield* Effect.sleep(DOWNLOAD_IDLE_MILLISECONDS);
          else return yield* new RemoteWorkflowError({ cause: new Error(sourceText("error.remote.downloadTimeout")) });
        }
        return yield* Effect.never;
      }),
      end: (answered) => {
        if (watch.stopped || !this.#watches.delete(watch)) return;
        const shared = [...this.#watches].some((item) => !item.stopped && item.peerId === peerId && item.size === size);
        const others = shared ? [] : watch.taken.filter((transferId) => transferId !== answered);
        for (const transferId of others) refuseLater(transferId);
      },
      stop: Effect.sync(() => {
        if (watch.stopped) return;
        watch.stopped = true;
        const { transferId } = watch;
        if (transferId === null) {
          const timer = setTimeout(() => this.#watches.delete(watch), STOPPED_WATCH_MILLISECONDS);
          timer.unref?.();
          return;
        }
        this.#watches.delete(watch);
        refuseLater(transferId);
      }),
    };
  }

  readonly #receiveCompleted = Effect.fn("TeamFileTransfer.receiveCompleted")(function* (
    this: TeamWebRtcFileTransfer,
    peerId: string,
    transferId: string,
    timeoutMs = 60_000,
  ): Effect.fn.Return<CompletedTransfer, RemoteWorkflowError> {
    return yield* this.#owned(
      Effect.gen({ self: this }, function* () {
        const key = transferKey(peerId, transferId);
        const completed = this.#completed.get(key);
        if (completed) return completed;
        if (this.#stopped)
          return yield* new RemoteWorkflowError({ cause: new Error(sourceText("error.remote.fileTransportStopped")) });
        if (this.#waiters.has(key))
          return yield* new RemoteWorkflowError({ cause: new Error("The WebRTC file is already being received.") });
        return yield* Effect.callback<CompletedTransfer, RemoteWorkflowError>((resume) => {
          const timer = setTimeout(() => {
            this.#waiters.delete(key);
            resume(
              Effect.fail(
                new RemoteWorkflowError({ cause: new Error(sourceText("error.remote.fileTransferTimeout")) }),
              ),
            );
          }, timeoutMs);
          timer.unref?.();
          this.#waiters.set(key, {
            timer,
            resolve: (file) => resume(Effect.succeed(file)),
            reject: (cause) => resume(Effect.fail(new RemoteWorkflowError({ cause }))),
          });
          return Effect.sync(() => {
            clearTimeout(timer);
            this.#waiters.delete(key);
          });
        });
      }),
    );
  });

  readonly consume = Effect.fn("TeamFileTransfer.consume")(function* (
    this: TeamWebRtcFileTransfer,
    peerId: string,
    transferId: string,
  ): Effect.fn.Return<{ bytes: Uint8Array; name: string; mimeType: string }, RemoteWorkflowError> {
    return yield* this.#owned(
      Effect.acquireUseRelease(
        this.#receiveCompleted(peerId, transferId),
        (completed) =>
          completed.bytes !== undefined
            ? Effect.succeed({ bytes: completed.bytes, name: completed.name, mimeType: completed.mimeType })
            : remoteCall(() => readFile(completed.path)).pipe(
                Effect.map((bytes) => ({
                  bytes: new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength),
                  name: completed.name,
                  mimeType: completed.mimeType,
                })),
              ),
        (completed) => this.#releaseCompleted(peerId, transferId, completed.path),
      ),
    );
  }).bind(this);

  readonly useReceived = Effect.fn("TeamFileTransfer.useReceived")(function* <T, E, R>(
    this: TeamWebRtcFileTransfer,
    peerId: string,
    transferId: string,
    use: (file: ReceivedWebRtcFile) => Effect.Effect<T, E, R>,
  ): Effect.fn.Return<T, E | RemoteWorkflowError, R> {
    return yield* this.#owned(
      Effect.acquireUseRelease(
        this.#receiveCompleted(peerId, transferId).pipe(
          Effect.flatMap((completed) => {
            const bytes = completed.bytes;
            if (bytes === undefined) return Effect.succeed(completed);
            return Effect.gen({ self: this }, function* () {
              const path = join(this.#directory, `${completed.transferId}.part`);
              yield* remoteCall(() => mkdir(this.#directory, { recursive: true, mode: 0o700 }));
              yield* remoteCall(() => writeFile(path, bytes, { mode: 0o600 }));
              return {
                peerId: completed.peerId,
                transferId: completed.transferId,
                name: completed.name,
                mimeType: completed.mimeType,
                size: completed.size,
                path,
              };
            });
          }),
        ),
        use,
        (file) => this.#releaseCompleted(peerId, transferId, file.path),
      ),
    );
  });

  #releaseCompleted(peerId: string, transferId: string, path: string): Effect.Effect<void> {
    return Effect.gen({ self: this }, function* () {
      const key = transferKey(peerId, transferId);
      this.#clearExpiration(key);
      this.#completed.delete(key);
      this.#admitWaitingOpensLater();
      if (path) yield* remoteCall(() => rm(path, { force: true })).pipe(Effect.catch(() => Effect.void));
    });
  }

  #owned<A, E, R>(operation: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> {
    return Effect.suspend(() => {
      const done = Deferred.makeUnsafe<void>();
      this.#operations.add(done);
      return operation.pipe(
        Effect.ensuring(
          Effect.sync(() => this.#operations.delete(done)).pipe(Effect.andThen(Deferred.succeed(done, undefined))),
        ),
      );
    });
  }

  holdPartialUploads(): void {
    const uploads = this.#uploads;
    if (!uploads || this.#stopped) return;
    this.#stopped = true;
    for (const [key, transfer] of this.#incoming) {
      const { sessionId, transferId, size, sha256 } = transfer;
      if (sessionId === null) continue;
      uploads.held.hold(
        { sessionId, transferId, size, sha256 },
        this.#owned(this.#frames.withPermit(this.#releasePartial(key, transfer, uploads.held.directory))),
      );
    }
  }

  readonly #releasePartial = Effect.fn("TeamFileTransfer.releasePartial")(function* (
    this: TeamWebRtcFileTransfer,
    key: string,
    transfer: IncomingTransfer,
    directory: string,
  ): Effect.fn.Return<PartialUpload | null> {
    const file = transfer.file;
    if (this.#incoming.get(key) !== transfer || !file) return null;
    return yield* Effect.gen({ self: this }, function* () {
      yield* this.#flushWriteBuffer(transfer);
      const path = join(directory, `${randomUUID()}.part`);
      return yield* remoteCall(async () => {
        transfer.file = null;
        await file.close();
        await rename(transfer.path, path);
        this.#incoming.delete(key);
        return { path, received: transfer.received };
      });
    }).pipe(Effect.orElseSucceed(() => null));
  });

  readonly stop = Effect.fn("TeamFileTransfer.stop")(function* (this: TeamWebRtcFileTransfer) {
    this.#stopped = true;
    this.#incomingQueue.length = 0;
    this.#writingAbort.abort();
    for (const waiter of this.#waiters.values()) {
      clearTimeout(waiter.timer);
      waiter.reject(new Error(sourceText("error.remote.fileTransportStopped")));
    }
    this.#waiters.clear();
    this.#waitingOpens.clear();
    this.#notifyStateChange();
    this.#bridge.off("data", this.#onData);
    this.#bridge.off("disconnected", this.#onDisconnected);
    for (const timer of this.#expirationTimers.values()) clearTimeout(timer);
    this.#expirationTimers.clear();
    while (this.#operations.size)
      yield* Effect.forEach([...this.#operations], Deferred.await, { concurrency: "unbounded" });
    yield* Effect.forEach(
      [...this.#incoming.values()],
      (transfer) => {
        const file = transfer.file;
        transfer.file = null;
        return file ? remoteCall(() => file.close()).pipe(Effect.catch(() => Effect.void)) : Effect.void;
      },
      { concurrency: "unbounded" },
    );
    yield* Effect.forEach(
      [...this.#incoming.values(), ...this.#completed.values()],
      (transfer) => (transfer.path ? remoteCall(() => rm(transfer.path, { force: true })) : Effect.void),
      { concurrency: "unbounded" },
    );
    for (const timer of this.#expirationTimers.values()) clearTimeout(timer);
    this.#incoming.clear();
    this.#outgoing.clear();
    this.#completed.clear();
    this.#expirationTimers.clear();
    if (this.#uploads) yield* remoteCall(() => rmdir(this.#directory)).pipe(Effect.ignore);
  }).bind(this);

  readonly #onDisconnected = (peerId: string): void => {
    this.setPeerAuthenticated(peerId, false);
  };

  readonly #onData = (
    peerId: string,
    channel: "rpc" | "events" | "files" | "desktop",
    data: string | ArrayBuffer,
  ): void => {
    if (channel !== "files" || !this.#connectedPeers.has(peerId) || !this.#acceptPeer(peerId)) return;
    this.#incomingQueue.push({ peerId, data });
    this.#startIncomingDrain();
  };

  #startIncomingDrain(): void {
    if (this.#drainingIncoming || this.#stopped || this.#incomingQueue.length === 0) return;
    this.#drainingIncoming = true;
    void Effect.runPromise(
      this.#owned(
        this.#frames.withPermit(
          Effect.gen({ self: this }, function* () {
            while (!this.#stopped) {
              const next = this.#incomingQueue.shift();
              if (!next) break;
              yield* this.#handleData(next.peerId, next.data).pipe(
                Effect.catch((error) => this.#failFrame(next.peerId, fileTransferId(next.data), error.cause)),
              );
            }
          }),
        ),
      ).pipe(
        Effect.ensuring(
          Effect.sync(() => {
            this.#drainingIncoming = false;
            if (this.#incomingQueue.length > 0 && !this.#stopped) this.#startIncomingDrain();
          }),
        ),
      ),
    ).catch(() => undefined);
  }

  readonly #handleData = Effect.fn("TeamFileTransfer.handleData")(function* (
    this: TeamWebRtcFileTransfer,
    peerId: string,
    data: string | ArrayBuffer,
  ): Effect.fn.Return<void, RemoteWorkflowError> {
    if (this.#stopped) return;
    if (isString(data)) {
      const frame = yield* remoteDecode(() =>
        decodeTeamProtocolV2FileControlFrame(data, this.#requestPending !== undefined),
      );
      const key = transferKey(peerId, frame.transferId);
      if (frame.type === "file-open") {
        if (frame.requestId !== undefined && !this.#requestPending?.(peerId, frame.requestId))
          return yield* this.#refuse(peerId, frame.transferId, new Error(sourceText("error.remote.downloadStopped")));
        const existing = this.#incoming.get(key);
        if (existing) {
          if (existing.size !== frame.size || existing.sha256 !== frame.sha256)
            return yield* new RemoteWorkflowError({ cause: new Error("The resumed WebRTC file metadata changed.") });
          existing.completeReceived = false;
          existing.outOfOrder.clear();
          existing.outOfOrderBytes = 0;
          yield* this.#acknowledge(existing);
          return;
        }
        const completed = this.#completed.get(key);
        if (completed) {
          if (completed.size !== frame.size || completed.sha256 !== frame.sha256) return;
          yield* this.#acknowledge({ peerId, transferId: frame.transferId, received: completed.size });
          return;
        }
        if (this.#waitingOpens.has(key)) {
          this.#waitingOpens.set(key, { peerId, frame });
          this.#scheduleExpiration(key);
          return;
        }
        const watch = [...this.#watches].find(
          (item) =>
            item.peerId === peerId &&
            item.transferId === null &&
            (frame.requestId === undefined ? item.size === frame.size : item.requestId === frame.requestId),
        );
        if (watch?.stopped) {
          this.#watches.delete(watch);
          return yield* this.#refuse(peerId, frame.transferId, new Error(sourceText("error.remote.downloadStopped")));
        }
        if (watch) {
          watch.transferId = frame.transferId;
          watch.taken.push(frame.transferId);
          watch.onProgress(0, frame.size);
        }
        if (!this.#hasIncomingRoom(peerId, frame.size)) {
          this.#waitingOpens.set(key, { peerId, frame });
          this.#scheduleExpiration(key);
          return;
        }
        yield* this.#startIncoming(peerId, frame);
      } else if (frame.type === "file-ack") {
        const outgoing = this.#outgoing.get(key);
        if (!outgoing || frame.receivedThrough > outgoing.size) return;
        if (frame.receivedThrough < outgoing.acknowledged && !outgoing.awaitingOpenReply) return;
        if (frame.receivedThrough > outgoing.acknowledged) outgoing.lastProgressAt = Date.now();
        outgoing.awaitingOpenReply = false;
        outgoing.acknowledged = frame.receivedThrough;
        outgoing.acknowledgementGeneration += 1;
        outgoing.onProgress?.(outgoing.acknowledged, outgoing.size);
        this.#notifyStateChange();
      } else if (frame.type === "file-complete") {
        const transfer = this.#incoming.get(key);
        if (!transfer) {
          if (this.#completed.has(key)) return;
          return yield* new RemoteWorkflowError({ cause: new Error("The WebRTC file is incomplete.") });
        }
        transfer.completeReceived = true;
        if (transfer.received !== transfer.size) {
          if (transfer.outOfOrder.size > 0 || this.#bridge.hasParallelLanes?.(peerId)) {
            this.#scheduleExpiration(key);
            return;
          }
          return yield* new RemoteWorkflowError({ cause: new Error("The WebRTC file is incomplete.") });
        }
        yield* this.#finalizeIncoming(peerId, key, transfer);
      } else if (frame.type === "file-cancel") {
        const outgoing = this.#outgoing.get(key);
        if (outgoing) {
          outgoing.cancelled = new Error(frame.reason);
          this.#notifyStateChange();
        }
        yield* this.#cancelEffect(key, new Error(frame.reason));
      }
      return;
    }
    const chunk = yield* remoteDecode(() => decodeTeamProtocolV2FileChunk(data));
    const key = transferKey(peerId, chunk.transferId);
    const transfer = this.#incoming.get(key);
    const end = chunk.offset + chunk.bytes.byteLength;
    if (!transfer) {
      const completed = this.#completed.get(key);
      if (completed && end <= completed.size) return;
      return yield* new RemoteWorkflowError({ cause: new Error("The WebRTC file offset is invalid.") });
    }
    if (end > transfer.size) {
      return yield* new RemoteWorkflowError({ cause: new Error("The WebRTC file offset is invalid.") });
    }
    if (end <= transfer.received) {
      this.#scheduleExpiration(key);
      return;
    }
    if (chunk.offset > transfer.received) {
      if (transfer.outOfOrder.has(chunk.offset)) {
        this.#scheduleExpiration(key);
        return;
      }
      if (transfer.outOfOrderBytes + chunk.bytes.byteLength > MAX_OUT_OF_ORDER_BYTES) {
        return yield* new RemoteWorkflowError({ cause: new Error("The WebRTC file offset is invalid.") });
      }
      transfer.outOfOrder.set(chunk.offset, chunk.bytes);
      transfer.outOfOrderBytes += chunk.bytes.byteLength;
      this.#scheduleExpiration(key);
      for (const watch of this.#watches) {
        if (watch.peerId !== peerId) continue;
        const own = watch.transferId === chunk.transferId;
        if (own || this.#waitsToStart(watch)) watch.lastProgressAt = performance.now();
      }
      return;
    }
    const skipped = transfer.received - chunk.offset;
    const fresh = skipped === 0 ? chunk.bytes : chunk.bytes.subarray(skipped);
    yield* this.#appendIncomingBytes(transfer, fresh);
    for (;;) {
      const exact = transfer.outOfOrder.get(transfer.received);
      if (exact) {
        transfer.outOfOrder.delete(transfer.received);
        transfer.outOfOrderBytes = Math.max(0, transfer.outOfOrderBytes - exact.byteLength);
        yield* this.#appendIncomingBytes(transfer, exact);
        continue;
      }
      let advanced = false;
      for (const [offset, queued] of transfer.outOfOrder) {
        if (offset > transfer.received) continue;
        transfer.outOfOrder.delete(offset);
        transfer.outOfOrderBytes = Math.max(0, transfer.outOfOrderBytes - queued.byteLength);
        const overlap = transfer.received - offset;
        if (overlap < queued.byteLength) {
          yield* this.#appendIncomingBytes(transfer, queued.subarray(overlap));
          advanced = true;
          break;
        }
      }
      if (!advanced) break;
    }
    this.#scheduleExpiration(key);
    for (const watch of this.#watches) {
      if (watch.peerId !== peerId) continue;
      const own = watch.transferId === chunk.transferId;
      if (own || this.#waitsToStart(watch)) watch.lastProgressAt = performance.now();
      if (own) watch.onProgress(transfer.received, transfer.size);
    }
    if (transfer.received === transfer.size || transfer.received - transfer.lastAcknowledged >= ACK_INTERVAL_BYTES) {
      transfer.lastAcknowledged = transfer.received;
      yield* this.#acknowledge(transfer);
    }
    if (transfer.completeReceived && transfer.received === transfer.size) {
      yield* this.#finalizeIncoming(peerId, key, transfer);
    }
  });

  readonly #appendIncomingBytes = Effect.fn("TeamFileTransfer.appendIncoming")(function* (
    this: TeamWebRtcFileTransfer,
    transfer: IncomingTransfer,
    fresh: Uint8Array,
  ): Effect.fn.Return<void, RemoteWorkflowError> {
    if (transfer.bytes) {
      transfer.bytes.set(fresh, transfer.received);
    } else if (transfer.file) {
      if (transfer.writeBufferBytes === 0) transfer.writeBufferStart = transfer.received;
      transfer.writeBufferParts.push(fresh);
      transfer.writeBufferBytes += fresh.byteLength;
    }
    transfer.hash?.update(fresh);
    transfer.received += fresh.byteLength;
    if (transfer.file && transfer.writeBufferBytes >= WRITE_COALESCE_BYTES) {
      yield* this.#flushWriteBuffer(transfer);
    }
  });

  readonly #flushWriteBuffer = Effect.fn("TeamFileTransfer.flushWriteBuffer")(function* (
    this: TeamWebRtcFileTransfer,
    transfer: IncomingTransfer,
  ): Effect.fn.Return<void, RemoteWorkflowError> {
    const file = transfer.file;
    if (!file || transfer.writeBufferBytes === 0) return;
    const position = transfer.writeBufferStart;
    const parts = transfer.writeBufferParts;
    const total = transfer.writeBufferBytes;
    transfer.writeBufferParts = [];
    transfer.writeBufferBytes = 0;
    const payload = parts.length === 1 && parts[0] ? parts[0] : Buffer.concat(parts, total);
    yield* remoteCall(() => writeAll(file, payload, position));
  });

  readonly #finalizeIncoming = Effect.fn("TeamFileTransfer.finalizeIncoming")(function* (
    this: TeamWebRtcFileTransfer,
    peerId: string,
    key: string,
    transfer: IncomingTransfer,
  ): Effect.fn.Return<void, RemoteWorkflowError> {
    for (const watch of this.#watches)
      if (watch.peerId === peerId && watch.transferId === transfer.transferId) watch.verifying = true;
    yield* this.#flushWriteBuffer(transfer);
    const file = transfer.file;
    if (file) {
      transfer.file = null;
      yield* remoteCall(() => file.close());
    }
    const actualHash = transfer.hash
      ? transfer.hash.digest("hex")
      : yield* sha256File(transfer.path, transfer.size).pipe(toRemoteWorkflowError);
    if (actualHash !== transfer.sha256) {
      const error = new Error("The WebRTC file hash is invalid.");
      yield* this.#bridge
        .send(
          peerId,
          "files",
          encodeTeamProtocolV2Frame({
            version: 2,
            type: "file-cancel",
            transferId: transfer.transferId,
            reason: error.message,
          }),
        )
        .pipe(Effect.catch(() => Effect.void));
      yield* this.#cancelEffect(key, error);
      return yield* new RemoteWorkflowError({ cause: error });
    }
    this.#incoming.delete(key);
    const completed: CompletedTransfer = {
      peerId,
      transferId: transfer.transferId,
      name: transfer.name,
      mimeType: transfer.mimeType,
      size: transfer.size,
      sha256: transfer.sha256,
      path: transfer.path,
      ...(transfer.bytes ? { bytes: transfer.bytes } : {}),
    };
    this.#completed.set(key, completed);
    this.#scheduleExpiration(key);
    for (const watch of this.#watches)
      if (watch.peerId === peerId && watch.transferId === transfer.transferId) watch.transferId = null;
    const waiter = this.#waiters.get(key);
    if (waiter) {
      clearTimeout(waiter.timer);
      this.#waiters.delete(key);
      waiter.resolve(completed);
    }
  });

  #acknowledge({
    peerId,
    transferId,
    received,
  }: Pick<IncomingTransfer, "peerId" | "transferId" | "received">): Effect.Effect<void, RemoteWorkflowError> {
    return this.#bridge
      .send(
        peerId,
        "files",
        encodeTeamProtocolV2Frame({ version: 2, type: "file-ack", transferId, receivedThrough: received }),
      )
      .pipe(
        Effect.catchIf(
          () => this.#uploads !== null,
          () => Effect.void,
        ),
      );
  }

  #waitsToStart({ peerId, transferId }: IncomingWatch): boolean {
    return transferId === null || this.#waitingOpens.has(transferKey(peerId, transferId));
  }

  #hasIncomingRoom(peerId: string, size: number): boolean {
    const activeBytes = [...this.#incoming.values(), ...this.#completed.values()]
      .filter((item) => item.peerId === peerId)
      .reduce((sum, item) => sum + item.size, 0);
    return activeBytes + size <= TEAM_PROTOCOL_V2_MAX_FILE_SET_BYTES;
  }

  readonly #startIncoming = Effect.fn("TeamFileTransfer.startIncoming")(function* (
    this: TeamWebRtcFileTransfer,
    peerId: string,
    frame: FileOpenFrame,
  ): Effect.fn.Return<void, RemoteWorkflowError> {
    const key = transferKey(peerId, frame.transferId);
    const sessionId = this.#uploads?.sessionId() ?? null;
    if (this.#uploads === null && frame.size <= MEMORY_TRANSFER_BYTES) {
      recordRestartActivity();
      const transfer: IncomingTransfer = {
        peerId,
        sessionId,
        transferId: frame.transferId,
        name: frame.name,
        mimeType: frame.mimeType,
        size: frame.size,
        sha256: frame.sha256,
        path: "",
        file: null,
        bytes: new Uint8Array(frame.size),
        hash: createHash("sha256"),
        received: 0,
        lastAcknowledged: 0,
        writeBufferStart: 0,
        writeBufferParts: [],
        writeBufferBytes: 0,
        outOfOrder: new Map(),
        outOfOrderBytes: 0,
        completeReceived: false,
      };
      this.#incoming.set(key, transfer);
      this.#scheduleExpiration(key);
      yield* this.#acknowledge(transfer);
      return;
    }
    const path = join(this.#directory, `${frame.transferId}.part`);
    yield* remoteCall(() => mkdir(this.#directory, { recursive: true, mode: 0o700 }));
    const received = yield* this.#adoptHeldUpload(sessionId, frame, path);
    const file = yield* remoteCall(() => open(path, received > 0 ? "r+" : "w", 0o600));
    recordRestartActivity();
    const transfer: IncomingTransfer = {
      peerId,
      sessionId,
      transferId: frame.transferId,
      name: frame.name,
      mimeType: frame.mimeType,
      size: frame.size,
      sha256: frame.sha256,
      path,
      file,
      bytes: null,
      hash: received === 0 ? createHash("sha256") : null,
      received,
      lastAcknowledged: received,
      writeBufferStart: received,
      writeBufferParts: [],
      writeBufferBytes: 0,
      outOfOrder: new Map(),
      outOfOrderBytes: 0,
      completeReceived: false,
    };
    this.#incoming.set(key, transfer);
    this.#scheduleExpiration(key);
    yield* this.#acknowledge(transfer);
  });

  readonly #adoptHeldUpload = Effect.fn("TeamFileTransfer.adoptHeldUpload")(function* (
    this: TeamWebRtcFileTransfer,
    sessionId: string | null,
    { transferId, size, sha256 }: FileOpenFrame,
    path: string,
  ): Effect.fn.Return<number> {
    if (!this.#uploads || sessionId === null) return 0;
    const partial = yield* this.#uploads.held.take({ sessionId, transferId, size, sha256 });
    if (!partial) return 0;
    return yield* remoteCall(() => rename(partial.path, path)).pipe(
      Effect.as(partial.received),
      Effect.catch(() => remoteCall(() => rm(partial.path, { force: true })).pipe(Effect.ignore, Effect.as(0))),
    );
  });

  #admitWaitingOpensLater(): void {
    if (this.#waitingOpens.size === 0 || this.#stopped) return;
    void Effect.runPromise(this.#owned(this.#frames.withPermit(this.#admitWaitingOpens()))).catch(() => undefined);
  }

  readonly #admitWaitingOpens = Effect.fn("TeamFileTransfer.admitWaitingOpens")(function* (
    this: TeamWebRtcFileTransfer,
  ) {
    for (const [key, { peerId, frame }] of this.#waitingOpens) {
      if (this.#stopped) return;
      if (!this.#hasIncomingRoom(peerId, frame.size)) continue;
      this.#waitingOpens.delete(key);
      yield* this.#startIncoming(peerId, frame).pipe(
        Effect.catch((error) => this.#failFrame(peerId, frame.transferId, error.cause)),
        Effect.catch(() => Effect.void),
      );
    }
  });

  readonly #cancelEffect = Effect.fn("TeamFileTransfer.cancel")(function* (
    this: TeamWebRtcFileTransfer,
    key: string,
    error: Error,
  ): Effect.fn.Return<void, RemoteWorkflowError> {
    this.#clearExpiration(key);
    this.#waitingOpens.delete(key);
    const transfer = this.#incoming.get(key);
    if (transfer) {
      this.#incoming.delete(key);
      const file = transfer.file;
      transfer.file = null;
      if (file) yield* remoteCall(() => file.close()).pipe(Effect.catch(() => Effect.void));
      if (transfer.path) yield* remoteCall(() => rm(transfer.path, { force: true }));
    }
    const completed = this.#completed.get(key);
    if (completed) {
      this.#completed.delete(key);
      if (completed.path) yield* remoteCall(() => rm(completed.path, { force: true }));
    }
    const waiter = this.#waiters.get(key);
    if (waiter) {
      clearTimeout(waiter.timer);
      this.#waiters.delete(key);
      waiter.reject(error);
    }
    this.#admitWaitingOpensLater();
  });

  #sendCancel(peerId: string, transferId: string, error: Error) {
    return this.#bridge
      .send(
        peerId,
        "files",
        encodeTeamProtocolV2Frame({ version: 2, type: "file-cancel", transferId, reason: error.message.slice(0, 256) }),
      )
      .pipe(Effect.catch(() => Effect.void));
  }

  readonly #refuse = Effect.fn("TeamFileTransfer.refuse")(function* (
    this: TeamWebRtcFileTransfer,
    peerId: string,
    transferId: string,
    error: Error,
  ): Effect.fn.Return<void, RemoteWorkflowError> {
    yield* this.#sendCancel(peerId, transferId, error);
    yield* this.#cancelEffect(transferKey(peerId, transferId), error);
  });

  readonly #failFrame = Effect.fn("TeamFileTransfer.failFrame")(function* (
    this: TeamWebRtcFileTransfer,
    peerId: string,
    transferId: string | null,
    error: unknown,
  ): Effect.fn.Return<void, RemoteWorkflowError> {
    if (!transferId) {
      this.setPeerAuthenticated(peerId, false);
      yield* this.#bridge.disconnectPeer(peerId).pipe(Effect.catch(() => Effect.void));
      return;
    }
    const failure = error instanceof Error ? error : new Error(sourceText("error.remote.fileTransferFailed"));
    yield* this.#refuse(peerId, transferId, failure);
  });

  readonly #sendWithResumeEffect = Effect.fn("TeamFileTransfer.sendWithResume")(function* (
    this: TeamWebRtcFileTransfer,
    transfer: OutgoingTransfer,
  ): Effect.fn.Return<void, RemoteWorkflowError> {
    const windowMilliseconds = transfer.idleMilliseconds ?? this.#resumeMilliseconds;
    const stalled = () =>
      new RemoteWorkflowError({ cause: new TeamFileStalledError(sourceText("error.remote.fileResumeFailed")) });
    while (Date.now() < transfer.lastProgressAt + windowMilliseconds) {
      if (transfer.cancelled) return yield* new RemoteWorkflowError({ cause: transfer.cancelled });
      yield* this.#waitUntilEffect(
        () => this.#connectedPeers.has(transfer.peerId),
        transfer.lastProgressAt + windowMilliseconds,
      ).pipe(
        Effect.catchIf(
          () => transfer.idleMilliseconds !== undefined && !this.#stopped,
          () => Effect.fail(stalled()),
        ),
      );
      const generation = transfer.acknowledgementGeneration;
      transfer.awaitingOpenReply = true;
      const attempt = yield* Effect.gen({ self: this }, function* () {
        yield* this.#bridge.send(
          transfer.peerId,
          "files",
          encodeTeamProtocolV2Frame(
            {
              version: 2,
              type: "file-open",
              transferId: transfer.transferId,
              name: transfer.name,
              size: transfer.size,
              mimeType: transfer.mimeType,
              sha256: transfer.sha256,
              ...(transfer.requestId === undefined ? {} : { requestId: transfer.requestId }),
            },
            transfer.requestId !== undefined,
          ),
        );
        yield* this.#waitUntilEffect(
          () =>
            Boolean(transfer.cancelled) ||
            transfer.acknowledgementGeneration > generation ||
            !this.#connectedPeers.has(transfer.peerId),
          transfer.lastProgressAt + windowMilliseconds,
        );
        if (transfer.cancelled) return yield* new RemoteWorkflowError({ cause: transfer.cancelled });
        if (!this.#connectedPeers.has(transfer.peerId)) return false;
        let prefetched: { start: number; promise: Promise<Uint8Array> } | null = null;
        let usedParallelLanes = Boolean(this.#bridge.hasParallelLanes?.(transfer.peerId));
        const sendParts = Effect.gen({ self: this }, function* () {
          for (let start = transfer.acknowledged; start < transfer.size; start += FILE_PART_BYTES) {
            if (this.#bridge.hasParallelLanes?.(transfer.peerId)) usedParallelLanes = true;
            const windowWaitStartedAt = Date.now();
            while (
              this.#bridge.hasParallelLanes?.(transfer.peerId) &&
              start - transfer.acknowledged >= MAX_IN_FLIGHT_BYTES
            ) {
              if (transfer.cancelled) return yield* new RemoteWorkflowError({ cause: transfer.cancelled });
              if (!this.#connectedPeers.has(transfer.peerId)) return false;
              const now = Date.now();
              const deadline = transfer.lastProgressAt + windowMilliseconds;
              if (now >= deadline) {
                return yield* transfer.idleMilliseconds !== undefined && !this.#stopped
                  ? stalled()
                  : new RemoteWorkflowError({ cause: new Error(sourceText("error.remote.fileTransferTimeout")) });
              }
              const ackBeforeWait = transfer.acknowledged;
              const resendDeadline = Math.max(transfer.lastProgressAt, windowWaitStartedAt) + PARALLEL_RESEND_IDLE_MS;
              if (now >= resendDeadline) return false;
              yield* this.#waitUntilEffect(
                () =>
                  Boolean(transfer.cancelled) ||
                  !this.#connectedPeers.has(transfer.peerId) ||
                  !this.#bridge.hasParallelLanes?.(transfer.peerId) ||
                  transfer.acknowledged > ackBeforeWait ||
                  start - transfer.acknowledged < MAX_IN_FLIGHT_BYTES,
                Math.min(deadline, resendDeadline, now + WINDOW_RECHECK_MS),
              ).pipe(
                Effect.catchIf(
                  () => Date.now() < deadline && !this.#stopped,
                  () => Effect.void,
                ),
              );
            }
            if (this.#hasSmallerActiveTransfer(transfer)) {
              yield* Effect.sleep(4);
            }
            const nextLength = Math.min(transfer.size - start, FILE_PART_BYTES);
            const readPromise = prefetched && prefetched.start === start ? prefetched.promise : null;
            prefetched = null;
            const part = yield* remoteCall(() => readPromise ?? transfer.read(start, nextLength));
            if (this.#bridge.sendBatch) {
              const batch: ArrayBuffer[] = [];
              for (let index = 0; index < part.length; index += FILE_CHUNK_BYTES) {
                if (transfer.cancelled) return yield* new RemoteWorkflowError({ cause: transfer.cancelled });
                const chunk = yield* remoteDecode(() =>
                  encodeTeamProtocolV2FileChunk({
                    transferId: transfer.transferId,
                    offset: start + index,
                    bytes: part.subarray(index, index + FILE_CHUNK_BYTES),
                  }),
                );
                batch.push(chunk.buffer instanceof ArrayBuffer ? chunk.buffer : new Uint8Array(chunk).buffer);
              }
              const nextStart = start + FILE_PART_BYTES;
              if (
                nextStart < transfer.size &&
                (!this.#bridge.hasParallelLanes?.(transfer.peerId) ||
                  nextStart - transfer.acknowledged < MAX_IN_FLIGHT_BYTES)
              ) {
                const promise = transfer.read(nextStart, Math.min(transfer.size - nextStart, FILE_PART_BYTES));
                promise.catch(() => undefined);
                prefetched = { start: nextStart, promise };
              }
              yield* this.#bridge.sendBatch(transfer.peerId, "files", batch);
            } else {
              for (let index = 0; index < part.length; index += FILE_CHUNK_BYTES) {
                if (transfer.cancelled) return yield* new RemoteWorkflowError({ cause: transfer.cancelled });
                const chunk = yield* remoteDecode(() =>
                  encodeTeamProtocolV2FileChunk({
                    transferId: transfer.transferId,
                    offset: start + index,
                    bytes: part.subarray(index, index + FILE_CHUNK_BYTES),
                  }),
                );
                yield* this.#bridge.send(
                  transfer.peerId,
                  "files",
                  chunk.buffer instanceof ArrayBuffer ? chunk.buffer : new Uint8Array(chunk).buffer,
                );
              }
            }
          }
          return true;
        }).pipe(
          Effect.ensuring(
            Effect.suspend(() => {
              if (!prefetched) return Effect.void;
              const pendingRead = prefetched.promise;
              prefetched = null;
              return remoteCall(() => pendingRead).pipe(Effect.catch(() => Effect.void));
            }),
          ),
        );
        if (!(yield* sendParts)) return false;
        yield* this.#bridge.send(
          transfer.peerId,
          "files",
          encodeTeamProtocolV2Frame({ version: 2, type: "file-complete", transferId: transfer.transferId }),
        );
        const completedSentAt = Date.now();
        if (usedParallelLanes || this.#bridge.hasParallelLanes?.(transfer.peerId)) {
          while (
            !transfer.cancelled &&
            transfer.acknowledged < transfer.size &&
            this.#connectedPeers.has(transfer.peerId)
          ) {
            const now = Date.now();
            const deadline = transfer.lastProgressAt + windowMilliseconds;
            if (now >= deadline) {
              return yield* transfer.idleMilliseconds !== undefined && !this.#stopped
                ? stalled()
                : new RemoteWorkflowError({ cause: new Error(sourceText("error.remote.fileTransferTimeout")) });
            }
            const ackAtStart = transfer.acknowledged;
            const resendDeadline = Math.min(
              deadline,
              Math.max(transfer.lastProgressAt, completedSentAt) + PARALLEL_RESEND_IDLE_MS,
            );
            if (now >= resendDeadline) return false;
            const progressed = yield* this.#waitUntilEffect(
              () =>
                Boolean(transfer.cancelled) ||
                transfer.acknowledged === transfer.size ||
                transfer.acknowledged > ackAtStart ||
                !this.#connectedPeers.has(transfer.peerId),
              resendDeadline,
            ).pipe(
              Effect.as(true),
              Effect.catchIf(
                () => Date.now() < deadline && !this.#stopped,
                () => Effect.succeed(false),
              ),
            );
            if (!progressed && transfer.acknowledged === ackAtStart) return false;
          }
        } else {
          yield* this.#waitUntilEffect(
            () =>
              Boolean(transfer.cancelled) ||
              transfer.acknowledged === transfer.size ||
              !this.#connectedPeers.has(transfer.peerId),
            transfer.lastProgressAt + windowMilliseconds,
          );
        }
        if (transfer.cancelled) return yield* new RemoteWorkflowError({ cause: transfer.cancelled });
        return this.#connectedPeers.has(transfer.peerId);
      }).pipe(Effect.result);
      if (Result.isSuccess(attempt)) {
        if (attempt.success) return;
        continue;
      }
      if (Date.now() >= transfer.lastProgressAt + windowMilliseconds) break;
      yield* this.#waitUntilEffect(
        () => !this.#connectedPeers.has(transfer.peerId),
        Math.min(transfer.lastProgressAt + windowMilliseconds, Date.now() + 2_000),
      ).pipe(Effect.catch(() => Effect.void));
    }
    if (transfer.cancelled) return yield* new RemoteWorkflowError({ cause: transfer.cancelled });
    if (transfer.idleMilliseconds !== undefined && !this.#stopped) return yield* stalled();
    return yield* new RemoteWorkflowError({ cause: new Error(sourceText("error.remote.fileResumeFailed")) });
  });

  #hasSmallerActiveTransfer(transfer: OutgoingTransfer): boolean {
    const ownRemaining = transfer.size - transfer.acknowledged;
    if (ownRemaining <= FILE_PART_BYTES * 2) return false;
    for (const other of this.#outgoing.values()) {
      if (other === transfer || other.peerId !== transfer.peerId || other.cancelled || other.awaitingOpenReply)
        continue;
      const otherRemaining = other.size - other.acknowledged;
      if (otherRemaining > 0 && otherRemaining * 2 < ownRemaining) return true;
    }
    return false;
  }

  #waitUntilEffect(predicate: () => boolean, deadline: number): Effect.Effect<void, RemoteWorkflowError> {
    return Effect.callback((resume) => {
      if (this.#stopped) {
        resume(
          Effect.fail(new RemoteWorkflowError({ cause: new Error(sourceText("error.remote.fileTransportStopped")) })),
        );
        return;
      }
      if (predicate()) {
        resume(Effect.void);
        return;
      }
      let timer: ReturnType<typeof setTimeout>;
      const cleanup = () => {
        clearTimeout(timer);
        this.#stateWaiters.delete(check);
      };
      const check = () => {
        if (this.#stopped) {
          cleanup();
          resume(
            Effect.fail(new RemoteWorkflowError({ cause: new Error(sourceText("error.remote.fileTransportStopped")) })),
          );
          return;
        }
        if (!predicate()) return;
        cleanup();
        resume(Effect.void);
      };
      timer = setTimeout(
        () => {
          cleanup();
          resume(
            Effect.fail(new RemoteWorkflowError({ cause: new Error(sourceText("error.remote.fileTransferTimeout")) })),
          );
        },
        Math.max(1, deadline - Date.now()),
      );
      this.#stateWaiters.add(check);
      check();
      return Effect.sync(cleanup);
    });
  }

  #notifyStateChange(): void {
    for (const waiter of [...this.#stateWaiters]) waiter();
  }

  #scheduleExpiration(key: string): void {
    this.#clearExpiration(key);
    const timer = setTimeout(() => {
      this.#expirationTimers.delete(key);
      const expired = new Error(sourceText("error.remote.fileResumeExpired"));
      void Effect.runPromise(this.#owned(this.#frames.withPermit(this.#cancelEffect(key, expired)))).catch(
        () => undefined,
      );
    }, this.#resumeMilliseconds);
    timer.unref?.();
    this.#expirationTimers.set(key, timer);
  }

  #clearExpiration(key: string): void {
    const timer = this.#expirationTimers.get(key);
    if (timer) clearTimeout(timer);
    this.#expirationTimers.delete(key);
  }
}

async function writeAll(file: FileHandle, bytes: Uint8Array, position: number): Promise<void> {
  let written = 0;
  while (written < bytes.byteLength) {
    const { bytesWritten } = await file.write(bytes, written, bytes.byteLength - written, position + written);
    if (bytesWritten <= 0) throw new Error("The WebRTC file write did not complete.");
    written += bytesWritten;
  }
}

function transferKey(peerId: string, transferId: string): string {
  return `${peerId}\0${transferId}`;
}

function fileTransferId(data: string | ArrayBuffer): string | null {
  try {
    return isString(data)
      ? decodeTeamProtocolV2FileControlFrame(data).transferId
      : decodeTeamProtocolV2FileChunk(data).transferId;
  } catch {
    return null;
  }
}
