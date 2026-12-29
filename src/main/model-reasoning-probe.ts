import {
  type CustomProviderHarness,
  type CustomProviderModel,
  DEFAULT_CUSTOM_PROVIDER_HARNESS,
} from "@openbot/contracts/ipc";
import { Effect } from "effect";
import type { CustomProviderConfig } from "../backend/opencode-config";
import { probeModels } from "./model-server-probe";
import { OllamaUnknown, ollamaCapabilities, ollamaHeaders, ollamaRoot } from "./ollama-capabilities";

const REASONING_PROBE_TIMEOUT_MS = 3_000;

export const MODEL_REASONING_RETRY_WAITS_MS = [0, 5_000, 20_000, 60_000] as const;

const UNREACHABLE = "unreachable" as const;

const NOT_OLLAMA = "not-ollama" as const;

type EndpointEfforts = NonNullable<CustomProviderConfig["endpointEfforts"]>;

interface EndpointAnswer {
  readonly efforts: EndpointEfforts;
  readonly replacesSaved: boolean;
}

const NO_ANSWER: EndpointAnswer = { efforts: new Map(), replacesSaved: false };

type ReasoningProbe = (
  target: Pick<CustomProviderConfig, "baseUrl" | "apiKey" | "headers">,
  models: readonly CustomProviderModel[],
) => Effect.Effect<EndpointAnswer | null | typeof UNREACHABLE | typeof NOT_OLLAMA>;

const ollamaEfforts = Effect.fn("ModelReasoningProbe.ollamaEfforts")(function* (
  root: string,
  headers: Headers,
  models: readonly string[],
): Effect.fn.Return<EndpointAnswer | null, OllamaUnknown> {
  const found = yield* ollamaCapabilities(root, headers, models);
  return (
    found && {
      efforts: new Map(
        [...found].flatMap(([model, { capabilities }]) =>
          capabilities.includes("thinking") ? [] : [[model, []] as const],
        ),
      ),
      replacesSaved: [...found.values()].some(({ fromRealOllama }) => fromRealOllama),
    }
  );
});

const listedEfforts = Effect.fn("ModelReasoningProbe.listedEfforts")(function* (
  target: Parameters<ReasoningProbe>[0],
  models: readonly string[],
): Effect.fn.Return<EndpointEfforts | null, OllamaUnknown> {
  const listed = yield* probeModels(target, REASONING_PROBE_TIMEOUT_MS, new Set(models)).pipe(
    Effect.mapError(
      (error) =>
        new OllamaUnknown({
          unreachable: error._tag === "ModelServerUnavailable" || error._tag === "ModelServerTimeout",
        }),
    ),
  );
  const efforts = new Map(
    listed.flatMap(({ id, reasoningEfforts }) =>
      reasoningEfforts ? [[id, reasoningEfforts.filter((effort) => effort !== "none")] as const] : [],
    ),
  );
  return efforts.size > 0 ? efforts : null;
});

const undefinedWhenRefused = (unknown: OllamaUnknown) =>
  unknown.unreachable ? Effect.fail(unknown) : Effect.succeed(undefined);

const probeEndpointEfforts: ReasoningProbe = Effect.fn("ModelReasoningProbe.probe")(function* (target, models) {
  const root = ollamaRoot(target.baseUrl);
  return yield* Effect.gen(function* () {
    const headers = yield* Effect.try({
      try: () => ollamaHeaders(target),
      catch: () => new OllamaUnknown({ unreachable: false }),
    });
    const ollama =
      root === null
        ? null
        : yield* ollamaEfforts(
            root,
            headers,
            models.map(({ id }) => id),
          ).pipe(Effect.catch(undefinedWhenRefused));
    if (ollama) return ollama;
    const unsaved = models.filter((model) => model.reasoningEfforts === undefined).map(({ id }) => id);
    const listed =
      unsaved.length > 0 ? yield* listedEfforts(target, unsaved).pipe(Effect.catch(undefinedWhenRefused)) : null;
    if (listed) return { efforts: listed, replacesSaved: false };
    return ollama === null ? NOT_OLLAMA : null;
  }).pipe(
    Effect.catch((unknown) => Effect.succeed(unknown.unreachable ? UNREACHABLE : null)),
    Effect.timeoutOrElse({ duration: REASONING_PROBE_TIMEOUT_MS, orElse: () => Effect.succeed(UNREACHABLE) }),
  );
});

export interface ModelReasoningSupport {
  configs(): readonly CustomProviderConfig[];
  refresh(): Effect.Effect<{ changed: readonly CustomProviderHarness[]; unreachable: boolean }>;
}

const harnessOf = (provider: CustomProviderConfig) => provider.harness ?? DEFAULT_CUSTOM_PROVIDER_HARNESS;

function modelsToAsk(provider: CustomProviderConfig): readonly CustomProviderModel[] {
  return provider.models.filter(({ reasoningEfforts }) =>
    reasoningEfforts === undefined ? harnessOf(provider) === "opencode" : reasoningEfforts.length > 0,
  );
}

function withAnswer(provider: CustomProviderConfig, answer: EndpointAnswer): CustomProviderConfig {
  const { efforts, replacesSaved } = answer;
  return {
    ...provider,
    endpointEfforts: efforts,
    models: replacesSaved
      ? provider.models.map((model) => {
          const reasoningEfforts = model.reasoningEfforts && efforts.get(model.id);
          return reasoningEfforts ? { ...model, reasoningEfforts: [...reasoningEfforts] } : model;
        })
      : provider.models,
  };
}

export function createModelReasoningSupport(source: () => readonly CustomProviderConfig[]): ModelReasoningSupport {
  let known = new Map<string, EndpointAnswer>();
  let latest = 0;
  const key = (provider: CustomProviderConfig) => `${provider.id}\n${provider.baseUrl}`;
  const comparable = ({ efforts, replacesSaved } = NO_ANSWER) => JSON.stringify([replacesSaved, [...efforts].sort()]);
  return {
    configs: () =>
      source().map((provider) => {
        const answer = known.get(key(provider));
        return answer ? withAnswer(provider, answer) : provider;
      }),
    refresh: Effect.fn("ModelReasoningSupport.refresh")(function* () {
      latest += 1;
      const run = latest;
      let unreachable = false;
      const answers = yield* Effect.forEach(
        source(),
        (provider) => {
          const models = modelsToAsk(provider);
          const asked = models.length > 0 ? probeEndpointEfforts(provider, models) : Effect.succeed(NO_ANSWER);
          return asked.pipe(
            Effect.map((answer) => {
              if (answer === UNREACHABLE) unreachable = true;
              const before = known.get(key(provider)) ?? NO_ANSWER;
              const kept = answer === NOT_OLLAMA && before.replacesSaved ? NO_ANSWER : before;
              const answered = answer === null || typeof answer === "string" ? kept : answer;
              return { key: key(provider), harness: harnessOf(provider), answer: answered };
            }),
          );
        },
        { concurrency: "unbounded" },
      );
      if (run !== latest) return { changed: [], unreachable: false };
      const next = new Map(
        answers.filter(({ answer }) => answer.efforts.size > 0).map((item) => [item.key, item.answer] as const),
      );
      const changed = [
        ...new Set(
          answers
            .filter((item) => comparable(next.get(item.key)) !== comparable(known.get(item.key)))
            .map(({ harness }) => harness),
        ),
      ];
      known = next;
      return { changed, unreachable };
    }),
  };
}
