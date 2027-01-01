import { createHash, randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readdir, rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import { type DynamicRecord, isDynamicRecord, isString } from "@openbot/contracts/runtime-values";
import { RUNNER_LIMITS, type RunnerFileEntry } from "@openbot/contracts/team-protocol/runner-v1";
import { createOpenBotLogger, toLogValue } from "@openbot/logging";
import { Effect, Option, Semaphore } from "effect";
import { writeJsonFileAtomically } from "../atomic-json-file";
import { readVersionedJsonFile, type VersionedJsonFormat } from "../versioned-json-store";
import {
  isFileError,
  RunnerClosed,
  type RunnerFailure,
  RunnerRefused,
  runnerIO,
  toRunnerFailure,
} from "./runner-failure";
import type { FolderListing, SyncFolder, SyncSide } from "./sync-folder";
import {
  conflictPath,
  copiesGitObject,
  filesNotCopied,
  fileVersion,
  isRepositoryDirection,
  MARKER_SUFFIX,
  planSync,
  type RepositoryDirection,
  repositoryStages,
  type SyncPlan,
  type SyncStep,
} from "./sync-plan";

const logger = createOpenBotLogger("runner-sync");

const COPIES_AT_ONCE = 16;
const RECOVERY_DAYS = 30;
const REPOSITORY_WAIT_MS = 10_000;

interface SyncRecord {
  readonly files: Map<string, string>;
  readonly unfinished: Map<string, RepositoryDirection>;
}

const RECORD_FORMAT: VersionedJsonFormat<SyncRecord> = { current: 1, releases: { 1: decodeRecord } };

function decodeRecord(file: DynamicRecord): SyncRecord {
  return { files: decodeFiles(file.files), unfinished: decodeUnfinished(file.unfinished) };
}

function decodeUnfinished(value: unknown): Map<string, RepositoryDirection> {
  return new Map(
    Object.entries(isDynamicRecord(value) ? value : {}).flatMap(([path, direction]) =>
      isRepositoryDirection(direction) ? [[path, direction]] : [],
    ),
  );
}

function decodeFiles(files: unknown): Map<string, string> {
  if (!isDynamicRecord(files)) throw new Error("Invalid sync record.");
  return new Map(
    Object.entries(files).map(([path, hash]) => {
      if (!isString(hash)) throw new Error("Invalid sync record.");
      return [path, hash];
    }),
  );
}

export interface SyncResult {
  readonly unfinished: number;
  readonly incomplete: number | null;
  readonly tooLarge: readonly string[];
}

export interface SyncProgress {
  readonly done: number;
  readonly total: number;
}

interface RepositoryTurn {
  readonly lock: Semaphore.Semaphore;
  arrived: number;
}

interface FolderSyncOptions {
  readonly home: SyncFolder;
  readonly recordsDirectory: string;
}

interface FolderSyncRequest {
  readonly runner: { readonly id: string; readonly name: string; readonly side: SyncSide };
  readonly folder: string;
  readonly repositories: () => boolean;
  readonly progress?: (progress: SyncProgress) => void;
}

interface CopyState {
  readonly record: Map<string, string>;
  readonly atHome: ReadonlyMap<string, string>;
  readonly taken: Set<string>;
  readonly counts: { sent: number; received: number; removed: number; conflicts: number; unfinished: number };
  readonly modes: boolean;
}

function markerText({ path, size }: RunnerFileEntry): string {
  const asked = JSON.stringify(path.replace(/^Agents\/[^/]+\//u, ""));
  return [
    `This is not the file. ${path.slice(path.lastIndexOf("/") + 1)} is ${Math.ceil(size / (1024 * 1024))} MB, so OpenBot did not copy it to this computer.`,
    `To get it here, call openbot.read_agent with {"path": ${asked}} and no agentId. Then open the file at its usual place.`,
    "",
  ].join("\n");
}

function withoutMarkers(listing: FolderListing): { listing: FolderListing; markers: RunnerFileEntry[] } {
  const isMarker = ({ path }: RunnerFileEntry) => path.endsWith(MARKER_SUFFIX);
  return {
    listing: { ...listing, files: listing.files.filter((file) => !isMarker(file)) },
    markers: listing.files.filter(isMarker),
  };
}

export const copyFileBetween = Effect.fn("FolderSync.copyFile")(function* (
  from: SyncSide,
  to: SyncSide,
  file: RunnerFileEntry,
  over: string | null,
  target: string = file.path,
  moved?: (bytes: number) => void,
) {
  const uploadId = randomUUID();
  for (let offset = 0; ; ) {
    const piece = yield* from.read(file.path, offset);
    const finish = piece.end
      ? { hash: file.hash, executable: from.modes ? file.executable : null, expected: over }
      : null;
    const applied = yield* to.write(target, uploadId, offset, piece.data, finish);
    if (finish) return applied;
    offset += piece.data.length;
    moved?.(offset);
    if (offset > RUNNER_LIMITS.fileBytes) return false;
  }
});

export class FolderSync {
  readonly #home: SyncFolder;
  readonly #recordsDirectory: string;
  readonly #locks = new Map<string, Semaphore.Semaphore>();
  readonly #repositoryTurns = new Map<string, RepositoryTurn>();
  readonly #lockedRepositories = new Map<string, readonly string[]>();

  constructor(options: FolderSyncOptions) {
    this.#home = options.home;
    this.#recordsDirectory = options.recordsDirectory;
  }

  sync(request: FolderSyncRequest): Effect.Effect<SyncResult, RunnerFailure> {
    const key = `${request.runner.id}\n${request.folder}`;
    const lock = this.#locks.get(key) ?? Semaphore.makeUnsafe(1);
    this.#locks.set(key, lock);
    return lock.withPermit(this.#sync(request));
  }

  readonly #sync = Effect.fn("FolderSync.sync")(function* (this: FolderSync, request: FolderSyncRequest) {
    const { runner, folder } = request;
    const repositories = request.repositories();
    const record = this.#recordPath(runner.id, folder);
    const loaded = yield* readVersionedJsonFile(record, RECORD_FORMAT);
    const saved = loaded.value;
    const turn = this.#repositoryTurn(folder);
    const arrivedBefore = turn.arrived;
    const { home, remote, markers } = yield* this.#lists(request);
    const oneSideEmpty = home.files.length === 0 || remote.files.length === 0;
    const base: ReadonlyMap<string, string> = oneSideEmpty ? new Map() : (saved?.files ?? new Map());
    const unfinished = new Map(oneSideEmpty ? [] : saved?.unfinished);
    const forgets = oneSideEmpty && saved !== null && saved.files.size + saved.unfinished.size > 0;
    if (forgets) yield* this.#save(loaded.writePath, base, unfinished);
    const modes = this.#home.modes && runner.side.modes;
    const plan = planSync({ home, runner: remote, base, unfinished, repositories, modes });
    const next = new Map(base);
    for (const [path, hash] of plan.same) next.set(path, hash);
    for (const path of plan.forgotten) next.delete(path);
    const counts = { sent: 0, received: 0, removed: 0, conflicts: 0, unfinished: 0, done: 0 };
    const atHome = new Map(home.files.map((file) => [file.path, file.hash]));
    const state: CopyState = {
      record: next,
      atHome,
      taken: new Set([...atHome.keys(), ...remote.files.map((file) => file.path)]),
      counts,
      modes,
    };
    const total = plan.steps.length + plan.repositories.reduce((sum, { steps }) => sum + steps.length, 0);
    const run = (step: SyncStep, resumed = false) =>
      (resumed ? this.#keepLocalChange(step, runner, base) : Effect.succeed(step)).pipe(
        Effect.flatMap((kept) => this.#apply(kept, runner, state)),
        Effect.catch((failure) => {
          if (!concernsOneFile(failure.cause)) return Effect.fail(failure);
          counts.unfinished += 1;
          return Effect.sync(() =>
            logger.warn("A file did not synchronize with a runner.", { error: toLogValue(failure.cause) }),
          );
        }),
        Effect.tap(() =>
          Effect.sync(() => {
            counts.done += 1;
            request.progress?.({ done: counts.done, total });
          }),
        ),
      );
    const save = Effect.suspend(() =>
      forgets || plan.repositories.length > 0 || !sameRecord(base, next)
        ? this.#save(loaded.writePath, next, unfinished)
        : Effect.void,
    );
    const copyRepositories = Effect.fn("FolderSync.copyRepositories")(function* (
      this: FolderSync,
      repositories: SyncPlan["repositories"],
    ) {
      for (const repository of repositories) {
        unfinished.set(repository.path, repository.direction);
        yield* this.#save(loaded.writePath, next, unfinished);
        const before = counts.unfinished;
        for (const stage of repositoryStages(repository.steps))
          yield* Effect.forEach(
            stage,
            (step) =>
              counts.unfinished > before && !copiesGitObject(step) ? Effect.void : run(step, repository.resumed),
            { concurrency: COPIES_AT_ONCE, discard: true },
          );
        if (counts.unfinished === before) unfinished.delete(repository.path);
      }
    }).bind(this);
    yield* Effect.gen({ self: this }, function* () {
      const removes = plan.steps.filter((step) => step.kind === "remove");
      const copies = plan.steps.filter((step) => step.kind !== "remove");
      for (const steps of [removes, copies])
        yield* Effect.forEach(steps, (step) => run(step), { concurrency: COPIES_AT_ONCE, discard: true });
      if (plan.repositories.length === 0) return;
      const planAgain = Effect.gen({ self: this }, function* () {
        if (!request.repositories()) return [];
        const { home, remote } = yield* this.#lists(request);
        return planSync({ home, runner: remote, base: next, unfinished, repositories, modes }).repositories;
      });
      const copied = yield* this.#inTurn(
        turn,
        Effect.suspend(() => (turn.arrived === arrivedBefore ? Effect.succeed(plan.repositories) : planAgain)).pipe(
          Effect.flatMap(copyRepositories),
          Effect.ensuring(
            Effect.sync(() => {
              turn.arrived += 1;
            }),
          ),
        ),
      );
      if (!copied) counts.unfinished += plan.repositories.length;
    }).pipe(Effect.onExit(() => save));
    const removedAtHome = new Set(
      plan.steps.flatMap((step) => (step.kind === "remove" && step.at === "home" ? [step.path] : [])),
    );
    yield* this.#mark(
      runner.side,
      plan.notCopied.filter(({ path }) => !removedAtHome.has(path)),
      markers,
    );
    if (total > 0)
      logger.info("Synchronized a folder with a runner.", {
        sent: counts.sent,
        received: counts.received,
        removed: counts.removed,
        conflicts: counts.conflicts,
        unfinished: counts.unfinished,
      });
    return {
      unfinished: counts.unfinished,
      incomplete: repositories ? plan.incomplete.length + this.#stillLocked(record, plan.locked) : null,
      tooLarge: plan.tooLarge,
    } satisfies SyncResult;
  });

  readonly #lists = Effect.fn("FolderSync.lists")(function* (
    this: FolderSync,
    { runner, folder }: Pick<FolderSyncRequest, "runner" | "folder">,
  ) {
    const [home, remote] = yield* Effect.all([this.#home.list(folder), runner.side.list(folder)], {
      concurrency: "unbounded",
    });
    const { listing, markers } = withoutMarkers(remote);
    return { home: withoutMarkers(home).listing, remote: listing, markers };
  });

  readonly #mark = Effect.fn("FolderSync.mark")(function* (
    this: FolderSync,
    side: SyncSide,
    notCopied: readonly RunnerFileEntry[],
    markers: readonly RunnerFileEntry[],
  ) {
    const there = new Map(markers.map(({ path, hash }) => [path, hash]));
    const wanted = new Map(notCopied.map((file) => [`${file.path}${MARKER_SUFFIX}`, Buffer.from(markerText(file))]));
    const hashOf = (text: Buffer) => createHash("sha256").update(text).digest("hex");
    const changes = [
      ...[...there].flatMap(([path, hash]) => (wanted.has(path) ? [] : [side.remove(path, hash)])),
      ...[...wanted].flatMap(([path, text]) => {
        const [hash, expected] = [hashOf(text), there.get(path) ?? null];
        return hash === expected ? [] : [side.write(path, randomUUID(), 0, text, { hash, executable: null, expected })];
      }),
    ];
    yield* Effect.forEach(
      changes,
      (change) =>
        change.pipe(Effect.catch((failure) => (concernsOneFile(failure.cause) ? Effect.void : Effect.fail(failure)))),
      { concurrency: COPIES_AT_ONCE, discard: true },
    );
  });

  readonly notCopied = Effect.fn("FolderSync.notCopied")(function* (
    this: FolderSync,
    runnerId: string,
    folder: string,
  ) {
    const record = this.#recordPath(runnerId, folder);
    const saved = (yield* readVersionedJsonFile(record, RECORD_FORMAT)).value;
    const { listing } = withoutMarkers(yield* this.#home.list(folder));
    return filesNotCopied(listing.files, (path) => saved?.files.has(path) === true);
  });

  #repositoryTurn(folder: string): RepositoryTurn {
    const turn = this.#repositoryTurns.get(folder) ?? { lock: Semaphore.makeUnsafe(1), arrived: 0 };
    this.#repositoryTurns.set(folder, turn);
    return turn;
  }

  #inTurn({ lock }: RepositoryTurn, copy: Effect.Effect<void, RunnerFailure>): Effect.Effect<boolean, RunnerFailure> {
    return Effect.uninterruptibleMask((restore) =>
      restore(lock.take(1).pipe(Effect.timeoutOption(REPOSITORY_WAIT_MS))).pipe(
        Effect.flatMap((taken) =>
          Option.isNone(taken)
            ? Effect.succeed(false)
            : restore(copy).pipe(Effect.as(true), Effect.ensuring(lock.release(1))),
        ),
      ),
    );
  }

  #stillLocked(key: string, locked: readonly string[]): number {
    const before = this.#lockedRepositories.get(key) ?? [];
    this.#lockedRepositories.set(key, locked);
    return locked.filter((repository) => before.includes(repository)).length;
  }

  readonly #apply = Effect.fn("FolderSync.apply")(function* (
    this: FolderSync,
    step: SyncStep,
    runner: FolderSyncRequest["runner"],
    { record, atHome, taken, counts, modes }: CopyState,
  ) {
    const note = (applied: boolean, path: string, hash: string | null, count: "sent" | "received" | "removed") => {
      if (!applied) {
        counts.unfinished += 1;
        return;
      }
      counts[count] += 1;
      if (hash === null) record.delete(path);
      else record.set(path, hash);
    };
    switch (step.kind) {
      case "copy": {
        const [from, to] = step.to === "runner" ? [this.#home, runner.side] : [runner.side, this.#home];
        const applied = yield* copyFileBetween(from, to, step.file, step.over);
        note(applied, step.file.path, fileVersion(step.file, modes), step.to === "runner" ? "sent" : "received");
        return;
      }
      case "remove": {
        const side = step.at === "runner" ? runner.side : this.#home;
        note(yield* side.remove(step.path, step.hash), step.path, null, "removed");
        return;
      }
      case "conflict": {
        const hasCopy = (candidate: string) => atHome.get(candidate) === step.runner.hash;
        const path = conflictPath(
          step.runner.path,
          runner.name,
          (candidate) => taken.has(candidate) && !hasCopy(candidate),
        );
        if (!hasCopy(path)) {
          taken.add(path);
          const kept = yield* copyFileBetween(runner.side, this.#home, step.runner, null, path);
          if (!kept) {
            counts.unfinished += 1;
            return;
          }
          counts.conflicts += 1;
        }
        const sent = yield* copyFileBetween(this.#home, runner.side, step.home, step.runner.hash);
        note(sent, step.home.path, fileVersion(step.home, modes), "sent");
        return;
      }
      case "keep-home": {
        const { home, runner: other } = step;
        const cleared = other ? yield* runner.side.remove(other.path, other.hash) : true;
        if (!home || !cleared) note(cleared, other?.path ?? "", null, "removed");
        else
          note(
            yield* copyFileBetween(this.#home, runner.side, home, null),
            home.path,
            fileVersion(home, modes),
            "sent",
          );
        if (other?.path.endsWith("/.git/HEAD")) counts.conflicts += 1;
        return;
      }
    }
  });

  readonly #keepLocalChange = Effect.fn("FolderSync.keepLocalChange")(function* (
    this: FolderSync,
    step: SyncStep,
    runner: FolderSyncRequest["runner"],
    base: ReadonlyMap<string, string>,
  ): Effect.fn.Return<SyncStep, RunnerFailure> {
    if (step.kind !== "copy" || step.over === null || base.get(step.file.path)?.startsWith(step.over)) return step;
    const side = step.to === "home" ? this.#home : runner.side;
    return (yield* side.remove(step.file.path, step.over)) ? { ...step, over: null } : step;
  });

  knows(runnerId: string, folder: string): boolean {
    return existsSync(this.#recordPath(runnerId, folder));
  }

  #recordPath(runnerId: string, folder: string): string {
    const name = createHash("sha256").update(`${runnerId}\n${folder}`).digest("hex");
    return join(this.#recordsDirectory, `${name}.json`);
  }

  #save(
    path: string,
    record: ReadonlyMap<string, string>,
    unfinished: ReadonlyMap<string, RepositoryDirection>,
  ): Effect.Effect<void, RunnerFailure> {
    return runnerIO(() => mkdir(dirname(path), { recursive: true, mode: 0o700 })).pipe(
      Effect.andThen(
        writeJsonFileAtomically(path, {
          version: 1,
          files: Object.fromEntries(record),
          unfinished: Object.fromEntries(unfinished),
        }).pipe(toRunnerFailure),
      ),
      Effect.asVoid,
    );
  }
}

function concernsOneFile(cause: unknown): boolean {
  if (cause instanceof RunnerRefused) return !(cause instanceof RunnerClosed);
  return isFileError(cause);
}

function sameRecord(left: ReadonlyMap<string, string>, right: ReadonlyMap<string, string>): boolean {
  return left.size === right.size && [...left].every(([path, hash]) => right.get(path) === hash);
}

export const clearOldRecovery = Effect.fn("FolderSync.clearOldRecovery")(function* (directory: string, now: number) {
  const days = yield* runnerIO(() => readdir(directory)).pipe(Effect.orElseSucceed(() => []));
  for (const day of days) {
    const at = /^\d{4}-\d{2}-\d{2}$/u.test(day) ? Date.parse(day) : Number.NaN;
    if (now - at > RECOVERY_DAYS * 24 * 60 * 60_000)
      yield* runnerIO(() => rm(join(directory, day), { recursive: true, force: true })).pipe(Effect.ignore);
  }
});
