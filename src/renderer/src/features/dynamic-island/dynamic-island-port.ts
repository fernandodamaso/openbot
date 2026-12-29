import type { OpenBotDesktopApi } from "@openbot/contracts/ipc";

export interface DynamicIslandPort {
  agent: Pick<OpenBotDesktopApi["agent"], "acknowledgeFailedTurn" | "onScopedEvent">;
  dynamicIsland: Pick<
    OpenBotDesktopApi["dynamicIsland"],
    | "drag"
    | "getLayout"
    | "getPreference"
    | "getPresentation"
    | "onAction"
    | "onGeometry"
    | "onLayout"
    | "onPreference"
    | "onPresentation"
    | "onPublishWake"
    | "performAction"
    | "performHaptic"
    | "publishPresentation"
    | "requestPublishWake"
    | "setInteractive"
    | "setInputRegion"
  >;
}

export function dynamicIslandPort(): DynamicIslandPort {
  return window.openbot;
}
