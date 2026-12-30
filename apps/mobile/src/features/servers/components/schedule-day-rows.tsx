import type { RoutineCalendarRoutine } from "@openbot/contracts/ipc";
import type { RoutineCalendarDayPart } from "@openbot/contracts/team-protocol/routine-calendar-overview-v1";
import type { MobileTextKey } from "@openbot/i18n/mobile";
import { router } from "expo-router";
import { Typography } from "heroui-native";
import { memo, type ReactNode, useEffect, useState } from "react";
import { Pressable, View } from "react-native";
import { useCSSVariable } from "uniwind";
import type { ScheduleEntry } from "@/features/servers/model/schedule-day-items";
import { haptics } from "@/shared/lib/haptics";
import { type MobileText, useText } from "@/shared/lib/text";
import { typeScale } from "@/shared/lib/type-scale";
import { ScheduleFace } from "./schedule-face";
import { SCHEDULE_STATUS_LABEL } from "./schedule-status-mark";
import type { FindScheduleOwner, ScheduleOwner } from "./use-schedule-owners";

const CLOCK_MS = 30_000;
const MINUTE_MS = 60_000;
const HOUR_MINUTES = 60;

interface EntryRowProps {
  serverId: string;
  entry: ScheduleEntry;
  timeZone: string;
  ownerOf: FindScheduleOwner;
}

function openRoutine(serverId: string, { id, owner }: RoutineCalendarRoutine) {
  void haptics.impact("soft");
  if (owner.kind === "agent")
    router.push({
      pathname: "/server-routines/agent-routine",
      params: { agentId: owner.agentId, serverId, recordId: id },
    });
  else
    router.push({
      pathname: "/server-routines/channel-routine",
      params: { channelId: owner.channelId, serverId, recordId: id },
    });
}

function timeText({ format }: MobileText, at: number, timeZone: string): string {
  return format.date(new Date(at), { hour: "numeric", minute: "2-digit", timeZone });
}

function whenText(text: MobileText, entry: ScheduleEntry, timeZone: string): string {
  return entry.at === null
    ? text.t("mobile.server.routines.runCount", { count: entry.runs })
    : timeText(text, entry.at, timeZone);
}

function entryLabel({ t }: MobileText, entry: ScheduleEntry, owner: ScheduleOwner, when: string): string {
  const status = t(SCHEDULE_STATUS_LABEL[entry.status]);
  const details = owner.name
    ? t("mobile.server.routines.entryMeta", { when, owner: owner.name, status })
    : t("mobile.server.routines.entryMetaShort", { when, status });
  return `${entry.routine.name}, ${details}`;
}

function sameEntryRow(previous: EntryRowProps, next: EntryRowProps): boolean {
  const left = previous.entry;
  const right = next.entry;
  return (
    previous.serverId === next.serverId &&
    previous.timeZone === next.timeZone &&
    previous.ownerOf === next.ownerOf &&
    left.id === right.id &&
    left.status === right.status &&
    left.at === right.at &&
    left.runs === right.runs &&
    left.failed === right.failed &&
    left.routine.name === right.routine.name
  );
}

function Row({
  label,
  className,
  onPress,
  children,
}: {
  label?: string;
  className: string;
  onPress: () => void;
  children: ReactNode;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      className={`flex-row items-center ${className}`}
      style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
      onPress={onPress}
    >
      {children}
    </Pressable>
  );
}

export const ScheduleAlertRow = memo(function ScheduleAlertRow({ serverId, entry, timeZone, ownerOf }: EntryRowProps) {
  const text = useText();
  const danger = String(useCSSVariable("--openbot-danger-soft"));
  const owner = ownerOf(entry.routine.owner);
  const detail =
    entry.at === null
      ? text.t("mobile.server.routines.failedOf", { count: entry.runs, failed: entry.failed })
      : text.t("mobile.server.routines.failedAt", { time: timeText(text, entry.at, timeZone) });
  return (
    <View className="px-4 pb-2">
      <View className="overflow-hidden rounded-grouped" style={{ backgroundColor: danger }}>
        <Row
          label={[entry.routine.name, owner.name, detail].filter(Boolean).join(", ")}
          className="gap-3 px-3.5 py-3"
          onPress={() => openRoutine(serverId, entry.routine)}
        >
          <ScheduleFace agents={owner.agents} size={40} />
          <View className="min-w-0 flex-1">
            <Typography.Paragraph weight="semibold" numberOfLines={1} style={typeScale.rowTitle}>
              {entry.routine.name}
            </Typography.Paragraph>
            <Typography.Paragraph className="text-danger-text" numberOfLines={1} style={typeScale.preview}>
              {detail}
            </Typography.Paragraph>
          </View>
        </Row>
      </View>
    </View>
  );
}, sameEntryRow);

function useMinutesUntil(at: number): number {
  const [minutes, setMinutes] = useState(() => Math.ceil((at - Date.now()) / MINUTE_MS));
  useEffect(() => {
    const update = () => setMinutes(Math.ceil((at - Date.now()) / MINUTE_MS));
    update();
    const clock = setInterval(update, CLOCK_MS);
    return () => clearInterval(clock);
  }, [at]);
  return minutes;
}

function waitText({ t }: MobileText, minutes: number): string {
  if (minutes <= 0) return t("mobile.server.routines.now");
  if (minutes < HOUR_MINUTES) return t("mobile.server.routines.inMinutes", { count: minutes });
  const hours = Math.floor(minutes / HOUR_MINUTES);
  const rest = minutes % HOUR_MINUTES;
  return rest === 0
    ? t("mobile.server.routines.inHours", { count: hours })
    : t("mobile.server.routines.inHoursMinutes", { hours, minutes: rest });
}

export const ScheduleNextRow = memo(function ScheduleNextRow({ serverId, entry, timeZone, ownerOf }: EntryRowProps) {
  const text = useText();
  const owner = ownerOf(entry.routine.owner);
  const minutes = useMinutesUntil(entry.at ?? 0);
  const detail = [waitText(text, minutes), whenText(text, entry, timeZone), owner.name].filter(Boolean).join(" · ");
  return (
    <View className="px-4 pb-2">
      <View className="overflow-hidden rounded-grouped bg-grouped">
        <Row
          label={`${entry.routine.name}, ${detail}`}
          className="gap-3.5 p-3.5"
          onPress={() => openRoutine(serverId, entry.routine)}
        >
          <ScheduleFace agents={owner.agents} size={52} />
          <View className="min-w-0 flex-1">
            <Typography.Paragraph weight="semibold" numberOfLines={1} style={typeScale.chatName}>
              {entry.routine.name}
            </Typography.Paragraph>
            <Typography.Paragraph className="text-grouped-secondary" numberOfLines={1} style={typeScale.preview}>
              {detail}
            </Typography.Paragraph>
          </View>
        </Row>
      </View>
    </View>
  );
}, sameEntryRow);

export const ScheduleEntryRow = memo(function ScheduleEntryRow({ serverId, entry, timeZone, ownerOf }: EntryRowProps) {
  const text = useText();
  const owner = ownerOf(entry.routine.owner);
  const when = whenText(text, entry, timeZone);
  return (
    <Row
      label={entryLabel(text, entry, owner, when)}
      className="min-h-11 gap-3 py-1 pr-5 pl-[30px]"
      onPress={() => openRoutine(serverId, entry.routine)}
    >
      <ScheduleFace agents={owner.agents} size={28} />
      <Typography.Paragraph className="min-w-0 flex-1" numberOfLines={1} style={typeScale.rowTitle}>
        {entry.routine.name}
      </Typography.Paragraph>
      <Typography.Paragraph className="text-grouped-secondary" numberOfLines={1} style={typeScale.chatTime}>
        {entry.status === "paused" ? text.t(SCHEDULE_STATUS_LABEL.paused) : when}
      </Typography.Paragraph>
    </Row>
  );
}, sameEntryRow);

const PART_TITLE = {
  failed: "mobile.server.routines.needsAttention",
  planned: "mobile.server.routines.planned",
  completed: "mobile.server.routines.completedTitle",
  frequent: "mobile.server.routines.frequentTitle",
} as const satisfies Record<RoutineCalendarDayPart, MobileTextKey>;

export function ScheduleHeading({ part, next }: { part: RoutineCalendarDayPart; next: boolean }) {
  const { t } = useText();
  return (
    <View accessible accessibilityRole="header" className="px-5 pt-5 pb-2">
      <Typography.Paragraph weight="semibold" style={typeScale.preview}>
        {t(next ? "mobile.server.routines.upNext" : PART_TITLE[part])}
      </Typography.Paragraph>
    </View>
  );
}

export function ScheduleMoreRow({ left, loading, onPress }: { left: number; loading: boolean; onPress: () => void }) {
  const { t } = useText();
  return (
    <Row
      className="min-h-11 py-1 pr-5 pl-[70px]"
      onPress={() => {
        if (loading) return;
        void haptics.impact("soft");
        onPress();
      }}
    >
      <Typography.Paragraph
        className={loading ? "text-grouped-secondary" : "text-accent-text"}
        numberOfLines={1}
        style={typeScale.body}
      >
        {loading ? t("mobile.server.routines.loading") : t("mobile.server.routines.more", { count: left })}
      </Typography.Paragraph>
    </Row>
  );
}
