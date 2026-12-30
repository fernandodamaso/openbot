import { isDynamicRecord, isString } from "@openbot/contracts/runtime-values";
import { supportLog, supportLogValue } from "@/features/support/model/support-log";
import { appGroupFile, lockAppGroupFile } from "@/shared/lib/app-group";

export interface ShortcutDirectory {
  version: 2;
  apiUrl: string;
  userId: string;
  locked: boolean;
  agent: ShortcutDirectoryAgent | null;
  agents: ShortcutDirectoryAgent[];
  text: Record<string, string>;
  accent: string;
  voiceReady?: boolean;
}

export interface ShortcutDirectoryAgent {
  serverId: string;
  id: string;
  name: string;
  server: string;
  avatar?: string;
}

const DIRECTORY_FILE = "shortcuts.json";

function decodeAgent(value: unknown): ShortcutDirectoryAgent | null {
  if (!isDynamicRecord(value)) return null;
  const { serverId, id, name, server, avatar } = value;
  if (!isString(serverId) || !isString(id) || !isString(name) || !isString(server)) return null;
  return { serverId, id, name, server, ...(isString(avatar) ? { avatar } : {}) };
}

export type SavedShortcutDirectory = Pick<ShortcutDirectory, "agent" | "agents" | "voiceReady">;

export async function readShortcutDirectory(apiUrl: string, userId: string): Promise<SavedShortcutDirectory | null> {
  try {
    const file = appGroupFile(DIRECTORY_FILE);
    if (!file?.exists) return null;
    const value = JSON.parse(await file.text());
    if (!isDynamicRecord(value) || value.apiUrl !== apiUrl || value.userId !== userId) return null;
    if (!Array.isArray(value.agents)) return null;
    return {
      agent: decodeAgent(value.agent),
      agents: value.agents.flatMap((agent: unknown) => decodeAgent(agent) ?? []),
      ...(typeof value.voiceReady === "boolean" ? { voiceReady: value.voiceReady } : {}),
    };
  } catch {
    return null;
  }
}

let written: string | null = null;
let queued: string | null = null;
let writeGeneration = 0;
let writeChain: Promise<void> = Promise.resolve();

export function writeShortcutDirectory(directory: ShortcutDirectory): Promise<void> {
  const text = JSON.stringify(directory);
  if (text === written && text === queued) return Promise.resolve();
  const generation = writeGeneration;
  queued = text;
  const write = writeChain.then(async () => {
    if (generation !== writeGeneration || text === written) return;
    try {
      const file = appGroupFile(DIRECTORY_FILE);
      if (!file) return;
      await file.write(text);
      if (generation === writeGeneration) written = text;
    } catch (error) {
      if (queued === text) queued = null;
      supportLog.add("warn", "app", `Shortcut data not saved: ${supportLogValue(error)}`);
    }
  });
  writeChain = write;
  return write;
}

export function lockShortcutDirectory(): void {
  written = null;
  queued = null;
  writeGeneration += 1;
  const lockGeneration = writeGeneration;
  try {
    lockAppGroupFile(DIRECTORY_FILE);
  } catch (error) {
    supportLog.add("warn", "app", `Shortcut data not locked: ${supportLogValue(error)}`);
  }
  writeChain = writeChain.then(() => {
    if (lockGeneration !== writeGeneration) return;
    try {
      if (lockAppGroupFile(DIRECTORY_FILE)) written = null;
    } catch (error) {
      supportLog.add("warn", "app", `Shortcut data not locked: ${supportLogValue(error)}`);
    }
  });
}

export function resetShortcutDirectory(): void {
  written = null;
  queued = null;
  writeGeneration += 1;
  const resetGeneration = writeGeneration;
  try {
    const file = appGroupFile(DIRECTORY_FILE);
    if (file?.exists) file.delete();
  } catch (error) {
    supportLog.add("warn", "app", `Shortcut data not removed: ${supportLogValue(error)}`);
  }
  writeChain = writeChain.then(() => {
    if (resetGeneration !== writeGeneration) return;
    try {
      const file = appGroupFile(DIRECTORY_FILE);
      if (file?.exists) file.delete();
    } catch {}
  });
}
