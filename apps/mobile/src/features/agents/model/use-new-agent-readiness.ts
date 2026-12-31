import type { AgentStatus } from "@openbot/contracts/ipc";
import { useQuery } from "@tanstack/react-query";
import { customEndpointIds, isCustomEndpointModel } from "@/features/agents/model/agent-model-picker";
import {
  automaticRuntime,
  type NewAgentHost,
  type NewAgentReadiness,
  newAgentReadiness,
} from "@/features/agents/model/new-agent-readiness";
import { useQueryScope } from "@/features/auth/context/mobile-session-context";
import {
  useHostDefaultModel,
  useProviderAdmin,
  useServerCustomProviders,
} from "@/features/servers/model/use-server-providers";
import {
  useMobileWorkspaceActions,
  useMobileWorkspaceSelector,
} from "@/features/workspace/context/mobile-workspace-context";
import { queryKeys } from "@/features/workspace/model/query-keys";
import { showsOnline } from "@/features/workspace/model/server-status";

export function useNewAgentReadiness(serverId: string) {
  const { loadAgentStatus, loadAgentModels } = useMobileWorkspaceActions();
  const queryScope = useQueryScope();
  const online = useMobileWorkspaceSelector((workspace) =>
    showsOnline(workspace.servers.find((server) => server.id === serverId)),
  );
  const choosesModel = useMobileWorkspaceSelector((workspace) => workspace.canChooseNewAgentModel(serverId));
  const { admin } = useProviderAdmin(serverId);
  const onlineAdmin = online ? admin : null;
  const status = useQuery({
    queryKey: queryKeys.providerStatus(queryScope, serverId),
    queryFn: () => loadAgentStatus(serverId),
    enabled: online,
    retry: false,
  });
  const models = useQuery({
    queryKey: queryKeys.agentModels(queryScope, serverId),
    queryFn: () => loadAgentModels(serverId),
    enabled: online,
    retry: false,
  });
  const { readable, current: hostDefault } = useHostDefaultModel(serverId, online);
  const defaultProvider = hostDefault.data?.provider;
  const customProviders = useServerCustomProviders(serverId, onlineAdmin).list.data;

  const evaluate = (providers: AgentStatus["providers"], offered: NewAgentHost["models"]): NewAgentReadiness => {
    const customIds = customProviders ? customEndpointIds(customProviders) : null;
    const readiness = newAgentReadiness({
      providers,
      models: offered,
      defaultProvider,
      isSavedEndpoint: customIds ? (model) => isCustomEndpointModel(model, customIds) : null,
    });
    return choosesModel || readiness.state === "blocked" ? readiness : { state: "ready", other: null };
  };
  const readiness = evaluate(status.data?.providers, models.data);

  const check = async (): Promise<NewAgentReadiness> => {
    if (readiness.state !== "blocked") return readiness;
    const [nextStatus, nextModels] = await Promise.all([status.refetch(), models.refetch()]);
    if (nextStatus.isError || nextModels.isError) return { state: "ready", other: null };
    return evaluate(nextStatus.data?.providers, nextModels.data);
  };

  const automatic = automaticRuntime(readiness, hostDefault.data, models.data);
  const automaticPending = online && readable && automatic === null && (hostDefault.isPending || models.isPending);

  return { readiness, check, automatic, automaticPending, defaultReadable: readable };
}
