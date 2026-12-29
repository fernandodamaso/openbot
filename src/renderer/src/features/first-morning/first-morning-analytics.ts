import type { ServerSummary } from "@openbot/contracts/ipc";
import { type DesktopAnalyticsProperties, desktopAnalytics } from "../../analytics";
import type { FirstMorningGroup } from "./first-morning-plan";

type FirstMorningEvent = DesktopAnalyticsProperties<"first_morning_action">;

export function trackFirstMorning(
  action: FirstMorningEvent["action"],
  group: FirstMorningGroup,
  serverKind: ServerSummary["kind"] | undefined,
  result: FirstMorningEvent["result"] = "succeeded",
): void {
  desktopAnalytics.scope().track("first_morning_action", {
    action,
    group,
    server_kind: serverKind ?? "unknown",
    result,
  });
}
