import { isAttachmentSummary } from "@openbot/contracts/ipc";
import { isDynamicRecord, isString } from "@openbot/contracts/runtime-values";
import { saveLocalStorageToDisk } from "../../../local-storage-save";
import type { ComposerDraft, ConversationTarget } from "../conversation-types";

const STORAGE_PREFIX = "openbot:pending-send:";

export interface SavedSend {
  inOtherWindow: boolean;
  accountId: string;
  clientMessageId: string;
  target: ConversationTarget;
  channel: boolean;
  draft: ComposerDraft;
  text: string;
  createdAt: string;
  approvedAt: string | null;
  firstAttemptAt: string | null;
  retrySafe: boolean;
  failed: boolean;
  voiceRecordingDraftId: string | null;
  spoken: boolean;
}

export type SavedSendRead = { entry: SavedSend } | "missing" | "unavailable";

export function writeSavedSend(send: SavedSend): boolean {
  try {
    const key = `${STORAGE_PREFIX}${send.clientMessageId}`;
    const serialized = JSON.stringify(send);
    if (window.localStorage.getItem(key) === serialized) return true;
    window.localStorage.setItem(key, serialized);
    saveLocalStorageToDisk();
    return true;
  } catch {
    return false;
  }
}

export function readSavedSend(clientMessageId: string): SavedSendRead {
  try {
    const value = window.localStorage.getItem(`${STORAGE_PREFIX}${clientMessageId}`);
    const entry = value === null ? null : decodeSavedSend(JSON.parse(value));
    return entry ? { entry } : "missing";
  } catch {
    return "unavailable";
  }
}

function removeSavedSendItem(clientMessageId: string): boolean {
  try {
    window.localStorage.removeItem(`${STORAGE_PREFIX}${clientMessageId}`);
    return true;
  } catch {
    return false;
  }
}

export function deleteSavedSend(clientMessageId: string): void {
  if (removeSavedSendItem(clientMessageId)) saveLocalStorageToDisk();
}

export function readSavedSends(): SavedSend[] {
  return savedSendIds()
    .flatMap((id) => {
      const saved = readSavedSend(id);
      return typeof saved === "object" ? [saved.entry] : [];
    })
    .sort((left, right) => left.createdAt.localeCompare(right.createdAt));
}

export function changedSavedSend(event: StorageEvent): SavedSend | null {
  if (!event.key?.startsWith(STORAGE_PREFIX) || event.newValue === null) return null;
  const saved = readSavedSend(event.key.slice(STORAGE_PREFIX.length));
  return typeof saved === "object" ? saved.entry : null;
}

export function deletedSavedSendId(event: StorageEvent): string | null {
  return event.key?.startsWith(STORAGE_PREFIX) && event.newValue === null
    ? event.key.slice(STORAGE_PREFIX.length)
    : null;
}

export function clearSavedSends(): void {
  let removed = false;
  for (const id of savedSendIds()) removed = removeSavedSendItem(id) || removed;
  if (removed) saveLocalStorageToDisk();
}

export function keepSavedSendsOf(accountIds: readonly string[]): void {
  if (accountIds.length === 0) {
    clearSavedSends();
    return;
  }
  let removed = false;
  for (const { accountId, clientMessageId } of readSavedSends())
    if (!accountIds.includes(accountId)) removed = removeSavedSendItem(clientMessageId) || removed;
  if (removed) saveLocalStorageToDisk();
}

export function deleteSavedSendsOf(ownerId: string): void {
  let removed = false;
  for (const { accountId, clientMessageId } of readSavedSends())
    if (accountId === ownerId) removed = removeSavedSendItem(clientMessageId) || removed;
  if (removed) saveLocalStorageToDisk();
}

function savedSendIds(): string[] {
  try {
    const storage = window.localStorage;
    return Array.from({ length: storage.length }, (_, index) => storage.key(index)).flatMap((key) =>
      key?.startsWith(STORAGE_PREFIX) ? [key.slice(STORAGE_PREFIX.length)] : [],
    );
  } catch {
    return [];
  }
}

function decodeSavedSend(value: unknown): SavedSend | null {
  if (!isDynamicRecord(value) || !isDynamicRecord(value.target) || !isDynamicRecord(value.draft)) return null;
  const { accountId, clientMessageId, text, createdAt, target, draft } = value;
  if (!isString(accountId) || !isString(clientMessageId) || !isString(text) || !isString(createdAt)) return null;
  if (!isString(target.agentId) || !isString(target.serverId) || !isString(draft.text)) return null;
  if (Number.isNaN(Date.parse(createdAt))) return null;
  return {
    inOtherWindow: value.inOtherWindow === true,
    accountId,
    clientMessageId,
    target: { agentId: target.agentId, serverId: target.serverId },
    channel: value.channel === true,
    draft: {
      text: draft.text,
      attachments: Array.isArray(draft.attachments) ? draft.attachments.filter(isAttachmentSummary) : [],
      replyToMessageId: isString(draft.replyToMessageId) ? draft.replyToMessageId : null,
    },
    text,
    createdAt,
    approvedAt: isString(value.approvedAt) ? value.approvedAt : null,
    firstAttemptAt: isString(value.firstAttemptAt) ? value.firstAttemptAt : null,
    retrySafe: value.retrySafe === true,
    failed: value.failed === true,
    voiceRecordingDraftId: isString(value.voiceRecordingDraftId) ? value.voiceRecordingDraftId : null,
    spoken: value.spoken === true,
  };
}
