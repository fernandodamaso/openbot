import type { AgentEvent } from "./ipc-agent-events";
import type { AgentFolderChange } from "./ipc-agent-folders";
import type { AttachmentImportEvent } from "./ipc-attachments";
import type { BrowserLiveViewInput } from "./ipc-browser";
import type { BridgedDesktopApi, GroupApi, IpcEndpoints, PathApi } from "./ipc-endpoints";
import type { DirectMessageRealtimeEvent, DirectTypingRealtimeEvent, TeamPresenceSnapshot } from "./ipc-team-host";

export interface AgentDesktopApi extends PathApi<"agent"> {
  addDroppedAgentFolder: (agentId: string, folder: File) => Promise<AgentFolderChange>;
  onAttachmentImport: (listener: (event: AttachmentImportEvent) => void) => () => void;
  retryAttachmentImport: (requestId: string) => void;
  discardAttachmentImport: (requestId: string) => void;
  onEvent: (listener: (event: AgentEvent) => void) => () => void;
}

export interface BrowserDesktopApi extends GroupApi<IpcEndpoints["browser"]> {
  sendLiveViewInput: (input: BrowserLiveViewInput) => Promise<void>;
}

export type ProviderRuntimesDesktopApi = GroupApi<IpcEndpoints["providerRuntimes"]>;

export interface ServersDesktopApi extends GroupApi<IpcEndpoints["servers"]> {
  onPresence: (listener: (snapshot: TeamPresenceSnapshot) => void, serverId?: string) => () => void;
  onDirectMessage: (listener: (event: DirectMessageRealtimeEvent) => void) => () => void;
  onDirectTyping: (listener: (event: DirectTypingRealtimeEvent) => void) => () => void;
}

export type HostedSitesDesktopApi = GroupApi<IpcEndpoints["hostedSites"]>;
export type GitHubConnectorDesktopApi = GroupApi<IpcEndpoints["githubConnector"]>;
export type LinkAccountDesktopApi = GroupApi<IpcEndpoints["linkAccount"]>;
export type NearWalletDesktopApi = GroupApi<IpcEndpoints["nearWallet"]>;
export type OnePasswordConnectorDesktopApi = GroupApi<IpcEndpoints["onePasswordConnector"]>;
export type BillingDesktopApi = GroupApi<IpcEndpoints["billing"]>;
export type ReferralDesktopApi = GroupApi<IpcEndpoints["referral"]>;
export type CreditsDesktopApi = GroupApi<IpcEndpoints["credits"]>;
export type LicenseDesktopApi = GroupApi<IpcEndpoints["license"]>;
export type RoutineFeedDesktopApi = GroupApi<IpcEndpoints["routineFeed"]>;

export type HostedServersDesktopApi = GroupApi<IpcEndpoints["hostedServers"]>;

export type CustomProvidersDesktopApi = GroupApi<IpcEndpoints["customProviders"]>;

export type ProviderAdminDesktopApi = GroupApi<IpcEndpoints["providerAdmin"]>;

export type HostAdminDesktopApi = GroupApi<IpcEndpoints["hostAdmin"]>;

export type MessagingDesktopApi = GroupApi<IpcEndpoints["messaging"]>;

export type StorageDesktopApi = GroupApi<IpcEndpoints["storage"]>;

export interface OpenBotDesktopApi extends Omit<BridgedDesktopApi, "agent" | "browser" | "servers"> {
  agent: AgentDesktopApi;
  browser: BrowserDesktopApi;
  servers: ServersDesktopApi;
}
