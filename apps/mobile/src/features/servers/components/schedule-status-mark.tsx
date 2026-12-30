import type { RoutineCalendarOutcome } from "@openbot/contracts/team-protocol/routine-calendar-overview-v1";
import type { MobileTextKey } from "@openbot/i18n/mobile";
import { View } from "react-native";
import { useCSSVariable } from "uniwind";
import { Check, CirclePause, X } from "@/shared/ui/icons";

export const SCHEDULE_STATUS_LABEL = {
  active: "mobile.server.routines.status.active",
  completed: "mobile.server.routines.status.completed",
  failed: "mobile.server.routines.status.failed",
  paused: "mobile.server.routines.status.paused",
} as const satisfies Record<RoutineCalendarOutcome, MobileTextKey>;

export function ScheduleStatusMark({ status }: { status: RoutineCalendarOutcome }) {
  const [muted, accent, success, danger] = useCSSVariable([
    "--openbot-text-grouped-secondary",
    "--openbot-accent-text",
    "--openbot-success-text",
    "--openbot-danger-text",
  ]).map(String);
  return (
    <View className="size-4 items-center justify-center">
      {status === "paused" ? (
        <CirclePause color={muted} size={16} />
      ) : status === "failed" ? (
        <X color={danger} size={16} />
      ) : status === "completed" ? (
        <Check color={success} size={16} />
      ) : (
        <View className="size-2 rounded-full" style={{ backgroundColor: accent }} />
      )}
    </View>
  );
}
