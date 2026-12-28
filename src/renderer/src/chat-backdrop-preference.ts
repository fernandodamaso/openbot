import { type ChatBackdropChoice, isChatBackdropChoice } from "@openbot/ui/features/conversation/chat-backdrop";
import { createShortcutPreference } from "./send-shortcut-preference";

const preference = createShortcutPreference<ChatBackdropChoice | null>(
  "openbot:chat-backdrop",
  (stored) => (isChatBackdropChoice(stored) ? stored : null),
  (choice) => choice,
  import.meta.hot,
);

export const setChatBackdrop = preference.save;
export const useChatBackdrop = () => preference.mode;
