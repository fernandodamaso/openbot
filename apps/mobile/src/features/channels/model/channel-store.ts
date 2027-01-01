import { isAvatarMimeType } from "@openbot/contracts/avatar-images";
import {
  answeredPromptResolution,
  CHANNEL_ASSIGNMENT_LIMIT_CAPABILITY,
  CHANNEL_CHATS_CAPABILITY,
  CHANNEL_DELETE_CAPABILITY,
  CHANNEL_PARALLEL_LIMIT_CAPABILITY,
  CHANNEL_TASK_CANCEL_CAPABILITY,
  CHANNEL_TASK_RETRY_CAPABILITY,
  type Channel,
  type ChannelCommand,
  type ChannelPage,
  type ChannelSideThread,
  type ChannelSummary,
  type ChannelTask,
  type ChannelThreadCommand,
  type CreateChannelRoutineInput,
  closedChannelTaskSequences,
  decodeChannel,
  decodeChannelMemories,
  decodeChannelPage,
  decodeChannelRoutines,
  decodeChannelSummaries,
  earlierChannelMessages,
  isAttachmentSummary,
  mergeChannelTasks,
  type RespondToPromptInput,
  type UpdateChannelRoutineInput,
} from "@openbot/contracts/ipc";
import { isDynamicRecord, isString } from "@openbot/contracts/runtime-values";
import { TEAM_API_ROUTES } from "@openbot/contracts/team-api-routes";
import {
  CHANNEL_COMPACT_AVAILABILITY_CAPABILITY,
  CHANNEL_COMPACT_AVAILABILITY_ROUTE,
  decodeChannelCompactAvailability,
} from "@openbot/contracts/team-protocol/channel-compact-availability-v1";
import {
  CHANNEL_PICTURE_CAPABILITY,
  CHANNEL_PICTURE_ROUTES,
} from "@openbot/contracts/team-protocol/channel-picture-v1";
import {
  CHANNEL_THREADS_CAPABILITY,
  CHANNEL_THREADS_ROUTES,
} from "@openbot/contracts/team-protocol/channel-threads-v1";
import { CHANNEL_ROUTES } from "@openbot/contracts/team-protocol/channels-v1";
import { CHAT_HISTORY_CAPABILITY, CHAT_HISTORY_ROUTES } from "@openbot/contracts/team-protocol/chat-history-v1";
import { ROUTINES_ONCE_CAPABILITY } from "@openbot/contracts/team-protocol/routines-once-v1";
import {
  CHANNEL_THREADS_SYNC_COLLECTION,
  CHANNELS_SYNC_COLLECTION,
} from "@openbot/contracts/team-protocol/sync-collections";
import { CHANNEL_MESSAGES_SYNC_LOG } from "@openbot/contracts/team-protocol/sync-logs";
import { decodeTeamProtocolV2Json, type TeamProtocolV2Json } from "@openbot/contracts/team-protocol/v2";
import { sourceText } from "@openbot/i18n/source";
import { decodeChannelThreadPage, readChannelThreadPages } from "@openbot/team-client/channel-thread-pages";
import type { RemoteFileUpload } from "@openbot/team-client/remote-peer";
import {
  createOnceChannelRoutine,
  isOnceSchedule,
  listOnceChannelRoutines,
  type RoutinesOncePost,
  requireReleasedScheduleOn,
  updateChannelRoutineOnce,
} from "@openbot/team-client/routines-once";
import type { SyncCollection } from "@openbot/team-client/sync-client";
import { replaceEqualDeep } from "@tanstack/react-query";
import { perfMarks } from "@/features/screen-metrics/perf-marks";
import { InactiveRequestError } from "@/features/workspace/model/pending-approvals";
import { saveChannelImage, savedChannelImage } from "../../workspace/model/agent-avatar-cache";
import { type ChannelLogs, createChannelLogs } from "../../workspace/sync/message-logs";
import type { MobileServerSync, SyncBinding } from "../../workspace/sync/server-sync";
import {
  ChannelThreadIndex,
  draftThreadSummary,
  emptyThreadPage,
  NO_CHANNEL_THREADS,
  newChannelThread,
} from "./channel-threads";

export type ChannelRequest = <T>(
  method: string,
  path: string,
  decode: (value: unknown) => T,
  body: TeamProtocolV2Json | undefined,
  serverId: string,
  upload?: RemoteFileUpload,
  onUploadProgress?: (fraction: number) => void,
) => Promise<T>;
export interface ChannelThreadDrafts {
  parentOf(serverId: string, threadId: string): string | null;
  forget(serverId: string, channelId: string): void;
  title(): string;
}
export interface ChannelState {
  channels: ChannelSummary[];
  threads: readonly ChannelSideThread[];
  pages: ReadonlyMap<string, ChannelPage>;
  supported: boolean;
  canDelete: boolean;
  canCancelTasks: boolean;
  canRetryTasks: boolean;
  canSetParallelLimit: boolean;
  canSetAssignmentLimit: boolean;
  canSetPicture: boolean;
  canUseContextActions: boolean;
  canUseOnceRoutines: boolean;
  canCheckCompact: boolean;
  canUseThreads: boolean;
  threadsListed: boolean;
  loading: boolean;
  listed: boolean;
  error: { cause: unknown } | null;
}
type ChannelFlags = Omit<ChannelState, "channels" | "threads" | "pages">;
const FLAG_KEYS: readonly (keyof ChannelFlags)[] = [
  "supported",
  "canDelete",
  "canCancelTasks",
  "canRetryTasks",
  "canSetParallelLimit",
  "canSetAssignmentLimit",
  "canSetPicture",
  "canUseContextActions",
  "canUseOnceRoutines",
  "canCheckCompact",
  "canUseThreads",
  "threadsListed",
  "loading",
  "listed",
  "error",
];
function sameFlags(a: ChannelFlags, b: ChannelFlags) {
  return FLAG_KEYS.every((key) => a[key] === b[key]);
}
export interface ChannelView extends ChannelFlags {
  parent: ChannelSummary | null;
  thread: ChannelSideThread | null;
  draft: boolean;
  summary: ChannelSummary | undefined;
  page: ChannelPage | undefined;
}
const CHANGE_READ_INTERVAL_MS = 250;
const THREAD_PAGES_READ_INTERVAL_MS = 3_000;
const KEPT_THREAD_PAGES = 8;
const MARK_READ_CONCURRENCY = 4;
const CACHED_THREADS = 200;
const EMPTY: ChannelState = {
  channels: [],
  threads: NO_CHANNEL_THREADS,
  pages: new Map(),
  supported: false,
  canDelete: false,
  canCancelTasks: false,
  canRetryTasks: false,
  canSetParallelLimit: false,
  canSetAssignmentLimit: false,
  canSetPicture: false,
  canUseContextActions: false,
  canUseOnceRoutines: false,
  canCheckCompact: false,
  canUseThreads: false,
  threadsListed: false,
  loading: false,
  listed: false,
  error: null,
};
interface Entry {
  state: ChannelState;
  own: ChannelSummary[];
  threads: ChannelThreadIndex;
  drafts: Map<string, { summary: ChannelSummary; page: ChannelPage }>;
  leftThreads: Set<string>;
  reading: Set<string>;
  readThreads: boolean;
  threadsTimer: ReturnType<typeof setTimeout> | null;
  threadsReadAt: number;
  threadsSync: SyncBinding<SyncCollection<ChannelSideThread>> | null;
  listeners: Set<() => void>;
  observed: Map<string, number>;
  pending: Promise<void> | null;
  dirty: boolean;
  readList: boolean;
  listReads: number;
  readChannels: Set<string>;
  valid: boolean;
  writes: number;
  historyWaiters: Map<string, Set<(success: boolean) => void>>;
  views: Map<string, ChannelView>;
  changeTimer: ReturnType<typeof setTimeout> | null;
  changeReadAt: number;
  changeMissed: boolean;
  prefetched: Set<string>;
  channelsSync: SyncBinding<SyncCollection<ChannelSummary>> | null;
  logReleases: Map<string, () => void>;
}

export class ChannelHistoryRefreshError extends Error {}

export class MobileChannelStore {
  private entries = new Map<string, Entry>();
  private listeners = new Map<string, Set<() => void>>();
  private active = true;
  private readonly logs: ChannelLogs | null;
  setActive(active: boolean) {
    this.active = active;
    if (!active) return;
    for (const [serverId, entry] of this.entries) if (entry.changeMissed) this.readChanges(serverId, entry);
  }
  retainServers(ids: string[]) {
    const available = new Set(ids);
    for (const id of this.entries.keys()) if (!available.has(id)) this.remove(id);
  }
  constructor(
    private request: ChannelRequest,
    private onList?: (serverId: string, channels: ChannelSummary[]) => void,
    private sync?: MobileServerSync,
    private onObserve?: (serverId: string, channelId: string) => void,
    private threadDrafts?: ChannelThreadDrafts,
  ) {
    this.logs = sync ? createChannelLogs(sync, (serverId, channelId) => this.changed(serverId, channelId)) : null;
  }

  private entry(serverId: string): Entry {
    let entry = this.entries.get(serverId);
    if (!entry) {
      const listeners = this.listeners.get(serverId) ?? new Set<() => void>();
      this.listeners.set(serverId, listeners);
      entry = {
        state: EMPTY,
        own: EMPTY.channels,
        threads: new ChannelThreadIndex(),
        drafts: new Map(),
        leftThreads: new Set(),
        reading: new Set(),
        readThreads: false,
        threadsTimer: null,
        threadsReadAt: 0,
        threadsSync: null,
        listeners,
        observed: new Map(),
        pending: null,
        dirty: false,
        readList: false,
        listReads: 0,
        readChannels: new Set(),
        valid: true,
        writes: 0,
        historyWaiters: new Map(),
        views: new Map(),
        changeTimer: null,
        changeReadAt: 0,
        changeMissed: false,
        prefetched: new Set(),
        channelsSync: null,
        logReleases: new Map(),
      };
      this.entries.set(serverId, entry);
      this.bindSync(serverId, entry);
    }
    return entry;
  }
  private bindSync(serverId: string, entry: Entry) {
    if (!this.sync) return;
    const channelsSync = this.sync.bindCollection(serverId, CHANNELS_SYNC_COLLECTION, {
      requires: [CHANNEL_CHATS_CAPABILITY],
    });
    entry.channelsSync = channelsSync;
    channelsSync.subscribe(() => {
      if (!entry.valid || !entry.state.supported || channelsSync.current()?.status() !== "synced") return;
      this.listChanged(serverId, entry);
    });
    const threadsSync = this.sync.bindCollection(serverId, CHANNEL_THREADS_SYNC_COLLECTION, {
      requires: [CHANNEL_CHATS_CAPABILITY, CHANNEL_THREADS_CAPABILITY],
    });
    entry.threadsSync = threadsSync;
    threadsSync.subscribe(() => {
      const status = threadsSync.current()?.status();
      if (!entry.valid || !entry.state.canUseThreads || (status !== "synced" && status !== "unavailable")) return;
      if (status === "unavailable" && entry.state.threadsListed) return;
      entry.readThreads = true;
      this.scheduleRead(serverId, entry);
    });
  }
  get(serverId: string) {
    return this.entry(serverId).state;
  }
  peek(serverId: string): ChannelState | undefined {
    return this.entries.get(serverId)?.state;
  }
  whenListed(serverId: string, timeoutMs: number): Promise<ChannelState> {
    const entry = this.entry(serverId);
    const settled = (state: ChannelState) =>
      state.error !== null || (state.listed && (!state.canUseThreads || state.threadsListed));
    if (settled(entry.state)) return Promise.resolve(entry.state);
    return new Promise((resolve) => {
      const finish = () => {
        clearTimeout(timer);
        unsubscribe();
        resolve(this.get(serverId));
      };
      const timer = setTimeout(finish, timeoutMs);
      const unsubscribe = this.subscribe(serverId, () => {
        if (settled(this.get(serverId))) finish();
      });
    });
  }
  subscribe(serverId: string, listener: () => void) {
    const entry = this.entry(serverId);
    entry.listeners.add(listener);
    return () => {
      entry.listeners.delete(listener);
    };
  }
  subscribeCachedChannels(serverId: string, persist: (serverId: string) => void) {
    let previous = this.peek(serverId);
    return this.subscribe(serverId, () => {
      const next = this.peek(serverId);
      if (
        next?.listed &&
        (!previous?.listed ||
          next.channels !== previous.channels ||
          next.threads !== previous.threads ||
          next.pages !== previous.pages)
      )
        persist(serverId);
      previous = next;
    });
  }
  channelView(serverId: string, channelId: string): ChannelView {
    const entry = this.entry(serverId);
    const { channels: _channels, threads: _threads, pages, ...flags } = entry.state;
    const channel = entry.own.find((item) => item.id === channelId);
    const thread = channel ? undefined : entry.threads.get(channelId);
    const draftOf = channel || thread ? null : this.draftParent(serverId, entry, channelId);
    const parentId = thread?.parentChannelId ?? draftOf;
    const parent = parentId ? (entry.own.find((item) => item.id === parentId) ?? null) : null;
    const draft = draftOf !== null && parent !== null;
    const shownDraft = draft ? this.shownDraft(entry, parent, channelId) : undefined;
    const summary = channel ?? shownDraft?.summary ?? entry.threads.summary(channelId, entry.own);
    const page = pages.get(channelId) ?? shownDraft?.page;
    const cached = entry.views.get(channelId);
    if (
      cached &&
      cached.summary === summary &&
      cached.page === page &&
      cached.parent === parent &&
      cached.thread === (thread ?? null) &&
      cached.draft === draft &&
      sameFlags(cached, flags)
    )
      return cached;
    const view: ChannelView = { ...flags, summary, page, parent, thread: thread ?? null, draft };
    entry.views.set(channelId, view);
    return view;
  }
  threadsOf(serverId: string, channelId: string): readonly ChannelSideThread[] {
    return this.entry(serverId).threads.of(channelId);
  }
  threadOfContext(serverId: string, contextId: string): ChannelSideThread | null {
    const { list } = this.entry(serverId).threads;
    return (
      list.find((thread) => !thread.archived && thread.threads.some((context) => context.threadId === contextId)) ??
      null
    );
  }
  private draftParent(serverId: string, entry: Entry, threadId: string): string | null {
    return entry.state.canUseThreads ? (this.threadDrafts?.parentOf(serverId, threadId) ?? null) : null;
  }
  private shownDraft(entry: Entry, parent: ChannelSummary, threadId: string) {
    const known = entry.drafts.get(threadId);
    const fresh = draftThreadSummary(parent, threadId, this.threadDrafts?.title() ?? "");
    const summary = known ? replaceEqualDeep(known.summary, fresh) : fresh;
    if (known && summary === known.summary) return known;
    const shown = { summary, page: emptyThreadPage(summary) };
    entry.drafts.set(threadId, shown);
    return shown;
  }
  private publish(entry: Entry, patch: Partial<ChannelState>) {
    if (!entry.valid) return;
    if (patch.channels) entry.own = patch.channels;
    const next = {
      ...entry.state,
      ...patch,
      channels: entry.threads.fold(entry.own, entry.state.channels),
      threads: entry.threads.list,
    };
    if (
      next.channels === entry.state.channels &&
      next.threads === entry.state.threads &&
      next.pages === entry.state.pages &&
      sameFlags(next, entry.state)
    )
      return;
    entry.state = next;
    for (const listener of entry.listeners) listener();
  }
  configure(serverId: string, capabilities: string[]) {
    const entry = this.entry(serverId);
    const supported = capabilities.includes(CHANNEL_CHATS_CAPABILITY);
    const canUseThreads = supported && capabilities.includes(CHANNEL_THREADS_CAPABILITY);
    if (!canUseThreads) entry.threads.set(NO_CHANNEL_THREADS);
    this.publish(entry, {
      supported,
      canDelete: capabilities.includes(CHANNEL_DELETE_CAPABILITY),
      canCancelTasks: capabilities.includes(CHANNEL_TASK_CANCEL_CAPABILITY),
      canRetryTasks: capabilities.includes(CHANNEL_TASK_RETRY_CAPABILITY),
      canSetParallelLimit: capabilities.includes(CHANNEL_PARALLEL_LIMIT_CAPABILITY),
      canSetAssignmentLimit: capabilities.includes(CHANNEL_ASSIGNMENT_LIMIT_CAPABILITY),
      canSetPicture: capabilities.includes(CHANNEL_PICTURE_CAPABILITY),
      canUseContextActions: capabilities.includes(CHAT_HISTORY_CAPABILITY),
      canUseOnceRoutines: capabilities.includes(ROUTINES_ONCE_CAPABILITY),
      canCheckCompact: capabilities.includes(CHANNEL_COMPACT_AVAILABILITY_CAPABILITY),
      canUseThreads,
      ...(canUseThreads ? {} : { threadsListed: false }),
      ...(supported ? {} : { listed: true, channels: [], pages: new Map() }),
    });
  }
  restore(
    serverId: string,
    capabilities: readonly string[],
    channels: ChannelSummary[],
    threads: readonly ChannelSideThread[] = NO_CHANNEL_THREADS,
  ) {
    const entry = this.entry(serverId);
    if (entry.state.listed || entry.state.channels.length || !capabilities.includes(CHANNEL_CHATS_CAPABILITY)) return;
    const canUseThreads = capabilities.includes(CHANNEL_THREADS_CAPABILITY);
    if (canUseThreads) entry.threads.set(threads);
    this.publish(entry, {
      supported: true,
      canDelete: capabilities.includes(CHANNEL_DELETE_CAPABILITY),
      canCancelTasks: capabilities.includes(CHANNEL_TASK_CANCEL_CAPABILITY),
      canRetryTasks: capabilities.includes(CHANNEL_TASK_RETRY_CAPABILITY),
      canSetParallelLimit: capabilities.includes(CHANNEL_PARALLEL_LIMIT_CAPABILITY),
      canSetAssignmentLimit: capabilities.includes(CHANNEL_ASSIGNMENT_LIMIT_CAPABILITY),
      canSetPicture: capabilities.includes(CHANNEL_PICTURE_CAPABILITY),
      canUseContextActions: capabilities.includes(CHAT_HISTORY_CAPABILITY),
      canUseOnceRoutines: capabilities.includes(ROUTINES_ONCE_CAPABILITY),
      canCheckCompact: capabilities.includes(CHANNEL_COMPACT_AVAILABILITY_CAPABILITY),
      canUseThreads,
      channels,
      pages: new Map(),
    });
  }
  restorePages(serverId: string, pages: ChannelPage[], warmedIds?: ReadonlySet<string>) {
    const entry = this.entries.get(serverId);
    if (!entry?.state.channels.length || !pages.length) return;
    const ids = new Set([...entry.own, ...entry.threads.list].map(({ id }) => id));
    const next = new Map(entry.state.pages);
    for (const id of next.keys()) ids.delete(id);
    for (const page of pages) {
      const { id } = page.channel;
      if (!ids.delete(id)) continue;
      next.set(id, page);
      if (entry.threads.get(id)) entry.leftThreads.add(id);
      if (warmedIds?.has(id)) this.markPrefetched(entry, id);
    }
    if (next.size !== entry.state.pages.size) this.publish(entry, { pages: next });
  }
  cachedChannels(
    serverId: string,
  ): { channels: ChannelSummary[]; threads: ChannelSideThread[]; pages: ChannelPage[] } | null {
    const entry = this.entries.get(serverId);
    const state = entry?.state;
    if (!state?.supported || (!state.listed && !state.channels.length)) return null;
    return {
      channels: entry?.own ?? [],
      threads: state.threads
        .filter((thread) => !thread.archived)
        .sort((left, right) => (left.updatedAt < right.updatedAt ? 1 : -1))
        .slice(0, CACHED_THREADS),
      pages: [...state.pages.values()].map(recentChannelPage),
    };
  }
  remove(serverId: string) {
    const entry = this.entries.get(serverId);
    if (!entry) return;
    entry.threads.set(NO_CHANNEL_THREADS);
    this.publish(entry, EMPTY);
    entry.valid = false;
    if (entry.threadsTimer) clearTimeout(entry.threadsTimer);
    entry.threadsTimer = null;
    if (entry.changeTimer) clearTimeout(entry.changeTimer);
    entry.changeTimer = null;
    for (const id of entry.historyWaiters.keys()) this.finishHistory(entry, id, false);
    entry.channelsSync?.release();
    entry.channelsSync = null;
    entry.threadsSync?.release();
    entry.threadsSync = null;
    for (const release of entry.logReleases.values()) release();
    entry.logReleases.clear();
    this.entries.delete(serverId);
  }
  dispose() {
    for (const id of this.entries.keys()) this.remove(id);
  }
  observe(serverId: string, channelId: string) {
    const entry = this.entry(serverId);
    entry.observed.set(channelId, (entry.observed.get(channelId) ?? 0) + 1);
    if (entry.observed.get(channelId) === 1) {
      entry.prefetched.delete(channelId);
      entry.leftThreads.delete(channelId);
      if (!this.isDraft(serverId, entry, channelId)) {
        if (!entry.state.pages.has(channelId)) this.onObserve?.(serverId, channelId);
        this.retainLog(serverId, entry, channelId);
      }
      void this.refresh(serverId);
    }
    return () => {
      const count = (entry.observed.get(channelId) ?? 1) - 1;
      if (count) entry.observed.set(channelId, count);
      else {
        entry.observed.delete(channelId);
        entry.views.delete(channelId);
        entry.logReleases.get(channelId)?.();
        entry.logReleases.delete(channelId);
        const current = entry.state.pages.get(channelId);
        if (current) {
          const recent = recentChannelPage(current);
          const pages = new Map(entry.state.pages).set(channelId, recent);
          const dropped = entry.threads.get(channelId) ? this.leaveThread(entry, channelId) : [];
          for (const id of dropped) pages.delete(id);
          if (recent !== current || dropped.length) this.publish(entry, { pages });
        }
      }
    };
  }
  private retainLog(serverId: string, entry: Entry, channelId: string) {
    if (this.logs && !entry.logReleases.has(channelId))
      entry.logReleases.set(channelId, this.logs.retain(serverId, channelId));
  }
  private leaveThread(entry: Entry, threadId: string): string[] {
    entry.leftThreads.delete(threadId);
    entry.leftThreads.add(threadId);
    const dropped = [...entry.leftThreads].slice(0, -KEPT_THREAD_PAGES);
    for (const id of dropped) entry.leftThreads.delete(id);
    return dropped.filter((id) => !entry.observed.has(id));
  }
  changed(serverId: string, channelId: string) {
    const entry = this.entry(serverId);
    if (!this.active || !entry.state.supported) return;
    const observed = entry.observed.has(channelId);
    if (observed) entry.readChannels.add(channelId);
    if (!entry.state.canUseThreads || entry.own.some((channel) => channel.id === channelId)) {
      this.listChanged(serverId, entry);
      return;
    }
    if (!this.threadsSynced(entry)) this.scheduleThreads(serverId, entry);
    if (!entry.threads.get(channelId)) this.listChanged(serverId, entry);
    else if (observed) this.scheduleRead(serverId, entry);
  }
  private threadsSynced(entry: Entry): boolean {
    return entry.threadsSync?.current()?.status() === "synced";
  }
  private scheduleThreads(serverId: string, entry: Entry) {
    if (entry.threadsTimer) return;
    const wait = Math.max(0, entry.threadsReadAt + THREAD_PAGES_READ_INTERVAL_MS - Date.now());
    entry.threadsTimer = setTimeout(() => {
      entry.threadsTimer = null;
      entry.readThreads = true;
      if (entry.valid) this.readChanges(serverId, entry);
    }, wait);
  }
  private listChanged(serverId: string, entry: Entry) {
    entry.readList = true;
    this.scheduleRead(serverId, entry);
  }
  private scheduleRead(serverId: string, entry: Entry) {
    if (entry.changeTimer) return;
    const wait = entry.changeReadAt + CHANGE_READ_INTERVAL_MS - Date.now();
    if (wait <= 0) {
      this.readChanges(serverId, entry);
      return;
    }
    entry.changeTimer = setTimeout(() => {
      entry.changeTimer = null;
      if (entry.valid) this.readChanges(serverId, entry);
    }, wait);
  }
  private readChanges(serverId: string, entry: Entry) {
    if (!this.active) {
      entry.changeMissed = true;
      return;
    }
    entry.changeMissed = false;
    if (!entry.state.supported) return;
    entry.changeReadAt = Date.now();
    void this.read(serverId, entry);
  }
  refresh(serverId: string, channelId?: string): Promise<void> {
    const entry = this.entry(serverId);
    if (!this.active || !entry.state.supported) return Promise.resolve();
    entry.readList = true;
    if (entry.state.canUseThreads) {
      if (this.threadsSynced(entry) || Date.now() - entry.threadsReadAt >= THREAD_PAGES_READ_INTERVAL_MS)
        entry.readThreads = true;
      else this.scheduleThreads(serverId, entry);
    }
    return this.readPages(serverId, entry, channelId);
  }
  async readFreshList(serverId: string): Promise<boolean> {
    const entry = this.entry(serverId);
    const before = entry.listReads;
    await this.refresh(serverId);
    return entry.valid && entry.listReads > before;
  }
  private readPage(serverId: string, channelId: string): Promise<void> {
    const entry = this.entry(serverId);
    if (!this.active || !entry.state.supported || !entry.observed.has(channelId)) return Promise.resolve();
    return this.readPages(serverId, entry, channelId);
  }
  private readPages(serverId: string, entry: Entry, channelId?: string): Promise<void> {
    for (const id of entry.observed.keys()) {
      if (!channelId || channelId === id) entry.readChannels.add(id);
    }
    return this.read(serverId, entry);
  }
  private markPrefetched(entry: Entry, id: string) {
    if (!entry.observed.has(id)) entry.prefetched.add(id);
  }
  async prefetch(serverId: string, channelId: string): Promise<boolean> {
    const source = this.entry(serverId);
    const { writes, state } = source;
    const canAccept = () => this.active && source.valid && source.writes === writes && !source.observed.has(channelId);
    if (!state.supported || state.pages.has(channelId) || !canAccept()) return false;
    const incoming = await this.request("POST", CHANNEL_ROUTES.read, decodeChannelPage, { channelId }, serverId);
    if (!canAccept() || !source.own.some(({ id }) => id === channelId)) return false;
    const held = source.state.pages.get(channelId);
    if (held && held.channel.revision > incoming.channel.revision) return false;
    const page = mergeLatestChannelPage(held, incoming);
    if (page === held) return false;
    this.markPrefetched(source, channelId);
    this.publishPage(source, channelId, page);
    return true;
  }
  hasObserved(serverId: string): boolean {
    return (this.entries.get(serverId)?.observed.size ?? 0) > 0;
  }
  warmedChannelIds(serverId: string): ReadonlySet<string> {
    return this.entries.get(serverId)?.prefetched ?? new Set<string>();
  }
  private read(serverId: string, entry: Entry): Promise<void> {
    if (entry.pending) {
      entry.dirty = true;
      return entry.pending;
    }
    const run = async () => {
      do {
        entry.dirty = false;
        const readList = entry.readList || !entry.state.listed;
        entry.readList = false;
        const threadsDue = Date.now() - entry.threadsReadAt >= THREAD_PAGES_READ_INTERVAL_MS;
        const readThreads =
          entry.state.canUseThreads && (entry.readThreads || (!entry.state.threadsListed && threadsDue));
        entry.readThreads = false;
        const readChannels = [...entry.readChannels].filter((id) => this.readable(serverId, entry, id));
        entry.readChannels.clear();
        this.publish(entry, {
          loading: entry.state.channels.length === 0 && entry.state.pages.size === 0,
          error: null,
        });
        try {
          const writes = entry.writes;
          let listedIds: Set<string> | undefined;
          const list = async () => {
            const listed = await this.listChannels(serverId, entry);
            const channels = listed.map((channel) => withoutUnread(entry.reading, channel));
            if (!entry.valid || !this.active) return;
            if (writes !== entry.writes) {
              entry.readList = true;
              entry.dirty = true;
              return;
            }
            const stableChannels = replaceEqualDeep(entry.own, channels);
            this.onList?.(serverId, stableChannels);
            const ids = new Set(channels.map((channel) => channel.id));
            listedIds = ids;
            entry.own = stableChannels;
            const pages = this.listedPages(entry);
            const kept = new Set([...ids, ...pages.keys(), ...entry.threads.list.map((thread) => thread.id)]);
            this.sync?.retainLogs(serverId, CHANNEL_MESSAGES_SYNC_LOG, kept);
            this.publish(entry, { channels: stableChannels, pages, listed: true });
            entry.listReads += 1;
          };
          const threads = async () => {
            const rows = await this.listThreads(serverId, entry);
            if (!rows || !entry.valid || !this.active || !entry.state.canUseThreads) return;
            if (writes !== entry.writes) {
              entry.readThreads = true;
              entry.dirty = true;
              return;
            }
            entry.threads.set(rows.map((thread) => withoutUnread(entry.reading, thread)));
            this.forgetMadeDrafts(serverId, entry);
            this.publish(entry, { pages: this.listedPages(entry, true), threadsListed: true });
          };
          const read = async (id: string) => {
            const page = await this.latestPage(serverId, id);
            if (!entry.valid || !this.active) return;
            if (writes !== entry.writes) {
              if (entry.observed.has(id)) entry.readChannels.add(id);
              entry.dirty = true;
              return;
            }
            if (!entry.observed.has(id) || (listedIds && !listedIds.has(id) && !entry.state.canUseThreads)) return;
            const current = entry.state.pages.get(id);
            if (current && page.channel.revision < current.channel.revision) return;
            const merged = mergeLatestChannelPage(current, page);
            if (merged !== current) {
              this.publishPage(entry, id, merged);
            }
            const first = page.messages[0]?.sequence ?? 0;
            const held = merged.messages.filter((message) => message.sequence < first);
            const closed = current ? closedChannelTaskSequences(page.tasks, current.tasks, held) : [];
            if (closed.length) void this.readClosedTasks(serverId, entry, id, closed).catch(() => undefined);
            this.finishHistory(entry, id, true);
            perfMarks.fresh("channel", id);
          };
          const results = await Promise.allSettled([
            ...(readList ? [list()] : []),
            ...(readThreads ? [threads()] : []),
            ...readChannels.map((id) =>
              read(id).catch((error) => {
                if (writes === entry.writes) this.finishHistory(entry, id, false);
                throw error;
              }),
            ),
          ]);
          for (const result of results) if (result.status === "rejected") throw result.reason;
        } catch (error) {
          this.publish(entry, { error: { cause: error } });
        } finally {
          this.publish(entry, { loading: false });
        }
      } while (entry.valid && this.active && entry.dirty);
    };
    entry.pending = run().finally(() => {
      entry.pending = null;
    });
    return entry.pending;
  }
  private isDraft(serverId: string, entry: Entry, channelId: string): boolean {
    if (entry.threads.get(channelId) || entry.own.some((channel) => channel.id === channelId)) return false;
    return this.draftParent(serverId, entry, channelId) !== null;
  }
  private readable(serverId: string, entry: Entry, channelId: string): boolean {
    if (!this.isDraft(serverId, entry, channelId)) return true;
    this.finishHistory(entry, channelId, true);
    return false;
  }
  private listedPages(entry: Entry, threadsRead = entry.state.threadsListed): ReadonlyMap<string, ChannelPage> {
    const { pages, canUseThreads } = entry.state;
    const ids = new Set(entry.own.map((channel) => channel.id));
    const gone = [...pages.keys()].filter((id) => {
      if (ids.has(id)) return false;
      const thread = entry.threads.get(id);
      if (thread) return entry.state.listed && !ids.has(thread.parentChannelId);
      return !canUseThreads || threadsRead;
    });
    if (gone.length === 0) return pages;
    const kept = new Map(pages);
    for (const id of gone) {
      kept.delete(id);
      entry.leftThreads.delete(id);
    }
    return kept;
  }
  private async listThreads(serverId: string, entry: Entry): Promise<readonly ChannelSideThread[] | null> {
    const binding = entry.threadsSync;
    const status = binding?.current()?.status();
    if (status === "idle" || status === "syncing") return null;
    const settled = status === "synced" && (await this.sync?.settle(serverId, "channels"));
    const synced = binding?.current();
    if (settled && synced?.status() === "synced") return synced.values();
    entry.threadsReadAt = Date.now();
    const rows = await readChannelThreadPages((body) =>
      this.request("POST", CHANNEL_THREADS_ROUTES.list, decodeChannelThreadPage, body, serverId),
    );
    entry.threadsReadAt = Date.now();
    return rows;
  }
  private forgetMadeDrafts(serverId: string, entry: Entry) {
    for (const threadId of entry.drafts.keys()) {
      const thread = entry.threads.get(threadId);
      if (!thread) continue;
      entry.drafts.delete(threadId);
      if (this.threadDrafts?.parentOf(serverId, threadId) === thread.parentChannelId)
        this.threadDrafts.forget(serverId, thread.parentChannelId);
    }
  }
  async makeDraftThread(serverId: string, threadId: string, title: string): Promise<void> {
    const entry = this.entry(serverId);
    if (entry.threads.get(threadId) || entry.own.some((channel) => channel.id === threadId)) return;
    const parentChannelId = this.draftParent(serverId, entry, threadId);
    if (parentChannelId === null) return;
    const name = title || this.threadDrafts?.title() || "";
    await this.requestThread(serverId, {
      type: "create",
      operationId: threadId,
      threadId,
      channelId: parentChannelId,
      title: name,
    });
    if (!entry.valid) return;
    entry.writes += 1;
    entry.threads.add(newChannelThread(threadId, parentChannelId, name));
    const parent = entry.own.find((channel) => channel.id === parentChannelId);
    const pages = new Map(entry.state.pages);
    if (parent && !pages.has(threadId))
      pages.set(threadId, emptyThreadPage(draftThreadSummary(parent, threadId, name)));
    this.forgetMadeDrafts(serverId, entry);
    if (this.threadDrafts?.parentOf(serverId, threadId) === parentChannelId)
      this.threadDrafts.forget(serverId, parentChannelId);
    if (entry.observed.has(threadId)) this.retainLog(serverId, entry, threadId);
    this.publish(entry, { pages });
  }
  async threadCommand(serverId: string, command: Exclude<ChannelThreadCommand, { type: "create" }>): Promise<void> {
    const entry = this.entry(serverId);
    if (!entry.state.canUseThreads) throw new Error(sourceText("error.remote.channelsUnsupported"));
    await this.requestThread(serverId, command);
    if (!entry.valid) return;
    entry.writes += 1;
    const { threadId } = command;
    const pages = new Map(entry.state.pages);
    if (command.type === "rename") entry.threads.change(threadId, { title: command.title });
    else if (command.type === "delete") {
      entry.threads.remove(threadId);
      pages.delete(threadId);
      entry.leftThreads.delete(threadId);
    } else entry.threads.change(threadId, { archived: command.type === "archive" });
    this.publish(entry, command.type === "delete" ? { pages } : {});
    if (command.type !== "delete" && entry.observed.has(threadId)) void this.readPage(serverId, threadId);
  }
  private requestThread(serverId: string, command: ChannelThreadCommand): Promise<void> {
    return this.request(
      "POST",
      CHANNEL_THREADS_ROUTES.command,
      () => undefined,
      decodeTeamProtocolV2Json(command),
      serverId,
    );
  }
  private async latestPage(serverId: string, channelId: string): Promise<ChannelPage> {
    const synced = await this.logs?.read(serverId, channelId);
    return synced ?? this.request("POST", CHANNEL_ROUTES.read, decodeChannelPage, { channelId }, serverId);
  }
  private async listChannels(serverId: string, entry: Entry): Promise<ChannelSummary[]> {
    const binding = entry.channelsSync;
    const settled = binding?.current()?.status() === "synced" && (await this.sync?.settle(serverId, "channels"));
    const synced = binding?.current();
    if (settled && synced?.status() === "synced") return [...synced.values()];
    const channels = await this.request("GET", CHANNEL_ROUTES.list, decodeChannelSummaries, undefined, serverId);
    return channels.sort(CHANNELS_SYNC_COLLECTION.compare);
  }
  private async readClosedTasks(serverId: string, entry: Entry, channelId: string, sequences: number[]) {
    let covered = Number.POSITIVE_INFINITY;
    for (const sequence of sequences) {
      if (sequence >= covered) continue;
      const page = await this.request(
        "POST",
        CHANNEL_ROUTES.read,
        decodeChannelPage,
        { channelId, beforeSequence: sequence + 1 },
        serverId,
      );
      covered = page.messages[0]?.sequence ?? sequence;
      const latest = entry.state.pages.get(channelId);
      if (!entry.valid || !latest) return;
      const tasks = mergeChannelTasks(latest.tasks, page.tasks, latest.messages);
      if (tasks.length === latest.tasks.length) continue;
      this.publishPage(entry, channelId, { ...latest, tasks });
    }
  }
  private finishHistory(entry: Entry, channelId: string, success: boolean) {
    const waiters = entry.historyWaiters.get(channelId);
    if (!waiters) return;
    entry.historyWaiters.delete(channelId);
    for (const finish of waiters) finish(success);
  }
  refreshHistory(
    serverId: string,
    channelId: string,
    failureMessage = sourceText("error.remote.historyRefreshFailed"),
  ): Promise<void> {
    const entry = this.entry(serverId);
    return new Promise((resolve, reject) => {
      const finish = (success: boolean) => {
        const waiters = entry.historyWaiters.get(channelId);
        waiters?.delete(finish);
        if (!waiters?.size) entry.historyWaiters.delete(channelId);
        if (success) resolve();
        else reject(new ChannelHistoryRefreshError(failureMessage));
      };
      const waiters = entry.historyWaiters.get(channelId) ?? new Set();
      waiters.add(finish);
      entry.historyWaiters.set(channelId, waiters);
      void this.readPage(serverId, channelId).then(
        () => finish(false),
        () => finish(false),
      );
    });
  }
  removeMessage(serverId: string, channelId: string, messageId: string) {
    const entry = this.entry(serverId);
    const page = entry.state.pages.get(channelId);
    if (!page?.messages.some((message) => message.id === messageId)) return;
    this.publishPage(entry, channelId, {
      ...page,
      messages: page.messages.filter((message) => message.id !== messageId),
    });
  }
  async older(serverId: string, channelId: string) {
    const entry = this.entry(serverId);
    const current = entry.state.pages.get(channelId);
    if (current?.olderCursor == null) return;
    const page = await this.request(
      "POST",
      CHANNEL_ROUTES.read,
      decodeChannelPage,
      { channelId, beforeSequence: current.olderCursor },
      serverId,
    );
    const latest = entry.state.pages.get(channelId);
    if (!entry.valid || !latest || latest.olderCursor !== current.olderCursor) return;
    const messages = new Map(page.messages.map((message) => [message.id, message]));
    for (const message of latest.messages) messages.set(message.id, message);
    const merged = [...messages.values()].sort((a, b) => a.sequence - b.sequence);
    this.publishPage(entry, channelId, {
      ...latest,
      messages: merged,
      tasks: mergeChannelTasks(latest.tasks, page.tasks, merged),
      olderCursor: page.olderCursor,
      olderCount: page.olderCount,
      oldestAt: page.oldestAt,
    });
  }
  async respondToPrompt(serverId: string, channelId: string, agentId: string, input: RespondToPromptInput) {
    const entry = this.entry(serverId);
    const page = entry.state.pages.get(channelId);
    const message = page?.messages.find(
      (item) =>
        item.author.kind === "agent" &&
        item.author.id === agentId &&
        !item.superseded &&
        item.message.questionPrompt?.requestId === input.requestId &&
        !item.message.questionPrompt.resolution,
    );
    const prompt = message?.message.questionPrompt;
    if (!page || page.channel.archived) throw new Error(sourceText("error.remote.formUnavailable"));
    await this.request(
      "POST",
      TEAM_API_ROUTES.respond.prompt,
      () => undefined,
      {
        requestId: input.requestId,
        answers: input.answers,
      },
      serverId,
    ).catch((error: unknown) => {
      if (error instanceof InactiveRequestError) void this.readPage(serverId, channelId);
      throw error;
    });
    const current = entry.state.pages.get(channelId);
    if (entry.valid && current && message && prompt) {
      entry.writes++;
      this.publishPage(entry, channelId, {
        ...current,
        messages: current.messages.map((item) =>
          item.id === message.id && item.message.questionPrompt && !item.message.questionPrompt.resolution
            ? {
                ...item,
                message: {
                  ...item.message,
                  questionPrompt: {
                    ...item.message.questionPrompt,
                    resolution: answeredPromptResolution(prompt.questions, input.answers),
                  },
                },
              }
            : item,
        ),
      });
      void this.readPage(serverId, channelId);
    }
  }
  async command(serverId: string, command: ChannelCommand, options?: { waitForRefresh: boolean }) {
    const entry = this.entry(serverId);
    if (!entry.state.supported) throw new Error(sourceText("error.remote.channelsUnsupported"));
    const unreadChannel =
      command.type === "read" ? entry.own.find((channel) => channel.id === command.channelId) : undefined;
    const unreadThread = command.type === "read" ? entry.threads.get(command.channelId) : undefined;
    const undoTasks = this.showTaskCommand(entry, command);
    let result: Channel;
    try {
      result = await this.request(
        "POST",
        CHANNEL_ROUTES.command,
        decodeChannel,
        decodeTeamProtocolV2Json(command),
        serverId,
      );
    } catch (error) {
      if (undoTasks()) void this.readPage(serverId, command.channelId);
      throw error;
    }
    if (entry.valid && command.type === "read" && unreadThread) {
      const readThrough = entry.state.pages.get(command.channelId)?.throughSequence ?? Infinity;
      if (
        entry.threads.get(command.channelId) === unreadThread &&
        command.throughSequence >= readThrough &&
        entry.threads.change(command.channelId, { unreadCount: 0 })
      )
        this.publish(entry, {});
      return result;
    }
    if (entry.valid && command.type === "read") {
      const channels = entry.own.map((channel) =>
        channel === unreadChannel &&
        channel.unreadCount !== 0 &&
        command.throughSequence >= (entry.state.pages.get(channel.id)?.throughSequence ?? Infinity)
          ? { ...channel, unreadCount: 0 }
          : channel,
      );
      if (channels.some((channel, index) => channel !== entry.own[index])) this.publish(entry, { channels });
      return result;
    }
    if (!entry.valid) return result;
    this.applyChannel(entry, result, command.type === "save");
    if (!entry.observed.has(result.id)) return result;
    if (options?.waitForRefresh && command.type === "send") await this.refreshHistory(serverId, result.id);
    else if (
      options?.waitForRefresh &&
      (command.type === "stop" ||
        command.type === "resume" ||
        command.type === "reassign" ||
        command.type === "cancel" ||
        command.type === "retry-now" ||
        command.type === "pause-retry")
    )
      await this.refreshHistory(serverId, result.id, sourceText("error.remote.taskHistoryRefreshFailed"));
    else {
      const read = this.readPage(serverId, result.id);
      if (options?.waitForRefresh) await read;
    }
    return result;
  }
  private showTaskCommand(entry: Entry, command: ChannelCommand): () => boolean {
    const page = entry.state.pages.get(command.channelId);
    const tasks = page ? commandTasks(page.tasks, command) : null;
    if (!page || !tasks) return () => false;
    entry.writes += 1;
    this.publishPage(entry, command.channelId, { ...page, tasks });
    return () => {
      const current = entry.state.pages.get(command.channelId);
      if (!entry.valid || current?.tasks !== tasks) return false;
      entry.writes += 1;
      this.publishPage(entry, command.channelId, { ...current, tasks: page.tasks });
      return true;
    };
  }
  private publishPage(entry: Entry, channelId: string, page: ChannelPage) {
    const pages = new Map(entry.state.pages);
    pages.set(channelId, page);
    this.publish(entry, { pages });
  }
  private applyChannel(entry: Entry, result: Channel, creates = false) {
    entry.writes += 1;
    if (entry.threads.get(result.id)) {
      if (entry.threads.change(result.id, { title: result.name, archived: result.archived })) this.publish(entry, {});
      return;
    }
    const previous = entry.own.find((channel) => channel.id === result.id);
    if (previous ? result.revision < previous.revision : !creates) return;
    const summary: ChannelSummary = { unreadCount: 0, activeTasks: 0, lastMessage: null, ...previous, ...result };
    this.publish(entry, {
      channels: previous
        ? entry.own.map((channel) => (channel.id === result.id ? summary : channel))
        : [...entry.own, summary],
    });
  }
  async setImage(serverId: string, channelId: string, image: RemoteFileUpload | null) {
    const entry = this.entry(serverId);
    if (!entry.state.canSetPicture) throw new Error(sourceText("error.remote.channelsUnsupported"));
    const result = await this.request(
      image ? "PUT" : "DELETE",
      `${CHANNEL_PICTURE_ROUTES.image}?${new URLSearchParams({ channelId })}`,
      decodeChannel,
      undefined,
      serverId,
      image ?? undefined,
    );
    if (image && result.imageUrl)
      saveChannelImage(serverId, channelId, result.imageUrl, `data:${image.mimeType};base64,${image.base64}`);
    if (entry.valid) this.applyChannel(entry, result);
    return result;
  }
  async image(serverId: string, channelId: string, imageUrl: string): Promise<string> {
    const saved = savedChannelImage(serverId, channelId, imageUrl);
    if (saved) return saved;
    const version = new URL(imageUrl).searchParams.get("v");
    if (!version) throw new Error("The channel image has no version.");
    const dataUrl = await this.request(
      "GET",
      `${CHANNEL_PICTURE_ROUTES.image}?${new URLSearchParams({ channelId, v: version })}`,
      (value) => {
        if (
          !isDynamicRecord(value) ||
          !isString(value.mimeType) ||
          !isAvatarMimeType(value.mimeType) ||
          !isString(value.base64)
        )
          throw new Error("The host returned an invalid channel image.");
        return `data:${value.mimeType};base64,${value.base64}`;
      },
      undefined,
      serverId,
    );
    return saveChannelImage(serverId, channelId, imageUrl, dataUrl);
  }
  async markAllRead(serverId: string, operationId: () => string) {
    const entry = this.entry(serverId);
    if (!entry.state.supported) return;
    const channels = new Map(
      entry.own.filter((channel) => channel.unreadCount > 0).map((channel) => [channel.id, channel]),
    );
    const threads = entry.threads.list.filter((thread) => !thread.archived && thread.unreadCount > 0);
    await this.#readAll(serverId, entry, channels, threads, operationId);
  }
  async markRead(serverId: string, channelId: string, operationId: () => string) {
    const entry = this.entry(serverId);
    const threads = entry.threads.of(channelId).filter((thread) => !thread.archived && thread.unreadCount > 0);
    if (threads.length) await this.#readAll(serverId, entry, new Map(), threads, operationId);
    await this.#readThrough(serverId, channelId, operationId);
    await this.refresh(serverId);
  }
  async #readAll(
    serverId: string,
    entry: Entry,
    unread: ReadonlyMap<string, ChannelSummary>,
    threads: readonly ChannelSideThread[],
    operationId: () => string,
  ) {
    if (unread.size + threads.length === 0) return;
    const shown = new Map<string, ChannelSummary>();
    const threadCounts = new Map(threads.map((thread) => [thread.id, thread.unreadCount]));
    entry.writes += 1;
    entry.threads.set(
      entry.threads.list.map((thread) => (threadCounts.has(thread.id) ? { ...thread, unreadCount: 0 } : thread)),
    );
    this.publish(entry, {
      channels: entry.own.map((channel) => {
        if (!unread.has(channel.id)) return channel;
        const read = { ...channel, unreadCount: 0 };
        shown.set(channel.id, read);
        return read;
      }),
    });
    const ids = [...unread.keys(), ...threadCounts.keys()];
    for (const id of ids) entry.reading.add(id);
    const failed = new Set<string>();
    let failure: unknown;
    const pending = [...ids];
    const work = async () => {
      for (let id = pending.shift(); id !== undefined; id = pending.shift()) {
        const read = threadCounts.has(id)
          ? this.#readToEnd(serverId, id, operationId)
          : this.#readThrough(serverId, id, operationId);
        await read.catch((error: unknown) => {
          failure ??= error;
          failed.add(id);
        });
      }
    };
    await Promise.all(Array.from({ length: Math.min(MARK_READ_CONCURRENCY, ids.length) }, work));
    for (const id of ids) entry.reading.delete(id);
    if (failed.size === 0) {
      await this.refresh(serverId);
      return;
    }
    if (entry.valid) {
      entry.writes += 1;
      entry.threads.set(
        entry.threads.list.map((thread) =>
          failed.has(thread.id) && thread.unreadCount === 0
            ? { ...thread, unreadCount: threadCounts.get(thread.id) ?? 0 }
            : thread,
        ),
      );
      this.publish(entry, {
        channels: entry.own.map((channel) =>
          failed.has(channel.id) && shown.get(channel.id) === channel ? (unread.get(channel.id) ?? channel) : channel,
        ),
      });
    }
    throw failure;
  }
  async #readToEnd(serverId: string, channelId: string, operationId: () => string) {
    await this.command(serverId, {
      type: "read",
      operationId: operationId(),
      channelId,
      throughSequence: Number.MAX_SAFE_INTEGER,
    });
  }
  async #readThrough(serverId: string, channelId: string, operationId: () => string) {
    const page = await this.request("POST", CHANNEL_ROUTES.read, decodeChannelPage, { channelId }, serverId);
    await this.command(serverId, {
      type: "read",
      operationId: operationId(),
      channelId,
      throughSequence: page.throughSequence,
    });
  }
  memories(serverId: string, channelId: string) {
    return this.request("POST", CHANNEL_ROUTES.memories, decodeChannelMemories, { channelId }, serverId);
  }
  routines(serverId: string, channelId: string) {
    return this.request("POST", CHANNEL_ROUTES.routines, decodeChannelRoutines, { channelId }, serverId);
  }
  async onceRoutines(serverId: string, channelId: string) {
    if (!this.entry(serverId).state.canUseOnceRoutines) return [];
    return listOnceChannelRoutines(this.oncePost(serverId), channelId);
  }
  private oncePost(serverId: string): RoutinesOncePost {
    return (path, decode, body) => this.request("POST", path, decode, body, serverId);
  }
  async saveMemory(serverId: string, channelId: string, text: string, memoryId?: string) {
    await this.request(
      "POST",
      memoryId ? CHANNEL_ROUTES.memoryUpdate : CHANNEL_ROUTES.memoryCreate,
      () => undefined,
      { channelId, text, ...(memoryId ? { memoryId } : {}) },
      serverId,
    );
  }
  async deleteMemory(serverId: string, channelId: string, memoryId: string) {
    await this.request("POST", CHANNEL_ROUTES.memoryDelete, () => undefined, { channelId, memoryId }, serverId);
  }
  async createRoutine(serverId: string, input: CreateChannelRoutineInput) {
    if (isOnceSchedule(input.schedule)) {
      requireReleasedScheduleOn(input.schedule, this.entry(serverId).state.canUseOnceRoutines);
      await createOnceChannelRoutine(this.oncePost(serverId), input);
      return;
    }
    await this.request(
      "POST",
      CHANNEL_ROUTES.routineCreate,
      () => undefined,
      decodeTeamProtocolV2Json(input),
      serverId,
    );
  }
  async updateRoutine(serverId: string, input: UpdateChannelRoutineInput) {
    if (this.entry(serverId).state.canUseOnceRoutines) {
      await updateChannelRoutineOnce(this.oncePost(serverId), input);
      return;
    }
    await this.request(
      "POST",
      CHANNEL_ROUTES.routineUpdate,
      () => undefined,
      decodeTeamProtocolV2Json(input),
      serverId,
    );
  }
  async deleteRoutine(serverId: string, channelId: string, routineId: string) {
    await this.request("POST", CHANNEL_ROUTES.routineDelete, () => undefined, { channelId, routineId }, serverId);
  }
  async testRoutine(serverId: string, channelId: string, routineId: string) {
    await this.request("POST", CHANNEL_ROUTES.routineTest, () => undefined, { channelId, routineId }, serverId);
  }
  async upload(serverId: string, input: RemoteFileUpload, onProgress?: (fraction: number) => void) {
    const query = new URLSearchParams({ name: input.name, mime: input.mimeType });
    return this.request(
      "POST",
      `${TEAM_API_ROUTES.attachments}?${query}`,
      (value) => {
        if (!isAttachmentSummary(value)) throw new Error("The host returned an invalid attachment.");
        return value;
      },
      undefined,
      serverId,
      input,
      onProgress,
    );
  }
  async discard(serverId: string, attachmentId: string) {
    await this.request("DELETE", TEAM_API_ROUTES.attachment(attachmentId), () => undefined, undefined, serverId);
  }
  async clearContext(serverId: string, channelId: string) {
    await this.contextAction(serverId, CHAT_HISTORY_ROUTES.channelClear, channelId);
  }
  async compactContext(serverId: string, channelId: string) {
    await this.contextAction(serverId, CHAT_HISTORY_ROUTES.channelCompact, channelId, false);
  }
  async compactAvailable(serverId: string, channelId: string): Promise<boolean> {
    if (!this.entry(serverId).state.canCheckCompact) return true;
    const answer = await this.request(
      "POST",
      CHANNEL_COMPACT_AVAILABILITY_ROUTE,
      decodeChannelCompactAvailability,
      { channelId },
      serverId,
    );
    return answer.available;
  }
  async deleteHistory(serverId: string, channelId: string) {
    await this.contextAction(serverId, CHAT_HISTORY_ROUTES.channelDelete, channelId);
  }
  private async contextAction(serverId: string, path: string, channelId: string, changesHistory = true) {
    const entry = this.entry(serverId);
    if (!entry.state.canUseContextActions)
      throw new Error(
        sourceText(
          path === CHAT_HISTORY_ROUTES.channelDelete
            ? "error.team.historyDeleteUnsupported"
            : "error.team.channelContextUnsupported",
        ),
      );
    const body: Record<string, string | boolean> = { channelId };
    if (path === CHAT_HISTORY_ROUTES.channelDelete) body.deleteProviderHistory = true;
    await this.request("POST", path, () => undefined, body, serverId);
    if (!changesHistory) return;
    entry.writes += 1;
    if (path === CHAT_HISTORY_ROUTES.channelDelete && entry.state.pages.has(channelId)) {
      const pages = new Map(entry.state.pages);
      pages.delete(channelId);
      this.publish(entry, { pages });
    }
    await this.refresh(serverId, channelId);
  }
}

function withoutUnread<Row extends { id: string; unreadCount: number }>(reading: ReadonlySet<string>, row: Row): Row {
  return row.unreadCount > 0 && reading.has(row.id) ? { ...row, unreadCount: 0 } : row;
}

function commandTasks(tasks: readonly ChannelTask[], command: ChannelCommand): ChannelTask[] | null {
  if (command.type !== "resume" && command.type !== "reassign" && command.type !== "cancel") return null;
  const { type, taskId, recipientAgentId } = command;
  const selected = tasks.find((task) => task.id === taskId);
  if (!selected || closedTask(selected)) return null;
  if (type === "cancel") {
    if (selected.state !== "paused" && selected.state !== "failed") return null;
    const cancelled = taskBranch(tasks, selected.rootTaskId);
    return tasks.map(
      (task): ChannelTask =>
        cancelled.has(task.id) ? { ...task, state: "cancelled", error: null, revision: task.revision + 1 } : task,
    );
  }
  if (type === "reassign" && !recipientAgentId) return null;
  const branch = taskBranch(tasks, selected.id);
  return tasks.map((task): ChannelTask => {
    if (!branch.has(task.id)) return task;
    if (type === "reassign" && task.id !== selected.id && task.state !== "paused" && task.state !== "failed")
      return task;
    return {
      ...task,
      state: "queued",
      error: null,
      revision: task.revision + 1,
      assignmentCount: 0,
      ownerAgentId: type === "reassign" && task.id === selected.id ? recipientAgentId : task.ownerAgentId,
    };
  });
}

function taskBranch(tasks: readonly ChannelTask[], taskId: string): Set<string> {
  const branch = new Set([taskId]);
  for (let grew = true; grew; ) {
    grew = false;
    for (const task of tasks)
      if (task.parentTaskId && branch.has(task.parentTaskId) && !branch.has(task.id)) {
        branch.add(task.id);
        grew = true;
      }
  }
  return new Set(tasks.filter((task) => branch.has(task.id) && !closedTask(task)).map((task) => task.id));
}

function closedTask(task: ChannelTask): boolean {
  return task.state === "completed" || task.state === "cancelled";
}

function recentChannelPage(page: ChannelPage): ChannelPage {
  const limit = 50;
  if (page.messages.length <= limit) return page;
  const messages = page.messages.slice(-limit);
  return {
    ...page,
    messages,
    olderCursor: messages[0]?.sequence ?? page.olderCursor,
    olderCount: page.olderCount === undefined ? undefined : page.olderCount + page.messages.length - limit,
  };
}

function mergeLatestChannelPage(current: ChannelPage | undefined, page: ChannelPage): ChannelPage {
  if (!current) return page;
  const older = earlierChannelMessages(current, page);
  if (!older.length) return replaceEqualDeep(current, page);
  const messages = [...older, ...page.messages];
  const tasks = mergeChannelTasks(page.tasks, current.tasks, older);
  return replaceEqualDeep(current, {
    ...page,
    messages,
    tasks,
    olderCursor: current.olderCursor,
    olderCount: current.olderCount,
    oldestAt: current.oldestAt,
  });
}
