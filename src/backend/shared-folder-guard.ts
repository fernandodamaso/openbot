import {
  existsSync,
  type FSWatcher,
  lstatSync,
  mkdirSync,
  readdirSync,
  readlinkSync,
  realpathSync,
  renameSync,
  rmdirSync,
  type Stats,
  statSync,
  symlinkSync,
  unlinkSync,
  watch,
} from "node:fs";
import { basename, dirname, join, relative, resolve } from "node:path";
import { createOpenBotLogger, toLogValue } from "@openbot/logging";
import { isPathInside } from "./path-containment";

const logger = createOpenBotLogger("shared-folder");

const MOVED_FOLDER = "Shared-data";
const MOVED_SHARED = join(MOVED_FOLDER, "OpenBot", "Shared");
const RECOVERED = "Recovered files";
const FOUND = "found-";
const OTHER_APP_PREVIOUS = ".openbot-previous";
const OTHER_APP_RECORDS = [".openbot-deployment", OTHER_APP_PREVIOUS];

export class SharedFolderGuard {
  readonly #root: string;
  readonly #shared: string;
  readonly #moved: string;
  readonly #aside: string;
  #watcher: FSWatcher | null = null;

  constructor(sharedRoot: string) {
    this.#root = dirname(sharedRoot);
    this.#shared = sharedRoot;
    this.#moved = join(this.#root, MOVED_SHARED);
    this.#aside = join(this.#root, OTHER_APP_PREVIOUS, "shared");
  }

  start(): void {
    this.#attempt(() => mkdirSync(this.#root, { recursive: true, mode: 0o700 }));
    this.#attempt(() => this.#protect());
    this.#attempt(() => this.#mergeFound());
    this.#attempt(() => this.#linkNeighbors());
    if (this.#watcher || !(isFolder(this.#moved) || ignoresLetterCase(this.#root))) return;
    try {
      this.#watcher = watch(this.#root, () => this.#attempt(() => this.#protect()));
      this.#watcher.on("error", (error) => {
        logger.warn("Stopped watching the folder of the shared files.", toLogValue(error));
        this.stop();
      });
    } catch (error) {
      logger.warn("Could not watch the folder of the shared files.", toLogValue(error));
    }
  }

  stop(): void {
    this.#watcher?.close();
    this.#watcher = null;
  }

  #attempt(work: () => void): void {
    try {
      work();
    } catch (error) {
      logger.warn("Could not protect the Shared folder from the other app.", toLogValue(error));
    }
  }

  #protect(): void {
    if (this.#isOwnLink(this.#shared)) {
      if (!isFolder(this.#moved)) mkdirSync(this.#moved, { recursive: true, mode: 0o700 });
      if (this.#isOwnLink(this.#aside)) unlinkSync(this.#aside);
      else if (isFolder(this.#aside)) this.#recover(this.#aside);
      return;
    }
    if (!isFolder(this.#moved)) this.#moveAway();
    else if (isFolder(this.#shared)) this.#recover(this.#shared);
    else if (!existsSync(this.#shared)) this.#link();
  }

  #moveAway(): void {
    if (!this.#otherAppTakesShared()) return;
    const source = isFolder(join(this.#aside, "Transfers")) ? this.#aside : this.#shared;
    if (!isFolder(source)) return;
    const taken = entry(this.#shared);
    if (source === this.#aside && taken && !taken.isDirectory()) return;
    mkdirSync(dirname(this.#moved), { recursive: true, mode: 0o700 });
    if (source === this.#aside && taken) this.#putWithFound(this.#shared);
    renameSync(source, this.#moved);
    this.#attempt(() => this.#mergeFound());
    this.#link();
    this.#attempt(() => this.#linkNeighbors());
    logger.warn(`Another app in this folder deletes Shared when it updates. The shared files are in ${MOVED_SHARED}.`);
  }

  #link(): void {
    try {
      if (entry(this.#shared)) unlinkSync(this.#shared);
      if (this.#isOwnLink(this.#aside)) renameSync(this.#aside, this.#shared);
      else symlinkSync(this.#moved, this.#shared, "junction");
    } catch (error) {
      if (!entry(this.#shared)) renameSync(this.#moved, this.#shared);
      throw error;
    }
  }

  #recover(folder: string): void {
    this.#putWithFound(folder);
    this.#attempt(() => this.#mergeFound());
    if (!this.#isOwnLink(this.#shared)) this.#link();
  }

  #putWithFound(folder: string): void {
    const stamp = new Date().toISOString().replaceAll(":", "-");
    renameSync(folder, join(this.#root, MOVED_FOLDER, `${FOUND}${stamp}`));
  }

  #mergeFound(): void {
    const folder = join(this.#root, MOVED_FOLDER);
    if (!isFolder(this.#moved)) return;
    for (const name of readdirSync(folder).filter((item) => item.startsWith(FOUND))) {
      mergeFolder(join(folder, name), this.#moved, join(this.#moved, RECOVERED, name.slice(FOUND.length)));
      logger.warn("Put the files of a second Shared folder into the first one.");
    }
  }

  #linkNeighbors(): void {
    if (!isFolder(this.#moved)) return;
    for (const item of readdirSync(this.#root, { withFileTypes: true })) {
      if (!item.isDirectory() || item.name.startsWith(".") || item.name === MOVED_FOLDER) continue;
      const link = join(dirname(this.#moved), item.name);
      if (existsSync(link)) continue;
      if (entry(link)) unlinkSync(link);
      symlinkSync(join(this.#root, item.name), link, "junction");
    }
  }

  #otherAppTakesShared(): boolean {
    return OTHER_APP_RECORDS.map((name) => join(this.#root, name)).some(ignoresLetterCase);
  }

  #isOwnLink(path: string): boolean {
    return isLinkTo(path, this.#moved);
  }
}

export function sharedFolderPlace(sharedRoot: string): string {
  const moved = join(dirname(sharedRoot), MOVED_SHARED);
  return isLinkTo(sharedRoot, moved) ? moved : sharedRoot;
}

export function sharedPathNames(sharedRoot: string, path: string): string[] {
  const moved = join(dirname(sharedRoot), MOVED_SHARED);
  const real = realPath(sharedRoot);
  if (real === null || real !== realPath(moved)) return [path];
  const names = [sharedRoot, moved, real];
  const name = names.find((candidate) => isPathInside(candidate, path));
  return name === undefined ? [path] : names.map((candidate) => join(candidate, relative(name, path)));
}

export function movedSharedNames(sharedRoot: string): string[] {
  return [...new Set(sharedPathNames(sharedRoot, sharedRoot))].filter((name) => name !== sharedRoot);
}

function mergeFolder(from: string, to: string, recovered: string): void {
  const entries = readdirSync(from, { withFileTypes: true });
  const fileTaken =
    existsSync(recovered) || entries.some((item) => !item.isDirectory() && entry(join(to, item.name)) !== undefined);
  for (const item of entries) {
    const source = join(from, item.name);
    const target = join(to, item.name);
    const taken = entry(target);
    if (item.isDirectory() && taken?.isDirectory()) mergeFolder(source, target, join(recovered, item.name));
    else if (taken || (fileTaken && !item.isDirectory())) {
      mkdirSync(recovered, { recursive: true, mode: 0o700 });
      renameSync(source, join(recovered, item.name));
    } else renameSync(source, target);
  }
  rmdirSync(from);
}

function entry(path: string): Stats | undefined {
  return lstatSync(path, { throwIfNoEntry: false });
}

function isLinkTo(path: string, target: string): boolean {
  return entry(path)?.isSymbolicLink() === true && resolve(readlinkSync(path)) === resolve(target);
}

function isFolder(path: string): boolean {
  return entry(path)?.isDirectory() === true;
}

function ignoresLetterCase(path: string): boolean {
  const found = statSync(path, { bigint: true, throwIfNoEntry: false });
  const other = statSync(join(dirname(path), basename(path).toUpperCase()), { bigint: true, throwIfNoEntry: false });
  return found !== undefined && other !== undefined && found.dev === other.dev && found.ino === other.ino;
}

function realPath(path: string): string | null {
  try {
    return realpathSync(path);
  } catch {
    return null;
  }
}
