import type { OpenBotDesktopApi } from "@openbot/contracts/ipc";

export function screenInkPort(): Pick<OpenBotDesktopApi["screenAsk"], "onAssistantView" | "takeInk"> {
  return window.openbot.screenAsk;
}
