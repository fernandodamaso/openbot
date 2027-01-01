import type { AgentSummary, ChannelMessage, ConversationMessage } from "@openbot/contracts/ipc";
import { isMcpTaskSender } from "../agent/mcp-task-access";
import { requestPerson } from "../channel-management";
import type { ChannelStore } from "../channel-store";
import { DAY } from "./policy";
import { canReviewText, chatSignal, messageOwner } from "./sources";
import type { FollowUpSignal, FollowUpState } from "./store";

const RECENT_MESSAGES = 30;
const LATER_ROWS = 400;

export interface FollowUpChannelInfo {
  id: string;
  rootId: string;
  name: string;
  agentIds: readonly string[];
  archived: boolean;
}

export interface FollowUpChannels {
  list(): readonly FollowUpChannelInfo[];
  get(channelId: string): FollowUpChannelInfo | null;
  messages(channelId: string, ids: readonly string[]): readonly ConversationMessage[];
  latest(rootId: string, since: number): readonly { channelId: string; message: ConversationMessage }[];
  before(channelId: string, messageId: string, limit: number): readonly ConversationMessage[];
  since(channelId: string, messageId: string): readonly ConversationMessage[];
}

type Reads = Pick<
  ChannelStore,
  | "listedIds"
  | "exists"
  | "get"
  | "channelName"
  | "message"
  | "messages"
  | "messagesAfter"
  | "messagesById"
  | "threadIds"
>;

export function channelPersonMessage(row: ChannelMessage): ConversationMessage | null {
  const person = requestPerson(row);
  if (!person || isMcpTaskSender(person.id) || row.message.author === "system") return null;
  return {
    ...row.message,
    id: row.id,
    author: "user",
    source: "user",
    status: "completed",
    senderMember: { id: person.id, name: person.name },
  };
}

function conversationRow(row: ChannelMessage): ConversationMessage[] {
  if (row.superseded) return [];
  const own = channelPersonMessage(row);
  if (own) return [own];
  if (row.author.kind === "agent") return [{ ...row.message, id: row.id, senderAgentId: row.author.id }];
  return row.message.author === "system"
    ? [{ ...row.message, id: row.id }]
    : [{ ...row.message, id: row.id, senderMember: { id: row.author.id, name: row.author.name } }];
}

export function followUpChannels(store: () => Reads): FollowUpChannels {
  const agentIds = ({
    leadAgentId,
    members,
  }: {
    leadAgentId: string | null;
    members: readonly { agentId: string }[];
  }) => [...new Set([...(leadAgentId ? [leadAgentId] : []), ...members.map((member) => member.agentId)])];
  return {
    list: () =>
      store()
        .listedIds()
        .map((id) => {
          const channel = store().get(id);
          return {
            id,
            rootId: id,
            name: channel.name,
            agentIds: agentIds(channel),
            archived: channel.archived,
          };
        }),
    get: (channelId) => {
      if (!store().exists(channelId)) return null;
      const channel = store().get(channelId);
      return {
        id: channelId,
        rootId: channel.parentChannelId ?? channelId,
        name: store().channelName(channelId),
        agentIds: agentIds(channel),
        archived: channel.archived,
      };
    },
    messages: (channelId, ids) => store().messagesById(channelId, ids).flatMap(conversationRow),
    latest: (rootId, since) =>
      [rootId, ...store().threadIds(rootId)].flatMap((channelId) => {
        const [newest] = store().messages(channelId, undefined, 1);
        if (!newest || Date.parse(newest.message.createdAt) < since) return [];
        return store()
          .messages(channelId, undefined, RECENT_MESSAGES)
          .flatMap(conversationRow)
          .map((message) => ({ channelId, message }));
      }),
    before: (channelId, messageId, limit) => {
      const row = store().message(channelId, messageId);
      return row ? store().messages(channelId, row.sequence, limit).flatMap(conversationRow) : [];
    },
    since: (channelId, messageId) => {
      const row = store().message(channelId, messageId);
      return row
        ? store()
            .messagesAfter(channelId, row.sequence - 1, LATER_ROWS)
            .flatMap(conversationRow)
        : [];
    },
  };
}

export function channelSignal(agent: AgentSummary, channelId: string, message: ConversationMessage): FollowUpSignal {
  return { ...chatSignal(agent, message), channelId };
}

export function channelExcluded(state: Pick<FollowUpState, "excludedChannels">, channel: FollowUpChannelInfo) {
  return state.excludedChannels?.includes(channel.rootId) === true;
}

export function recentChannelSignals(
  channels: FollowUpChannels,
  allowed: readonly { channel: FollowUpChannelInfo; agent: AgentSummary }[],
  senders: readonly string[],
  now: number,
): FollowUpSignal[] {
  const since = now - 7 * DAY;
  return allowed.flatMap(({ channel, agent }) =>
    channels
      .latest(channel.id, since)
      .filter(
        ({ message }) =>
          senders.includes(messageOwner(message) ?? "") &&
          canReviewText(message.text) &&
          Date.parse(message.createdAt) >= since,
      )
      .map(({ channelId, message }) => channelSignal(agent, channelId, message)),
  );
}
