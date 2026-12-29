import { sha256 } from "@noble/hashes/sha2.js";
import {
  decodeTeamProtocolV2FileChunk,
  decodeTeamProtocolV2FileControlFrame,
  encodeTeamProtocolV2Frame,
} from "@openbot/contracts/team-protocol/v2";
import { sourceText } from "@openbot/i18n/source";
import { Effect } from "effect";
import { base64ToBytes, bytesToBase64 } from "./base64";
import { type ClientTimer, clientRuntime } from "./client-runtime";
import { FileTransferError, fileTransferError, MOBILE_ATTACHMENT_BYTES } from "./file-upload";
import { EncodedFileChunk, joinedPartText } from "./webrtc-packet-text";

function transferFailure(message: string): FileTransferError {
  return new FileTransferError({ message });
}

const SAVED_PART_BYTES = 960 * 1024;
const DOWNLOAD_IDLE_MS = 60_000;
const ACK_BYTES = 1024 * 1024;
const MAX_OUT_OF_ORDER_BYTES = 16 * 1024 * 1024;

export interface DownloadTarget {
  ref: string;
  write: (base64: string, append: boolean) => Effect.Effect<void, FileTransferError>;
  writeBytes?: ((bytes: Uint8Array, append: boolean) => Effect.Effect<void, FileTransferError>) | undefined;
}

export interface NativeDownloadDigest {
  bytes: (bytes: Uint8Array) => Effect.Effect<string, FileTransferError>;
  file: (ref: string) => Effect.Effect<string, FileTransferError>;
}

function partBytes(part: Uint8Array | string): Uint8Array {
  return typeof part === "string" ? base64ToBytes(part) : part;
}

function joinedBytes(encodedParts: readonly (Uint8Array | string)[]): Uint8Array<ArrayBuffer> {
  const parts = encodedParts.map(partBytes);
  if (parts.length === 1 && parts[0]) {
    const only = parts[0];
    if (only.buffer instanceof ArrayBuffer) return new Uint8Array(only.buffer, only.byteOffset, only.byteLength);
  }
  const joined = new Uint8Array(parts.reduce((total, part) => total + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    joined.set(part, offset);
    offset += part.length;
  }
  return joined;
}

function receivedChunk(data: ArrayBuffer | EncodedFileChunk) {
  if (data instanceof EncodedFileChunk)
    return { transferId: data.transferId, offset: data.offset, size: data.size, part: data.base64 };
  const { transferId, offset, bytes } = decodeTeamProtocolV2FileChunk(data);
  return { transferId, offset, size: bytes.length, part: bytes };
}

const hexDigest = (bytes: Uint8Array) => Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");

interface Download {
  name: string;
  mimeType: string;
  size: number;
  received: number;
  acknowledged: number;
  hash: ReturnType<typeof sha256.create> | null;
  subtleHash: boolean;
  native: NativeDownloadDigest | null;
  buffer: Uint8Array<ArrayBuffer> | null;
  parts: (Uint8Array | string)[];
  outOfOrder: Map<number, { part: Uint8Array | string; size: number }>;
  outOfOrderBytes: number;
  base64: string[];
  buffered: number;
  carry: Uint8Array;
  target: DownloadTarget | undefined;
  binary: boolean;
  saved: boolean;
  digest: string;
  completeReceived: boolean;
  complete: boolean;
  saving: boolean;
  allowance: DownloadAllowance | undefined;
  requestId: string | undefined;
  timer: ClientTimer;
}

export type ReceivedFile =
  | { name: string; mimeType: string; base64: string; bytes?: Uint8Array<ArrayBuffer> | undefined }
  | { name: string; mimeType: string; base64: string; file: { ref: string; size: number } };

function receivedFile(entry: Download): ReceivedFile {
  if (!entry.target) {
    if (entry.binary)
      return {
        name: entry.name,
        mimeType: entry.mimeType,
        base64: "",
        bytes: entry.buffer ?? joinedBytes(entry.parts),
      };
    return {
      name: entry.name,
      mimeType: entry.mimeType,
      base64: entry.hash ? entry.base64.join("") : bytesToBase64(joinedBytes(entry.parts)),
    };
  }
  return { name: entry.name, mimeType: entry.mimeType, base64: "", file: { ref: entry.target.ref, size: entry.size } };
}

export interface RefusedLargeFile {
  name: string;
  size: number;
}

interface DownloadAllowance {
  maxBytes: number;
  mimeType: string | undefined;
  target: DownloadTarget | undefined;
  binary: boolean;
  taken: boolean;
  released: boolean;
  requestId: string | undefined;
}

interface DownloadWatch {
  timer: ClientTimer | undefined;
  size: number;
  onProgress: (received: number, size: number) => void;
  transferId: string | null;
  requestId: string | undefined;
}

const forRequest = (entry: { requestId: string | undefined }, requestId: string | undefined) =>
  requestId === undefined || entry.requestId === requestId;

export function createRemoteFileReceiver<E, R>(
  send: (data: string) => Effect.Effect<void, E, R>,
  isRequestPending: (requestId: string) => boolean = () => true,
  nativeDigest: () => NativeDownloadDigest | null = () => null,
  stalled: (requestId: string | undefined, cancel: Effect.Effect<void, FileTransferError, R>) => void = () => undefined,
  paused: () => boolean = () => false,
  refusedLargeFile: (requestId: string, file: RefusedLargeFile) => void = () => undefined,
  hasParallelLanes: () => boolean = () => false,
) {
  const downloads = new Map<string, Download>();
  const cancelled = new Set<string>();
  const allowances = new Set<DownloadAllowance>();
  const waiters = new Map<string, { resolve: () => void; reject: (error: Error) => void; timer: ClientTimer }>();
  const ended = new Map<string, string>();
  const watches = new Set<DownloadWatch>();
  function report(id: string, received: number, size: number) {
    for (const watch of watches) if (watch.transferId === id) watch.onProgress(received, size);
  }
  function remove(id: string) {
    const entry = downloads.get(id);
    if (entry) clientRuntime.clearTimeout(entry.timer);
    downloads.delete(id);
  }
  function fail(id: string, message: string) {
    remove(id);
    const waiter = waiters.get(id);
    if (waiter) {
      clientRuntime.clearTimeout(waiter.timer);
      waiters.delete(id);
      waiter.reject(new Error(message));
      return;
    }
    ended.set(id, message);
    for (const old of ended.keys()) {
      if (ended.size <= 32) break;
      ended.delete(old);
    }
  }
  function rememberCancelled(id: string) {
    cancelled.add(id);
    for (const old of cancelled) {
      if (cancelled.size <= 32) break;
      cancelled.delete(old);
    }
  }
  function expire(id: string) {
    const entry = downloads.get(id);
    if (entry?.saving) return;
    const stopped = entry !== undefined && !entry.complete;
    if (stopped && !waiters.has(id) && paused()) return touch(id);
    fail(id, sourceText("error.remote.downloadTimeout"));
    if (!stopped) return;
    rememberCancelled(id);
    const requestId = entry.requestId ?? [...watches].find((watch) => watch.transferId === id)?.requestId;
    stalled(requestId, cancelInactive(id).pipe(Effect.tapError(() => Effect.sync(() => cancelled.delete(id)))));
  }
  function touch(id: string) {
    const entry = downloads.get(id);
    if (entry) {
      clientRuntime.clearTimeout(entry.timer);
      entry.timer = clientRuntime.setTimeout(() => expire(id), DOWNLOAD_IDLE_MS);
    }
    const waiter = waiters.get(id);
    if (waiter) {
      clientRuntime.clearTimeout(waiter.timer);
      waiter.timer = clientRuntime.setTimeout(() => expire(id), DOWNLOAD_IDLE_MS);
    }
  }
  function startWatchTimer(watch: DownloadWatch) {
    const { requestId } = watch;
    if (requestId === undefined) return;
    if (watch.timer !== undefined) clientRuntime.clearTimeout(watch.timer);
    watch.timer = clientRuntime.setTimeout(() => {
      if (watch.transferId !== null) expire(watch.transferId);
      else if (paused()) startWatchTimer(watch);
      else if (isRequestPending(requestId)) stalled(requestId, Effect.void);
    }, DOWNLOAD_IDLE_MS);
  }
  const sendFrame = (data: string) => send(data).pipe(Effect.mapError(fileTransferError));
  const cancelInactive = (transferId: string) =>
    sendFrame(
      encodeTeamProtocolV2Frame({
        version: 2,
        type: "file-cancel",
        transferId,
        reason: "The attachment download is no longer active.",
      }),
    );
  const writePart = (entry: Download, target: DownloadTarget) => {
    if (entry.hash) {
      const base64 = entry.base64.join("");
      entry.base64 = [];
      return target.write(base64, entry.saved);
    }
    const { parts } = entry;
    entry.parts = [];
    const text = joinedPartText(parts);
    if (text !== null) return target.write(text, entry.saved);
    const bytes = joinedBytes(parts);
    return target.writeBytes ? target.writeBytes(bytes, entry.saved) : target.write(bytesToBase64(bytes), entry.saved);
  };
  const save = Effect.fn("RemoteFileReceiver.save")(function* (id: string, entry: Download) {
    if (!entry.target) return true;
    const part = writePart(entry, entry.target);
    entry.buffered = 0;
    const saved = yield* part.pipe(
      Effect.as(true),
      Effect.catch(() => Effect.succeed(false)),
    );
    if (saved) {
      entry.saved = true;
      return true;
    }
    fail(id, sourceText("error.remote.downloadIncompleteRetry"));
    yield* sendFrame(
      encodeTeamProtocolV2Frame({
        version: 2,
        type: "file-cancel",
        transferId: id,
        reason: "The device could not save the attachment.",
      }),
    );
    return false;
  });
  const stopDownload = Effect.fn("RemoteFileReceiver.stopDownload")(function* (id: string) {
    rememberCancelled(id);
    fail(id, sourceText("error.remote.downloadStopped"));
    yield* cancelInactive(id).pipe(Effect.catch(() => Effect.sync(() => cancelled.delete(id))));
  });
  const isAbandoned = ({ allowance, requestId, target }: Download) =>
    allowance?.released === true && (requestId !== undefined || target !== undefined);
  const cancelTarget = Effect.fn("RemoteFileReceiver.cancelTarget")(function* (
    ref: string,
    stop: (requestId: string, error: Error) => void,
  ) {
    const stopped = new Error(sourceText("error.remote.downloadStopped"));
    const requested = [...allowances].filter((allowance) => allowance.target?.ref === ref);
    const untargeted = [...downloads].filter(
      ([, entry]) =>
        !entry.complete &&
        !entry.target &&
        entry.requestId === undefined &&
        requested.some(({ maxBytes, mimeType }) => entry.size === maxBytes && entry.mimeType === mimeType),
    );
    const running = [...downloads].filter(([, entry]) => !entry.complete && entry.target?.ref === ref);
    const matches = running.length === 0 && untargeted.length === 1 ? untargeted : running;
    for (const [id] of matches) yield* stopDownload(id);
    for (const { requestId } of requested) if (requestId !== undefined) stop(requestId, stopped);
  });
  const nativeFileDigest = (entry: Download): Effect.Effect<string | null, FileTransferError> => {
    if (!entry.native) return Effect.succeed(null);
    if (entry.target) return entry.native.file(entry.target.ref);
    return entry.native.bytes(entry.buffer ?? joinedBytes(entry.parts));
  };
  const take = Effect.fn("RemoteFileReceiver.take")(function* (id: string) {
    const reason = ended.get(id);
    if (reason !== undefined) {
      ended.delete(id);
      return yield* transferFailure(reason);
    }
    if (!downloads.get(id)?.complete) {
      if (waiters.has(id) || waiters.size >= 10)
        return yield* transferFailure(sourceText("error.remote.tooManyDownloads"));
      yield* Effect.callback<void, FileTransferError>((resume) => {
        const timer = clientRuntime.setTimeout(() => expire(id), DOWNLOAD_IDLE_MS);
        const waiter = {
          resolve: () => resume(Effect.void),
          reject: (error: Error) => resume(Effect.fail(fileTransferError(error))),
          timer,
        };
        waiters.set(id, waiter);
        return Effect.sync(() => {
          clientRuntime.clearTimeout(timer);
          if (waiters.get(id) === waiter) waiters.delete(id);
        });
      });
    }
    const entry = downloads.get(id);
    if (!entry?.complete) return yield* transferFailure(sourceText("error.remote.downloadIncompleteRetry"));
    remove(id);
    return receivedFile(entry);
  });
  const appendContiguous = (entry: Download, part: Uint8Array | string, size: number) => {
    const writeOffset = entry.received;
    entry.received += size;
    if (!entry.target && entry.binary) {
      const bytes = partBytes(part);
      if (entry.hash) entry.hash.update(bytes);
      if (size > 0) {
        entry.buffer ??= new Uint8Array(entry.size);
        entry.buffer.set(bytes, writeOffset);
      }
      entry.buffered += size;
      return;
    }
    if (entry.hash) {
      const bytes = partBytes(part);
      entry.hash.update(bytes);
      if (entry.binary) {
        entry.parts.push(bytes);
        entry.buffered += size;
      } else {
        let pending = bytes;
        if (entry.carry.length > 0) {
          pending = new Uint8Array(entry.carry.length + bytes.length);
          pending.set(entry.carry);
          pending.set(bytes, entry.carry.length);
        }
        const whole = pending.length - (pending.length % 3);
        entry.base64.push(bytesToBase64(pending.subarray(0, whole)));
        entry.buffered += whole;
        entry.carry = pending.slice(whole);
      }
    } else {
      entry.parts.push(entry.target ? part : partBytes(part));
      entry.buffered += size;
    }
  };
  const finalizeDownload = Effect.fn("RemoteFileReceiver.finalize")(function* (transferId: string, entry: Download) {
    entry.saving = true;
    if (entry.hash) {
      if (hexDigest(entry.hash.digest()) !== entry.digest) {
        fail(transferId, sourceText("error.remote.downloadDamaged"));
        return yield* transferFailure(sourceText("error.remote.downloadDamaged"));
      }
      if (entry.carry.length > 0) entry.base64.push(bytesToBase64(entry.carry));
      entry.carry = new Uint8Array(0);
      if (!(yield* save(transferId, entry))) return true;
    } else if (entry.subtleHash) {
      const joined = entry.buffer ?? joinedBytes(entry.parts);
      if (!entry.buffer) entry.parts = [joined];
      const digest = yield* Effect.tryPromise({
        try: async () => hexDigest(new Uint8Array(await globalThis.crypto.subtle.digest("SHA-256", joined))),
        catch: fileTransferError,
      }).pipe(Effect.catch(() => Effect.succeed(null)));
      if (digest !== entry.digest) {
        fail(transferId, sourceText("error.remote.downloadDamaged"));
        return yield* transferFailure(sourceText("error.remote.downloadDamaged"));
      }
    } else {
      if (!(yield* save(transferId, entry))) return true;
      if (!entry.target && !entry.buffer) entry.parts = [joinedBytes(entry.parts)];
      const digest = yield* nativeFileDigest(entry).pipe(Effect.catch(() => Effect.succeed(null)));
      if (digest?.toLowerCase() !== entry.digest) {
        fail(transferId, sourceText("error.remote.downloadDamaged"));
        return yield* transferFailure(sourceText("error.remote.downloadDamaged"));
      }
    }
    entry.saving = false;
    entry.complete = true;
    touch(transferId);
    const waiter = waiters.get(transferId);
    if (waiter) {
      clientRuntime.clearTimeout(waiter.timer);
      waiters.delete(transferId);
      waiter.resolve();
    }
    return true;
  });
  const receive = Effect.fn("RemoteFileReceiver.receive")(function* (
    data: string | ArrayBuffer | EncodedFileChunk,
    fileRequestId: boolean = false,
  ) {
    if (typeof data !== "string") {
      const chunk = yield* Effect.try({ try: () => receivedChunk(data), catch: fileTransferError });
      const entry = downloads.get(chunk.transferId);
      if (!entry) {
        if (!cancelled.has(chunk.transferId)) yield* cancelInactive(chunk.transferId);
        return true;
      }
      if (isAbandoned(entry)) {
        yield* stopDownload(chunk.transferId);
        return true;
      }
      if (chunk.offset < entry.received && chunk.offset + chunk.size <= entry.received) return true;
      if (entry.complete || chunk.offset + chunk.size > entry.size)
        return yield* transferFailure("The host sent an invalid attachment chunk.");
      if (chunk.offset > entry.received) {
        if (entry.outOfOrder.has(chunk.offset)) return true;
        if (entry.outOfOrderBytes + chunk.size > MAX_OUT_OF_ORDER_BYTES)
          return yield* transferFailure("The host sent too many out-of-order attachment chunks.");
        entry.outOfOrder.set(chunk.offset, { part: chunk.part, size: chunk.size });
        entry.outOfOrderBytes += chunk.size;
        if (chunk.size > 0) {
          touch(chunk.transferId);
          for (const watch of watches) if (watch.transferId === null) startWatchTimer(watch);
        }
        return true;
      }
      if (chunk.offset < entry.received) {
        const skipped = entry.received - chunk.offset;
        const fresh = partBytes(chunk.part).subarray(skipped);
        appendContiguous(entry, fresh, fresh.byteLength);
      } else {
        appendContiguous(entry, chunk.part, chunk.size);
      }
      for (;;) {
        let advanced = false;
        for (const [queuedOffset, queued] of [...entry.outOfOrder]) {
          const queuedEnd = queuedOffset + queued.size;
          if (queuedEnd <= entry.received) {
            entry.outOfOrder.delete(queuedOffset);
            entry.outOfOrderBytes = Math.max(0, entry.outOfOrderBytes - queued.size);
          } else if (queuedOffset <= entry.received) {
            entry.outOfOrder.delete(queuedOffset);
            entry.outOfOrderBytes = Math.max(0, entry.outOfOrderBytes - queued.size);
            if (queuedOffset < entry.received) {
              const tail = partBytes(queued.part).subarray(entry.received - queuedOffset);
              appendContiguous(entry, tail, tail.byteLength);
            } else {
              appendContiguous(entry, queued.part, queued.size);
            }
            advanced = true;
          }
        }
        if (!advanced) break;
      }
      if (entry.target && entry.buffered >= SAVED_PART_BYTES) {
        entry.saving = true;
        if (!(yield* save(chunk.transferId, entry))) return true;
        entry.saving = false;
      }
      if (chunk.size > 0) {
        touch(chunk.transferId);
        for (const watch of watches) if (watch.transferId === null) startWatchTimer(watch);
      }
      report(chunk.transferId, entry.received, entry.size);
      if (entry.received === entry.size || entry.received - entry.acknowledged >= ACK_BYTES) {
        entry.acknowledged = entry.received;
        yield* sendFrame(
          encodeTeamProtocolV2Frame({
            version: 2,
            type: "file-ack",
            transferId: chunk.transferId,
            receivedThrough: entry.received,
          }),
        );
      }
      if (entry.completeReceived && entry.received === entry.size) {
        return yield* finalizeDownload(chunk.transferId, entry);
      }
      return true;
    }
    const frame = yield* Effect.try({
      try: () => decodeTeamProtocolV2FileControlFrame(data, fileRequestId),
      catch: fileTransferError,
    });
    if (frame.type === "file-open") {
      const resumed = downloads.get(frame.transferId);
      if (resumed) {
        if (resumed.size !== frame.size || resumed.digest !== frame.sha256)
          return yield* transferFailure("The host repeated an attachment transfer.");
        if (frame.requestId !== undefined && !isRequestPending(frame.requestId)) {
          fail(frame.transferId, sourceText("error.remote.downloadStopped"));
          yield* cancelInactive(frame.transferId);
          return true;
        }
        if (!resumed.complete) {
          resumed.completeReceived = false;
          resumed.outOfOrder.clear();
          resumed.outOfOrderBytes = 0;
        }
        yield* sendFrame(
          encodeTeamProtocolV2Frame({
            version: 2,
            type: "file-ack",
            transferId: frame.transferId,
            receivedThrough: resumed.complete ? resumed.size : resumed.received,
          }),
        );
        return true;
      }
      if (frame.requestId !== undefined && !isRequestPending(frame.requestId)) {
        yield* cancelInactive(frame.transferId);
        return true;
      }
      const total = [...downloads.values()]
        .filter((entry) => !entry.allowance)
        .reduce((sum, entry) => sum + entry.size, 0);
      const open = [...allowances].filter(
        (entry) =>
          !entry.taken &&
          forRequest(entry, frame.requestId) &&
          (entry.mimeType === undefined || entry.mimeType === frame.mimeType),
      );
      const targeted = open.filter((entry) => entry.target && frame.size === entry.maxBytes);
      const onlyTarget = targeted.length === 1 ? targeted[0] : undefined;
      const allowance =
        frame.size > MOBILE_ATTACHMENT_BYTES
          ? (onlyTarget ??
            open.find((entry) => !entry.target && frame.size <= entry.maxBytes) ??
            open.find((entry) => frame.size <= entry.maxBytes))
          : frame.requestId === undefined
            ? undefined
            : onlyTarget;
      if (allowance) allowance.taken = true;
      else if (
        frame.size > MOBILE_ATTACHMENT_BYTES ||
        total + frame.size > MOBILE_ATTACHMENT_BYTES * 2 ||
        downloads.size >= 10
      ) {
        const reason = sourceText(
          frame.size <= MOBILE_ATTACHMENT_BYTES
            ? "error.remote.tooManyDownloads"
            : open.length > 0
              ? "error.remote.fileTooLarge"
              : "error.remote.attachmentTooLarge",
        );
        if (frame.requestId !== undefined && frame.size > MOBILE_ATTACHMENT_BYTES)
          refusedLargeFile(frame.requestId, { name: frame.name, size: frame.size });
        yield* sendFrame(
          encodeTeamProtocolV2Frame({ version: 2, type: "file-cancel", transferId: frame.transferId, reason }),
        );
        fail(frame.transferId, reason);
        return true;
      }
      const watch = [...watches].find(
        (item) =>
          item.transferId === null &&
          (frame.requestId === undefined ? item.size === frame.size : item.requestId === frame.requestId),
      );
      const native = nativeDigest();
      const target = allowance !== undefined && allowance === onlyTarget ? allowance.target : undefined;
      const binary =
        target === undefined &&
        (allowance?.binary === true ||
          (frame.requestId !== undefined &&
            open.some((entry) => entry.binary && !entry.target && frame.size <= entry.maxBytes)));
      const subtleHash = !native && target === undefined && binary && Boolean(globalThis.crypto?.subtle);
      downloads.set(frame.transferId, {
        name: frame.name,
        mimeType: frame.mimeType,
        size: frame.size,
        received: 0,
        acknowledged: 0,
        hash: native || subtleHash ? null : sha256.create(),
        subtleHash,
        native,
        buffer: null,
        parts: [],
        outOfOrder: new Map(),
        outOfOrderBytes: 0,
        base64: [],
        buffered: 0,
        carry: new Uint8Array(0),
        target,
        binary,
        saved: false,
        digest: frame.sha256,
        completeReceived: false,
        complete: false,
        saving: false,
        allowance,
        requestId: frame.requestId,
        timer: watch?.timer ?? clientRuntime.setTimeout(() => expire(frame.transferId), DOWNLOAD_IDLE_MS),
      });
      if (watch) {
        watch.timer = undefined;
        watch.transferId = frame.transferId;
        watch.onProgress(0, frame.size);
      }
      yield* sendFrame(
        encodeTeamProtocolV2Frame({ version: 2, type: "file-ack", transferId: frame.transferId, receivedThrough: 0 }),
      );
      return true;
    }
    if (frame.type === "file-complete") {
      const entry = downloads.get(frame.transferId);
      if (!entry || entry.complete) return true;
      if (isAbandoned(entry)) {
        remove(frame.transferId);
        return true;
      }
      entry.completeReceived = true;
      if (entry.received !== entry.size) {
        if (entry.outOfOrder.size > 0 || hasParallelLanes()) {
          touch(frame.transferId);
          return true;
        }
        fail(frame.transferId, sourceText("error.remote.downloadIncomplete"));
        return yield* transferFailure(sourceText("error.remote.downloadIncomplete"));
      }
      return yield* finalizeDownload(frame.transferId, entry);
    }
    if (frame.type === "file-cancel" && (downloads.has(frame.transferId) || waiters.has(frame.transferId))) {
      fail(frame.transferId, sourceText("error.remote.downloadStopped"));
      return true;
    }
    return false;
  });
  return {
    allow(maxBytes: number, mimeType?: string, target?: DownloadTarget, requestId?: string, binary = false) {
      const allowance: DownloadAllowance = {
        maxBytes,
        mimeType,
        target,
        binary,
        taken: false,
        released: false,
        requestId,
      };
      allowances.add(allowance);
      return () => {
        allowance.released = true;
        allowances.delete(allowance);
      };
    },
    watch(size: number, onProgress: (received: number, size: number) => void, requestId?: string) {
      const watch: DownloadWatch = { size, onProgress, transferId: null, requestId, timer: undefined };
      startWatchTimer(watch);
      watches.add(watch);
      return () => {
        if (watch.timer !== undefined) clientRuntime.clearTimeout(watch.timer);
        watches.delete(watch);
      };
    },
    clear() {
      for (const watch of watches) if (watch.timer !== undefined) clientRuntime.clearTimeout(watch.timer);
      watches.clear();
      for (const id of downloads.keys()) remove(id);
      ended.clear();
      cancelled.clear();
      for (const waiter of waiters.values()) {
        clientRuntime.clearTimeout(waiter.timer);
        waiter.reject(new Error(sourceText("error.remote.attachmentConnectionClosed")));
      }
      waiters.clear();
    },
    cancelTarget,
    take,
    receive,
  };
}
