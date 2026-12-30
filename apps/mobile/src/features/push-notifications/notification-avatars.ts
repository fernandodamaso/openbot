import { isDynamicRecord, isString } from "@openbot/contracts/runtime-values";
import { Directory, File, Paths } from "expo-file-system";
import { Platform } from "react-native";
import { supportLog, supportLogValue } from "@/features/support/model/support-log";
import {
  type AvatarFileAgent,
  agentAvatarFile,
  clearAvatarFolder,
  syncAvatarFolder,
} from "@/features/workspace/model/agent-avatar-file";

const INDEX_FILE = "notification-avatars.json";
const AVATAR_FOLDER = "notification-avatars";
const AVATAR_PIXELS = 192;

export interface NotificationAvatar {
  serverId: string;
  id: string;
  avatar: string;
}

export const notificationAvatarsSupported = Platform.OS === "android";

export function notificationAvatarName(agent: AvatarFileAgent): string {
  return agentAvatarFile(agent, AVATAR_PIXELS).name;
}

function decodeAvatar(value: unknown): NotificationAvatar | null {
  if (!isDynamicRecord(value) || !isString(value.serverId) || !isString(value.id) || !isString(value.avatar)) {
    return null;
  }
  return { serverId: value.serverId, id: value.id, avatar: value.avatar };
}

export async function readNotificationAvatars(): Promise<NotificationAvatar[]> {
  if (!notificationAvatarsSupported) return [];
  try {
    const file = new File(Paths.document, INDEX_FILE);
    if (!file.exists) return [];
    const value = JSON.parse(await file.text());
    if (!isDynamicRecord(value) || value.version !== 1 || !Array.isArray(value.agents)) return [];
    return value.agents.flatMap((agent: unknown) => decodeAvatar(agent) ?? []);
  } catch {
    return [];
  }
}

let writtenIndex: string | null = null;
let queuedIndex: string | null = null;
let writeGeneration = 0;
let writeChain: Promise<void> = Promise.resolve();

export function syncNotificationAvatarFiles(
  index: readonly NotificationAvatar[],
  agents: readonly AvatarFileAgent[],
): void {
  if (!notificationAvatarsSupported) return;
  try {
    const named = new Set(index.map((agent) => agent.avatar));
    syncAvatarFolder(new Directory(Paths.document, AVATAR_FOLDER), named, agents, AVATAR_PIXELS, "Notification avatar");
  } catch (error) {
    supportLog.add("warn", "app", `Notification avatars not saved: ${supportLogValue(error)}`);
  }
}

export function writeNotificationAvatars(index: readonly NotificationAvatar[]): Promise<void> {
  const text = JSON.stringify({ version: 1, agents: index });
  if (!notificationAvatarsSupported || (text === writtenIndex && text === queuedIndex)) return Promise.resolve();
  const generation = writeGeneration;
  queuedIndex = text;
  const write = writeChain.then(async () => {
    if (generation !== writeGeneration || text === writtenIndex) return;
    try {
      await new File(Paths.document, INDEX_FILE).write(text);
      if (generation === writeGeneration) writtenIndex = text;
    } catch (error) {
      if (queuedIndex === text) queuedIndex = null;
      supportLog.add("warn", "app", `Notification avatars not saved: ${supportLogValue(error)}`);
    }
  });
  writeChain = write;
  return write;
}

export function resetNotificationAvatars(): void {
  writtenIndex = null;
  queuedIndex = null;
  writeGeneration += 1;
  const resetGeneration = writeGeneration;
  if (!notificationAvatarsSupported) return;
  try {
    const file = new File(Paths.document, INDEX_FILE);
    if (file.exists) file.delete();
    clearAvatarFolder(new Directory(Paths.document, AVATAR_FOLDER));
  } catch (error) {
    supportLog.add("warn", "app", `Notification avatars not removed: ${supportLogValue(error)}`);
  }
  writeChain = writeChain.then(() => {
    if (resetGeneration !== writeGeneration) return;
    try {
      const file = new File(Paths.document, INDEX_FILE);
      if (file.exists) file.delete();
    } catch {}
  });
}
