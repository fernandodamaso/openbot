import { MANAGED_RUNTIME_PROVIDERS, type ManagedProviderId } from "./agent-providers";
import { type AttachmentSummary, isAttachmentSummary } from "./ipc-attachments";
import { isBoundedString, isIdentifier, isNullableBoundedString } from "./ipc-bounded-values";
import { decodeCount, decodeIdentifier, decodeRecord, invalid } from "./ipc-decoding";
import { isBoolean, isOneOf, isString } from "./runtime-values";

export const STORAGE_CAPABILITY = "storage-v1";

export const STORAGE_CATEGORIES = [
  "workspaces",
  "attachments",
  "generated",
  "chats",
  "downloads",
  "caches",
  "runtimes",
  "logs",
  "shared",
] as const;

export type StorageCategory = (typeof STORAGE_CATEGORIES)[number];

export const STORAGE_GROUPS = ["workspaces", "shared", "files", "chats", "downloads", "runtimes", "app"] as const;
export type StorageGroup = (typeof STORAGE_GROUPS)[number];

export const STORAGE_GROUP_OF: Record<StorageCategory, StorageGroup> = {
  workspaces: "workspaces",
  attachments: "files",
  generated: "files",
  chats: "chats",
  downloads: "downloads",
  caches: "app",
  runtimes: "runtimes",
  logs: "app",
  shared: "shared",
};

export function storageSharePercent(bytes: number, total: number): number {
  if (total <= 0 || bytes <= 0) return 0;
  const percent = (bytes / total) * 100;
  return percent < 1 ? Math.max(0.1, Math.round(percent * 10) / 10) : Math.round(percent);
}

export const CLEARABLE_STORAGE_CATEGORIES = ["caches", "logs"] as const;
export type ClearableStorageCategory = (typeof CLEARABLE_STORAGE_CATEGORIES)[number];

export const STORED_FILE_SOURCES = ["attachment", "generated", "workspace", "download"] as const;
export type StoredFileSource = (typeof STORED_FILE_SOURCES)[number];

export const STORED_FILE_STATUSES = ["available", "missing", "remote", "failed"] as const;
export type StoredFileStatus = (typeof STORED_FILE_STATUSES)[number];

export const STORAGE_SCOPES = ["host", "agent", "conversation", "channel"] as const;
export type StorageScope = (typeof STORAGE_SCOPES)[number];

export const STORAGE_LIMITS = {
  files: 2_000,
  conversations: 200,
  agents: 500,
  title: 255,
} as const;

export interface StorageBreakdown {
  category: StorageCategory;
  bytes: number;
  removable: boolean;
}

export interface AgentStorageRow {
  agentId: string;
  bytes: number;
  fileCount: number;
  conversationCount: number;
}

export interface ConversationStorageRow {
  id: string;
  title: string;
  agentId: string;
  bytes: number;
  fileCount: number;
  messageCount: number;
}

export interface StoredFileConversation {
  id: string;
  title: string;
}

export interface StoredFileWorkflowFolder {
  id: string;
  name: string;
}

export interface StoredFileWorkflow {
  id: string;
  name: string;
  folder: StoredFileWorkflowFolder | null;
}

export interface StoredFileRow extends AttachmentSummary {
  source: StoredFileSource;
  agentId: string | null;
  conversation: StoredFileConversation | null;
  messageId: string | null;
  createdAt: string;
  status: StoredFileStatus;
  deletable: boolean;
  workflow?: StoredFileWorkflow;
}

export interface StorageUsage {
  scope: StorageScope;
  agentId: string | null;
  conversationId: string | null;
  channelId?: string;
  scannedAt: string;
  freeBytes: number | null;
  breakdown: StorageBreakdown[];
  agents: AgentStorageRow[];
  conversations: ConversationStorageRow[];
  files: StoredFileRow[];
  truncated: boolean;
}

export interface StorageDisk {
  freeBytes: number | null;
  totalBytes: number | null;
  userBytes?: number | null;
}

export interface GetStorageUsageInput {
  scope: StorageScope;
  agentId?: string;
  conversationId?: string;
  channelId?: string;
  force?: boolean;
  filesOnly?: boolean;
}

export interface DeleteStoredFileInput {
  fileId: string;
}

export interface ClearStorageInput {
  category: ClearableStorageCategory;
}

export interface OpenStoredFileInput {
  fileId: string;
  action: "open" | "reveal" | "download" | "save";
  size?: number;
}

export interface RemovableRuntimes {
  bytes: number;
  providers: ManagedProviderId[];
}

export interface ProviderRuntimeDownload {
  bytes: number;
  versions: number;
}

export interface OpenStorageLocationInput {
  agentId: string;
}

function optionalIdentifier(value: unknown, label: string): string | undefined {
  return value === undefined ? undefined : decodeIdentifier(value, label);
}

function list<T>(value: unknown, maximum: number, decode: (item: unknown) => T, label: string): T[] {
  if (!Array.isArray(value) || value.length > maximum) invalid(label);
  return value.map(decode);
}

export function parseGetStorageUsageInput(value: unknown): GetStorageUsageInput {
  const input = decodeRecord(value, "storage request");
  if (!isOneOf(STORAGE_SCOPES, input.scope)) invalid("storage scope");
  if (input.force !== undefined && !isBoolean(input.force)) invalid("storage refresh flag");
  if (input.filesOnly !== undefined && !isBoolean(input.filesOnly)) invalid("storage files flag");
  const agentId = optionalIdentifier(input.agentId, "storage agent");
  const conversationId = optionalIdentifier(input.conversationId, "storage conversation");
  const channelId = optionalIdentifier(input.channelId, "storage channel");
  if (input.scope === "agent" && !agentId) invalid("storage agent");
  if (input.scope === "conversation" && !conversationId) invalid("storage conversation");
  if ((input.scope === "channel") !== (channelId !== undefined)) invalid("storage channel");
  return {
    scope: input.scope,
    ...(agentId === undefined ? {} : { agentId }),
    ...(conversationId === undefined ? {} : { conversationId }),
    ...(channelId === undefined ? {} : { channelId }),
    ...(input.force === undefined ? {} : { force: input.force }),
    ...(input.filesOnly === true ? { filesOnly: true } : {}),
  };
}

export function parseDeleteStoredFileInput(value: unknown): DeleteStoredFileInput {
  return { fileId: decodeIdentifier(decodeRecord(value, "file request").fileId, "file") };
}

export function parseClearStorageInput(value: unknown): ClearStorageInput {
  const input = decodeRecord(value, "clear request");
  if (!isOneOf(CLEARABLE_STORAGE_CATEGORIES, input.category)) invalid("storage category");
  return { category: input.category };
}

export function parseOpenStoredFileInput(value: unknown): OpenStoredFileInput {
  const input = decodeRecord(value, "file request");
  if (!isOneOf(["open", "reveal", "download", "save"] as const, input.action)) invalid("file action");
  return {
    fileId: decodeIdentifier(input.fileId, "file"),
    action: input.action,
    ...(input.size === undefined ? {} : { size: decodeCount(input.size, "file size") }),
  };
}

export function parseOpenStorageLocationInput(value: unknown): OpenStorageLocationInput {
  return { agentId: decodeIdentifier(decodeRecord(value, "location request").agentId, "agent") };
}

export function decodeRemovableRuntimes(value: unknown): RemovableRuntimes {
  const runtimes = decodeRecord(value, "removable runtimes");
  const providers = runtimes.providers ?? [];
  if (!Array.isArray(providers) || !providers.every((provider) => isOneOf(MANAGED_RUNTIME_PROVIDERS, provider)))
    invalid("removable runtimes");
  return { bytes: decodeCount(runtimes.bytes, "removable runtimes"), providers };
}

export function decodeGameEngineBytes(value: unknown): number {
  return decodeCount(value, "game engine size");
}

export function decodeProviderRuntimeDownload(value: unknown): ProviderRuntimeDownload {
  const download = decodeRecord(value, "provider runtime download");
  return {
    bytes: decodeCount(download.bytes, "provider runtime download"),
    versions: decodeCount(download.versions, "provider runtime download"),
  };
}

function decodeBreakdown(value: unknown): StorageBreakdown {
  const entry = decodeRecord(value, "storage category");
  if (!isOneOf(STORAGE_CATEGORIES, entry.category)) invalid("storage category");
  if (!isBoolean(entry.removable)) invalid("storage category");
  return { category: entry.category, bytes: decodeCount(entry.bytes, "storage size"), removable: entry.removable };
}

function decodeAgentRow(value: unknown): AgentStorageRow {
  const row = decodeRecord(value, "agent storage");
  return {
    agentId: decodeIdentifier(row.agentId, "agent storage"),
    bytes: decodeCount(row.bytes, "agent storage"),
    fileCount: decodeCount(row.fileCount, "agent storage"),
    conversationCount: decodeCount(row.conversationCount, "agent storage"),
  };
}

function title(value: unknown, label: string): string {
  if (!isBoundedString(value, STORAGE_LIMITS.title)) invalid(label);
  return value;
}

function decodeConversationRow(value: unknown): ConversationStorageRow {
  const row = decodeRecord(value, "chat storage");
  return {
    id: decodeIdentifier(row.id, "chat storage"),
    title: title(row.title, "chat storage"),
    agentId: decodeIdentifier(row.agentId, "chat storage"),
    bytes: decodeCount(row.bytes, "chat storage"),
    fileCount: decodeCount(row.fileCount, "chat storage"),
    messageCount: decodeCount(row.messageCount, "chat storage"),
  };
}

function decodeFileWorkflowFolder(value: unknown): StoredFileWorkflowFolder | null {
  if (value === null) return null;
  const folder = decodeRecord(value, "stored file workflow folder");
  return {
    id: decodeIdentifier(folder.id, "stored file workflow folder"),
    name: title(folder.name, "stored file workflow folder"),
  };
}

function decodeFileWorkflow(value: unknown): StoredFileWorkflow {
  const workflow = decodeRecord(value, "stored file workflow");
  return {
    id: decodeIdentifier(workflow.id, "stored file workflow"),
    name: title(workflow.name, "stored file workflow"),
    folder: decodeFileWorkflowFolder(workflow.folder),
  };
}

function decodeFileRow(value: unknown): StoredFileRow {
  const row = decodeRecord(value, "stored file");
  if (!isAttachmentSummary(row)) invalid("stored file");
  if (!isOneOf(STORED_FILE_SOURCES, row.source)) invalid("stored file source");
  if (!isOneOf(STORED_FILE_STATUSES, row.status)) invalid("stored file status");
  if (!isBoolean(row.deletable) || !isString(row.createdAt)) invalid("stored file");
  if (row.agentId !== null && !isIdentifier(row.agentId)) invalid("stored file agent");
  if (row.messageId !== null && !isIdentifier(row.messageId)) invalid("stored file message");
  let conversation: StoredFileConversation | null = null;
  if (row.conversation !== null) {
    const entry = decodeRecord(row.conversation, "stored file chat");
    conversation = {
      id: decodeIdentifier(entry.id, "stored file chat"),
      title: title(entry.title, "stored file chat"),
    };
  }
  return {
    id: row.id,
    name: row.name,
    size: row.size,
    kind: row.kind,
    mimeType: row.mimeType,
    previewKind: row.previewKind,
    previewUrl: row.previewUrl,
    source: row.source,
    agentId: row.agentId,
    conversation,
    messageId: row.messageId,
    createdAt: row.createdAt,
    status: row.status,
    deletable: row.deletable,
    ...(row.workflow === undefined ? {} : { workflow: decodeFileWorkflow(row.workflow) }),
  };
}

export function decodeStorageUsage(value: unknown): StorageUsage {
  const usage = decodeRecord(value, "storage usage");
  if (!isOneOf(STORAGE_SCOPES, usage.scope)) invalid("storage scope");
  if (!isNullableBoundedString(usage.agentId, 128) || !isNullableBoundedString(usage.conversationId, 128))
    invalid("storage scope");
  if (usage.channelId !== undefined && !isNullableBoundedString(usage.channelId, 128)) invalid("storage scope");
  if (!isString(usage.scannedAt) || !isBoolean(usage.truncated)) invalid("storage usage");
  return {
    scope: usage.scope,
    agentId: usage.agentId,
    conversationId: usage.conversationId,
    ...(isString(usage.channelId) ? { channelId: usage.channelId } : {}),
    scannedAt: usage.scannedAt,
    freeBytes: usage.freeBytes === null ? null : decodeCount(usage.freeBytes, "free space"),
    breakdown: list(usage.breakdown, STORAGE_CATEGORIES.length, decodeBreakdown, "storage breakdown"),
    agents: list(usage.agents, STORAGE_LIMITS.agents, decodeAgentRow, "agent storage"),
    conversations: list(usage.conversations, STORAGE_LIMITS.conversations, decodeConversationRow, "chat storage"),
    files: list(usage.files, STORAGE_LIMITS.files, decodeFileRow, "stored files"),
    truncated: usage.truncated,
  };
}

export function decodeOptionalStorageUsage(value: unknown): StorageUsage | null {
  return value === null ? null : decodeStorageUsage(value);
}

export function decodeStorageDisk(value: unknown): StorageDisk {
  const disk = decodeRecord(value, "disk space");
  return {
    freeBytes: disk.freeBytes === null ? null : decodeCount(disk.freeBytes, "free space"),
    totalBytes: disk.totalBytes === null ? null : decodeCount(disk.totalBytes, "disk size"),
    ...(disk.userBytes === undefined
      ? {}
      : { userBytes: disk.userBytes === null ? null : decodeCount(disk.userBytes, "user files") }),
  };
}

export function decodeChannelStorageUsage(value: unknown): StorageUsage {
  const usage = decodeRecord(value, "channel storage");
  if (!isIdentifier(usage.channelId)) invalid("storage channel");
  if (!isString(usage.scannedAt) || !isBoolean(usage.truncated)) invalid("storage usage");
  return {
    scope: "channel",
    agentId: null,
    conversationId: null,
    channelId: usage.channelId,
    scannedAt: usage.scannedAt,
    freeBytes: null,
    breakdown: [],
    agents: [],
    conversations: [],
    files: list(usage.files, STORAGE_LIMITS.files, decodeFileRow, "stored files"),
    truncated: usage.truncated,
  };
}

export function decodeOptionalStorageDisk(value: unknown): StorageDisk | null {
  return value === null ? null : decodeStorageDisk(value);
}

export function assertStorageUsageScope(result: StorageUsage, input: GetStorageUsageInput): StorageUsage {
  if (
    result.scope !== input.scope ||
    result.agentId !== (input.agentId ?? null) ||
    result.conversationId !== (input.conversationId ?? null) ||
    (result.channelId ?? null) !== (input.channelId ?? null)
  )
    throw new Error("Storage response does not match the request.");
  return result;
}
