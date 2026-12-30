import { AVATAR_STATE_SLOTS } from "@openbot/contracts/avatar-images";
import { customWidgetEvent } from "@openbot/contracts/custom-widgets";
import { feedbackRequest, feedbackSentIssue } from "@openbot/contracts/feedback";
import { googleAppsStopEvent } from "@openbot/contracts/google-apps-stop-events";
import { serverInstallEvent } from "@openbot/contracts/hosted-servers";
import type {
  ConversationMessage,
  ConversationSearchPage,
  QueueDeliveryStatus,
  RoutineRunStatus,
} from "@openbot/contracts/ipc";
import {
  AGENT_INSTRUCTIONS_CHANGE_ITEM_TYPE,
  AGENT_WELCOME_ITEM_TYPE,
  CHANNEL_RESUME_ITEM_TYPE,
  CONVERSATION_MEMORY_CHANGES_ITEM_TYPE,
  CONVERSATION_PLAN_ITEM_TYPE,
  CONVERSATION_SUBAGENTS_ITEM_TYPE,
  dashboardPageEvent,
  hostedSiteConversationEvent,
  isChannelChangeMarker,
  isContextResetMarker,
  isNoAnswerNotice,
  isPlanContinuationMarker,
  isPlanStoppedNotice,
  isTurnFailureNotice,
  isVaultChangeMarker,
  marketplaceSuggestionEvent,
  mcpSignInEvent,
  modelSwitchReason,
  parseConversationPlanText,
  replacedConversationPlans,
  routineCardMessageId,
  routineConversationEvent,
  routinePausedNotice,
  routineRunConversationEvent,
  settingLinkEvent,
  signInFailureProvider,
  skillConversationEvent,
  skillSuggestionEvent,
  usageReadingEvent,
} from "@openbot/contracts/ipc";
import type { AppFormat, TranslatedLocale } from "@openbot/i18n";
import { readFeedbackCardText } from "@openbot/i18n/feedback-card";
import { cleanAgentMessageText } from "@openbot/team-client/agent-message-text";
import { isNextStepContinuationNotice } from "@openbot/team-client/conversation-visibility";
import { meetWorkNote } from "@openbot/team-client/meet-transcript";
import type {
  AgentDeliveryMarkerStatus,
  AgentMessage,
  AgentMessagePlan,
  AgentProfile,
  ChatActionMarkerModel,
  ComposerThreadMessageMatch,
} from "@openbot/ui/data";
import { formatChatTimestamp } from "@openbot/ui/features/conversation/chat-timestamp";
import type { TaskListItem } from "@openbot/ui/features/conversation/TaskList";
import { currentText } from "@openbot/ui/text";
import { $PROXY } from "solid-js";
import { messagePromptRequestKey, promptRequestKey } from "./features/conversation/conversation-keys";
import { isRoutineEventItem } from "./features/conversation/conversation-read-state";

function conversationMessageBody(message: ConversationMessage): string {
  if (feedbackRequest(message)) return currentText().sourceText(message.text);
  return message.author === "user" ? message.text : cleanAgentMessageText(message.text);
}

const THREAD_MESSAGE_SEARCH_PAGES = 3;
const THREAD_MESSAGE_SEARCH_THREADS = 10;

export async function collectThreadMessageMatches(
  readPage: (cursor: string | undefined) => Promise<ConversationSearchPage>,
): Promise<ComposerThreadMessageMatch[]> {
  const matches: ComposerThreadMessageMatch[] = [];
  const threads = new Set<string>();
  let cursor: string | undefined;
  for (let page = 0; page < THREAD_MESSAGE_SEARCH_PAGES; page += 1) {
    const result = await readPage(cursor);
    for (const { taskId, message } of result.results) {
      if (!taskId || isNextStepContinuationNotice(message)) continue;
      threads.add(taskId);
      matches.push({ threadId: taskId, body: conversationMessageBody(message) });
    }
    if (!result.nextCursor || threads.size >= THREAD_MESSAGE_SEARCH_THREADS) break;
    cursor = result.nextCursor;
  }
  return matches;
}

export function findPromptMessage(
  messages: readonly (ConversationMessage | AgentMessage)[] | undefined,
  prompt: { turnId: string; requestId: string | number },
) {
  const key = promptRequestKey(prompt.turnId, prompt.requestId);
  return messages?.findLast((item) => messagePromptRequestKey(item) === key);
}

const EMPTY_REACTIONS: NonNullable<AgentMessage["reactions"]> = [];
const PROJECTED_MESSAGE_CACHE_LIMIT = 500;

interface CachedProjectedMessage {
  source: ConversationMessage;
  locale: TranslatedLocale;
  format: AppFormat;
  dayKey: number;
  projected: AgentMessage;
}

const projectedMessageCache = new Map<string, CachedProjectedMessage>();

function currentDayKey(): number {
  const now = new Date();
  return now.getFullYear() * 10_000 + now.getMonth() * 100 + now.getDate();
}

function conversationMessagesEqual(left: ConversationMessage, right: ConversationMessage): boolean {
  if (left === right) return true;
  return (
    left.id === right.id &&
    left.turnId === right.turnId &&
    left.turnStartedAt === right.turnStartedAt &&
    left.author === right.author &&
    left.text === right.text &&
    left.createdAt === right.createdAt &&
    left.status === right.status &&
    left.itemType === right.itemType &&
    left.source === right.source &&
    left.senderAgentId === right.senderAgentId &&
    left.replyToMessageId === right.replyToMessageId &&
    left.steered === right.steered &&
    left.reaction === right.reaction &&
    (left.senderMember === right.senderMember ||
      (left.senderMember?.id === right.senderMember?.id && left.senderMember?.name === right.senderMember?.name)) &&
    (left.delivery === right.delivery ||
      (left.delivery?.id === right.delivery?.id &&
        left.delivery?.status === right.delivery?.status &&
        left.delivery?.position === right.delivery?.position)) &&
    sameJson(left.attachments, right.attachments) &&
    sameJson(left.voiceRecording, right.voiceRecording) &&
    sameJson(left.imageGeneration, right.imageGeneration) &&
    sameJson(left.videoGeneration, right.videoGeneration) &&
    sameJson(left.exchange, right.exchange) &&
    sameJson(left.reactions, right.reactions) &&
    sameJson(left.routine, right.routine) &&
    sameJson(left.questionPrompt, right.questionPrompt) &&
    sameJson(left.plan, right.plan) &&
    sameJson(left.subagents, right.subagents) &&
    sameJson(left.memoryChanges, right.memoryChanges) &&
    sameJson(left.instructionsChange, right.instructionsChange) &&
    sameJson(left.skillSuggestion, right.skillSuggestion) &&
    sameJson(left.uiBlock, right.uiBlock) &&
    sameJson(left.nearPayment, right.nearPayment) &&
    sameJson(left.trace, right.trace)
  );
}

export function toAgentMessage(message: ConversationMessage, ownerAgentId?: string): AgentMessage {
  const text = currentText();
  const locale = text.locale();
  const { format } = text.resolve();
  const cacheable = message.status !== "streaming" && !($PROXY in message);
  const dayKey = cacheable ? currentDayKey() : 0;
  const cacheKey = cacheable ? `${ownerAgentId ?? ""}\0${message.id}` : "";
  if (cacheable) {
    const cached = projectedMessageCache.get(cacheKey);
    if (
      cached &&
      cached.locale === locale &&
      cached.format === format &&
      cached.dayKey === dayKey &&
      conversationMessagesEqual(cached.source, message)
    ) {
      projectedMessageCache.delete(cacheKey);
      projectedMessageCache.set(cacheKey, cached);
      return cached.projected;
    }
  }
  const exchangeSenderId = message.senderAgentId ?? message.exchange?.senderAgentId;
  const routineEvent = routineConversationEvent(message);
  const routineRunEvent = routineRunConversationEvent(message);
  const hostedSiteEvent = hostedSiteConversationEvent(message);
  const actionMarker = chatActionMarker(message, ownerAgentId, routineEvent, routineRunEvent, hostedSiteEvent);
  const plan = messagePlan(message);
  const subagents = message.itemType === CONVERSATION_SUBAGENTS_ITEM_TYPE ? message.subagents : undefined;
  const memoryChanges = message.author === "system" && message.itemType === CONVERSATION_MEMORY_CHANGES_ITEM_TYPE;
  const senderMember = message.author === "user" ? message.senderMember : undefined;
  const body = conversationMessageBody(message);
  const meetingRequest = meetWorkNote(message);
  const status =
    message.exchange || message.routine
      ? undefined
      : message.status === "failed"
        ? "Failed"
        : message.status === "interrupted"
          ? "Stopped"
          : undefined;
  const projected: AgentMessage = {
    id: message.id,
    ...(message.turnId === undefined ? {} : { turnId: message.turnId }),
    ...(message.turnStartedAt === undefined ? {} : { turnStartedAt: message.turnStartedAt }),
    author: message.author === "user" ? "you" : "agent",
    body: meetingRequest?.speaker ? meetingRequest.text : body,
    ...(meetingRequest?.speaker ? { meetSpeaker: text.sourceText(meetingRequest.speaker) } : {}),
    time: formatMessageTime(message.createdAt),
    createdAt: message.createdAt,
    streaming: message.status === "streaming",
    ...(message.itemType === undefined ? {} : { itemType: message.itemType }),
    kind: message.questionPrompt
      ? "question"
      : message.nearPayment
        ? "near-payment"
        : actionMarker
          ? "action-marker"
          : plan
            ? "plan"
            : subagents?.length
              ? "subagents"
              : memoryChanges
                ? "memory-changes"
                : "text",
    ...(exchangeSenderId === undefined ? {} : { senderAgentId: exchangeSenderId }),
    ...(senderMember === undefined ? {} : { senderMember }),
    ...(message.replyToMessageId === undefined ? {} : { replyToMessageId: message.replyToMessageId }),
    ...(message.steered ? { steered: true as const } : {}),
    ...(message.attachments === undefined ? {} : { attachments: message.attachments }),
    ...(message.voiceRecording === undefined ? {} : { voiceRecording: message.voiceRecording }),
    ...(message.imageGeneration === undefined ? {} : { imageGeneration: message.imageGeneration }),
    ...(message.videoGeneration === undefined ? {} : { videoGeneration: message.videoGeneration }),
    ...(message.questionPrompt === undefined ? {} : { questionPrompt: message.questionPrompt }),
    ...(message.uiBlock === undefined ? {} : { uiBlock: message.uiBlock }),
    ...(message.nearPayment ? { nearPayment: message.nearPayment } : {}),
    ...(message.exchange === undefined ? {} : { exchange: message.exchange }),
    ...(message.reaction === undefined ? {} : { reaction: message.reaction }),
    reactions:
      message.reactions ??
      (message.reaction ? [{ emoji: message.reaction, actor: { kind: "user" as const } }] : EMPTY_REACTIONS),
    ...(message.routine === undefined ? {} : { routine: message.routine }),
    ...(actionMarker ? { actionMarker } : {}),
    ...(plan ? { plan } : {}),
    ...(subagents?.length ? { subagents } : {}),
    ...(memoryChanges && message.memoryChanges ? { memoryChanges: message.memoryChanges } : {}),
    ...(message.trace === undefined ? {} : { trace: message.trace }),
    ...(status === undefined ? {} : { status }),
  };
  if (cacheable) {
    projectedMessageCache.delete(cacheKey);
    projectedMessageCache.set(cacheKey, { source: message, locale, format, dayKey, projected });
    while (projectedMessageCache.size > PROJECTED_MESSAGE_CACHE_LIMIT) {
      const oldest = projectedMessageCache.keys().next().value;
      if (oldest === undefined) break;
      projectedMessageCache.delete(oldest);
    }
  }
  return projected;
}

function messagePlan(message: ConversationMessage): AgentMessagePlan | null {
  if (message.author !== "assistant" || message.itemType !== CONVERSATION_PLAN_ITEM_TYPE) return null;
  const plan = message.plan ?? parseConversationPlanText(message.text);
  if (!plan?.steps.length) return null;
  return { ...plan, stopped: message.status === "interrupted" || message.status === "failed" };
}

export function planItems(plan: AgentMessagePlan, streaming: boolean): TaskListItem[] {
  return plan.steps.map((step) => {
    const state =
      step.status === "completed" ? "done" : step.status === "inProgress" && streaming ? "active" : "pending";
    return { id: step.id, label: state === "active" ? (step.activeText ?? step.text) : step.text, state };
  });
}

const PLAN_TITLE_LIMIT = 80;

export function replacedPlanIds(messages: readonly AgentMessage[]): ReadonlySet<string> {
  return replacedConversationPlans(
    messages.map((message) => ({
      id: message.id,
      turnId: message.turnId,
      agent:
        message.author === "agent" && !message.exchange && !message.actionMarker && message.kind !== "memory-changes"
          ? (message.senderAgentId ?? "")
          : null,
      plan: message.kind === "plan",
    })),
  );
}

export function planTitle(plan: AgentMessagePlan, replaced: boolean): string {
  const { t } = currentText();
  if (plan.stopped && !replaced && plan.steps.some((step) => step.status !== "completed"))
    return t("chat.taskList.stopped");
  if (plan.explanation && plan.explanation.length <= PLAN_TITLE_LIMIT) return plan.explanation;
  return t("chat.taskList.title");
}

export function isHiddenConversationMessage(message: ConversationMessage): boolean {
  if ((message.delivery?.status === "queued" || message.delivery?.status === "cancelled") && !message.routine) {
    return true;
  }
  if (message.itemType === AGENT_WELCOME_ITEM_TYPE || message.itemType === CHANNEL_RESUME_ITEM_TYPE) return true;
  return isNextStepContinuationNotice(message);
}

export function isCommentaryConversationMessage(message: ConversationMessage): boolean {
  return message.author === "assistant" && message.itemType === "commentary";
}

export function toThinkingAgentMessage(
  key: string,
  messages: readonly ConversationMessage[],
  commentaryRow?: (message: ConversationMessage, index: number) => AgentMessage,
): AgentMessage {
  const first = messages[0];
  if (!first) {
    return {
      id: `thinking:${key}`,
      author: "agent",
      body: "",
      time: "",
      createdAt: "",
      streaming: false,
      itemType: "commentary",
      kind: "thinking",
      items: [],
      itemIds: [],
      itemCreatedAt: [],
      itemStreaming: [],
    };
  }
  const items: string[] = [];
  const itemIds: string[] = [];
  const itemCreatedAt: string[] = [];
  const itemStreaming: boolean[] = [];
  let streaming = false;
  let trace = first.trace;
  let firstTime: string | undefined;
  for (let index = 0; index < messages.length; index += 1) {
    const message = messages[index];
    if (!message) continue;
    const commentary = commentaryRow?.(message, index);
    if (index === 0) firstTime = commentary?.time;
    items.push(commentary?.body ?? cleanAgentMessageText(message.text));
    itemIds.push(message.id);
    itemCreatedAt.push(message.createdAt);
    const itemIsStreaming = message.status === "streaming";
    itemStreaming.push(itemIsStreaming);
    streaming = streaming || itemIsStreaming;
    if (message.trace) trace = message.trace;
  }
  return {
    id: `thinking:${key}`,
    ...(first.turnId === undefined ? {} : { turnId: first.turnId }),
    author: "agent",
    body: "",
    time: firstTime ?? formatMessageTime(first.createdAt),
    createdAt: first.createdAt,
    streaming,
    itemType: "commentary",
    kind: "thinking",
    items,
    itemIds,
    itemCreatedAt,
    itemStreaming,
    ...(trace === undefined ? {} : { trace }),
  };
}

export function toAgentMessages(
  messages: readonly ConversationMessage[],
  ownerAgentId?: string,
  convert: (message: ConversationMessage, index: number) => AgentMessage = (message) =>
    toAgentMessage(message, ownerAgentId),
  commentaryRow?: (message: ConversationMessage, index: number) => AgentMessage,
): AgentMessage[] {
  const result: AgentMessage[] = [];
  const thinkingByTurn = new Map<string, AgentMessage>();
  for (const [index, message] of messages.entries()) {
    if (isHiddenConversationMessage(message)) continue;
    if (!isCommentaryConversationMessage(message)) {
      result.push(convert(message, index));
      continue;
    }

    const key = message.turnId ?? message.id;
    const existing = thinkingByTurn.get(key);
    const commentary = commentaryRow?.(message, index);
    const text = commentary?.body ?? cleanAgentMessageText(message.text);
    if (existing) {
      if (!existing.items) existing.items = [];
      if (!existing.itemIds) existing.itemIds = [];
      if (!existing.itemCreatedAt) existing.itemCreatedAt = [];
      if (!existing.itemStreaming) existing.itemStreaming = [];
      existing.items.push(text);
      existing.itemIds.push(message.id);
      existing.itemCreatedAt.push(message.createdAt);
      existing.itemStreaming.push(message.status === "streaming");
      existing.streaming = existing.streaming || message.status === "streaming";
      if (message.trace) existing.trace = message.trace;
      continue;
    }

    const thinking = toThinkingAgentMessage(key, [message], commentary ? () => commentary : undefined);
    thinkingByTurn.set(key, thinking);
    result.push(thinking);
  }
  return result;
}

export function agentProfilesEqual(left: AgentProfile, right: AgentProfile): boolean {
  return (
    left.id === right.id &&
    left.setupGuide === right.setupGuide &&
    left.name === right.name &&
    left.title === right.title &&
    left.description === right.description &&
    left.notifications === right.notifications &&
    left.provider === right.provider &&
    left.model === right.model &&
    left.reasoningEffort === right.reasoningEffort &&
    left.providerAccountId === right.providerAccountId &&
    JSON.stringify(left.backupModels) === JSON.stringify(right.backupModels) &&
    (left.additionalFolders ?? []).join("\n") === (right.additionalFolders ?? []).join("\n") &&
    (left.excludedFolders ?? []).join("\n") === (right.excludedFolders ?? []).join("\n") &&
    JSON.stringify(left.usageLimitReturn) === JSON.stringify(right.usageLimitReturn) &&
    sameJson(left.pendingRuntime, right.pendingRuntime) &&
    left.access === right.access &&
    left.computerUse === right.computerUse &&
    left.allowAutomation === right.allowAutomation &&
    left.automationLevel === right.automationLevel &&
    left.allowNewChat === right.allowNewChat &&
    left.quickAcknowledgement === right.quickAcknowledgement &&
    left.autoContinue === right.autoContinue &&
    left.compactChatsAt === right.compactChatsAt &&
    left.memory === right.memory &&
    left.fastMode === right.fastMode &&
    left.ultrafast === right.ultrafast &&
    left.ownBrowserSession === right.ownBrowserSession &&
    left.browserProfileId === right.browserProfileId &&
    left.busyMessageMode === right.busyMessageMode &&
    left.taskLimit === right.taskLimit &&
    left.threadId === right.threadId &&
    left.avatarSeed === right.avatarSeed &&
    left.avatarHue === right.avatarHue &&
    (left.avatarColor ?? null) === (right.avatarColor ?? null) &&
    left.chatColor === right.chatColor &&
    left.liveVoice === right.liveVoice &&
    left.spokenVoice === right.spokenVoice &&
    left.avatarUrl === right.avatarUrl &&
    avatarStateUrlsEqual(left.avatarStateUrls, right.avatarStateUrls) &&
    (left.avatarFrame ?? "circle") === (right.avatarFrame ?? "circle") &&
    marketplaceSourcesEqual(left.marketplaceSource, right.marketplaceSource) &&
    left.updatedAt === right.updatedAt &&
    left.time === right.time &&
    left.preview === right.preview
  );
}

function avatarStateUrlsEqual(left: AgentProfile["avatarStateUrls"], right: AgentProfile["avatarStateUrls"]): boolean {
  return AVATAR_STATE_SLOTS.every((slot) => left?.[slot] === right?.[slot]);
}

function marketplaceSourcesEqual(
  left: AgentProfile["marketplaceSource"],
  right: AgentProfile["marketplaceSource"],
): boolean {
  if (!left || !right) return left === right;
  return (
    left.listingId === right.listingId &&
    left.versionId === right.versionId &&
    left.version === right.version &&
    stringArraysEqual(left.skillIds, right.skillIds) &&
    stringArraysEqual(left.routineIds, right.routineIds)
  );
}

function stringArraysEqual(left: string[], right: string[]): boolean {
  return left.length === right.length && left.every((value, index) => value === right[index]);
}

function primitiveArraysEqual<T extends string | boolean | number | undefined>(
  left: readonly T[] | undefined,
  right: readonly T[] | undefined,
): boolean {
  if (left === right) return true;
  if (!left || !right || left.length !== right.length) return false;
  for (let index = 0; index < left.length; index += 1) {
    if (left[index] !== right[index]) return false;
  }
  return true;
}

export function agentMessagesEqual(left: AgentMessage, right: AgentMessage): boolean {
  if (left === right) return true;
  return (
    left.id === right.id &&
    left.turnId === right.turnId &&
    left.turnStartedAt === right.turnStartedAt &&
    left.author === right.author &&
    left.body === right.body &&
    left.time === right.time &&
    left.createdAt === right.createdAt &&
    left.kind === right.kind &&
    left.streaming === right.streaming &&
    left.itemType === right.itemType &&
    left.status === right.status &&
    left.senderAgentId === right.senderAgentId &&
    left.senderMember?.id === right.senderMember?.id &&
    left.senderMember?.name === right.senderMember?.name &&
    left.replyToMessageId === right.replyToMessageId &&
    left.steered === right.steered &&
    left.reaction === right.reaction &&
    sameJson(left.reactions, right.reactions) &&
    sameJson(left.attachments, right.attachments) &&
    sameJson(left.questionPrompt, right.questionPrompt) &&
    sameJson(left.exchange, right.exchange) &&
    sameJson(left.routine, right.routine) &&
    sameJson(left.actionMarker, right.actionMarker) &&
    primitiveArraysEqual(left.items, right.items) &&
    primitiveArraysEqual(left.itemIds, right.itemIds) &&
    primitiveArraysEqual(left.itemStreaming, right.itemStreaming) &&
    primitiveArraysEqual(left.itemCreatedAt, right.itemCreatedAt) &&
    sameJson(left.plan, right.plan) &&
    sameJson(left.subagents, right.subagents) &&
    sameJson(left.voiceRecording, right.voiceRecording) &&
    sameJson(left.imageGeneration, right.imageGeneration) &&
    sameJson(left.videoGeneration, right.videoGeneration) &&
    sameJson(left.uiBlock, right.uiBlock) &&
    sameJson(left.nearPayment, right.nearPayment) &&
    sameJson(left.memoryChanges, right.memoryChanges) &&
    sameJson(left.trace, right.trace)
  );
}

function sameJson(left: unknown, right: unknown): boolean {
  if (left === right) return true;
  if (left === undefined || right === undefined || left === null || right === null) return false;
  if (hasOwnJson(left) || hasOwnJson(right)) return JSON.stringify(left) === JSON.stringify(right);
  if (Array.isArray(left) || Array.isArray(right)) {
    if (!Array.isArray(left) || !Array.isArray(right)) return false;
    if (left.length !== right.length) return false;
    if (left.length === 0) return true;
    if (left.some(hasOwnJson) || right.some(hasOwnJson)) return JSON.stringify(left) === JSON.stringify(right);
    return left.every((item, index) => sameJsonArrayItem(item, right[index]));
  }
  if (isJsonObject(left) || isJsonObject(right)) {
    if (!isJsonObject(left) || !isJsonObject(right)) return false;
    const leftEntries = Object.entries(left).filter(([, value]) => !leftOutOfJson(value));
    const rightEntries = Object.entries(right).filter(([, value]) => !leftOutOfJson(value));
    const ownJson = ([, value]: [string, unknown]) => hasOwnJson(value);
    if (leftEntries.some(ownJson) || rightEntries.some(ownJson)) return JSON.stringify(left) === JSON.stringify(right);
    return (
      leftEntries.length === rightEntries.length &&
      leftEntries.every(([key, value], index) => {
        const other = rightEntries[index];
        return other !== undefined && other[0] === key && sameJson(value, other[1]);
      })
    );
  }
  return jsonScalar(left) === jsonScalar(right);
}

function hasOwnJson(value: unknown): boolean {
  if (typeof value === "bigint") return true;
  if (typeof value !== "object" || value === null) return false;
  if ("toJSON" in value) return true;
  const prototype = Object.getPrototypeOf(value);
  return prototype !== Object.prototype && prototype !== Array.prototype && prototype !== null;
}

function isJsonObject(value: unknown): value is object {
  return typeof value === "object" && value !== null;
}

function leftOutOfJson(value: unknown): boolean {
  return typeof value === "undefined" || typeof value === "function" || typeof value === "symbol";
}

function sameJsonArrayItem(left: unknown, right: unknown): boolean {
  return sameJson(leftOutOfJson(left) ? null : left, leftOutOfJson(right) ? null : right);
}

function jsonScalar(value: unknown): string | number | boolean | null | undefined {
  if (typeof value === "string" || typeof value === "boolean") return value;
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  return value === null ? null : undefined;
}

function chatActionMarker(
  message: ConversationMessage,
  ownerAgentId: string | undefined,
  routineEvent: ReturnType<typeof routineConversationEvent>,
  routineRunEvent: ReturnType<typeof routineRunConversationEvent>,
  hostedSiteEvent: ReturnType<typeof hostedSiteConversationEvent>,
): ChatActionMarkerModel | null {
  if (message.exchange) {
    const targetDeliveries = message.exchange.deliveries.map((delivery) => ({
      agentId: delivery.recipientAgentId,
      status: delivery.status,
    }));
    const status =
      message.exchange.direction === "incoming"
        ? deliveryStatus(message.delivery?.status ?? targetDeliveries[0]?.status)
        : aggregateDeliveryStatus(targetDeliveries.map((delivery) => delivery.status));
    return {
      kind: "agent-message",
      direction: message.exchange.direction,
      sourceAgentId: message.exchange.senderAgentId,
      targetDeliveries,
      status,
      timestamp: message.createdAt,
      messageId: message.exchange.messageId,
      replyToMessageId: message.exchange.replyToMessageId,
      expectsReply: message.exchange.expectsReply !== false,
      ...(message.exchange.senderTaskId === undefined ? {} : { senderTaskId: message.exchange.senderTaskId }),
      ...(message.exchange.recipientThread === undefined ? {} : { recipientThread: message.exchange.recipientThread }),
    };
  }
  if (isContextResetMarker(message)) return { kind: "context-reset", timestamp: message.createdAt };
  const switchReason = modelSwitchReason(message);
  if (switchReason)
    return { kind: "model-switch", reason: switchReason, text: message.text, timestamp: message.createdAt };
  if (isChannelChangeMarker(message))
    return { kind: "channel-change", text: message.text, timestamp: message.createdAt };
  if (isVaultChangeMarker(message)) return { kind: "vault-change", text: message.text, timestamp: message.createdAt };
  if (isPlanContinuationMarker(message))
    return {
      kind: "plan-continuation",
      text: message.text,
      stopped: isPlanStoppedNotice(message),
      timestamp: message.createdAt,
    };
  if (isNoAnswerNotice(message) || isTurnFailureNotice(message))
    return { kind: "no-answer", text: message.text, timestamp: message.createdAt };
  const pausedRoutine = routinePausedNotice(message);
  if (pausedRoutine)
    return { kind: "routine-paused", ...pausedRoutine, text: message.text, timestamp: message.createdAt };
  const signInProvider = signInFailureProvider(message);
  if (signInProvider)
    return { kind: "sign-in-failure", provider: signInProvider, text: message.text, timestamp: message.createdAt };
  if (message.author === "system" && message.itemType === AGENT_INSTRUCTIONS_CHANGE_ITEM_TYPE)
    return {
      kind: "instructions-change",
      agentId: ownerAgentId ?? null,
      change: message.instructionsChange ?? null,
      text: message.text,
      timestamp: message.createdAt,
    };
  const skillEvent = skillConversationEvent(message);
  if (skillEvent) return { ...skillEvent, kind: "skill-lifecycle", timestamp: message.createdAt };
  const suggestion = marketplaceSuggestionEvent(message);
  if (suggestion) return { kind: "marketplace-suggestion", appId: suggestion.appId, timestamp: message.createdAt };
  const settingLink = settingLinkEvent(message);
  if (settingLink) return { kind: "setting-link", settingId: settingLink.settingId, timestamp: message.createdAt };
  const usageReading = usageReadingEvent(message);
  if (usageReading) return { kind: "usage-reading", usage: usageReading, timestamp: message.createdAt };
  const googleAppsStop = googleAppsStopEvent(message);
  if (googleAppsStop) return { kind: "google-apps-stop", ...googleAppsStop, timestamp: message.createdAt };
  const customWidget = customWidgetEvent(message);
  if (customWidget)
    return { kind: "custom-widget", action: customWidget.action, name: message.text, timestamp: message.createdAt };
  const dashboardPage = dashboardPageEvent(message);
  if (dashboardPage)
    return { kind: "dashboard-page", ...dashboardPage, title: message.text, timestamp: message.createdAt };
  const skillSuggestion = skillSuggestionEvent(message);
  if (skillSuggestion) return { ...skillSuggestion, kind: "skill-suggestion", timestamp: message.createdAt };
  const signIn = mcpSignInEvent(message);
  if (signIn) return { kind: "mcp-sign-in", mcpServerId: signIn.mcpServerId, timestamp: message.createdAt };
  const install = serverInstallEvent(message);
  if (install) return { kind: "server-install", ...install, timestamp: message.createdAt };
  const issue = feedbackSentIssue(message);
  if (issue)
    return {
      kind: "feedback-sent",
      messageId: message.id,
      ...issue,
      ...readFeedbackCardText(message.text),
      timestamp: message.createdAt,
    };
  if (routineEvent) {
    return {
      kind: "routine-lifecycle",
      action: routineEvent.action,
      sourceAgentId: ownerAgentId ?? null,
      routineId: routineEvent.routineId,
      routineName: routineEvent.routineName,
      status: "completed",
      timestamp: message.createdAt,
    };
  }
  if (routineRunEvent) {
    return {
      kind: "routine-run",
      sourceAgentId: ownerAgentId ?? null,
      card: message.id === routineCardMessageId(routineRunEvent.runId),
      routineId: routineRunEvent.routineId,
      runId: routineRunEvent.runId,
      routineName: routineRunEvent.routineName,
      status: routineRunEvent.status,
      timestamp: message.createdAt,
    };
  }
  if (message.routine) {
    return {
      kind: "routine-run",
      sourceAgentId: ownerAgentId ?? null,
      card: message.id === routineCardMessageId(message.routine.runId),
      routineId: message.routine.routineId,
      runId: message.routine.runId,
      routineName: message.routine.name,
      status: routineDeliveryStatus(message.delivery?.status),
      timestamp: message.createdAt,
    };
  }
  if (hostedSiteEvent) {
    return {
      kind: "hosted-site",
      sourceAgentId: ownerAgentId ?? null,
      action: hostedSiteEvent.action,
      status: hostedSiteEvent.status,
      operationId: hostedSiteEvent.operationId,
      siteId: hostedSiteEvent.siteId,
      title: hostedSiteEvent.title,
      hostname: hostedSiteEvent.hostname,
      url: hostedSiteEvent.url,
      timestamp: message.createdAt,
    };
  }
  if (isRoutineEventItem(message)) {
    return { kind: "unavailable", label: currentText().t("app.action.unavailable"), timestamp: message.createdAt };
  }
  return null;
}

function aggregateDeliveryStatus(statuses: QueueDeliveryStatus[]): AgentDeliveryMarkerStatus {
  if (statuses.length === 0) return "unavailable";
  const normalized = statuses.map(deliveryStatus);
  if (normalized.every((status) => status === "queued")) return "queued";
  if (normalized.some((status) => status === "in-progress")) return "in-progress";
  if (normalized.every((status) => status === "completed")) return "completed";
  if (normalized.every((status) => status === "failed")) return "failed";
  if (normalized.every((status) => status === "interrupted")) return "interrupted";
  if (normalized.every((status) => status === "cancelled")) return "cancelled";
  if (normalized.every((status) => ["completed", "failed", "interrupted", "cancelled"].includes(status))) {
    return "partial";
  }
  return "in-progress";
}

function routineDeliveryStatus(status: QueueDeliveryStatus | undefined): RoutineRunStatus {
  if (status === "starting" || status === "running") return "running";
  if (status === "completed") return "succeeded";
  return status ?? "queued";
}

function deliveryStatus(status: QueueDeliveryStatus | undefined): Exclude<AgentDeliveryMarkerStatus, "partial"> {
  if (!status) return "unavailable";
  if (status === "starting" || status === "running") return "in-progress";
  return status;
}

export function retainThinkingMessages(
  previous: AgentMessage[],
  next: AgentMessage[],
  activeTurnId: string | null,
): AgentMessage[] {
  const result = [...next];
  const nextIds = new Set(result.map((message) => message.id));
  for (const thinking of previous) {
    if (thinking.kind !== "thinking" || nextIds.has(thinking.id) || !thinking.turnId) continue;
    if (thinking.turnId !== activeTurnId) continue;
    const sameTurnIndexes = result.flatMap((message, index) => (message.turnId === thinking.turnId ? [index] : []));
    if (sameTurnIndexes.length === 0) continue;
    const finalAnswerIndex = result.findIndex(
      (message) => message.turnId === thinking.turnId && message.author === "agent" && message.kind !== "thinking",
    );
    const insertionIndex = finalAnswerIndex >= 0 ? finalAnswerIndex : (sameTurnIndexes.at(-1) ?? result.length - 1) + 1;
    result.splice(insertionIndex, 0, {
      ...thinking,
      streaming: false,
      ...(thinking.itemStreaming ? { itemStreaming: thinking.itemStreaming.map(() => false) } : {}),
    });
    nextIds.add(thinking.id);
  }
  return result;
}

export function withoutAgent<T>(values: Record<string, T>, agentId: string): Record<string, T> {
  if (!Object.hasOwn(values, agentId)) return values;
  const next = { ...values };
  delete next[agentId];
  return next;
}

export function formatMessageTime(value: string): string {
  const date = new Date(value);
  const { t, format } = currentText();
  if (Number.isNaN(date.getTime())) return t("chat.day.now");
  return formatChatTimestamp(date, format);
}
