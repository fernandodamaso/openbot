import { realpathSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { onStalledFolder } from "./added-folder-state";

export function isPathInside(root: string, target: string): boolean {
  const path = relative(root, target);
  return path === "" || (path !== ".." && !path.startsWith(`..${sep}`) && !isAbsolute(path));
}

export function insideFoldersOnDisk(path: string, folders: readonly string[]): boolean {
  return realPaths(path)
    .map(foldedLikeMacDisk)
    .some((candidate) => folders.some((folder) => isPathInside(foldedLikeMacDisk(folder), candidate)));
}

function foldedLikeMacDisk(path: string): string {
  return path.normalize("NFC").toLowerCase();
}

export function realPaths(path: string): string[] {
  const absolute = resolve(path);
  return [...new Set([absolute, resolveExisting(absolute)])];
}

export function folderRealPaths(folder: string): string[] {
  return onStalledFolder(folder) ? [resolve(folder)] : realPaths(folder);
}

export function resolveExisting(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    const parent = dirname(path);
    return parent === path ? path : join(resolveExisting(parent), basename(path));
  }
}
