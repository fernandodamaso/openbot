import { readFileSync } from "node:fs";
import type { HostTimezoneSettings } from "@openbot/contracts/ipc";
import { isDynamicRecord, isString } from "@openbot/contracts/runtime-values";
import { sourceText } from "@openbot/i18n/source";
import { Effect } from "effect";
import { localTimezone } from "../backend/agent/routine-tools";
import { type PreferenceFileFailure, PreferenceStore } from "./preference-file";
import { validTimezone } from "./valid-timezone";

export const SERVER_TIMEZONE_PREFERENCE_FILE = "openbot-server-timezone-v1.json";

export class ServerTimezonePreferenceStore {
  readonly #store: PreferenceStore<{ timezone: string | null }>;
  readonly #systemTimezone: () => string;

  constructor(path: string, systemTimezone: () => string) {
    this.#store = new PreferenceStore<{ timezone: string | null }>({
      path,
      defaultValue: { timezone: null },
      decode: (parsed) => ({ timezone: decodeServerTimezone(parsed) }),
    });
    this.#systemTimezone = systemTimezone;
  }

  load(): Effect.Effect<void, PreferenceFileFailure> {
    return this.#store.load();
  }

  get(): HostTimezoneSettings {
    return { ...this.#store.get(), systemTimezone: this.#systemTimezone() };
  }

  effective(): string {
    return this.#store.get().timezone ?? this.#systemTimezone();
  }

  readonly set = Effect.fn("ServerTimezonePreference.set")((timezone: string | null) =>
    this.#store.set({ timezone }).pipe(Effect.map(() => this.get())),
  );
}

export function parseServerTimezone(value: unknown): string | null {
  if (value === null) return null;
  if (!isString(value) || value.length > 128 || !validTimezone(value))
    throw new Error(sourceText("error.host.timezoneInvalid"));
  return value;
}

const SYSTEM_TZ = "OPENBOT_SYSTEM_TZ";

function decodeServerTimezone(parsed: unknown): string | null {
  return isDynamicRecord(parsed) && parsed.version === 1 && isString(parsed.timezone) && validTimezone(parsed.timezone)
    ? parsed.timezone
    : null;
}

export function applyServerTimezone(path: string, environment: NodeJS.ProcessEnv): () => string {
  const before = environment[SYSTEM_TZ];
  if (before !== undefined) {
    if (before.startsWith("=")) environment.TZ = before.slice(1);
    else delete environment.TZ;
    delete environment[SYSTEM_TZ];
  }
  const systemTimezone = localTimezone();
  let chosen: string | null = null;
  try {
    chosen = decodeServerTimezone(JSON.parse(readFileSync(path, "utf8")));
  } catch {}
  if (chosen === null || chosen === systemTimezone) return localTimezone;
  environment[SYSTEM_TZ] = environment.TZ === undefined ? "unset" : `=${environment.TZ}`;
  environment.TZ = chosen;
  return () => systemTimezone;
}
