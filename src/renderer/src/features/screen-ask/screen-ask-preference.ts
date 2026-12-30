import { modeShortcut, screenShortcut } from "../../global-shortcut-preference";
import { screenAskPort } from "./screen-ask-port";

export function openScreenAsk(serverId: string, agentId: string): void {
  void screenAskPort()
    .screenAsk.open({ serverId, agentId })
    .catch(() => undefined);
}

export function screenAskForChat(
  serverId: string | undefined,
  agentId: string | undefined,
  mode: "area" | "quick" = "area",
) {
  if (!serverId) return;
  if (mode === "quick" && !modeShortcut.available()) return;
  if (mode === "quick")
    return () => {
      void screenAskPort()
        .screenAsk.openMode({ serverId })
        .catch(() => undefined);
    };
  if (!agentId || !screenShortcut.available()) return;
  return () => openScreenAsk(serverId, agentId);
}
