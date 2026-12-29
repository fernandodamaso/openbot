import type { AgentEvent, AgentRuntimeSnapshot } from "@openbot/contracts/ipc";
import { notificationRequestKey, type ProviderSignInWaitNotice, settledRequestKeys } from "./agent-notifications";

const MINUTE_MS = 60 * 1_000;
const HOUR_MS = 60 * MINUTE_MS;

export const REQUEST_REMINDER_STEPS_MS = [15 * MINUTE_MS, 4 * HOUR_MS] as const;
export const REQUEST_REMINDER_CHECK_MS = MINUTE_MS;
export const REQUEST_REMINDER_GROUP_MS = 10 * MINUTE_MS;
export const REQUEST_REMINDER_SLEEP_GAP_MS = 3 * MINUTE_MS;
export const REQUEST_REMINDER_WAKE_WAIT_MS = 2 * MINUTE_MS;
export const REQUEST_REMINDER_KEEP_MS = 7 * 24 * HOUR_MS;

export type ReminderRequest =
  | Extract<AgentEvent, { type: "prompt" | "approval" | "browser-takeover-requested" }>
  | ProviderSignInWaitNotice;

export type RequestReminderStep = "first" | "last";

export interface RequestReminder {
  serverId: string;
  step: RequestReminderStep;
  requests: (Pick<SavedRequestReminder, "key" | "occurrence" | "sent"> & { request: ReminderRequest })[];
}

export interface SavedRequestReminder {
  serverId: string;
  key: string;
  occurrence: string;
  askedAt: number;
  sent: number;
}

interface OpenRequest extends SavedRequestReminder {
  request: ReminderRequest;
}

export interface RequestRemindersOptions {
  saved: readonly SavedRequestReminder[];
  save(open: SavedRequestReminder[]): void;
  waiting(serverId: string, request: ReminderRequest): boolean;
  deliver(reminder: RequestReminder): void;
  every(intervalMs: number, run: () => void): () => void;
  now?: () => number;
}

export function isReminderRequest(event: AgentEvent): event is Extract<ReminderRequest, AgentEvent> {
  return event.type === "prompt" || event.type === "approval" || event.type === "browser-takeover-requested";
}

export function reminderRequestKey(serverId: string, request: ReminderRequest): string | null {
  return request.type === "provider-sign-in-wait"
    ? `${serverId}:${request.agentId}:sign-in:${request.provider}`
    : notificationRequestKey(serverId, request);
}

export function reminderRequestAgentId(request: ReminderRequest): string {
  if (request.type === "approval") return request.approval.agentId;
  if (request.type === "browser-takeover-requested") return request.request.agentId;
  return request.agentId;
}

function requestOccurrence(request: ReminderRequest): string {
  if (request.type === "prompt") return `${request.threadId}:${request.turnId}`;
  if (request.type === "approval") return `${request.approval.threadId}:${request.approval.turnId}`;
  if (request.type === "browser-takeover-requested") return `${request.request.threadId}:${request.request.turnId}`;
  return "";
}

function nextStepAt(open: SavedRequestReminder): number | null {
  const wait = REQUEST_REMINDER_STEPS_MS[open.sent];
  return wait === undefined ? null : open.askedAt + wait;
}

function stepsPassed(open: SavedRequestReminder, now: number): number {
  return REQUEST_REMINDER_STEPS_MS.filter((wait) => open.askedAt + wait <= now).length;
}

export class RequestReminders {
  readonly #options: RequestRemindersOptions;
  readonly #now: () => number;
  readonly #open = new Map<string, OpenRequest>();
  readonly #saved: Map<string, SavedRequestReminder>;
  #stopChecks: (() => void) | null = null;
  #checkedAt = 0;
  #quietUntil = 0;

  constructor(options: RequestRemindersOptions) {
    this.#options = options;
    this.#now = options.now ?? Date.now;
    const oldest = this.#now() - REQUEST_REMINDER_KEEP_MS;
    this.#saved = new Map(options.saved.filter((entry) => entry.askedAt > oldest).map((entry) => [entry.key, entry]));
  }

  adopt(saved: readonly SavedRequestReminder[]): void {
    const oldest = this.#now() - REQUEST_REMINDER_KEEP_MS;
    for (const entry of saved) {
      if (entry.askedAt <= oldest) continue;
      const open = this.#open.get(entry.key);
      if (!open) this.#saved.set(entry.key, entry);
      else if (open.occurrence === entry.occurrence) {
        open.askedAt = Math.min(open.askedAt, entry.askedAt);
        open.sent = Math.max(open.sent, entry.sent);
      }
    }
  }

  observe(serverId: string, event: AgentEvent): void {
    if (isReminderRequest(event)) {
      this.opened(serverId, event);
      return;
    }
    if (event.type !== "agent-input-resolved" && event.type !== "browser-takeover-resolved") return;
    const key = notificationRequestKey(serverId, event);
    if (key) this.#settle([key]);
  }

  synced(serverId: string, snapshot: AgentRuntimeSnapshot): void {
    this.#settle(settledRequestKeys(serverId, snapshot, new Set([...this.#open.keys(), ...this.#saved.keys()])));
    for (const prompt of snapshot.pendingPrompts) this.opened(serverId, { type: "prompt", ...prompt });
    for (const approval of snapshot.pendingApprovals) this.opened(serverId, { type: "approval", approval });
    for (const request of snapshot.pendingBrowserTakeovers)
      this.opened(serverId, { type: "browser-takeover-requested", request });
  }

  opened(serverId: string, request: ReminderRequest): void {
    const key = reminderRequestKey(serverId, request);
    if (!key) return;
    const occurrence = requestOccurrence(request);
    const known = this.#open.get(key) ?? this.#saved.get(key);
    const same = known?.occurrence === occurrence ? known : null;
    this.#saved.delete(key);
    this.#open.set(key, {
      key,
      occurrence,
      askedAt: same?.askedAt ?? this.#now(),
      sent: same?.sent ?? 0,
      serverId,
      request,
    });
    if (!same) this.#save();
    this.#schedule();
  }

  settled(serverId: string, request: ReminderRequest): void {
    const key = reminderRequestKey(serverId, request);
    if (key) this.#settle([key]);
  }

  keepServers(serverIds: ReadonlySet<string>): void {
    this.#settle([...this.#open.values()].filter((open) => !serverIds.has(open.serverId)).map((open) => open.key));
  }

  dispose(): void {
    this.#stopChecks?.();
    this.#stopChecks = null;
  }

  #settle(keys: readonly string[]): void {
    let changed = false;
    for (const key of keys) {
      const open = this.#open.delete(key);
      const saved = this.#saved.delete(key);
      changed ||= open || saved;
    }
    if (!changed) return;
    this.#save();
    this.#schedule();
  }

  #save(): void {
    this.#options.save([
      ...this.#saved.values(),
      ...[...this.#open.values()].map(({ request: _request, ...saved }) => saved),
    ]);
  }

  #schedule(): void {
    const needed = [...this.#open.values()].some((open) => nextStepAt(open) !== null);
    if (!needed) {
      this.dispose();
      return;
    }
    if (this.#stopChecks) return;
    this.#checkedAt = this.#now();
    this.#stopChecks = this.#options.every(REQUEST_REMINDER_CHECK_MS, () => this.#check());
  }

  #check(): void {
    const now = this.#now();
    if (now - this.#checkedAt > REQUEST_REMINDER_SLEEP_GAP_MS) this.#quietUntil = now + REQUEST_REMINDER_WAKE_WAIT_MS;
    this.#checkedAt = now;
    if (now < this.#quietUntil) return;
    const servers = new Map<string, OpenRequest[]>();
    for (const open of this.#open.values()) {
      const next = nextStepAt(open);
      if (next === null || next > now + REQUEST_REMINDER_GROUP_MS) continue;
      if (!this.#options.waiting(open.serverId, open.request)) continue;
      servers.set(open.serverId, [...(servers.get(open.serverId) ?? []), open]);
    }
    const reminders: RequestReminder[] = [];
    for (const [serverId, soon] of servers) {
      if (!soon.some((open) => (nextStepAt(open) ?? now + 1) <= now)) continue;
      const requests = soon.sort((left, right) => left.askedAt - right.askedAt);
      for (const open of requests) open.sent = Math.max(open.sent + 1, stepsPassed(open, now));
      const last = requests.every((open) => open.sent === REQUEST_REMINDER_STEPS_MS.length);
      reminders.push({
        serverId,
        step: last ? "last" : "first",
        requests: requests.map(({ key, occurrence, sent, request }) => ({ key, occurrence, sent, request })),
      });
    }
    if (reminders.length === 0) return;
    this.#save();
    for (const reminder of reminders) this.#options.deliver(reminder);
    this.#schedule();
  }
}
