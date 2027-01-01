import { randomUUID } from "node:crypto";
import { constants } from "node:fs";
import {
  chmod,
  copyFile,
  lstat,
  mkdir,
  open,
  opendir,
  readdir,
  rename,
  rm,
  rmdir,
  stat,
  unlink,
} from "node:fs/promises";
import { dirname, join } from "node:path";
import { isRunnerPath, RUNNER_LIMITS, type RunnerFileEntry } from "@openbot/contracts/team-protocol/runner-v1";
import { sourceText } from "@openbot/i18n/source";
import { Effect, Semaphore } from "effect";
import { yieldToEventLoop } from "../effect-boundary";
import { sha256File } from "../file-hash";
import { sharedFolderPlace } from "../shared-folder-guard";
import { openFileRefused, type RunnerFailure, runnerIO, runnerRefused, toRunnerFailure } from "./runner-failure";
import { LARGE_FILE_BYTES } from "./sync-plan";

const LEFT_OUT_FOLDERS: ReadonlySet<string> = new Set([
  "node_modules",
  ".venv",
  "venv",
  "__pycache__",
  ".cache",
  ".next",
  ".turbo",
  ".pytest_cache",
  ".mypy_cache",
  ".gradle",
]);
const LEFT_OUT_FILES: ReadonlySet<string> = new Set([".DS_Store", "Thumbs.db", "desktop.ini"]);
const LEFT_OUT_SHARED_FOLDERS: readonly string[] = ["Shared/Data", "Shared/Transfers"];
const AGENTS_FOLDER = "Agents";
const SHARED_FOLDER = "Shared";
const GIT_FOLDERS: ReadonlySet<string> = new Set(["refs", "objects"]);
const GIT_HEAD = /\/\.git\/(?:modules\/(?!.*\/(?:logs|refs)\/).+\/)?HEAD$/u;
const NEW_FILE_MODE = 0o600;
const TEMPORARY_SUFFIX = ".openbot-sync";
const PARTIAL_UPLOAD = /^\.[A-Za-z0-9-]{8,128}\.openbot-sync$/u;
const PARTIAL_UPLOAD_KEPT_MS = 60 * 60_000;
const YIELD_AFTER_ENTRIES = 200;
const SYNC_FILE_LIMIT = 50_000;

export interface FolderListing {
  readonly files: RunnerFileEntry[];
  readonly skipped: string[];
}

export interface FileFinish {
  readonly hash: string;
  readonly executable: boolean | null;
  readonly expected: string | null;
}

export interface SyncSide {
  readonly modes: boolean;
  list(folder: string): Effect.Effect<FolderListing, RunnerFailure>;
  read(path: string, offset: number): Effect.Effect<{ data: Buffer; end: boolean }, RunnerFailure>;
  write(
    path: string,
    uploadId: string,
    offset: number,
    data: Buffer,
    finish: FileFinish | null,
  ): Effect.Effect<boolean, RunnerFailure>;
  remove(path: string, expected: string): Effect.Effect<boolean, RunnerFailure>;
}

interface KnownHash {
  readonly stamp: string;
  readonly hash: string;
}

interface SyncFolderOptions {
  readonly root: string;
  readonly recovery: string;
  readonly leftOut?: () => (path: string) => boolean;
}

const isThere = () => true;
const isNotThere = () => false;

async function removeEmptyFolders(folder: string): Promise<void> {
  for (const entry of await readdir(folder, { withFileTypes: true }))
    if (entry.isDirectory()) await removeEmptyFolders(join(folder, entry.name));
  await rmdir(folder).catch(() => undefined);
}

function isLeftOutOfShared(path: string): boolean {
  return LEFT_OUT_SHARED_FOLDERS.some((folder) => path === folder || path.startsWith(`${folder}/`));
}

export class SyncFolder implements SyncSide {
  readonly modes = process.platform !== "win32";
  readonly #root: string;
  readonly #recovery: string;
  readonly #leftOut: () => (path: string) => boolean;
  readonly #hashes = new Map<string, KnownHash>();
  readonly #changes = new Map<string, Semaphore.Semaphore>();

  constructor(options: SyncFolderOptions) {
    this.#root = options.root;
    this.#recovery = options.recovery;
    this.#leftOut = options.leftOut ?? (() => () => false);
  }

  readonly list = Effect.fn("SyncFolder.list")(function* (this: SyncFolder, folder: string) {
    const place = yield* this.#safePath(folder);
    if (!(yield* runnerIO(() => lstat(place)).pipe(Effect.orElseSucceed(() => null))))
      return { files: [], skipped: [] } satisfies FolderListing;
    const asked = LEFT_OUT_SHARED_FOLDERS.some((shared) => folder.startsWith(`${shared}/`));
    const files: RunnerFileEntry[] = [];
    const skipped: string[] = [];
    const pending = [folder];
    const leftOut = this.#leftOut();
    let seen = 0;
    for (let current = pending.pop(); current !== undefined; current = pending.pop()) {
      const path = current;
      const inRepository = path.split("/").includes(".git");
      const entries = yield* this.#entries(path).pipe(Effect.orElseSucceed(() => null));
      if (entries === null) {
        skipped.push(path);
        continue;
      }
      for (const entry of entries) {
        seen += 1;
        if (seen > SYNC_FILE_LIMIT)
          return yield* runnerRefused(
            sourceText("error.runner.tooManyFiles", { folder, limit: String(SYNC_FILE_LIMIT) }),
          );
        if (seen % YIELD_AFTER_ENTRIES === 0) yield* yieldToEventLoop;
        const child = `${path}/${entry.name}`;
        if (entry.name.endsWith(TEMPORARY_SUFFIX)) {
          if (entry.isFile() && PARTIAL_UPLOAD.test(entry.name)) yield* this.#removeOldUpload(path, entry.name);
          continue;
        }
        if (LEFT_OUT_FILES.has(entry.name) || !isRunnerPath(child)) continue;
        if (!asked && (leftOut(child) || isLeftOutOfShared(child))) skipped.push(child);
        else if (entry.isDirectory()) {
          if (LEFT_OUT_FOLDERS.has(entry.name) && !inRepository) skipped.push(child);
          else pending.push(child);
        } else if (!entry.isFile()) skipped.push(child);
        else {
          const file = yield* this.#fileEntry(child).pipe(Effect.orElseSucceed(() => null));
          if (file) files.push(file);
          else skipped.push(child);
        }
      }
    }
    files.sort((left, right) => (left.path < right.path ? -1 : left.path > right.path ? 1 : 0));
    return { files, skipped } satisfies FolderListing;
  }).bind(this);

  readonly read = Effect.fn("SyncFolder.read")(function* (this: SyncFolder, path: string, offset: number) {
    const target = yield* this.#safePath(path);
    return yield* Effect.acquireUseRelease(
      runnerIO(() => open(target, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0))),
      (handle) =>
        runnerIO(async () => {
          const buffer = Buffer.alloc(RUNNER_LIMITS.chunkBytes);
          const { bytesRead } = await handle.read(buffer, 0, buffer.length, offset);
          const { size } = await handle.stat();
          return { data: buffer.subarray(0, bytesRead), end: bytesRead === 0 || offset + bytesRead >= size };
        }).pipe(Effect.mapError(openFileRefused)),
      (handle) => runnerIO(() => handle.close()).pipe(Effect.ignore),
    );
  }).bind(this);

  readonly write = Effect.fn("SyncFolder.write")(function* (
    this: SyncFolder,
    path: string,
    uploadId: string,
    offset: number,
    data: Buffer,
    finish: FileFinish | null,
  ) {
    const target = yield* this.#safePath(path);
    const temporary = join(dirname(target), `.${uploadId}${TEMPORARY_SUFFIX}`);
    yield* runnerIO(() => mkdir(dirname(target), { recursive: true, mode: 0o700 }));
    yield* this.#safePath(path);
    if (finish && offset > 0 && !(yield* this.#isThere(temporary)))
      return (yield* this.#currentHash(target)) === finish.hash;
    yield* Effect.acquireUseRelease(
      runnerIO(() => open(temporary, offset === 0 ? "w" : "r+", 0o600)),
      (handle) =>
        runnerIO(async () => {
          await handle.write(data, 0, data.length, offset);
          if (finish) await handle.sync();
        }).pipe(Effect.mapError(openFileRefused)),
      (handle) => runnerIO(() => handle.close()).pipe(Effect.ignore),
    ).pipe(Effect.tapError(() => runnerIO(() => rm(temporary, { force: true })).pipe(Effect.ignore)));
    if (!finish) return true;
    return yield* Effect.gen({ self: this }, function* () {
      const received = yield* this.#hashOf(temporary);
      if (received !== finish.hash) return false;
      const replaced = yield* this.#alone(path, this.#replace(target, temporary, finish));
      if (replaced !== null) return replaced;
      if (GIT_HEAD.test(path))
        for (const name of GIT_FOLDERS)
          yield* runnerIO(() => mkdir(join(dirname(target), name), { recursive: true, mode: 0o700 }));
      return true;
    }).pipe(Effect.ensuring(runnerIO(() => rm(temporary, { force: true })).pipe(Effect.ignore)));
  }).bind(this);

  #alone<Answer>(path: string, change: Effect.Effect<Answer, RunnerFailure>): Effect.Effect<Answer, RunnerFailure> {
    const lock = this.#changes.get(path) ?? Semaphore.makeUnsafe(1);
    this.#changes.set(path, lock);
    return lock.withPermit(change);
  }

  readonly #replace = Effect.fn("SyncFolder.replace")(function* (
    this: SyncFolder,
    target: string,
    temporary: string,
    finish: FileFinish,
  ) {
    const current = yield* this.#currentHash(target);
    if (current !== finish.expected) return current === finish.hash;
    const mode = yield* this.#modeOf(target);
    const executable = finish.executable ?? (mode & 0o100) !== 0;
    yield* runnerIO(() => chmod(temporary, executable ? mode | ((mode & 0o444) >> 2) : mode & ~0o111));
    yield* runnerIO(() => rename(temporary, target));
    return null;
  });

  readonly remove = (path: string, expected: string): Effect.Effect<boolean, RunnerFailure> =>
    this.#alone(path, this.#remove(path, expected));

  readonly #remove = Effect.fn("SyncFolder.remove")(function* (this: SyncFolder, path: string, expected: string) {
    const target = yield* this.#safePath(path);
    const current = yield* this.#currentHash(target);
    if (current !== expected) return current === null;
    yield* this.keepCopy(path);
    yield* runnerIO(() => unlink(target));
    yield* this.#removeEmptyParents(path);
    return true;
  });

  #removeEmptyParents(path: string): Effect.Effect<void> {
    return runnerIO(async () => {
      const parts = path.split("/").slice(0, -1);
      const kept = parts[0] === AGENTS_FOLDER ? 2 : 1;
      const git = parts.indexOf(".git");
      const repository = git === -1 ? null : this.#placeOf(parts.slice(0, git + 1).join("/"));
      const works = repository !== null && (await lstat(join(repository, "HEAD")).then(isThere, isNotThere));
      if (repository !== null && !works) {
        await removeEmptyFolders(repository);
        parts.length = git;
      }
      for (; parts.length > kept; parts.pop()) {
        if (works && (parts.length <= git + 1 || GIT_FOLDERS.has(parts.at(-1) ?? ""))) return;
        await rmdir(this.#placeOf(parts.join("/")));
      }
    }).pipe(Effect.ignore);
  }

  readonly keepCopy = Effect.fn("SyncFolder.keepCopy")(function* (this: SyncFolder, path: string) {
    const source = yield* this.#safePath(path);
    const day = new Date().toISOString().slice(0, 10);
    const kept = join(this.#recovery, day, `${randomUUID().slice(0, 8)}`, ...path.split("/"));
    yield* runnerIO(() => mkdir(dirname(kept), { recursive: true, mode: 0o700 }));
    yield* runnerIO(() => copyFile(source, kept));
    return kept;
  }).bind(this);

  #placeOf(path: string): string {
    const [first = "", ...rest] = path.split("/");
    const top = join(this.#root, first);
    return join(first === SHARED_FOLDER ? sharedFolderPlace(top) : top, ...rest);
  }

  #entries(path: string) {
    return runnerIO(async () => {
      const directory = this.#placeOf(path);
      if (!(await lstat(directory)).isDirectory()) throw new Error(`${path} is not a folder.`);
      const entries = [];
      for await (const entry of await opendir(directory)) entries.push(entry);
      return entries;
    });
  }

  #removeOldUpload(folder: string, name: string): Effect.Effect<void> {
    const partial = join(this.#placeOf(folder), name);
    return runnerIO(async () => {
      if (Date.now() - (await lstat(partial)).mtimeMs > PARTIAL_UPLOAD_KEPT_MS) await unlink(partial);
    }).pipe(Effect.ignore);
  }

  readonly #fileEntry = Effect.fn("SyncFolder.fileEntry")(function* (this: SyncFolder, path: string) {
    const target = this.#placeOf(path);
    const info = yield* runnerIO(() => stat(target, { bigint: true }));
    const limit = path.split("/").includes(".git") ? LARGE_FILE_BYTES : RUNNER_LIMITS.fileBytes;
    if (info.size > BigInt(limit)) return yield* runnerRefused(`${path} is too large.`);
    const stamp = `${info.size}:${info.mtimeNs}:${info.ctimeNs}:${info.ino}`;
    const known = this.#hashes.get(path);
    const hash = known?.stamp === stamp ? known.hash : yield* this.#hashOf(target);
    this.#hashes.set(path, { stamp, hash });
    return {
      path,
      size: Number(info.size),
      hash,
      executable: (info.mode & 0o100n) !== 0n,
    } satisfies RunnerFileEntry;
  });

  #isThere(path: string): Effect.Effect<boolean> {
    return Effect.promise(() => lstat(path).then(isThere, isNotThere));
  }

  #hashOf(path: string): Effect.Effect<string, RunnerFailure> {
    return sha256File(path).pipe(toRunnerFailure, Effect.mapError(openFileRefused));
  }

  #modeOf(target: string): Effect.Effect<number> {
    return runnerIO(() => stat(target)).pipe(
      Effect.map(({ mode }) => mode & 0o777),
      Effect.orElseSucceed(() => NEW_FILE_MODE),
    );
  }

  readonly #currentHash = Effect.fn("SyncFolder.currentHash")(function* (this: SyncFolder, target: string) {
    const info = yield* runnerIO(() => lstat(target)).pipe(Effect.orElseSucceed(() => null));
    if (!info) return null;
    return info.isFile() ? yield* this.#hashOf(target) : "";
  });

  readonly #safePath = Effect.fn("SyncFolder.safePath")(function* (this: SyncFolder, path: string) {
    if (!isRunnerPath(path)) return yield* runnerRefused("The file path is not valid.");
    const parts = path.split("/");
    for (let count = 1; count <= parts.length; count += 1) {
      const place = this.#placeOf(parts.slice(0, count).join("/"));
      const info = yield* runnerIO(() => lstat(place)).pipe(Effect.orElseSucceed(() => null));
      if (!info) break;
      if (info.isSymbolicLink()) return yield* runnerRefused(sourceText("error.runner.throughLink", { path }));
    }
    return this.#placeOf(path);
  });
}
