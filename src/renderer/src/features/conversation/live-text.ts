import type { AgentEvent, ConversationMessage, ConversationPage } from "@openbot/contracts/ipc";

export type ConversationDeltaEvent = Extract<AgentEvent, { type: "conversation-delta" }>;

const KEPT_DELTAS_PER_CHAT = 4_000;

interface ChatLiveText {
  deltas: ConversationDeltaEvent[];
  confirmedThrough: number;
  readonly releasedThrough: Map<string, number>;
}

export interface LiveText {
  keep(event: ConversationDeltaEvent): boolean;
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

export function createLiveText(): LiveText {
  const chats = new Map<string, ChatLiveText>();

  function chatOf(agentId: string): ChatLiveText {
    const known = chats.get(agentId);
    if (known) return known;
    const created: ChatLiveText = { deltas: [], confirmedThrough: -1, releasedThrough: new Map() };
    chats.set(agentId, created);
    return created;
  }

  function noteReleased(chat: ChatLiveText, { threadId, revision }: ConversationDeltaEvent): void {
    chat.releasedThrough.set(threadId, Math.max(chat.releasedThrough.get(threadId) ?? -1, revision));
  }

  function releaseThrough(agentId: string, revision: number): void {
    const chat = chatOf(agentId);
    chat.confirmedThrough = Math.max(chat.confirmedThrough, revision);
    const kept: ConversationDeltaEvent[] = [];
    for (const event of chat.deltas) {
      if (event.revision > revision) kept.push(event);
      else noteReleased(chat, event);
    }
    chat.deltas = kept;
  }

  return {
    keep(event) {
      const chat = chatOf(event.agentId);
      if (event.revision <= chat.confirmedThrough) {
        noteReleased(chat, event);
        return false;
      }
      chat.deltas.push(event);
      if (chat.deltas.length > KEPT_DELTAS_PER_CHAT)
        for (const oldest of chat.deltas.splice(0, KEPT_DELTAS_PER_CHAT / 2)) noteReleased(chat, oldest);
      return true;
    },
    release: (event) => noteReleased(chatOf(event.agentId), event),
    releaseThrough,
    covers(page) {
      for (const [threadId, revision] of chats.get(page.agentId)?.releasedThrough ?? [])
        if (inThread(page, threadId) && revision > page.revision) return false;
      return true;
    },
    newerThan: (page) =>
      (chats.get(page.agentId)?.deltas ?? []).filter(
        (event) => event.revision > page.revision && inThread(page, event.threadId),
      ),
    keepsMessage: (agentId, messageId) =>
      chats.get(agentId)?.deltas.some((event) => event.messageId === messageId) === true,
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
