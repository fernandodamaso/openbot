import type { AttachmentSummary } from "@openbot/contracts/ipc";
import { router } from "expo-router";
import { useSyncExternalStore } from "react";
import { createListeners } from "@/shared/lib/listeners";

export interface MessageActionsRequest {
  messageId: string;
  copyText: string;
  sourceText: string;
  createdAt?: string;
  ownReaction: string | null;
  readAloudId?: string;
  onReact?: (emoji: string | null) => void;
  onReply?: () => void;
  onBranch?: () => void;
  onSelectText?: () => void;
  onMarkUnread?: () => void;
  pinned?: boolean;
  onTogglePin?: () => void;
  sendToChannel?: MessageChannelTargets;
  onDelete?: () => void;
  files?: MessageFiles;
}

export interface MessageFiles {
  serverId: string;
  attachments: readonly AttachmentSummary[];
}

export interface MessageChannelTargets {
  channels: readonly { id: string; name: string }[];
  onSend: (channelId: string) => void;
}

let current: MessageActionsRequest | null = null;
const { subscribe, notify } = createListeners();

export function openMessageActions(request: MessageActionsRequest) {
  current = request;
  notify();
  router.push("/message-actions");
}

export function messageActionsOpen(): boolean {
  return current !== null;
}

export function releaseMessageActions(request: MessageActionsRequest | null) {
  if (current !== request) return;
  current = null;
  notify();
}

export function useMessageActionsRequest(): MessageActionsRequest | null {
  return useSyncExternalStore(subscribe, () => current);
}
