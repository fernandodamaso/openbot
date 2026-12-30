import { isDynamicRecord, isString } from "@openbot/contracts/runtime-values";
import { type NativeModule, requireOptionalNativeModule } from "expo";
import { File } from "expo-file-system";
import { supportLog, supportLogValue } from "@/features/support/model/support-log";
import {
  type AvatarFileAgent as AvatarAgent,
  agentAvatarFile,
  clearAvatarFolder,
  syncAvatarFolder,
} from "@/features/workspace/model/agent-avatar-file";
import { appGroupDirectory, appGroupFile, lockAppGroupFile } from "@/shared/lib/app-group";
import type { ShareTarget } from "./last-share-target";

export interface ShareExtensionDirectory {
  version: 1;
  apiUrl: string;
  userId: string;
  locked: boolean;
  servers: ShareExtensionServer[];
  agents: ShareExtensionAgent[];
  channels: ShareExtensionChannel[];
  lastTarget: ShareTarget | null;
  text: Record<string, string>;
  accent: string;
}

interface ShareExtensionServer {
  id: string;
  name: string;
  publicKey: string;
  hosted: boolean;
}

export interface ShareExtensionAgent {
  serverId: string;
  id: string;
  name: string;
  avatar?: string;
}

export interface ShareExtensionChannel {
  serverId: string;
  id: string;
  name: string;
}

declare class ShareExtensionModule extends NativeModule {
  setSession(value: string | null): Promise<void>;
  donate(target: { conversationId: string; agentName: string; avatarUri?: string }): Promise<void>;
  forget(conversationIds: string[] | null): Promise<void>;
}

const native = requireOptionalNativeModule<ShareExtensionModule>("OpenBotShareExtension");

const DIRECTORY_FILE = "share-extension.json";
const AVATAR_FOLDER = "share-extension-avatars";
const AVATAR_PIXELS = 108;

export function shareConversationId(serverId: string, agentId: string): string {
  return `${serverId}/${agentId}`;
}

export function shareAvatarName(agent: AvatarAgent): string {
  return agentAvatarFile(agent, AVATAR_PIXELS).name;
}

function decodeAgent(value: unknown): ShareExtensionAgent | null {
  if (!isDynamicRecord(value) || !isString(value.serverId) || !isString(value.id) || !isString(value.name)) return null;
  const agent: ShareExtensionAgent = { serverId: value.serverId, id: value.id, name: value.name };
  if (isString(value.avatar)) agent.avatar = value.avatar;
  return agent;
}

function decodeChannel(value: unknown): ShareExtensionChannel | null {
  if (!isDynamicRecord(value) || !isString(value.serverId) || !isString(value.id) || !isString(value.name)) return null;
  return { serverId: value.serverId, id: value.id, name: value.name };
}

export interface SavedShareTargets {
  agents: ShareExtensionAgent[];
  channels: ShareExtensionChannel[];
}

export async function readShareExtensionTargets(apiUrl: string, userId: string): Promise<SavedShareTargets | null> {
  try {
    const file = appGroupFile(DIRECTORY_FILE);
    if (!file?.exists) return null;
    const value = JSON.parse(await file.text());
    if (!isDynamicRecord(value) || value.apiUrl !== apiUrl || value.userId !== userId) return null;
    if (!Array.isArray(value.agents)) return null;
    return {
      agents: value.agents.flatMap((agent: unknown) => decodeAgent(agent) ?? []),
      channels: Array.isArray(value.channels)
        ? value.channels.flatMap((channel: unknown) => decodeChannel(channel) ?? [])
        : [],
    };
  } catch {
    return null;
  }
}

let writtenDirectory: string | null = null;
let queuedDirectory: string | null = null;
let directoryGeneration = 0;
let directoryWriteChain: Promise<void> = Promise.resolve();
let avatarUris = new Map<string, string>();

function updateShareExtensionAvatarUris(directory: ShareExtensionDirectory): void {
  const folder = appGroupDirectory(AVATAR_FOLDER);
  if (!folder) return;
  avatarUris = new Map(
    directory.agents.flatMap((agent) =>
      agent.avatar ? [[shareConversationId(agent.serverId, agent.id), new File(folder, agent.avatar).uri]] : [],
    ),
  );
}

export function syncShareExtensionAvatars(directory: ShareExtensionDirectory, avatars: readonly AvatarAgent[]): void {
  const folder = appGroupDirectory(AVATAR_FOLDER);
  if (!folder) return;
  const named = new Set(directory.agents.flatMap((agent) => agent.avatar ?? []));
  syncAvatarFolder(folder, named, avatars, AVATAR_PIXELS, "Share extension avatar");
  updateShareExtensionAvatarUris(directory);
}

export function writeShareExtensionDirectory(directory: ShareExtensionDirectory): Promise<void> {
  updateShareExtensionAvatarUris(directory);
  const text = JSON.stringify(directory);
  if (text === writtenDirectory && text === queuedDirectory) return Promise.resolve();
  const generation = directoryGeneration;
  queuedDirectory = text;
  const write = directoryWriteChain.then(async () => {
    if (generation !== directoryGeneration || text === writtenDirectory) return;
    try {
      const file = appGroupFile(DIRECTORY_FILE);
      if (!file) return;
      await file.write(text);
      if (generation === directoryGeneration) writtenDirectory = text;
    } catch (error) {
      if (queuedDirectory === text) queuedDirectory = null;
      supportLog.add("warn", "app", `Share extension data not saved: ${supportLogValue(error)}`);
    }
  });
  directoryWriteChain = write;
  return write;
}

let writtenSession: string | null = null;
let signedIn = false;

export function setShareExtensionSession(session: { apiUrl: string; userId: string; sessionToken: string }): void {
  signedIn = true;
  const value = JSON.stringify(session);
  if (!native || value === writtenSession) return;
  writtenSession = value;
  native.setSession(value).catch((error: unknown) => {
    if (writtenSession === value) writtenSession = null;
    supportLog.add("warn", "app", `Share extension session not saved: ${supportLogValue(error)}`);
  });
}

export function donateShareTarget(serverId: string, agentId: string, agentName: string): void {
  if (!signedIn) return;
  const conversationId = shareConversationId(serverId, agentId);
  const avatarUri = avatarUris.get(conversationId);
  void native?.donate({ conversationId, agentName, ...(avatarUri ? { avatarUri } : {}) }).catch(() => undefined);
}

export function forgetShareTargets(conversationIds: string[]): void {
  if (conversationIds.length > 0) void native?.forget(conversationIds).catch(() => undefined);
}

export function resetShareExtension(): void {
  signedIn = false;
  writtenSession = null;
  writtenDirectory = null;
  queuedDirectory = null;
  directoryGeneration += 1;
  const resetGeneration = directoryGeneration;
  avatarUris = new Map();
  try {
    const file = appGroupFile(DIRECTORY_FILE);
    if (file?.exists) file.delete();
    const folder = appGroupDirectory(AVATAR_FOLDER);
    if (folder) clearAvatarFolder(folder);
  } catch (error) {
    supportLog.add("warn", "app", `Share extension data not removed: ${supportLogValue(error)}`);
  }
  directoryWriteChain = directoryWriteChain.then(() => {
    if (resetGeneration !== directoryGeneration) return;
    try {
      const file = appGroupFile(DIRECTORY_FILE);
      if (file?.exists) file.delete();
    } catch {}
  });
  if (!native) return;
  native.setSession(null).catch((error: unknown) => {
    supportLog.add("warn", "app", `Share extension session not removed: ${supportLogValue(error)}`);
  });
  void native.forget(null).catch(() => undefined);
}

export function lockShareExtension(): void {
  writtenDirectory = null;
  queuedDirectory = null;
  directoryGeneration += 1;
  const lockGeneration = directoryGeneration;
  try {
    lockAppGroupFile(DIRECTORY_FILE);
  } catch (error) {
    supportLog.add("warn", "app", `Share extension data not locked: ${supportLogValue(error)}`);
  }
  directoryWriteChain = directoryWriteChain.then(() => {
    if (lockGeneration !== directoryGeneration) return;
    try {
      if (lockAppGroupFile(DIRECTORY_FILE)) writtenDirectory = null;
    } catch (error) {
      supportLog.add("warn", "app", `Share extension data not locked: ${supportLogValue(error)}`);
    }
  });
}
