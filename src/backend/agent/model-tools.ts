import { agentProviderName } from "@openbot/contracts/agent-providers";
import type {
  AccountModelAccessPrograms,
  AgentBackupModelChoice,
  AgentBackupModels,
  AgentModelChoice,
  AgentModelOption,
  AgentProviderState,
  AgentProviderStatus,
  AgentReasoningEffort,
  AgentSummary,
  CustomProviderHarness,
  CyberAccessProgram,
  ProviderAccountStatus,
  UpdateAgentInput,
} from "@openbot/contracts/ipc";
import {
  AGENT_PROVIDERS,
  accountModelAccessPrograms,
  composedCustomModelId,
  DEFAULT_PROVIDER_ACCOUNT_ID,
  defaultProviderModel,
  firstChatModel,
  hasDaybreakAccessProgram,
  sameAgentModelChoice,
  withAgentBackupSwitchPercent,
  workspaceAccessEnforced,
} from "@openbot/contracts/ipc";
import { CLAUDE_API_KEY_ACCOUNT_ID } from "@openbot/contracts/team-protocol/claude-api-key-v1";
import { matchingSourceKeys, sourceText } from "@openbot/i18n/source";
import { Effect } from "effect";
import type { AgentProvider } from "../agent-client";
import { isEncodedModelOf } from "../encoded-model-id";
import { workspaceOnlyUnavailable } from "../process-confinement";
import { shortenDiagnostic } from "../stderr-diagnostics";
import { AgentSettingsRefused } from "./agent-settings-refused";
import { keepsReasoningEffort } from "./provider-models";
import { returnsAfterProviderError } from "./usage-limit-gate";

export interface ModelRequest {
  provider?: AgentProvider | undefined;
  model?: string | undefined;
  reasoningEffort?: AgentReasoningEffort | undefined;
}

export type HiddenModels = (provider: AgentProvider) => ReadonlySet<string> | undefined;

function providerDefault(
  provider: AgentProvider,
  models: AgentModelOption[],
  hiddenModels?: HiddenModels,
): AgentModelOption | null {
  const own = models.filter((model) => model.provider === provider && model.listing !== "kept");
  const hidden = hiddenModels?.(provider);
  const shown = hidden ? own.filter((model) => !hidden.has(model.id)) : own;
  return preferredDefault(provider, shown) ?? preferredDefault(provider, own);
}

function preferredDefault(provider: AgentProvider, own: AgentModelOption[]): AgentModelOption | null {
  return own.find((model) => model.id === defaultProviderModel(provider)) ?? firstChatModel(own) ?? null;
}

export type ProviderAccountRows = (provider: AgentProvider) => ProviderAccountStatus[] | undefined;

interface ProviderModels {
  provider: AgentProvider;
  defaultModel: string;
  models: ToolModel[];
  omittedModels?: number;
  turnedOffModels?: TurnedOffModels;
  turnedOffInUse?: TurnedOffModels;
  accountsNote?: string;
  accounts?: (Pick<ProviderAccountStatus, "id" | "label" | "state"> & {
    models?: ToolModel[];
    modelAccessPrograms?: AccountModelAccessPrograms[];
    modelsNotRead?: true;
    missingModels?: string[];
  })[];
  noMatchReason?: string;
}

type ToolModel = Pick<AgentModelOption, "id" | "name"> &
  Partial<
    Pick<
      AgentModelOption,
      "defaultReasoningEffort" | "supportedReasoningEfforts" | "reasoningEffortsPending" | "cyberAccessPrograms"
    >
  >;

function toolModel(model: AgentModelOption): ToolModel {
  return {
    id: model.id,
    name: model.name,
    ...(model.reasoningEffortsPending ? { reasoningEffortsPending: true } : {}),
    ...(model.reasoningEffortConfigurable === false
      ? {}
      : {
          defaultReasoningEffort: model.defaultReasoningEffort,
          supportedReasoningEfforts: model.supportedReasoningEfforts,
        }),
    ...(hasDaybreakAccessProgram(model.cyberAccessPrograms) ? { cyberAccessPrograms: model.cyberAccessPrograms } : {}),
  };
}

export type ProviderStatusRow = Pick<
  AgentProviderStatus,
  "id" | "off" | "state" | "message" | "lastError" | "accountPool"
>;

export function providerCanRun(provider: AgentProvider, statuses: readonly ProviderStatusRow[]): boolean {
  const row = statuses.find((candidate) => candidate.id === provider);
  if (!row || provider === "acp") return true;
  return !row.off && (row.state === "available" || row.state === "checking" || row.state === "not-started");
}

export function requireRunnableProvider(
  model: Pick<AgentModelOption, "provider" | "id">,
  statuses: readonly ProviderStatusRow[],
): void {
  if (providerCanRun(model.provider, statuses)) return;
  throw new AgentSettingsRefused(
    providerNotReadyText(
      model.id,
      agentProviderName(model.provider),
      statuses.find((row) => row.id === model.provider),
    ),
  );
}

export function providerNotReadyText(model: string, provider: string, row: ProviderStatusRow | undefined): string {
  if (row?.off) return sourceText("error.agent.modelProviderNotConnected", { model, provider });
  if (row?.state === "error" && row.message) return providerFailedText(model, provider, row.message);
  switch (row?.state) {
    case "sign-in-required":
      return sourceText("error.agent.modelProviderSignInRequired", { model, provider });
    case "not-installed":
      return sourceText("error.agent.modelProviderNotInstalled", { model, provider });
    case "outdated":
      return sourceText("error.agent.modelProviderOutdated", { model, provider });
    default:
      return sourceText("error.agent.modelProviderNotConnected", { model, provider });
  }
}

function providerFailedText(model: string, provider: string, message: string): string {
  const detail = shortenDiagnostic(message);
  return matchingSourceKeys(message).length > 0
    ? sourceText("error.agent.modelProviderFailed", { model, provider, detail })
    : sourceText("error.agent.modelProviderFailedCheck", { model, provider, detail });
}

function providerWithoutModelsText(provider: AgentProvider, statuses: readonly ProviderStatusRow[]): string {
  const name = agentProviderName(provider);
  const row = statuses.find((candidate) => candidate.id === provider);
  if (row && !providerCanRun(provider, statuses)) {
    if (row.off) return sourceText("error.agent.providerOff", { provider: name, settings: FIX_IN });
    const message = row.message?.trim();
    if (message)
      return sourceText("error.agent.providerNotReady", {
        provider: name,
        reason: asSentence(shortenDiagnostic(message)),
        settings: FIX_IN,
      });
  }
  return sourceText("error.agent.providerNotListed", { provider: name });
}

function asSentence(text: string): string {
  return /[.!?]$/u.test(text) ? text : `${text}.`;
}

export function requireRunnableChange(
  target: Pick<AgentSummary, "provider" | "model">,
  runtime: Pick<UpdateAgentInput, "provider" | "model">,
  statuses: readonly ProviderStatusRow[],
): void {
  const { provider, model } = runtime;
  if (provider === undefined || model === undefined) return;
  if (provider === target.provider && model === target.model) return;
  requireRunnableProvider({ provider, id: model }, statuses);
}

const NEEDS_USER_STATES: ReadonlySet<AgentProviderState> = new Set(["sign-in-required", "outdated", "error"]);
const FIX_IN = "Server settings > Providers";

function emptyCatalogMessage(provider: AgentProvider): string {
  if (provider === "muse")
    return "Muse Code is signed in, but Muse Code sent no models for this account. Muse Code may not be available in the country where this agent runs, or this account may have no access to Muse Code models. The provider settings cannot fix this. Choose a model from another provider.";
  return `${agentProviderName(provider)} is ready, but it lists no models now. Choose a model from another provider.`;
}

const SHORT_LIST_LENGTH = 8;
const QUERY_RESULT_LIMIT = 20;
const OPENROUTER_NO_MATCH_REASON =
  "OpenRouter lists only the models that are in Pi's model catalog and that the key's account on openrouter.ai allows. A model that is new on OpenRouter shows only after Pi adds it to its catalog, often after a few days; a change on openrouter.ai does not add it sooner. The privacy, provider and guardrail settings of the account on openrouter.ai can also hide a model; the user changes them on openrouter.ai. To use a missing model now, the user adds it with Add custom provider in the Providers settings, with the base URL https://openrouter.ai/api/v1, the OpenRouter key and the model ID.";

const ACCOUNTS_NOTE =
  "The provider's own list is the list of the default account. The models of another account are only the models that this list does not have. That account can also have the models of the provider's own list, but not its missingModels. modelsNotRead: OpenBot has no model list of the account yet.";

export interface ListModelsRequest {
  provider?: AgentProvider | undefined;
  query?: string | undefined;
  inUse?: readonly Pick<AgentModelChoice, "provider" | "model">[];
  customEndpoints?: readonly ListedCustomEndpoint[];
  hiddenModels?: HiddenModels;
}

interface TurnedOffModels {
  models: string[];
  omittedModels?: number;
  reason: string;
}

function turnedOffModels(provider: AgentProvider, off: readonly AgentModelOption[]): TurnedOffModels {
  const listed = off.slice(0, SHORT_LIST_LENGTH).map((model) => model.id);
  const omitted = off.length - listed.length;
  const reason = `These models are turned off, so the model picker does not show them. An admin turns them on in ${FIX_IN} > ${agentProviderName(provider)} > Models.`;
  if (omitted === 0) return { models: listed, reason };
  return {
    models: listed,
    omittedModels: omitted,
    reason: `${reason} The omittedModels in turnedOffModels (${omitted}) counts other models that are turned off too. A list_models query with part of a model's id or name finds them.`,
  };
}

function turnedOffInUseModels(provider: AgentProvider, off: readonly AgentModelOption[]): TurnedOffModels {
  return {
    models: off.map((model) => model.id),
    reason: `These models are turned off, but an agent uses them. The model picker shows each one only where it is already selected, and Add backup model does not offer it. An admin turns them on in ${FIX_IN} > ${agentProviderName(provider)} > Models.`,
  };
}

export interface ListedCustomEndpoint {
  id: string;
  name: string;
  provider: CustomProviderHarness;
  loading: boolean;
  waitsForAgents?: readonly string[];
  modelIds: readonly string[];
}

export type ListedCustomEndpoints = () => readonly ListedCustomEndpoint[];

const NO_ENDPOINTS: ListedCustomEndpoints = () => [];

const CUSTOM_PROVIDER_SETTINGS = `${FIX_IN} > Custom provider`;

interface CustomEndpointModels {
  id: string;
  name: string;
  provider: CustomProviderHarness;
  models: string[];
  omittedModels?: number;
  turnedOffModels?: TurnedOffModels;
  turnedOffInUse?: TurnedOffModels;
  message?: string;
}

function endpointWaitText(endpoint: ListedCustomEndpoint): string {
  const runner = agentProviderName(endpoint.provider);
  if (!endpoint.waitsForAgents) return sourceText("error.agent.endpointLoading", { runner });
  if (endpoint.waitsForAgents.length === 0)
    return sourceText("error.agent.endpointWaitsForWork", { runner, settings: FIX_IN });
  return sourceText("error.agent.endpointWaitsForAgents", {
    runner,
    agents: endpoint.waitsForAgents.join(", "),
    settings: FIX_IN,
  });
}

function escapedCustomModelId(model: string): string {
  const separator = model.indexOf("/");
  return separator > 0 ? composedCustomModelId(model.slice(0, separator), model.slice(separator + 1)) : model;
}

function waitingModelText(
  model: string,
  provider: AgentProvider | undefined,
  statuses: readonly ProviderStatusRow[],
  endpoints: ListedCustomEndpoints,
): string | undefined {
  const escaped = escapedCustomModelId(model);
  const waiting = endpoints().find(
    (endpoint) =>
      endpoint.loading &&
      (provider === undefined || endpoint.provider === provider) &&
      providerCanRun(endpoint.provider, statuses) &&
      endpoint.modelIds.some((id) => id === model || id === escaped || isEncodedModelOf(id, model)),
  );
  return waiting && sourceText("error.agent.modelEndpointLoading", { model, reason: endpointWaitText(waiting) });
}

export function unlistedModelText(
  model: string,
  provider: AgentProvider | undefined,
  models: AgentModelOption[],
  statuses: readonly ProviderStatusRow[],
  hiddenModels: HiddenModels | undefined,
  endpoints: ListedCustomEndpoints,
): string {
  return (
    waitingModelText(model, provider, statuses, endpoints) ??
    sourceText("error.agent.modelNotListed", { model, models: modelList(models, provider, hiddenModels) })
  );
}

function customEndpointModels(
  endpoints: readonly ListedCustomEndpoint[],
  models: readonly AgentModelOption[],
  statuses: readonly ProviderStatusRow[],
  words: readonly string[],
  turnedOff: (model: AgentModelOption) => boolean,
  offInUse: (model: AgentModelOption) => boolean,
): CustomEndpointModels[] {
  return endpoints.flatMap((endpoint) => {
    const runner = agentProviderName(endpoint.provider);
    const canRun = providerCanRun(endpoint.provider, statuses);
    const all = canRun
      ? models.filter((model) => model.provider === endpoint.provider && model.id.startsWith(`${endpoint.id}/`))
      : [];
    const own = all.filter((model) => !turnedOff(model));
    const off = all.filter((model) => turnedOff(model) && (words.length === 0 || matchesQuery(model, words)));
    const matching = words.length > 0 ? own.filter((model) => matchesQuery(model, words)) : own;
    const listed = matching.slice(0, SHORT_LIST_LENGTH).map((model) => model.id);
    const usedOff = matching.filter(offInUse);
    let message: string | undefined;
    if (!canRun) message = `${runner} runs this endpoint and cannot run now. The user fixes it in ${FIX_IN}.`;
    else if (endpoint.loading) message = endpointWaitText(endpoint);
    else if (all.length === 0)
      message = `${runner} lists no model of this endpoint. The user checks it in ${CUSTOM_PROVIDER_SETTINGS}.`;
    if (listed.length === 0 && message === undefined && off.length === 0) return [];
    return {
      id: endpoint.id,
      name: endpoint.name,
      provider: endpoint.provider,
      models: listed,
      ...(matching.length > listed.length ? { omittedModels: matching.length - listed.length } : {}),
      ...(off.length > 0 ? { turnedOffModels: turnedOffModels(endpoint.provider, off) } : {}),
      ...(usedOff.length > 0 ? { turnedOffInUse: turnedOffInUseModels(endpoint.provider, usedOff) } : {}),
      ...(message === undefined ? {} : { message }),
    };
  });
}

function shortList(own: AgentModelOption[], pinned: ReadonlySet<string>): AgentModelOption[] {
  let room = SHORT_LIST_LENGTH - own.filter((model) => pinned.has(model.id)).length;
  return own.filter((model) => {
    if (pinned.has(model.id)) return true;
    room -= 1;
    return room >= 0;
  });
}

function matchesQuery(model: AgentModelOption, words: readonly string[]): boolean {
  const text = `${model.id} ${model.name}`.toLowerCase();
  return words.every((word) => text.includes(word));
}

export function listModelsPayload(
  models: AgentModelOption[],
  preferredProvider: AgentProvider,
  accounts: ProviderAccountRows,
  statuses: readonly ProviderStatusRow[],
  request: ListModelsRequest = {},
): {
  preferredProvider: AgentProvider;
  providers: ProviderModels[];
  unavailableProviders?: {
    provider: AgentProvider;
    state: AgentProviderState;
    off?: true;
    message?: string;
    fixIn?: string;
  }[];
  customProviders?: { settings: string; endpoints: CustomEndpointModels[] };
} {
  const words = request.query?.toLowerCase().split(/\s+/).filter(Boolean) ?? [];
  let resultRoom = QUERY_RESULT_LIMIT;
  const inUseKeys = new Set((request.inUse ?? []).map((choice) => `${choice.provider}\u0000${choice.model}`));
  const hidden = (model: AgentModelOption) => request.hiddenModels?.(model.provider)?.has(model.id) === true;
  const used = (model: AgentModelOption) => inUseKeys.has(`${model.provider}\u0000${model.id}`);
  const turnedOff = (model: AgentModelOption) => hidden(model) && !used(model);
  const offInUse = (model: AgentModelOption) => model.listing !== "kept" && hidden(model) && used(model);
  const providers = AGENT_PROVIDERS.filter((id) => request.provider === undefined || id === request.provider).flatMap(
    (id) => {
      const fallback = providerDefault(id, models, request.hiddenModels);
      if (!fallback || !providerCanRun(id, statuses)) return [];
      const inUse = (request.inUse ?? []).filter((choice) => choice.provider === id).map((choice) => choice.model);
      const own = models.filter(
        (model) => model.provider === id && !turnedOff(model) && (model.listing !== "kept" || inUse.includes(model.id)),
      );
      const candidates = words.length > 0 ? own.filter((model) => matchesQuery(model, words)) : own;
      let listed: AgentModelOption[];
      if (words.length > 0) {
        listed = candidates.slice(0, resultRoom);
        resultRoom -= listed.length;
      } else {
        listed = shortList(own, new Set([fallback.id, ...inUse]));
      }
      const omitted = candidates.length - listed.length;
      const usedOff = listed.filter(offInUse);
      const rows = accounts(id);
      const off = models.filter(
        (model) =>
          model.provider === id &&
          model.listing !== "kept" &&
          turnedOff(model) &&
          (words.length === 0 || matchesQuery(model, words)),
      );
      return [
        {
          provider: id,
          defaultModel: fallback.id,
          models: listed.map(toolModel),
          ...(omitted > 0 ? { omittedModels: omitted } : {}),
          ...(off.length > 0 ? { turnedOffModels: turnedOffModels(id, off) } : {}),
          ...(usedOff.length > 0 ? { turnedOffInUse: turnedOffInUseModels(id, usedOff) } : {}),
          ...(id === "openrouter" && words.length > 0 && candidates.length === 0
            ? { noMatchReason: OPENROUTER_NO_MATCH_REASON }
            : {}),
          ...(rows
            ? {
                ...(rows.length > 1 ? { accountsNote: ACCOUNTS_NOTE } : {}),
                accounts: rows.map((account) => {
                  const extra = (account.models ?? []).filter(
                    (model) => words.length === 0 || matchesQuery(model, words),
                  );
                  const accessPrograms = (account.modelAccessPrograms ?? []).filter((entry) =>
                    listed.some((model) => model.id === entry.id),
                  );
                  const missing = (account.missingModels ?? []).filter((id) => listed.some((model) => model.id === id));
                  return {
                    id: account.id,
                    label: account.label,
                    state: account.state,
                    ...(account.usesApiKey ? { usesApiKey: true } : {}),
                    ...(extra.length > 0 ? { models: extra.map(toolModel) } : {}),
                    ...(accessPrograms.length > 0 ? { modelAccessPrograms: accessPrograms } : {}),
                    ...(missing.length > 0 ? { missingModels: missing } : {}),
                    ...(account.id !== DEFAULT_PROVIDER_ACCOUNT_ID && !account.models
                      ? { modelsNotRead: true as const }
                      : {}),
                  };
                }),
              }
            : {}),
        },
      ];
    },
  );
  const unavailableProviders = statuses.flatMap((row) => {
    if (
      !(request.provider === undefined ? !row.off && NEEDS_USER_STATES.has(row.state) : row.id === request.provider) ||
      providers.some((listed) => listed.provider === row.id)
    )
      return [];
    const available = !row.off && row.state === "available";
    const ready = available && !row.message && !row.lastError;
    const message = ready ? emptyCatalogMessage(row.id) : row.message || (available ? row.lastError : null);
    return [
      {
        provider: row.id,
        state: row.state,
        ...(row.off ? { off: true as const } : {}),
        ...(message ? { message } : {}),
        ...(ready && row.id === "muse" ? {} : { fixIn: FIX_IN }),
      },
    ];
  });
  const endpoints = customEndpointModels(
    (request.customEndpoints ?? []).filter(
      (endpoint) => request.provider === undefined || endpoint.provider === request.provider,
    ),
    models,
    statuses,
    words,
    turnedOff,
    offInUse,
  );
  return {
    preferredProvider,
    providers,
    ...(unavailableProviders.length > 0 ? { unavailableProviders } : {}),
    ...(endpoints.length > 0
      ? {
          customProviders: { settings: CUSTOM_PROVIDER_SETTINGS, endpoints },
        }
      : {}),
  };
}

export function agentAccountSetup(agent: AgentSummary) {
  const choice = (model: AgentModelChoice) => ({
    provider: model.provider,
    model: model.model,
    providerAccountId: model.providerAccountId ?? DEFAULT_PROVIDER_ACCOUNT_ID,
  });
  const backup = (model: AgentBackupModelChoice) => ({
    ...choice(model),
    ...(model.reasoningEffort === undefined ? {} : { reasoningEffort: model.reasoningEffort }),
  });
  return {
    providerAccountId: agent.providerAccountId ?? DEFAULT_PROVIDER_ACCOUNT_ID,
    backupModels: agent.backupModels ? { ...agent.backupModels, order: agent.backupModels.order.map(backup) } : null,
    usageLimitReturn: agent.usageLimitReturn
      ? {
          ...choice(agent.usageLimitReturn),
          reasoningEffort: agent.usageLimitReturn.reasoningEffort,
          ...(returnsAfterProviderError(agent.usageLimitReturn.cause) ? { cause: "provider-error" } : {}),
        }
      : null,
  };
}

function listedAccountId(
  provider: AgentProvider,
  accountId: string,
  rows: readonly ProviderAccountStatus[] | undefined,
): string {
  if (provider !== "claude" || accountId !== CLAUDE_API_KEY_ACCOUNT_ID || !rows) return accountId;
  if (rows.some((account) => account.id === accountId)) return accountId;
  return rows.find((account) => account.id === DEFAULT_PROVIDER_ACCOUNT_ID && account.usesApiKey)?.id ?? accountId;
}

export function requireListedAccount(
  provider: AgentProvider,
  accountId: string,
  rows: readonly ProviderAccountStatus[] | undefined,
): string {
  const listedId = listedAccountId(provider, accountId, rows);
  if (listedId === DEFAULT_PROVIDER_ACCOUNT_ID || rows?.some((account) => account.id === listedId)) return listedId;
  throw new AgentSettingsRefused(
    sourceText("error.provider.accountNotFound", { provider: agentProviderName(provider) }),
  );
}

export function providerAccountIdForEmail(rows: readonly ProviderAccountStatus[] | undefined, email: string): string {
  const wanted = email.trim().toLowerCase();
  const matches = (rows ?? []).filter((account) => account.email?.trim().toLowerCase() === wanted);
  const [match, ...others] = matches;
  if (!match) {
    throw new Error(
      "No account of this provider has this email. Pass provider for an account of another provider, or ask the user which account to use.",
    );
  }
  if (others.length > 0) {
    throw new Error("More than one account of this provider has this email. Ask the user which one to use.");
  }
  return match.id;
}

export function ownModelAfterUpdate(
  target: AgentSummary,
  runtime: Pick<UpdateAgentInput, "provider" | "model" | "reasoningEffort">,
  providerAccountId?: string | null,
): { own: AgentModelChoice; returnsToOwn: boolean } {
  const provider = runtime.provider ?? target.provider;
  const queued =
    runtime.provider === undefined &&
    runtime.model === undefined &&
    runtime.reasoningEffort === undefined &&
    providerAccountId === undefined
      ? target.pendingRuntime
      : undefined;
  const after: AgentModelChoice = queued
    ? { provider: queued.provider, model: queued.model, providerAccountId: queued.providerAccountId }
    : {
        provider,
        model: runtime.model ?? target.model,
        providerAccountId: requestedAccount(target, provider, providerAccountId),
      };
  const returnTo =
    runtime.model === undefined && sameAgentModelChoice(after, target) ? target.usageLimitReturn : undefined;
  return { own: returnTo ?? after, returnsToOwn: returnTo !== undefined };
}

export function requestedBackupModels(
  request: AgentBackupModels | null,
  modelsOf: (choice: Pick<AgentModelChoice, "provider" | "providerAccountId">) => AgentModelOption[],
  accounts: ProviderAccountRows,
  own: AgentModelChoice,
  statuses: readonly ProviderStatusRow[],
  saved: AgentBackupModels | null | undefined,
  endpoints: ListedCustomEndpoints = NO_ENDPOINTS,
): { backups: AgentBackupModels | null; ownRequested: boolean } {
  if (request === null) return { backups: null, ownRequested: false };
  const order: AgentBackupModelChoice[] = [];
  let ownRequested = false;
  const add = (choice: AgentBackupModelChoice) => {
    if (sameAgentModelChoice(own, choice)) ownRequested = true;
    else if (!order.some((other) => sameAgentModelChoice(other, choice))) order.push(choice);
  };
  for (const { provider, model, providerAccountId, reasoningEffort } of request.order) {
    const rows = accounts(provider);
    const accountId = listedAccountId(provider, providerAccountId ?? DEFAULT_PROVIDER_ACCOUNT_ID, rows);
    if (rows ? !rows.some((account) => account.id === accountId) : accountId !== DEFAULT_PROVIDER_ACCOUNT_ID) {
      const kept = saved?.order.find((choice) =>
        sameAgentModelChoice(choice, { provider, model, ...(providerAccountId ? { providerAccountId } : {}) }),
      );
      if (kept) {
        add(kept);
        continue;
      }
      throw new AgentSettingsRefused(
        sourceText("error.provider.accountNotFound", { provider: agentProviderName(provider) }),
      );
    }
    const account = accountId === DEFAULT_PROVIDER_ACCOUNT_ID ? {} : { providerAccountId: accountId };
    const unchanged = saved?.order.find(
      (choice) =>
        sameAgentModelChoice(choice, { provider, model, ...account }) && choice.reasoningEffort === reasoningEffort,
    );
    let listed: AgentModelOption | null;
    try {
      listed = requestedToolModel(
        { provider, model, reasoningEffort },
        modelsOf({ provider, ...account }),
        statuses,
        undefined,
        endpoints,
      );
    } catch (error) {
      if (!unchanged || !(error instanceof AgentSettingsRefused)) throw error;
      add(unchanged);
      continue;
    }
    const choice: AgentBackupModelChoice = {
      provider,
      model: listed?.id ?? model,
      ...account,
      ...(reasoningEffort === undefined ? {} : { reasoningEffort }),
    };
    add(choice);
  }
  const switchAt = request.switchAtPercentLeft ?? saved?.switchAtPercentLeft;
  return {
    backups:
      request.automatic || order.length > 0
        ? withAgentBackupSwitchPercent({ automatic: request.automatic, order }, switchAt || undefined)
        : null,
    ownRequested,
  };
}

function namedChoice(choice: AgentModelChoice): string {
  return `${choice.provider} ${choice.model} (account ${choice.providerAccountId ?? DEFAULT_PROVIDER_ACCOUNT_ID})`;
}

export function skippedBackupsNote(agent: Pick<AgentSummary, "access" | "backupModels">): string | null {
  if (!workspaceAccessEnforced(agent)) return null;
  const order = agent.backupModels?.order ?? [];
  const skipped = order.filter((choice) => workspaceOnlyUnavailable(choice.provider));
  if (skipped.length === 0) return null;
  const otherWay =
    skipped.length === order.length ? " To keep Workspace only, add a backup model from Claude or ChatGPT." : "";
  return `This agent has Workspace only. On this computer, these backup models do not work with Workspace only, so OpenBot skips them: ${skipped.map(namedChoice).join(", ")}. Tell the user. To use them, the user must change Permissions to Full access in the agent settings; an agent cannot do that.${otherWay}`;
}

export function ownBackupNote(own: AgentModelChoice, returnsToOwn: boolean): string {
  const named = namedChoice(own);
  return returnsToOwn
    ? `${named} is not saved in backupModels: it is this agent's own model, the one that it goes back to from the backup in use. A model cannot be its own backup.`
    : `${named} is not saved in backupModels: it is this agent's own model. A model cannot be its own backup.`;
}

function modelList(models: AgentModelOption[], provider?: AgentProvider, hiddenModels?: HiddenModels): string {
  const ids = (id: AgentProvider) => {
    const own = models.filter((model) => model.provider === id && model.listing !== "kept");
    const fallback = providerDefault(id, models, hiddenModels);
    const listed = shortList(own, new Set(fallback ? [fallback.id] : [])).map((model) => model.id);
    return [...listed, ...(listed.length < own.length ? ["…"] : [])].join(", ");
  };
  if (provider !== undefined) return ids(provider);
  return AGENT_PROVIDERS.flatMap((id) =>
    models.some((model) => model.provider === id) ? [`${id}: ${ids(id)}`] : [],
  ).join("; ");
}

export const recheckRequestedProviders = Effect.fn("ModelTools.recheckRequestedProviders")(function* (
  requests: readonly ModelRequest[],
  hooks: {
    listModels(): AgentModelOption[];
    recheckMissingProviders(providers?: readonly AgentProvider[]): Effect.Effect<void>;
  },
) {
  const named = requests.filter(({ provider, model }) => provider !== undefined || model !== undefined);
  if (named.length === 0) return;
  const models = hooks.listModels();
  const providers = named.map(
    ({ provider, model }) => provider ?? models.find((candidate) => candidate.id === model)?.provider,
  );
  const known = providers.filter((provider) => provider !== undefined);
  yield* hooks.recheckMissingProviders(known.length === providers.length ? [...new Set(known)] : undefined);
});

export function requestedToolModel(
  request: ModelRequest,
  models: AgentModelOption[],
  statuses: readonly ProviderStatusRow[],
  hiddenModels?: HiddenModels,
  endpoints: ListedCustomEndpoints = NO_ENDPOINTS,
): AgentModelOption | null {
  const { provider, model } = request;
  const own = (candidate: AgentModelOption) => provider === undefined || candidate.provider === provider;
  if (!models.some(own)) {
    const waiting = model === undefined ? undefined : waitingModelText(model, provider, statuses, endpoints);
    if (waiting) throw new AgentSettingsRefused(waiting);
    if (provider !== undefined) throw new AgentSettingsRefused(providerWithoutModelsText(provider, statuses));
  }
  let chosen: AgentModelOption | null = null;
  if (model !== undefined) {
    const escaped = escapedCustomModelId(model);
    chosen =
      models.find((candidate) => candidate.id === model && own(candidate)) ??
      models.find((candidate) => isEncodedModelOf(candidate.id, model) && own(candidate)) ??
      models.find((candidate) => candidate.id === escaped && own(candidate)) ??
      null;
    if (!chosen && models.length === 0) throw new AgentSettingsRefused(sourceText("error.agent.modelUnavailable"));
    if (!chosen) {
      const base = `${model.includes("[") ? model.slice(0, model.indexOf("[")) : model}[`;
      const first = models.find(
        (candidate) => candidate.id.startsWith(base) && (provider === undefined || candidate.provider === provider),
      );
      const variants = first
        ? models.filter((candidate) => candidate.provider === first.provider && candidate.id.startsWith(base))
        : [];
      throw new AgentSettingsRefused(
        first
          ? sourceText("error.agent.modelVariantNotListed", {
              model,
              provider: agentProviderName(first.provider),
              models: variants.map((candidate) => candidate.id).join(", "),
            })
          : unlistedModelText(model, provider, models, statuses, hiddenModels, endpoints),
      );
    }
  } else if (provider !== undefined) {
    chosen = providerDefault(provider, models, hiddenModels);
  }
  if (chosen && request.reasoningEffort !== undefined) requireReasoningEffort(chosen, request.reasoningEffort);
  return chosen;
}

export function requireReasoningEffort(model: AgentModelOption, effort: AgentReasoningEffort): void {
  if (model.reasoningEffortsPending)
    throw new AgentSettingsRefused(sourceText("error.agent.reasoningEffortsPending", { model: model.id }));
  if (model.supportedReasoningEfforts.includes(effort)) return;
  throw new AgentSettingsRefused(
    model.reasoningEffortConfigurable === false
      ? sourceText("error.agent.reasoningEffortNotConfigurable", { model: model.id })
      : sourceText("error.agent.reasoningEffortUnsupported", {
          model: model.id,
          effort,
          efforts: model.supportedReasoningEfforts.join(", "),
        }),
  );
}

export function agentReasoningEffort(
  agent: Pick<AgentSummary, "provider" | "model" | "reasoningEffort">,
  models: AgentModelOption[],
): { reasoningEffort?: AgentReasoningEffort } {
  const model = models.find((candidate) => candidate.provider === agent.provider && candidate.id === agent.model);
  return model?.reasoningEffortConfigurable === false ? {} : { reasoningEffort: agent.reasoningEffort };
}

function allowedCyberAccessPrograms(
  choice: { provider: AgentSummary["provider"]; model: string; providerAccountId?: string | undefined },
  models: readonly AgentModelOption[],
  accounts: readonly ProviderAccountStatus[] | undefined,
): CyberAccessProgram[] | undefined {
  if (choice.provider !== "codex") return undefined;
  const accountId = choice.providerAccountId;
  if (accountId && accountId !== DEFAULT_PROVIDER_ACCOUNT_ID) {
    const entry = accountModelAccessPrograms(accounts, accountId, choice.model);
    return hasDaybreakAccessProgram(entry?.cyberAccessPrograms) ? entry?.cyberAccessPrograms : undefined;
  }
  const model = models.find((candidate) => candidate.provider === "codex" && candidate.id === choice.model);
  return hasDaybreakAccessProgram(model?.cyberAccessPrograms) ? model?.cyberAccessPrograms : undefined;
}

export function agentCyberAccess(
  agent: Pick<AgentSummary, "provider" | "model" | "providerAccountId" | "cyberAccessProgram">,
  models: readonly AgentModelOption[],
  accounts: readonly ProviderAccountStatus[] | undefined,
): { cyberAccessProgram?: CyberAccessProgram; availableCyberAccessPrograms?: CyberAccessProgram[] } {
  const allowed = allowedCyberAccessPrograms(agent, models, accounts);
  if (!allowed && !agent.cyberAccessProgram) return {};
  const effective: CyberAccessProgram =
    agent.cyberAccessProgram && allowed?.includes(agent.cyberAccessProgram) ? agent.cyberAccessProgram : "standard";
  return {
    cyberAccessProgram: effective,
    ...(allowed ? { availableCyberAccessPrograms: allowed } : {}),
  };
}

export function requireAllowedCyberAccessProgram(
  program: CyberAccessProgram | undefined,
  choice: { provider: AgentSummary["provider"]; model: string; providerAccountId?: string | undefined },
  models: readonly AgentModelOption[],
  accounts: readonly ProviderAccountStatus[] | undefined,
): void {
  if (program === undefined || program === "standard") return;
  if (choice.provider !== "codex") {
    throw new AgentSettingsRefused("Only ChatGPT (Codex) agents support Daybreak.");
  }
  const allowed = allowedCyberAccessPrograms(choice, models, accounts);
  if (!allowed?.includes(program)) {
    throw new AgentSettingsRefused("This account and model do not offer that Daybreak option.");
  }
}

function ownProviderFirst(models: AgentModelOption[], provider: AgentProvider): AgentModelOption[] {
  return [
    ...models.filter((model) => model.provider === provider),
    ...models.filter((model) => model.provider !== provider),
  ];
}

export interface AccountModelLists {
  agentModels(choice: Pick<AgentModelChoice, "provider" | "providerAccountId">): AgentModelOption[];
  poolModel?(provider: AgentProvider, model: string): AgentModelOption | undefined;
}

function requestedAccount(
  target: Pick<AgentSummary, "provider" | "providerAccountId">,
  provider: AgentProvider,
  providerAccountId: string | null | undefined,
): string | undefined {
  if (providerAccountId !== undefined) return providerAccountId ?? undefined;
  return provider === target.provider ? target.providerAccountId : undefined;
}

export function requestModels(
  target: Pick<AgentSummary, "provider" | "providerAccountId">,
  request: Pick<ModelRequest, "provider" | "model"> & { providerAccountId?: string | null | undefined },
  lists: AccountModelLists,
): AgentModelOption[] {
  const provider = request.provider ?? target.provider;
  const models = lists.agentModels({
    provider,
    providerAccountId: requestedAccount(target, provider, request.providerAccountId),
  });
  const pooled =
    !request.providerAccountId && request.model !== undefined ? lists.poolModel?.(provider, request.model) : undefined;
  return pooled ? [...models, pooled] : models;
}

export function requestedRuntime(
  target: Pick<AgentSummary, "provider" | "model" | "reasoningEffort" | "pendingRuntime">,
  request: ModelRequest,
  models: AgentModelOption[],
  statuses: readonly ProviderStatusRow[],
  hiddenModels?: HiddenModels,
  endpoints: ListedCustomEndpoints = NO_ENDPOINTS,
): Pick<UpdateAgentInput, "provider" | "model" | "reasoningEffort"> {
  if (request.provider === undefined && request.model === undefined && request.reasoningEffort === undefined) {
    return {};
  }
  const requested = requestedToolModel(
    request,
    request.provider === undefined ? ownProviderFirst(models, target.provider) : models,
    statuses,
    hiddenModels,
    endpoints,
  );
  if (requested) {
    const effortOwner = target.pendingRuntime?.provider === requested.provider ? target.pendingRuntime : target;
    const nextEffort = effortOwner.reasoningEffort;
    const sameModel = requested.provider === effortOwner.provider && requested.id === effortOwner.model;
    const keptEffort = (
      sameModel
        ? keepsReasoningEffort(requested, nextEffort)
        : requested.supportedReasoningEfforts.includes(nextEffort)
    )
      ? nextEffort
      : requested.defaultReasoningEffort;
    return {
      provider: requested.provider,
      model: requested.id,
      reasoningEffort: request.reasoningEffort ?? keptEffort,
    };
  }
  if (request.reasoningEffort === undefined) return {};
  const current = models.find((model) => model.provider === target.provider && model.id === target.model);
  if (!current) {
    throw new AgentSettingsRefused(
      unlistedModelText(target.model, target.provider, models, statuses, hiddenModels, endpoints),
    );
  }
  requireReasoningEffort(current, request.reasoningEffort);
  return { reasoningEffort: request.reasoningEffort };
}
