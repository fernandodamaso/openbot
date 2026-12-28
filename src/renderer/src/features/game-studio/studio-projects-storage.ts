import { readStored, writeStored } from "../../stored-value";

const LIST_HIDDEN_KEY = "openbot:studio-list-hidden:v1";

export function studioSelectionKey(serverId: string | undefined, accountId: string | undefined) {
  return serverId ? `openbot:studio-project:v1:${JSON.stringify([accountId, serverId])}` : undefined;
}

export function readStudioSelection(key: string | undefined) {
  return (key && readStored(key)) || null;
}

export function writeStudioSelection(key: string, projectId: string | null) {
  writeStored(key, projectId);
}

export function readStudioListHidden() {
  return readStored(LIST_HIDDEN_KEY) === "true";
}

export function writeStudioListHidden(hidden: boolean) {
  writeStored(LIST_HIDDEN_KEY, hidden ? "true" : null);
}
