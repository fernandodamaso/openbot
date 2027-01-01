import {
  type NotificationRules,
  SERVER_NOTIFICATION_LEVELS,
  type ServerNotificationChoice,
  type ServerNotificationLevel,
} from "@openbot/contracts/ipc";
import {
  nextNotificationMuteEnd,
  notificationsPausedUntil,
  serverNotificationChoice,
  silentServerMute,
} from "@openbot/team-client/notification-rules";
import { createSignal, onCleanup } from "solid-js";
import { z } from "zod";

const storedSchema = z.record(
  z.string(),
  z
    .object({
      level: z
        .string()
        .refine((value): value is ServerNotificationLevel =>
          SERVER_NOTIFICATION_LEVELS.some((level) => level === value),
        )
        .optional()
        .catch(undefined),
      mutedUntil: z.number().nullable().optional().catch(undefined),
    })
    .catch({}),
);
type Stored = z.infer<typeof storedSchema>;

export interface WebServerNotificationState {
  muted: boolean;
  mutedHere: boolean;
  mutedUntil: number | null;
  everythingPausedUntil: number | null;
  level: ServerNotificationLevel;
  choice: ServerNotificationChoice | null;
}

function storageKey(accountId: string): string {
  return `openbot.web.server-notifications:${accountId}`;
}

function read(accountId: string): Stored {
  try {
    const parsed = storedSchema.safeParse(JSON.parse(window.localStorage.getItem(storageKey(accountId)) ?? "{}"));
    return parsed.success ? parsed.data : {};
  } catch {
    return {};
  }
}

export function createWebServerNotifications(accountId: string) {
  const [stored, setStored] = createSignal<Stored>(read(accountId));
  const [synced, setSynced] = createSignal<Readonly<Record<string, ServerNotificationLevel | null>>>({});
  const [rulesByHost, setRulesByHost] = createSignal<Readonly<Record<string, NotificationRules>>>({});
  const [tick, setTick] = createSignal(0);
  let expiry: ReturnType<typeof setTimeout> | undefined;

  function scheduleExpiry(value: Stored, rules = rulesByHost()): void {
    clearTimeout(expiry);
    const now = Date.now();
    const next = Math.min(
      ...Object.values(rules).map((entry) => nextNotificationMuteEnd(entry, now) ?? Number.POSITIVE_INFINITY),
      ...Object.values(value).map((entry) =>
        typeof entry.mutedUntil === "number" && entry.mutedUntil > now ? entry.mutedUntil : Number.POSITIVE_INFINITY,
      ),
    );
    if (!Number.isFinite(next)) return;
    expiry = setTimeout(() => {
      setTick((value) => value + 1);
      scheduleExpiry(stored());
    }, next - now);
  }
  function write(next: Stored): void {
    setStored(next);
    scheduleExpiry(next);
    try {
      window.localStorage.setItem(storageKey(accountId), JSON.stringify(next));
    } catch {}
  }
  function update(hostId: string, change: Stored[string]): void {
    const current = stored();
    write({ ...current, [hostId]: { ...current[hostId], ...change } });
  }
  function listen(event: StorageEvent): void {
    if (event.key !== storageKey(accountId)) return;
    const next = read(accountId);
    setStored(next);
    scheduleExpiry(next);
  }
  window.addEventListener("storage", listen);
  scheduleExpiry(stored());
  onCleanup(() => {
    clearTimeout(expiry);
    window.removeEventListener("storage", listen);
  });

  return {
    state(hostId: string): WebServerNotificationState {
      tick();
      const entry = stored()[hostId];
      const now = Date.now();
      const rules = rulesByHost()[hostId];
      const silent = rules && silentServerMute(rules, now);
      const local = entry?.mutedUntil;
      const here = local === null || (typeof local === "number" && local > now) ? [local] : [];
      const ends = [...(silent ? [silent.until] : []), ...here];
      return {
        muted: ends.length > 0,
        mutedHere: here.length > 0,
        mutedUntil: ends.length === 0 || ends.includes(null) ? null : Math.max(...ends.map(Number)),
        everythingPausedUntil: rules ? notificationsPausedUntil(rules, now) : null,
        choice: rules ? serverNotificationChoice(rules, now) : null,
        level: synced()[hostId] ?? entry?.level ?? "all",
      };
    },
    setMuted(hostId: string, muted: boolean, durationMs?: number): void {
      update(hostId, { mutedUntil: muted ? (durationMs === undefined ? null : Date.now() + durationMs) : undefined });
    },
    setLevel(hostId: string, level: ServerNotificationLevel): void {
      update(hostId, { level });
    },
    setRules(hostId: string, rules: NotificationRules | null): void {
      const { [hostId]: previous, ...others } = rulesByHost();
      if (!rules && !previous) return;
      const next = rules ? { ...others, [hostId]: rules } : others;
      setRulesByHost(next);
      scheduleExpiry(stored(), next);
    },
    setSyncedLevel(hostId: string, level: ServerNotificationLevel | null): void {
      if ((synced()[hostId] ?? null) === level) return;
      setSynced((current) => ({ ...current, [hostId]: level }));
    },
  };
}
