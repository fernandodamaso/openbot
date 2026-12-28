import {
  type ChatBubbleStyle,
  DEFAULT_CHAT_BUBBLE_STYLE,
  isChatBubbleStyle,
} from "@openbot/ui/features/conversation/own-bubble";
import { createShortcutPreference } from "./send-shortcut-preference";

const preference = createShortcutPreference<ChatBubbleStyle>(
  "openbot:chat-bubble-style",
  (stored) => (isChatBubbleStyle(stored) ? stored : DEFAULT_CHAT_BUBBLE_STYLE),
  String,
  import.meta.hot,
);

export const setChatBubbleStyle = preference.save;
export const useChatBubbleStyle = () => preference.mode;
