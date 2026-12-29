import { isAgentRuntimeSilentTurn } from "../ipc-agent-runtime";
import { copyJsonArray } from "../json-value";
import { isDynamicRecord } from "../runtime-values";
import type { TeamProtocolV8BaseJsonValue } from "./v8-base";

function v1Entry(entry: TeamProtocolV8BaseJsonValue): TeamProtocolV8BaseJsonValue {
  if (!isDynamicRecord(entry)) return entry;
  const { botId, turnId, since, retry } = entry;
  if (botId === undefined || turnId === undefined || since === undefined || retry === undefined) return entry;
  return { botId, turnId, since, retry };
}

function isV1Entry(entry: TeamProtocolV8BaseJsonValue): boolean {
  return isDynamicRecord(entry) && isAgentRuntimeSilentTurn({ ...entry, agentId: entry.botId });
}

function v1Entries(entries: unknown, sending: boolean): TeamProtocolV8BaseJsonValue {
  if (!Array.isArray(entries)) throw new Error("Invalid silent turns.");
  const json: TeamProtocolV8BaseJsonValue[] = copyJsonArray(entries);
  const projected = json.map(v1Entry);
  return sending ? projected.filter(isV1Entry) : projected;
}

export function withRuntimeSnapshotSilentTurns(
  projected: TeamProtocolV8BaseJsonValue,
  source: unknown,
  sending = false,
): TeamProtocolV8BaseJsonValue {
  if (!isDynamicRecord(projected) || projected.type !== "runtime-snapshot" || !isDynamicRecord(source)) {
    return projected;
  }
  const snapshot = projected.snapshot;
  const fromSnapshot = source.snapshot;
  if (!isDynamicRecord(snapshot) || !isDynamicRecord(fromSnapshot) || fromSnapshot.silentTurns === undefined) {
    return projected;
  }
  return {
    ...projected,
    snapshot: { ...snapshot, silentTurns: v1Entries(fromSnapshot.silentTurns, sending) },
  };
}
