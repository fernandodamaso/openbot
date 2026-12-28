import {
  decodeMessagingStatusSettings,
  isAddMessagingOrchestratorResult,
  isConnectWhatsAppAgentResult,
  isDiscordAccess,
  isDiscordRoleList,
  isMessagingOverview,
  isTelegramOverview,
  isWhatsAppAgentOverview,
  isWhatsAppGroupList,
  isWhatsAppLinkState,
  isWhatsAppOverview,
  messagingPage,
} from "@openbot/contracts/ipc";
import { guardedDecoder } from "@openbot/contracts/ipc-decoding";
import { isBoolean } from "@openbot/contracts/runtime-values";

export const decodeAddOrchestratorReply = guardedDecoder(
  isAddMessagingOrchestratorResult,
  "messaging orchestrator response",
);

export function decodeHostStatusMessagesReply(value: unknown) {
  return value === null ? null : decodeMessagingStatusSettings(value);
}

export const decodeMessagingInstallFinishedReply = guardedDecoder(isBoolean, "messaging install response");
export const decodeMessagingOverviewReply = guardedDecoder(isMessagingOverview, "messaging overview response");
export const decodeTelegramOverviewReply = guardedDecoder(isTelegramOverview, "Telegram overview response");

export function decodeTelegramLinkReply(value: unknown): string | null {
  if (value === null) return null;
  const address = typeof value === "string" ? messagingPage("telegram", value) : null;
  if (address === null) throw new Error("Invalid Telegram link response.");
  return address;
}

export const decodeDiscordAccessReply = guardedDecoder(isDiscordAccess, "Discord access response");
export const decodeDiscordRolesReply = guardedDecoder(isDiscordRoleList, "Discord roles response");
export const decodeWhatsAppOverviewReply = guardedDecoder(isWhatsAppOverview, "WhatsApp overview response");
export const decodeWhatsAppLinkStateReply = guardedDecoder(isWhatsAppLinkState, "WhatsApp link response");
export const decodeWhatsAppGroupsReply = guardedDecoder(isWhatsAppGroupList, "WhatsApp groups response");
export const decodeWhatsAppAgentOverviewReply = guardedDecoder(isWhatsAppAgentOverview, "WhatsApp overview response");
export const decodeConnectWhatsAppAgentReply = guardedDecoder(isConnectWhatsAppAgentResult, "WhatsApp response");
