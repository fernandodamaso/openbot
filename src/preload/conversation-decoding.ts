import {
  type AgentApproval,
  type ArchivedAgentTaskIds,
  type AttachmentDownloadProgress,
  type AttachmentImportProgress,
  type ConversationFileSearchPage,
  type ConversationMessage,
  type ConversationPage,
  type ConversationReadState,
  type ConversationSearchPage,
  type FilePreview,
  isAgentApproval,
  isAgentTask,
  isAgentTaskPage,
  isAgentTaskReadState,
  isAgentTasksSnapshot,
  isAgentTaskWindow,
  isAgentWaitsSnapshot,
  isArchivedAgentTaskIds,
  isArchivedAgentTasksPage,
  isAttachmentSummary,
  isConversationMessage,
  isConversationReadState,
  isConversationSnapshot,
  isConversationWithReadState,
  isFilePreviewKind,
  isFilePreviewPageUrl,
  isPinnedMessagesSnapshot,
  isQueuedMessageReceipt,
  isQueueSnapshot,
  isRemoteFileMediaUrl,
  WITHDRAW_FEEDBACK_STATUSES,
  type WithdrawFeedbackResult,
} from "@openbot/contracts/ipc";
import {
  decodeRecord,
  guardedDecoder,
  guardedListDecoder,
  nullableString,
  optionalHistoryExtent,
  requiredBoolean,
  requiredNumber,
  requiredString,
} from "@openbot/contracts/ipc-decoding";
import { isDynamicRecord, isNumber, isOneOf, isString } from "@openbot/contracts/runtime-values";
import {
  type AgentActiveQueues,
  decodeAgentActiveQueues,
} from "@openbot/contracts/team-protocol/agent-active-queues-v1";

export function decodeAttachmentDownloadProgress(value: unknown): AttachmentDownloadProgress {
  const progress = decodeRecord(value, "attachment download progress");
  return {
    serverId: requiredString(progress, "serverId"),
    attachmentId: requiredString(progress, "attachmentId"),
    received: requiredNumber(progress, "received"),
    total: requiredNumber(progress, "total"),
  };
}

export function decodeAttachmentImportProgress(value: unknown): AttachmentImportProgress {
  const progress = decodeRecord(value, "attachment import progress");
  return {
    serverId: requiredString(progress, "serverId"),
    requestId: requiredString(progress, "requestId"),
    sent: requiredNumber(progress, "sent"),
    total: requiredNumber(progress, "total"),
  };
}

export function decodeOptionalFilePreviewPageUrl(value: unknown): string | null {
  if (value === null) return null;
  if (!isFilePreviewPageUrl(value)) throw new Error("Invalid file preview page URL response.");
  return value;
}

export function decodeFilePreview(value: unknown): FilePreview {
  const preview = decodeRecord(value, "file preview");
  if (
    !isString(preview.name) ||
    !isNumber(preview.size) ||
    !isString(preview.mimeType) ||
    !isFilePreviewKind(preview.previewKind)
  ) {
    throw new Error("Invalid file preview response.");
  }
  const { bytes, pageUrl, mediaUrl } = preview;
  if (!(bytes instanceof Uint8Array) && bytes !== null) throw new Error("Invalid file preview response.");
  const result: FilePreview = {
    name: preview.name,
    size: preview.size,
    mimeType: preview.mimeType,
    previewKind: preview.previewKind,
    bytes,
  };
  if (mediaUrl !== undefined) {
    if (!isRemoteFileMediaUrl(mediaUrl)) throw new Error("Invalid file preview response.");
    result.mediaUrl = mediaUrl;
  }
  if (pageUrl === undefined) return result;
  if (!isFilePreviewPageUrl(pageUrl)) throw new Error("Invalid file preview response.");
  return { ...result, pageUrl };
}

export const decodeConversation = guardedDecoder(isConversationWithReadState, "conversation response");

export function decodeConversationPageFromMain(value: unknown): ConversationPage {
  if (!isDynamicRecord(value) || !isString(value.agentId) || !Array.isArray(value.messages)) {
    throw new Error("Invalid conversation page response.");
  }
  const pageInfo = decodeRecord(value.pageInfo, "conversation page info");
  return {
    agentId: value.agentId,
    threadId: nullableString(value, "threadId"),
    activeTurnId: nullableString(value, "activeTurnId"),
    revision: requiredNumber(value, "revision"),
    messages: decodeConversationMessages(value.messages),
    references: decodeConversationReferencesFromMain(value.references),
    pageInfo: {
      hasOlder: requiredBoolean(pageInfo, "hasOlder"),
      olderCursor: nullableString(pageInfo, "olderCursor"),
      ...optionalHistoryExtent(pageInfo),
    },
    ...(value.readState === undefined ? {} : { readState: decodeReadState(value.readState) }),
  };
}

export function decodeConversationFileSearchPage(value: unknown): ConversationFileSearchPage {
  const item = decodeRecord(value, "conversation file search page");
  if (!Array.isArray(item.results)) throw new Error("Invalid conversation file search results.");
  return {
    results: item.results.map((value) => {
      const result = decodeRecord(value, "conversation file search result");
      if (!isAttachmentSummary(result.attachment)) throw new Error("Invalid conversation file search attachment.");
      return {
        agentId: requiredString(result, "agentId"),
        messageId: requiredString(result, "messageId"),
        createdAt: requiredString(result, "createdAt"),
        attachment: result.attachment,
      };
    }),
    nextCursor: nullableString(item, "nextCursor"),
  };
}

export function decodeConversationSearchPageFromMain(value: unknown): ConversationSearchPage {
  const item = decodeRecord(value, "conversation search page");
  if (!Array.isArray(item.results)) throw new Error("Invalid conversation search results.");
  return {
    results: item.results.map((value) => {
      const result = decodeRecord(value, "conversation search result");
      if (!isConversationMessage(result.message)) throw new Error("Invalid conversation search message.");
      return {
        agentId: requiredString(result, "agentId"),
        message: result.message,
        ...(result.taskId === undefined ? {} : { taskId: requiredString(result, "taskId") }),
      };
    }),
    total: requiredNumber(item, "total"),
    nextCursor: nullableString(item, "nextCursor"),
  };
}

const decodeConversationMessages = guardedListDecoder(isConversationMessage, "conversation messages");

function decodeConversationReferencesFromMain(value: unknown): Record<string, ConversationMessage> {
  const references = decodeRecord(value, "conversation references");
  const decoded: Record<string, ConversationMessage> = {};
  for (const [messageId, message] of Object.entries(references)) {
    if (!isConversationMessage(message)) throw new Error("Invalid conversation reference.");
    decoded[messageId] = message;
  }
  return decoded;
}

export const decodeReadState = guardedDecoder(isConversationReadState, "conversation read state");

export function decodeWithdrawFeedbackResult(value: unknown): WithdrawFeedbackResult {
  const result = decodeRecord(value, "feedback withdraw result");
  if (!isOneOf(WITHDRAW_FEEDBACK_STATUSES, result.status)) throw new Error("Invalid feedback withdraw result.");
  return { status: result.status };
}

export function decodeReadStates(value: unknown): Record<string, ConversationReadState> {
  const item = decodeRecord(value, "conversation reads");
  return Object.fromEntries(Object.entries(item).map(([agentId, state]) => [agentId, decodeReadState(state)]));
}

export const decodeAttachments = guardedListDecoder(isAttachmentSummary, "attachment response");
export const decodeAttachment = guardedDecoder(isAttachmentSummary, "attachment response");
export const decodeReceipt = guardedDecoder(isQueuedMessageReceipt, "queued message response");
export const decodeWaits = guardedDecoder(isAgentWaitsSnapshot, "open waits response");
export const decodePinnedMessages = guardedDecoder(isPinnedMessagesSnapshot, "pinned messages response");
export const decodeAgentTaskReadState = guardedDecoder(isAgentTaskReadState, "thread read state");
export const decodeAgentTaskReadStates = guardedListDecoder(isAgentTaskReadState, "thread read states");
export const decodeAgentTasks = guardedDecoder(isAgentTasksSnapshot, "task list response");

export function decodeArchivedAgentTaskIds(value: unknown): ArchivedAgentTaskIds {
  if (!isArchivedAgentTaskIds(value)) throw new Error("OpenBot returned an invalid thread archive response.");
  return value;
}

export const decodeArchivedAgentTasks = guardedDecoder(isArchivedAgentTasksPage, "archived thread list response");
export const decodeAgentTask = guardedDecoder(isAgentTask, "task response");
export const decodeTaskConversation = guardedDecoder(isConversationSnapshot, "task conversation response");
export const decodeTaskPage = guardedDecoder(isAgentTaskPage, "task page response");
export const decodeTaskWindow = guardedDecoder(isAgentTaskWindow, "task part response");

export function decodeActiveQueues(value: unknown): AgentActiveQueues | null {
  return value === null ? null : decodeAgentActiveQueues(value);
}

export const decodeQueue = guardedDecoder(isQueueSnapshot, "queue response");

export function decodePendingApproval(value: unknown): AgentApproval | null {
  if (value !== null && !isAgentApproval(value)) {
    throw new Error("Invalid pending approval response.");
  }
  return value;
}
