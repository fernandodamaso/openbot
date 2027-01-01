import { MOBILE_ATTACHMENT_BYTES } from "@openbot/team-client/remote-peer";
import { Directory } from "expo-file-system";
import * as FileSystem from "expo-file-system/legacy";
import type { ChatAttachment } from "../components/use-chat-attachments";
import type { OutboxFile } from "./outbox";
import { storeAttachment } from "./outbox-files";

const kept = new WeakMap<ChatAttachment, OutboxFile>();
const copies = new WeakMap<ChatAttachment, Promise<OutboxFile | null>>();

function draftFilesFolder(): string {
  return `${FileSystem.documentDirectory}composer-drafts/files/`;
}

export function keptFileName(item: ChatAttachment): string | undefined {
  return kept.get(item)?.fileName;
}

export function keepDraftFile(item: ChatAttachment, onFailure: (error: unknown) => void): Promise<OutboxFile | null> {
  const saved = kept.get(item);
  if (saved) return Promise.resolve(saved);
  const running = copies.get(item);
  if (running) return running;
  const copy = storeAttachment(draftFilesFolder(), item).then(
    (file) => {
      kept.set(item, file);
      return file;
    },
    (error) => {
      copies.delete(item);
      onFailure(error);
      return null;
    },
  );
  copies.set(item, copy);
  return copy;
}

export async function restoreDraftFile(file: OutboxFile): Promise<ChatAttachment | null> {
  const { fileName, ...saved } = file;
  const uri = `${draftFilesFolder()}${fileName}`;
  const large = file.size > MOBILE_ATTACHMENT_BYTES;
  try {
    if (large && !(await FileSystem.getInfoAsync(uri)).exists) return null;
    const item: ChatAttachment = {
      ...saved,
      id: `mobile-draft-attachment-${fileName}`,
      uri,
      base64: large ? "" : await FileSystem.readAsStringAsync(uri, { encoding: FileSystem.EncodingType.Base64 }),
      ...(large ? { file: { ref: uri, size: file.size } } : {}),
    };
    kept.set(item, file);
    return item;
  } catch {
    return null;
  }
}

export function deleteDraftFiles(files: readonly OutboxFile[]): void {
  deleteQuietly(files.map(({ fileName }) => `${draftFilesFolder()}${fileName}`));
}

export function deleteUnnamedDraftFiles(files: readonly OutboxFile[]): void {
  const named = new Set(files.map(({ fileName }) => fileName));
  try {
    const folder = new Directory(draftFilesFolder());
    if (!folder.exists) return;
    deleteQuietly(folder.list().flatMap((entry) => (named.has(entry.name) ? [] : [entry.uri])));
  } catch {}
}

function deleteQuietly(uris: readonly string[]): void {
  for (const uri of uris) void FileSystem.deleteAsync(uri, { idempotent: true }).catch(() => undefined);
}
