import type { SpokenReplyEvent } from "@openbot/contracts/team-protocol/spoken-reply-v1";

type SpokenReplyListener = (serverId: string, event: SpokenReplyEvent) => void;

const listeners = new Set<SpokenReplyListener>();

export function publishSpokenReply(serverId: string, event: SpokenReplyEvent): void {
  for (const listener of listeners) listener(serverId, event);
}

export function subscribeSpokenReplies(listener: SpokenReplyListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
