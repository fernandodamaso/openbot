import { ROUTINE_CALENDAR_OUTCOMES } from "@openbot/contracts/team-protocol/routine-calendar-overview-v1";
import { router, Stack, useLocalSearchParams } from "expo-router";
import { Typography } from "heroui-native";
import type { PropsWithChildren } from "react";
import { View } from "react-native";
import { useCSSVariable, useUniwind } from "uniwind";
import { RoutineActiveSwitch } from "@/features/agents/components/routine-active-switch";
import { ScheduleAgentStack } from "@/features/servers/components/schedule-agent-stack";
import { SCHEDULE_STATUS_LABEL } from "@/features/servers/components/schedule-status-mark";
import { useScheduleAgents } from "@/features/servers/components/use-schedule-owners";
import {
  resetScheduleFilter,
  scheduleFilterCount,
  setScheduleFilter,
  setScheduleRange,
  useScheduleView,
} from "@/features/servers/model/schedule-view";
import { SettingsContent, SettingsRow, SettingsSection } from "@/features/settings/components/settings-content";
import { SettingsPicker } from "@/features/settings/components/settings-controls";
import { AndroidHeaderButton } from "@/shared/components/android-header-button";
import { SheetCloseAction } from "@/shared/components/sheet-close-action";
import { haptics } from "@/shared/lib/haptics";
import { isAndroid } from "@/shared/lib/platform";
import { useText } from "@/shared/lib/text";
import { MIRROR_IN_RTL } from "@/shared/lib/text-direction";
import { ChevronRight } from "@/shared/ui/icons";

const ALL_STATUSES = "all";

function FilterTitle({ children }: PropsWithChildren) {
  return (
    <View className="min-h-7 justify-center android:min-h-11">
      <Typography.Paragraph>{children}</Typography.Paragraph>
    </View>
  );
}

export function ScheduleFilterScreen() {
  const { t } = useText();
  const { theme } = useUniwind();
  const { serverId } = useLocalSearchParams<{ serverId: string }>();
  const { range, filter } = useScheduleView(serverId);
  const agents = useScheduleAgents(serverId);
  const muted = String(useCSSVariable("--openbot-text-grouped-secondary"));
  const chosen = agents.filter((agent) => filter.agentIds.includes(agent.id));
  const statusTitle = t("mobile.server.routines.statusTitle");
  const view = t("mobile.server.routines.view");
  const frequent = t("mobile.server.routines.frequentRoutines");
  const reset = t("mobile.server.routines.filterReset");
  const filtered = scheduleFilterCount(filter) > 0;

  function resetAll() {
    void haptics.impact("light");
    resetScheduleFilter(serverId);
  }

  return (
    <SettingsContent>
      <SheetCloseAction onPress={() => router.dismiss()} />
      {isAndroid ? (
        <AndroidHeaderButton
          placement="right"
          text={reset}
          accessibilityLabel={reset}
          hidden={!filtered}
          onPress={resetAll}
        />
      ) : (
        <Stack.Toolbar placement="right">
          <Stack.Toolbar.Button accessibilityLabel={reset} hidden={!filtered} onPress={resetAll}>
            {reset}
          </Stack.Toolbar.Button>
        </Stack.Toolbar>
      )}
      <SettingsSection>
        <SettingsRow
          trailing={
            <SettingsPicker
              label={view}
              value={range}
              enabled
              dark={theme === "dark"}
              options={[
                { value: "month", label: t("mobile.server.routines.viewMonth") },
                { value: "week", label: t("mobile.server.routines.viewWeek") },
              ]}
              onChange={(next) => {
                void haptics.selection();
                setScheduleRange(serverId, next);
              }}
            />
          }
        >
          <FilterTitle>{view}</FilterTitle>
        </SettingsRow>
        <SettingsRow
          trailing={
            <SettingsPicker
              label={statusTitle}
              value={filter.statuses[0] ?? ALL_STATUSES}
              enabled
              dark={theme === "dark"}
              options={[
                { value: ALL_STATUSES, label: t("mobile.server.routines.all") },
                ...ROUTINE_CALENDAR_OUTCOMES.map((status) => ({
                  value: status,
                  label: t(SCHEDULE_STATUS_LABEL[status]),
                })),
              ]}
              onChange={(next) => {
                void haptics.selection();
                setScheduleFilter(serverId, { statuses: next === ALL_STATUSES ? [] : [next] });
              }}
            />
          }
        >
          <FilterTitle>{statusTitle}</FilterTitle>
        </SettingsRow>
        <SettingsRow
          trailing={
            <View className="flex-row items-center gap-2">
              {chosen.length > 0 ? (
                <ScheduleAgentStack agents={chosen} />
              ) : (
                <Typography.Paragraph className="text-grouped-secondary">
                  {t("mobile.server.routines.all")}
                </Typography.Paragraph>
              )}
              <ChevronRight size={18} color={muted} style={MIRROR_IN_RTL} />
            </View>
          }
          onPress={() => router.push({ pathname: "/schedule-filter/agents", params: { serverId } })}
        >
          <FilterTitle>{t("mobile.server.routines.agent")}</FilterTitle>
        </SettingsRow>
        <SettingsRow
          supportingText={t("mobile.server.routines.frequentDetail")}
          trailing={
            <RoutineActiveSwitch
              label={frequent}
              value={filter.frequent}
              disabled={false}
              onValueChange={(next) => setScheduleFilter(serverId, { frequent: next })}
            />
          }
        >
          <Typography.Paragraph>{frequent}</Typography.Paragraph>
        </SettingsRow>
      </SettingsSection>
    </SettingsContent>
  );
}
