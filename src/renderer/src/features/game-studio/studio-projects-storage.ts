import { z } from "zod";
import { readStored, writeStored } from "../../stored-value";

const LIST_HIDDEN_KEY = "openbot:studio-list-hidden:v1";
const openTabs = z.array(z.string().min(1).nullable());

export function studioSelectionKey(serverId: string | undefined, accountId: string | undefined) {
  return serverId ? `openbot:studio-project:v1:${JSON.stringify([accountId, serverId])}` : undefined;
}

export function readStudioSelection(key: string | undefined) {
  return (key && readStored(key)) || null;
}

export function writeStudioSelection(key: string, projectId: string | null) {
  writeStored(key, projectId);
}

export function studioTabsKey(serverId: string | undefined, accountId: string | undefined) {
  return serverId ? `openbot:studio-open-tabs:v1:${JSON.stringify([accountId, serverId])}` : undefined;
}

export function readStudioTabs(key: string | undefined, projectId: string | null) {
  const tabs = new Set(key ? savedTabs(key) : []);
  if (projectId) tabs.add(projectId);
  return [...tabs];
}

function savedTabs(key: string) {
  try {
    return openTabs.safeParse(JSON.parse(readStored(key) ?? "[]")).data ?? [];
  } catch {
    return [];
  }
}

export function writeStudioTabs(key: string, tabs: readonly (string | null)[]) {
  writeStored(key, tabs.length ? JSON.stringify(tabs) : null);
}

export function readStudioListHidden() {
  return readStored(LIST_HIDDEN_KEY) === "true";
}

export function writeStudioListHidden(hidden: boolean) {
  writeStored(LIST_HIDDEN_KEY, hidden ? "true" : null);
}
