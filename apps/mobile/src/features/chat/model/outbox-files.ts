import { RELEASED_MESSAGE_ATTACHMENTS } from "@openbot/contracts/team-protocol/message-attachments-v1";
import * as FileSystem from "expo-file-system/legacy";
import type { ChatAttachment } from "../components/use-chat-attachments";
import {
  type DecodedOutbox,
  decodePersistedOutbox,
  type OutboxFile,
  type OutboxMessage,
  type PersistedOutbox,
} from "./outbox";
import type { OutboxStorage } from "./outbox-store";
import { randomFileName } from "./random-file-name";

function outboxList(path: string) {
  const list = `${path}.json`;
  const next = `${path}.next.json`;

  async function read(file: string): Promise<DecodedOutbox | undefined> {
    if (!(await FileSystem.getInfoAsync(file)).exists) return undefined;
    const text = await FileSystem.readAsStringAsync(file);
    let value: unknown;
    try {
      value = JSON.parse(text);
    } catch {
      return file === list ? { messages: [], dropped: true } : undefined;
    }
    return decodePersistedOutbox(value);
  }

  return {
    load: async (): Promise<DecodedOutbox | null> => {
      const pending = await read(next);
      if (pending && !pending.dropped) return pending;
      return (await read(list)) ?? null;
    },
    save: async (outbox: PersistedOutbox) => {
      await FileSystem.writeAsStringAsync(next, JSON.stringify(outbox));
      await FileSystem.deleteAsync(list, { idempotent: true });
      await FileSystem.moveAsync({ from: next, to: list });
    },
    keepUnreadable: async () => {
      if (!(await FileSystem.getInfoAsync(list)).exists) return;
      await FileSystem.copyAsync({ from: list, to: `${path}.unreadable-${Date.now()}.json` });
    },
  };
}

export async function storeAttachment(directory: string, file: ChatAttachment): Promise<OutboxFile> {
  await FileSystem.makeDirectoryAsync(directory, { intermediates: true });
  const fileName = randomFileName(file.name, "bin");
  const target = `${directory}${fileName}`;
  try {
    if (file.file) await FileSystem.copyAsync({ from: file.file.ref, to: target });
    else await FileSystem.writeAsStringAsync(target, file.base64, { encoding: FileSystem.EncodingType.Base64 });
  } catch (error) {
    await FileSystem.deleteAsync(target, { idempotent: true }).catch(() => undefined);
    throw error;
  }
  return {
    id: file.id,
    name: file.name,
    mimeType: file.mimeType,
    size: file.size,
    fileName,
    ...(file.dimensions ? { dimensions: file.dimensions } : {}),
  };
}

export function createOutboxFiles(scope: string): OutboxStorage | null {
  if (!FileSystem.documentDirectory) return null;
  const root = `${FileSystem.documentDirectory}outbox/${encodeURIComponent(scope)}/`;
  const released = outboxList(`${root}messages`);
  const large = outboxList(`${root}messages-large`);
  const filesOf = (clientMessageId: string) => {
    if (!/^[a-zA-Z0-9_-]+$/u.test(clientMessageId)) throw new Error("Invalid outbox message id.");
    return `${root}files/${clientMessageId}/`;
  };

  return {
    load: async () => {
      const kept = [await released.load(), await large.load()].filter((outbox) => outbox !== null);
      if (kept.length === 0) return null;
      return {
        messages: kept.flatMap(({ messages }) => messages).sort((a, b) => a.createdAt.localeCompare(b.createdAt)),
        dropped: kept.some(({ dropped }) => dropped),
      };
    },
    save: async ({ version, messages }) => {
      await FileSystem.makeDirectoryAsync(root, { intermediates: true });
      const isLarge = ({ files }: OutboxMessage) => files.length > RELEASED_MESSAGE_ATTACHMENTS;
      await large.save({ version, messages: messages.filter(isLarge) });
      await released.save({ version, messages: messages.filter((message) => !isLarge(message)) });
    },
    keepUnreadable: async () => {
      await released.keepUnreadable();
      await large.keepUnreadable();
    },
    writeFiles: async (clientMessageId, files: readonly ChatAttachment[]) => {
      const stored: OutboxFile[] = [];
      for (const file of files) stored.push(await storeAttachment(filesOf(clientMessageId), file));
      return stored;
    },
    readFile: (clientMessageId, file) =>
      FileSystem.readAsStringAsync(`${filesOf(clientMessageId)}${file.fileName}`, {
        encoding: FileSystem.EncodingType.Base64,
      }),
    fileUri: (clientMessageId, file) => `${filesOf(clientMessageId)}${file.fileName}`,
    removeFiles: (clientMessageId) => FileSystem.deleteAsync(filesOf(clientMessageId), { idempotent: true }),
  };
}
