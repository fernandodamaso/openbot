import {
  type AgentModelOption,
  type AgentProviderId,
  type CustomProviderHarness,
  type CustomProviderSummary,
  DEFAULT_CUSTOM_PROVIDER_HARNESS,
  type HostProviderAccounts,
  modelsMissingOnAll,
} from "@openbot/contracts/ipc";
import { isPlanlessAccount } from "@/features/servers/model/provider-admin";
import { createPickerStore } from "@/shared/lib/picker-store";

export interface AgentModelPickerRequest {
  serverId: string;
  provider: AgentProviderId;
  model: string | undefined;
  accountModels: readonly AgentModelOption[];
  shows: (option: AgentModelOption) => boolean;
  anyProvider?: boolean;
  choose: (option: AgentModelOption) => void;
}

export const useAgentModelPicker = createPickerStore<AgentModelPickerRequest>();

export type CustomEndpointIds = ReadonlyMap<string, CustomProviderHarness>;

export function customEndpointIds(providers: readonly CustomProviderSummary[] | undefined): CustomEndpointIds {
  return new Map(providers?.map((provider) => [provider.id, provider.harness ?? DEFAULT_CUSTOM_PROVIDER_HARNESS]));
}

export function isCustomEndpointModel(
  option: Pick<AgentModelOption, "provider" | "id">,
  customIds: CustomEndpointIds,
): boolean {
  const separator = option.id.indexOf("/");
  return separator > 0 && customIds.get(option.id.slice(0, separator)) === option.provider;
}

export function withAccountModels(
  options: readonly AgentModelOption[],
  accountModels: readonly AgentModelOption[],
): AgentModelOption[] {
  const listed = new Set(options.map((option) => option.id));
  return [
    ...options,
    ...accountModels.filter((option) => {
      if (listed.has(option.id)) return false;
      listed.add(option.id);
      return true;
    }),
  ];
}

export function currentProviderFirst(
  options: readonly AgentModelOption[],
  provider: AgentProviderId,
): AgentModelOption[] {
  return [
    ...options.filter((option) => option.provider === provider),
    ...options.filter((option) => option.provider !== provider),
  ];
}

export function missingAccountModels(
  host: HostProviderAccounts | null,
  provider: AgentProviderId,
  accountId: string,
  usesPool: boolean,
): ReadonlySet<string> {
  const accounts = host?.providers.find((entry) => entry.provider === provider)?.accounts ?? [];
  const pool = usesPool ? host?.pools?.find((entry) => entry.provider === provider)?.pool : undefined;
  const members = pool
    ? accounts.filter((account) => !isPlanlessAccount(provider, account) && !pool.leftOut.includes(account.id))
    : [];
  return modelsMissingOnAll(
    members.some((account) => account.id === accountId)
      ? members.filter((account) => account.state === "connected")
      : accounts.filter((account) => account.id === accountId),
  );
}

export function poolAccountModels(
  host: HostProviderAccounts | null,
  provider: AgentProviderId,
  accountId: string,
): AgentModelOption[] {
  const pool = host?.pools?.find((entry) => entry.provider === provider)?.pool;
  const member = (id: string) => !isPlanlessAccount(provider, { id }) && !pool?.leftOut.includes(id);
  if (!pool?.accountModels || !member(accountId)) return [];
  return (host?.providers.find((entry) => entry.provider === provider)?.accounts ?? []).flatMap((account) =>
    account.state === "connected" && member(account.id) ? (account.models ?? []) : [],
  );
}
