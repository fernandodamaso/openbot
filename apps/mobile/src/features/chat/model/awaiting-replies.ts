import { withCurrentAgentNames } from "@openbot/contracts/chat-tag-references";
import {
  type ConversationMessage,
  lastRequestIndexByRecipient,
  lastRequestIndexByThread,
  type QueueChannelRequest,
  type QueueDelivery,
} from "@openbot/contracts/ipc";
import { markdownPreviewSource, markdownPreviewText } from "@openbot/contracts/markdown-preview-text";
import type { MobileAgentWait } from "@/features/workspace/model/agent-activity";

export type AwaitingReplyState = "asked" | "working" | "replied" | "failed" | "interrupted";

export interface AwaitingReply {
  id: string;
  agentId: string;
  state: AwaitingReplyState;
  preview: string | null;
  deliveryId: string | null;
  wait: MobileAgentWait | null;
  threadTitle?: string;
  channel?: { id: string; name: string; agentIds: string[] };
}

export function awaitingReplies(
  messages: readonly ConversationMessage[],
  replies: readonly QueueDelivery[],
  waits: Readonly<Record<string, MobileAgentWait>> = {},
  agentName: (agentId: string) => string | undefined = () => undefined,
  channelRequests: readonly QueueChannelRequest[] = [],
): AwaitingReply[] {
  const lastUserIndex = messages.findLastIndex((message) => message.author === "user");
  const lastRequestIndex = lastRequestIndexByRecipient(messages);
  const lastThreadIndex = lastRequestIndexByThread(messages);
  const rows: AwaitingReply[] = [];
  const waitHolders = new Map<string, AwaitingReply>();
  const shown = new Set<string>();
  messages.forEach((message, index) => {
    const exchange = message.exchange;
    if (exchange?.direction !== "outgoing" || exchange.expectsReply === false) return;
    for (const delivery of exchange.deliveries) {
      const id = `${exchange.messageId}:${delivery.recipientAgentId}`;
      const reply = replies.find(
        (candidate) =>
          candidate.replyToMessageId === exchange.messageId &&
          candidate.sender.kind === "agent" &&
          candidate.sender.agentId === delivery.recipientAgentId,
      );
      if (reply) {
        shown.add(reply.id);
        rows.push({
          id,
          agentId: delivery.recipientAgentId,
          state: replyState(reply),
          preview: replyPreview(reply, agentName),
          deliveryId: reply.id,
          wait: null,
          ...(exchange.recipientThread ? { threadTitle: exchange.recipientThread.title } : {}),
        });
        continue;
      }
      if (delivery.status === "cancelled" && agentName(delivery.recipientAgentId) === undefined) continue;
      const state = deliveryState(delivery.status);
      const ended = state === "failed" || state === "interrupted";
      const thread = exchange.recipientThread;
      const newestIndex = thread ? lastThreadIndex.get(thread.taskId) : lastRequestIndex.get(delivery.recipientAgentId);
      const superseded = index < lastUserIndex || index < (newestIndex ?? index);
      if (!state || (ended && superseded)) continue;
      const row: AwaitingReply = {
        id,
        agentId: delivery.recipientAgentId,
        state,
        preview: null,
        deliveryId: null,
        wait: null,
        ...(thread ? { threadTitle: thread.title } : {}),
      };
      rows.push(row);
      if (!ended && !thread) claimWait(waitHolders, row);
    }
  });
  for (const [agentId, row] of waitHolders) row.wait = waits[agentId] ?? null;
  for (const request of channelRequests) {
    if (request.taskId !== null) continue;
    const channel = { id: request.channelId, name: request.channelName, agentIds: request.agentIds };
    rows.push({
      id: request.id,
      agentId: "",
      state: request.state,
      preview: null,
      deliveryId: null,
      wait: null,
      channel,
    });
  }
  for (const reply of replies) {
    if (shown.has(reply.id) || reply.sender.kind !== "agent") continue;
    rows.push({
      id: reply.id,
      agentId: reply.sender.agentId,
      state: replyState(reply),
      preview: replyPreview(reply, agentName),
      deliveryId: reply.id,
      wait: null,
    });
  }
  return [...rows.filter((row) => row.wait), ...rows.filter((row) => !row.wait)];
}

export function awaitingRepliesEnded(rows: readonly AwaitingReply[]): boolean {
  const failed = (row: AwaitingReply) => row.state === "failed" || row.state === "interrupted";
  return rows.some(failed) && rows.every((row) => failed(row) || row.state === "replied");
}

function claimWait(holders: Map<string, AwaitingReply>, row: AwaitingReply): void {
  const held = holders.get(row.agentId);
  if (!held || row.state === "working" || held.state !== "working") holders.set(row.agentId, row);
}

function deliveryState(status: QueueDelivery["status"]): Exclude<AwaitingReplyState, "replied"> | null {
  if (status === "queued") return "asked";
  if (status === "starting" || status === "running") return "working";
  if (status === "failed" || status === "cancelled") return "failed";
  if (status === "interrupted") return "interrupted";
  return null;
}

function replyState(reply: QueueDelivery): AwaitingReplyState {
  return (reply.requestOutcome && deliveryState(reply.requestOutcome)) ?? "replied";
}

function replyPreview(reply: QueueDelivery, agentName: (agentId: string) => string | undefined): string {
  const result = /^\s*Result:[ \t]*(.*?)(?=^\s*Evidence:|(?![\s\S]))/imsu.exec(reply.text)?.[1]?.trim();
  const text = markdownPreviewText(markdownPreviewSource(withCurrentAgentNames(result || reply.text, agentName)));
  return text || reply.attachments.map((file) => file.name).join(", ");
}
