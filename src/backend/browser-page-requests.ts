import { withoutFragment } from "./browser-policy";

const PAGE_WORK: ReadonlySet<string> = new Set(["mainFrame", "subFrame", "xhr"]);
const SENDING_METHODS: ReadonlySet<string> = new Set(["POST", "PUT", "PATCH"]);
const FILE_PART_BYTES = 256 * 1024;
const REQUEST_KEEP_MS = 60_000;
const MAX_KEPT_BODIES = 16;
const FINISHED_PRUNE_SIZE = 256;

interface RequestBodyPart {
  readonly bytes?: Uint8Array;
  readonly blobUUID?: string;
  readonly file?: string;
}

export interface PageRequestDetails {
  readonly id: number;
  readonly url: string;
  readonly method: string;
  readonly resourceType: string;
  readonly webContentsId?: number;
  readonly uploadData?: readonly RequestBodyPart[];
}

export interface PageRequestState {
  readonly pending: number;
  readonly changedAt: number;
}

interface OpenRequest {
  readonly url: string;
  readonly startedAt: number;
  readonly background?: boolean;
}

export interface SentBody {
  readonly text: string;
  readonly startedAt: number;
}

interface ContentsRequests {
  readonly open: Map<number, OpenRequest>;
  readonly finished: Map<string, number>;
  readonly scripts: Map<number, OpenRequest>;
  readonly sending: Set<number>;
  readonly sendingFiles: Set<number>;
  readonly bodies: Map<number, SentBody>;
  changedAt: number;
  sentAt: number;
  fileSentAt: number;
}

export class BrowserPageRequests {
  readonly #contents = new Map<number, ContentsRequests>();

  started(details: PageRequestDetails, keepBody = false): void {
    if (details.webContentsId === undefined) return;
    const isScript = details.resourceType === "script";
    if (!isScript && !PAGE_WORK.has(details.resourceType)) return;
    const requests = this.#requestsOf(details.webContentsId);
    const now = Date.now();
    if (isScript) {
      if (requests.scripts.size > FINISHED_PRUNE_SIZE) pruneOpen(requests.scripts, now);
      requests.scripts.set(details.id, { url: details.url, startedAt: now });
      return;
    }
    if (requests.open.size > FINISHED_PRUNE_SIZE) pruneOpen(requests.open, now);
    requests.open.set(details.id, { url: details.url, startedAt: now, background: details.resourceType === "xhr" });
    requests.changedAt = now;
    requests.bodies.delete(details.id);
    if (!SENDING_METHODS.has(details.method)) return;
    requests.sending.add(details.id);
    requests.sentAt = now;
    const text = keepBody && requests.bodies.size < MAX_KEPT_BODIES ? bodyText(details.uploadData) : "";
    if (text) requests.bodies.set(details.id, { text, startedAt: now });
    if (!details.uploadData?.some(holdsFile)) return;
    requests.sendingFiles.add(details.id);
    requests.fileSentAt = now;
  }

  ended(details: PageRequestDetails): void {
    const requests =
      details.webContentsId === undefined
        ? [...this.#contents.values()].find((contents) => contents.sending.has(details.id))
        : this.#contents.get(details.webContentsId);
    if (requests?.sending.delete(details.id)) requests.sentAt = Date.now();
    requests?.bodies.delete(details.id);
    if (requests?.sendingFiles.delete(details.id)) requests.fileSentAt = Date.now();
    if (requests?.scripts.delete(details.id)) return;
    const request = requests?.open.get(details.id);
    if (!requests || !request) return;
    const now = Date.now();
    requests.open.delete(details.id);
    requests.finished.set(request.url, now);
    requests.changedAt = now;
    if (requests.finished.size > FINISHED_PRUNE_SIZE) pruneFinished(requests.finished, now);
  }

  body({ id, webContentsId }: PageRequestDetails): SentBody | undefined {
    return webContentsId === undefined ? undefined : this.#contents.get(webContentsId)?.bodies.get(id);
  }

  forget(webContentsId: number): void {
    this.#contents.delete(webContentsId);
  }

  state(webContentsId: number, since: number): PageRequestState {
    const requests = this.#contents.get(webContentsId);
    if (!requests) return { pending: 0, changedAt: 0 };
    let pending = 0;
    for (const request of requests.open.values()) {
      if (request.startedAt < since) continue;
      const finishedAt = requests.finished.get(request.url);
      if (finishedAt !== undefined && finishedAt >= since && finishedAt <= request.startedAt) continue;
      pending += 1;
    }
    return { pending, changedAt: requests.changedAt };
  }

  backgroundRequest(webContentsId: number, url: string, known: ReadonlySet<number> | undefined): number | null {
    for (const [id, request] of this.#contents.get(webContentsId)?.open ?? [])
      if (request.background && !known?.has(id) && withoutFragment(request.url) === url) return id;
    return null;
  }

  loadsContent(webContentsId: number, since: number): boolean {
    const requests = this.#contents.get(webContentsId);
    if (!requests) return false;
    return [...requests.open.values(), ...requests.scripts.values()].some((request) => request.startedAt >= since);
  }

  sendsData(webContentsId: number, since: number): boolean {
    const requests = this.#contents.get(webContentsId);
    return requests !== undefined && (requests.sending.size > 0 || requests.sentAt >= since);
  }

  sendsFile(webContentsId: number, since: number): boolean {
    const requests = this.#contents.get(webContentsId);
    return requests !== undefined && (requests.sendingFiles.size > 0 || requests.fileSentAt >= since);
  }

  #requestsOf(webContentsId: number): ContentsRequests {
    const existing = this.#contents.get(webContentsId);
    if (existing) return existing;
    const created: ContentsRequests = {
      open: new Map(),
      finished: new Map(),
      scripts: new Map(),
      sending: new Set(),
      sendingFiles: new Set(),
      bodies: new Map(),
      changedAt: 0,
      sentAt: 0,
      fileSentAt: 0,
    };
    this.#contents.set(webContentsId, created);
    return created;
  }
}

function bodyText(parts: readonly RequestBodyPart[] = []): string {
  const bytes = parts.flatMap((part) => part.bytes ?? []);
  if (bytes.reduce((size, part) => size + part.length, 0) > FILE_PART_BYTES) return "";
  return Buffer.concat(bytes).toString("utf8");
}

function holdsFile(part: RequestBodyPart): boolean {
  return Boolean(part.blobUUID || part.file) || (part.bytes?.length ?? 0) >= FILE_PART_BYTES;
}

function pruneOpen(open: Map<number, OpenRequest>, now: number): void {
  for (const [id, request] of open) if (now - request.startedAt > REQUEST_KEEP_MS) open.delete(id);
}

function pruneFinished(finished: Map<string, number>, now: number): void {
  for (const [url, finishedAt] of finished) if (now - finishedAt > REQUEST_KEEP_MS) finished.delete(url);
  if (finished.size <= FINISHED_PRUNE_SIZE) return;
  const excess = finished.size - FINISHED_PRUNE_SIZE / 2;
  let removed = 0;
  for (const url of finished.keys()) {
    if (removed >= excess) break;
    finished.delete(url);
    removed += 1;
  }
}
