import { randomUUID } from "node:crypto";
import { constants, readFileSync, rmSync, writeFileSync } from "node:fs";
import { access, realpath, rm, stat, statfs, writeFile } from "node:fs/promises";
import { dirname, join, relative, sep } from "node:path";
import type { AutomaticUpdateRefusal } from "@openbot/contracts/ipc";
import { Effect, Option, Schema } from "effect";
import type { UnattendedInstallPolicy, UnattendedInstallRefusal } from "./requested-update";

export const AUTOMATIC_UPDATE_RECORD_FILE = "openbot-automatic-update-v1.json";
export const PERSON_AWAY_SECONDS = 10 * 60;
export const MINIMUM_RELEASE_AGE_MS = 12 * 60 * 60 * 1_000;
export const ROUTINE_DUE_MAXIMUM_WAIT_MS = 30 * 60 * 1_000;
const SETTLE_AFTER_RESUME_MS = 10 * 60 * 1_000;
const ROUTINE_DUE_SOON_MS = 15 * 60 * 1_000;
const QUIET_START_MAX_AGE_MS = 10 * 60 * 1_000;
const MINIMUM_FREE_BYTES = 2 * 1024 ** 3;

const AutomaticUpdateRecord = Schema.Struct({
  refusedVersion: Schema.NullOr(Schema.String),
  install: Schema.NullOr(
    Schema.Struct({
      version: Schema.String,
      startedAt: Schema.Number,
      window: Schema.Literals(["visible", "minimized", "hidden"]),
    }),
  ),
});
type AutomaticUpdateRecord = typeof AutomaticUpdateRecord.Type;
const decodeRecord = Schema.decodeUnknownOption(Schema.fromJsonString(AutomaticUpdateRecord));
const EMPTY_RECORD: AutomaticUpdateRecord = { refusedVersion: null, install: null };

export type StartWindowState = "visible" | "minimized" | "hidden";

function readRecord(path: string): AutomaticUpdateRecord {
  try {
    return Option.getOrElse(decodeRecord(readFileSync(path, "utf8")), () => EMPTY_RECORD);
  } catch {
    return EMPTY_RECORD;
  }
}

function writeRecord(path: string, record: AutomaticUpdateRecord): void {
  if (record.refusedVersion === null && record.install === null) rmSync(path, { force: true });
  else writeFileSync(path, JSON.stringify(record), { mode: 0o600 });
}

export interface AutomaticUpdateStart {
  readonly installed: boolean;
  readonly window: StartWindowState | null;
}

export function takeAutomaticUpdateStart(options: {
  path: string;
  currentVersion: string;
  now: number;
}): AutomaticUpdateStart {
  const { refusedVersion, install } = readRecord(options.path);
  if (!install) return { installed: false, window: null };
  const installed = install.version === options.currentVersion;
  try {
    writeRecord(options.path, { refusedVersion: installed ? null : refusedVersion, install: null });
  } catch {
    return { installed, window: null };
  }
  const age = options.now - install.startedAt;
  return { installed, window: age >= 0 && age < QUIET_START_MAX_AGE_MS ? install.window : null };
}

export interface UnattendedInstallSurroundings {
  readonly recordPath: string;
  readonly platform: NodeJS.Platform;
  readonly executablePath: string;
  readonly appBundlePath: string | undefined;
  readonly appImagePath: string | undefined;
  readonly windowsProgramsPath: string | undefined;
  readonly dataPath: string;
  readonly databasePath: string;
  readonly awaySeconds: number;
  readonly minimumReleaseAgeMs: number;
  readonly routineDueMaximumWaitMs: number;
  idleSeconds(): number;
  resumedAt(): number | null;
  onBattery(): boolean;
  nextRoutineDueAt(): string | null;
  openTerminals(): number;
  voiceCalls(): number;
  activeDownloads(): number;
  openWindows(): number;
  unsavedWork(): readonly string[];
  windowState(): StartWindowState;
  findReleaseRefusal(options: {
    required: boolean;
    minimumAgeMs: number;
  }): Effect.Effect<AutomaticUpdateRefusal | null>;
  warn(message: string): void;
}

export function createUnattendedInstallPolicy(surroundings: UnattendedInstallSurroundings): UnattendedInstallPolicy {
  let recordFailed = false;
  const routineWait = createRoutineWait(surroundings.routineDueMaximumWaitMs);
  const update = (change: (record: AutomaticUpdateRecord) => AutomaticUpdateRecord) => {
    try {
      writeRecord(surroundings.recordPath, change(readRecord(surroundings.recordPath)));
      recordFailed = false;
    } catch {
      recordFailed = true;
      surroundings.warn("The automatic update record could not be saved.");
    }
  };
  return {
    waitingFor: () => {
      const now = Date.now();
      const reasons = describeAttendedUse(surroundings, now);
      const dueSoon = isRoutineDueSoon(surroundings, now);
      const mayWaitForRoutine = routineWait.permits(now, dueSoon && reasons.length === 0);
      if (dueSoon && mayWaitForRoutine) reasons.push("routine-due");
      return reasons;
    },
    findRefusal: (required) =>
      Effect.gen(function* () {
        const place = yield* findPlaceRefusal(surroundings);
        if (place) return place;
        const reason = yield* surroundings.findReleaseRefusal({
          required,
          minimumAgeMs: surroundings.minimumReleaseAgeMs,
        });
        return reason ? { reason, retry: true } : null;
      }),
    refusedVersion: () => readRecord(surroundings.recordPath).refusedVersion,
    refuseVersion: (version) => update((record) => ({ ...record, refusedVersion: version })),
    recordInstall: (version) => {
      update(() => ({
        refusedVersion: version,
        install: { version, startedAt: Date.now(), window: surroundings.windowState() },
      }));
      return !recordFailed;
    },
    recordInstallFailure: () => update((record) => ({ ...record, install: null })),
  };
}

function createRoutineWait(maximumMs: number) {
  let startedAt: number | null = null;
  let askedAt = 0;
  return {
    permits: (now: number, waitsOnlyForRoutine: boolean): boolean => {
      const askedRecently = now - askedAt < maximumMs;
      askedAt = now;
      startedAt = !waitsOnlyForRoutine ? null : askedRecently ? (startedAt ?? now) : now;
      return startedAt === null || now - startedAt < maximumMs;
    },
  };
}

function isRoutineDueSoon(surroundings: UnattendedInstallSurroundings, now: number): boolean {
  const dueAt = surroundings.nextRoutineDueAt();
  return dueAt !== null && Date.parse(dueAt) - now < ROUTINE_DUE_SOON_MS;
}

function describeAttendedUse(surroundings: UnattendedInstallSurroundings, now: number): string[] {
  const resumedAt = surroundings.resumedAt();
  const settling = resumedAt !== null && now - resumedAt < SETTLE_AFTER_RESUME_MS;
  const reasons: string[] = [];
  if (surroundings.idleSeconds() < surroundings.awaySeconds || settling) reasons.push("computer-in-use");
  const unsaved = surroundings.unsavedWork();
  if (unsaved.some((kind) => kind !== "voice")) reasons.push("unsaved-work");
  if (surroundings.openWindows() > 0) reasons.push("open-window");
  if (surroundings.openTerminals() > 0) reasons.push("open-terminal");
  if (surroundings.voiceCalls() > 0 || unsaved.includes("voice")) reasons.push("voice-call");
  if (surroundings.activeDownloads() > 0) reasons.push("file-transfer");
  if (surroundings.onBattery()) reasons.push("battery");
  return reasons;
}

const findPlaceRefusal = Effect.fn("UnattendedInstall.findPlaceRefusal")(function* (
  surroundings: UnattendedInstallSurroundings,
): Effect.fn.Return<UnattendedInstallRefusal | null> {
  const place = installFolder(surroundings);
  if (!place) return { reason: "install_location", retry: false };
  const folder = yield* Effect.tryPromise(() => realpath(place)).pipe(Effect.orElseSucceed(() => null));
  if (folder === null) return { reason: "install_location", retry: false };
  if (!(yield* isWritable(folder))) return { reason: "needs_permission", retry: false };
  const databaseBytes = yield* Effect.tryPromise(() => stat(surroundings.databasePath)).pipe(
    Effect.map(({ size }) => size),
    Effect.orElseSucceed(() => 0),
  );
  const neededBytes = MINIMUM_FREE_BYTES + 2 * databaseBytes;
  for (const path of [folder, surroundings.dataPath]) {
    const free = yield* Effect.tryPromise(() => statfs(path)).pipe(
      Effect.map(({ bavail, bsize }) => bavail * bsize),
      Effect.orElseSucceed(() => 0),
    );
    if (free < neededBytes) return { reason: "low_disk", retry: true };
  }
  return null;
});

function installFolder(surroundings: UnattendedInstallSurroundings): string | null {
  if (surroundings.platform === "darwin") {
    const bundle = surroundings.appBundlePath;
    return bundle && !bundle.includes("/AppTranslocation/") ? dirname(bundle) : null;
  }
  if (surroundings.platform === "win32") {
    const programs = surroundings.windowsProgramsPath;
    const folder = dirname(surroundings.executablePath);
    return programs && isInside(programs, folder) ? folder : null;
  }
  return surroundings.appImagePath ? dirname(surroundings.appImagePath) : null;
}

function isInside(parent: string, child: string): boolean {
  const path = relative(parent.toLowerCase(), child.toLowerCase());
  return path !== "" && path !== ".." && !path.startsWith(`..${sep}`) && !/^[a-z]:/u.test(path);
}

const isWritable = (folder: string) => {
  const probe = join(folder, `.openbot-update-${randomUUID()}`);
  return Effect.tryPromise(async () => {
    await access(folder, constants.W_OK);
    await writeFile(probe, "", { flag: "wx" });
  }).pipe(
    Effect.as(true),
    Effect.orElseSucceed(() => false),
    Effect.ensuring(Effect.tryPromise(() => rm(probe, { force: true })).pipe(Effect.ignore)),
  );
};
