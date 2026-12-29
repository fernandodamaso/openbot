import {
  playableMediaKind,
  SHOWN_MEDIA_TYPES,
  SVG_MIME_TYPE,
  shownMediaType,
} from "@openbot/contracts/attachment-files";
import type { AttachmentSummary } from "@openbot/contracts/ipc";
import {
  ATTACHMENT_PREVIEW_SOURCE_BYTES,
  canPreviewCopyAttachment,
} from "@openbot/contracts/team-protocol/attachment-preview-v1";
import { TEAM_PROTOCOL_V2_MAX_FILE_BYTES } from "@openbot/contracts/team-protocol/v2";
import { base64ToBytes, bytesToBase64 } from "@openbot/team-client/base64";
import type { AttachmentMediaSource } from "@openbot/ui/features/conversation/AttachmentCards";
import { createEffect, createRoot, createStore } from "solid-js";
import { createDownloadLimit } from "./web-download-limit";
import type { WebFile, WebWorkspaceRuntime } from "./web-runtime";

const WEB_THUMBNAIL_BYTES = 2 * 1024 * 1024;
const WEB_COPY_BYTES = 4 * 1024 * 1024;
const WEB_GENERATED_IMAGE_BYTES = 20 * 1024 * 1024;
const WEB_MEDIA_BYTES = TEAM_PROTOCOL_V2_MAX_FILE_BYTES;
const CACHE_BYTES = 64 * 1024 * 1024;
const CONCURRENT_DOWNLOADS = 2;
const CONCURRENT_COPY_DOWNLOADS = 6;

interface WebMediaFile {
  name: string;
  blob: Blob;
}

interface WebAttachmentMediaLoadOptions {
  priority?: boolean | undefined;
  signal?: AbortSignal | undefined;
}

export interface WebAttachmentMedia extends AttachmentMediaSource {
  load(
    attachment: AttachmentSummary,
    limit?: "thumbnail" | "generated",
    options?: WebAttachmentMediaLoadOptions,
  ): Promise<boolean>;
  file(attachmentId: string): Promise<WebMediaFile | null>;
  keep(attachment: AttachmentSummary, bytes: Uint8Array<ArrayBuffer>): void;
  copyUrl(attachmentId: string): string | undefined;
  readonly withCopies: AttachmentMediaSource & {
    load(
      attachment: AttachmentSummary,
      limit?: "thumbnail" | "generated",
      options?: WebAttachmentMediaLoadOptions,
    ): Promise<boolean>;
  };
  dispose(): void;
}

interface Entry {
  url: string;
  name: string;
  blob: Blob;
  bytes: number;
  object: boolean;
}

interface LoadingJob {
  promise: Promise<boolean>;
  controller: AbortController;
  callers: number;
  started: boolean;
}

export function createWebAttachmentMedia(
  remote: Pick<WebWorkspaceRuntime, "download"> &
    Partial<Pick<WebWorkspaceRuntime, "downloadPreview" | "downloadPoster">>,
  hostId: () => string,
  urls: { create(blob: Blob): string; revoke(url: string): void } = {
    create: (blob) => URL.createObjectURL(blob),
    revoke: (url) => URL.revokeObjectURL(url),
  },
  copies?: () => boolean | undefined,
  mediaBytes = WEB_MEDIA_BYTES,
): WebAttachmentMedia {
  const cacheBytes = mediaBytes + CACHE_BYTES;
  const entries = new Map<string, Entry>();
  const [shown, setShown] = createStore<Record<string, string>>({});
  const loading = new Map<string, LoadingJob>();
  const noPreview = new Set<string>();
  let cachedHost = "";
  let total = 0;
  let generation = 0;
  let disposed = false;

  const clear = () => {
    for (const entry of entries.values()) if (entry.object) urls.revoke(entry.url);
    for (const job of loading.values()) job.controller.abort();
    setShown(() => ({}));
    entries.clear();
    loading.clear();
    noPreview.clear();
    total = 0;
    generation += 1;
  };
  const currentHost = () => {
    const host = hostId();
    if (host !== cachedHost) {
      clear();
      cachedHost = host;
    }
    return host;
  };
  const store = (key: string, entry: Entry) => {
    const previous = entries.get(key);
    if (previous) {
      entries.delete(key);
      total -= previous.bytes;
      if (previous.object) urls.revoke(previous.url);
    }
    entries.set(key, entry);
    total += entry.bytes;
    setShown((urlsByKey) => {
      if (entry.url) urlsByKey[key] = entry.url;
      else delete urlsByKey[key];
      for (const [oldKey, old] of entries) {
        if (total <= cacheBytes || oldKey === key) break;
        entries.delete(oldKey);
        delete urlsByKey[oldKey];
        total -= old.bytes;
        if (old.object) urls.revoke(old.url);
      }
    });
  };
  const limited = createDownloadLimit(CONCURRENT_DOWNLOADS, false, 1);
  const copyLimited = createDownloadLimit(CONCURRENT_COPY_DOWNLOADS, true);

  const entryFor = (attachment: AttachmentSummary, type: string, bytes: Uint8Array<ArrayBuffer>): Entry => {
    const blob = new Blob([bytes], { type });
    const base = { name: attachment.name, blob, bytes: bytes.byteLength };
    return type === SVG_MIME_TYPE
      ? { ...base, url: `data:${SVG_MIME_TYPE};base64,${bytesToBase64(bytes)}`, object: false }
      : { ...base, url: urls.create(blob), object: true };
  };
  const limitFor = (type: string, size: "thumbnail" | "generated") =>
    playableMediaKind(type) ? mediaBytes : size === "generated" ? WEB_GENERATED_IMAGE_BYTES : WEB_THUMBNAIL_BYTES;
  const fullImageLimit = Math.max(WEB_GENERATED_IMAGE_BYTES, ATTACHMENT_PREVIEW_SOURCE_BYTES);

  async function keepDownload(
    limit: number,
    key: string,
    queue: typeof limited,
    fetchFile: () => Promise<WebFile>,
    entry: (file: WebFile, bytes: Uint8Array<ArrayBuffer>) => Entry | null,
    options?: {
      priority?: boolean | undefined;
      signal?: AbortSignal | undefined;
      negativeKey?: string | undefined;
      onStart?: (() => void) | undefined;
    },
  ) {
    const started = generation;
    const priority = Boolean(options?.priority);
    const signal = options?.signal;
    const negativeKey = options?.negativeKey;
    const onStart = options?.onStart;
    try {
      return await queue(
        async () => {
          try {
            if (generation !== started || disposed || signal?.aborted) return false;
            onStart?.();
            const file = await fetchFile();
            const bytes = file.bytes ?? base64ToBytes(file.base64);
            if (bytes.byteLength > limit || generation !== started || disposed) {
              if (negativeKey && generation === started && !disposed && !signal?.aborted) noPreview.add(negativeKey);
              return false;
            }
            const kept = entry(file, bytes);
            if (!kept) {
              if (negativeKey && generation === started && !disposed && !signal?.aborted) noPreview.add(negativeKey);
              return false;
            }
            store(key, kept);
            return true;
          } catch (error) {
            if (
              negativeKey &&
              generation === started &&
              !disposed &&
              !signal?.aborted &&
              isUnsupportedPreviewError(error)
            )
              noPreview.add(negativeKey);
            return false;
          }
        },
        { priority, signal },
      );
    } catch {
      return false;
    }
  }

  function download(
    attachment: AttachmentSummary,
    type: string,
    limit: number,
    key: string,
    copy = false,
    priority = false,
    signal?: AbortSignal,
    negativeKey?: string,
    onStart?: () => void,
  ) {
    return keepDownload(
      limit,
      key,
      copy ? copyLimited : limited,
      () => (copy && remote.downloadPreview ? remote.downloadPreview(attachment.id) : remote.download(attachment.id)),
      (file, bytes) => entryFor(attachment, copy && SHOWN_MEDIA_TYPES.has(file.mimeType) ? file.mimeType : type, bytes),
      { priority, signal, negativeKey: copy ? negativeKey : undefined, onStart },
    );
  }

  const dropCaller = (key: string, job: LoadingJob) => {
    job.callers -= 1;
    if (job.callers <= 0 && !job.started) {
      if (loading.get(key) === job) loading.delete(key);
      job.controller.abort();
    }
  };

  const awaitJob = (key: string, job: LoadingJob, signal: AbortSignal | undefined): Promise<boolean> => {
    if (!signal) return job.promise;
    if (signal.aborted) {
      dropCaller(key, job);
      return Promise.resolve(false);
    }
    return new Promise<boolean>((resolve) => {
      let settled = false;
      const finish = (value: boolean) => {
        if (settled) return;
        settled = true;
        signal.removeEventListener("abort", onAbort);
        resolve(value);
      };
      const onAbort = () => {
        dropCaller(key, job);
        finish(false);
      };
      signal.addEventListener("abort", onAbort, { once: true });
      void job.promise.then(finish, () => finish(false));
    });
  };

  const loadOnce = (
    key: string,
    start: (signal: AbortSignal, markStarted: () => void) => Promise<boolean>,
    signal?: AbortSignal,
  ) => {
    if (signal?.aborted) return Promise.resolve(false);
    const entry = entries.get(key);
    if (entry?.url) {
      entries.delete(key);
      entries.set(key, entry);
      return Promise.resolve(true);
    }
    const running = loading.get(key);
    if (running) {
      running.callers += 1;
      return awaitJob(key, running, signal);
    }
    const controller = new AbortController();
    const job: LoadingJob = {
      promise: Promise.resolve(false),
      controller,
      callers: 1,
      started: false,
    };
    job.promise = start(controller.signal, () => {
      job.started = true;
    }).finally(() => {
      if (loading.get(key) === job) loading.delete(key);
    });
    loading.set(key, job);
    return awaitJob(key, job, signal);
  };
  const copyKey = (host: string, attachmentId: string) => `${host}:copy:${attachmentId}`;
  const shownUrl = (key: string) => (disposed ? undefined : shown[key]);

  let copiesKnown: Promise<void> | null = null;
  let stopWaiting: (() => void) | null = null;
  const whenCopiesKnown = () => {
    copiesKnown ??= new Promise<void>((resolve) => {
      createRoot((dispose) => {
        stopWaiting = () => {
          copiesKnown = null;
          stopWaiting = null;
          dispose();
          resolve();
        };
        createEffect(
          () => copies?.() !== undefined,
          (known) => {
            if (known) stopWaiting?.();
          },
        );
      });
    });
    return copiesKnown;
  };
  const waitForCopies = (signal: AbortSignal | undefined): Promise<boolean> => {
    const waiting = whenCopiesKnown().then(() => !disposed && !signal?.aborted);
    if (!signal) return waiting;
    if (signal.aborted) return Promise.resolve(false);
    return new Promise<boolean>((resolve) => {
      let settled = false;
      const finish = (ready: boolean) => {
        if (settled) return;
        settled = true;
        signal.removeEventListener("abort", onAbort);
        resolve(ready);
      };
      const onAbort = () => finish(false);
      signal.addEventListener("abort", onAbort, { once: true });
      void waiting.then(finish, () => finish(false));
    });
  };
  const posterKey = (host: string, attachmentId: string) => `${host}:poster:${attachmentId}`;
  const loadPoster = async (attachment: AttachmentSummary): Promise<boolean> => {
    const { downloadPoster } = remote;
    if (disposed || !downloadPoster || !copies) return false;
    if (copies() === undefined && !(await waitForCopies(undefined))) return false;
    if (disposed || !copies()) return false;
    const key = posterKey(currentHost(), attachment.id);
    if (noPreview.has(key)) return false;
    return loadOnce(key, (jobSignal, markStarted) =>
      keepDownload(
        WEB_COPY_BYTES,
        key,
        copyLimited,
        () => downloadPoster(attachment.id),
        (file, bytes) => (file.mimeType === "image/jpeg" ? entryFor(attachment, file.mimeType, bytes) : null),
        { signal: jobSignal, negativeKey: key, onStart: markStarted },
      ),
    );
  };
  const fullUrl = (id: string) => shownUrl(`${hostId()}:${id}`);
  const load = (
    attachment: AttachmentSummary,
    size: "thumbnail" | "generated" = "thumbnail",
    copied = false,
    options?: WebAttachmentMediaLoadOptions,
  ): Promise<boolean> => {
    const signal = options?.signal;
    if (disposed || signal?.aborted) return Promise.resolve(false);
    const host = currentHost();
    const key = `${host}:${attachment.id}`;
    const type = shownMediaType(attachment);
    if (!type) return Promise.resolve(false);
    const playable = playableMediaKind(type) !== null;
    const limit =
      !copied && size === "generated" && options?.priority && !playable ? fullImageLimit : limitFor(type, size);
    const wholePriority = Boolean(options?.priority || (!copied && size === "generated") || playable);
    const whole = () =>
      attachment.size > limit
        ? Promise.resolve(false)
        : loadOnce(
            key,
            (jobSignal, markStarted) =>
              download(attachment, type, limit, key, false, wholePriority, jobSignal, undefined, markStarted),
            signal,
          );
    if (!copied || !remote.downloadPreview || !copies) return whole();
    const supported = copies();
    if (supported === undefined)
      return waitForCopies(signal).then((ready) => (ready ? load(attachment, size, copied, options) : false));
    if (!supported) return whole();
    if (entries.has(key) || playable || !canPreviewCopyAttachment(attachment, type) || noPreview.has(key))
      return whole();
    const copy = copyKey(host, attachment.id);
    const started = generation;
    const copyPriority = Boolean(options?.priority);
    return loadOnce(
      copy,
      (jobSignal, markStarted) =>
        download(attachment, type, WEB_COPY_BYTES, copy, true, copyPriority, jobSignal, key, markStarted),
      signal,
    ).then((shown) => shown || (generation === started && !disposed && !signal?.aborted && whole()));
  };
  const limits = {
    thumbnailLimit: WEB_THUMBNAIL_BYTES,
    generatedImageLimit: WEB_GENERATED_IMAGE_BYTES,
    mediaLimit: mediaBytes,
  };

  const posters = {
    posterUrl: (id: string) => shownUrl(posterKey(hostId(), id)),
    loadPoster,
  };

  return {
    ...limits,
    ...posters,
    url: fullUrl,
    copyUrl: (id) => shownUrl(copyKey(hostId(), id)),
    withCopies: {
      ...limits,
      ...posters,
      thumbnailLimitFor: (attachment) =>
        remote.downloadPreview &&
        copies &&
        copies() !== false &&
        canPreviewCopyAttachment(attachment, shownMediaType(attachment))
          ? ATTACHMENT_PREVIEW_SOURCE_BYTES
          : WEB_THUMBNAIL_BYTES,
      url: (id) => fullUrl(id) ?? shownUrl(copyKey(hostId(), id)),
      load: (attachment, size, options) => load(attachment, size, true, options),
    },
    load: (attachment, size, options) => load(attachment, size, false, options),
    async file(attachmentId) {
      if (disposed) return null;
      const key = `${currentHost()}:${attachmentId}`;
      const running = loading.get(key);
      if (running) {
        running.callers += 1;
        if (!(await running.promise)) return null;
      }
      const entry = entries.get(key);
      return entry ? { name: entry.name, blob: entry.blob } : null;
    },
    keep(attachment, bytes) {
      if (disposed) return;
      const key = `${currentHost()}:${attachment.id}`;
      const type = shownMediaType(attachment);
      const keepLimit = type ? (playableMediaKind(type) ? mediaBytes : fullImageLimit) : 32 * 1024 * 1024;
      if (entries.has(key) || loading.has(key) || bytes.byteLength > keepLimit) return;
      if (type) {
        store(key, entryFor(attachment, type, bytes));
        return;
      }
      const blob = new Blob([bytes], { type: attachment.mimeType || "application/octet-stream" });
      store(key, { name: attachment.name, blob, url: "", bytes: bytes.byteLength, object: false });
    },
    dispose() {
      disposed = true;
      stopWaiting?.();
      clear();
    },
  };
}

function isUnsupportedPreviewError(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  const reference = "reference" in error && typeof error.reference === "string" ? error.reference : "";
  return /^(?:http|host)\/415(?:\/|$)/u.test(reference);
}
