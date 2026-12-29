import type { UpdatePreference, UpdatePreferenceChange } from "@openbot/contracts/ipc";
import { isBoolean, isDynamicRecord } from "@openbot/contracts/runtime-values";
import { Effect, Semaphore } from "effect";
import { isMissingFileError } from "../backend/file-errors";
import { readPreferenceFile, writePreferenceFile } from "./preference-file";

export const UPDATE_PREFERENCE_FILE = "openbot-update-preference-v1.json";

type SavedUpdatePreference = Omit<UpdatePreference, "autoInstall" | "autoInstallIsDefault"> & { autoInstall?: boolean };

const DEFAULT_PREFERENCE: SavedUpdatePreference = {
  autoDownload: true,
  allowRemoteUpdates: true,
  earlyAccess: false,
};

const UNREADABLE_PREFERENCE: SavedUpdatePreference = { ...DEFAULT_PREFERENCE, autoInstall: false };

const readSavedPreference = Effect.fn("readSavedUpdatePreference")((path: string) =>
  readPreferenceFile(path, (parsed): SavedUpdatePreference => {
    if (!isDynamicRecord(parsed) || parsed.version !== 1 || !isBoolean(parsed.autoDownload)) {
      return { ...UNREADABLE_PREFERENCE };
    }
    return {
      autoDownload: parsed.autoDownload,
      allowRemoteUpdates: isBoolean(parsed.allowRemoteUpdates)
        ? parsed.allowRemoteUpdates
        : DEFAULT_PREFERENCE.allowRemoteUpdates,
      ...(isBoolean(parsed.autoInstall) ? { autoInstall: parsed.autoInstall } : {}),
      earlyAccess: isBoolean(parsed.earlyAccess) ? parsed.earlyAccess : DEFAULT_PREFERENCE.earlyAccess,
    };
  }).pipe(
    Effect.catch((failure) => {
      const error = failure.cause;
      if (isMissingFileError(error)) return Effect.succeed({ ...DEFAULT_PREFERENCE });
      if (error instanceof SyntaxError) return Effect.succeed({ ...UNREADABLE_PREFERENCE });
      return Effect.fail(failure);
    }),
  ),
);

function resolvePreference(saved: SavedUpdatePreference, autoInstallByDefault: boolean): UpdatePreference {
  if (saved.autoInstall !== undefined) return { ...saved, autoInstall: saved.autoInstall };
  return { ...saved, autoInstall: autoInstallByDefault && saved.autoDownload, autoInstallIsDefault: true };
}

export const readUpdatePreference = Effect.fn("readUpdatePreference")((path: string, autoInstallByDefault: boolean) =>
  readSavedPreference(path).pipe(Effect.map((saved) => resolvePreference(saved, autoInstallByDefault))),
);

const writeLock = Semaphore.makeUnsafe(1);

export const writeUpdatePreference = Effect.fn("writeUpdatePreference")(
  (path: string, change: UpdatePreferenceChange, autoInstallByDefault: boolean) =>
    writeLock
      .withPermit(
        Effect.gen(function* () {
          const saved: SavedUpdatePreference = { ...(yield* readSavedPreference(path)), ...change };
          yield* writePreferenceFile(path, { version: 1, ...saved });
          return resolvePreference(saved, autoInstallByDefault);
        }),
      )
      .pipe(Effect.uninterruptible),
);
