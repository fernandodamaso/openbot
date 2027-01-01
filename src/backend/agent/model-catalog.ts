import { isDeepStrictEqual } from "node:util";
import { agentProviderName } from "@openbot/contracts/agent-providers";
import type { AgentModelOption, ProviderModelSource } from "@openbot/contracts/ipc";
import { isAgentModel, isReasoningEffort } from "@openbot/contracts/ipc";
import { createOpenBotLogger, registerPublicValues } from "@openbot/logging";
import { Effect, Result } from "effect";
import type { AgentClient, AgentProvider } from "./../agent-client";
import { providerCheckTimeoutMs } from "../disk-restore";
import { decodeModelListResponse, type ModelListResponse } from "./../protocol";
import { providerFailure } from "../provider-client-effects";
import { BUILT_IN_PROVIDER_DRIVERS, type BuiltInProviderDriver } from "./../provider-drivers";
import {
  compareModelVersions,
  FALLBACK_MODELS,
  modelDisplayName,
  OPENCODE_FREE_MODEL_FALLBACKS,
  thinkingVariantsFirst,
} from "./provider-models";
import { isProviderTimeout } from "./provider-status";

export type ProviderModelCatalog = NonNullable<BuiltInProviderDriver["catalog"]>;

const logger = createOpenBotLogger("provider-runtime");
const FIRST_LIST_MS = 60_000;
const MODEL_METADATA_FALLBACKS = [...FALLBACK_MODELS, ...OPENCODE_FREE_MODEL_FALLBACKS];

function isOlderListing(
  server: ModelListResponse["data"][number],
  listed: ReadonlyMap<string, ModelListResponse["data"][number]>,
): boolean {
  if (server.hidden === true) return true;
  if (server.upgrade === undefined || server.upgrade === server.model) return false;
  const replacement = listed.get(server.upgrade);
  return replacement !== undefined && replacement.hidden !== true;
}

function withPublicIds(models: AgentModelOption[]): AgentModelOption[] {
  registerPublicValues(models.map((model) => model.id));
  return models;
}

function copyModel(model: AgentModelOption): AgentModelOption {
  return {
    ...model,
    supportedReasoningEfforts: [...model.supportedReasoningEfforts],
    ...(model.inputs ? { inputs: [...model.inputs] } : {}),
  };
}

export interface ModelRefreshScope {
  readonly provider: AgentProvider;
  readonly firstReadMs: number;
}

export interface ModelCatalogOptions {
  client(provider: AgentProvider): AgentClient | undefined;
  isSignedOut(provider: AgentProvider): boolean;
  requestTimeoutMs: number;
  recordProviderError(provider: AgentProvider, error: unknown): void;
  startSettingsChanged(provider: AgentProvider): Effect.Effect<void>;
  modelsChanged?(): void;
}

export class ModelCatalog {
  readonly #options: ModelCatalogOptions;
  #models = withPublicIds(structuredClone(FALLBACK_MODELS));
  readonly #modelsByProvider = new Map<AgentProvider, Map<string, AgentModelOption>>();
  readonly #sources = new Map<AgentProvider, ProviderModelSource>();
  readonly #startSettings = new WeakMap<AgentClient, string>();
  readonly #listedProviders = new Set<AgentProvider>();
  readonly #firstListedAt = new Map<AgentProvider, number>();
  readonly #addedLater = new Map<AgentProvider, ReadonlyMap<string, number>>();

  constructor(options: ModelCatalogOptions) {
    this.#options = options;
    this.#rebuildIndex();
  }

  #rebuildIndex(): void {
    this.#modelsByProvider.clear();
    for (const model of this.#models) {
      let byId = this.#modelsByProvider.get(model.provider);
      if (!byId) {
        byId = new Map();
        this.#modelsByProvider.set(model.provider, byId);
      }
      if (!byId.has(model.id)) byId.set(model.id, model);
    }
  }

  list(): AgentModelOption[] {
    return this.#models.map(copyModel);
  }

  lists(provider: AgentProvider, id: string): boolean {
    return this.#modelsByProvider.get(provider)?.has(id) ?? false;
  }

  find(provider: AgentProvider, id: string): Readonly<AgentModelOption> | undefined {
    return this.#modelsByProvider.get(provider)?.get(id);
  }

  providerModels(provider: AgentProvider): ReadonlyMap<string, Readonly<AgentModelOption>> | undefined {
    return this.#modelsByProvider.get(provider);
  }

  idsListedBy(provider: AgentProvider, time: number): string[] {
    const addedLater = this.#addedLater.get(provider);
    return [...(this.#modelsByProvider.get(provider)?.keys() ?? [])].filter((id) => (addedLater?.get(id) ?? 0) <= time);
  }

  #noteListed(provider: AgentProvider, models: readonly AgentModelOption[]): void {
    if (models.length === 0) return;
    const now = Date.now();
    const firstListedAt = this.#firstListedAt.get(provider) ?? now;
    this.#firstListedAt.set(provider, firstListedAt);
    const before = this.#addedLater.get(provider);
    this.#addedLater.set(
      provider,
      new Map(
        models.flatMap(({ id }) => {
          const known = this.lists(provider, id) || now - firstListedAt <= FIRST_LIST_MS;
          const addedAt = known ? before?.get(id) : now;
          return addedAt === undefined ? [] : [[id, addedAt]];
        }),
      ),
    );
  }

  source(provider: AgentProvider): ProviderModelSource | undefined {
    const source = this.#sources.get(provider);
    return source ? structuredClone(source) : undefined;
  }

  readonly #readSource = Effect.fn("ModelCatalog.readSource")(function* (
    this: ModelCatalog,
    provider: AgentProvider,
    client: AgentClient,
    catalog: ProviderModelCatalog,
  ) {
    if (!catalog.source) return false;
    const result = yield* Effect.result(catalog.source(client, providerCheckTimeoutMs(5_000)));
    if (this.#options.client(provider) !== client) return false;
    if (Result.isFailure(result)) logger.warn("A provider did not give the source of its models.", { provider });
    const source = Result.isSuccess(result) ? result.success.source : null;
    const startSettings = Result.isSuccess(result) ? result.success.startSettings : null;
    if (startSettings !== null) {
      const atStart = this.#startSettings.get(client);
      this.#startSettings.set(client, startSettings);
      if (atStart !== undefined && atStart !== startSettings) {
        logger.info("A provider's model settings changed while it ran.", { provider });
        yield* this.#options.startSettingsChanged(provider);
      }
    }
    const before = JSON.stringify(this.#sources.get(provider) ?? null);
    if (source) this.#sources.set(provider, source);
    else this.#sources.delete(provider);
    return JSON.stringify(source) !== before;
  });

  readonly read = Effect.fn("ModelCatalog.read")(function* (
    this: ModelCatalog,
    client: AgentClient,
    catalog: ProviderModelCatalog = {},
    timeoutMs?: number,
    options: { localPiModels?: true; newProcess?: true } = {},
  ) {
    const { newProcess, ...params } = options;
    const serverModels = new Map<string, ModelListResponse["data"][number]>();
    const cursors = new Set<string>();
    let cursor: string | undefined;
    do {
      const response = yield* client.request(
        "model/list",
        {
          limit: 100,
          includeHidden: true,
          ...params,
          ...(newProcess && catalog.listFixedAtStart ? { newProcess } : {}),
          ...(cursor ? { cursor } : {}),
        },
        decodeModelListResponse,
        providerCheckTimeoutMs(timeoutMs ?? (catalog.slowList ? this.#options.requestTimeoutMs : 5_000)),
      );
      for (const item of response.data) {
        const id = item.model?.trim();
        if (!id) continue;
        if (!isAgentModel(id)) {
          logger.warn("A provider reported a model id that is not valid.", { provider: client.provider, id });
          continue;
        }
        serverModels.set(id, {
          ...item,
          model: id,
          ...(response.steersTurns ? { steersTurns: true } : {}),
          ...(response.hearsAudio ? { hearsAudio: true } : {}),
        });
      }
      cursor = catalog.paged ? response.nextCursor : undefined;
      if (cursor && cursors.has(cursor))
        return yield* providerFailure(new Error("Model discovery repeated a pagination cursor."));
      if (cursor) cursors.add(cursor);
    } while (cursor);
    const models: AgentModelOption[] = [];
    for (const server of serverModels.values()) {
      if (!server.model) continue;
      const fallback = MODEL_METADATA_FALLBACKS.find(
        (candidate) => candidate.provider === client.provider && candidate.id === server.model,
      );
      const efforts = (server.supportedReasoningEfforts ?? [])
        .map((item) => item.reasoningEffort)
        .filter(isReasoningEffort);
      const name = modelDisplayName(
        catalog.modelName?.(server.model) || server.displayName?.trim() || fallback?.name || server.model,
      );
      models.push({
        provider: client.provider,
        id: server.model,
        name,
        description:
          fallback?.description ?? `${agentProviderName(client.provider)} model discovered from the local CLI.`,
        defaultReasoningEffort: isReasoningEffort(server.defaultReasoningEffort)
          ? server.defaultReasoningEffort
          : (fallback?.defaultReasoningEffort ?? "medium"),
        supportedReasoningEfforts: efforts.length ? efforts : (fallback?.supportedReasoningEfforts ?? ["medium"]),
        ...(server.reasoningEffortConfigurable === false ||
        (catalog.emptyEffortsAreFixed && server.listsNoReasoningEffort)
          ? { reasoningEffortConfigurable: false }
          : {}),
        ...(server.reasoningEffortsPending ? { reasoningEffortsPending: true } : {}),
        ...(isOlderListing(server, serverModels) ? { listing: "older" as const } : {}),
        ...(server.retired ? { listing: "kept" as const } : {}),
        ...(server.hearsAudio ? { hearsAudio: true } : {}),
        ...catalog.modelFields?.(server),
      });
    }
    const keyModels = catalog.keyModels
      ? yield* catalog.keyModels(client, providerCheckTimeoutMs(5_000)).pipe(
          Effect.catch(() =>
            Effect.sync(() => {
              logger.warn("A provider did not list the models of its API key.", { provider: client.provider });
              return [];
            }),
          ),
        )
      : [];
    for (const keyModel of keyModels) {
      if (serverModels.has(keyModel.id)) continue;
      const fallback = MODEL_METADATA_FALLBACKS.find(
        (candidate) => candidate.provider === client.provider && candidate.id === keyModel.id,
      );
      models.push({
        provider: client.provider,
        id: keyModel.id,
        name: modelDisplayName(fallback?.name || keyModel.name),
        description: fallback?.description ?? `${agentProviderName(client.provider)} model that the API key can use.`,
        defaultReasoningEffort: fallback?.defaultReasoningEffort ?? "medium",
        supportedReasoningEfforts:
          fallback?.supportedReasoningEfforts ?? (keyModel.reasoning ? ["low", "medium", "high"] : ["medium"]),
        ...(keyModel.reasoning ? {} : { reasoningEffortConfigurable: false }),
      });
    }
    const rank = catalog.modelRank ?? (() => 0);
    const sorted = catalog.ownOrder
      ? models
      : [...models].sort((left, right) => rank(left) - rank(right) || compareModelVersions(left, right));
    return {
      models: withPublicIds(catalog.thinkingVariantFirst ? thinkingVariantsFirst(sorted) : sorted),
      listed: serverModels.size,
    };
  });

  readonly refresh = Effect.fn("ModelCatalog.refresh")(function* (this: ModelCatalog, scope?: ModelRefreshScope) {
    const timeouts = new Map<AgentProvider, unknown>();
    const clients = new Map(BUILT_IN_PROVIDER_DRIVERS.map(({ id }) => [id, this.#options.client(id)]));
    const replaced = (provider: AgentProvider) => {
      const client = this.#options.client(provider);
      return client !== undefined && client !== clients.get(provider);
    };
    const discovered = yield* Effect.forEach(
      BUILT_IN_PROVIDER_DRIVERS,
      ({ id: provider, catalog = {} }) =>
        Effect.gen({ self: this }, function* () {
          const notRead = { provider, fresh: false, timedOut: false, failed: false };
          if (scope && scope.provider !== provider) return notRead;
          const client = clients.get(provider);
          if (!client) {
            if (catalog.hiddenWhenSignedOut && this.#options.isSignedOut(provider)) this.#show(provider, []);
            return notRead;
          }
          const startedAt = performance.now();
          return yield* Effect.gen({ self: this }, function* () {
            const [{ models: sorted, listed }, sourceChanged] = yield* Effect.all(
              [this.read(client, catalog, scope?.firstReadMs), this.#readSource(provider, client, catalog)],
              { concurrency: "unbounded" },
            );
            logger.info("A provider listed its models.", {
              provider,
              count: sorted.length,
              durationMs: Math.round(performance.now() - startedAt),
            });
            const listedNone = catalog.fallback !== undefined && listed === 0;
            if (!replaced(provider)) {
              if (listedNone) this.#keepModels(provider, catalog);
              else this.#publish(provider, sorted);
            }
            return { provider, fresh: !listedNone, timedOut: false, failed: false, sourceChanged };
          }).pipe(
            Effect.catch((failure) => {
              const timeout = isProviderTimeout(failure.cause);
              const timedOut = timeout && !catalog.slowList;
              if (timedOut) timeouts.set(provider, failure.cause);
              else this.#options.recordProviderError(provider, failure.cause);
              logger.warn("A provider did not list its models.", {
                provider,
                durationMs: Math.round(performance.now() - startedAt),
                timeout,
              });
              if (!replaced(provider)) this.#keepModels(provider, catalog);
              return Effect.succeed({ provider, fresh: false, timedOut, failed: !timeout });
            }),
          );
        }),
      { concurrency: "unbounded" },
    );
    return {
      fresh: new Set(
        discovered.filter((entry) => entry.fresh && !replaced(entry.provider)).map((entry) => entry.provider),
      ),
      timedOut: timeouts,
      failed: new Set(discovered.filter((entry) => entry.failed).map((entry) => entry.provider)),
      sourceChanged: discovered.some((entry) => "sourceChanged" in entry && entry.sourceChanged),
    };
  });

  readonly relist = Effect.fn("ModelCatalog.relist")(function* (
    this: ModelCatalog,
    provider: AgentProvider,
    options: { quiet?: boolean; onQuietFailure?: () => void; onlyFirstList?: boolean; newProcess?: true } = {},
  ) {
    const client = this.#options.client(provider);
    const catalog = BUILT_IN_PROVIDER_DRIVERS.find((driver) => driver.id === provider)?.catalog ?? {};
    if (!client) return false;
    const alreadyListed = () => options.onlyFirstList === true && this.#listedProviders.has(provider);
    if (alreadyListed()) return false;
    const startedAt = performance.now();
    const result = yield* Effect.result(
      this.read(client, catalog, this.#options.requestTimeoutMs, options.newProcess ? { newProcess: true } : {}),
    );
    if (this.#options.client(provider) !== client) return false;
    const durationMs = Math.round(performance.now() - startedAt);
    if (Result.isFailure(result)) {
      if (!options.quiet) this.#options.recordProviderError(provider, result.failure.cause);
      else options.onQuietFailure?.();
      logger.warn("A provider did not list its models.", {
        provider,
        durationMs,
        timeout: isProviderTimeout(result.failure.cause),
      });
      return false;
    }
    const { models, listed } = result.success;
    logger.info("A provider listed its models.", { provider, count: models.length, durationMs });
    if ((catalog.fallback || options.quiet) && listed === 0) return false;
    yield* this.#readSource(provider, client, catalog);
    if (this.#options.client(provider) !== client || alreadyListed()) return false;
    this.#listedProviders.add(provider);
    this.replaceProviderModels(provider, models);
    return true;
  });

  #modelsOf(provider: AgentProvider): AgentModelOption[] {
    return this.#models.filter((model) => model.provider === provider);
  }

  #publish(provider: AgentProvider, models: AgentModelOption[]): void {
    this.#listedProviders.add(provider);
    this.#noteListed(provider, models);
    this.#show(provider, models);
  }

  #show(provider: AgentProvider, models: AgentModelOption[]): void {
    if (isDeepStrictEqual(this.#modelsOf(provider), models)) return;
    this.replaceProviderModels(provider, models);
    this.#options.modelsChanged?.();
  }

  #keepModels(provider: AgentProvider, catalog: ProviderModelCatalog): void {
    if (catalog.fallback) this.#show(provider, catalog.fallback(this.#modelsOf(provider)));
  }

  replaceProviderModels(provider: AgentProvider, models: AgentModelOption[]): void {
    this.#noteListed(provider, models);
    const current = this.#models;
    this.#models = withPublicIds(
      BUILT_IN_PROVIDER_DRIVERS.flatMap(({ id }) =>
        id === provider ? models : current.filter((model) => model.provider === id),
      ),
    );
    this.#rebuildIndex();
  }
}
