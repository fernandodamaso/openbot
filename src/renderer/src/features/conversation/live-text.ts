import type { AgentEvent, ConversationMessage, ConversationPage } from "@openbot/contracts/ipc";

export type ConversationDeltaEvent = Extract<AgentEvent, { type: "conversation-delta" }>;

const KEPT_DELTAS_PER_CHAT = 4_000;
const INACTIVE_KEPT_DELTAS_PER_CHAT = 128;
const RELEASED_THREADS_PER_CHAT = 64;
const MAX_TRACKED_CHATS = 64;

export interface CoalescedDelta {
  event: ConversationDeltaEvent;
  revisions: number[];
  ends: number[];
}

interface ChatLiveText {
  deltas: CoalescedDelta[];
  confirmedThrough: number;
  readonly releasedThrough: Map<string, number>;
}

export interface LiveText {
  keep(event: ConversationDeltaEvent, options?: { inactive?: boolean }): boolean;
  release(event: ConversationDeltaEvent): void;
  releaseThrough(agentId: string, revision: number): void;
  covers(page: ConversationPage): boolean;
  newerThan(page: ConversationPage): ConversationDeltaEvent[];
  keepsMessage(agentId: string, messageId: string): boolean;
  forget(agentId: string): void;
  clear(): void;
}

function inThread(page: ConversationPage, threadId: string): boolean {
  return page.threadId === null || page.threadId === threadId;
}

function canCoalesceDelta(previous: ConversationDeltaEvent, next: ConversationDeltaEvent): boolean {
  return (
    previous.agentId === next.agentId &&
    previous.threadId === next.threadId &&
    previous.turnId === next.turnId &&
    previous.messageId === next.messageId &&
    (next.itemType === undefined || previous.itemType === undefined || previous.itemType === next.itemType) &&
    next.revision > previous.revision
  );
}

function highestRevisionIndexAtOrBelow(revisions: readonly number[], target: number): number {
  let low = 0;
  let high = revisions.length - 1;
  let result = -1;
  while (low <= high) {
    const mid = (low + high) >>> 1;
    const value = revisions[mid];
    if (value !== undefined && value <= target) {
      result = mid;
      low = mid + 1;
    } else {
      high = mid - 1;
    }
  }
  return result;
}

export function appendCoalescedDeltaEntry(list: CoalescedDelta[], event: ConversationDeltaEvent): void {
  const last = list.at(-1);
  if (last && canCoalesceDelta(last.event, event)) {
    const delta = last.event.delta + event.delta;
    last.event = {
      ...last.event,
      revision: event.revision,
      delta,
      ...(event.itemType === undefined ? {} : { itemType: event.itemType }),
    };
    last.revisions.push(event.revision);
    last.ends.push(delta.length);
    return;
  }
  list.push({
    event,
    revisions: [event.revision],
    ends: [event.delta.length],
  });
}

export function sliceCoalescedDeltaAfter(
  entry: CoalescedDelta,
  throughRevision: number,
): ConversationDeltaEvent | null {
  if (entry.event.revision <= throughRevision) return null;
  const firstRevision = entry.revisions[0];
  if (firstRevision === undefined || firstRevision > throughRevision) return entry.event;
  const index = highestRevisionIndexAtOrBelow(entry.revisions, throughRevision);
  if (index < 0) return entry.event;
  const offset = entry.ends[index] ?? 0;
  return {
    ...entry.event,
    delta: entry.event.delta.slice(offset),
  };
}

export function trimCoalescedDeltaThrough(
  entry: CoalescedDelta,
  throughRevision: number,
): { kept: CoalescedDelta | null; releasedRevision: number | null } {
  if (entry.event.revision <= throughRevision) {
    return { kept: null, releasedRevision: entry.event.revision };
  }
  const firstRevision = entry.revisions[0];
  if (firstRevision === undefined || firstRevision > throughRevision) {
    return { kept: entry, releasedRevision: null };
  }
  const index = highestRevisionIndexAtOrBelow(entry.revisions, throughRevision);
  if (index < 0) return { kept: entry, releasedRevision: null };
  const offset = entry.ends[index] ?? 0;
  const releasedRevision = entry.revisions[index] ?? null;
  const delta = entry.event.delta.slice(offset);
  const revisions = entry.revisions.slice(index + 1);
  const ends = entry.ends.slice(index + 1).map((end) => end - offset);
  return {
    kept: {
      event: { ...entry.event, delta },
      revisions,
      ends,
    },
    releasedRevision,
  };
}

export function createLiveText(): LiveText {
  const chats = new Map<string, ChatLiveText>();

  function chatOf(agentId: string): ChatLiveText {
    const known = chats.get(agentId);
    if (known) {
      chats.delete(agentId);
      chats.set(agentId, known);
      return known;
    }
    const created: ChatLiveText = { deltas: [], confirmedThrough: -1, releasedThrough: new Map() };
    chats.set(agentId, created);
    while (chats.size > MAX_TRACKED_CHATS) {
      const oldest = chats.keys().next().value;
      if (oldest === undefined || oldest === agentId) break;
      chats.delete(oldest);
    }
    return created;
  }

  function noteReleased(
    chat: ChatLiveText,
    { threadId, revision }: Pick<ConversationDeltaEvent, "threadId" | "revision">,
  ): void {
    const nextRevision = Math.max(chat.releasedThrough.get(threadId) ?? -1, revision);
    chat.releasedThrough.delete(threadId);
    chat.releasedThrough.set(threadId, nextRevision);
    while (chat.releasedThrough.size > RELEASED_THREADS_PER_CHAT) {
      const oldest = chat.releasedThrough.keys().next().value;
      if (oldest === undefined) break;
      chat.releasedThrough.delete(oldest);
    }
  }

  function releaseThrough(agentId: string, revision: number): void {
    const chat = chatOf(agentId);
    chat.confirmedThrough = Math.max(chat.confirmedThrough, revision);
    const kept: CoalescedDelta[] = [];
    for (const entry of chat.deltas) {
      const trimmed = trimCoalescedDeltaThrough(entry, revision);
      if (trimmed.releasedRevision !== null) {
        noteReleased(chat, { threadId: entry.event.threadId, revision: trimmed.releasedRevision });
      }
      if (trimmed.kept) kept.push(trimmed.kept);
    }
    chat.deltas = kept;
  }

  return {
    keep(event, options) {
      const chat = chatOf(event.agentId);
      if (event.revision <= chat.confirmedThrough) {
        noteReleased(chat, event);
        return false;
      }
      appendCoalescedDeltaEntry(chat.deltas, event);
      const limit = options?.inactive ? INACTIVE_KEPT_DELTAS_PER_CHAT : KEPT_DELTAS_PER_CHAT;
      if (chat.deltas.length > limit) {
        const dropCount = Math.max(1, chat.deltas.length - Math.floor(limit / 2));
        for (const oldest of chat.deltas.splice(0, dropCount)) noteReleased(chat, oldest.event);
      }
      return true;
    },
    release: (event) => noteReleased(chatOf(event.agentId), event),
    releaseThrough,
    covers(page) {
      const chat = chats.get(page.agentId);
      if (!chat) return true;
      for (const [threadId, revision] of chat.releasedThrough)
        if (inThread(page, threadId) && revision > page.revision) return false;
      return true;
    },
    newerThan(page) {
      const result: ConversationDeltaEvent[] = [];
      for (const entry of chats.get(page.agentId)?.deltas ?? []) {
        if (!inThread(page, entry.event.threadId)) continue;
        const sliced = sliceCoalescedDeltaAfter(entry, page.revision);
        if (sliced) result.push(sliced);
      }
      return result;
    },
    keepsMessage: (agentId, messageId) =>
      chats.get(agentId)?.deltas.some((entry) => entry.event.messageId === messageId) === true,
    forget: (agentId) => void chats.delete(agentId),
    clear: () => chats.clear(),
  };
}

export function withLiveText(
  page: ConversationPage,
  deltas: readonly ConversationDeltaEvent[],
  window: "latest" | "around",
): ConversationPage {
  const last = deltas.at(-1);
  if (!last) return page;
  const messages = [...page.messages];
  const indexes = new Map(messages.map((message, index) => [message.id, index]));
  for (const event of deltas) {
    const index = indexes.get(event.messageId);
    const message = index === undefined ? undefined : messages[index];
    if (index !== undefined && message) {
      messages[index] = {
        ...message,
        text: message.text + event.delta,
        status: "streaming",
        ...(event.itemType !== undefined && message.itemType === undefined ? { itemType: event.itemType } : {}),
      };
    } else if (window === "latest") {
      indexes.set(event.messageId, messages.length);
      messages.push(streamingMessage(event));
    }
  }
  return { ...page, messages, activeTurnId: last.turnId, revision: last.revision };
}

export function streamingMessage(event: ConversationDeltaEvent): ConversationMessage {
  return {
    id: event.messageId,
    turnId: event.turnId,
    author: "assistant",
    source: "assistant",
    text: event.delta,
    createdAt: event.createdAt,
    status: "streaming",
    ...(event.itemType === undefined ? {} : { itemType: event.itemType }),
  };
}
