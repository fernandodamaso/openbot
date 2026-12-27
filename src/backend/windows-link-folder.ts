import { statSync } from "node:fs";
import { mkdtemp, readdir, rename, rmdir, unlink } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import { processRuns } from "./antigravity-app-data";

export interface WindowsLink {
  folderPrefix: string;
  name: string;
  create: (target: string) => Promise<void>;
}

export function windowsProgramData(): string {
  return process.env.ProgramData?.trim() || "C:\\ProgramData";
}

export function isSameFile(first: string, second: string): boolean {
  const a = statSync(first, { bigint: true, throwIfNoEntry: false });
  const b = statSync(second, { bigint: true, throwIfNoEntry: false });
  return a !== undefined && b !== undefined && a.ino === b.ino && a.dev === b.dev;
}

export async function makePrivateWindowsLink(link: WindowsLink): Promise<string> {
  const root = windowsProgramData();
  await removeAbandonedLinks(root, link);
  const folder = await makePrivateFolder(root, link);
  const target = join(folder, link.name);
  try {
    await link.create(target);
    return target;
  } catch (error) {
    await removeLinkFolder(folder, link);
    throw error;
  }
}

async function makePrivateFolder(root: string, link: WindowsLink): Promise<string> {
  const made = await mkdtemp(join(homedir(), `${link.folderPrefix}${process.pid}-`));
  const moved = join(root, basename(made));
  try {
    await rename(made, moved);
    return moved;
  } catch (error) {
    await removeLinkFolder(made, link);
    throw error;
  }
}

async function removeAbandonedLinks(root: string, link: WindowsLink): Promise<void> {
  for (const name of await readdir(root)) {
    if (!name.startsWith(link.folderPrefix)) continue;
    const pid = Number.parseInt(name.slice(link.folderPrefix.length), 10);
    if (pid === process.pid || !Number.isInteger(pid) || processRuns(pid)) continue;
    await removeLinkFolder(join(root, name), link);
  }
}

async function removeLinkFolder(folder: string, link: WindowsLink): Promise<void> {
  await unlink(join(folder, link.name)).catch(() => undefined);
  await rmdir(folder).catch(() => undefined);
}
