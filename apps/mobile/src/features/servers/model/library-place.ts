import {
  LIBRARY_FOLDER_LIMITS,
  type LibraryFolder,
  type LibraryFoldersSnapshot,
  libraryFolderBranch,
  libraryFolderOfFile,
  libraryFolderPath,
  type StoredFileRow,
} from "@openbot/contracts/ipc";
import { useSyncExternalStore } from "react";
import { createListeners } from "@/shared/lib/listeners";

export type LibraryPlace =
  | { kind: "all" }
  | { kind: "removed" }
  | { kind: "agent"; agentId: string }
  | { kind: "folder"; agentId: string; folderId: string };

const ALL_FILES: LibraryPlace = { kind: "all" };

const places = new Map<string, LibraryPlace>();
const { subscribe, notify } = createListeners();

export function setLibraryPlace(serverId: string, place: LibraryPlace): void {
  places.set(serverId, place);
  notify();
}

export function useLibraryPlace(serverId: string): LibraryPlace {
  return useSyncExternalStore(subscribe, () => places.get(serverId) ?? ALL_FILES);
}

export function resolveLibraryPlace(
  place: LibraryPlace,
  snapshot: LibraryFoldersSnapshot | null | undefined,
  livingAgentIds: ReadonlySet<string>,
  removedFilesExist: boolean,
): LibraryPlace {
  if (!snapshot || place.kind === "all") return ALL_FILES;
  if (place.kind === "removed") return removedFilesExist ? place : ALL_FILES;
  if (!livingAgentIds.has(place.agentId)) return ALL_FILES;
  if (place.kind === "agent") return place;
  return snapshot.folders.some((folder) => folder.id === place.folderId && folder.agentId === place.agentId)
    ? place
    : { kind: "agent", agentId: place.agentId };
}

export function fromRemovedAgent(file: StoredFileRow, livingAgentIds: ReadonlySet<string>): boolean {
  return file.agentId !== null && !livingAgentIds.has(file.agentId);
}

export function filesOfPlace(
  files: readonly StoredFileRow[],
  place: LibraryPlace,
  snapshot: LibraryFoldersSnapshot | null | undefined,
  livingAgentIds: ReadonlySet<string>,
): StoredFileRow[] {
  if (place.kind === "all" || !snapshot) return [...files];
  if (place.kind === "removed") return files.filter((file) => fromRemovedAgent(file, livingAgentIds));
  if (place.kind === "agent") return files.filter((file) => file.agentId === place.agentId);
  const branch = libraryFolderBranch(snapshot.folders, place.folderId);
  return files.filter((file) => {
    const folder = libraryFolderOfFile(snapshot, file);
    return folder !== undefined && branch.has(folder.id);
  });
}

export function canHoldFolder(folders: readonly LibraryFolder[], parentId: string | undefined): boolean {
  const level = libraryFolderPath(folders, parentId).length;
  return level + 1 <= LIBRARY_FOLDER_LIMITS.levels && folders.length < LIBRARY_FOLDER_LIMITS.folders;
}

function folderPlaceKey(agentId: string, parentId: string | undefined): string {
  return JSON.stringify([agentId, parentId]);
}

interface LibraryFolderTree {
  children(agentId: string, parentId: string | undefined): readonly LibraryFolder[];
  fileCount(folderId: string): number;
}

const NO_FOLDERS: readonly LibraryFolder[] = [];

export function readLibraryFolderTree(
  files: readonly StoredFileRow[],
  snapshot: LibraryFoldersSnapshot,
): LibraryFolderTree {
  const byId = new Map<string, LibraryFolder>();
  const byPlace = new Map<string, LibraryFolder[]>();
  for (const folder of snapshot.folders) {
    if (!byId.has(folder.id)) byId.set(folder.id, folder);
    const key = folderPlaceKey(folder.agentId, folder.parentId);
    const siblings = byPlace.get(key);
    if (siblings) siblings.push(folder);
    else byPlace.set(key, [folder]);
  }
  const counts = new Map<string, number>();
  for (const file of files) {
    const folderId = snapshot.placement[file.id];
    let folder = folderId === undefined ? undefined : byId.get(folderId);
    if (file.agentId === null || folder?.agentId !== file.agentId) continue;
    const counted = new Set<string>();
    while (folder && !counted.has(folder.id)) {
      counted.add(folder.id);
      counts.set(folder.id, (counts.get(folder.id) ?? 0) + 1);
      folder = folder.parentId === undefined ? undefined : byId.get(folder.parentId);
    }
  }
  return {
    children: (agentId, parentId) => byPlace.get(folderPlaceKey(agentId, parentId)) ?? NO_FOLDERS,
    fileCount: (folderId) => counts.get(folderId) ?? 0,
  };
}
