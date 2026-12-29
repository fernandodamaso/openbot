import {
  REQUEST_REMINDER_KEEP_MS,
  type RequestReminder,
  RequestReminders,
  type SavedRequestReminder,
} from "@openbot/team-client/request-reminders";
import { z } from "zod";

const STORAGE_PREFIX = "openbot.web.request-reminders:";
const CLAIM_PREFIX = "openbot.web.request-reminder-claims:";
const KEEP_CLAIM_MS = 7 * 24 * 60 * 60 * 1_000;
const SAVED_LIMIT = 500;

const savedSchema = z.array(
  z.object({
    serverId: z.string(),
    key: z.string(),
    occurrence: z.string(),
    askedAt: z.number(),
    sent: z.number().int().nonnegative(),
  }),
);
const claimsSchema = z.record(z.string(), z.number());

function readStored<T>(schema: z.ZodType<T>, key: string, fallback: T): T {
  try {
    const parsed = schema.safeParse(JSON.parse(window.localStorage.getItem(key) ?? "null"));
    return parsed.success ? parsed.data : fallback;
  } catch {
    return fallback;
  }
}

function writeStored(key: string, value: unknown): void {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {}
}

export function deleteWebRequestReminders(): void {
  try {
    for (let index = window.localStorage.length - 1; index >= 0; index -= 1) {
      const key = window.localStorage.key(index);
      if (key?.startsWith(STORAGE_PREFIX) || key?.startsWith(CLAIM_PREFIX)) window.localStorage.removeItem(key);
    }
  } catch {}
}

function claimForThisTab(accountId: string, reminder: RequestReminder): RequestReminder["requests"] {
  const now = Date.now();
  const stored = readStored(claimsSchema, `${CLAIM_PREFIX}${accountId}`, {});
  const claims = Object.fromEntries(Object.entries(stored).filter(([, at]) => at > now - KEEP_CLAIM_MS));
  const claimId = ({ key, occurrence, sent }: RequestReminder["requests"][number]) => `${sent}:${occurrence}:${key}`;
  const free = reminder.requests.filter((request) => !Object.hasOwn(claims, claimId(request)));
  for (const request of free) claims[claimId(request)] = now;
  writeStored(`${CLAIM_PREFIX}${accountId}`, Object.fromEntries(Object.entries(claims).slice(-SAVED_LIMIT)));
  return free;
}

export function createWebRequestReminders(options: {
  accountId: string;
  hostOnline: (hostId: string) => boolean;
  hostHeld: (hostId: string) => boolean;
  deliver: (reminder: RequestReminder) => void;
}): Pick<RequestReminders, "observe" | "synced" | "dispose"> {
  const { accountId } = options;
  const storageKey = `${STORAGE_PREFIX}${accountId}`;
  const adopted = new Set<string>();
  const stored = () => readStored<SavedRequestReminder[]>(savedSchema, storageKey, []);
  const ownsHost = (hostId: string) => {
    if (!options.hostHeld(hostId)) adopted.delete(hostId);
    return adopted.has(hostId);
  };
  const adopt = (hostId: string) => {
    reminders.adopt(stored().filter((entry) => entry.serverId === hostId));
    if (options.hostHeld(hostId)) adopted.add(hostId);
  };
  const saveOwn = (open: SavedRequestReminder[]) => {
    const oldest = Date.now() - REQUEST_REMINDER_KEEP_MS;
    const others = stored().filter((entry) => entry.askedAt > oldest && !ownsHost(entry.serverId));
    const own = open.filter((entry) => ownsHost(entry.serverId));
    writeStored(storageKey, [...others, ...own].slice(-SAVED_LIMIT));
  };
  const reminders = new RequestReminders({
    saved: stored(),
    save: saveOwn,
    waiting: (hostId) => ownsHost(hostId) && options.hostOnline(hostId),
    deliver: (reminder) => {
      const requests = claimForThisTab(accountId, reminder);
      if (requests.length > 0) options.deliver({ ...reminder, requests });
    },
    every: (intervalMs, run) => {
      const timer = setInterval(run, intervalMs);
      return () => clearInterval(timer);
    },
  });
  return {
    observe: (hostId, event) => {
      if (!ownsHost(hostId)) adopt(hostId);
      reminders.observe(hostId, event);
    },
    synced: (hostId, snapshot) => {
      adopt(hostId);
      reminders.synced(hostId, snapshot);
    },
    dispose: () => reminders.dispose(),
  };
}
