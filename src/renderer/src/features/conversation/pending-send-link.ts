import { leadingAddress } from "@openbot/contracts/chat-tag-references";
import { INPUT_LIMITS } from "@openbot/contracts/input-limits";
import type { ServerSummary } from "@openbot/contracts/ipc";
import { TEAM_MESSAGE_CLIENT_ID_CAPABILITY } from "@openbot/contracts/team-protocol/current";
import { currentText } from "@openbot/ui/text";
import { createEffect } from "solid-js";
import { isConnectionDrop } from "../../ui-errors";
import { channelDraftParent, createDraftThreadOnHost } from "../channels/channel-draft-ids";
import type { ChannelsPort } from "../channels/channels-port";
import { forgetFirstRun, keepFirstMorningServers } from "../first-morning/first-morning-store";
import { appendRestoredDraft, EMPTY_DRAFT } from "./composer-draft";
import type { ConversationController } from "./conversation-controller-context";
import { composerDraftKey, typedPromptAnswersRequest } from "./conversation-keys";
import type { ComposerDraft, SendMessageResult } from "./conversation-types";
import type { PendingSend, PendingSendServer } from "./stores/pending-send-store";

export function pendingSendServer(server: ServerSummary | undefined, connectedHere = true): PendingSendServer {
  const online = connectedHere && server?.state === "online" && !server.capabilitiesPending;
  const capabilities = online ? server.compatibility?.capabilities : undefined;
  return { online, repeatSafe: capabilities ? capabilities.includes(TEAM_MESSAGE_CLIENT_ID_CAPABILITY) : null };
}

export function pendingSendAttachmentIds(send: PendingSend): string[] {
  return send.draft.attachments.map((attachment) => attachment.id);
}

export async function deliverPendingChannelSend(
  { channelCommand, channelThreadCommand }: Pick<ChannelsPort["agent"], "channelCommand" | "channelThreadCommand">,
  send: PendingSend,
): Promise<SendMessageResult | { delivered: true }> {
  try {
    const threadId = send.target.agentId;
    const parentChannelId = channelDraftParent(threadId);
    if (parentChannelId) await createDraftThreadOnHost(channelThreadCommand, { threadId, parentChannelId }, send.text);
    await channelCommand({
      type: "send",
      operationId: send.clientMessageId,
      channelId: threadId,
      text: send.text,
      recipientAgentId: leadingAddress(send.text).mentions[0]?.id ?? null,
      replyToMessageId: send.draft.replyToMessageId,
      attachmentDraftIds: pendingSendAttachmentIds(send),
      ...(send.voiceRecordingDraftId ? { voiceRecordingDraftId: send.voiceRecordingDraftId } : {}),
    });
    return { delivered: true };
  } catch (error) {
    const { t, errorDetails } = currentText();
    const details = errorDetails(error, t("chat.errorStatus.send"));
    const failure = { error: details.message, reference: details.reference };
    return isConnectionDrop(error) ? { ...failure, connectionDrop: true } : failure;
  }
}

export function heldSendsMover(
  controller: Parameters<typeof moveHeldSendsToDrafts>[0],
  serverId: string,
): (() => void) | undefined {
  return controller.pendingSends.movableCount(serverId) > 0
    ? () => moveHeldSendsToDrafts(controller, serverId)
    : undefined;
}

function moveHeldSendsToDrafts(
  controller: Pick<
    ConversationController,
    | "pendingSends"
    | "drafts"
    | "setDrafts"
    | "channelDrafts"
    | "setChannelDrafts"
    | "editingAgentId"
    | "editingServerId"
    | "editingDraftBackup"
    | "setEditingDraftBackup"
  >,
  serverId: string,
): void {
  const editsQueuedMessage = (send: PendingSend) =>
    !send.channel &&
    send.target.agentId === controller.editingAgentId() &&
    send.target.serverId === controller.editingServerId();
  const draftFor = (send: PendingSend): ComposerDraft => {
    if (editsQueuedMessage(send)) return controller.editingDraftBackup() ?? EMPTY_DRAFT;
    const drafts = send.channel ? controller.channelDrafts() : controller.drafts();
    return drafts[composerDraftKey(send.target)] ?? EMPTY_DRAFT;
  };
  const merged = new Map<string, ComposerDraft>();
  const fits = (send: PendingSend) => {
    const key = JSON.stringify([send.channel, composerDraftKey(send.target)]);
    const draft = appendRestoredDraft(merged.get(key) ?? draftFor(send), send.draft);
    if (draft.attachments.length > INPUT_LIMITS.messageAttachments) return false;
    merged.set(key, draft);
    return true;
  };
  for (const send of controller.pendingSends.takeMovable(serverId, fits)) {
    if (editsQueuedMessage(send)) {
      controller.setEditingDraftBackup((backup) => ({
        ...backup,
        ...appendRestoredDraft(backup ?? EMPTY_DRAFT, send.draft),
      }));
      continue;
    }
    const key = composerDraftKey(send.target);
    const setDrafts = send.channel ? controller.setChannelDrafts : controller.setDrafts;
    setDrafts((drafts) => ({ ...drafts, [key]: appendRestoredDraft(drafts[key] ?? EMPTY_DRAFT, send.draft) }));
  }
}

export function forgetRemovedServers(
  { pendingSends, settleTypedPromptAnswers }: Pick<ConversationController, "pendingSends" | "settleTypedPromptAnswers">,
  listed: () => { accountId: string; serverIds: string[]; keep: string[] | null } | null,
): void {
  let known: { accountId: string; serverIds: string[] } | null = null;
  createEffect(listed, (current) => {
    if (current && known?.accountId === current.accountId)
      for (const id of known.serverIds) {
        if (current.serverIds.includes(id)) continue;
        pendingSends.forgetServer(id);
        forgetFirstRun(id);
        settleTypedPromptAnswers((key) => typedPromptAnswersRequest(key)?.serverId === id);
      }
    if (current?.keep) {
      pendingSends.keepServers(current.accountId, current.keep);
      keepFirstMorningServers(current.accountId, current.keep);
    }
    known = current ?? known;
  });
}
