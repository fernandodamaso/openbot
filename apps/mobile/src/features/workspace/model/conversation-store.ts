import {
  type AgentEvent,
  type ConversationMessage,
  type ConversationPage,
  keepsEarlierMessages,
  openExchangesOutside,
} from "@openbot/contracts/ipc";

import { replaceEqualDeep } from "@tanstack/react-query";
import type { PushNotificationPreview } from "../../push-notifications/push-notification-inbox-model";
import { perfMarks } from "../../screen-metrics/perf-marks";

type Delta = Extract<AgentEvent, { type: "conversation-delta" }>;
export interface MobileConversation extends ConversationPage {
  olderLoading: boolean;
  olderError: boolean;
  detached: boolean;
}
export type PushConversationPreview = Omit<PushNotificationPreview, "serverId">;
export type LatestPageState = "current" | "loading" | "failed" | "unknown";
export type MobileConversationMessage = ConversationMessage & { shortened?: true };

interface PendingReplies {
  byId: Map<string, PushConversationPreview>;
  display: MobileConversation | undefined;
}

function matchesThread(reply: PushConversationPreview, thread: string | null) {
  return thread === null || reply.threadId === null || reply.threadId === thread;
}

function withReplies(
  agentId: string,
  current: MobileConversation | undefined,
  pending: PendingReplies,
  known: ReadonlyMap<string, number> | undefined,
): MobileConversation | undefined {
  if (current?.detached) return undefined;
  const replies = Array.from(pending.byId.values());
  const threadId = current ? current.threadId : (replies.at(-1)?.threadId ?? null);
  const messages: MobileConversationMessage[] = [];
  for (const reply of replies) {
    if (known?.has(reply.messageId) || !matchesThread(reply, threadId)) continue;
    const { messageId: id, text, createdAt, truncated } = reply;
    const state = truncated ? ({ status: "streaming", shortened: true } as const) : ({ status: "completed" } as const);
    messages.push({ id, text, createdAt, ...state, author: "assistant", source: "assistant" });
  }
  if (!messages.length) return undefined;
  if (current) return { ...current, messages: current.messages.concat(messages) };
  return {
    agentId,
    revision: 0,
    threadId,
    messages,
    activeTurnId: null,
    references: {},
    pageInfo: { olderCursor: null, hasOlder: false },
    detached: false,
    olderError: false,
    olderLoading: false,
  };
}

type ReadPage = (cursor?: string) => Promise<ConversationPage>;
type ReadLivePage = () => Promise<ConversationPage | null>;

interface PageWait {
  promise: Promise<ConversationPage>;
  resolve: (page: ConversationPage) => void;
  reject: (error: unknown) => void;
}

interface LatestRead {
  current: PageWait;
  next: PageWait | null;
  reading: boolean;
  dirty: boolean;
  stale: boolean;
  attach: boolean;
}

interface LiveText {
  pageRevision: number;
  missedThrough: number;
  interrupted: boolean;
  deltas: Delta[];
}

export type NewerLoad = "loaded" | "latest" | "end" | "cancelled";

const KEPT_MESSAGES = 50;
const KEPT_DELTAS = 4_000;
const NEWER_ANCHORS = 5;
const LATEST_READ_INTERVAL_MS = 250;

function pageWait(): PageWait {
  let resolve: PageWait["resolve"] = () => {};
  let reject: PageWait["reject"] = () => {};
  const promise = new Promise<ConversationPage>((done, fail) => {
    resolve = done;
    reject = fail;
  });
  promise.catch(() => undefined);
  return { promise, resolve, reject };
}

const pause = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));

export class MobileConversationStore {
  #entries = new Map<string, MobileConversation>();
  #pendingReplies = new Map<string, PendingReplies>();
  #listeners = new Map<string, Set<() => void>>();
  #indices = new Map<string, Map<string, number>>();
  #deltas = new Map<string, Delta[]>();
  #cancelFrame: (() => void) | null = null;
  #olderLoads = new Map<string, symbol>();
  #loads = new Map<string, LatestRead>();
  #latestPages = new Map<string, { firstId: string; pageInfo: ConversationPage["pageInfo"] }>();
  #upToDate = new Set<string>();
  #missedLatest = new Set<string>();
  #latestReads = new Map<string, number>();
  #latestLoads = 0;
  #cached = new Set<string>();
  readonly #prefetched = new Set<string>();
  readonly #liveText = new Map<string, LiveText>();
  readonly #newerLoads = new Set<string>();
  readonly #outdatedSaved = new Set<string>();
  readonly #keptPlaces = new Map<string, string>();
  readonly #unreadPages = new Map<string, { messageId: string; page: ConversationPage }>();
  #beforeDetach = new Map<string, ConversationPage>();
  #closedQuestions = new Map<string, Set<string>>();

  constructor(
    private schedule: (flush: () => void) => () => void,
    private onObserve?: (agentId: string) => void,
  ) {}

  get(agentId: string) {
    return this.#pendingReplies.get(agentId)?.display ?? this.#entries.get(agentId);
  }

  has(agentId: string) {
    return this.#entries.has(agentId);
  }

  hasObserved() {
    return this.#listeners.size > 0;
  }

  isObserved(agentId: string) {
    return Boolean(this.#listeners.get(agentId)?.size);
  }

  isUpToDate(agentId: string) {
    if (!this.#upToDate.has(agentId)) return false;
    const loaded = this.#entries.get(agentId);
    return Boolean(loaded && !loaded.detached);
  }

  latestPageState(agentId: string): LatestPageState {
    if (this.isUpToDate(agentId)) return "current";
    if (this.#upToDate.has(agentId)) return "unknown";
    if (this.#loads.has(agentId)) return "loading";
    return this.#missedLatest.has(agentId) ? "failed" : "unknown";
  }

  holdsRevision(agentId: string, revision: number, threadId?: string | null) {
    const entry = this.#entries.get(agentId);
    if (!entry) return false;
    if (threadId !== undefined && threadId !== entry.threadId) return false;
    const live = this.#liveText.get(agentId);
    if (entry.detached || live?.interrupted) return (live?.pageRevision ?? 0) >= revision;
    return entry.revision >= revision || this.#queuedRevision(agentId, entry.threadId) >= revision;
  }

  #queuedRevision(agentId: string, threadId: string | null) {
    let revision = 0;
    for (const delta of this.#deltas.get(agentId) ?? []) {
      if ((threadId === null || delta.threadId === threadId) && delta.revision > revision) revision = delta.revision;
    }
    return revision;
  }

  #live(agentId: string): LiveText {
    let live = this.#liveText.get(agentId);
    if (!live) {
      live = { pageRevision: 0, missedThrough: 0, interrupted: false, deltas: [] };
      this.#liveText.set(agentId, live);
    }
    return live;
  }

  #liveMessageIds(agentId: string): ReadonlySet<string> {
    return new Set(this.#liveText.get(agentId)?.deltas.map((delta) => delta.messageId));
  }

  #keepDeltas(agentId: string, deltas: readonly Delta[]) {
    const live = this.#live(agentId);
    live.deltas.push(...deltas);
    const extra = live.deltas.length - KEPT_DELTAS;
    if (extra <= 0) return;
    for (const { revision } of live.deltas.splice(0, extra))
      live.missedThrough = Math.max(live.missedThrough, revision);
  }

  coversLiveText(page: ConversationPage) {
    return page.revision >= (this.#liveText.get(page.agentId)?.missedThrough ?? 0);
  }

  missedLatest(agentId: string) {
    return this.#missedLatest.has(agentId);
  }

  #markMissedLatest(agentId: string, load: number) {
    if ((this.#latestReads.get(agentId) ?? 0) > load) return;
    this.#upToDate.delete(agentId);
    this.#missedLatest.add(agentId);
  }

  markStale() {
    const stale = [...this.#upToDate];
    this.#upToDate.clear();
    for (const live of this.#liveText.values()) live.interrupted = true;
    for (const agentId of stale) this.#callListeners(agentId);
  }

  invalidate(agentId: string) {
    if (this.isObserved(agentId)) return true;
    this.#upToDate.delete(agentId);
    const pending = this.#loads.get(agentId);
    if (pending) pending.stale = true;
    return false;
  }

  acceptsLiveChange(agentId: string) {
    return Boolean(this.get(agentId) || this.isObserved(agentId)) && this.invalidate(agentId);
  }

  subscribe(agentId: string, listener: () => void) {
    this.#prefetched.delete(agentId);
    let listeners = this.#listeners.get(agentId);
    if (!listeners) {
      listeners = new Set();
      this.#listeners.set(agentId, listeners);
    }
    listeners.add(listener);
    if (listeners.size === 1 && !this.#entries.has(agentId)) this.onObserve?.(agentId);
    return () => {
      listeners.delete(listener);
      if (!listeners.size) {
        this.#listeners.delete(agentId);
        this.#keptPlaces.delete(agentId);
        const entry = this.#entries.get(agentId);
        if (entry?.detached) {
          const latest = this.#beforeDetach.get(agentId);
          const unread = this.#unreadPages.get(agentId);
          this.remove(agentId);
          if (latest) this.restore(latest);
          if (latest && unread) this.#unreadPages.set(agentId, unread);
          return;
        }
        if (entry) this.#publish(agentId, entry);
      }
    };
  }

  applyPushPreview(preview: PushConversationPreview) {
    const { agentId, messageId } = preview;
    const page = this.#entries.get(agentId);
    if (page && (page.detached || this.isUpToDate(agentId) || !matchesThread(preview, page.threadId))) return;
    if (this.#indices.get(agentId)?.has(messageId)) return;
    let pending = this.#pendingReplies.get(agentId);
    if (!pending) {
      pending = { byId: new Map(), display: undefined };
      this.#pendingReplies.set(agentId, pending);
    }
    const { byId } = pending;
    if (byId.has(messageId)) return;
    byId.set(messageId, preview);
    if (byId.size > 10) {
      const oldest = byId.keys().next();
      if (!oldest.done) byId.delete(oldest.value);
    }
    this.#notify(agentId);
  }

  remove(agentId: string) {
    this.#entries.delete(agentId);
    this.#pendingReplies.delete(agentId);
    this.#latestPages.delete(agentId);
    this.#upToDate.delete(agentId);
    this.#missedLatest.delete(agentId);
    this.#latestReads.delete(agentId);
    this.#cached.delete(agentId);
    this.#prefetched.delete(agentId);
    this.#indices.delete(agentId);
    this.#deltas.delete(agentId);
    this.#loads.delete(agentId);
    this.#olderLoads.delete(agentId);
    this.#beforeDetach.delete(agentId);
    this.#outdatedSaved.delete(agentId);
    this.#keptPlaces.delete(agentId);
    this.#unreadPages.delete(agentId);
    this.#closedQuestions.delete(agentId);
    this.#liveText.delete(agentId);
    this.#newerLoads.delete(agentId);
    this.#callListeners(agentId);
  }

  removeMessage(agentId: string, messageId: string) {
    this.flush();
    const saved = this.#beforeDetach.get(agentId);
    if (saved) {
      const { [messageId]: _deleted, ...references } = saved.references;
      this.#beforeDetach.set(agentId, {
        ...saved,
        messages: saved.messages.filter((message) => message.id !== messageId),
        references,
      });
    }
    const removed = this.#pendingReplies.get(agentId)?.byId.delete(messageId);
    const current = this.#entries.get(agentId);
    if (!current || (!this.#indices.get(agentId)?.has(messageId) && !(messageId in current.references))) {
      if (removed) this.#notify(agentId);
      return;
    }
    const messages = current.messages.filter(({ id }) => id !== messageId);
    const { [messageId]: _removed, ...references } = current.references;
    this.#publish(agentId, { ...current, messages, references });
  }

  cancelRequests() {
    this.markStale();
    for (const agentId of this.#loads.keys()) this.#missedLatest.add(agentId);
    const stopped = [...this.#loads.keys()];
    this.#loads.clear();
    this.#olderLoads.clear();
    this.#newerLoads.clear();
    for (const agentId of stopped) this.#callListeners(agentId);
    for (const [id, entry] of this.#entries) {
      if (entry.olderLoading) this.#publish(id, { ...entry, olderLoading: false }, false);
    }
  }

  dispose() {
    this.#cancelFrame?.();
    this.#cancelFrame = null;
    this.#deltas.clear();
    this.cancelRequests();
  }

  #callListeners(agentId: string) {
    for (const listener of this.#listeners.get(agentId) ?? []) listener();
  }

  #notify(agentId: string) {
    const pending = this.#pendingReplies.get(agentId);
    if (pending) {
      if (pending.byId.size === 0) this.#pendingReplies.delete(agentId);
      else pending.display = withReplies(agentId, this.#entries.get(agentId), pending, this.#indices.get(agentId));
    }
    this.#callListeners(agentId);
  }

  #publish(agentId: string, next: MobileConversation, reindex = true) {
    const entry = this.isObserved(agentId) || next.detached ? next : this.#trim(agentId, next);
    if (!entry) {
      this.remove(agentId);
      return;
    }
    if (this.#entries.get(agentId) === entry && !this.#pendingReplies.get(agentId)?.display) return;
    this.#entries.set(agentId, entry);
    if (reindex || entry !== next)
      this.#indices.set(agentId, new Map(entry.messages.map((message, index) => [message.id, index])));
    this.#notify(agentId);
  }

  #trim(agentId: string, entry: MobileConversation): MobileConversation | undefined {
    if (entry.messages.length <= KEPT_MESSAGES) return entry;
    const latest = this.#latestPages.get(agentId);
    const first = latest ? entry.messages.findIndex((message) => message.id === latest.firstId) : -1;
    if (!latest || first < 0) return undefined;
    if (first === 0) return entry;
    const messages = entry.messages.slice(first);
    return {
      ...entry,
      messages,
      references: repliedReferences(messages, entry.references),
      pageInfo: latest.pageInfo,
      olderLoading: false,
      olderError: false,
    };
  }

  markWarmed(agentId: string) {
    if (this.has(agentId) && !this.isObserved(agentId)) this.#prefetched.add(agentId);
  }

  warmedAgentIds(): ReadonlySet<string> {
    return this.#prefetched;
  }

  restore(page: ConversationPage, warmed = false) {
    const { agentId } = page;
    if (this.has(agentId)) return;
    this.#applyPage(page, { restoring: true });
    this.#cached.add(agentId);
    if (warmed) this.markWarmed(agentId);
  }

  cachedPage(agentId: string): ConversationPage | undefined {
    const current = this.#entries.get(agentId);
    if (current?.detached) return this.#beforeDetach.get(agentId);
    const entry = current ? this.#trim(agentId, current) : undefined;
    if (!entry) return undefined;
    const { olderLoading: _loading, olderError: _error, detached: _detached, ...page } = entry;
    return page;
  }

  applyPage(page: ConversationPage, cursor?: string, attach = false) {
    this.#applyPage(page, { cursor, attach });
  }

  #applyPage(page: ConversationPage, options: { cursor?: string | undefined; attach?: boolean; restoring?: boolean }) {
    const { cursor, attach, restoring } = options;
    if (cursor) this.flush();
    const current = this.#entries.get(page.agentId);
    if (cursor && (!current || current.threadId !== page.threadId || current.pageInfo.olderCursor !== cursor)) return;
    const saved = current?.detached ? this.#beforeDetach.get(page.agentId) : undefined;
    const live = this.#live(page.agentId);
    const liveIds = this.#liveMessageIds(page.agentId);
    if (!cursor && current && page.revision < live.pageRevision && !this.#cached.has(page.agentId)) return;
    if (!cursor) {
      live.pageRevision = page.revision;
      if (!restoring) {
        live.interrupted = false;
        live.deltas = live.deltas.filter((delta) => delta.revision > page.revision);
      }
    }
    if (!cursor && !restoring) {
      this.#cached.delete(page.agentId);
      const pending = this.#pendingReplies.get(page.agentId);
      if (pending?.display) pending.byId.clear();
      else this.#pendingReplies.delete(page.agentId);
    }
    const sameThread = current?.threadId === page.threadId;
    const indices = sameThread ? this.#indices.get(page.agentId) : undefined;
    const overlap = page.messages.find((message) => indices?.has(message.id));
    const keptPlace = restoring ? undefined : this.#keptPlaces.get(page.agentId);
    const placeShown = Boolean(keptPlace && indices?.has(keptPlace));
    if (!cursor && !restoring) this.#keptPlaces.delete(page.agentId);
    const joins = page.messages.some(({ id }) => id === keptPlace || (indices?.has(id) && !liveIds.has(id)));
    const keepDetached = (current?.detached || placeShown) && sameThread && !attach && !joins;
    if (!cursor && current && keepDetached && page.pageInfo.hasOlder) {
      if (!current.detached) {
        const end = current.messages.findLastIndex(({ id }) => id === keptPlace || !liveIds.has(id));
        this.#publish(page.agentId, { ...current, messages: current.messages.slice(0, end + 1), detached: true });
      }
      this.#beforeDetach.set(page.agentId, replaceEqualDeep(saved, page));
      this.#outdatedSaved.delete(page.agentId);
      return;
    }
    if (!cursor) {
      this.#beforeDetach.delete(page.agentId);
      this.#outdatedSaved.delete(page.agentId);
    }
    const oldMessages = sameThread && current ? current.messages : [];
    const retain =
      sameThread &&
      (Boolean(cursor) || keepsEarlierMessages(oldMessages, current?.pageInfo, page.messages[0], page.pageInfo));
    const oldById = new Map(oldMessages.map((message) => [message.id, message]));
    const fetched = page.messages.map((message) => {
      const old = oldById.get(message.id);
      if (!old) return message;
      if (cursor) return old;
      return replaceEqualDeep(old, message);
    });
    const fetchedIds = new Set(page.messages.map((message) => message.id));
    const first = retain && overlap ? (indices?.get(overlap.id) ?? 0) : 0;
    let messages: ConversationMessage[];
    if (cursor) messages = [...fetched.filter((message) => !oldById.has(message.id)), ...oldMessages];
    else {
      messages = [...oldMessages.slice(0, first).filter((message) => !fetchedIds.has(message.id)), ...fetched];
    }
    const next: MobileConversation = {
      ...page,
      ...(cursor && current ? { revision: current.revision, activeTurnId: current.activeTurnId } : {}),
      messages,
      references: { ...(retain ? current?.references : {}), ...page.references },
      pageInfo: !cursor && retain && current && first > 0 ? current.pageInfo : page.pageInfo,
      olderLoading: current?.olderLoading ?? false,
      olderError: false,
      detached: cursor ? (current?.detached ?? false) : false,
    };
    const firstId = page.messages[0]?.id;
    if (!cursor && firstId) this.#latestPages.set(page.agentId, { firstId, pageInfo: page.pageInfo });
    this.#publish(page.agentId, replaceEqualDeep(current, cursor ? next : this.#withLiveText(next)));
  }

  #withLiveText(entry: MobileConversation): MobileConversation {
    const deltas = this.#liveText.get(entry.agentId)?.deltas;
    return (deltas?.length && streamDeltas(entry, indexOf(entry.messages), deltas)?.entry) || entry;
  }

  noteClosedQuestion(agentId: string, requestId: string | number) {
    const closed = this.#closedQuestions.get(agentId) ?? new Set();
    this.#closedQuestions.set(agentId, closed.add(String(requestId)));
  }

  unsettledRowsBeforeLatest(agentId: string): string[] {
    const current = this.#entries.get(agentId);
    if (!current) return [];
    const firstId = this.#latestPages.get(agentId)?.firstId;
    const latestStart = firstId ? current.messages.findIndex((message) => message.id === firstId) : -1;
    const before = current.detached ? current.messages : current.messages.slice(0, Math.max(latestStart, 0));
    const closed = this.#closedQuestions.get(agentId);
    const closedQuestions = before.flatMap(({ id, questionPrompt }) =>
      questionPrompt?.resolution === null && closed?.has(String(questionPrompt.requestId)) ? [id] : [],
    );
    const endedStreaming = before.flatMap((message) =>
      message.status === "streaming" && message.turnId !== current.activeTurnId ? [message.id] : [],
    );
    return [...new Set([...openExchangesOutside(before, []), ...endedStreaming, ...closedQuestions])];
  }

  replaceMessage(page: ConversationPage, messageId: string) {
    this.flush();
    const current = this.#entries.get(page.agentId);
    const message = page.messages.find((candidate) => candidate.id === messageId);
    if (!current || !message || current.threadId !== page.threadId || page.revision < current.revision) return;
    const index = current.messages.findIndex((candidate) => candidate.id === messageId);
    if (index < 0) return;
    const messages = [...current.messages];
    messages[index] = replaceEqualDeep(current.messages[index], message);
    if (messages[index] !== current.messages[index]) this.#publish(page.agentId, { ...current, messages });
  }

  applyAround(page: ConversationPage) {
    if (this.isObserved(page.agentId)) this.#applyAround(page);
  }

  #applyAround(page: ConversationPage) {
    this.flush();
    const current = this.#entries.get(page.agentId);
    const indices =
      current && !current.detached && current.threadId === page.threadId ? this.#indices.get(page.agentId) : undefined;
    const live = this.#liveMessageIds(page.agentId);
    const settled = ({ id }: ConversationMessage) => Boolean(indices?.has(id)) && !live.has(id);
    const overlap = page.messages.findIndex(settled);
    const latest = current && !current.detached ? this.cachedPage(page.agentId) : undefined;
    const outdated = !this.#upToDate.has(page.agentId);
    if (current && indices && overlap >= 0) {
      const references = { ...current.references, ...page.references };
      const pageInfo = overlap === 0 ? current.pageInfo : page.pageInfo;
      const older = page.messages.slice(0, overlap);
      const lastSettled = page.messages.findLast(({ id }) => !live.has(id));
      if (!outdated || !lastSettled || settled(lastSettled)) {
        if (overlap > 0) {
          const messages = [...older, ...current.messages];
          this.#publish(page.agentId, { ...current, messages, references, pageInfo, olderError: false });
        }
        return;
      }
      let place = overlap;
      while (page.messages.slice(place, place + 1).some(settled)) place += 1;
      const joint = indices.get(page.messages[place - 1]?.id ?? "") ?? 0;
      const messages = [...older, ...current.messages.slice(0, joint + 1), ...page.messages.slice(place)];
      if (latest) this.#beforeDetach.set(page.agentId, latest);
      this.#outdatedSaved.add(page.agentId);
      this.#latestPages.delete(page.agentId);
      const window = { ...current, messages, references, pageInfo, revision: page.revision, olderError: false };
      this.#publish(page.agentId, this.#withLiveText({ ...window, detached: true }));
      return;
    }
    if (latest) {
      this.#beforeDetach.set(page.agentId, latest);
      if (outdated) this.#outdatedSaved.add(page.agentId);
    }
    if (!this.#beforeDetach.has(page.agentId)) this.#upToDate.delete(page.agentId);
    this.#latestPages.delete(page.agentId);
    const window = { ...page, olderLoading: false, olderError: false, detached: true };
    this.#publish(page.agentId, this.#withLiveText(window));
  }

  loadLatest(
    agentId: string,
    read: ReadPage,
    isCurrent: () => boolean,
    refresh = false,
    attach = false,
    readLive?: ReadLivePage,
  ): Promise<ConversationPage> {
    const pending = this.#loads.get(agentId);
    if (pending) {
      if (attach) pending.attach = true;
      if (refresh || attach) pending.dirty = true;
      if (pending.reading && !refresh && !attach) return pending.current.promise;
      if (!pending.reading) return pending.current.promise;
      pending.next ??= pageWait();
      return pending.next.promise;
    }
    const load: LatestRead = {
      current: pageWait(),
      next: null,
      reading: true,
      dirty: false,
      stale: false,
      attach,
    };
    this.#loads.set(agentId, load);
    this.#callListeners(agentId);
    void this.#readLatest(agentId, load, read, isCurrent, readLive);
    return load.current.promise;
  }

  async #readLatest(
    agentId: string,
    load: LatestRead,
    read: ReadPage,
    isCurrent: () => boolean,
    readLive?: ReadLivePage,
  ): Promise<void> {
    const serial = ++this.#latestLoads;
    const wanted = () => isCurrent() && this.#loads.get(agentId) === load;
    let readNext = read;
    await Promise.resolve();
    for (;;) {
      const startedAt = Date.now();
      load.reading = true;
      load.dirty = false;
      load.stale = false;
      let page: ConversationPage;
      try {
        page = await readNext().catch(async (error: unknown) => {
          load.dirty = false;
          const live = wanted() ? await readLive?.() : null;
          if (!live) throw error;
          readNext = async () => (await readLive?.()) ?? read();
          return live;
        });
        if (page.agentId !== agentId) throw new Error("The server returned a page for another conversation.");
      } catch (error) {
        this.#markMissedLatest(agentId, serial);
        this.#endLatest(agentId, load, (wait) => wait.reject(error));
        return;
      }
      if (!wanted()) {
        this.#markMissedLatest(agentId, serial);
        this.#endLatest(agentId, load, (wait) => wait.resolve(page));
        return;
      }
      this.applyPage(page, undefined, load.attach);
      load.attach = false;
      if (!load.stale) {
        this.#upToDate.add(agentId);
        this.#missedLatest.delete(agentId);
        this.#latestReads.set(agentId, serial);
        perfMarks.fresh("agent", agentId);
      }
      if (!load.dirty && !(load.stale && this.isObserved(agentId))) {
        this.#endLatest(agentId, load, (wait) => wait.resolve(page));
        return;
      }
      load.current.resolve(page);
      load.current = load.next ?? pageWait();
      load.next = null;
      load.reading = false;
      this.#callListeners(agentId);
      const left = LATEST_READ_INTERVAL_MS - (Date.now() - startedAt);
      if (left > 0) await pause(left);
      if (!wanted()) {
        this.#markMissedLatest(agentId, serial);
        this.#endLatest(agentId, load, (wait) => wait.resolve(page));
        return;
      }
    }
  }

  #endLatest(agentId: string, load: LatestRead, settle: (wait: PageWait) => void) {
    if (this.#loads.get(agentId) === load) {
      this.#loads.delete(agentId);
      if (this.#deltas.has(agentId)) this.flush();
    }
    settle(load.current);
    if (load.next) settle(load.next);
    this.#callListeners(agentId);
  }

  lacksMessage(agentId: string, messageId: string) {
    return this.#unreadPages.get(agentId)?.messageId !== messageId && !this.#indices.get(agentId)?.has(messageId);
  }

  saveUnreadPage(page: ConversationPage, messageId: string) {
    if (!page.messages.some((message) => message.id === messageId)) return;
    if (this.has(page.agentId)) this.#unreadPages.set(page.agentId, { messageId, page });
  }

  openAtUnread(agentId: string, messageId: string) {
    const saved = this.#unreadPages.get(agentId);
    if (saved?.messageId !== messageId || this.#indices.get(agentId)?.has(messageId)) return;
    if (saved.page.threadId === this.#entries.get(agentId)?.threadId) this.#applyAround(saved.page);
  }

  keepPlace(agentId: string, messageId: string) {
    if (!this.isUpToDate(agentId)) this.#keptPlaces.set(agentId, messageId);
  }

  #savedLatest(agentId: string) {
    return this.#outdatedSaved.has(agentId) ? undefined : this.#beforeDetach.get(agentId);
  }

  showLatest(agentId: string): boolean {
    this.flush();
    const current = this.#entries.get(agentId);
    if (!current?.detached) return false;
    const saved = this.#savedLatest(agentId);
    const firstId = saved?.messages[0]?.id;
    if (!saved || !firstId) return false;
    this.#beforeDetach.delete(agentId);
    this.#latestPages.set(agentId, { firstId, pageInfo: saved.pageInfo });
    this.#publish(agentId, this.#withLiveText({ ...saved, olderLoading: false, olderError: false, detached: false }));
    return true;
  }

  async loadNewer(
    agentId: string,
    read: (messageId: string) => Promise<ConversationPage>,
    isCurrent: () => boolean,
  ): Promise<NewerLoad> {
    const lastId = this.#entries.get(agentId)?.messages.at(-1)?.id;
    if (!lastId || !this.#entries.get(agentId)?.detached || this.#newerLoads.has(agentId)) return "cancelled";
    this.#newerLoads.add(agentId);
    try {
      const anchors = this.#entries.get(agentId)?.messages.slice(-NEWER_ANCHORS).reverse() ?? [];
      for (const { id: anchorId } of anchors) {
        const page = await read(anchorId);
        if (page.agentId !== agentId) throw new Error("The server returned a page for another conversation.");
        this.flush();
        const current = this.#entries.get(agentId);
        if (!isCurrent() || !current?.detached || current.messages.at(-1)?.id !== lastId) return "cancelled";
        if (page.threadId !== current.threadId) return "end";
        if (page.messages.some(({ id }) => id === anchorId)) return this.#applyNewer(current, page, anchorId);
      }
      return "end";
    } finally {
      this.#newerLoads.delete(agentId);
    }
  }

  #applyNewer(current: MobileConversation, page: ConversationPage, anchorId: string): NewerLoad {
    const { agentId } = current;
    const fromAnchor = page.messages.slice(page.messages.findIndex(({ id }) => id === anchorId));
    const newer = fromAnchor.slice(1);
    const before = current.messages.findIndex(({ id }) => id === anchorId);
    const window = [...current.messages.slice(0, before), ...fromAnchor];
    const saved = this.#savedLatest(agentId);
    const savedFirst = saved?.threadId === current.threadId ? saved.messages[0]?.id : undefined;
    const joint = savedFirst ? window.findIndex(({ id }) => id === savedFirst) : -1;
    if (!saved || !savedFirst || joint < 0) {
      if (!newer.length) return "end";
      const references = { ...current.references, ...page.references };
      this.#publish(agentId, replaceEqualDeep(current, { ...current, messages: window, references }));
      return "loaded";
    }
    this.#beforeDetach.delete(agentId);
    this.#latestPages.set(agentId, { firstId: savedFirst, pageInfo: saved.pageInfo });
    const joined: MobileConversation = {
      ...saved,
      messages: [...window.slice(0, joint), ...saved.messages],
      references: { ...current.references, ...page.references, ...saved.references },
      pageInfo: current.pageInfo,
      olderLoading: current.olderLoading,
      olderError: current.olderError,
      detached: false,
    };
    this.#publish(agentId, replaceEqualDeep(current, this.#withLiveText(joined)));
    return "latest";
  }

  async loadOlder(agentId: string, read: ReadPage, isCurrent: () => boolean) {
    const current = this.#entries.get(agentId);
    const cursor = current?.pageInfo.olderCursor;
    if (!current || current.olderLoading || !current.pageInfo.hasOlder || !cursor) return;
    const token = Symbol();
    this.#olderLoads.set(agentId, token);
    const valid = () => isCurrent() && this.#olderLoads.get(agentId) === token;
    this.#publish(agentId, { ...current, olderLoading: true, olderError: false }, false);
    try {
      const page = await read(cursor);
      if (page.agentId !== agentId) throw new Error("The server returned a page for another conversation.");
      if (valid()) this.applyPage(page, cursor);
    } catch {
      const latest = this.#entries.get(agentId);
      if (valid() && latest?.pageInfo.olderCursor === cursor)
        this.#publish(agentId, { ...latest, olderError: true }, false);
    } finally {
      const latest = this.#entries.get(agentId);
      if (this.#olderLoads.get(agentId) === token) {
        this.#olderLoads.delete(agentId);
        if (latest) this.#publish(agentId, { ...latest, olderLoading: false }, false);
      }
    }
  }

  enqueue(delta: Delta) {
    const { agentId } = delta;
    if (!this.#entries.has(agentId)) {
      if (this.#loads.has(agentId)) this.#keepDeltas(agentId, [delta]);
      return;
    }
    if (!this.#loads.has(agentId) && !this.#upToDate.has(agentId) && !this.isObserved(agentId)) {
      const live = this.#live(agentId);
      live.missedThrough = Math.max(live.missedThrough, delta.revision);
      return;
    }
    const batch = this.#deltas.get(agentId);
    if (batch) batch.push(delta);
    else this.#deltas.set(agentId, [delta]);
    this.#cancelFrame ??= this.schedule(() => this.flush());
  }

  flush() {
    this.#cancelFrame?.();
    this.#cancelFrame = null;
    const pending = this.#deltas;
    this.#deltas = new Map();
    for (const [agentId, deltas] of pending) {
      this.#keepDeltas(agentId, deltas);
      const current = this.#entries.get(agentId);
      const indices = this.#indices.get(agentId);
      if (!current || !indices) continue;
      const streamed = streamDeltas(current, indices, deltas);
      if (!streamed) continue;
      const pendingReplies = this.#pendingReplies.get(agentId);
      if (pendingReplies) {
        for (const { id } of streamed.entry.messages) pendingReplies.byId.delete(id);
      }
      this.#publish(agentId, streamed.entry, streamed.added);
    }
  }
}

function repliedReferences(
  messages: readonly ConversationMessage[],
  references: MobileConversation["references"],
): MobileConversation["references"] {
  const replied = new Set(messages.map((message) => message.replyToMessageId));
  return Object.fromEntries(Object.entries(references).filter(([id]) => replied.has(id)));
}

function indexOf(messages: ConversationMessage[]) {
  return new Map(messages.map((message, index) => [message.id, index]));
}

function streamDeltas(current: MobileConversation, indices: Map<string, number>, deltas: Delta[]) {
  let revision = current.revision;
  let threadId = current.threadId;
  let activeTurnId = current.activeTurnId;
  const updates = new Map<string, { event: Delta; parts: string[] }>();
  for (const event of deltas) {
    if (event.revision <= revision || (threadId !== null && event.threadId !== threadId)) continue;
    threadId = event.threadId;
    const update = updates.get(event.messageId);
    if (update) {
      update.parts.push(event.delta);
      if (event.itemType !== undefined && update.event.itemType === undefined) {
        update.event = { ...update.event, itemType: event.itemType };
      }
    } else updates.set(event.messageId, { event, parts: [event.delta] });
    revision = event.revision;
    activeTurnId = event.turnId;
  }
  if (!updates.size) return undefined;
  const messages = [...current.messages];
  let added = false;
  for (const [messageId, { event, parts }] of updates) {
    const text = parts.join("");
    const index = indices.get(messageId);
    if (index === undefined) {
      if (current.detached) continue;
      added = true;
      messages.push({
        id: messageId,
        turnId: event.turnId,
        author: "assistant",
        source: "assistant",
        text,
        createdAt: event.createdAt,
        status: "streaming",
        ...(event.itemType === undefined ? {} : { itemType: event.itemType }),
      });
    } else {
      const message = messages[index];
      if (!message) throw new Error("The streamed message is missing.");
      messages[index] = {
        ...message,
        text: message.text + text,
        status: "streaming",
        ...(event.itemType !== undefined && message.itemType === undefined ? { itemType: event.itemType } : {}),
      };
    }
  }
  return { entry: { ...current, messages, revision, activeTurnId, threadId }, added };
}
