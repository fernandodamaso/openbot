import { INPUT_LIMITS } from "@openbot/contracts/input-limits";
import type {
  AgentEvent,
  AgentTask,
  AgentTaskAwaitedReply,
  AgentTasksSnapshot,
  ArchivedAgentTasksCursor,
  ConversationSnapshot,
  ThreadModelChoice,
} from "@openbot/contracts/ipc";
import type { AgentThreadRequests } from "@openbot/contracts/team-protocol/agent-thread-requests-v1";
import type { AppTextKey } from "@openbot/i18n";
import { isAgentTaskListed } from "@openbot/team-client/agent-tasks";
import { retryOperationIds } from "@openbot/team-client/retry-operation-id";
import { currentText } from "@openbot/ui/text";
import { createEffect, createMemo, createStore, onCleanup, untrack } from "solid-js";
import { actionToast } from "../../action-toast";
import { desktopAnalytics } from "../../analytics";
import { joinConsecutiveDeltas, onNextFrame } from "../../delta-frame";
import { isQuietSteerRefusal } from "../../quiet-steer-refusal";
import { createScopeGuard } from "../../scope-lifetime";
import type { AgentTasksPort } from "./agent-tasks-port";

export type AgentTaskEvent = Extract<
  AgentEvent,
  {
    type:
      | "agent-tasks-changed"
      | "agent-task-conversation"
      | "agent-task-conversation-delta"
      | "agent-thread-reads-changed"
      | "agent-thread-requests-changed";
  }
>;

export function isAgentTaskEvent(event: { type: string }): event is AgentTaskEvent {
  return (
    event.type === "agent-tasks-changed" ||
    event.type === "agent-task-conversation" ||
    event.type === "agent-task-conversation-delta" ||
    event.type === "agent-thread-reads-changed" ||
    event.type === "agent-thread-requests-changed"
  );
}

interface AgentTasksState {
  snapshots: Record<string, AgentTasksSnapshot>;
  conversations: Record<string, ConversationSnapshot>;
  unread: Record<string, Record<string, number>>;
  unreadFailed: Record<string, boolean>;
  history: Record<string, TaskHistory>;
  archived: Record<string, ArchivedPages>;
}

interface ArchivedPages {
  tasks: AgentTask[];
  hasMore: boolean;
  loading: boolean;
}

function deliveriesMissingFrom(task: AgentTask, queue: NonNullable<AgentTask["queue"]>): Set<string> {
  const listed = new Set(queue.map((delivery) => delivery.id));
  return new Set(
    task.queuedMessages.flatMap((message) => (listed.has(message.deliveryId) ? [] : [message.deliveryId])),
  );
}

const listIsFull = (snapshot: AgentTasksSnapshot) => snapshot.tasks.length >= INPUT_LIMITS.agentTasks;

const listedBefore = (task: AgentTask, other: AgentTask) =>
  task.updatedAt > other.updatedAt || (task.updatedAt === other.updatedAt && task.threadId < other.threadId);

interface TaskHistory {
  hasOlder: boolean;
  hasNewer: boolean;
  loading: boolean;
  loadingLatest?: boolean;
  paged: boolean;
}

const OLDER_PAGE_SIZE = 50;

const RETAINED_PAGE_SIZE = OLDER_PAGE_SIZE;

const OPEN_THREAD_RETAINED_MESSAGES = RETAINED_PAGE_SIZE * 3;

const AROUND_LIMIT = 100;

const HIDDEN_CONVERSATION_LIMIT = 5;

function withOlderMessages(held: ConversationSnapshot, snapshot: ConversationSnapshot): ConversationSnapshot | null {
  const first = snapshot.messages[0];
  if (!first) return snapshot;
  const index = held.messages.findIndex((message) => message.id === first.id);
  if (index < 0) return null;
  if (index === 0) return snapshot;
  const ids = new Set(snapshot.messages.map((message) => message.id));
  const older = held.messages.slice(0, index).filter((message) => !ids.has(message.id));
  return { ...snapshot, messages: [...older, ...snapshot.messages] };
}

interface TaskModelChanges {
  latest: number;
  saved: number;
  open: number;
  confirmed: ThreadModelChoice | null;
}

export interface AgentTasksOptions {
  port: () => AgentTasksPort;
  activeAgentId: () => string | undefined;
  queuedMessageMovable: () => boolean;
  available: () => boolean;
  editable: () => boolean;
  routineCards: () => boolean;
  readable: () => boolean;
  branchable: () => boolean;
  filesAccepted: () => boolean;
  repliable: () => boolean;
  messageDeletable: () => boolean;
  pageable: () => boolean;
  aroundReadable: () => boolean;
  archivedPageable: () => boolean;
  archivable: () => boolean;
  queuesListed: () => boolean;
  modelsChoosable: () => boolean;
  savedReadingPlace?: ((taskId: string) => string | undefined) | undefined;
  reloadKey: () => unknown;
}

export function createAgentTasks(options: AgentTasksOptions) {
  const {
    port,
    activeAgentId,
    queuedMessageMovable,
    available,
    editable,
    readable,
    branchable,
    filesAccepted,
    repliable,
    messageDeletable,
    pageable,
    aroundReadable,
    archivedPageable,
    archivable,
    queuesListed,
    modelsChoosable,
  } = options;
  const scopeIsCurrent = createScopeGuard();
  const [state, setState] = createStore<AgentTasksState>({
    snapshots: {},
    conversations: {},
    unread: {},
    unreadFailed: {},
    history: {},
    archived: {},
  });
  const archivedRequests = new Map<string, Promise<boolean>>();
  const listRequests = new Map<string, number>();
  const listReads = new Map<string, number>();
  const reloadAgain = new Map<string, boolean>();
  const eventsWithoutRequests = new Set<string>();
  const pushedRequests = new Map<string, { version: number; byTask: Map<string, AgentTaskAwaitedReply[]> }>();
  const readRequests = new Map<string, number>();
  const readingPreviews = new Set<string>();
  const unreadRequests = new Map<string, number>();
  const readMarks = new Map<string, string>();
  const marking = new Set<string>();
  let shown: ReadonlySet<string> = new Set();
  const hidden = new Set<string>();
  const newestMessages = new Map<string, string>();
  const unlistedDeliveries = new Map<string, ReadonlySet<string>>();

  function rememberNewest(taskId: string, snapshot: ConversationSnapshot): string | undefined {
    const before = newestMessages.get(taskId);
    const newest = snapshot.messages.map((message) => `${message.id}:${message.status}:${message.text.length}`);
    newestMessages.set(taskId, newest.join());
    return before;
  }

  function rememberNewestOf(agentId: string, taskId: string): void {
    const request = (readRequests.get(taskId) ?? 0) + 1;
    readRequests.set(taskId, request);
    const kept = newestMessages.get(taskId);
    void port()
      .readTask({ agentId, taskId })
      .then((snapshot) => {
        if (scopeIsCurrent() && newestMessages.get(taskId) === kept) rememberNewest(taskId, snapshot);
      })
      .catch(() => undefined);
  }

  function dropHiddenConversations(): void {
    const dropped = [...hidden].slice(0, Math.max(0, hidden.size - HIDDEN_CONVERSATION_LIMIT));
    if (dropped.length === 0) return;
    for (const taskId of dropped) {
      hidden.delete(taskId);
      newestMessages.delete(taskId);
      readRequests.set(taskId, (readRequests.get(taskId) ?? 0) + 1);
    }
    setState((current) => {
      for (const taskId of dropped) {
        delete current.conversations[taskId];
        delete current.history[taskId];
      }
    });
  }

  function trimConversationInDraft(
    current: AgentTasksState,
    taskId: string,
    limit: number,
    oldestVisibleId?: string,
  ): void {
    if (!untrack(pageable)) return;
    const conversation = current.conversations[taskId];
    const history = current.history[taskId];
    if (!conversation || history?.hasNewer || history?.loading || conversation.messages.length <= limit) return;
    let startIndex = conversation.messages.length - limit;
    const keepMessageId = oldestVisibleId ?? options.savedReadingPlace?.(taskId);
    if (keepMessageId !== undefined) {
      const visibleIndex = conversation.messages.findIndex((message) => message.id === keepMessageId);
      if (visibleIndex < 0) return;
      if (visibleIndex < startIndex) startIndex = visibleIndex;
    }
    if (startIndex <= 0) return;
    const keepPaged =
      conversation.messages.length - startIndex > limit ||
      (oldestVisibleId === undefined && keepMessageId !== undefined);
    conversation.messages = conversation.messages.slice(startIndex);
    current.history[taskId] = { hasOlder: true, hasNewer: false, loading: false, paged: keepPaged };
  }

  function trimOlderMessages(taskId: string, oldestVisibleId?: string): void {
    if (!scopeIsCurrent() || !untrack(pageable)) return;
    const shouldTrim = untrack(() => {
      const conversation = state.conversations[taskId];
      const history = state.history[taskId];
      return Boolean(
        conversation &&
          !history?.hasNewer &&
          !history?.loading &&
          conversation.messages.length > OPEN_THREAD_RETAINED_MESSAGES,
      );
    });
    if (!shouldTrim) return;
    setState((current) => {
      trimConversationInDraft(current, taskId, RETAINED_PAGE_SIZE, oldestVisibleId);
    });
  }

  function keepHiddenConversation(taskId: string): void {
    if (shown.has(taskId) || hidden.has(taskId) || !untrack(() => state.conversations[taskId])) return;
    hidden.add(taskId);
    setState((current) => {
      trimConversationInDraft(current, taskId, RETAINED_PAGE_SIZE);
    });
    dropHiddenConversations();
  }

  function showConversations(taskIds: readonly string[]): void {
    const next = new Set(taskIds);
    const leaving: string[] = [];
    for (const taskId of shown) {
      if (next.has(taskId) || !untrack(() => state.conversations[taskId])) continue;
      hidden.delete(taskId);
      hidden.add(taskId);
      leaving.push(taskId);
    }
    for (const taskId of next) {
      if (!hidden.delete(taskId)) continue;
      const snapshot = untrack(() => state.conversations[taskId]);
      if (snapshot) readHistory(snapshot.agentId, taskId, snapshot);
    }
    shown = next;
    if (leaving.length > 0 && untrack(pageable)) {
      setState((current) => {
        for (const taskId of leaving) trimConversationInDraft(current, taskId, RETAINED_PAGE_SIZE);
      });
    }
    dropHiddenConversations();
  }

  function setSnapshot(snapshot: AgentTasksSnapshot): boolean {
    const pushed = pushedRequests.has(snapshot.agentId);
    const listed = new Set(snapshot.tasks.map((task) => task.id));
    const pages = untrack(() => keptArchivedPages(snapshot, listed));
    const ids = new Set([...listed, ...(pages?.tasks.map((task) => task.id) ?? [])]);
    const stored = untrack(() => {
      const byId = new Map<string, AgentTask>();
      for (const task of state.snapshots[snapshot.agentId]?.tasks ?? []) byId.set(task.id, task);
      return byId;
    });
    let staleQueue = false;
    const listsQueues = untrack(queuesListed);
    const tasks = snapshot.tasks.map((task) => {
      const held = stored.get(task.id);
      const next = { ...task };
      if (task.queue !== undefined) unlistedDeliveries.set(task.id, deliveriesMissingFrom(task, task.queue));
      else if (held?.queue || listsQueues) {
        const waiting = new Set(task.queuedMessages.map((message) => message.deliveryId));
        next.queue = (held?.queue ?? [])
          .filter((delivery) => waiting.has(delivery.id))
          .map((delivery) => ({ ...delivery }));
        const unlisted = unlistedDeliveries.get(task.id);
        const missing = [...deliveriesMissingFrom(task, next.queue)].some((id) => !unlisted?.has(id));
        if (missing || (held && queuedKey(task) !== queuedKey(held))) staleQueue = true;
      }
      if (!held) return next;
      if (task.branch === undefined && held.branch) next.branch = { ...held.branch };
      if (task.awaitedReplies === undefined && held.awaitedReplies) {
        next.awaitedReplies = held.awaitedReplies.map((reply) => ({ ...reply }));
        const becameIdle = task.state !== held.state && task.state === "idle";
        if (becameIdle || (!pushed && held.awaitedReplies.length > 0)) staleQueue = true;
      }
      return next;
    });
    setState((current) => {
      current.snapshots[snapshot.agentId] = { ...snapshot, tasks };
      if (pages) current.archived[snapshot.agentId] = pages;
      for (const [taskId, conversation] of Object.entries(current.conversations)) {
        if (conversation.agentId === snapshot.agentId && !ids.has(taskId)) {
          delete current.conversations[taskId];
          delete current.history[taskId];
          queuedConversations.delete(taskId);
          hidden.delete(taskId);
          newestMessages.delete(taskId);
        }
      }
    });
    return staleQueue;
  }

  function keptArchivedPages(snapshot: AgentTasksSnapshot, listed: ReadonlySet<string>): ArchivedPages | undefined {
    const pages = state.archived[snapshot.agentId];
    if (!pages) return undefined;
    const oldest = snapshot.tasks.findLast((task) => task.state === "closed");
    const left = listIsFull(snapshot)
      ? (state.snapshots[snapshot.agentId]?.tasks ?? []).filter(
          (task) => task.state === "closed" && !listed.has(task.id) && !(oldest && listedBefore(task, oldest)),
        )
      : [];
    const seen = new Set(listed);
    const tasks = [...left, ...pages.tasks].filter((task) => !seen.has(task.id) && seen.add(task.id));
    return { ...pages, tasks: tasks.map((task) => ({ ...task })) };
  }

  function olderArchived(agentId: string): { loading: boolean } | undefined {
    const snapshot = state.snapshots[agentId];
    const pages = state.archived[agentId];
    if (!snapshot || !archivedPageable()) return undefined;
    if (pages ? !pages.hasMore : !listIsFull(snapshot)) return undefined;
    return { loading: pages?.loading ?? false };
  }

  function loadArchivedPage(agentId: string): Promise<boolean> {
    const pending = archivedRequests.get(agentId);
    if (pending) return pending;
    const snapshot = state.snapshots[agentId];
    if (!snapshot) return Promise.resolve(false);
    const last = state.archived[agentId]?.tasks.at(-1) ?? snapshot.tasks.findLast((task) => task.state === "closed");
    const before: ArchivedAgentTasksCursor | null = last
      ? { updatedAt: last.updatedAt, threadId: last.threadId }
      : null;
    setState((current) => {
      const pages = current.archived[agentId];
      current.archived[agentId] = { tasks: pages?.tasks ?? [], hasMore: pages?.hasMore ?? true, loading: true };
    });
    const settle = (change: (pages: ArchivedPages) => ArchivedPages): boolean => {
      if (!scopeIsCurrent() || archivedRequests.get(agentId) !== request) return false;
      archivedRequests.delete(agentId);
      setState((current) => {
        current.archived[agentId] = change(current.archived[agentId] ?? { tasks: [], hasMore: true, loading: false });
      });
      return true;
    };
    const request: Promise<boolean> = port()
      .listArchivedTasks({ agentId, before })
      .then((page) => {
        let added = 0;
        const current = settle((pages) => {
          const seen = new Set([
            ...(state.snapshots[agentId]?.tasks ?? []).map((task) => task.id),
            ...pages.tasks.map((task) => task.id),
          ]);
          const next = page.tasks.filter((task) => !seen.has(task.id));
          added = next.length;
          return {
            tasks: [...pages.tasks, ...next],
            hasMore: page.hasMore,
            loading: false,
          };
        });
        return current && added > 0;
      })
      .catch((error) => {
        if (!settle((pages) => ({ ...pages, loading: false }))) return false;
        const { t, errorMessage } = currentText();
        actionToast.error(errorMessage(error, t("conversation.threads.error.load")));
        return false;
      });
    archivedRequests.set(agentId, request);
    return request;
  }

  async function findThread(agentId: string, matches: (task: AgentTask) => boolean): Promise<AgentTask | undefined> {
    const find = () => state.snapshots[agentId]?.tasks.find(matches) ?? state.archived[agentId]?.tasks.find(matches);
    if (!find()) await loadTasks(agentId);
    while (scopeIsCurrent() && activeAgentId() === agentId && !find() && olderArchived(agentId)) {
      if (!(await loadArchivedPage(agentId))) break;
    }
    return scopeIsCurrent() && activeAgentId() === agentId ? find() : undefined;
  }

  function dropArchivedPages(agentId: string): void {
    if (!untrack(() => state.archived[agentId])) return;
    archivedRequests.delete(agentId);
    setState((current) => {
      delete current.archived[agentId];
    });
  }

  function updateArchivedPage(agentId: string, taskId: string, change: (tasks: AgentTask[]) => AgentTask[]): void {
    setState((current) => {
      const pages = current.archived[agentId];
      if (pages?.tasks.some((task) => task.id === taskId)) pages.tasks = change(pages.tasks);
    });
  }

  function queuedKey(task: AgentTask): string {
    return JSON.stringify(task.queuedMessages.map((message) => [message.deliveryId, message.text]));
  }

  function applySnapshot(snapshot: AgentTasksSnapshot): boolean {
    listRequests.set(snapshot.agentId, (listRequests.get(snapshot.agentId) ?? 0) + 1);
    return setSnapshot(snapshot);
  }

  function applyConversation(taskId: string, snapshot: ConversationSnapshot): void {
    const stored = state.conversations[taskId];
    if (stored && snapshot.revision < stored.revision) return;
    const before = rememberNewest(taskId, snapshot);
    const oldest = snapshot.messages[0];
    const startsWithUnknown =
      stored !== undefined &&
      stored.messages.length > 0 &&
      oldest !== undefined &&
      !stored.messages.some((message) => message.id === oldest.id);
    const changedOutside =
      stored !== undefined &&
      state.history[taskId]?.hasNewer === true &&
      snapshot.revision > stored.revision &&
      before === newestMessages.get(taskId);
    let keptPart = false;
    setState((current) => {
      const held = current.conversations[taskId];
      if (held && snapshot.revision < held.revision) return;
      const history = current.history[taskId];
      if (held && history?.hasNewer) {
        const joined = withOlderMessages(held, snapshot);
        if (joined) {
          current.conversations[taskId] = joined;
          history.hasNewer = false;
          history.paged = true;
          return;
        }
        const last = held.messages.at(-1);
        if (!last || snapshot.messages.some((message) => message.id === last.id)) {
          current.conversations[taskId] = snapshot;
          history.hasNewer = false;
          history.paged = false;
          return;
        }
        current.conversations[taskId] = { ...snapshot, messages: held.messages };
        keptPart = true;
        return;
      }
      if (held && history?.paged) {
        const savedPlaceId = options.savedReadingPlace?.(taskId);
        if (!shown.has(taskId) && untrack(pageable) && savedPlaceId === undefined) {
          current.conversations[taskId] = snapshot;
          history.paged = false;
          history.hasOlder = true;
          trimConversationInDraft(current, taskId, RETAINED_PAGE_SIZE);
          return;
        }
        const joined = withOlderMessages(held, snapshot);
        current.conversations[taskId] = joined ?? snapshot;
        if (joined) {
          if (!shown.has(taskId)) trimConversationInDraft(current, taskId, RETAINED_PAGE_SIZE);
          return;
        }
        history.paged = false;
        history.hasOlder = true;
        return;
      }
      current.conversations[taskId] = snapshot;
      const first = snapshot.messages[0];
      const moved = held && first ? held.messages.findIndex((message) => message.id === first.id) > 0 : false;
      if (!moved || !pageable()) {
        if (!shown.has(taskId)) trimConversationInDraft(current, taskId, RETAINED_PAGE_SIZE);
        return;
      }
      if (history) history.hasOlder = true;
      else current.history[taskId] = { hasOlder: true, hasNewer: false, loading: false, paged: false };
      if (!shown.has(taskId)) trimConversationInDraft(current, taskId, RETAINED_PAGE_SIZE);
    });
    keepHiddenConversation(taskId);
    if (changedOutside) void readPartAgain(snapshot.agentId, taskId);
    if (startsWithUnknown && !keptPart) readHistory(snapshot.agentId, taskId, snapshot, true);
  }

  async function readPartAgain(agentId: string, taskId: string): Promise<void> {
    flushUpdates();
    const read = port().readTaskAround;
    const messages = state.conversations[taskId]?.messages ?? [];
    if (messages.length === 0) return;
    const request = (readRequests.get(taskId) ?? 0) + 1;
    readRequests.set(taskId, request);
    const current = () => scopeIsCurrent() && readRequests.get(taskId) === request && state.history[taskId]?.hasNewer;
    const anchors = new Set([messages[Math.floor(messages.length / 2)], messages[0], messages.at(-1)]);
    try {
      for (const anchor of anchors) {
        if (!anchor) continue;
        const part = await read({ agentId, taskId, messageId: anchor.id, limit: AROUND_LIMIT });
        if (!current()) return;
        if (part.conversation.messages.length === 0) continue;
        setState((draft) => {
          draft.conversations[taskId] = part.conversation;
          draft.history[taskId] = { hasOlder: part.hasOlder, hasNewer: part.hasNewer, loading: false, paged: true };
        });
        return;
      }
      void loadLatest(agentId, taskId);
    } catch {}
  }

  function readHistory(agentId: string, taskId: string, snapshot: ConversationSnapshot, again = false): void {
    const oldest = snapshot.messages[0];
    if (!pageable() || !oldest || (state.history[taskId] && !again)) return;
    void port()
      .readTaskPage({ agentId, taskId, beforeMessageId: oldest.id, limit: 0 })
      .then((page) => {
        if (!scopeIsCurrent() || !state.conversations[taskId] || (state.history[taskId] && !again)) return;
        setState((current) => {
          const known = current.history[taskId];
          if (known) {
            if (current.conversations[taskId]?.messages[0]?.id === oldest.id) known.hasOlder = page.hasOlder;
            return;
          }
          current.history[taskId] = { hasOlder: page.hasOlder, hasNewer: false, loading: false, paged: false };
        });
      })
      .catch(() => undefined);
  }

  async function loadOlderMessages(agentId: string, taskId: string): Promise<void> {
    const oldest = state.conversations[taskId]?.messages[0];
    const history = state.history[taskId];
    if (!oldest || !history?.hasOlder || history.loading) return;
    setState((current) => {
      const entry = current.history[taskId];
      if (entry) entry.loading = true;
    });
    try {
      const page = await port().readTaskPage({ agentId, taskId, beforeMessageId: oldest.id, limit: OLDER_PAGE_SIZE });
      if (!scopeIsCurrent()) return;
      setState((current) => {
        const conversation = current.conversations[taskId];
        const entry = current.history[taskId];
        if (!conversation || !entry) return;
        entry.loading = false;
        if (conversation.messages[0]?.id !== oldest.id) return;
        const ids = new Set(conversation.messages.map((message) => message.id));
        conversation.messages = [
          ...page.conversation.messages.filter((message) => !ids.has(message.id)),
          ...conversation.messages,
        ];
        entry.hasOlder = page.hasOlder;
        entry.paged = true;
      });
    } catch (error) {
      if (!scopeIsCurrent()) return;
      setState((current) => {
        const entry = current.history[taskId];
        if (entry) entry.loading = false;
      });
      const { t, errorMessage } = currentText();
      actionToast.error(errorMessage(error, t("chat.history.olderFailed")));
    }
  }

  async function loadLatest(agentId: string, taskId: string): Promise<void> {
    flushUpdates();
    const history = state.history[taskId];
    if (!history?.hasNewer || history.loadingLatest) return;
    const request = (readRequests.get(taskId) ?? 0) + 1;
    readRequests.set(taskId, request);
    setState((current) => {
      const entry = current.history[taskId];
      if (entry) entry.loadingLatest = true;
    });
    try {
      const snapshot = await port().readTask({ agentId, taskId });
      if (!scopeIsCurrent() || readRequests.get(taskId) !== request) return;
      rememberNewest(taskId, snapshot);
      setState((current) => {
        current.conversations[taskId] = snapshot;
        delete current.history[taskId];
      });
      readHistory(agentId, taskId, snapshot);
    } catch (error) {
      if (!scopeIsCurrent() || readRequests.get(taskId) !== request) return;
      setState((current) => {
        const entry = current.history[taskId];
        if (entry) entry.loadingLatest = false;
      });
      const { t, errorMessage } = currentText();
      actionToast.error(errorMessage(error, t("conversation.threads.error.read")));
    }
  }

  const queuedDeltas: Extract<AgentTaskEvent, { type: "agent-task-conversation-delta" }>[] = [];
  const queuedConversations = new Map<string, ConversationSnapshot>();
  let stopUpdateFrame: (() => void) | null = null;
  function cancelUpdateFrame(): void {
    stopUpdateFrame?.();
    stopUpdateFrame = null;
  }
  function scheduleUpdates(): void {
    stopUpdateFrame ??= onNextFrame(flushUpdates);
  }
  onCleanup(() => {
    cancelUpdateFrame();
    queuedDeltas.length = 0;
    queuedConversations.clear();
  });

  function flushUpdates(): void {
    cancelUpdateFrame();
    const conversations = [...queuedConversations];
    const batch = queuedDeltas.splice(0);
    queuedConversations.clear();
    if (!scopeIsCurrent()) return;
    for (const [taskId, snapshot] of conversations) applyConversation(taskId, snapshot);
    if (batch.length === 0) return;
    setState((current) => {
      const merged = joinConsecutiveDeltas(
        batch,
        (event) => {
          const stored = current.conversations[event.taskId];
          return Boolean(stored && event.revision > stored.revision && !current.history[event.taskId]?.hasNewer);
        },
        (event) => event.taskId,
        (previous, event) =>
          previous.taskId === event.taskId &&
          previous.turnId === event.turnId &&
          previous.messageId === event.messageId,
      );
      for (const event of merged) {
        const conversation = current.conversations[event.taskId];
        if (!conversation) continue;
        conversation.revision = event.revision;
        const existing = conversation.messages.find((message) => message.id === event.messageId);
        if (existing) {
          existing.text += event.delta;
          existing.status = "streaming";
          if (event.itemType !== undefined && existing.itemType === undefined) existing.itemType = event.itemType;
          continue;
        }
        conversation.messages.push({
          id: event.messageId,
          turnId: event.turnId,
          author: "assistant",
          text: event.delta,
          createdAt: event.createdAt,
          status: "streaming",
          ...(event.itemType === undefined ? {} : { itemType: event.itemType }),
        });
        if (!shown.has(event.taskId)) {
          trimConversationInDraft(current, event.taskId, RETAINED_PAGE_SIZE);
        }
      }
    });
  }

  function applyDelta(event: Extract<AgentTaskEvent, { type: "agent-task-conversation-delta" }>): void {
    const queued = queuedConversations.get(event.taskId);
    const known = queued ?? state.conversations[event.taskId];
    if (!known || event.revision <= known.revision || (!queued && state.history[event.taskId]?.hasNewer)) return;
    queuedDeltas.push(event);
    scheduleUpdates();
  }

  function queueConversation(taskId: string, snapshot: ConversationSnapshot): void {
    if (state.history[taskId]?.hasNewer) {
      flushUpdates();
      applyConversation(taskId, snapshot);
      return;
    }
    const queued = queuedConversations.get(taskId);
    if (queued && snapshot.revision < queued.revision) return;
    queuedConversations.set(taskId, snapshot);
    scheduleUpdates();
  }

  function turnChangedWithQueuedConversation(snapshot: AgentTasksSnapshot): boolean {
    if (queuedConversations.size === 0) return false;
    const stored = state.snapshots[snapshot.agentId]?.tasks;
    return snapshot.tasks.some(
      (task) =>
        queuedConversations.has(task.id) &&
        stored?.find((held) => held.id === task.id)?.activeTurnId !== task.activeTurnId,
    );
  }

  function applyTasksChanged(snapshot: AgentTasksSnapshot): void {
    if (untrack(() => turnChangedWithQueuedConversation(snapshot))) flushUpdates();
    const stored = untrack(() => state.snapshots[snapshot.agentId]);
    const known = stored && untrack(branchable) ? new Set(stored.tasks.map((task) => task.id)) : undefined;
    const before = stored ? untrack(() => unreadKey(stored)) : undefined;
    if (snapshot.tasks.some((task) => task.awaitedReplies !== undefined))
      eventsWithoutRequests.delete(snapshot.agentId);
    else eventsWithoutRequests.add(snapshot.agentId);
    const staleQueue = applySnapshot(snapshot);
    if (staleQueue || (known && snapshot.tasks.some((task) => task.branch === undefined && !known.has(task.id))))
      reloadTasks(snapshot.agentId);
    if (unreadKey(snapshot) !== before) loadUnread(snapshot.agentId);
  }

  function reloadTasks(agentId: string): void {
    if (reloadAgain.has(agentId)) {
      reloadAgain.set(agentId, true);
      return;
    }
    reloadAgain.set(agentId, false);
    void loadTasks(agentId).finally(() => {
      const again = reloadAgain.get(agentId);
      reloadAgain.delete(agentId);
      if (again && scopeIsCurrent()) reloadTasks(agentId);
    });
  }

  function keepAwaitedReplies(snapshot: AgentTasksSnapshot): void {
    const listed = new Map(
      snapshot.tasks.flatMap((task) => (task.awaitedReplies ? [[task.id, task.awaitedReplies]] : [])),
    );
    if (listed.size === 0 || !eventsWithoutRequests.has(snapshot.agentId)) return;
    setState((current) => {
      for (const task of current.snapshots[snapshot.agentId]?.tasks ?? []) {
        const replies = listed.get(task.id);
        if (replies) task.awaitedReplies = replies.map((reply) => ({ ...reply }));
      }
    });
  }

  function applyRequestsChanged(requests: AgentThreadRequests): void {
    const byTask = new Map(requests.threads.map((thread) => [thread.taskId, thread.requests]));
    const version = (pushedRequests.get(requests.agentId)?.version ?? 0) + 1;
    pushedRequests.set(requests.agentId, { version, byTask });
    setState((current) => {
      for (const task of current.snapshots[requests.agentId]?.tasks ?? [])
        task.awaitedReplies = (byTask.get(task.id) ?? []).map((reply) => ({ ...reply }));
    });
  }

  function withPushedRequests(snapshot: AgentTasksSnapshot, version: number | undefined): AgentTasksSnapshot {
    const pushed = pushedRequests.get(snapshot.agentId);
    if (!pushed || pushed.version === version) return snapshot;
    return {
      ...snapshot,
      tasks: snapshot.tasks.map((task) => ({
        ...task,
        awaitedReplies: (pushed.byTask.get(task.id) ?? []).map((reply) => ({ ...reply })),
      })),
    };
  }

  function unreadKey(snapshot: AgentTasksSnapshot): string {
    return snapshot.tasks.map((task) => `${task.id}:${task.state}:${task.outcome}:${task.updatedAt}`).join("|");
  }

  function applyEvent(event: AgentTaskEvent): void {
    if (event.type === "agent-tasks-changed") applyTasksChanged(event.snapshot);
    else if (event.type === "agent-thread-reads-changed") loadUnread(event.agentId);
    else if (event.type === "agent-thread-requests-changed") applyRequestsChanged(event.requests);
    else if (event.type === "agent-task-conversation") queueConversation(event.taskId, event.snapshot);
    else applyDelta(event);
  }

  function loadTasks(agentId: string): Promise<boolean> {
    const request = (listRequests.get(agentId) ?? 0) + 1;
    listRequests.set(agentId, request);
    const read = (listReads.get(agentId) ?? 0) + 1;
    listReads.set(agentId, read);
    const pushedVersion = pushedRequests.get(agentId)?.version;
    return port()
      .listTasks(agentId)
      .then((listed) => {
        if (!scopeIsCurrent()) return false;
        const snapshot = withPushedRequests(listed, pushedVersion);
        if (listRequests.get(agentId) !== request) {
          if (listReads.get(agentId) === read && snapshot === listed) keepAwaitedReplies(snapshot);
          return false;
        }
        setSnapshot(snapshot);
        loadUnread(agentId);
        return true;
      })
      .catch((error) => {
        if (!scopeIsCurrent() || listRequests.get(agentId) !== request || agentId !== activeAgentId()) return false;
        const { t, errorMessage } = currentText();
        actionToast.error(errorMessage(error, t("conversation.threads.error.load")));
        return false;
      });
  }

  const listKey = createMemo(() => ({ agentId: activeAgentId(), reload: options.reloadKey(), shown: available() }), {
    equals: (before, after) =>
      before.agentId === after.agentId && before.reload === after.reload && before.shown === after.shown,
  });
  createEffect(
    () => ({
      ...listKey(),
      running: untrack(() =>
        Object.values(state.snapshots).flatMap((snapshot) =>
          snapshot.tasks.some((task) => task.state === "running") ? [snapshot.agentId] : [],
        ),
      ),
    }),
    ({ agentId, shown, running }) => {
      if (!shown) return;
      for (const id of new Set([...(agentId ? [agentId] : []), ...running])) {
        dropArchivedPages(id);
        void loadTasks(id);
      }
    },
  );

  function nextUnreadRequest(agentId: string): number {
    const request = (unreadRequests.get(agentId) ?? 0) + 1;
    unreadRequests.set(agentId, request);
    return request;
  }

  function setUnread(agentId: string, taskId: string, count: number): void {
    setState((current) => {
      current.unread[agentId] ??= {};
      current.unread[agentId][taskId] = count;
    });
  }

  function loadUnread(agentId: string): void {
    if (untrack(() => state.snapshots[agentId]?.readOnly)) return;
    if (!untrack(readable)) return;
    const request = nextUnreadRequest(agentId);
    void port()
      .listTaskReads(agentId)
      .then((reads) => {
        if (!scopeIsCurrent() || unreadRequests.get(agentId) !== request) return;
        setState((current) => {
          const previous = current.unread[agentId] ?? {};
          current.unread[agentId] = Object.fromEntries(
            reads.map((read) => [
              read.taskId,
              marking.has(read.taskId) ? (previous[read.taskId] ?? 0) : read.unreadCount,
            ]),
          );
          current.unreadFailed[agentId] = false;
        });
      })
      .catch(() => {
        if (!scopeIsCurrent() || unreadRequests.get(agentId) !== request) return;
        setState((current) => {
          current.unreadFailed[agentId] = true;
        });
      });
  }

  function unreadCount(task: AgentTask): number {
    return task.state === "closed" || !isAgentTaskListed(task) ? 0 : (state.unread[task.agentId]?.[task.id] ?? 0);
  }

  function knownUnreadCount(task: AgentTask): number | undefined {
    return state.unreadFailed[task.agentId] ? undefined : state.unread[task.agentId]?.[task.id];
  }

  const unreadTotals = createMemo(() => {
    const totals: Record<string, number> = {};
    for (const agentId of Object.keys(state.unread)) {
      const total = (state.snapshots[agentId]?.tasks ?? []).reduce((sum, task) => sum + unreadCount(task), 0);
      if (total > 0) totals[agentId] = total;
    }
    return totals;
  });

  function openTask(agentId: string, taskId: string, openingChat = true): void {
    flushUpdates();
    if (!openingChat) {
      if (readingPreviews.has(taskId)) return;
      readingPreviews.add(taskId);
    }
    const request = (readRequests.get(taskId) ?? 0) + 1;
    readRequests.set(taskId, request);
    void port()
      .readTask({ agentId, taskId, ...(openingChat ? { openingChat: true } : {}) })
      .then((snapshot) => {
        if (!scopeIsCurrent()) return;
        if (openingChat)
          updateArchivedPage(agentId, taskId, (tasks) =>
            tasks.map((task) =>
              task.id === taskId && !isAgentTaskListed(task) ? { ...task, routineThreadOpened: true } : task,
            ),
          );
        if (readRequests.get(taskId) !== request) {
          rememberNewest(taskId, snapshot);
          return;
        }
        applyConversation(taskId, snapshot);
        if (openingChat || shown.has(taskId)) readHistory(agentId, taskId, snapshot);
      })
      .catch((error) => {
        if (!scopeIsCurrent() || readRequests.get(taskId) !== request) return;
        const { t, errorMessage } = currentText();
        actionToast.error(errorMessage(error, t("conversation.threads.error.read")));
      })
      .finally(() => {
        if (!openingChat) readingPreviews.delete(taskId);
      });
  }

  function rememberTask(task: AgentTask): void {
    setState((current) => {
      const snapshot = current.snapshots[task.agentId];
      if (!snapshot) return;
      const stored = snapshot.tasks.find((entry) => entry.id === task.id);
      if (stored) {
        if (!stored.branch && task.branch) stored.branch = task.branch;
        return;
      }
      snapshot.tasks.unshift(task);
    });
  }

  async function runAction<Result>(action: () => Promise<Result>, fallback: AppTextKey): Promise<Result | null> {
    try {
      return await action();
    } catch (error) {
      if (!scopeIsCurrent()) return null;
      const { t, errorMessage } = currentText();
      actionToast.error(errorMessage(error, t(fallback)));
      return null;
    }
  }

  const startIds = retryOperationIds(() => crypto.randomUUID());

  async function startTask(
    agentId: string,
    text: string,
    attachmentDraftIds: string[] = [],
    model: ThreadModelChoice | null = null,
  ): Promise<AgentTask | null> {
    const start = startIds([agentId, text, attachmentDraftIds, model]);
    const task = await runAction(
      () =>
        port().startTask({
          agentId,
          text,
          ...(attachmentDraftIds.length ? { attachmentDraftIds } : {}),
          ...(model ? { model } : {}),
          clientMessageId: start.id,
        }),
      "conversation.threads.error.start",
    );
    if (!task) start.failed();
    if (task && scopeIsCurrent()) rememberTask(task);
    return task;
  }

  async function runQueuedMessageAsTask(agentId: string, deliveryId: string): Promise<AgentTask | null> {
    const task = await runAction(
      () => port().runQueuedMessageAsTask({ agentId, deliveryId }),
      "conversation.threads.error.start",
    );
    if (task && scopeIsCurrent()) rememberTask(task);
    return task;
  }

  async function branchTask(
    agentId: string,
    sourceTaskId: string | null,
    messageId: string,
  ): Promise<AgentTask | null> {
    if (!branchable()) return null;
    const analytics = desktopAnalytics.scope();
    const task = await runAction(
      () => port().branchTask({ agentId, taskId: sourceTaskId, messageId, requestId: crypto.randomUUID() }),
      "conversation.threads.error.branch",
    );
    analytics.track("agent_action", { action: "branch", result: task ? "succeeded" : "failed" });
    if (task && scopeIsCurrent()) rememberTask(task);
    return task;
  }

  const sendIds = retryOperationIds(() => crypto.randomUUID());

  async function deliverToTask(
    agentId: string,
    taskId: string,
    text: string,
    attachmentDraftIds: string[] = [],
    replyToMessageId: string | null = null,
  ): Promise<string | null> {
    void loadLatest(agentId, taskId);
    trimOlderMessages(taskId);
    const message = sendIds([agentId, taskId, text, attachmentDraftIds, replyToMessageId]);
    const receipt = await runAction(
      () =>
        port().sendToTask({
          agentId,
          taskId,
          text,
          ...(attachmentDraftIds.length ? { attachmentDraftIds } : {}),
          ...(replyToMessageId ? { replyToMessageId } : {}),
          clientMessageId: message.id,
        }),
      "conversation.threads.error.send",
    );
    if (receipt === null) {
      message.failed();
      return null;
    }
    return receipt.deliveries[0]?.id ?? receipt.messageId;
  }

  async function sendToTask(...input: Parameters<typeof deliverToTask>): Promise<boolean> {
    return (await deliverToTask(...input)) !== null;
  }

  const cancellingDeliveries = new Set<string>();

  function cancelQueuedMessage(agentId: string, deliveryId: string): void {
    const queue = port().queue;
    if (!queue || cancellingDeliveries.has(deliveryId)) return;
    cancellingDeliveries.add(deliveryId);
    void runAction(() => queue.cancelQueuedMessage({ agentId, deliveryId }), "app.errorStatus.cancel").finally(() =>
      cancellingDeliveries.delete(deliveryId),
    );
  }

  function steerQueuedMessage(agentId: string, taskId: string, deliveryId: string, expectedTurnId: string): void {
    const queue = port().queue;
    if (!queue) return;
    void queue.steerQueuedMessage({ agentId, deliveryId, expectedTurnId }).catch((error: unknown) => {
      if (!scopeIsCurrent()) return;
      const task = state.snapshots[agentId]?.tasks.find((entry) => entry.id === taskId);
      if (task?.activeTurnId !== expectedTurnId) return;
      if (!task.queue?.some((delivery) => delivery.id === deliveryId)) return;
      if (isQuietSteerRefusal(error)) return;
      const { t, errorMessage } = currentText();
      actionToast.error(errorMessage(error, t("app.errorStatus.steer")));
    });
  }

  function reorderQueue(agentId: string, taskId: string, deliveryIds: string[]): void {
    const queue = port().queue;
    if (queue) void runAction(() => queue.reorderQueue({ agentId, taskId, deliveryIds }), "app.errorStatus.reorder");
  }

  function stopRoutineRun(agentId: string, routineId: string, runId: string): void {
    if (!options.routineCards()) return;
    void runAction(() => port().stopRoutineRun({ agentId, routineId, runId }), "conversation.threads.error.stop");
  }

  function stopTask(agentId: string, taskId: string): void {
    void runAction(() => port().stopTask({ agentId, taskId }), "conversation.threads.error.stop");
  }

  async function closeTask(agentId: string, taskId: string, serverId?: string): Promise<boolean> {
    const done = await runAction(
      () => port().closeTask({ agentId, taskId }, serverId),
      "conversation.threads.error.archive",
    );
    return done !== null;
  }

  async function archiveTasks(agentId: string, taskIds: readonly string[]): Promise<string[]> {
    if (taskIds.length === 0) return [];
    const done = await runAction(
      () => port().archiveTasks({ agentId, taskIds: [...taskIds] }),
      "conversation.threads.error.archive",
    );
    return done?.taskIds ?? [];
  }

  async function reopenTask(agentId: string, taskId: string, serverId?: string): Promise<boolean> {
    const done = await runAction(
      () => port().reopenTask({ agentId, taskId }, serverId),
      "conversation.threads.error.restore",
    );
    return done !== null;
  }

  async function reopenTasks(agentId: string, taskIds: readonly string[]): Promise<void> {
    await runAction(async () => {
      const failures: unknown[] = [];
      for (const taskId of taskIds)
        await port()
          .reopenTask({ agentId, taskId })
          .catch((error: unknown) => failures.push(error));
      if (failures.length > 0) throw failures[0];
    }, "conversation.threads.error.restore");
  }

  async function renameTask(agentId: string, taskId: string, title: string): Promise<boolean> {
    const done = await runAction(
      () => port().renameTask({ agentId, taskId, title }),
      "conversation.threads.error.rename",
    );
    if (done !== null && scopeIsCurrent())
      updateArchivedPage(agentId, taskId, (tasks) =>
        tasks.map((task) => (task.id === taskId ? { ...task, title } : task)),
      );
    return done !== null;
  }

  function showTaskModel(agentId: string, taskId: string, model: ThreadModelChoice | null): void {
    const update = (task: AgentTask) => {
      if (model) task.model = { ...model };
      else delete task.model;
    };
    setState((current) => {
      const task = current.snapshots[agentId]?.tasks.find((entry) => entry.id === taskId);
      if (task) update(task);
    });
    updateArchivedPage(agentId, taskId, (tasks) =>
      tasks.map((task) => {
        if (task.id !== taskId) return task;
        const next = { ...task };
        update(next);
        return next;
      }),
    );
  }

  const modelChanges = new Map<string, TaskModelChanges>();

  async function setTaskModel(agentId: string, taskId: string, model: ThreadModelChoice | null): Promise<boolean> {
    if (!modelsChoosable()) return false;
    const shown = [...(state.snapshots[agentId]?.tasks ?? []), ...(state.archived[agentId]?.tasks ?? [])].find(
      (task) => task.id === taskId,
    )?.model;
    const changes = modelChanges.get(taskId) ?? {
      latest: 0,
      saved: 0,
      open: 0,
      confirmed: shown ? { ...shown } : null,
    };
    modelChanges.set(taskId, changes);
    changes.latest += 1;
    changes.open += 1;
    const change = changes.latest;
    showTaskModel(agentId, taskId, model);
    const saved = await runAction(
      async () => ({ model: await port().setTaskModel({ agentId, taskId, model }) }),
      "composer.error.changeModel",
    );
    changes.open -= 1;
    if (saved && change > changes.saved) {
      changes.saved = change;
      changes.confirmed = saved.model;
    }
    if (changes.open === 0) modelChanges.delete(taskId);
    if (scopeIsCurrent() && (changes.open === 0 || change === changes.latest))
      showTaskModel(agentId, taskId, changes.confirmed);
    return saved !== null;
  }

  async function deleteTask(agentId: string, taskId: string, serverId?: string): Promise<boolean> {
    const done = await runAction(
      () => port().deleteTask({ agentId, taskId }, serverId),
      "conversation.threads.error.delete",
    );
    if (done === null) return false;
    if (!scopeIsCurrent()) return true;
    setState((current) => {
      delete current.conversations[taskId];
      delete current.history[taskId];
    });
    updateArchivedPage(agentId, taskId, (tasks) => tasks.filter((task) => task.id !== taskId));
    queuedConversations.delete(taskId);
    hidden.delete(taskId);
    newestMessages.delete(taskId);
    return true;
  }

  async function deleteTaskMessage(agentId: string, taskId: string, messageId: string): Promise<void> {
    if (!messageDeletable()) throw new Error(currentText().t("error.team.messageDeleteUnsupported"));
    await port().deleteTaskMessage({ agentId, taskId, messageId });
    if (!scopeIsCurrent()) return;
    flushUpdates();
    setState((current) => {
      const conversation = current.conversations[taskId];
      if (conversation) conversation.messages = conversation.messages.filter((message) => message.id !== messageId);
    });
  }

  function markTaskReadThrough(agentId: string, taskId: string, throughMessageId: string): void {
    if (readMarks.get(taskId) === throughMessageId) return;
    readMarks.set(taskId, throughMessageId);
    nextUnreadRequest(agentId);
    setUnread(agentId, taskId, 0);
    marking.add(taskId);
    void port()
      .markTaskRead({ agentId, taskId, throughMessageId })
      .then((read) => {
        if (readMarks.get(taskId) !== throughMessageId) return;
        marking.delete(taskId);
        if (scopeIsCurrent()) setUnread(agentId, taskId, read.unreadCount);
      })
      .catch(() => {
        if (readMarks.get(taskId) !== throughMessageId) return;
        marking.delete(taskId);
        readMarks.delete(taskId);
        if (scopeIsCurrent()) loadUnread(agentId);
      });
  }

  function taskReadHandler(agentId: string, taskId: string) {
    if (!readable() || state.history[taskId]?.hasNewer) return undefined;
    return (throughMessageId: string) => markTaskReadThrough(agentId, taskId, throughMessageId);
  }

  async function taskMessages(agentId: string, taskId: string): Promise<ConversationSnapshot["messages"]> {
    const loaded = state.history[taskId]?.hasNewer ? undefined : state.conversations[taskId];
    return loaded?.messages ?? (await port().readTask({ agentId, taskId })).messages;
  }

  const aroundRequests = new Map<string, number>();
  async function loadMessage(agentId: string, taskId: string, messageId: string): Promise<boolean> {
    flushUpdates();
    const has = (messages: readonly { id: string }[]) => messages.some((message) => message.id === messageId);
    const loaded = () => has(state.conversations[taskId]?.messages ?? []);
    if (loaded()) return true;
    if (!aroundReadable()) {
      if (!state.conversations[taskId]) {
        const snapshot = await port().readTask({ agentId, taskId });
        if (!scopeIsCurrent()) return false;
        applyConversation(taskId, snapshot);
        readHistory(agentId, taskId, snapshot);
        return has(snapshot.messages);
      }
      return loaded();
    }
    const request = (aroundRequests.get(taskId) ?? 0) + 1;
    aroundRequests.set(taskId, request);
    const part = await port().readTaskAround({ agentId, taskId, messageId, limit: AROUND_LIMIT });
    if (!scopeIsCurrent() || aroundRequests.get(taskId) !== request || part.conversation.messages.length === 0)
      return false;
    if (loaded()) return true;
    let replaced = false;
    setState((current) => {
      const held = current.conversations[taskId];
      const history = current.history[taskId];
      const messages = part.conversation.messages;
      const last = messages.at(-1)?.id;
      const meet = held && last ? held.messages.findIndex((message) => message.id === last) : -1;
      if (held && meet >= 0) {
        current.conversations[taskId] = { ...held, messages: [...messages, ...held.messages.slice(meet + 1)] };
        current.history[taskId] = {
          hasOlder: part.hasOlder,
          hasNewer: history?.hasNewer ?? false,
          loading: false,
          paged: true,
        };
        return;
      }
      current.conversations[taskId] = part.conversation;
      current.history[taskId] = { hasOlder: part.hasOlder, hasNewer: part.hasNewer, loading: false, paged: true };
      replaced = true;
    });
    keepHiddenConversation(taskId);
    if (replaced) rememberNewestOf(agentId, taskId);
    return has(part.conversation.messages);
  }

  async function taskHasMessage(agentId: string, taskId: string, messageId: string): Promise<boolean> {
    const held = state.conversations[taskId]?.messages.some((message) => message.id === messageId);
    if (held || (await taskMessages(agentId, taskId)).some((message) => message.id === messageId)) return true;
    if (!aroundReadable()) return false;
    return (await port().readTaskAround({ agentId, taskId, messageId, limit: 1 })).conversation.messages.length > 0;
  }

  async function markAllTasksRead(agentId: string): Promise<void> {
    const unread = (state.snapshots[agentId]?.tasks ?? []).filter((task) => unreadCount(task) > 0);
    await Promise.all(
      unread.map(async (task) => {
        const latestMessageId = (await taskMessages(agentId, task.id)).at(-1)?.id;
        if (latestMessageId && readable() && scopeIsCurrent()) markTaskReadThrough(agentId, task.id, latestMessageId);
      }),
    );
  }

  function reload(): void {
    if (!available()) return;
    const agentIds = new Set(Object.values(state.conversations).map((conversation) => conversation.agentId));
    const active = activeAgentId();
    if (active) agentIds.add(active);
    for (const snapshot of Object.values(state.snapshots))
      if (snapshot.tasks.some((task) => task.state === "running")) agentIds.add(snapshot.agentId);
    for (const agentId of agentIds) {
      dropArchivedPages(agentId);
      void loadTasks(agentId).then((loaded) => {
        if (!loaded) return;
        for (const [taskId, conversation] of Object.entries(state.conversations)) {
          if (conversation.agentId === agentId) openTask(agentId, taskId, false);
        }
      });
    }
  }

  return {
    // Fork: lets the sidebar read a thread's latest message for its preview line
    readTask: (input: Parameters<AgentTasksPort["readTask"]>[0]) => port().readTask(input),
    available,
    editable,
    queuedMessageMovable,
    filesAccepted,
    repliable,
    snapshot: (agentId: string): AgentTasksSnapshot | undefined => {
      const snapshot = state.snapshots[agentId];
      const pages = state.archived[agentId]?.tasks;
      return snapshot && pages?.length ? { ...snapshot, tasks: [...snapshot.tasks, ...pages] } : snapshot;
    },
    olderArchived,
    loadArchivedPage,
    findThread,
    conversation: (taskId: string): ConversationSnapshot | undefined => state.conversations[taskId],
    olderMessages: (taskId: string): { loading: boolean } | undefined => {
      const history = state.history[taskId];
      return history?.hasOlder ? { loading: history.loading } : undefined;
    },
    loadOlderMessages,
    newerMessages: (taskId: string): { loading: boolean } | undefined => {
      const history = state.history[taskId];
      return history?.hasNewer ? { loading: history.loadingLatest === true } : undefined;
    },
    loadLatest,
    trimOlderMessages,
    applyEvent,
    reload,
    loadTasks,
    openTask,
    showConversations,
    startTask,
    canChooseModel: modelsChoosable,
    setTaskModel,
    runQueuedMessageAsTask,
    canBranch: branchable,
    branchTask,
    sendToTask,
    deliverToTask,
    routineCards: options.routineCards,
    stopRoutineRun,
    stopTask,
    queueActions: (): boolean => port().queue !== undefined,
    cancelQueuedMessage,
    steerQueuedMessage,
    reorderQueue,
    closeTask,
    canArchiveTasks: archivable,
    archiveTasks,
    reopenTask,
    reopenTasks,
    renameTask,
    deleteTask,
    canDeleteMessage: messageDeletable,
    deleteTaskMessage,
    taskReadHandler,
    markAllTasksRead,
    taskHasMessage,
    loadMessage,
    unreadCount,
    knownUnreadCount,
    unreadTotals,
  };
}

export type AgentTasks = ReturnType<typeof createAgentTasks>;
