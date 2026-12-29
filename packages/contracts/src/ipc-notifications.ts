import type { AvatarImageInput, ClientAgentSummary } from "./ipc-agents";

export interface NotificationPreference {
  desktopNotifications: boolean;
  messagePreview: boolean;
}

export interface NotificationOpenedEvent {
  serverId: string;
  agentId: string;
  threadId: string | null;
  channelId?: string;
}

export interface WorkflowNotificationOpenedEvent {
  serverId: string;
  workflowId: string;
}

export const AGENT_PICTURE_PIXELS = 256;

export type AgentPictureFace = Pick<ClientAgentSummary, "avatarSeed" | "avatarHue"> & {
  avatarColor: NonNullable<ClientAgentSummary["avatarColor"]> | null;
};

export interface AgentPictureRequest extends AgentPictureFace {
  requestId: string;
  photo: AvatarImageInput | null;
}

export interface AgentPictureReply {
  requestId: string;
  png: Uint8Array | null;
}
