import { playableMediaKind } from "@openbot/contracts/attachment-files";
import { Deferred, Effect, Fiber } from "effect";
import { PermitGate } from "./permit-gate";
import type { RemoteWorkflowError } from "./remote-service-effects";

const REMOTE_ATTACHMENT_CACHE_BYTES = 64 * 1024 * 1024;
const REMOTE_ATTACHMENT_CACHE_ENTRY_BYTES = 64 * 1024 * 1024;

export function canAnswerRemoteRanges(attachment: RemoteAttachment): boolean {
  return (
    playableMediaKind(attachment.mimeType) !== null && attachment.bytes.byteLength <= REMOTE_ATTACHMENT_CACHE_BYTES
  );
}
const REMOTE_ATTACHMENT_CACHE_TTL_MS = 10 * 60_000;
const REMOTE_ATTACHMENT_PREVIEWS_PER_SERVER = 2;

export interface RemoteAttachmentCacheLimits {
  bytes: number;
  ttlMs: number;
  previewsPerServer: number;
  newestFirst?: boolean;
}

const FILE_LIMITS: RemoteAttachmentCacheLimits = {
  bytes: REMOTE_ATTACHMENT_CACHE_BYTES,
  ttlMs: REMOTE_ATTACHMENT_CACHE_TTL_MS,
  previewsPerServer: REMOTE_ATTACHMENT_PREVIEWS_PER_SERVER,
};

export const REMOTE_ATTACHMENT_PREVIEW_LIMITS: RemoteAttachmentCacheLimits = {
  bytes: 96 * 1024 * 1024,
  ttlMs: 60 * 60_000,
  previewsPerServer: 6,
  newestFirst: true,
};

export class AttachmentDownloadStopped extends Error {
  constructor() {
    super("The download was stopped.");
    this.name = "AttachmentDownloadStopped";
  }
}

export interface RemoteAttachment {
  bytes: Uint8Array;
  name: string;
  mimeType: string;
}

interface PendingDownload {
  serverId: string;
  request: Deferred.Deferred<RemoteAttachment, RemoteWorkflowError>;
  waiting: boolean;
  takenOver: boolean;
  callers: number;
  fiber: Fiber.Fiber<void, never> | null;
}

interface CacheEntry {
  serverId: string;
  attachment: RemoteAttachment;
  storedAt: number;
}

export class RemoteAttachmentCache {
  readonly #entries = new Map<string, CacheEntry>();
  readonly #pending = new Map<string, PendingDownload>();
  readonly #downloads = new Map<string, PermitGate>();
  readonly #generations = new Map<string, number>();
  #epoch = 0;
  readonly #limits: RemoteAttachmentCacheLimits;
  #bytes = 0;

  constructor(limits: RemoteAttachmentCacheLimits = FILE_LIMITS) {
    this.#limits = limits;
  }

  peek(serverId: string, attachmentId: string): RemoteAttachment | null {
    this.#removeExpired();
    const key = JSON.stringify([serverId, attachmentId]);
    const entry = this.#entries.get(key);
    if (!entry) return null;
    this.#delete(key, entry);
    this.#entries.set(key, { ...entry, storedAt: performance.now() });
    this.#bytes += entry.attachment.bytes.byteLength;
    return entry.attachment;
  }

  readonly get = Effect.fn("RemoteAttachments.get")(function* (
    this: RemoteAttachmentCache,
    serverId: string,
    attachmentId: string,
    download: () => Effect.Effect<RemoteAttachment, RemoteWorkflowError>,
    preview = false,
    queued = preview,
  ) {
    const cached = this.peek(serverId, attachmentId);
    if (cached) return cached;
    const key = JSON.stringify([serverId, attachmentId]);
    const self = this;
    return yield* Effect.uninterruptibleMask((restore) =>
      Effect.gen(function* () {
        const pending = self.#pending.get(key);
        if (pending && (queued || !pending.waiting)) {
          pending.callers += 1;
          return yield* self.#awaitPending(key, pending, restore);
        }
        const generation = self.#generation(serverId);
        if (pending) {
          pending.waiting = false;
          pending.takenOver = true;
          pending.callers += 1;
          const previousFiber = pending.fiber;
          pending.fiber = yield* Effect.forkDetach(
            Effect.interruptible(
              self.#settle(key, serverId, generation, pending.request, download()).pipe(Effect.ignore),
            ),
            { startImmediately: true },
          );
          if (previousFiber) yield* Effect.forkDetach(Fiber.interrupt(previousFiber));
          return yield* self.#awaitPending(key, pending, restore);
        }
        const request = Deferred.makeUnsafe<RemoteAttachment, RemoteWorkflowError>();
        const next: PendingDownload = { serverId, request, waiting: queued, takenOver: false, callers: 1, fiber: null };
        self.#pending.set(key, next);
        const transfer = queued
          ? Effect.raceFirst(
              self
                .#downloadPermits(serverId)
                .withPermit(
                  Effect.suspend(() => {
                    if (!next.waiting) return Effect.succeed(null);
                    next.waiting = false;
                    return download();
                  }),
                )
                .pipe(
                  Effect.flatMap((attachment) => (attachment === null ? Effect.never : Effect.succeed(attachment))),
                ),
              Deferred.await(request),
            )
          : download();
        next.fiber = yield* Effect.forkDetach(
          Effect.interruptible(self.#settle(key, serverId, generation, request, transfer, next).pipe(Effect.ignore)),
          { startImmediately: true },
        );
        return yield* self.#awaitPending(key, next, restore);
      }),
    );
  });

  #awaitPending(
    key: string,
    entry: PendingDownload,
    restore: <A, E, R>(effect: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>,
  ): Effect.Effect<RemoteAttachment, RemoteWorkflowError> {
    return restore(Deferred.await(entry.request)).pipe(
      Effect.onInterrupt(() =>
        Effect.suspend(() => {
          entry.callers -= 1;
          if (entry.callers > 0 || !entry.fiber) return Effect.void;
          if (this.#pending.get(key) === entry) this.#pending.delete(key);
          const fiber = entry.fiber;
          entry.fiber = null;
          return Fiber.interrupt(fiber);
        }),
      ),
    );
  }

  #settle(
    key: string,
    serverId: string,
    generation: string,
    request: Deferred.Deferred<RemoteAttachment, RemoteWorkflowError>,
    transfer: Effect.Effect<RemoteAttachment, RemoteWorkflowError>,
    owner?: PendingDownload,
  ): Effect.Effect<RemoteAttachment, RemoteWorkflowError> {
    return transfer.pipe(
      Effect.tap((attachment) =>
        Effect.sync(() => {
          if (!owner?.takenOver && this.#generation(serverId) === generation) this.#store(key, serverId, attachment);
        }),
      ),
      Effect.onExit((exit) => (owner?.takenOver ? Effect.void : Deferred.done(request, exit))),
      Effect.ensuring(
        Effect.sync(() => {
          if (!owner?.takenOver && this.#pending.get(key)?.request === request) this.#pending.delete(key);
        }),
      ),
    );
  }

  holdUpload(serverId: string): (attachmentId: string, attachment: RemoteAttachment) => void {
    const generation = this.#generation(serverId);
    return (attachmentId, attachment) => {
      if (this.#generation(serverId) === generation)
        this.#store(JSON.stringify([serverId, attachmentId]), serverId, attachment);
    };
  }

  finishDraft(serverId: string, draftId: string, fileId?: string): void {
    this.#removeExpired();
    const key = JSON.stringify([serverId, draftId]);
    const entry = this.#entries.get(key);
    if (!entry) return;
    this.#delete(key, entry);
    if (fileId) this.#store(JSON.stringify([serverId, fileId]), serverId, entry.attachment);
  }

  has(serverId: string, attachmentId: string): boolean {
    this.#removeExpired();
    return this.#entries.has(JSON.stringify([serverId, attachmentId]));
  }

  forget(serverId: string): void {
    this.#generations.set(serverId, (this.#generations.get(serverId) ?? 0) + 1);
    for (const [key, entry] of this.#entries) if (entry.serverId === serverId) this.#delete(key, entry);
    for (const [key, pending] of this.#pending) if (pending.serverId === serverId) this.#pending.delete(key);
  }

  clear(): void {
    this.#epoch += 1;
    this.#entries.clear();
    this.#pending.clear();
    this.#bytes = 0;
  }

  #downloadPermits(serverId: string): PermitGate {
    let permits = this.#downloads.get(serverId);
    if (!permits) {
      permits = new PermitGate(this.#limits.previewsPerServer, this.#limits.newestFirst === true);
      this.#downloads.set(serverId, permits);
    }
    return permits;
  }

  #generation(serverId: string): string {
    return `${this.#epoch}:${this.#generations.get(serverId) ?? 0}`;
  }

  #removeExpired(): void {
    const now = performance.now();
    for (const [key, entry] of this.#entries) {
      if (now - entry.storedAt < this.#limits.ttlMs) break;
      this.#delete(key, entry);
    }
  }

  #store(key: string, serverId: string, attachment: RemoteAttachment): void {
    const size = attachment.bytes.byteLength;
    if (size > REMOTE_ATTACHMENT_CACHE_ENTRY_BYTES) return;
    this.#removeExpired();
    const previous = this.#entries.get(key);
    if (previous) this.#delete(key, previous);
    for (const [oldestKey, oldest] of this.#entries) {
      if (this.#bytes + size <= this.#limits.bytes) break;
      this.#delete(oldestKey, oldest);
    }
    this.#entries.set(key, { serverId, attachment, storedAt: performance.now() });
    this.#bytes += size;
  }

  #delete(key: string, entry: CacheEntry): void {
    this.#entries.delete(key);
    this.#bytes -= entry.attachment.bytes.byteLength;
  }
}
