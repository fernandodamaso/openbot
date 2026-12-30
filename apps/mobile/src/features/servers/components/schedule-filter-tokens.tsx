import { Typography } from "heroui-native";
import type { ReactNode } from "react";
import { Pressable, View } from "react-native";
import { ScrollView } from "react-native-gesture-handler";
import { useCSSVariable } from "uniwind";
import { useAppDrawer } from "@/features/servers/components/app-drawer-shell";
import { type ScheduleFilter, scheduleFilterCount, setScheduleFilter } from "@/features/servers/model/schedule-view";
import { haptics } from "@/shared/lib/haptics";
import { useText } from "@/shared/lib/text";
import { typeScale } from "@/shared/lib/type-scale";
import { Repeat, X } from "@/shared/ui/icons";
import { ScheduleAgentStack } from "./schedule-agent-stack";
import { SCHEDULE_STATUS_LABEL, ScheduleStatusMark } from "./schedule-status-mark";
import { useScheduleAgents } from "./use-schedule-owners";

const EDGE = 20;

export function ScheduleFilterTokens({ serverId, filter }: { serverId: string; filter: ScheduleFilter }) {
  const { t } = useText();
  const { openingGesture } = useAppDrawer();
  const agents = useScheduleAgents(serverId);
  const foreground = String(useCSSVariable("--openbot-text-primary"));
  if (scheduleFilterCount(filter) === 0) return null;
  const chosen = agents.filter((agent) => filter.agentIds.includes(agent.id));
  const [only] = chosen;
  return (
    <ScrollView
      horizontal
      block={openingGesture}
      showsHorizontalScrollIndicator={false}
      alwaysBounceVertical={false}
      contentInsetAdjustmentBehavior="never"
      style={{ flexGrow: 0, flexShrink: 0 }}
      contentContainerStyle={{ gap: 8, paddingHorizontal: EDGE, paddingBottom: 12 }}
    >
      {filter.agentIds.length > 0 ? (
        <Token
          label={
            only && filter.agentIds.length === 1
              ? only.name
              : t("mobile.server.routines.agentCount", { count: filter.agentIds.length })
          }
          mark={<ScheduleAgentStack agents={chosen.slice(0, 3)} size={20} />}
          onRemove={() => setScheduleFilter(serverId, { agentIds: [] })}
        />
      ) : null}
      {filter.statuses.map((status) => (
        <Token
          key={status}
          label={t(SCHEDULE_STATUS_LABEL[status])}
          mark={<ScheduleStatusMark status={status} />}
          onRemove={() => setScheduleFilter(serverId, { statuses: [] })}
        />
      ))}
      {filter.frequent ? null : (
        <Token
          label={t("mobile.server.routines.frequentHidden")}
          mark={<Repeat color={foreground} size={14} />}
          onRemove={() => setScheduleFilter(serverId, { frequent: true })}
        />
      )}
    </ScrollView>
  );
}

function Token({ label, mark, onRemove }: { label: string; mark: ReactNode; onRemove: () => void }) {
  const { t } = useText();
  const foreground = String(useCSSVariable("--openbot-text-primary"));
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={t("mobile.server.routines.filterRemove", { name: label })}
      hitSlop={4}
      className="h-9 flex-row items-center gap-1.5 rounded-full bg-control px-3"
      style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
      onPress={() => {
        void haptics.impact("soft");
        onRemove();
      }}
    >
      <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        {mark}
      </View>
      <Typography.Paragraph numberOfLines={1} style={{ ...typeScale.preview, maxWidth: 160 }}>
        {label}
      </Typography.Paragraph>
      <X color={foreground} size={12} />
    </Pressable>
  );
}
