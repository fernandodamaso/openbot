import { CUSTOM_WIDGET_EVENT_ITEM_TYPE_PREFIX } from "./custom-widgets";
import { NO_ANSWER_NOTICE_ITEM_TYPE } from "./ipc-conversation-events";
import type { ConversationMessage } from "./ipc-conversation-messages";

export function sortConversationMessages(messages: ConversationMessage[]): ConversationMessage[] {
  if (messages.length < 2) return messages;
  const originalIndexes = new Map<ConversationMessage, number>();
  const times = new Map<ConversationMessage, number>();
  const messageGroups = new Map<ConversationMessage, { startedAt: number; firstIndex: number }>();
  const groups = new Map<string, { startedAt: number; firstIndex: number }>();
  const joins = turnJoins(messages);
  const afterJoin = new Set<ConversationMessage>();

  for (let index = 0; index < messages.length; index += 1) {
    const message = messages[index];
    if (!message) continue;
    originalIndexes.set(message, index);
    const createdAt = messageTime(message);
    times.set(message, createdAt);
    const part = turnPart(joins, message, createdAt, index);
    if (part > 0) afterJoin.add(message);
    const groupKey = message.turnId ? `turn:${message.turnId}#${part}` : `message:${index}`;
    let group = groups.get(groupKey);
    if (group) {
      group.startedAt = Math.min(group.startedAt, createdAt);
      group.firstIndex = Math.min(group.firstIndex, index);
    } else {
      group = { startedAt: createdAt, firstIndex: index };
      groups.set(groupKey, group);
    }
    messageGroups.set(message, group);
  }
  const timeOf = (message: ConversationMessage): number => times.get(message) ?? messageTime(message);
  const questionTimes = turnQuestionTimes(messages, timeOf);
  const steeredAt = turnSteerTimes(messages, questionTimes, timeOf);
  const isSteered = (message: ConversationMessage) => {
    const steerAt = message.turnId ? steeredAt.get(message.turnId) : undefined;
    return afterJoin.has(message) || (steerAt !== undefined && timeOf(message) >= steerAt);
  };
  const rankOf = (message: ConversationMessage) => {
    const rank = turnMessageRank(message);
    const askedAt = message.turnId ? questionTimes.get(message.turnId) : undefined;
    const sentAfterQuestion =
      message.exchange?.direction === "outgoing" && askedAt !== undefined && timeOf(message) >= askedAt;
    return rank === 2 && sentAfterQuestion ? 3 : rank;
  };

  messages.sort((left, right) => {
    const leftGroup = messageGroups.get(left);
    const rightGroup = messageGroups.get(right);
    if (leftGroup && rightGroup && leftGroup !== rightGroup) {
      if (leftGroup.startedAt !== rightGroup.startedAt) return leftGroup.startedAt - rightGroup.startedAt;
      if (leftGroup.firstIndex !== rightGroup.firstIndex) return leftGroup.firstIndex - rightGroup.firstIndex;
    }

    const leftTime = timeOf(left);
    const rightTime = timeOf(right);
    if (left.turnId && left.turnId === right.turnId) {
      const leftSteered = isSteered(left);
      const rightSteered = isSteered(right);
      if (leftSteered !== rightSteered) return leftSteered ? 1 : -1;
      const rankDifference = leftSteered ? 0 : rankOf(left) - rankOf(right);
      if (rankDifference !== 0) return rankDifference;
    }
    const timeDifference = leftTime - rightTime;
    if (timeDifference !== 0) return timeDifference;
    return (originalIndexes.get(left) ?? 0) - (originalIndexes.get(right) ?? 0);
  });
  return messages;
}

interface TurnJoin {
  time: number;
  index: number;
}

function joinsTurn(message: ConversationMessage): boolean {
  return message.steered === true && turnMessageRank(message) === 0;
}

function turnJoins(messages: readonly ConversationMessage[]): Map<string, TurnJoin[]> {
  const joins = new Map<string, TurnJoin[]>();
  for (const [index, message] of messages.entries()) {
    if (!message.turnId || !joinsTurn(message)) continue;
    const join = { time: messageTime(message), index };
    const turn = joins.get(message.turnId);
    if (turn) turn.push(join);
    else joins.set(message.turnId, [join]);
  }
  return joins;
}

function turnPart(
  joins: ReadonlyMap<string, readonly TurnJoin[]>,
  message: ConversationMessage,
  time: number,
  index: number,
): number {
  const turn = message.turnId ? joins.get(message.turnId) : undefined;
  if (!turn) return 0;
  return turn.filter((join) => join.time < time || (join.time === time && join.index <= index)).length;
}

function turnQuestionTimes(
  messages: readonly ConversationMessage[],
  timeOf: (message: ConversationMessage) => number,
): Map<string, number> {
  const questionTimes = new Map<string, number>();
  for (const message of messages) {
    if (!message.turnId || !message.questionPrompt) continue;
    const time = timeOf(message);
    questionTimes.set(message.turnId, Math.min(questionTimes.get(message.turnId) ?? time, time));
  }
  return questionTimes;
}

function turnSteerTimes(
  messages: readonly ConversationMessage[],
  questionTimes: ReadonlyMap<string, number>,
  timeOf: (message: ConversationMessage) => number,
): Map<string, number> {
  const userTimes = new Map<string, number[]>();
  for (const message of messages) {
    if (!message.turnId || turnMessageRank(message) !== 0 || joinsTurn(message)) continue;
    const times = userTimes.get(message.turnId) ?? [];
    times.push(timeOf(message));
    userTimes.set(message.turnId, times);
  }
  const steeredAt = new Map<string, number>();
  for (const [turnId, times] of userTimes) {
    times.sort((left, right) => left - right);
    const askedAt = questionTimes.get(turnId);
    const afterQuestion = askedAt === undefined ? undefined : times.find((time) => time > askedAt);
    const steerAt = Math.min(times[1] ?? Number.POSITIVE_INFINITY, afterQuestion ?? Number.POSITIVE_INFINITY);
    if (Number.isFinite(steerAt)) steeredAt.set(turnId, steerAt);
  }
  return steeredAt;
}

function messageTime(message: ConversationMessage): number {
  const timestamp = Date.parse(message.createdAt);
  return Number.isFinite(timestamp) ? timestamp : Number.MAX_SAFE_INTEGER;
}

function turnMessageRank(message: ConversationMessage): 0 | 1 | 2 | 3 | 4 {
  if (message.exchange?.direction === "incoming" || message.author === "user") return 0;
  if (message.author === "system" && message.itemType === NO_ANSWER_NOTICE_ITEM_TYPE) return 4;
  if (message.author === "assistant" && (message.itemType === "commentary" || message.itemType === "plan")) return 1;
  if (message.exchange?.direction === "outgoing") return 2;
  if (message.author === "assistant") return 3;
  if (message.itemType?.startsWith(CUSTOM_WIDGET_EVENT_ITEM_TYPE_PREFIX)) return 3;
  return 2;
}
