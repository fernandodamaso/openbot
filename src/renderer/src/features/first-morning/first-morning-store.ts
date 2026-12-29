import { LOCAL_SERVER_ID } from "@openbot/contracts/ipc";
import { createSignal, untrack } from "solid-js";
import { z } from "zod";
import { forgetSetup, keepSetupOf, readSaved, writeSaved } from "../onboarding/first-run-storage";
import { firstMorningGroup } from "./first-morning-plan";

const STORAGE_KEY = "openbot:first-morning";
const DAY_MS = 24 * 60 * 60 * 1000;
const OFFER_DAYS = 7;
const TRACK_DAYS = 14;

const targetShape = {
  accountId: z.string(),
  serverId: z.string(),
  agentId: z.string(),
  group: z.enum(["treatment", "control"]),
  startedAt: z.string(),
  setupTask: z.string().optional(),
};

const recordSchema = z.discriminatedUnion("stage", [
  z.object({ ...targetShape, stage: z.literal("waiting") }),
  z.object({ ...targetShape, stage: z.literal("declined") }),
  z.object({
    ...targetShape,
    stage: z.literal("offered"),
    task: z.string(),
    title: z.string(),
    seen: z.boolean().optional(),
  }),
  z.object({
    ...targetShape,
    stage: z.enum(["confirming", "running"]),
    routineId: z.string(),
    acceptedAt: z.string(),
    firstRunDone: z.boolean().optional(),
    missingEnd: z.object({ from: z.string().nullable(), to: z.string() }).optional(),
  }),
]);

export type FirstMorningRecord = z.infer<typeof recordSchema>;
export type AcceptedFirstMorning = Extract<FirstMorningRecord, { routineId: string }>;

export interface FirstMorningTarget {
  accountId: string;
  serverId: string;
  agentId: string;
  setupTask?: string | undefined;
}

function isFresh(record: FirstMorningRecord): boolean {
  if (record.stage === "declined") return true;
  const since = Date.parse("acceptedAt" in record ? record.acceptedAt : record.startedAt);
  const days = "acceptedAt" in record ? TRACK_DAYS : OFFER_DAYS;
  return Date.now() - since < days * DAY_MS;
}

function readRecord(): FirstMorningRecord | undefined {
  const saved = readSaved(STORAGE_KEY, recordSchema);
  if (!saved) return undefined;
  if (!isFresh(saved)) {
    writeSaved(STORAGE_KEY, undefined);
    return undefined;
  }
  if ("routineId" in saved) return saved;
  return firstMorningGroup(saved.accountId) ? saved : undefined;
}

const [record, showRecord] = createSignal<FirstMorningRecord | undefined>(readRecord());

export const firstMorningRecord = record;

if (typeof window !== "undefined")
  window.addEventListener("storage", (event) => {
    if (event.key === STORAGE_KEY || event.key === null) showRecord(readRecord());
  });

export function saveFirstMorning(next: FirstMorningRecord | undefined): void {
  writeSaved(STORAGE_KEY, next);
  showRecord(next);
}

export function declineFirstMorning({ accountId, serverId, agentId, group, startedAt }: FirstMorningRecord): void {
  saveFirstMorning({ accountId, serverId, agentId, group, startedAt, stage: "declined" });
}

export function forgetFirstRun(serverId?: string): void {
  if (serverId === undefined || untrack(record)?.serverId === serverId) saveFirstMorning(undefined);
  forgetSetup(serverId);
}

export function keepFirstRunOf(keeps: (accountId: string) => boolean): void {
  const current = untrack(record);
  if (current && !keeps(current.accountId)) saveFirstMorning(undefined);
  keepSetupOf(keeps);
}

export function keepFirstMorningServers(accountId: string, serverIds: readonly string[]): void {
  const current = untrack(record);
  if (current?.accountId !== accountId || current.serverId === LOCAL_SERVER_ID) return;
  if (!serverIds.includes(current.serverId)) saveFirstMorning(undefined);
}

export function startFirstMorning(target: FirstMorningTarget): void {
  const group = firstMorningGroup(target.accountId);
  const current = untrack(record);
  const answered = current && ("routineId" in current || current.stage === "declined");
  if (!group || (answered && current.accountId === target.accountId)) return;
  const { setupTask, ...ids } = target;
  saveFirstMorning({
    ...ids,
    ...(setupTask ? { setupTask } : {}),
    group,
    stage: "waiting",
    startedAt: new Date().toISOString(),
  });
}
