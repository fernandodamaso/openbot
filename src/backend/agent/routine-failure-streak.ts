import { type AgentProviderId, isAgentProvider } from "@openbot/contracts/agent-providers";
import { ROUTINE_FAILURE_KINDS, type RoutineFailureKind } from "@openbot/contracts/ipc";
import { isDynamicRecord, isNumber, isString } from "@openbot/contracts/runtime-values";
import { type CauseCode, isCauseCode } from "@openbot/telemetry";
import { readCommandResults } from "../database/database-core";
import type { OpenBotDatabase } from "../openbot-database";
import type { RunAccount } from "./usage-limit-gate";

export interface RoutineRunsOn extends RunAccount {
  choice: string;
  limitEndsAt: number | null;
}

export interface RoutineFailure {
  cause: CauseCode;
  reported: boolean;
  scheduledFor: string;
  runsOn: RoutineRunsOn | null;
}

export interface RoutineFailureStreak {
  routineUpdatedAt: string;
  kind: RoutineFailureKind;
  cause: CauseCode;
  count: number;
  countedRunAt: string | null;
  firstAt: string;
  kindCount: number;
  kindSince: string;
  provider: AgentProviderId | null;
  accountId: string | null;
  choice: string | null;
  holdUntil: string | null;
  pausedAt: string | null;
}

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const SLOW_AFTER_FAILURES = 3;
const SHORT_STEPS = [15 * MINUTE, 30 * MINUTE, HOUR];
const LONGEST_HOLD = 12 * HOUR;
const LONG_STEPS = [30 * MINUTE, HOUR, 2 * HOUR, 4 * HOUR, 8 * HOUR, LONGEST_HOLD];
const ANY_KIND_PAUSE = { failures: 10, ms: 14 * DAY };
const RULES: Record<RoutineFailureKind, { steps: readonly number[]; failures: number; ms: number }> = {
  "sign-in": { steps: LONG_STEPS, failures: 3, ms: DAY },
  billing: { steps: LONG_STEPS, failures: 3, ms: DAY },
  model: { steps: LONG_STEPS, failures: 3, ms: DAY },
  other: { steps: LONG_STEPS, failures: 5, ms: 3 * DAY },
  reported: { steps: SHORT_STEPS, failures: 7, ms: 7 * DAY },
  temporary: { steps: SHORT_STEPS, ...ANY_KIND_PAUSE },
};
const KIND_OF_CAUSE: Partial<Record<CauseCode, RoutineFailureKind>> = {
  authentication: "sign-in",
  billing: "billing",
  model_not_found: "model",
  network: "temporary",
  timeout: "temporary",
  stalled: "temporary",
  rate_limit: "temporary",
  usage_limit: "temporary",
  provider_unavailable: "temporary",
  provider_internal_error: "temporary",
  provider_exited: "temporary",
  empty_answer: "temporary",
  cancelled: "temporary",
};

function routineFailureKind(failure: Pick<RoutineFailure, "cause" | "reported">): RoutineFailureKind {
  return failure.reported ? "reported" : (KIND_OF_CAUSE[failure.cause] ?? "other");
}

function holdEnd(
  kind: RoutineFailureKind,
  count: number,
  countedRunAt: string,
  failure: RoutineFailure,
  now: Date,
): string {
  const { steps } = RULES[kind];
  const step = steps[Math.min(count - SLOW_AFTER_FAILURES, steps.length - 1)] ?? 0;
  const end = Date.parse(countedRunAt) + step;
  const limitEndsAt = failure.cause === "usage_limit" ? (failure.runsOn?.limitEndsAt ?? null) : null;
  const limitEndsFirst = limitEndsAt !== null && limitEndsAt > now.getTime() && limitEndsAt < end;
  return new Date(limitEndsFirst ? limitEndsAt : end).toISOString();
}

export function nextFailureStreak(
  previous: RoutineFailureStreak | null,
  failure: RoutineFailure,
  routineUpdatedAt: string,
  now: Date,
): RoutineFailureStreak {
  const kind = routineFailureKind(failure);
  const at = now.toISOString();
  const sameKind = previous?.kind === kind ? previous : null;
  const lastRunAt = previous?.countedRunAt ?? null;
  const retried = lastRunAt !== null && Date.parse(failure.scheduledFor) <= Date.parse(lastRunAt);
  const countedRunAt = retried ? lastRunAt : failure.scheduledFor;
  const added = retried ? 0 : 1;
  const count = (previous?.count ?? 0) + added;
  return {
    routineUpdatedAt,
    kind,
    cause: failure.cause,
    count,
    countedRunAt,
    firstAt: previous?.firstAt ?? at,
    kindCount: sameKind ? sameKind.kindCount + added : 1,
    kindSince: sameKind?.kindSince ?? at,
    provider: failure.runsOn?.provider ?? null,
    accountId: failure.runsOn?.accountId ?? null,
    choice: failure.runsOn?.choice ?? null,
    holdUntil: count < SLOW_AFTER_FAILURES ? null : holdEnd(kind, count, countedRunAt, failure, now),
    pausedAt: null,
  };
}

export function pausesRoutine(streak: RoutineFailureStreak, now: Date): boolean {
  const { failures, ms } = RULES[streak.kind];
  const lasted = (since: string) => now.getTime() - Date.parse(since);
  return (
    (streak.kindCount >= failures && lasted(streak.kindSince) >= ms) ||
    (streak.count >= ANY_KIND_PAUSE.failures && lasted(streak.firstAt) >= ANY_KIND_PAUSE.ms)
  );
}

export function fixedByOtherModel(streak: RoutineFailureStreak): boolean {
  return streak.kind === "sign-in" || streak.kind === "billing" || streak.kind === "model";
}

export function slowsRoutine(streak: RoutineFailureStreak): boolean {
  return streak.pausedAt === null && streak.holdUntil !== null;
}

export function withoutIdleHold(streak: RoutineFailureStreak, nextRunAt: string): RoutineFailureStreak {
  const delaysRun = streak.holdUntil !== null && Date.parse(nextRunAt) < Date.parse(streak.holdUntil);
  return delaysRun ? streak : { ...streak, holdUntil: null };
}

export function heldUntil({ holdUntil }: RoutineFailureStreak, now: Date): string | null {
  return holdUntil !== null && Date.parse(holdUntil) - now.getTime() <= LONGEST_HOLD ? holdUntil : null;
}

export function holdsRoutine(streak: RoutineFailureStreak, now: Date): boolean {
  const until = streak.pausedAt === null ? heldUntil(streak, now) : null;
  return until !== null && Date.parse(until) > now.getTime();
}

export function aheadOfClock(streak: RoutineFailureStreak, now: Date): boolean {
  if (streak.pausedAt !== null) return false;
  const isAhead = (time: string | null) => time !== null && Date.parse(time) > now.getTime();
  return (
    [streak.countedRunAt, streak.firstAt, streak.kindSince].some(isAhead) ||
    (streak.holdUntil !== null && heldUntil(streak, now) === null)
  );
}

function streakKey(routineId: string): string {
  return `routine:failure-streak:${routineId}`;
}

function savedStreak(value: unknown): RoutineFailureStreak | null {
  if (!isDynamicRecord(value)) return null;
  const { routineUpdatedAt, cause, count, countedRunAt, firstAt, kindCount, kindSince, holdUntil, pausedAt } = value;
  const kind = ROUTINE_FAILURE_KINDS.find((known) => known === value.kind);
  if (
    !kind ||
    !isCauseCode(cause) ||
    !isString(routineUpdatedAt) ||
    !isNumber(count) ||
    !isString(firstAt) ||
    !isNumber(kindCount) ||
    !isString(kindSince)
  )
    return null;
  return {
    routineUpdatedAt,
    kind,
    cause,
    count,
    countedRunAt: isString(countedRunAt) ? countedRunAt : null,
    firstAt,
    kindCount,
    kindSince,
    provider: isAgentProvider(value.provider) ? value.provider : null,
    accountId: isString(value.accountId) ? value.accountId : null,
    choice: isString(value.choice) ? value.choice : null,
    holdUntil: isString(holdUntil) ? holdUntil : null,
    pausedAt: isString(pausedAt) ? pausedAt : null,
  };
}

type StreakRoutine = { id: string; updatedAt: string };

export class RoutineFailureStreaks {
  constructor(private readonly database: OpenBotDatabase) {}

  of(routine: StreakRoutine): RoutineFailureStreak | null {
    const streak = savedStreak(this.database.commandResult(streakKey(routine.id)));
    return streak?.routineUpdatedAt === routine.updatedAt ? streak : null;
  }

  ofEach(routines: readonly StreakRoutine[]): ReadonlyMap<string, RoutineFailureStreak> {
    const saved = readCommandResults(
      this.database.connection,
      routines.map((routine) => streakKey(routine.id)),
    );
    return new Map(
      routines.flatMap((routine) => {
        const streak = savedStreak(saved.get(streakKey(routine.id)));
        return streak?.routineUpdatedAt === routine.updatedAt ? [[routine.id, streak] as const] : [];
      }),
    );
  }

  save(routineId: string, streak: RoutineFailureStreak): void {
    const key = streakKey(routineId);
    this.database.deleteEventsAndReceipt(key);
    this.database.dispatch(
      key,
      [
        {
          aggregateType: "routine-run",
          aggregateId: routineId,
          eventType: "routine.failure-streak",
          payload: { ...streak },
        },
      ],
      () => ({ ...streak }),
    );
  }

  clear(routineId: string): boolean {
    const key = streakKey(routineId);
    if (this.database.commandResult(key) === undefined) return false;
    this.database.deleteEventsAndReceipt(key);
    return true;
  }
}
