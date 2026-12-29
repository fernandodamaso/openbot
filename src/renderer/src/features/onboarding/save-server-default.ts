import {
  type AgentModelId,
  type AgentProviderId,
  customProviderOfModel,
  type HostDefaultProvider,
  type OpenBotDesktopApi,
  type SaveSetupInput,
  type ServerSummary,
} from "@openbot/contracts/ipc";
import { PROVIDER_DEFAULT_CAPABILITY } from "@openbot/contracts/team-protocol/provider-default-v1";
import { toast } from "@openbot/ui";
import {
  type CreationPreference,
  savedCreationDefault,
  savedDefaultRuns,
} from "@openbot/ui/features/agents/agent-creation-model";
import { currentText } from "@openbot/ui/text";
import { serverCanAdminister } from "../servers/server-capabilities";
import type { HostProviderSettings } from "../settings/ProviderSettingsSection";

type ServerDefaultCalls = Pick<OpenBotDesktopApi["providerAdmin"], "hostDefaultProvider" | "setHostDefaultProvider">;

export interface ServerProviderChoice {
  provider: AgentProviderId;
  model: AgentModelId | null;
  chosenByUser: boolean;
}

type ServerProviders = Pick<HostProviderSettings, "agentStatus" | "customProviders" | "offProviders">;

export function chosenServerDefault(
  saved: CreationPreference | null,
  { provider, model, chosenByUser }: ServerProviderChoice,
  customProviders: ServerProviders["customProviders"],
): SaveSetupInput {
  const savedModel = saved?.preferredModel;
  const leavesEndpoint = chosenByUser && savedModel && customProviderOfModel(savedModel, customProviders ?? []);
  return savedCreationDefault(saved, provider, model ?? (leavesEndpoint ? null : undefined));
}

const isBuiltInDefault = (saved: HostDefaultProvider) =>
  saved.preferredProvider === "codex" && saved.preferredModel === null;

function outranksAutomaticChoice(saved: HostDefaultProvider, { agentStatus, offProviders }: ServerProviders): boolean {
  const provider = saved.preferredProvider;
  if (provider === null) return true;
  if (offProviders?.includes(provider)) return false;
  if (isBuiltInDefault(saved))
    return agentStatus.providers?.some((row) => row.id === provider && row.state === "available") ?? false;
  return savedDefaultRuns(saved, undefined, agentStatus, false);
}

async function save(
  calls: ServerDefaultCalls,
  serverId: string,
  host: ServerProviders,
  choice: ServerProviderChoice,
): Promise<void> {
  const saved = await calls.hostDefaultProvider(serverId);
  const next = chosenServerDefault(saved, choice, host.customProviders);
  if (saved.preferredProvider === next.preferredProvider) {
    if (saved.preferredModel === next.preferredModel) return;
  } else if (!choice.chosenByUser && outranksAutomaticChoice(saved, host)) return;
  await calls.setHostDefaultProvider(next, serverId);
}

export async function saveServerDefault(
  calls: ServerDefaultCalls,
  server: ServerSummary,
  { agentStatus, customProviders, offProviders }: ServerProviders,
  choice: ServerProviderChoice,
): Promise<void> {
  if (!serverCanAdminister(server, PROVIDER_DEFAULT_CAPABILITY)) return;
  try {
    await save(calls, server.id, { agentStatus, customProviders, offProviders }, choice);
  } catch {
    const { t } = currentText();
    toast.error(t("onboarding.server.saveFailed", { server: server.name }), {
      description: t("onboarding.server.saveFailedHint"),
    });
  }
}
