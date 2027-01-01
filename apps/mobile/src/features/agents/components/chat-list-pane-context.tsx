import { router, useGlobalSearchParams, useSegments } from "expo-router";
import { useThemeColor } from "heroui-native/hooks";
import {
  createContext,
  type PropsWithChildren,
  use,
  useCallback,
  useEffect,
  useLayoutEffect,
  useState,
  useSyncExternalStore,
} from "react";
import { useCSSVariable } from "uniwind";

const SELECTION_HOLD_TIMEOUT_MS = 250;

export interface ChatListPane {
  getTopChatId: () => string | null;
  getSelectedChatId: () => string | null;
}

interface ChatListPaneStore extends ChatListPane {
  subscribeSelected: (chatId: string, listener: () => void) => () => void;
  holdSelection: () => void;
  sync: (topChatId: string | null, openChatId: string | null, onConnected: boolean) => void;
  dispose: () => void;
}

function createChatListPaneStore(
  initialTopChatId: string | null,
  initialSelectedChatId: string | null,
): ChatListPaneStore {
  let topChatId = initialTopChatId;
  let selectedChatId = initialSelectedChatId;
  let holdingSelection = false;
  let holdTimer: ReturnType<typeof setTimeout> | null = null;
  let onConnectedRoute = false;
  const selectedListeners = new Map<string, Set<() => void>>();

  const clearHold = () => {
    holdingSelection = false;
    if (holdTimer !== null) {
      clearTimeout(holdTimer);
      holdTimer = null;
    }
  };

  const notifyChat = (chatId: string | null) => {
    if (chatId === null) return;
    const listeners = selectedListeners.get(chatId);
    if (!listeners) return;
    for (const listener of [...listeners]) listener();
  };

  const setSelectedChatId = (next: string | null) => {
    if (next === selectedChatId) return;
    const previous = selectedChatId;
    selectedChatId = next;
    notifyChat(previous);
    notifyChat(next);
  };

  return {
    getTopChatId: () => topChatId,
    getSelectedChatId: () => selectedChatId,
    subscribeSelected: (chatId, listener) => {
      let listeners = selectedListeners.get(chatId);
      if (!listeners) {
        listeners = new Set();
        selectedListeners.set(chatId, listeners);
      }
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
        if (listeners.size === 0) selectedListeners.delete(chatId);
      };
    },
    holdSelection: () => {
      clearHold();
      holdingSelection = true;
      holdTimer = setTimeout(() => {
        holdTimer = null;
        holdingSelection = false;
        if (onConnectedRoute && topChatId === null) setSelectedChatId(null);
      }, SELECTION_HOLD_TIMEOUT_MS);
    },
    sync: (nextTopChatId, openChatId, onConnected) => {
      topChatId = nextTopChatId;
      onConnectedRoute = onConnected;
      if (openChatId !== null) {
        clearHold();
        setSelectedChatId(openChatId);
        return;
      }
      if (onConnected && !holdingSelection) setSelectedChatId(null);
    },
    dispose: () => {
      clearHold();
      selectedListeners.clear();
    },
  };
}

const ChatListPaneContext = createContext<ChatListPaneStore | null>(null);
const noop = () => undefined;

export function useChatListPane(): ChatListPane | null {
  return use(ChatListPaneContext);
}

function useIsSelectedChat(chatId: string): boolean {
  const pane = use(ChatListPaneContext);
  const subscribe = useCallback(
    (listener: () => void) => (pane ? pane.subscribeSelected(chatId, listener) : noop),
    [pane, chatId],
  );
  return useSyncExternalStore(
    subscribe,
    () => (pane ? pane.getSelectedChatId() === chatId : false),
    () => false,
  );
}

export function ChatListPaneProvider({ children }: PropsWithChildren) {
  const segments = useSegments();
  const { agentId, channelId } = useGlobalSearchParams<{ agentId?: string; channelId?: string }>();
  const section = segments.at(-2);
  const topChatId =
    section === "chat" && typeof agentId === "string"
      ? agentId
      : section === "channel" && typeof channelId === "string"
        ? channelId
        : null;
  const threadChatId =
    section === "task" && typeof agentId === "string"
      ? agentId
      : section === "channel-thread" && typeof channelId === "string"
        ? channelId
        : null;
  const openChatId = topChatId ?? threadChatId;
  const onConnected = segments.at(-1) === "connected";
  const [store] = useState(() => createChatListPaneStore(topChatId, openChatId));

  useLayoutEffect(() => {
    store.sync(topChatId, openChatId, onConnected);
  }, [store, topChatId, openChatId, onConnected]);

  useEffect(() => () => store.dispose(), [store]);

  return <ChatListPaneContext value={store}>{children}</ChatListPaneContext>;
}

export function useChatRowBackground(chatId: string): string {
  const selected = useIsSelectedChat(chatId);
  const background = useThemeColor("background");
  const selectedBackground = useCSSVariable("--color-control-active");
  return String(selected ? selectedBackground : background);
}

export function openChatFromPane(pane: ChatListPane, chatId: string | undefined, navigate: () => void): void {
  if (chatId !== undefined && pane.getTopChatId() === chatId) return;
  if (router.canDismiss()) {
    if ("holdSelection" in pane && typeof pane.holdSelection === "function") pane.holdSelection();
    router.dismissAll();
  }
  navigate();
}
