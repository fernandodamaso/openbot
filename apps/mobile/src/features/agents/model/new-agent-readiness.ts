import {
  type AgentModelId,
  type AgentModelOption,
  type AgentProviderId,
  type AgentProviderRef,
  type AgentProviderStatus,
  CUSTOM_PROVIDER_HARNESSES,
  defaultProviderModel,
  firstChatModel,
  isAgentProvider,
  PICKER_PROVIDERS,
} from "@openbot/contracts/ipc";
import { saysProviderMissing } from "./provider-missing";

export interface NewAgentHost {
  providers: readonly AgentProviderStatus[] | undefined;
  models: readonly AgentModelOption[] | undefined;
  defaultProvider: AgentProviderRef | null | undefined;
  isSavedEndpoint: ((model: AgentModelOption) => boolean) | null;
}

export interface NewAgentModelChoice {
  provider: AgentProviderId;
  model: AgentModelId;
}

export type NewAgentReadiness =
  | { state: "ready"; other: NewAgentModelChoice | null }
  | { state: "other"; other: NewAgentModelChoice; unavailable: AgentProviderRef }
  | { state: "blocked"; other: null; freeModels: boolean };

const REFUSED_STATES: ReadonlySet<AgentProviderStatus["state"]> = new Set(["sign-in-required", "not-installed"]);

export function newAgentReadiness(host: NewAgentHost): NewAgentReadiness {
  const { providers, defaultProvider } = host;
  if (!providers?.length) return { state: "ready", other: null };
  const turnedOff = turnedOffProviders(providers);
  const models = host.models?.filter((model) => model.listing !== "kept");
  const hasModel = (provider: AgentProviderRef) =>
    !isAgentProvider(provider) || !models || models.some((model) => model.provider === provider);
  const savedEndpoints = (models ?? []).filter((model) => mayBeSavedEndpoint(model, host.isSavedEndpoint));
  const other = otherChoice(
    providers.filter((row) => !turnedOff.has(row.id)),
    models ?? [],
    defaultProvider,
  );

  if (defaultProvider) {
    const row = providers.find((candidate) => candidate.id === defaultProvider);
    const runs =
      defaultProvider === "acp" ||
      !row ||
      (!turnedOff.has(row.id) &&
        (row.state === "checking" ||
          row.state === "not-started" ||
          savedEndpoints.some((model) => model.provider === defaultProvider) ||
          (row.state === "available" && hasModel(defaultProvider))));
    if (runs) return { state: "ready", other: null };
    if (other) return { state: "other", other, unavailable: defaultProvider };
  }
  if (other) return { state: "ready", other };

  const fallbackOnly = (provider: AgentProviderRef) => Boolean(defaultProvider) && provider !== defaultProvider;
  const refused = providers.every(
    (row) =>
      turnedOff.has(row.id) ||
      REFUSED_STATES.has(row.state) ||
      (row.state === "error" && (fallbackOnly(row.id) || saysProviderMissing(row.message))) ||
      (row.state === "available" && !hasModel(row.id)),
  );
  const otherModels = savedEndpoints.length > 0 || Boolean(models?.some((model) => model.provider === "acp"));
  if (!refused || otherModels) return { state: "ready", other: null };
  return { state: "blocked", other: null, freeModels: providers.some((row) => row.id === "opencode") };
}

function turnedOffProviders(providers: readonly AgentProviderStatus[]): ReadonlySet<AgentProviderRef> {
  const checkEnded =
    providers.some((row) => row.state !== "not-started") && providers.every((row) => row.state !== "checking");
  return new Set(
    providers.filter((row) => row.off || (checkEnded && row.state === "not-started")).map((row) => row.id),
  );
}

function mayBeSavedEndpoint(model: AgentModelOption, isSavedEndpoint: NewAgentHost["isSavedEndpoint"]): boolean {
  if (isSavedEndpoint) return isSavedEndpoint(model);
  return CUSTOM_PROVIDER_HARNESSES.some((harness) => harness === model.provider);
}

function otherChoice(
  providers: readonly AgentProviderStatus[],
  models: readonly AgentModelOption[],
  defaultProvider: AgentProviderRef | null | undefined,
): NewAgentModelChoice | null {
  for (const provider of PICKER_PROVIDERS) {
    if (provider === defaultProvider) continue;
    const row = providers.find((candidate) => candidate.id === provider);
    if (row?.state !== "available") continue;
    const offered = models.filter((model) => model.provider === provider);
    const model = offered.find((option) => option.id === defaultProviderModel(provider)) ?? firstChatModel(offered);
    if (model) return { provider, model: model.id };
  }
  return null;
}
