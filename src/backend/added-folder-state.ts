import { readFileSync } from "node:fs";
import { access, constants, realpath, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { parse } from "node:path";
import { folderInside } from "@openbot/contracts/ipc";
import { createOpenBotLogger } from "@openbot/logging";
import { Deferred, Effect, Option, Semaphore } from "effect";

const logger = createOpenBotLogger("agent-folders");

const FOLDER_THREADS = 3;
const FOLDER_ANSWER_LIMIT_MS = 10_000;
const MAC_DRIVE = /^\/(?:Volumes|Users\/[^/]+\/Library\/CloudStorage)\/[^/]+/u;

interface OpenRead {
  readonly path: string;
  readonly drive: string;
  startedAt: number | null;
  reported: boolean;
}

const threads = Semaphore.makeUnsafe(FOLDER_THREADS);
const driveReads = new Map<string, Semaphore.Semaphore>();
const openReads = new Set<OpenRead>();

function linuxMounts(): string[] {
  try {
    return readFileSync("/proc/self/mountinfo", "utf8")
      .split("\n")
      .flatMap((line) => line.split(" ")[4] ?? [])
      .map((mount) => mount.replace(/\\(\d{3})/gu, (_, code: string) => String.fromCharCode(Number.parseInt(code, 8))));
  } catch {
    return [];
  }
}

function driveOf(path: string): string {
  if (process.platform === "win32") {
    const drive = parse(path).root.toLowerCase();
    return drive === parse(homedir()).root.toLowerCase() ? path : drive;
  }
  if (process.platform === "darwin") return MAC_DRIVE.exec(path)?.[0] ?? path;
  const mounts = linuxMounts().filter((mount) => mount !== "/" && folderInside(mount, path));
  return mounts.reduce((longest, mount) => (mount.length > longest.length ? mount : longest), "") || path;
}

function oneReadPerDrive(drive: string): Semaphore.Semaphore {
  const reads = driveReads.get(drive) ?? Semaphore.makeUnsafe(1);
  driveReads.set(drive, reads);
  return reads;
}

function isStalled(read: OpenRead): boolean {
  return read.startedAt !== null && performance.now() - read.startedAt >= FOLDER_ANSWER_LIMIT_MS;
}

function stalledReads(): OpenRead[] {
  return [...openReads].filter(isStalled);
}

export function onStalledFolder(path: string): boolean {
  const stalled = stalledReads();
  if (stalled.length === 0) return false;
  const drive = driveOf(path);
  return stalled.some((read) => read.drive === drive || folderInside(read.path, path));
}

function sharedFolderRead<Answer>(readFolder: (path: string) => Promise<Answer>, noAnswer: Answer) {
  const pending = new Map<string, { read: OpenRead; answer: Deferred.Deferred<Answer> }>();

  const start = Effect.fn("AddedFolder.startRead")(function* (path: string) {
    const read: OpenRead = { path, drive: driveOf(path), startedAt: null, reported: false };
    const started = { read, answer: Deferred.makeUnsafe<Answer>() };
    openReads.add(read);
    pending.set(path, started);
    yield* Effect.gen(function* () {
      read.startedAt = performance.now();
      const answer = yield* Effect.promise(() => readFolder(path));
      openReads.delete(read);
      pending.delete(path);
      yield* Deferred.succeed(started.answer, answer);
    }).pipe(threads.withPermit, oneReadPerDrive(read.drive).withPermit, Effect.forkDetach({ startImmediately: true }));
    return started;
  });

  return Effect.fn("AddedFolder.read")(function* (path: string) {
    const { read, answer } = pending.get(path) ?? (yield* start(path));
    while (!onStalledFolder(path)) {
      if (read.startedAt === null && stalledReads().length >= FOLDER_THREADS) return noAnswer;
      const answered = yield* Deferred.await(answer).pipe(Effect.timeoutOption("250 millis"));
      if (Option.isSome(answered)) return answered.value;
      if (!isStalled(read) || read.reported) continue;
      read.reported = true;
      logger.warn("An added folder does not answer. OpenBot continues without it.");
    }
    return noAnswer;
  });
}

export const addedFolderAccess = sharedFolderRead(
  async (path) => ({
    directory: (await stat(path).catch(() => null))?.isDirectory() === true,
    writable:
      process.platform !== "linux" ||
      (await access(path, constants.W_OK).then(
        () => true,
        () => false,
      )),
  }),
  { directory: false, writable: false },
);

type FolderRealPath = { read: true; path: string | null } | { read: false };

export const addedFolderRealPath = sharedFolderRead<FolderRealPath>(
  async (path) => ({ read: true, path: await realpath(path).catch(() => null) }),
  { read: false },
);

export const addedFolderRealPaths = Effect.fn("AddedFolder.realPaths")(function* (paths: readonly string[]) {
  const found = yield* Effect.forEach(paths, addedFolderRealPath, { concurrency: "unbounded" });
  return found.flatMap((real) => (real.read && real.path !== null ? [real.path] : []));
});
