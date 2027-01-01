import { createHash } from "node:crypto";
import { type AgentModelOption, DEFAULT_PROVIDER_ACCOUNT_ID } from "@openbot/contracts/ipc";
import type { DynamicRecord } from "@openbot/contracts/runtime-values";
import { GLIDE_STATE_MARKER, isScreenAssistantProvider } from "@openbot/contracts/team-protocol/screen-assistant-v1";
import { sourceText } from "@openbot/i18n/source";
import { Cause, Deferred, Effect, Fiber, Option } from "effect";
import type { AgentClient, AgentProvider } from "../agent-client";
import { decodeRecordResponse, getString } from "../protocol";
import type { ProfileClients } from "./profile-clients";
import {
  type FastMode,
  type GenerationHooks,
  type GenerationObserver,
  generateTextWithoutTools,
  isFastMode,
  makeToollessDirectory,
  ProfileGenerationFailed,
  prepareFastThread,
  removeToollessDirectory,
  startToolless,
  stopToolless,
  type ToollessMode,
  toollessConfig,
  toollessTurn,
  type WarmThreadState,
} from "./profile-generation";

const WARM_IDLE_MS = 5 * 60_000;
const SCREEN_SETUP_JOIN_MS = 150;
const ABANDON_TIMEOUT_MS = 5_000;
const MAX_TASK_THREAD_TURNS = 8;
const GLIDE_DELTA_PREFIX =
  "Continue the current Glide task with this updated screen and state. Follow the exact same JSON format and safety rules.\n";

interface TaskThread {
  readonly id: string;
  readonly taskId: string;
  readonly modelId: string;
  readonly effort: string;
  readonly serviceTier: string | null;
  readonly prefixHash: string | null;
  turns: number;
}

function splitPrompt(prompt: string): { prefixHash: string | null; full: string; delta: string | null } {
  const index = prompt.indexOf(GLIDE_STATE_MARKER);
  if (index < 0) return { prefixHash: null, full: prompt, delta: null };
  const prefix = prompt.slice(0, index);
  const state = prompt.slice(index + GLIDE_STATE_MARKER.length);
  return {
    prefixHash: createHash("sha256").update(prefix).digest("hex"),
    full: `${prefix}\n${state}`,
    delta: `${GLIDE_DELTA_PREFIX}${state}`,
  };
}

function matchesTaskThread(
  task: TaskThread | null,
  taskId: string | undefined,
  model: AgentModelOption,
  outputSchema: DynamicRecord | null,
): task is TaskThread {
  return (
    task !== null &&
    taskId !== undefined &&
    outputSchema === null &&
    task.taskId === taskId &&
    task.modelId === model.id &&
    task.effort === model.defaultReasoningEffort &&
    task.serviceTier === (model.fastServiceTier ?? null) &&
    task.turns < MAX_TASK_THREAD_TURNS
  );
}

interface ClientTarget {
  readonly key: string;
  readonly provider: AgentProvider;
  readonly accountId?: string | undefined;
  readonly owner: AgentClient;
  readonly current: () => boolean;
}

function providerChanged() {
  return new ProfileGenerationFailed({ cause: new Error(sourceText("error.agent.profileEndpointsChanged")) });
}

export function profileBusy() {
  return new ProfileGenerationFailed({ cause: new Error(sourceText("error.agent.sideQuestionBusy")) });
}

export function isProfileBusy({ cause }: { readonly cause: unknown }): boolean {
  return cause instanceof Error && cause.message === sourceText("error.agent.sideQuestionBusy");
}

function preparedFor({ client, prepared }: WarmClient, model: AgentModelOption, mode: FastMode): boolean {
  return (
    prepared !== null &&
    prepared.mode === mode &&
    prepared.settings.model === model.id &&
    prepared.settings.effort === model.defaultReasoningEffort &&
    (client.provider !== "codex" || prepared.settings.serviceTier === (model.fastServiceTier ?? null))
  );
}

interface WarmClient extends WarmThreadState {
  readonly key: string;
  readonly provider: AgentProvider;
  readonly owner: AgentClient;
  readonly client: AgentClient;
  readonly cwd: string;
  readonly onNotification: GenerationObserver;
  readonly configs: Partial<Record<ToollessMode, DynamicRecord>>;
  current?: () => boolean;
  keepsClient?: (() => boolean) | undefined;
  busy: boolean;
  task: TaskThread | null;
  timer: ReturnType<typeof setTimeout> | null;
  readonly releasing: Set<Fiber.Fiber<void>>;
}

function warmClient(
  key: string,
  provider: AgentProvider,
  owner: AgentClient,
  client: AgentClient,
  cwd: string,
): WarmClient {
  const warm: WarmClient = {
    key,
    provider,
    owner,
    client,
    cwd,
    configs: {},
    busy: false,
    stale: false,
    prepared: null,
    task: null,
    timer: null,
    releasing: new Set(),
    release: (id) => releaseThread(warm, id),
    abandon: (id, turnId) => abandonTurn(warm, id, turnId),
    onNotification: ({ method, params }) => {
      if (method !== "thread/closed") return;
      const closedId = getString(params, "threadId");
      if (warm.prepared?.id === closedId) warm.prepared = null;
      if (warm.task?.id === closedId) warm.task = null;
    },
  };
  if (client.provider === "codex") client.on("notification", warm.onNotification);
  return warm;
}

function releaseThread(entry: WarmClient, id: string) {
  const release = entry.client.releaseThread?.(id);
  if (!release) return Effect.void;
  const released = release.pipe(
    Effect.catch(() =>
      Effect.sync(() => {
        entry.stale = true;
      }),
    ),
  );
  if (entry.client.provider !== "claude") return released;
  return Effect.sync(() => releaseInBackground(entry, released));
}

function releaseInBackground(entry: WarmClient, released: Effect.Effect<void>): void {
  const fiber = Effect.runFork(released);
  entry.releasing.add(fiber);
  fiber.addObserver(() => entry.releasing.delete(fiber));
}

function abandonTurn(entry: WarmClient, id: string, turnId: string | null) {
  const interrupted =
    turnId === null || entry.client.provider === "claude"
      ? Effect.void
      : entry.client
          .request("turn/interrupt", { threadId: id, turnId }, decodeRecordResponse)
          .pipe(Effect.timeout(ABANDON_TIMEOUT_MS), Effect.ignore);
  return Effect.sync(() =>
    releaseInBackground(entry, interrupted.pipe(Effect.andThen(Effect.suspend(() => releaseThread(entry, id))))),
  );
}

export interface WarmGenerationsOptions {
  readonly ownerFor: (provider: AgentProvider) => AgentClient | null;
  readonly createClient: (provider: AgentProvider, accountId?: string) => AgentClient;
  readonly profileClients: ProfileClients;
}

export interface WarmGenerateOptions {
  readonly accountId?: string | undefined;
  readonly cancelled?: (() => boolean) | undefined;
  readonly hooks?: GenerationHooks | undefined;
  readonly images?: readonly string[] | undefined;
  readonly keepsClient?: (() => boolean) | undefined;
  readonly mode?: ToollessMode | undefined;
  readonly outputSchema?: DynamicRecord | null | undefined;
  readonly promptCache?: boolean | undefined;
  readonly taskId?: string | undefined;
}

function warmKey(provider: AgentProvider, accountId?: string): string {
  return `${provider}\0${accountId ?? ""}`;
}

function guardHooks(hooks: GenerationHooks | undefined, cancelled: () => boolean): GenerationHooks | undefined {
  if (!hooks || typeof hooks === "function") return hooks;
  return {
    beforeStart: () => !cancelled() && hooks.beforeStart(),
    observe: hooks.observe,
  };
}

export class WarmGenerations {
  readonly #options: WarmGenerationsOptions;
  readonly #warm = new Map<string, WarmClient>();
  readonly #opening = new Set<string>();
  readonly #preparing = new Map<string, { owner: AgentClient; ready: Deferred.Deferred<void>; timedOut: boolean }>();
  readonly #stopping = new Set<Fiber.Fiber<void>>();
  #revision = 0;

  constructor(options: WarmGenerationsOptions) {
    this.#options = options;
  }

  #target(provider: AgentProvider, accountId?: string): ClientTarget | null {
    const owner = this.#options.ownerFor(provider);
    if (!owner || owner.provider !== provider) return null;
    const revision = this.#revision;
    return {
      key: warmKey(provider, accountId),
      provider,
      accountId,
      owner,
      current: () => this.#revision === revision && this.#options.ownerFor(provider) === owner,
    };
  }

  readonly generate = Effect.fn("WarmGenerations.generate")(function* (
    this: WarmGenerations,
    provider: AgentProvider,
    model: AgentModelOption,
    prompt: string,
    observe?: GenerationObserver,
    images: readonly string[] = [],
    outputSchema: DynamicRecord | null = null,
    mode: "text" | "screen" = "text",
    taskId?: string,
  ) {
    return yield* this.generateWith(provider, model, prompt, {
      ...(observe ? { hooks: observe } : {}),
      images,
      outputSchema,
      mode,
      taskId,
    });
  });

  readonly generateWith = Effect.fn("WarmGenerations.generateWith")(function* (
    this: WarmGenerations,
    provider: AgentProvider,
    model: AgentModelOption,
    prompt: string,
    options: WarmGenerateOptions = {},
  ) {
    const {
      accountId,
      cancelled: externalCancelled,
      hooks,
      images = [],
      keepsClient,
      outputSchema = null,
      promptCache,
      mode = "text",
      taskId,
    } = options;
    const key = warmKey(provider, accountId);
    const parts = mode === "screen" ? splitPrompt(prompt) : { prefixHash: null, full: prompt, delta: null };
    const target = this.#target(provider, accountId);
    if (target && isFastMode(mode)) {
      const preparing = this.#preparing.get(key);
      if (preparing?.owner === target.owner && !preparing.timedOut) {
        const joined = yield* Deferred.await(preparing.ready).pipe(Effect.timeoutOption(SCREEN_SETUP_JOIN_MS));
        if (Option.isNone(joined)) preparing.timedOut = true;
        if (!target.current()) return yield* providerChanged();
      }
    }
    let warm = this.#warm.get(key);
    if (warm && !warm.busy && (warm.stale || warm.owner !== target?.owner || !warm.client.running)) {
      yield* this.#drop(key, warm);
      if (target && !target.current()) return yield* providerChanged();
      warm = this.#warm.get(key);
    }
    if (this.#options.profileClients.busy()) return yield* profileBusy();
    if (!target || warm?.busy || warm?.stale || this.#opening.has(key) || (warm && warm.owner !== target.owner)) {
      const client = yield* Effect.try({
        try: () => this.#options.createClient(provider, accountId),
        catch: (cause) => new ProfileGenerationFailed({ cause }),
      });
      return yield* this.#options.profileClients.run(client, (cancelled) => {
        const checkCancelled = () => cancelled() || externalCancelled?.() === true || target?.current() === false;
        return generateTextWithoutTools(
          client,
          model,
          parts.full,
          checkCancelled,
          guardHooks(hooks, checkCancelled),
          mode,
          images,
          outputSchema,
          null,
          promptCache,
        );
      });
    }
    return yield* this.#useWarm(target, warm, "generate", mode, keepsClient, (entry, prepare, slotCancelled) =>
      Effect.gen(function* () {
        const checkCancelled = () => slotCancelled() || externalCancelled?.() === true;
        const activeTask = entry.task;
        const reuse =
          mode === "screen" &&
          isScreenAssistantProvider(entry.client.provider) &&
          matchesTaskThread(activeTask, taskId, model, outputSchema);
        const existingThread = reuse && activeTask ? activeTask.id : undefined;
        if (!reuse && activeTask) {
          entry.task = null;
          yield* entry.release(activeTask.id);
        }
        const effectivePrompt =
          reuse &&
          activeTask &&
          parts.delta !== null &&
          parts.prefixHash !== null &&
          activeTask.prefixHash === parts.prefixHash
            ? parts.delta
            : parts.full;
        const keepThread =
          mode === "screen" &&
          taskId !== undefined &&
          outputSchema === null &&
          isScreenAssistantProvider(entry.client.provider) &&
          Boolean(entry.client.releaseThread);
        let turnPrepare = prepare;
        let cachedConfig: DynamicRecord | undefined;
        if (mode === "text" || mode === "webSearch") {
          if (checkCancelled()) return yield* providerChanged();
          yield* prepare;
          let config = entry.configs[mode];
          if (!config) {
            config = yield* toollessConfig(entry.client, mode);
            entry.configs[mode] = config;
          }
          cachedConfig = config;
          turnPrepare = Effect.void;
        }
        const turn = yield* toollessTurn(
          entry.client,
          entry.cwd,
          model,
          effectivePrompt,
          turnPrepare,
          guardHooks(hooks, checkCancelled),
          mode,
          images,
          outputSchema,
          existingThread,
          entry,
          checkCancelled,
          null,
          keepThread,
          promptCache,
          cachedConfig,
        ).pipe(
          Effect.tapError(() =>
            Effect.gen(function* () {
              if (!existingThread || entry.task?.id !== existingThread) return;
              entry.task = null;
              yield* entry.release(existingThread);
            }),
          ),
          Effect.onInterrupt(() =>
            Effect.gen(function* () {
              if (!existingThread || entry.task?.id !== existingThread) return;
              entry.task = null;
              if (entry.client.provider !== "claude" && !entry.keepsClient?.()) yield* entry.release(existingThread);
            }),
          ),
        );
        if (keepThread) {
          const turns = reuse && entry.task?.id === turn.threadId ? entry.task.turns + 1 : 1;
          if (turns < MAX_TASK_THREAD_TURNS) {
            entry.task = {
              id: turn.threadId,
              taskId,
              modelId: model.id,
              effort: model.defaultReasoningEffort,
              serviceTier: model.fastServiceTier ?? null,
              prefixHash: parts.prefixHash ?? entry.task?.prefixHash ?? null,
              turns,
            };
            return turn.text;
          }
          entry.task = null;
        }
        yield* entry.release(turn.threadId);
        return turn.text;
      }),
    );
  });

  readonly prepareScreen = Effect.fn("WarmGenerations.prepareScreen")(function* (
    this: WarmGenerations,
    model: AgentModelOption,
    mode: FastMode = "screen",
    accountId?: string,
  ) {
    const { provider } = model;
    if (!isScreenAssistantProvider(provider) || !this.#options.profileClients.hasSpare()) return;
    const target = this.#target(provider, accountId);
    if (!target) return;
    const { key, owner } = target;
    let warm = this.#warm.get(key);
    if (warm?.busy) return;
    if (warm && (warm.stale || warm.owner !== owner || !warm.client.running)) {
      yield* this.#drop(key, warm);
      if (!target.current() || this.#warm.has(key) || !this.#options.profileClients.hasSpare()) return;
      warm = undefined;
    }
    if (warm && mode === "voice" && preparedFor(warm, model, mode)) this.#arm(key, warm);
    if ((warm && preparedFor(warm, model, mode)) || this.#opening.has(key) || this.#preparing.has(key)) return;
    const ready = Deferred.makeUnsafe<void>();
    this.#preparing.set(key, { owner, ready, timedOut: false });
    yield* this.#useWarm(target, warm, "prepare", mode, undefined, (entry, prepare) =>
      Effect.gen(function* () {
        yield* prepare;
        const outdated = entry.prepared;
        entry.prepared = null;
        if (outdated) yield* entry.release(outdated.id);
        entry.prepared = yield* prepareFastThread(entry.client, entry.cwd, model, mode);
      }),
    ).pipe(
      Effect.ensuring(
        Effect.sync(() => {
          this.#preparing.delete(key);
          Deferred.doneUnsafe(ready, Effect.void);
        }),
      ),
      Effect.ignore,
    );
  });

  #useWarm<A, E>(
    target: ClientTarget,
    warm: WarmClient | undefined,
    operation: "prepare" | "generate",
    mode: ToollessMode,
    keepsClient: (() => boolean) | undefined,
    use: (
      entry: WarmClient,
      prepare: Effect.Effect<void, ProfileGenerationFailed>,
      cancelled: () => boolean,
    ) => Effect.Effect<A, E>,
  ) {
    const { key, provider, accountId, owner } = target;
    return Effect.uninterruptibleMask((restore) =>
      Effect.gen({ self: this }, function* () {
        let entry = warm;
        if (!entry) {
          this.#opening.add(key);
          const cwd = yield* makeToollessDirectory().pipe(
            Effect.ensuring(Effect.sync(() => this.#opening.delete(key))),
          );
          const { profileClients } = this.#options;
          const full = operation === "prepare" ? !profileClients.hasSpare() : profileClients.busy();
          if (full || !target.current()) {
            yield* removeToollessDirectory(cwd).pipe(Effect.ignore);
            return yield* full ? profileBusy() : providerChanged();
          }
          const client = yield* Effect.try({
            try: () => this.#options.createClient(provider, accountId),
            catch: (cause) => new ProfileGenerationFailed({ cause }),
          }).pipe(Effect.tapError(() => removeToollessDirectory(cwd).pipe(Effect.ignore)));
          entry = warmClient(key, provider, owner, client, cwd);
          this.#warm.set(key, entry);
        }
        const current = entry;
        if (current.timer) clearTimeout(current.timer);
        current.timer = null;
        current.busy = true;
        current.current = target.current;
        current.keepsClient = keepsClient;
        const result = yield* restore(
          this.#options.profileClients.run(current.client, (cancelled) => {
            const start = warm
              ? Effect.void
              : Effect.suspend(() =>
                  cancelled() || !target.current() ? Effect.fail(providerChanged()) : startToolless(current.client),
                );
            return use(current, start, cancelled);
          }),
        ).pipe(
          Effect.onError((cause) => {
            const kept = (mode === "voice" || keepsClient?.() === true) && Cause.hasInterruptsOnly(cause);
            if (current.client.provider !== "claude" && !kept) return this.#drop(key, current);
            const usable = current.prepared !== null || (kept && warm !== undefined);
            return Effect.sync(() => {
              if (Cause.hasInterruptsOnly(cause) && usable && this.#reusable(key, current, target))
                this.#arm(key, current);
              else this.#dropInBackground(key, current);
            });
          }),
          Effect.ensuring(
            Effect.sync(() => {
              current.busy = false;
              delete current.current;
              delete current.keepsClient;
            }),
          ),
        );
        if (!this.#reusable(key, current, target)) {
          if (current.client.provider === "claude") this.#dropInBackground(key, current);
          else yield* this.#drop(key, current);
        } else this.#arm(key, current);
        return result;
      }),
    );
  }

  readonly ownerStopped = Effect.fn("WarmGenerations.ownerStopped")(function* (
    this: WarmGenerations,
    owner: AgentClient,
  ) {
    for (const [key, warm] of this.#warm) {
      if (warm.owner !== owner) continue;
      if (warm.busy) warm.stale = true;
      else yield* this.#drop(key, warm);
    }
  });

  readonly stopAccount = Effect.fn("WarmGenerations.stopAccount")(function* (
    this: WarmGenerations,
    provider: AgentProvider,
    accountId?: string,
  ) {
    const isDefault = accountId === undefined || accountId === DEFAULT_PROVIDER_ACCOUNT_ID;
    for (const [key, warm] of this.#warm) {
      if (warm.provider !== provider) continue;
      const matches = isDefault
        ? key === warmKey(provider, undefined) || key === warmKey(provider, DEFAULT_PROVIDER_ACCOUNT_ID)
        : key === warmKey(provider, accountId);
      if (!matches) continue;
      if (warm.busy) warm.stale = true;
      else yield* this.#drop(key, warm);
    }
  });

  readonly stopIdle = Effect.fn("WarmGenerations.stopIdle")(function* (
    this: WarmGenerations,
    provider?: AgentProvider,
  ) {
    for (const [key, warm] of this.#warm) {
      if (provider !== undefined && warm.provider !== provider) continue;
      if (warm.busy) warm.stale = true;
      else yield* this.#drop(key, warm);
    }
  });

  readonly dispose = Effect.fn("WarmGenerations.dispose")(function* (this: WarmGenerations) {
    this.#revision++;
    yield* Effect.forEach([...this.#warm], ([key, warm]) => this.#drop(key, warm), {
      concurrency: "unbounded",
      discard: true,
    });
    yield* Fiber.awaitAll([...this.#stopping]);
  });

  #reusable(key: string, warm: WarmClient, target: ClientTarget): boolean {
    return !warm.stale && target.current() && warm.client.running && this.#warm.get(key) === warm;
  }

  #arm(key: string, warm: WarmClient): void {
    if (warm.timer) clearTimeout(warm.timer);
    warm.timer = setTimeout(() => {
      warm.timer = null;
      if (this.#warm.get(key) !== warm || warm.busy) return;
      this.#dropInBackground(key, warm);
    }, WARM_IDLE_MS);
    warm.timer.unref?.();
  }

  #dropInBackground(key: string, warm: WarmClient): void {
    const fiber = Effect.runFork(this.#drop(key, warm));
    this.#stopping.add(fiber);
    fiber.addObserver(() => this.#stopping.delete(fiber));
  }

  #drop(key: string, warm: WarmClient): Effect.Effect<void> {
    return Effect.suspend(() => {
      if (this.#warm.get(key) === warm) this.#warm.delete(key);
      if (warm.timer) clearTimeout(warm.timer);
      warm.timer = null;
      if (warm.client.provider === "codex") warm.client.off("notification", warm.onNotification);
      warm.prepared = null;
      warm.task = null;
      return Fiber.awaitAll([...warm.releasing]).pipe(
        Effect.andThen(stopToolless(warm.client)),
        Effect.ignore,
        Effect.andThen(removeToollessDirectory(warm.cwd).pipe(Effect.ignore)),
      );
    });
  }
}
