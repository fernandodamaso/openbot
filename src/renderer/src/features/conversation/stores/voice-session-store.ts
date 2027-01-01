import { DRAFT_THREAD_ID } from "@openbot/ui/features/conversation/threads/thread-types";
import { createEffect, createRoot, createSignal, getOwner, onCleanup, runWithOwner } from "solid-js";
import type { StartThread } from "../conversation-types";
import type { createCodexLiveConversation } from "./codex-live-conversation-store";
import type { createGeminiLiveConversation } from "./gemini-live-conversation-store";
import { muteWhileGlideListens } from "./glide-listening";
import type { createVoiceConversation } from "./voice-conversation-store";

export type VoiceConversationKind = "transcribed" | "layered" | "codex-live" | "gemini-live";
type VoiceConversation =
  | ReturnType<typeof createCodexLiveConversation>
  | ReturnType<typeof createGeminiLiveConversation>
  | ReturnType<typeof createVoiceConversation>;

export interface VoiceChat {
  readonly agentId: string;
  readonly taskId: string | null;
  readonly newThread?: NewThreadCall;
}

export interface NewThreadCall {
  readonly threadId: () => string | null;
  readonly send: (
    text: string,
    attachmentDraftIds: string[],
    onStarting?: (threadId: string) => void,
  ) => Promise<{ sent: boolean; messageId: string | null }>;
}

export function newThreadVoiceChat(agentId: string, startThread: StartThread): VoiceChat {
  const [threadId, setThreadId] = createSignal<string | null>(null);
  let deliver: Parameters<Parameters<StartThread>[2]>[1] | undefined;
  let earlier: Promise<unknown> = Promise.resolve();
  const send: NewThreadCall["send"] = (text, attachmentDraftIds, onStarting) => {
    const result = earlier.then(async () => {
      if (deliver) {
        const messageId = await deliver(text, attachmentDraftIds);
        return { sent: messageId !== null, messageId };
      }
      const sent = await startThread(text, attachmentDraftIds, (id, deliverToThread) => {
        onStarting?.(id);
        deliver = deliverToThread;
        setThreadId(id);
      });
      return { sent, messageId: null };
    });
    earlier = result.catch(() => undefined);
    return result;
  };
  return { agentId, taskId: crypto.randomUUID(), newThread: { threadId, send } };
}

export function voiceChatThreadId(chat: VoiceChat): string | null {
  return chat.newThread ? (chat.newThread.threadId() ?? DRAFT_THREAD_ID) : chat.taskId;
}

interface VoiceSession {
  readonly chat: VoiceChat;
  readonly kind: VoiceConversationKind;
  readonly conversation: VoiceConversation;
  readonly dispose: () => void;
}

function sameChat(first: VoiceChat | null | undefined, second: VoiceChat): boolean {
  return first?.agentId === second.agentId && first.taskId === second.taskId;
}

export function createVoiceSessions() {
  const owner = getOwner();
  let session: VoiceSession | undefined;
  const [activeChat, setActiveChat] = createSignal<VoiceChat | null>(null);
  const [switched, setSwitched] = createSignal<{ chat: VoiceChat; kind: VoiceConversationKind } | null>(null);
  let carriedMute = false;

  function end(ended: VoiceSession | undefined = session): void {
    if (!ended || ended !== session) return;
    session = undefined;
    ended.dispose();
  }

  return {
    active(chat: VoiceChat): boolean {
      return sameChat(activeChat(), chat);
    },
    start(chat: VoiceChat): void {
      if (sameChat(activeChat(), chat)) return;
      if (!sameChat(session?.chat, chat)) end();
      setSwitched(null);
      carriedMute = false;
      setActiveChat(chat);
    },
    stop(chat: VoiceChat): void {
      if (!sameChat(activeChat(), chat)) return;
      setSwitched(null);
      carriedMute = false;
      setActiveChat(null);
      if (sameChat(session?.chat, chat)) end();
    },
    switchedKind(chat: VoiceChat): VoiceConversationKind | null {
      const latest = switched();
      return latest && sameChat(latest.chat, chat) ? latest.kind : null;
    },
    switchVoice(chat: VoiceChat, kind: VoiceConversationKind, muted: boolean): void {
      if (!sameChat(activeChat(), chat)) return;
      carriedMute = muted;
      setSwitched({ chat, kind });
    },
    running(chat: VoiceChat): VoiceConversationKind | null {
      return session && sameChat(session.chat, chat) ? session.kind : null;
    },
    open(
      chat: VoiceChat,
      kind: VoiceConversationKind,
      create: (startMuted: boolean) => VoiceConversation,
    ): VoiceConversation {
      if (session && sameChat(session.chat, chat) && session.kind === kind) return session.conversation;
      end();
      const startMuted = carriedMute;
      carriedMute = false;
      const next = runWithOwner(owner, () =>
        createRoot((dispose): VoiceSession => {
          const opened: VoiceSession = { chat, kind, conversation: create(startMuted), dispose };
          onCleanup(muteWhileGlideListens(opened.conversation));
          createEffect(
            () => sameChat(activeChat(), chat),
            (on) => {
              if (!on) queueMicrotask(() => end(opened));
            },
          );
          return opened;
        }),
      );
      session = next;
      return next.conversation;
    },
    activeChat,
    release(): void {
      setActiveChat(null);
      end();
    },
  };
}
