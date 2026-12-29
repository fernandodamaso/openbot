import { Directory, Paths } from "expo-file-system";
import * as FileSystem from "expo-file-system/legacy";

const ROOT = "chat-media";
const RETIRED_FOLDERS = ["chat-videos"];
const MAX_BYTES = 512 * 1024 * 1024;
const TRIM_AFTER_WRITTEN_BYTES = 64 * 1024 * 1024;

const chatMediaSegment = (value: string) => value.replace(/[^\w.-]/gu, "_").replace(/^\.+/u, "_");

let opened = false;
let writtenSinceTrim = 0;
let trimScheduled = false;
let trimGeneration = 0;
let deleteAllGeneration = 0;
let retainedServers: Set<string> | null = null;
let workQueue: Promise<void> = Promise.resolve();
const usedFolders = new Set<string>();

const root = () => new Directory(Paths.cache, ROOT);
const folderKey = (uri: string) => uri.replace(/\/+$/u, "");
const childUri = (parentUri: string, name: string) => `${folderKey(parentUri)}/${encodeURIComponent(name)}`;

function enqueueWork(work: () => Promise<void>): void {
  workQueue = workQueue.then(work, work).catch(() => undefined);
}

function chatMediaFolder(): Directory {
  if (!opened) {
    opened = true;
    const retiredUris = RETIRED_FOLDERS.map((name) => new Directory(Paths.cache, name).uri);
    enqueueWork(async () => {
      for (const uri of retiredUris) await FileSystem.deleteAsync(uri, { idempotent: true }).catch(() => undefined);
    });
    scheduleTrim();
  }
  return root();
}

export function chatMediaAttachmentFolder(serverId: string, key: string): Directory {
  const segment = chatMediaSegment(serverId);
  retainedServers?.add(segment);
  const folder = new Directory(chatMediaFolder(), segment, chatMediaSegment(key));
  usedFolders.add(folderKey(folder.uri));
  return folder;
}

export function noteChatMediaWritten(bytes: number): void {
  writtenSinceTrim += Math.max(0, bytes);
  if (writtenSinceTrim >= TRIM_AFTER_WRITTEN_BYTES) scheduleTrim();
}

export function deleteServerChatMedia(serverId: string): void {
  trimGeneration += 1;
  const segment = chatMediaSegment(serverId);
  retainedServers?.delete(segment);
  const folder = new Directory(root(), segment);
  const prefix = `${folderKey(folder.uri)}/`;
  for (const key of usedFolders) if (key.startsWith(prefix)) usedFolders.delete(key);
  deleteQuietly(folder);
  const uri = folder.uri;
  enqueueWork(() => FileSystem.deleteAsync(uri, { idempotent: true }).catch(() => undefined));
}

export function retainChatMediaServers(serverIds: readonly string[]): void {
  retainedServers = new Set(serverIds.map(chatMediaSegment));
  const expectedDeleteAll = deleteAllGeneration;
  const rootUri = root().uri;
  enqueueWork(async () => {
    if (deleteAllGeneration !== expectedDeleteAll || retainedServers === null) return;
    let entries: string[];
    try {
      entries = await FileSystem.readDirectoryAsync(rootUri);
    } catch {
      return;
    }
    for (const name of entries) {
      if (deleteAllGeneration !== expectedDeleteAll || retainedServers === null) return;
      if (!retainedServers.has(name)) {
        await FileSystem.deleteAsync(childUri(rootUri, name), { idempotent: true }).catch(() => undefined);
      }
    }
  });
}

export function deleteChatMedia(): void {
  deleteAllGeneration += 1;
  trimGeneration += 1;
  retainedServers = null;
  usedFolders.clear();
  const folder = root();
  deleteQuietly(folder);
  const uri = folder.uri;
  enqueueWork(() => FileSystem.deleteAsync(uri, { idempotent: true }).catch(() => undefined));
}

function scheduleTrim(): void {
  if (trimScheduled) return;
  trimScheduled = true;
  const trim = () => {
    trimScheduled = false;
    writtenSinceTrim = 0;
    const expected = trimGeneration;
    enqueueWork(() => trimChatMedia(expected));
  };
  if (typeof requestIdleCallback === "function") requestIdleCallback(trim);
  else setTimeout(trim, 0);
}

interface SavedAttachment {
  uri: string;
  bytes: number;
  usedAt: number;
}

async function folderStats(uri: string, expected: number): Promise<{ bytes: number; usedAt: number }> {
  let bytes = 0;
  let usedAt = 0;
  if (trimGeneration !== expected) return { bytes, usedAt };
  let entries: string[];
  try {
    entries = await FileSystem.readDirectoryAsync(uri);
  } catch {
    return { bytes, usedAt };
  }
  for (const name of entries) {
    if (trimGeneration !== expected) return { bytes, usedAt };
    const nextUri = childUri(uri, name);
    try {
      const info = await FileSystem.getInfoAsync(nextUri);
      if (!info.exists) continue;
      if (info.isDirectory) {
        const nested = await folderStats(nextUri, expected);
        bytes += nested.bytes;
        if (nested.usedAt > usedAt) usedAt = nested.usedAt;
      } else {
        bytes += info.size ?? 0;
        const modified = info.modificationTime ?? 0;
        if (modified > usedAt) usedAt = modified;
      }
    } catch {}
  }
  return { bytes, usedAt };
}

async function savedAttachments(expected: number): Promise<SavedAttachment[]> {
  const rootUri = root().uri;
  if (trimGeneration !== expected) return [];
  let servers: string[];
  try {
    servers = await FileSystem.readDirectoryAsync(rootUri);
  } catch {
    return [];
  }
  const saved: SavedAttachment[] = [];
  for (const serverName of servers) {
    if (trimGeneration !== expected) return [];
    const serverUri = childUri(rootUri, serverName);
    let attachments: string[];
    try {
      attachments = await FileSystem.readDirectoryAsync(serverUri);
    } catch {
      continue;
    }
    for (const attachmentName of attachments) {
      if (trimGeneration !== expected) return [];
      const attachmentUri = childUri(serverUri, attachmentName);
      const stats = await folderStats(attachmentUri, expected);
      saved.push({ uri: attachmentUri, bytes: stats.bytes, usedAt: stats.usedAt });
    }
  }
  return saved;
}

async function trimChatMedia(expected: number): Promise<void> {
  try {
    const saved = (await savedAttachments(expected)).sort((left, right) => left.usedAt - right.usedAt);
    if (trimGeneration !== expected) return;
    let total = saved.reduce((sum, attachment) => sum + attachment.bytes, 0);
    for (const attachment of saved) {
      if (total <= MAX_BYTES || trimGeneration !== expected) return;
      if (usedFolders.has(folderKey(attachment.uri))) continue;
      await FileSystem.deleteAsync(attachment.uri, { idempotent: true }).catch(() => undefined);
      total -= attachment.bytes;
    }
  } catch {}
}

function deleteQuietly(entry: Directory): void {
  try {
    if (entry.exists) entry.delete();
  } catch {}
}
