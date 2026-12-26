import type { ChannelSummary, ConversationMessage } from "@openbot/contracts/ipc";
import { CHANNELS_SYNC_COLLECTION } from "@openbot/contracts/team-protocol/sync-collections";
import type { SyncServerMessage } from "@openbot/contracts/team-protocol/sync-v1";
import type { RemoteServerManager } from "../src/main/remote-server-manager";

const httpCalls = new Map<string, number>();
export const openWaits = new Set<() => void>();

function callKey(port: string | number, method: string, path: string): string {
  return `${port} ${method} ${path}`;
}

export function httpCallCount(port: string | number, method: string, path: string): number {
  return httpCalls.get(callKey(port, method, path)) ?? 0;
}

export function countHttpCall(input: Parameters<typeof fetch>[0], init?: RequestInit): URL {
  const url = new URL(input instanceof Request ? input.url : String(input));
  const method = (init?.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase();
  const call = callKey(url.port, method, url.pathname);
  httpCalls.set(call, (httpCalls.get(call) ?? 0) + 1);
  return url;
}

export function recordSync(manager: RemoteServerManager): SyncServerMessage[] {
  const received: SyncServerMessage[] = [];
  const receive = manager.sync.receive.bind(manager.sync);
  manager.sync.receive = (serverId, message) => {
    received.push(message);
    receive(serverId, message);
  };
  return received;
}

export function until<T>(manager: RemoteServerManager, read: () => T | null | undefined): Promise<T> {
  return new Promise((resolveValue) => {
    const stop = () => {
      manager.off("changed", check);
      manager.off("syncChanged", check);
      clearInterval(poll);
      openWaits.delete(stop);
    };
    const check = () => {
      const value = read();
      if (value === null || value === undefined) return;
      stop();
      resolveValue(value);
    };
    manager.on("changed", check);
    manager.on("syncChanged", check);
    const poll = setInterval(check, 25);
    openWaits.add(stop);
    check();
  });
}

export function ids(channels: readonly ChannelSummary[]): string[] {
  return channels.map((channel) => channel.id).sort();
}

export function channelUpserts(messages: readonly SyncServerMessage[]): { keys: string[]; deletes: string[] } {
  const changes = messages.flatMap((message) =>
    message.type === "sync-changes" && message.collection === CHANNELS_SYNC_COLLECTION.name ? [message] : [],
  );
  return {
    keys: changes.flatMap((message) => message.upserts.map((upsert) => upsert.key)).sort(),
    deletes: changes.flatMap((message) => message.deletes),
  };
}

export function conversationMessages(baseTime: number) {
  let messageClock = 0;
  return (id: string, author: "user" | "assistant", text: string): ConversationMessage => {
    messageClock += 1;
    return {
      id,
      author,
      text,
      createdAt: new Date(baseTime + messageClock * 1000).toISOString(),
      status: "completed",
      reactions: [],
      reaction: null,
    };
  };
}
