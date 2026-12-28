import type { ChatColorPresetId } from "@openbot/brand/chat-colors";
import type { MobileTextKey } from "@openbot/i18n/mobile";

export const CHAT_COLOR_NAMES = {
  red: "mobile.agent.appearance.hue.red",
  orange: "mobile.agent.appearance.hue.orange",
  yellow: "mobile.agent.appearance.hue.yellow",
  green: "mobile.agent.appearance.hue.green",
  cyan: "mobile.agent.appearance.hue.cyan",
  sky: "mobile.agent.appearance.hue.sky",
  blue: "mobile.agent.appearance.hue.blue",
  indigo: "mobile.agent.appearance.hue.indigo",
  violet: "mobile.agent.appearance.hue.violet",
  magenta: "mobile.agent.appearance.hue.magenta",
  pink: "mobile.agent.appearance.hue.pink",
} as const satisfies Record<ChatColorPresetId, MobileTextKey>;
