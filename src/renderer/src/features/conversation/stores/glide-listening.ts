const GLIDE_LISTENING_CHANNEL = "openbot.glide.listening";
const QUERY = "query";

interface SuspendedConversation {
  suspend: (on: boolean) => void;
}

interface GlideListening {
  set: (listening: boolean) => void;
  close: () => void;
}

function openChannel(): BroadcastChannel | undefined {
  return typeof BroadcastChannel === "function" && navigator.locks
    ? new BroadcastChannel(GLIDE_LISTENING_CHANNEL)
    : undefined;
}

const lockName = (id: string) => `${GLIDE_LISTENING_CHANNEL}.${id}`;

export function announceGlideListening(): GlideListening {
  const channel = openChannel();
  let current: { id: string; release?: () => void } | undefined;
  function set(listening: boolean) {
    if (!channel || listening === Boolean(current)) return;
    if (!listening) {
      current?.release?.();
      current = undefined;
      return;
    }
    const own: typeof current = { id: crypto.randomUUID() };
    current = own;
    void navigator.locks.request(lockName(own.id), () => {
      if (current !== own) return;
      channel.postMessage(own.id);
      return new Promise<void>((resolve) => {
        own.release = resolve;
      });
    });
  }
  if (channel)
    channel.onmessage = ({ data }: MessageEvent<unknown>) => {
      if (data === QUERY && current?.release) channel.postMessage(current.id);
    };
  return {
    set,
    close() {
      set(false);
      channel?.close();
    },
  };
}

export function muteWhileGlideListens(conversation: SuspendedConversation): () => void {
  const channel = openChannel();
  if (!channel) return () => undefined;
  const active = new Set<string>();
  const ended = new AbortController();
  channel.onmessage = ({ data }: MessageEvent<unknown>) => {
    if (typeof data !== "string" || data === QUERY || active.has(data)) return;
    active.add(data);
    conversation.suspend(true);
    navigator.locks
      .request(lockName(data), { mode: "shared", signal: ended.signal }, () => {
        active.delete(data);
        conversation.suspend(active.size > 0);
      })
      .catch(() => undefined);
  };
  channel.postMessage(QUERY);
  return () => {
    ended.abort();
    channel.close();
  };
}
