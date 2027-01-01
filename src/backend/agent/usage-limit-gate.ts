import { INPUT_LIMITS } from "@openbot/contracts/input-limits";
import type { AgentEvent, AgentRuntimeSnapshot, AgentSummary } from "@openbot/contracts/ipc";
import type { CauseCode } from "@openbot/telemetry";
import { Effect, Exit, Schema, Scope } from "effect";
import type { AgentProvider } from "../agent-client";
import type { AgentStore } from "../agent-store";
import { causeHelpers } from "../effect-boundary";
import { isRecord } from "../protocol";
import type { ModelAccountUsage } from "./account-usage";
import { ModelRecovery, type ReturnCheck, refusedWindowReset, spentWindowReset } from "./model-recovery";
import { codexWorkspaceCreditsText, isGeminiKeyCreditsDepleted } from "./provider-diagnostics";
import { agentProviderAccount as accountOf } from "./thread-items";

export const USAGE_LIMIT_METHOD = "openbot/usageLimit";

export interface UsageLimitReset {
  resetsAt: number | null;
  spendLimit?: boolean;
}

export function readUsageLimitReset(params: unknown): UsageLimitReset {
  if (!isRecord(params) || typeof params.resetsAt !== "number") return { resetsAt: null };
  return { resetsAt: params.resetsAt, spendLimit: params.spendLimit === true };
}

export const RATE_LIMIT_RETRY_METHOD = "openbot/rateLimitRetry";

export const BACKUP_WAIT_RETURN_CAUSE = "backup-wait";

export function returnsAfterProviderError(cause: string | undefined): boolean {
  return cause === "provider-error" || cause === BACKUP_WAIT_RETURN_CAUSE;
}

const USAGE_LIMIT_RECHECK_MS = 15 * 60_000;

const BLIND_RECHECK_MAX_MS = 60 * 60_000;

const FULL_READING_MAX_AGE_MS = 60 * 60_000;

const RESET_GRACE_MS = 30_000;

const PROVIDER_FAILURE_HOLD_MS = 10 * 60_000;

const HELD_BACKUP_TRIAL_MS = 5 * 60_000;

const REFUSED_CREDENTIAL_HOLD_MAX_MS = 60 * 60_000;

const REFUSALS_UNTIL_REMOVED = 2;

const MOVE_UP_HOLD_MAX_MS = 4 * 60 * 60_000;

const ACCOUNT_REFUSALS: ReadonlySet<CauseCode> = new Set(["authentication", "model_not_found"]);

const TURN_FAILURE_CAUSES: ReadonlySet<CauseCode> = new Set([
  "provider_unavailable",
  "provider_internal_error",
  "network",
  "timeout",
  "invalid_request",
  "empty_answer",
  "provider_exited",
  "stalled",
]);

const BRIEF_FAILURE_CAUSES: ReadonlySet<CauseCode> = new Set([...TURN_FAILURE_CAUSES, "rate_limit"]);

const MAX_TIMER_MS = 2_147_483_647;

const RETURN_READ_TIMEOUT_MS = 10_000;

export interface UsageLimitHooks {
  usesRunner?(agent: AgentSummary, limit: UsageLimitKey): boolean;
  runnerLimit?(agent: AgentSummary): UsageLimitKey | undefined;
  emit(event: AgentEvent): void;
  emitRuntimeSnapshot(): void;
  scheduleDrain(agentId: string): void;
  readUsage(
    provider: AgentProvider,
    model: string,
    accountId: string | null,
  ): Effect.Effect<ModelAccountUsage | null, UsageReadFailed>;
  held(agentIds: readonly string[], accountId: string | null): Effect.Effect<void>;
  waits(agentId: string, accountId: string | null): boolean;
  paused(agentId: string, deliveryIds: readonly string[]): Effect.Effect<void>;
  released(limit: UsageLimitKey): Effect.Effect<void>;
  signInCoversAccount(provider: AgentProvider): boolean;
  readsUsage(provider: AgentProvider): boolean;
  offeredNoMore(limit: UsageLimitKey): void;
  credentialChanged?(provider: AgentProvider, accountId: string | null): void;
  sharedModels(limit: UsageLimitKey): readonly string[];
}

export interface UsageLimitGateOptions {
  store: AgentStore;
  hooks: UsageLimitHooks;
}

export interface UsageLimitKey {
  provider: AgentProvider;
  accountId: string | null;
  model: string;
}

export type RunAccount = Pick<UsageLimitKey, "provider" | "accountId">;

const RUNNER_ACCOUNT = "runner:";

export function isRunnerAccount(accountId: string | null): boolean {
  return accountId?.startsWith(RUNNER_ACCOUNT) === true;
}

export function runAccountOf(agent: {
  provider: AgentProvider;
  providerAccountId?: string | undefined;
  runnerId?: string | undefined;
}): RunAccount {
  if (agent.runnerId) return { provider: agent.provider, accountId: `${RUNNER_ACCOUNT}${agent.runnerId}` };
  return { provider: agent.provider, accountId: accountOf(agent) };
}

function homeLimitOf(agent: AgentSummary): UsageLimitKey {
  return { provider: agent.provider, accountId: accountOf(agent), model: agent.model };
}

export function runnerLimitOf(agent: AgentSummary | null | undefined): UsageLimitKey | undefined {
  return agent?.runnerId ? { ...runAccountOf(agent), model: agent.model } : undefined;
}

export function runAccountKey({ provider, accountId }: RunAccount): string {
  return JSON.stringify([provider, accountId]);
}

interface ProviderFailure extends UsageLimitKey {
  onlyAgentId: string | null;
  noAnswer: boolean;
  failedAt: number;
  endsAt: number;
  spent: boolean;
  refused: boolean;
  notOffered: boolean;
  unlicensed: boolean;
  accountDisabled: boolean;
  reason: { agentId: string; text: string } | null;
  usageLimit: boolean;
  fixedHold: boolean;
  brief: boolean;
  timer: ReturnType<typeof setTimeout>;
}

interface MoveUp {
  key: string;
  at: number;
  failed: boolean;
}

interface MoveUpHold {
  failures: number;
  startedAt: number;
  endsAt: number;
}

export type HigherBackupCheck = ReturnCheck | "unproven";

interface Refusal {
  count: number;
  endsAt: number;
}

interface RefusalStreak {
  holds: number;
  inRow: number;
}

interface UsageLimit extends UsageLimitKey {
  resetsAt: number | null;
  spendLimit: boolean;
  resetFromUsage: boolean;
  readBlind: boolean;
  unannounced: boolean;
  backupWait: boolean;
  providerTexts: Map<string, string>;
  creditsRefused: boolean;
  timer: ReturnType<typeof setTimeout> | null;
}

export class UsageLimitGate {
  readonly #store: AgentStore;
  readonly #hooks: UsageLimitHooks;
  readonly #limits = new Map<string, UsageLimit>();
  #scope = Scope.makeUnsafe();
  readonly #announced = new Set<AgentProvider>();
  readonly #failures = new Map<string, ProviderFailure>();
  readonly #emptySavedKeys = new Set<string>();
  readonly #refusals = new Map<string, Refusal>();
  readonly #removals = new Map<string, ProviderFailure>();
  readonly #refusalStreaks = new Map<string, RefusalStreak>();
  readonly #tries = new Map<string, string>();
  readonly #choices = new Map<string, { key: string; at: number }>();
  readonly #lastAttempts = new Map<string, number>();
  readonly #trials = new Map<string, string>();
  readonly #readReleased = new Map<string, number>();
  readonly #blindRechecks = new Map<string, number>();
  readonly #fullWindows = new Map<string, number>();
  #accountChanges = 0;
  readonly #movesUp = new Map<string, MoveUp>();
  readonly #moveUpHolds = new Map<string, MoveUpHold>();
  readonly #turnFailedAt = new Map<string, number>();
  readonly #recovery: ModelRecovery;

  constructor(options: UsageLimitGateOptions) {
    this.#store = options.store;
    this.#hooks = options.hooks;
    this.#recovery = new ModelRecovery({
      hooks: {
        readUsage: (limit) => options.hooks.readUsage(limit.provider, limit.model, limit.accountId),
        readsUsage: (provider) => options.hooks.readsUsage(provider),
        available: (limit) => options.hooks.released(limit),
      },
    });
  }

  mayDrain(agentId: string): boolean {
    const agent = this.#agent(agentId);
    return !agent || !this.#limits.has(limitKey(agent.provider, accountOf(agent), agent.model));
  }

  atLimit(limit: UsageLimitKey): boolean {
    return this.#limits.has(limitKey(limit.provider, limit.accountId, limit.model));
  }

  waitsForSpendReset(agentId: string): boolean {
    const agent = this.#agent(agentId);
    return (
      agent !== undefined &&
      this.#limits.get(limitKey(agent.provider, accountOf(agent), agent.model))?.spendLimit === true
    );
  }

  waitsForBackup(agentId: string): boolean {
    const agent = this.#agent(agentId);
    return (
      agent !== undefined &&
      this.#limits.get(limitKey(agent.provider, accountOf(agent), agent.model))?.backupWait === true
    );
  }

  retry(agentId: string, limit = this.#ownLimit(agentId)): void {
    if (!limit) return;
    const key = limitKey(limit.provider, limit.accountId, limit.model);
    if (this.#limits.has(key)) this.#tries.set(agentId, key);
  }

  #ownLimit(agentId: string): UsageLimitKey | undefined {
    const agent = this.#agent(agentId);
    return agent && homeLimitOf(agent);
  }

  chosen(agentId: string, limit: UsageLimitKey): void {
    const key = limitKey(limit.provider, limit.accountId, limit.model);
    this.#movesUp.delete(agentId);
    this.#choices.set(agentId, { key, at: Date.now() });
    if (this.isFailed(limit, agentId) && !this.#limits.has(key)) this.#tries.set(agentId, key);
  }

  passesOver(agentId: string): boolean {
    const agent = this.#agent(agentId);
    if (!agent) return false;
    const limit = { provider: agent.provider, accountId: accountOf(agent), model: agent.model };
    const key = limitKey(limit.provider, limit.accountId, limit.model);
    const move = this.#movesUp.get(agentId);
    const failedMoveUp = move?.key === key && move.failed;
    return (failedMoveUp || this.isFailed(limit, agentId)) && this.#tries.get(agentId) !== key;
  }

  failedWithoutLimit(agentId: string): boolean {
    const agent = this.#agent(agentId);
    if (!agent) return false;
    const limit = { ...runAccountOf(agent), model: agent.model };
    const failure = this.#ownFailure(limit, agentId) ?? this.#failureFor(limit, agentId);
    return (
      failure !== undefined &&
      !failure.usageLimit &&
      !failure.spent &&
      !failure.refused &&
      !failure.notOffered &&
      !failure.unlicensed
    );
  }

  isHeldBriefly(limit: UsageLimitKey, agentId: string): boolean {
    if (
      this.isLimited(limit) ||
      this.isRemoved(limit, agentId) ||
      this.isAccountDisabled(limit) ||
      this.#refusedAccount(limit) !== undefined
    )
      return false;
    const shared = this.#failures.get(limitKey(limit.provider, limit.accountId, limit.model));
    const failures = [shared, this.#ownFailure(limit, agentId)].filter((failure) => failure !== undefined);
    return failures.length > 0 && failures.every((failure) => failure.brief);
  }

  mayTry(agentId: string, limit = this.#ownLimit(agentId)): boolean {
    return limit !== undefined && this.#tries.get(agentId) === limitKey(limit.provider, limit.accountId, limit.model);
  }

  tryStarted(agentId: string, limit = this.#ownLimit(agentId)): void {
    if (!limit || this.mayTry(agentId, limit)) this.#tries.delete(agentId);
  }

  mayTrial(limit: UsageLimitKey, agentId: string | null): boolean {
    const key = limitKey(limit.provider, limit.accountId, limit.model);
    if (this.hasOwnFailure(limit, agentId) || this.#removalFor(limit, agentId)) return false;
    const failure = this.#failures.get(key);
    const held = this.#limits.get(key);
    if (held?.spendLimit || (failure === undefined && !held)) return false;
    if (
      failure !== undefined &&
      (!failure.usageLimit || failure.spent || failure.refused || failure.notOffered || failure.unlicensed)
    )
      return false;
    return (
      !this.#recovery.holds(key) &&
      this.#limits.get(key)?.resetFromUsage !== true &&
      !this.#readsFull(key) &&
      this.#refusedAccount(limit) === undefined &&
      Date.now() - (this.#lastAttempts.get(key) ?? 0) >= HELD_BACKUP_TRIAL_MS
    );
  }

  trialStarted(agentId: string, limit: UsageLimitKey): void {
    if (!this.mayTrial(limit, agentId)) return;
    const key = limitKey(limit.provider, limit.accountId, limit.model);
    this.#lastAttempts.set(key, Date.now());
    this.#trials.set(key, agentId);
    this.#tries.set(agentId, key);
  }

  isLimited(limit: UsageLimitKey): boolean {
    const key = limitKey(limit.provider, limit.accountId, limit.model);
    return this.#limits.has(key) || this.#recovery.holds(key);
  }

  reachedLimit(limit: UsageLimitKey, agentId: string): { endsAt: number | null } | null {
    const held = this.#limits.get(limitKey(limit.provider, limit.accountId, limit.model));
    if (held?.backupWait) return null;
    if (held) return { endsAt: held.resetsAt === null ? null : held.resetsAt * 1_000 + RESET_GRACE_MS };
    return this.isLimited(limit) || this.isUsageLimitFailure(limit, agentId) ? { endsAt: null } : null;
  }

  returnCheck(limit: UsageLimitKey): ReturnCheck {
    return this.#recovery.returnCheck(limitKey(limit.provider, limit.accountId, limit.model), limit);
  }

  limitEndProven(limit: UsageLimitKey): boolean {
    return this.#recovery.endProven(limitKey(limit.provider, limit.accountId, limit.model));
  }

  higherBackupCheck(agentId: string, limit: UsageLimitKey): HigherBackupCheck {
    const key = limitKey(limit.provider, limit.accountId, limit.model);
    const holds = [key, agentHoldKey(key, agentId)].map((holdKey) => this.#moveUpHolds.get(holdKey)?.endsAt ?? 0);
    if (Math.max(...holds) > Date.now()) return "wait";
    const ownFailed = this.#turnFailedAt.has(agentHoldKey(key, agentId));
    if (ownFailed && !this.#recovery.seen(key)) return "unproven";
    const check = this.returnCheck(limit);
    return check === "confirmed" && (ownFailed || this.#recovery.lastFailed(key)) ? "unproven" : check;
  }

  moved(agentId: string, limit: UsageLimitKey, up: boolean): void {
    const key = limitKey(limit.provider, limit.accountId, limit.model);
    if (up) this.#movesUp.set(agentId, { key, at: Date.now(), failed: false });
    else if (this.#movesUp.get(agentId)?.key === key) this.#movesUp.delete(agentId);
  }

  movedUpTo(agentId: string, model: string | null, run?: RunAccount): boolean {
    const key = this.failureKey(agentId, model, run);
    return key !== null && this.#movesUp.get(agentId)?.key === key;
  }

  moveUpFailed(agentId: string, model: string | null, run?: RunAccount, onlyAgent = true): void {
    const key = this.failureKey(agentId, model, run);
    const move = this.#movesUp.get(agentId);
    if (key === null || move?.key !== key || move.failed) return;
    move.failed = true;
    const holdKey = onlyAgent ? agentHoldKey(key, agentId) : key;
    const last = this.#moveUpHolds.get(holdKey);
    if (last && move.at <= last.startedAt) return;
    const failures = (last?.failures ?? 0) + 1;
    const startedAt = Date.now();
    const hold = Math.min(MOVE_UP_HOLD_MAX_MS, PROVIDER_FAILURE_HOLD_MS * 2 ** failures);
    this.#moveUpHolds.set(holdKey, { failures, startedAt, endsAt: startedAt + hold });
  }

  failureKey(agentId: string, model: string | null = null, run?: RunAccount): string | null {
    const agent = this.#agent(agentId);
    if (!agent) return null;
    const { provider, accountId } = run ?? runAccountOf(agent);
    return limitKey(provider, accountId, model ?? agent.model);
  }

  isFailed(limit: UsageLimitKey, agentId: string | null): boolean {
    return this.#failureFor(limit, agentId) !== undefined || this.#refusedAccount(limit) !== undefined;
  }

  hasOwnFailure(limit: UsageLimitKey, agentId: string | null): boolean {
    return this.#ownFailure(limit, agentId) !== undefined;
  }

  endedWithNoAnswer(limit: UsageLimitKey, agentId: string): boolean {
    return this.#ownFailure(limit, agentId)?.noAnswer === true;
  }

  failureReason(limit: UsageLimitKey, agentId: string): string | null {
    const key = limitKey(limit.provider, limit.accountId, limit.model);
    const held = this.#limits.get(key);
    if (held) return held.providerTexts.get(agentId) ?? null;
    const reason = (this.#ownFailure(limit, agentId) ?? this.#failureFor(limit, agentId))?.reason;
    if (reason?.agentId !== agentId) return null;
    return (limit.provider === "codex" ? codexWorkspaceCreditsText(reason.text) : null) ?? reason.text;
  }

  fixedReturnMinutes(limit: UsageLimitKey, agentId: string): number | null {
    const own = this.#ownFailure(limit, agentId);
    const failure = this.#failureFor(limit, agentId);
    if (own && failure !== own) return null;
    if (!failure?.fixedHold || this.isLimited(limit) || this.#refusedAccount(limit) !== undefined) return null;
    const minutes = Math.round((failure.endsAt - Date.now()) / 60_000);
    return minutes === PROVIDER_FAILURE_HOLD_MS / 60_000 ? minutes : null;
  }

  isSpent(limit: UsageLimitKey): boolean {
    const failure = this.#failures.get(limitKey(limit.provider, limit.accountId, limit.model));
    return failure !== undefined && (failure.spent || this.isSavedKeySpent(limit));
  }

  isSavedKeySpent(limit: UsageLimitKey): boolean {
    return this.#emptySavedKeys.has(limitKey(limit.provider, limit.accountId, limit.model));
  }

  #noteSavedKeyAnswer(key: string, provider: AgentProvider, text: string | null): boolean {
    const empty = isGeminiKeyCreditsDepleted(provider, text ?? "");
    if (empty) this.#emptySavedKeys.add(key);
    else this.#emptySavedKeys.delete(key);
    return empty;
  }

  isUnlicensed(limit: UsageLimitKey): boolean {
    return (
      this.#failures.get(limitKey(limit.provider, limit.accountId, limit.model))?.unlicensed === true ||
      this.isAccountDisabled(limit)
    );
  }

  isAccountDisabled(limit: UsageLimitKey): boolean {
    return [...this.#failures.values()].some(
      (failure) =>
        failure.accountDisabled && failure.provider === limit.provider && failure.accountId === limit.accountId,
    );
  }

  isUsageLimitFailure(limit: UsageLimitKey, agentId: string): boolean {
    if (this.hasOwnFailure(limit, agentId)) return false;
    return this.#failures.get(limitKey(limit.provider, limit.accountId, limit.model))?.usageLimit === true;
  }

  backupWaitEnd(backups: readonly UsageLimitKey[], agentId: string): number | null {
    const now = Date.now();
    const ends = backups.flatMap((limit) => {
      const key = limitKey(limit.provider, limit.accountId, limit.model);
      const reached = this.#limits.get(key);
      const failure = this.#failures.get(key);
      const ownFailure = this.#ownFailure(limit, agentId);
      const refusal = this.#refusedAccount(limit);
      const removal = this.#removalFor(limit, agentId);
      if (!reached && !failure && !ownFailure && !refusal && !removal) return [];
      const endsAt = Math.max(
        removal ? Number.POSITIVE_INFINITY : 0,
        failure?.endsAt ?? 0,
        ownFailure?.endsAt ?? 0,
        refusal?.endsAt ?? 0,
        reached ? (reached.resetsAt ?? Number.POSITIVE_INFINITY) * 1_000 : 0,
      );
      return endsAt > now ? [endsAt] : [];
    });
    return ends.length > 0 ? Math.ceil(Math.min(now + PROVIDER_FAILURE_HOLD_MS, ...ends) / 1_000) : null;
  }

  failed(
    agentId: string,
    model: string | null = null,
    resetDelayMs: number | null = null,
    spent = false,
    refused = false,
    notOffered = false,
    reason: string | null = null,
    unlicensed = false,
    usageLimit = false,
    run?: RunAccount,
    cause: CauseCode | null = null,
  ): void {
    const agent = this.#agent(agentId);
    if (!agent) return;
    const { provider, accountId } = run ?? runAccountOf(agent);
    const turnModel = model ?? agent.model;
    const key = limitKey(provider, accountId, turnModel);
    const accountFailure = spent || refused || notOffered || unlicensed || usageLimit || resetDelayMs !== null;
    if (!accountFailure && cause !== null && TURN_FAILURE_CAUSES.has(cause)) {
      this.#turnFailed(agentId, { provider, accountId, model: turnModel }, reason, cause === "empty_answer");
      this.moveUpFailed(agentId, model, run);
      return;
    }
    const savedKeyEmpty = this.#noteSavedKeyAnswer(key, provider, reason);
    const holdKey = agentHoldKey(key, agentId);
    const ownFailure = this.#failures.get(holdKey);
    if (ownFailure) clearTimeout(ownFailure.timer);
    this.#failures.delete(holdKey);
    this.#turnFailedAt.delete(holdKey);
    const previous = this.#failures.get(key);
    const trialAgent = this.#trials.get(key);
    this.#trials.delete(key);
    const trialFailed =
      trialAgent === agentId &&
      previous !== undefined &&
      usageLimit &&
      !spent &&
      !refused &&
      !notOffered &&
      !unlicensed;
    if (!trialFailed)
      this.#recovery.blocked(
        key,
        { provider, accountId, model: turnModel },
        usageLimit || spent,
        resetDelayMs === null ? null : Date.now() + resetDelayMs + RESET_GRACE_MS,
      );
    this.moveUpFailed(agentId, model, run, false);
    if (usageLimit) this.#lastAttempts.set(key, Date.now());
    if (this.#tries.get(agentId) === key) this.#tries.delete(agentId);
    if (previous) clearTimeout(previous.timer);
    const hold = Math.max(
      refused
        ? this.#refusedHold(key, previous?.refused === true && previous.endsAt > Date.now())
        : usageLimit
          ? this.#recovery.untimedHoldMs(key)
          : PROVIDER_FAILURE_HOLD_MS,
      (resetDelayMs ?? 0) + RESET_GRACE_MS,
    );
    const endsAt =
      notOffered || unlicensed
        ? Number.POSITIVE_INFINITY
        : trialFailed
          ? previous.endsAt
          : Math.max(previous?.endsAt ?? 0, Date.now() + hold);
    const failure: ProviderFailure = {
      provider,
      accountId,
      model: turnModel,
      onlyAgentId: null,
      noAnswer: false,
      failedAt: Date.now(),
      endsAt,
      spent: (spent && !savedKeyEmpty) || previous?.spent === true,
      refused: refused || previous?.refused === true,
      notOffered: notOffered || previous?.notOffered === true,
      unlicensed: unlicensed || previous?.unlicensed === true,
      accountDisabled: refused && unlicensed,
      reason: reason ? { agentId, text: reason } : null,
      usageLimit,
      fixedHold:
        previous === undefined &&
        ownFailure === undefined &&
        resetDelayMs === null &&
        !spent &&
        !refused &&
        !notOffered &&
        !unlicensed &&
        !usageLimit,
      brief:
        previous?.brief !== false &&
        !spent &&
        !refused &&
        !notOffered &&
        !unlicensed &&
        !usageLimit &&
        cause !== null &&
        BRIEF_FAILURE_CAUSES.has(cause) &&
        endsAt <= Date.now() + PROVIDER_FAILURE_HOLD_MS,
      timer: this.#armFailure(key, endsAt),
    };
    this.#failures.set(key, failure);
    if (usageLimit && !failure.spent && !failure.refused && !failure.notOffered && !failure.unlicensed) {
      const reset = resetDelayMs === null ? null : (Date.now() + resetDelayMs) / 1_000;
      Effect.runFork(this.#readHeldFailure(key, failure, reset).pipe(Effect.forkIn(this.#scope)));
    }
    this.#hooks.emitRuntimeSnapshot();
  }

  #turnFailed(agentId: string, limit: UsageLimitKey, reason: string | null, noAnswer: boolean): void {
    const key = limitKey(limit.provider, limit.accountId, limit.model);
    const holdKey = agentHoldKey(key, agentId);
    const previous = this.#failures.get(holdKey);
    if (previous) clearTimeout(previous.timer);
    if (this.#trials.get(key) === agentId) this.#trials.delete(key);
    if (this.#tries.get(agentId) === key) this.#tries.delete(agentId);
    const failedAt = Date.now();
    this.#turnFailedAt.set(holdKey, failedAt);
    const endsAt = failedAt + PROVIDER_FAILURE_HOLD_MS;
    this.#failures.set(holdKey, {
      ...limit,
      onlyAgentId: agentId,
      noAnswer,
      failedAt,
      endsAt,
      spent: false,
      refused: false,
      notOffered: false,
      unlicensed: false,
      accountDisabled: false,
      reason: reason ? { agentId, text: reason } : null,
      usageLimit: false,
      fixedHold: previous === undefined,
      brief: true,
      timer: this.#armFailure(holdKey, endsAt),
    });
    this.#hooks.emitRuntimeSnapshot();
  }

  #ownFailure(limit: UsageLimitKey, agentId: string | null): ProviderFailure | undefined {
    if (agentId === null) return undefined;
    return this.#failures.get(agentHoldKey(limitKey(limit.provider, limit.accountId, limit.model), agentId));
  }

  #failureFor(limit: UsageLimitKey, agentId: string | null): ProviderFailure | undefined {
    return (
      this.#failures.get(limitKey(limit.provider, limit.accountId, limit.model)) ??
      this.#ownFailure(limit, agentId) ??
      this.#removalFor(limit, agentId)
    );
  }

  refused(
    agentId: string,
    cause: CauseCode,
    balanceEmpty: boolean,
    model: string | null = null,
    run?: RunAccount,
  ): void {
    const key = this.failureKey(agentId, model, run);
    if (key === null) return;
    const block = { failures: 0, startedAt: Date.now(), endsAt: Number.POSITIVE_INFINITY };
    const movedUp = this.movedUpTo(agentId, model, run);
    if (balanceEmpty || (movedUp && ACCOUNT_REFUSALS.has(cause))) this.#moveUpHolds.set(key, block);
    else if (movedUp && cause === "invalid_request") this.#moveUpHolds.set(agentHoldKey(key, agentId), block);
  }

  notOffered(
    agentId: string,
    model: string | null = null,
    reason: string | null = null,
    run?: RunAccount,
    temporary = false,
  ): void {
    const agent = this.#agent(agentId);
    if (!agent) return;
    const { provider, accountId } = run ?? runAccountOf(agent);
    const limit = { provider, accountId, model: model ?? agent.model };
    const key = limitKey(provider, accountId, limit.model);
    const previous = this.#failures.get(key);
    const held = previous?.notOffered === true && previous.endsAt > Date.now();
    this.failed(agentId, model, null, false, false, true, reason, false, false, run);
    const failure = this.#failures.get(key);
    if (!failure) return;
    const last = this.#refusalStreaks.get(key);
    const streak = { holds: (last?.holds ?? 0) + (held ? 0 : 1), inRow: (last?.inRow ?? 0) + 1 };
    this.#refusalStreaks.set(key, streak);
    const removed = this.offersNoMore(limit);
    if (!failure.unlicensed) {
      clearTimeout(failure.timer);
      if (removed && !held && !temporary) {
        this.#failures.delete(key);
        this.#removals.set(key, failure);
      } else {
        const holdMs = temporary ? PROVIDER_FAILURE_HOLD_MS * 2 ** (streak.holds - 1) : PROVIDER_FAILURE_HOLD_MS;
        failure.endsAt = Date.now() + Math.min(REFUSED_CREDENTIAL_HOLD_MAX_MS, holdMs);
        failure.timer = this.#armFailure(key, failure.endsAt);
      }
    }
    if (removed) this.#hooks.offeredNoMore(limit);
  }

  readonly releaseUnlisted = Effect.fn("UsageLimitGate.releaseUnlisted")(function* (
    this: UsageLimitGate,
    provider: AgentProvider,
    unlisted: (limit: UsageLimitKey) => boolean,
  ) {
    for (const [key, removal] of [...this.#removals]) {
      if (removal.provider !== provider || !unlisted(removal)) continue;
      this.#refusalStreaks.delete(key);
      yield* this.#releaseRemoval(key);
    }
  }).bind(this);

  readonly #releaseRemoval = Effect.fn("UsageLimitGate.releaseRemoval")(function* (this: UsageLimitGate, key: string) {
    const removal = this.#removals.get(key);
    if (!removal) return;
    this.#removals.delete(key);
    this.#hooks.emitRuntimeSnapshot();
    yield* this.#hooks.released({ provider: removal.provider, accountId: removal.accountId, model: removal.model });
  });

  #removalFor(limit: UsageLimitKey, agentId: string | null): ProviderFailure | undefined {
    const removal = this.#removals.get(limitKey(limit.provider, limit.accountId, limit.model));
    return removal && !this.#chosenAfter(limit, agentId, removal.failedAt) ? removal : undefined;
  }

  #chosenAfter(limit: UsageLimitKey, agentId: string | null, refusedAt: number): boolean {
    const choice = agentId === null ? undefined : this.#choices.get(agentId);
    return (
      choice !== undefined &&
      choice.key === limitKey(limit.provider, limit.accountId, limit.model) &&
      choice.at > refusedAt
    );
  }

  isRemoved(limit: UsageLimitKey, agentId: string): boolean {
    return this.#removalFor(limit, agentId) !== undefined;
  }

  removedBefore(limit: UsageLimitKey, agentId: string, chosenAt: number): boolean {
    const key = limitKey(limit.provider, limit.accountId, limit.model);
    const removal = this.#removals.get(key);
    return (
      removal !== undefined &&
      removal.failedAt < chosenAt &&
      !this.isLimited(limit) &&
      !this.#failures.has(key) &&
      !this.hasOwnFailure(limit, agentId) &&
      this.#refusedAccount(limit) === undefined
    );
  }

  offersNoMoreTo(limit: UsageLimitKey, agentId: string): boolean {
    const key = limitKey(limit.provider, limit.accountId, limit.model);
    const failure = this.#failures.get(key);
    const refusal = failure?.notOffered ? failure : this.#removals.get(key);
    return this.offersNoMore(limit) && !(refusal && this.#chosenAfter(limit, agentId, refusal.failedAt));
  }

  offersNoMore(limit: UsageLimitKey): boolean {
    const key = limitKey(limit.provider, limit.accountId, limit.model);
    return (
      this.#removals.has(key) ||
      (this.#failures.get(key)?.notOffered === true &&
        (this.#refusalStreaks.get(key)?.inRow ?? 0) >= REFUSALS_UNTIL_REMOVED)
    );
  }

  #refusedHold(key: string, held: boolean): number {
    const now = Date.now();
    const last = this.#refusals.get(key);
    const count = !last || last.endsAt + REFUSED_CREDENTIAL_HOLD_MAX_MS < now ? 1 : held ? last.count : last.count + 1;
    const hold = Math.min(REFUSED_CREDENTIAL_HOLD_MAX_MS, PROVIDER_FAILURE_HOLD_MS * 2 ** (count - 1));
    this.#refusals.set(key, { count, endsAt: Math.max(last?.endsAt ?? 0, now + hold) });
    return hold;
  }

  #armFailure(key: string, endsAt: number): ReturnType<typeof setTimeout> {
    return setTimeout(
      () => {
        const failure = this.#failures.get(key);
        if (failure && failure.endsAt > Date.now()) failure.timer = this.#armFailure(key, failure.endsAt);
        else Effect.runFork(this.#releaseFailure(key).pipe(Effect.forkIn(this.#scope)));
      },
      Math.min(MAX_TIMER_MS, endsAt - Date.now()),
    );
  }

  limitedAgents(): NonNullable<AgentRuntimeSnapshot["usageLimits"]> {
    return this.#store.list().flatMap((agent) => {
      const { provider, accountId, model } = this.#hooks.runnerLimit?.(agent) ?? homeLimitOf(agent);
      const limit = this.#limits.get(limitKey(provider, accountId, model));
      return limit ? [{ agentId: agent.id, resetsAt: limit.resetsAt }] : [];
    });
  }

  limitedModels(): NonNullable<AgentRuntimeSnapshot["usageLimitedModels"]> {
    return [...this.#limits.values()]
      .filter((limit) => !isRunnerAccount(limit.accountId))
      .slice(0, INPUT_LIMITS.agents)
      .map((limit) => ({
        provider: limit.provider,
        model: limit.model,
        ...(limit.accountId ? { providerAccountId: limit.accountId } : {}),
      }));
  }

  failedModels(): NonNullable<AgentRuntimeSnapshot["failedModels"]> {
    return [...new Map([...this.#removals, ...this.#failures]).values()]
      .filter((failure) => failure.onlyAgentId === null && !isRunnerAccount(failure.accountId))
      .slice(0, INPUT_LIMITS.agents)
      .map((failure) => ({
        provider: failure.provider,
        model: failure.model,
        ...(failure.accountId ? { providerAccountId: failure.accountId } : {}),
      }));
  }

  agentFailedModels(): NonNullable<AgentRuntimeSnapshot["agentFailedModels"]> {
    const agentIds = new Set(this.#store.list().map((agent) => agent.id));
    return [...this.#failures.values()]
      .flatMap(({ onlyAgentId, provider, model, accountId }) =>
        onlyAgentId === null || !agentIds.has(onlyAgentId) || isRunnerAccount(accountId)
          ? []
          : [{ agentId: onlyAgentId, provider, model, ...(accountId ? { providerAccountId: accountId } : {}) }],
      )
      .slice(0, INPUT_LIMITS.hostAgents);
  }

  readonly reached = Effect.fn("UsageLimitGate.reached")(function* (
    this: UsageLimitGate,
    agentId: string,
    resetsAt: number | null,
    model: string | null = null,
    run?: RunAccount,
    backupWait = false,
    creditsRefused = false,
    providerText: string | null = null,
    pausedDeliveryIds: readonly string[] = [],
    spendLimit = false,
  ) {
    const agent = this.#agent(agentId);
    if (!agent) return;
    const { provider, accountId } = run ?? runAccountOf(agent);
    const turnModel = model ?? agent.model;
    const key = limitKey(provider, accountId, turnModel);
    this.#noteSavedKeyAnswer(key, provider, providerText);
    this.#turnFailedAt.delete(agentHoldKey(key, agentId));
    const trialFailed = !spendLimit && this.#trials.get(key) === agentId && this.#limits.has(key);
    this.#trials.delete(key);
    this.#lastAttempts.set(key, Date.now());
    const held = this.#limits.get(key);
    const limit = held ?? {
      provider,
      accountId,
      model: turnModel,
      resetsAt: null,
      spendLimit: false,
      resetFromUsage: false,
      readBlind: false,
      unannounced: false,
      backupWait,
      creditsRefused: false,
      providerTexts: new Map<string, string>(),
      timer: null,
    };
    if (providerText) limit.providerTexts.set(agentId, providerText);
    else limit.providerTexts.delete(agentId);
    if (creditsRefused) limit.creditsRefused = true;
    limit.backupWait = backupWait && (held?.backupWait ?? true);
    const future = (value: number | null) => (value !== null && value * 1_000 > Date.now() ? value : null);
    const previous = future(limit.resetsAt);
    const named = trialFailed || (limit.spendLimit && previous !== null && !spendLimit) ? null : future(resetsAt);
    limit.resetsAt = named ?? previous;
    if (named !== null || previous === null) limit.spendLimit = spendLimit && named !== null;
    if (named !== null) limit.resetFromUsage = false;
    if (!trialFailed) this.#blockRecovery(key, { provider, accountId, model: turnModel }, limit.resetsAt);
    const readReleased = this.#readReleased.get(key);
    this.#readReleased.delete(key);
    if (named !== null && readReleased !== undefined && readReleased * 1_000 > Date.now()) {
      limit.readBlind = true;
      this.#blindRechecks.set(key, (this.#blindRechecks.get(key) ?? -1) + 1);
    } else if (limit.resetsAt === null) limit.readBlind = false;
    if (!limit.readBlind) this.#blindRechecks.delete(key);
    this.#limits.set(key, limit);
    this.#arm(key, limit);
    const reached = [limit, ...(limit.backupWait ? [] : this.#holdSharedModels(limit, !trialFailed))];
    yield* this.#hooks.held(
      reached.flatMap((shared) => this.#heldAgents(shared)).map((held) => held.id),
      accountId,
    );
    this.#hooks.emitRuntimeSnapshot();
    if (limit.resetsAt !== null) {
      this.#announce(agentId, limit);
      yield* this.#hooks.paused(agentId, pausedDeliveryIds);
      if (!limit.spendLimit) yield* this.#readStatedLimit(key, limit).pipe(Effect.forkIn(this.#scope));
      return;
    }
    yield* this.#readReset(key, limit).pipe(
      Effect.ensuring(
        Effect.sync(() => {
          if (this.#limits.get(key) === limit) this.#announce(agentId, limit);
        }),
      ),
      Effect.andThen(this.#hooks.paused(agentId, pausedDeliveryIds)),
      Effect.forkIn(this.#scope),
    );
  }).bind(this);

  readonly spentWindowReset = Effect.fn("UsageLimitGate.spentWindowReset")(function* (
    this: UsageLimitGate,
    agentId: string,
    model: string | null = null,
    run?: RunAccount,
  ) {
    const agent = this.#agent(agentId);
    if (!agent) return null;
    const { provider, accountId } = run ?? runAccountOf(agent);
    const usage = yield* this.#hooks.readUsage(provider, model ?? agent.model, accountId).pipe(
      Effect.timeoutOrElse({ duration: RETURN_READ_TIMEOUT_MS, orElse: () => Effect.succeed(null) }),
      Effect.catch(() => Effect.succeed(null)),
    );
    return usage ? spentWindowReset(usage) : null;
  }).bind(this);

  readonly completed = Effect.fn("UsageLimitGate.completed")(function* (
    this: UsageLimitGate,
    agentId: string,
    model: string | null = null,
    run?: RunAccount,
    turnStartedAt: number | null = null,
  ) {
    const agent = this.#agent(agentId);
    if (!agent) return;
    const { provider, accountId } = run ?? runAccountOf(agent);
    const key = limitKey(provider, accountId, model ?? agent.model);
    const holdKey = agentHoldKey(key, agentId);
    const lastOwnFailureAt = Math.max(
      this.#failures.get(holdKey)?.failedAt ?? 0,
      this.#moveUpHolds.get(holdKey)?.startedAt ?? 0,
    );
    const endsOwnHold = turnStartedAt === null || turnStartedAt >= lastOwnFailureAt;
    if (endsOwnHold) yield* this.#releaseFailure(holdKey);
    const provesAfter = (agentKey: string, failedAt: number) =>
      agentKey.startsWith(agentHoldKey(key, "")) && (turnStartedAt === null || turnStartedAt >= failedAt);
    for (const [agentKey, failedAt] of [...this.#turnFailedAt])
      if (provesAfter(agentKey, failedAt)) this.#turnFailedAt.delete(agentKey);
    for (const [agentKey, wait] of [...this.#moveUpHolds])
      if (wait.endsAt !== Number.POSITIVE_INFINITY && provesAfter(agentKey, wait.startedAt))
        this.#moveUpHolds.delete(agentKey);
    if (!this.#recovery.startedBefore(key, turnStartedAt)) {
      this.#readReleased.delete(key);
      this.#blindRechecks.delete(key);
      this.#refusals.delete(key);
      this.#emptySavedKeys.delete(key);
      this.#refusalStreaks.delete(key);
      this.#moveUpHolds.delete(key);
      if (endsOwnHold) this.#moveUpHolds.delete(holdKey);
      if (endsOwnHold && this.#movesUp.get(agentId)?.key === key) this.#movesUp.delete(agentId);
      const proven = { provider, accountId, model: model ?? agent.model };
      if (this.#recovery.proven(key)) yield* this.#hooks.released(proven);
      yield* this.#provenShared(proven, turnStartedAt);
      yield* this.#release(key);
      if (this.#failures.has(key)) yield* this.#releaseFailure(key);
      if (turnStartedAt === null || turnStartedAt >= (this.#removals.get(key)?.failedAt ?? 0))
        yield* this.#releaseRemoval(key);
    }
    if (this.#hooks.signInCoversAccount(provider)) {
      const account = limitKey(provider, accountId, "");
      const provesAccount = (refusedKey: string) =>
        refusedKey.startsWith(account) && !this.#recovery.startedBefore(refusedKey, turnStartedAt);
      for (const refusedKey of [...this.#refusals.keys()])
        if (provesAccount(refusedKey)) this.#refusals.delete(refusedKey);
      for (const [refusedKey, failure] of [...this.#failures])
        if (failure.refused && provesAccount(refusedKey)) yield* this.#releaseFailure(refusedKey);
    }
    if (![...this.#limits.values()].some((limit) => limit.provider === provider)) this.#announced.delete(provider);
  }).bind(this);

  readonly accountReset = Effect.fn("UsageLimitGate.accountReset")(function* (
    this: UsageLimitGate,
    provider: AgentProvider,
    accountId: string | null,
  ) {
    const account = limitKey(provider, accountId, "");
    for (const key of [...this.#readReleased.keys()]) if (key.startsWith(account)) this.#readReleased.delete(key);
    for (const key of [...this.#blindRechecks.keys()]) if (key.startsWith(account)) this.#blindRechecks.delete(key);
    this.#forgetFullWindows(account);
    this.#forgetMoveUps(account);
    for (const limit of this.#recovery.forgetAccount(account)) yield* this.#hooks.released(limit);
    for (const [key, limit] of [...this.#limits])
      if (limit.provider === provider && limit.accountId === accountId) yield* this.#release(key, true);
  }).bind(this);

  readonly credentialChanged = Effect.fn("UsageLimitGate.credentialChanged")(function* (
    this: UsageLimitGate,
    provider: AgentProvider,
    accountId: string | null,
  ) {
    const account = limitKey(provider, accountId, "");
    this.#forgetMoveUps(account);
    for (const limit of this.#recovery.forgetAccount(account)) yield* this.#hooks.released(limit);
    for (const [key, limit] of [...this.#limits])
      if (limit.spendLimit && limit.provider === provider && limit.accountId === accountId)
        yield* this.#release(key, true);
    for (const key of [...this.#refusals.keys()]) if (key.startsWith(account)) this.#refusals.delete(key);
    for (const key of [...this.#refusalStreaks.keys()]) if (key.startsWith(account)) this.#refusalStreaks.delete(key);
    for (const key of [...this.#readReleased.keys()]) if (key.startsWith(account)) this.#readReleased.delete(key);
    for (const key of [...this.#blindRechecks.keys()]) if (key.startsWith(account)) this.#blindRechecks.delete(key);
    this.#forgetFullWindows(account);
    for (const [key, failure] of [...this.#failures])
      if (
        (failure.refused || failure.notOffered || failure.unlicensed || this.#emptySavedKeys.has(key)) &&
        key.startsWith(account)
      )
        yield* this.#releaseFailure(key);
    for (const key of [...this.#emptySavedKeys]) if (key.startsWith(account)) this.#emptySavedKeys.delete(key);
    for (const key of [...this.#removals.keys()]) if (key.startsWith(account)) yield* this.#releaseRemoval(key);
    this.#hooks.credentialChanged?.(provider, accountId);
  }).bind(this);

  readonly signedIn = Effect.fn("UsageLimitGate.signedIn")(function* (
    this: UsageLimitGate,
    provider: AgentProvider,
    accountId: string | null,
  ) {
    const account = limitKey(provider, accountId, "");
    for (const [key, failure] of [...this.#failures])
      if (failure.usageLimit && !failure.spent && key.startsWith(account)) yield* this.#releaseFailure(key);
    yield* this.accountReset(provider, accountId);
    yield* this.credentialChanged(provider, accountId);
  }).bind(this);

  readonly variablesChanged = Effect.fn("UsageLimitGate.variablesChanged")(function* (
    this: UsageLimitGate,
    provider: AgentProvider,
  ) {
    const held = [
      ...this.#limits.values(),
      ...this.#failures.values(),
      ...this.#removals.values(),
      ...this.#recovery.limits(),
    ];
    const accountIds = held.filter((limit) => limit.provider === provider).map((limit) => limit.accountId);
    for (const accountId of new Set([null, ...accountIds])) yield* this.signedIn(provider, accountId);
  }).bind(this);

  readonly dispose = Effect.fn("UsageLimitGate.dispose")(function* (this: UsageLimitGate) {
    for (const limit of this.#limits.values()) if (limit.timer) clearTimeout(limit.timer);
    this.#limits.clear();
    for (const failure of this.#failures.values()) clearTimeout(failure.timer);
    this.#failures.clear();
    this.#removals.clear();
    this.#refusals.clear();
    this.#emptySavedKeys.clear();
    this.#refusalStreaks.clear();
    this.#tries.clear();
    this.#choices.clear();
    this.#lastAttempts.clear();
    this.#trials.clear();
    this.#readReleased.clear();
    this.#blindRechecks.clear();
    this.#fullWindows.clear();
    this.#movesUp.clear();
    this.#moveUpHolds.clear();
    this.#turnFailedAt.clear();
    yield* this.#recovery.dispose();
    this.#announced.clear();
    yield* Scope.close(this.#scope, Exit.void);
    this.#scope = Scope.makeUnsafe();
  }).bind(this);

  announceHeld(agentId: string): void {
    const agent = this.#agent(agentId);
    if (!agent) return;
    const limit = [this.#hooks.runnerLimit?.(agent), homeLimitOf(agent)]
      .map((own) => own && this.#limits.get(limitKey(own.provider, own.accountId, own.model)))
      .find((held) => held?.unannounced);
    if (limit) this.#announce(agentId, limit);
  }

  #agent(agentId: string) {
    return this.#store.list().find((candidate) => candidate.id === agentId);
  }

  #refusedAccount(limit: UsageLimitKey): ProviderFailure | undefined {
    if (!this.#hooks.signInCoversAccount(limit.provider)) return undefined;
    let latest: ProviderFailure | undefined;
    for (const failure of this.#failures.values())
      if (
        failure.refused &&
        failure.provider === limit.provider &&
        failure.accountId === limit.accountId &&
        (!latest || failure.endsAt > latest.endsAt)
      )
        latest = failure;
    return latest;
  }

  #sharedKeys(limit: UsageLimitKey): { key: string; model: string }[] {
    return this.#hooks
      .sharedModels(limit)
      .filter((model) => model !== limit.model)
      .map((model) => ({ key: limitKey(limit.provider, limit.accountId, model), model }));
  }

  #blockRecovery(key: string, limit: UsageLimitKey, resetsAt: number | null): void {
    this.#recovery.blocked(key, limit, true, resetsAt === null ? null : resetsAt * 1_000 + RESET_GRACE_MS);
  }

  readonly #provenShared = Effect.fn("UsageLimitGate.provenShared")(function* (
    this: UsageLimitGate,
    limit: UsageLimitKey,
    turnStartedAt: number | null,
  ) {
    for (const { key, model } of this.#sharedKeys(limit)) {
      if (!this.#recovery.needsProof(key) || this.#recovery.startedBefore(key, turnStartedAt)) continue;
      if (this.#recovery.proven(key) && !this.#limits.has(key))
        yield* this.#hooks.released({ provider: limit.provider, accountId: limit.accountId, model });
    }
  });

  #holdSharedModels(limit: UsageLimit, block: boolean): UsageLimit[] {
    return this.#sharedKeys(limit).map(({ key, model }) => {
      if (block)
        this.#blockRecovery(key, { provider: limit.provider, accountId: limit.accountId, model }, limit.resetsAt);
      const held = this.#limits.get(key);
      const shared: UsageLimit = {
        ...limit,
        model,
        providerTexts: held?.providerTexts ?? new Map<string, string>(),
        timer: held?.timer ?? null,
      };
      this.#limits.set(key, shared);
      this.#lastAttempts.set(key, Date.now());
      this.#arm(key, shared);
      return shared;
    });
  }

  #announce(agentId: string, limit: UsageLimit): void {
    if (limit.backupWait || this.#announced.has(limit.provider)) return;
    const reached = [limit, ...this.#sharedKeys(limit).flatMap(({ key }) => this.#limits.get(key) ?? [])];
    const waiting = reached
      .flatMap((shared) => this.#heldAgents(shared))
      .filter((agent) => this.#hooks.waits(agent.id, limit.accountId));
    const shown = waiting.find((agent) => agent.id === agentId) ?? waiting[0];
    for (const shared of reached) shared.unannounced = !shown;
    if (!shown) return;
    this.#announced.add(limit.provider);
    this.#hooks.emit({
      type: "usage-limit-reached",
      agentId: shown.id,
      provider: limit.provider,
      resetsAt: limit.resetsAt,
      agentCount: waiting.length,
    });
  }

  #arm(key: string, limit: UsageLimit): void {
    if (limit.timer) clearTimeout(limit.timer);
    const untilReset =
      limit.resetsAt === null ? USAGE_LIMIT_RECHECK_MS : limit.resetsAt * 1_000 - Date.now() + RESET_GRACE_MS;
    const delay = limit.spendLimit
      ? untilReset
      : Math.min(untilReset, limit.readBlind ? this.#blindRecheckMs(key) : USAGE_LIMIT_RECHECK_MS);
    limit.timer = setTimeout(
      () => Effect.runFork(this.#fire(key, limit).pipe(Effect.forkIn(this.#scope))),
      Math.max(0, Math.min(delay, MAX_TIMER_MS)),
    );
  }

  #blindRecheckMs(key: string): number {
    return Math.min(BLIND_RECHECK_MAX_MS, USAGE_LIMIT_RECHECK_MS * 2 ** (this.#blindRechecks.get(key) ?? 0));
  }

  readonly #fire = Effect.fn("UsageLimitGate.fire")(function* (this: UsageLimitGate, key: string, limit: UsageLimit) {
    if (this.#limits.get(key) !== limit) return;
    limit.timer = null;
    if (limit.resetsAt !== null && limit.resetsAt * 1_000 + RESET_GRACE_MS <= Date.now()) {
      yield* this.#release(key, true);
      return;
    }
    if (limit.spendLimit) {
      this.#arm(key, limit);
      return;
    }
    const known = limit.resetsAt;
    const named = limit.resetFromUsage ? null : known;
    const resetsAt = yield* this.#readReset(key, limit);
    if (this.#limits.get(key) !== limit || limit.timer !== null || typeof resetsAt === "number") return;
    if (resetsAt === null || known === null) {
      if (named !== null) this.#readReleased.set(key, named);
      if (resetsAt === null) this.#recovery.proven(key);
      yield* this.#release(key);
    } else this.#arm(key, limit);
  });

  #forgetFullWindows(account: string): void {
    this.#accountChanges += 1;
    for (const key of [...this.#fullWindows.keys()]) if (key.startsWith(account)) this.#fullWindows.delete(key);
  }

  #readsFull(key: string): boolean {
    return Date.now() < (this.#fullWindows.get(key) ?? 0);
  }

  #noteReading(
    key: string,
    provider: AgentProvider,
    usage: ModelAccountUsage | null,
    accountChanges: number,
    knownReset: number | null,
    creditsRefused = false,
  ): number | null | undefined {
    if (!usage?.limits.some((reading) => reading.primary || reading.secondary)) return undefined;
    const resetsAt = refusedWindowReset(provider, usage, knownReset, creditsRefused);
    if (resetsAt === null && usage.modelWindowUnknown) return undefined;
    if (usage.kept || accountChanges !== this.#accountChanges) return resetsAt;
    if (resetsAt === null) this.#fullWindows.delete(key);
    else this.#fullWindows.set(key, Math.min(resetsAt * 1_000 + RESET_GRACE_MS, Date.now() + FULL_READING_MAX_AGE_MS));
    return resetsAt;
  }

  readonly #readStatedLimit = Effect.fn("UsageLimitGate.readStatedLimit")(function* (
    this: UsageLimitGate,
    key: string,
    limit: UsageLimit,
  ) {
    const accountChanges = this.#accountChanges;
    const usage = yield* this.#hooks
      .readUsage(limit.provider, limit.model, limit.accountId)
      .pipe(Effect.catch(() => Effect.succeed(null)));
    if (this.#limits.get(key) !== limit) return;
    this.#noteReading(key, limit.provider, usage, accountChanges, limit.resetsAt, limit.creditsRefused);
    if (usage && showsNoCredit(usage)) limit.creditsRefused = false;
  });

  readonly #readHeldFailure = Effect.fn("UsageLimitGate.readHeldFailure")(function* (
    this: UsageLimitGate,
    key: string,
    failure: ProviderFailure,
    knownReset: number | null,
  ) {
    let wasFull = false;
    while (this.#failures.get(key) === failure) {
      const accountChanges = this.#accountChanges;
      const usage = yield* this.#hooks
        .readUsage(failure.provider, failure.model, failure.accountId)
        .pipe(Effect.catch(() => Effect.succeed(null)));
      if (this.#failures.get(key) !== failure) return;
      this.#noteReading(key, failure.provider, usage, accountChanges, knownReset);
      if (!this.#readsFull(key)) {
        if (wasFull) yield* this.#hooks.released(failure);
        return;
      }
      wasFull = true;
      yield* Effect.sleep(USAGE_LIMIT_RECHECK_MS);
    }
  });

  readonly #readReset = Effect.fn("UsageLimitGate.readReset")(function* (
    this: UsageLimitGate,
    key: string,
    limit: UsageLimit,
  ) {
    const named = limit.resetFromUsage ? null : limit.resetsAt;
    const accountChanges = this.#accountChanges;
    const usage = yield* this.#hooks
      .readUsage(limit.provider, limit.model, limit.accountId)
      .pipe(Effect.catch(() => Effect.succeed(null)));
    if (this.#limits.get(key) !== limit) return null;
    if (limit.resetsAt !== null && !limit.resetFromUsage && limit.resetsAt !== named) return limit.resetsAt;
    const resetsAt = this.#noteReading(
      key,
      limit.provider,
      usage,
      accountChanges,
      limit.resetsAt,
      limit.creditsRefused,
    );
    if (usage && showsNoCredit(usage)) limit.creditsRefused = false;
    if (typeof resetsAt !== "number") return resetsAt;
    if (named !== null) {
      this.#arm(key, limit);
      return named;
    }
    const changed = limit.resetsAt !== resetsAt;
    limit.resetsAt = resetsAt;
    limit.resetFromUsage = true;
    this.#recovery.windowRead(key, resetsAt);
    this.#arm(key, limit);
    if (changed) this.#hooks.emitRuntimeSnapshot();
    return resetsAt;
  });

  readonly #release = Effect.fn("UsageLimitGate.release")(function* (this: UsageLimitGate, key: string, reset = false) {
    const limit = this.#limits.get(key);
    if (!limit) return;
    yield* this.#releaseModel(key, limit, reset);
    for (const { key: sharedKey } of this.#sharedKeys(limit)) {
      const shared = this.#limits.get(sharedKey);
      if (shared) yield* this.#releaseModel(sharedKey, shared, reset);
    }
  });

  readonly #releaseModel = Effect.fn("UsageLimitGate.releaseModel")(function* (
    this: UsageLimitGate,
    key: string,
    limit: UsageLimit,
    reset: boolean,
  ) {
    if (limit.timer) clearTimeout(limit.timer);
    this.#limits.delete(key);
    if (!this.#failures.has(key)) this.#forgetTrial(key);
    for (const [agentId, tryKey] of this.#tries) if (tryKey === key) this.#tries.delete(agentId);
    if (reset && ![...this.#limits.values()].some((other) => other.provider === limit.provider))
      this.#announced.delete(limit.provider);
    this.#hooks.emitRuntimeSnapshot();
    for (const agent of this.#heldAgents(limit)) this.#hooks.scheduleDrain(agent.id);
    yield* this.#hooks.released({ provider: limit.provider, accountId: limit.accountId, model: limit.model });
  });

  #forgetMoveUps(account: string): void {
    for (const key of [...this.#moveUpHolds.keys()]) if (key.startsWith(account)) this.#moveUpHolds.delete(key);
    for (const key of [...this.#turnFailedAt.keys()]) if (key.startsWith(account)) this.#turnFailedAt.delete(key);
  }

  #forgetTrial(key: string): void {
    this.#trials.delete(key);
    this.#lastAttempts.delete(key);
    this.#fullWindows.delete(key);
  }

  readonly #releaseFailure = Effect.fn("UsageLimitGate.releaseFailure")(function* (this: UsageLimitGate, key: string) {
    const failure = this.#failures.get(key);
    if (!failure) return;
    clearTimeout(failure.timer);
    this.#failures.delete(key);
    const modelKey = limitKey(failure.provider, failure.accountId, failure.model);
    if (!this.#limits.has(modelKey)) {
      if (failure.onlyAgentId === null) this.#forgetTrial(modelKey);
      for (const [agentId, tryKey] of this.#tries)
        if (
          tryKey === modelKey &&
          (failure.onlyAgentId === null
            ? !this.hasOwnFailure(failure, agentId)
            : failure.onlyAgentId === agentId && !this.#failures.has(modelKey))
        )
          this.#tries.delete(agentId);
    }
    if (failure.refused && this.#refusedAccount(failure) === undefined) this.#wakeRefusedAccount(failure);
    this.#hooks.emitRuntimeSnapshot();
    yield* this.#hooks.released({ provider: failure.provider, accountId: failure.accountId, model: failure.model });
  });

  #wakeRefusedAccount(failure: ProviderFailure): void {
    if (!this.#hooks.signInCoversAccount(failure.provider)) return;
    const account = limitKey(failure.provider, failure.accountId, "");
    for (const [agentId, tryKey] of this.#tries)
      if (tryKey.startsWith(account) && !this.#limits.has(tryKey)) this.#tries.delete(agentId);
    for (const agent of this.#store.list()) {
      const returnTo = agent.usageLimitReturn;
      if (returnTo?.provider === failure.provider && accountOf(returnTo) === failure.accountId)
        this.#hooks.scheduleDrain(agent.id);
    }
  }

  #heldAgents(limit: UsageLimit) {
    if (isRunnerAccount(limit.accountId))
      return this.#store.list().filter((agent) => this.#hooks.usesRunner?.(agent, limit) === true);
    return this.#store
      .list()
      .filter(
        (agent) =>
          agent.provider === limit.provider && accountOf(agent) === limit.accountId && agent.model === limit.model,
      );
  }
}

function limitKey(provider: AgentProvider, accountId: string | null, model: string): string {
  return `${provider}\u0000${accountId ?? ""}\u0000${model}`;
}

function showsNoCredit(usage: ModelAccountUsage): boolean {
  return usage.limits.some((limit) => limit.creditsAvailable === false);
}

function agentHoldKey(key: string, agentId: string): string {
  return `${key}\u0000${agentId}`;
}

export class UsageReadFailed extends Schema.TaggedError<UsageReadFailed>()("UsageReadFailed", {
  cause: Schema.Defect(),
}) {}

export const { rewrap: toUsageReadFailed } = causeHelpers(UsageReadFailed);
