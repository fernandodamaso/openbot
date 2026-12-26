import { createStore } from "solid-js";

export interface ChatDrafts {
  read: (key: string) => string;
  write: (key: string, text: string) => void;
  putBack: (key: string, text: string) => void;
  move: (from: string, to: string) => void;
}

export function conversationKey(chat: { agentId: string; taskId: string | null; draftThread: boolean }): string {
  return `${chat.agentId}:${chat.taskId ?? (chat.draftThread ? "new-thread" : "")}`;
}

export function createChatDrafts(): ChatDrafts {
  const [texts, setTexts] = createStore<Record<string, string>>({});
  return {
    read: (key) => texts[key] ?? "",
    write: (key, text) =>
      setTexts((draft) => {
        draft[key] = text;
      }),
    putBack: (key, text) =>
      setTexts((draft) => {
        draft[key] = [text, draft[key]].filter(Boolean).join("\n\n");
      }),
    move: (from, to) =>
      setTexts((draft) => {
        if (!draft[from]) return;
        draft[to] = draft[from];
        draft[from] = "";
      }),
  };
}
