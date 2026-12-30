import type { RoutineCalendarMonthDay } from "@openbot/contracts/team-protocol/routine-calendar-overview-v1";
import { addCalendarDays, type CalendarDay, calendarDayDate } from "@openbot/team-client/routine-calendar-dates";
import { useQuery } from "@tanstack/react-query";
import { Typography } from "heroui-native";
import { memo, type Ref, useCallback, useEffect, useImperativeHandle, useMemo, useRef } from "react";
import { type FlatList, I18nManager, type NativeScrollEvent, Pressable, View } from "react-native";
import { FlatList as GestureFlatList } from "react-native-gesture-handler";
import Animated, { type SharedValue, useAnimatedScrollHandler } from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import { useCSSVariable } from "uniwind";
import { useQueryScope } from "@/features/auth/context/mobile-session-context";
import { useAppDrawer } from "@/features/servers/components/app-drawer-shell";
import { scheduleMonthQuery, WEEK_DAYS } from "@/features/servers/model/schedule-calendar";
import type { ScheduleFilter } from "@/features/servers/model/schedule-view";
import { useMobileWorkspaceActions } from "@/features/workspace/context/mobile-workspace-context";
import { haptics } from "@/shared/lib/haptics";
import { useReducedMotion } from "@/shared/lib/motion";
import { useText } from "@/shared/lib/text";
import { X } from "@/shared/ui/icons";
import { type FindScheduleOwner, scheduleOwnerColor } from "./use-schedule-owners";

const DOT_LIMIT = 3;
const GRID_SIDE = 12;
const RTL = I18nManager.isRTL;
const PagerList = Animated.createAnimatedComponent(GestureFlatList<number>);

function scrolledFromStart({ contentOffset, contentSize, layoutMeasurement }: NativeScrollEvent): number {
  "worklet";
  return RTL ? contentSize.width - contentOffset.x - layoutMeasurement.width : contentOffset.x;
}

export interface SchedulePagerHandle {
  show: (index: number) => void;
  jump: (index: number) => void;
}

export function SchedulePager({
  ref,
  count,
  initialIndex,
  width,
  position,
  renderPage,
  onIndexChange,
}: {
  ref: Ref<SchedulePagerHandle>;
  count: number;
  initialIndex: number;
  width: number;
  position: SharedValue<number>;
  renderPage: (index: number) => React.ReactElement;
  onIndexChange: (index: number) => void;
}) {
  const { openingGesture } = useAppDrawer();
  const reducedMotion = useReducedMotion();
  const list = useRef<FlatList<number>>(null);
  const shown = useRef(initialIndex);
  const pages = useMemo(() => Array.from({ length: count }, (_, index) => index), [count]);
  useEffect(() => position.set(shown.current), [position]);
  useImperativeHandle(
    ref,
    () => ({
      show: (index) => {
        const next = Math.min(count - 1, Math.max(0, index));
        const distance = Math.abs(next - shown.current);
        if (distance === 0) return;
        const animated = distance === 1 && !reducedMotion;
        if (!animated) {
          shown.current = next;
          position.set(next);
          onIndexChange(next);
        }
        list.current?.scrollToOffset({ offset: next * width, animated });
      },
      jump: (index) => {
        if (index === shown.current || index < 0 || index >= count) return;
        shown.current = index;
        position.set(index);
        list.current?.scrollToOffset({ offset: index * width, animated: false });
      },
    }),
    [count, onIndexChange, position, reducedMotion, width],
  );
  const reach = useCallback(
    (index: number) => {
      if (index === shown.current) return;
      shown.current = index;
      void haptics.selection();
      onIndexChange(index);
    },
    [onIndexChange],
  );
  const onScroll = useAnimatedScrollHandler(
    (event) => {
      const before = Math.round(position.get());
      const next = scrolledFromStart(event) / width;
      position.set(next);
      const index = Math.round(next);
      if (index !== before && index >= 0 && index < count) scheduleOnRN(reach, index);
    },
    [count, position, reach, width],
  );
  return (
    <PagerList
      block={openingGesture}
      ref={list}
      horizontal
      pagingEnabled
      showsHorizontalScrollIndicator={false}
      data={pages}
      extraData={renderPage}
      keyExtractor={String}
      initialScrollIndex={initialIndex}
      initialNumToRender={1}
      maxToRenderPerBatch={1}
      windowSize={3}
      scrollEventThrottle={1}
      getItemLayout={(_, index) => ({ length: width, offset: width * index, index })}
      onScroll={onScroll}
      renderItem={({ item }) => renderPage(item)}
    />
  );
}

export const SchedulePage = memo(function SchedulePage({
  serverId,
  month,
  start,
  weeks,
  wholeMonth,
  active,
  selected,
  today,
  filter,
  width,
  cellHeight,
  ownerOf,
  onPickDay,
}: {
  serverId: string;
  month: CalendarDay;
  start: CalendarDay;
  weeks: number;
  wholeMonth: boolean;
  active: boolean;
  selected: CalendarDay | null;
  today: CalendarDay;
  filter: ScheduleFilter;
  width: number;
  cellHeight: number;
  ownerOf: FindScheduleOwner;
  onPickDay: (day: CalendarDay) => void;
}) {
  const queryScope = useQueryScope();
  const { loadRoutineMonth } = useMobileWorkspaceActions();
  const { data } = useQuery({
    ...scheduleMonthQuery(queryScope, serverId, month, filter, loadRoutineMonth),
    enabled: active,
  });
  const marks = useMemo(() => new Map(data?.days.map((day) => [day.day, day])), [data]);
  return (
    <View style={{ width, paddingHorizontal: GRID_SIDE }}>
      {Array.from({ length: weeks }, (_, week) => {
        const monday = addCalendarDays(start, week * WEEK_DAYS);
        return (
          <View key={monday} className="flex-row" style={{ height: cellHeight }}>
            {Array.from({ length: WEEK_DAYS }, (_, index) => {
              const day = addCalendarDays(monday, index);
              return (
                <DayCell
                  key={day}
                  day={day}
                  mark={marks.get(day)}
                  outside={wholeMonth && day.slice(0, 7) !== month.slice(0, 7)}
                  selected={day === selected}
                  time={day === today ? "today" : day < today ? "past" : "future"}
                  ownerOf={ownerOf}
                  onPickDay={onPickDay}
                />
              );
            })}
          </View>
        );
      })}
    </View>
  );
});

const DayCell = memo(function DayCell({
  day,
  mark,
  outside,
  selected,
  time,
  ownerOf,
  onPickDay,
}: {
  day: CalendarDay;
  mark: RoutineCalendarMonthDay | undefined;
  outside: boolean;
  selected: boolean;
  time: "past" | "today" | "future";
  ownerOf: FindScheduleOwner;
  onPickDay: (day: CalendarDay) => void;
}) {
  const { t, format } = useText();
  const date = calendarDayDate(day);
  const label = format.date(date, { weekday: "long", month: "long", day: "numeric", timeZone: "UTC" });
  const text = selected
    ? time === "today"
      ? "text-accent-foreground"
      : "text-background"
    : time === "today"
      ? "text-accent-text"
      : time === "past"
        ? "text-grouped-secondary"
        : undefined;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected }}
      accessibilityLabel={mark ? t("mobile.server.routines.dayLabel", { day: label, count: mark.count }) : label}
      className="flex-1 items-center gap-0.5 pt-0.5"
      style={outside ? { opacity: 0.4 } : undefined}
      onPress={() => onPickDay(day)}
    >
      <View
        className={`size-8 items-center justify-center rounded-full ${selected ? (time === "today" ? "bg-accent" : "bg-foreground") : ""}`}
      >
        <Typography
          weight={selected || time === "today" ? "semibold" : undefined}
          className={text}
          numberOfLines={1}
          maxFontSizeMultiplier={1.2}
        >
          {format.date(date, { day: "numeric", timeZone: "UTC" })}
        </Typography>
      </View>
      <View className="h-2 flex-row items-center gap-[3px]">
        {mark ? <DayDots mark={mark} ownerOf={ownerOf} /> : null}
      </View>
    </Pressable>
  );
});

function DayDots({ mark, ownerOf }: { mark: RoutineCalendarMonthDay; ownerOf: FindScheduleOwner }) {
  const [muted, danger] = useCSSVariable(["--openbot-text-grouped-secondary", "--openbot-danger-text"]).map(String);
  const failed = mark.failed > 0;
  const owners = mark.owners.slice(0, failed ? DOT_LIMIT - 1 : DOT_LIMIT);
  return (
    <>
      {owners.map((owner) => (
        <View
          key={owner.kind === "agent" ? owner.agentId : owner.channelId}
          className="size-[5px] rounded-full"
          style={{ backgroundColor: scheduleOwnerColor(ownerOf(owner)) ?? muted }}
        />
      ))}
      {owners.length === 0 && !failed && mark.usual ? (
        <View className="size-[5px] rounded-full opacity-55" style={{ backgroundColor: muted }} />
      ) : null}
      {failed ? <X color={danger} size={9} /> : null}
    </>
  );
}
