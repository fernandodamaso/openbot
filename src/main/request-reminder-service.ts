import {
  type AgentEvent,
  type AgentRuntimeSnapshot,
  LOCAL_SERVER_ID,
  type ServerSummary,
} from "@openbot/contracts/ipc";
import { isDynamicRecord, isNumber, isString } from "@openbot/contracts/runtime-values";
import { toLogValue } from "@openbot/logging";
import {
  type ReminderRequest,
  type RequestReminder,
  RequestReminders,
  type SavedRequestReminder,
} from "@openbot/team-client/request-reminders";
import { Effect } from "effect";
import type { ProviderSignInWait, ProviderSignInWaits } from "../backend/agent/provider-sign-in-waits";
import { PreferenceStore } from "./preference-file";

interface OpenRequestReminders {
  requests: SavedRequestReminder[];
}

export type RequestReminderStore = PreferenceStore<OpenRequestReminders>;

const SAVED_REQUEST_LIMIT = 1_000;

function parseSavedReminder(value: unknown): SavedRequestReminder[] {
  if (!isDynamicRecord(value)) return [];
  const { serverId, key, occurrence, askedAt, sent } = value;
  if (!isString(serverId) || !isString(key) || !isString(occurrence)) return [];
  if (!isNumber(askedAt) || !Number.isFinite(askedAt) || !isNumber(sent) || !Number.isInteger(sent) || sent < 0)
    return [];
  return [{ serverId, key, occurrence, askedAt, sent }];
}

function parseOpenReminders(value: unknown): OpenRequestReminders | null {
  if (!isDynamicRecord(value) || value.version !== 1 || !Array.isArray(value.requests)) return null;
  return { requests: value.requests.slice(-SAVED_REQUEST_LIMIT).flatMap(parseSavedReminder) };
}

export function createRequestReminderStore(path: string): RequestReminderStore {
  return new PreferenceStore({ path, defaultValue: { requests: [] }, decode: parseOpenReminders });
}

interface LocalRequestSource {
  on(name: "event", listener: (event: AgentEvent) => void): unknown;
  on(name: "requestAnswered", listener: (requestId: string | number) => void): unknown;
  off(name: "event", listener: (event: AgentEvent) => void): unknown;
  off(name: "requestAnswered", listener: (requestId: string | number) => void): unknown;
  requestWaits(requestId: string | number): boolean;
  signInWaits: Pick<ProviderSignInWaits, "on" | "off">;
}

interface JoinedRequestSource {
  on(name: "agent", listener: (serverId: string, event: AgentEvent) => void): unknown;
  on(name: "receivedRuntimeSnapshot", listener: (serverId: string, snapshot: AgentRuntimeSnapshot) => void): unknown;
  on(name: "changed", listener: (servers: ServerSummary[]) => void): unknown;
  off(name: "agent", listener: (serverId: string, event: AgentEvent) => void): unknown;
  off(name: "receivedRuntimeSnapshot", listener: (serverId: string, snapshot: AgentRuntimeSnapshot) => void): unknown;
  off(name: "changed", listener: (servers: ServerSummary[]) => void): unknown;
  list(): ServerSummary[];
}

export interface RequestReminderServiceOptions {
  agents: LocalRequestSource;
  remoteServers: JoinedRequestSource | null;
  store: Pick<RequestReminderStore, "get" | "set">;
  remindPhones(reminder: RequestReminder): void;
  remindComputer(reminder: RequestReminder): void;
  requestAnswered(requestId: string | number): void;
  logger: { warn(message: string, ...values: unknown[]): void };
  every?: (intervalMs: number, run: () => void) => () => void;
  now?: () => number;
}

function everyInterval(intervalMs: number, run: () => void): () => void {
  const timer = setInterval(run, intervalMs);
  timer.unref();
  return () => clearInterval(timer);
}

export function startRequestReminders(options: RequestReminderServiceOptions): () => void {
  const { agents, remoteServers, store, logger } = options;
  const localRequestWaits = (request: ReminderRequest): boolean => {
    if (request.type === "provider-sign-in-wait") return true;
    if (request.type === "prompt") return agents.requestWaits(request.requestId);
    if (request.type === "approval") return agents.requestWaits(request.approval.requestId);
    return agents.requestWaits(request.request.requestId);
  };
  let savedCount = store.get().requests.length;
  const reminders = new RequestReminders({
    saved: store.get().requests,
    save: (open) => {
      const requests = open.filter(({ serverId }) => serverId !== LOCAL_SERVER_ID).slice(-SAVED_REQUEST_LIMIT);
      if (requests.length === 0 && savedCount === 0) return;
      savedCount = requests.length;
      Effect.runFork(
        store
          .set({ requests })
          .pipe(
            Effect.catch(({ cause }) =>
              Effect.sync(() => logger.warn("Unable to save the open request reminders:", toLogValue(cause))),
            ),
          ),
      );
    },
    waiting: (serverId, request) =>
      serverId === LOCAL_SERVER_ID
        ? localRequestWaits(request)
        : remoteServers?.list().some((server) => server.id === serverId && server.state === "online") === true,
    deliver: (reminder) => {
      options.remindComputer(reminder);
      if (reminder.serverId === LOCAL_SERVER_ID) options.remindPhones(reminder);
    },
    every: options.every ?? everyInterval,
    ...(options.now && { now: options.now }),
  });
  const observeLocal = (event: AgentEvent) => reminders.observe(LOCAL_SERVER_ID, event);
  const observeRemote = (serverId: string, event: AgentEvent) => reminders.observe(serverId, event);
  const syncRemote = (serverId: string, snapshot: AgentRuntimeSnapshot) => reminders.synced(serverId, snapshot);
  const keepServers = (servers: ServerSummary[]) =>
    reminders.keepServers(new Set([LOCAL_SERVER_ID, ...servers.map((server) => server.id)]));
  const signInWaits = (wait: ProviderSignInWait) =>
    reminders.opened(LOCAL_SERVER_ID, { type: "provider-sign-in-wait", ...wait });
  const signInSettled = (wait: ProviderSignInWait) =>
    reminders.settled(LOCAL_SERVER_ID, { type: "provider-sign-in-wait", ...wait });
  agents.on("event", observeLocal);
  agents.on("requestAnswered", options.requestAnswered);
  agents.signInWaits.on("signInWait", signInWaits);
  agents.signInWaits.on("signInSettled", signInSettled);
  remoteServers?.on("agent", observeRemote);
  remoteServers?.on("receivedRuntimeSnapshot", syncRemote);
  remoteServers?.on("changed", keepServers);
  return () => {
    agents.off("event", observeLocal);
    agents.off("requestAnswered", options.requestAnswered);
    agents.signInWaits.off("signInWait", signInWaits);
    agents.signInWaits.off("signInSettled", signInSettled);
    remoteServers?.off("agent", observeRemote);
    remoteServers?.off("receivedRuntimeSnapshot", syncRemote);
    remoteServers?.off("changed", keepServers);
    reminders.dispose();
  };
}
