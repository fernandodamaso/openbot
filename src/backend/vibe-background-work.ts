import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { SessionUpdate } from "@agentclientprotocol/sdk";
import { Option, Schema } from "effect";
import { mistralHomeDirectory } from "./process-confinement";
import { isRecord } from "./protocol";

type AcpOwnWorkState = "running" | "ended" | "never-started";

export interface AcpOwnWorkItem {
  readonly startedAt: number;
  readonly tokensBefore: number;
  readonly statusBefore: string;
  ran: boolean;
}

export interface AcpOwnWork {
  started(sessionId: string, update: SessionUpdate): ReadonlyMap<string, AcpOwnWorkItem>;
  state(sessionId: string, id: string, item: AcpOwnWorkItem): AcpOwnWorkState | null;
}

const SUBAGENT_START_MS = 30_000;
const SUBAGENT = /^child-[0-9a-f]+$/u;
const COMMAND = /^process-[0-9a-f-]+$/u;
const SubagentSummary = Schema.Struct({
  entry: Schema.Struct({
    session: Schema.Struct({
      parentSessionId: Schema.optional(Schema.NullOr(Schema.String)),
      status: Schema.Struct({ type: Schema.String }),
      tokenUsage: Schema.optional(Schema.NullOr(Schema.Struct({ totalTokens: Schema.Finite }))),
    }),
  }),
});
const decodeSubagentSummary = Schema.decodeUnknownOption(Schema.fromJsonString(SubagentSummary));
const decodeCommandState = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Struct({ finalized: Schema.Boolean })),
);

const subagentsOf = new Map<string, Set<string>>();

function savedSessions(...path: string[]): string {
  return join(mistralHomeDirectory(), "logs", "session", "unified", ...path);
}

function readSaved(...path: string[]): string | null {
  try {
    return readFileSync(savedSessions(...path), "utf8");
  } catch {
    return null;
  }
}

function readSubagent(id: string) {
  return Option.getOrNull(decodeSubagentSummary(readSaved(id, "listing-summary.json")))?.entry.session ?? null;
}

function findSubagents(sessionId: string): Set<string> {
  try {
    const ids = readdirSync(savedSessions()).filter((name) => SUBAGENT.test(name));
    return new Set(ids.filter((id) => readSubagent(id)?.parentSessionId === sessionId));
  } catch {
    return new Set();
  }
}

function knownSubagents(sessionId: string): Set<string> {
  const known = subagentsOf.get(sessionId) ?? findSubagents(sessionId);
  subagentsOf.set(sessionId, known);
  return known;
}

function workItem(subagent: ReturnType<typeof readSubagent> = null): AcpOwnWorkItem {
  return {
    startedAt: Date.now(),
    tokensBefore: subagent?.tokenUsage?.totalTokens ?? 0,
    statusBefore: subagent?.status.type ?? "idle",
    ran: false,
  };
}

function startedWork(sessionId: string, update: SessionUpdate): ReadonlyMap<string, AcpOwnWorkItem> {
  const meta = isRecord(update._meta) ? update._meta : {};
  if (update.sessionUpdate === "tool_call" && meta.tool_name === "agents.send_message")
    return new Map([...knownSubagents(sessionId)].map((id) => [id, workItem(readSubagent(id))]));
  if (update.sessionUpdate !== "tool_call_update" || update.status !== "completed") return new Map();
  const subagent = meta.child_session_id;
  if (typeof subagent === "string" && SUBAGENT.test(subagent)) {
    subagentsOf.get(sessionId)?.add(subagent);
    return new Map([[subagent, workItem()]]);
  }
  const command = isRecord(update.rawOutput) ? update.rawOutput.processId : undefined;
  return new Map(typeof command === "string" && COMMAND.test(command) ? [[command, workItem()]] : []);
}

function subagentState(id: string, item: AcpOwnWorkItem): AcpOwnWorkState | null {
  const subagent = readSubagent(id);
  if (!subagent) return null;
  const status = subagent.status.type;
  if (status === "running") {
    item.ran = true;
    return "running";
  }
  const failed = status !== "idle" && status !== item.statusBefore;
  if (item.ran || failed || (subagent.tokenUsage?.totalTokens ?? 0) !== item.tokensBefore) return "ended";
  return Date.now() - item.startedAt < SUBAGENT_START_MS ? "running" : "never-started";
}

function commandState(sessionId: string, id: string): AcpOwnWorkState | null {
  const state = decodeCommandState(readSaved(sessionId, "processes", id, "output-state.json"));
  if (Option.isNone(state)) return null;
  return state.value.finalized ? "ended" : "running";
}

export const VIBE_OWN_WORK: AcpOwnWork = {
  started: startedWork,
  state: (sessionId, id, item) => (SUBAGENT.test(id) ? subagentState(id, item) : commandState(sessionId, id)),
};
