import type { ConversationMessage, ConversationSnapshot } from "@openbot/contracts/ipc";
import { type DynamicRecord, isNumber, isString } from "@openbot/contracts/runtime-values";
import { mergeImportedMessage, mergeLiveMessage } from "./conversation-writer";
import { databaseRow } from "./database-rows";
import { currentConversationMessage } from "./legacy-conversation-message";

export interface ThreadEventMessages {
  snapshot: ConversationSnapshot | null;
  appendedMessage: ConversationMessage | null;
  streamedMessage: ConversationMessage | null;
  importedMessage: ConversationMessage | null;
  changedEntries: Array<ConversationMessage | null>;
  changedMessages: ConversationMessage[];
  removedMessageIds: string[];
  activeTurnId: unknown;
  hasActiveTurnChange: boolean;
}

export type ThreadEventBranch = "snapshot" | "streamed" | "message" | "changes" | "none";

export function threadEventMessages(record: DynamicRecord | null): ThreadEventMessages {
  const changedEntries = Array.isArray(record?.changedMessages)
    ? record.changedMessages.map(currentConversationMessage)
    : [];
  return {
    snapshot: conversationSnapshotValue(databaseRow(record?.snapshot)),
    appendedMessage: currentConversationMessage(record?.appendedMessage),
    streamedMessage: currentConversationMessage(record?.streamedMessage),
    importedMessage: currentConversationMessage(record?.importedMessage),
    changedEntries,
    changedMessages: changedEntries.filter((message): message is ConversationMessage => message !== null),
    removedMessageIds: Array.isArray(record?.removedMessageIds) ? record.removedMessageIds.filter(isString) : [],
    activeTurnId: record?.activeTurnId,
    hasActiveTurnChange: record !== null && "activeTurnId" in record,
  };
}

export class ThreadMessageFold {
  readonly #agentId: string;
  readonly #threadId: string;
  #latest: ConversationSnapshot | null = null;
  #latestSequence = 0;
  #retainedBytes = 0;

  constructor(agentId: string, threadId: string) {
    this.#agentId = agentId;
    this.#threadId = threadId;
  }

  get latest(): ConversationSnapshot | null {
    return this.#latest;
  }

  get latestSequence(): number {
    return this.#latestSequence;
  }

  get retainedBytes(): number {
    return this.#retainedBytes;
  }

  branchOf(event: ThreadEventMessages): ThreadEventBranch {
    if (event.snapshot) return "snapshot";
    if (this.#latest && event.streamedMessage) return "streamed";
    if (event.appendedMessage || event.importedMessage) return "message";
    if (event.changedMessages.length > 0 || event.removedMessageIds.length > 0 || event.hasActiveTurnChange) {
      return "changes";
    }
    return "none";
  }

  apply(sequence: number, event: ThreadEventMessages): ThreadEventBranch {
    const branch = this.branchOf(event);
    const { activeTurnId } = event;
    if (branch === "snapshot" && event.snapshot) {
      this.#latest = event.snapshot;
      this.#latestSequence = sequence;
      this.#retainedBytes = estimateMessagesBytes(event.snapshot.messages);
    } else if (branch === "streamed" && this.#latest && event.streamedMessage) {
      const latest = this.#latest;
      const streamedMessage = event.streamedMessage;
      const index = latest.messages.findIndex((message) => message.id === streamedMessage.id);
      const nextBytes = estimateMessageBytes(streamedMessage);
      if (index >= 0) {
        const previous = latest.messages[index];
        if (previous) this.#retainedBytes -= estimateMessageBytes(previous);
        latest.messages[index] = streamedMessage;
      } else {
        latest.messages.push(streamedMessage);
      }
      this.#retainedBytes += nextBytes;
      if (isString(activeTurnId) || activeTurnId === null) latest.activeTurnId = activeTurnId;
      this.#latestSequence = sequence;
    } else if (branch === "message") {
      const latest = this.#ensureLatest();
      const message = event.appendedMessage ?? event.importedMessage;
      if (!message) return branch;
      const index = latest.messages.findIndex((current) => current.id === message.id);
      const previousMessage = latest.messages[index];
      if (previousMessage && event.importedMessage) {
        const merged = mergeImportedMessage(previousMessage, message);
        this.#retainedBytes += estimateMessageBytes(merged) - estimateMessageBytes(previousMessage);
        latest.messages[index] = merged;
      } else if (index < 0) {
        latest.messages.push(message);
        this.#retainedBytes += estimateMessageBytes(message);
      }
      if (isString(activeTurnId) || activeTurnId === null) latest.activeTurnId = activeTurnId;
      this.#latestSequence = sequence;
    } else if (branch === "changes") {
      const latest = this.#ensureLatest();
      const removed = new Set(event.removedMessageIds);
      const changedById = new Map(event.changedMessages.map((message) => [message.id, message]));
      let retainedBytes = 0;
      const nextMessages: ConversationMessage[] = [];
      const shown = new Set<string>();
      for (const message of latest.messages) {
        if (removed.has(message.id)) continue;
        const changed = changedById.get(message.id);
        const next = changed ? mergeLiveMessage(message, changed) : message;
        nextMessages.push(next);
        shown.add(next.id);
        retainedBytes += estimateMessageBytes(next);
      }
      for (const message of event.changedMessages) {
        if (shown.has(message.id)) continue;
        nextMessages.push(message);
        shown.add(message.id);
        retainedBytes += estimateMessageBytes(message);
      }
      latest.messages = nextMessages;
      this.#retainedBytes = retainedBytes;
      if (isString(activeTurnId) || activeTurnId === null) latest.activeTurnId = activeTurnId;
      this.#latestSequence = sequence;
    }
    return branch;
  }

  #ensureLatest(): ConversationSnapshot {
    this.#latest ??= {
      agentId: this.#agentId,
      threadId: this.#threadId,
      activeTurnId: null,
      revision: 0,
      messages: [],
    };
    return this.#latest;
  }
}

export function conversationSnapshotValue(value: DynamicRecord | null): ConversationSnapshot | null {
  const agentId = value?.agentId ?? value?.botId;
  if (
    !value ||
    !isString(agentId) ||
    (!isString(value.threadId) && value.threadId !== null) ||
    (!isString(value.activeTurnId) && value.activeTurnId !== null) ||
    !isNumber(value.revision) ||
    !Array.isArray(value.messages)
  ) {
    return null;
  }
  const messages = value.messages.map(currentConversationMessage).filter((message) => message !== null);
  if (messages.length !== value.messages.length) return null;
  return {
    agentId,
    threadId: value.threadId,
    activeTurnId: value.activeTurnId,
    revision: value.revision,
    messages,
  };
}

function estimateMessageBytes(message: ConversationMessage): number {
  let bytes = 128 + message.text.length * 2;
  if (message.attachments) bytes += message.attachments.length * 256;
  if (message.subagents) {
    for (const subagent of message.subagents) {
      bytes += 128 + (subagent.title.length + (subagent.prompt?.length ?? 0) + (subagent.error?.length ?? 0)) * 2;
      for (const step of subagent.steps) bytes += 64 + step.text.length * 2;
    }
  }
  if (message.plan) {
    for (const step of message.plan.steps) bytes += 64 + step.text.length * 2;
  }
  if (message.uiBlock) bytes += 1024;
  if (message.questionPrompt) bytes += 512;
  return bytes;
}

function estimateMessagesBytes(messages: readonly ConversationMessage[]): number {
  let total = 0;
  for (const message of messages) total += estimateMessageBytes(message);
  return total;
}
