import { useProviders } from "../../providers";
import { useAgents } from "../agents/agents-context";
import { useCustomProviders } from "../custom-providers/custom-providers-context";
import { useProviderDetection } from "../custom-providers/provider-detection-context";
import { serverSupportsCapability } from "../servers/server-capabilities";
import { useServers } from "../servers/servers-context";
import type { HostProviderSettings } from "../settings/ProviderSettingsSection";
import { providerKeyApi } from "../settings/provider-key-api";
import type { SetupProviderProps } from "./SetupProviderPicker";

const localProviderKeyApi = { ...providerKeyApi, readsClaudeKey: true };

export function useSetupProviderProps(): SetupProviderProps {
  const { agentStatus } = useAgents();
  const providers = useProviders();
  const endpoints = useCustomProviders();
  const detection = useProviderDetection();
  const downloads = () => providers.providerRuntimeDownloadsAvailable();
  const guides = () => !providers.providerRuntimeDownloadsAvailable();
  return {
    get agentStatus() {
      return agentStatus();
    },
    get refreshingProviders() {
      return (
        providers.refreshingProviders() || agentStatus().phase === "starting" || agentStatus().phase === "restarting"
      );
    },
    get providerRuntimeStatuses() {
      return downloads() ? providers.providerRuntimeStatuses() : undefined;
    },
    get providerAvailableVersions() {
      return downloads() ? providers.providerAvailableVersions() : undefined;
    },
    get onUpdateProvider() {
      return downloads() ? providers.startProviderUpdate : undefined;
    },
    get onDownloadProvider() {
      return downloads() ? providers.downloadProviderRuntime : undefined;
    },
    get onCancelProviderDownload() {
      return downloads() ? providers.cancelProviderRuntimeDownload : undefined;
    },
    get onCancelProviderSignIn() {
      return providers.cancelProviderSignIn;
    },
    get onInstallProvider() {
      return providers.openProviderInstallGuide;
    },
    get onSignInProvider() {
      return guides() ? providers.connectProvider : undefined;
    },
    get providerKeys() {
      return downloads() ? localProviderKeyApi : undefined;
    },
    get connection() {
      return providers.connection;
    },
    get onRefreshProviders() {
      return guides() ? providers.refreshAgentProviders : undefined;
    },
    get onRecheckProviders() {
      return providers.refreshAgentProviders;
    },
    get customProviders() {
      return endpoints.customProviders();
    },
    get onAddCustomProvider() {
      return endpoints.saveCustomProvider;
    },
    get onDeleteCustomProvider() {
      return endpoints.deleteCustomProvider;
    },
    get providerDetection() {
      return detection.detection();
    },
    get detectedProviderApi() {
      return detection.firstRunApi;
    },
    get takenAgentIds() {
      return detection.takenAgentIds();
    },
  };
}

export function useHostProviderSettings(): () => HostProviderSettings | undefined {
  const { agentStatus } = useAgents();
  const providers = useProviders();
  const { servers } = useServers();
  const adminServer = () => servers().find((server) => server.id === providers.providerAdminServerId());
  const downloads = () => providers.providerRuntimeDownloadsAvailable();
  const settings: HostProviderSettings = {
    get agentStatus() {
      return agentStatus();
    },
    get providerRuntimeStatuses() {
      return downloads() ? providers.providerRuntimeStatuses() : undefined;
    },
    get providerAvailableVersions() {
      return downloads() ? providers.providerAvailableVersions() : undefined;
    },
    get onDownloadProvider() {
      return downloads() ? providers.downloadProviderRuntime : undefined;
    },
    get onCancelProviderDownload() {
      return downloads() ? providers.cancelProviderRuntimeDownload : undefined;
    },
    get onUpdateProvider() {
      return downloads() ? providers.startProviderUpdate : undefined;
    },
    get offProviders() {
      return providers.hostOffProviders();
    },
    get customProviders() {
      return providers.hostCustomProviders.customProviders();
    },
    onAddCustomProvider: (value) => providers.hostCustomProviders.saveCustomProvider(value),
    onDeleteCustomProvider: (id) => providers.hostCustomProviders.deleteCustomProvider(id),
    get customProviderModelSettings() {
      return serverSupportsCapability(adminServer(), "custom-provider-model-settings-v1");
    },
    get providerKeys() {
      return downloads() ? providers.providerKeys() : undefined;
    },
    get connection() {
      return downloads() ? providers.connection : undefined;
    },
  };
  return () => (providers.providerAdminServerId() ? settings : undefined);
}
