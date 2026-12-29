import { isRoutineFailureHold, ROUTINE_FAILURE_KINDS, type RoutineFailureHold } from "../ipc-routines";
import { isDynamicRecord, isOneOf } from "../runtime-values";
import {
  adminRoute,
  count,
  fields,
  identifier,
  list,
  nullable,
  type OptionalRouteCodec,
  oneOf,
  string,
} from "./admin-wire";

export const ROUTINE_FAILURE_HOLDS_ROUTES = {
  list: "/v1/routine-failure-holds",
} as const;

const hold = fields({
  routineId: identifier,
  state: oneOf("slowed", "paused"),
  kind: string(40),
  failures: count,
  nextAt: nullable(string(80)),
});
const holds = fields({ routines: list(hold, 10_000) });

export const ROUTINE_FAILURE_HOLDS_CODECS: ReadonlyMap<string, OptionalRouteCodec> = new Map([
  [ROUTINE_FAILURE_HOLDS_ROUTES.list, adminRoute(fields({ agentId: identifier }), holds)],
]);

export interface RoutineFailureHoldEntry {
  routineId: string;
  hold: RoutineFailureHold;
}

export function decodeRoutineFailureHolds(value: unknown): RoutineFailureHoldEntry[] {
  const decoded = holds(value);
  if (!isDynamicRecord(decoded) || !Array.isArray(decoded.routines)) throw new Error("Invalid routine failure holds.");
  return decoded.routines.map((entry) => {
    if (!isDynamicRecord(entry)) throw new Error("Invalid routine failure hold.");
    const { routineId, state, failures, nextAt } = entry;
    const kind = isOneOf(ROUTINE_FAILURE_KINDS, entry.kind) ? entry.kind : "other";
    const shown = { state, kind, failures, nextAt };
    if (typeof routineId !== "string" || !isRoutineFailureHold(shown)) throw new Error("Invalid routine failure hold.");
    return { routineId, hold: shown };
  });
}
