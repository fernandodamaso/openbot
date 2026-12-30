import {
  addCalendarDays,
  addCalendarMonths,
  type CalendarDay,
  calendarDayDate,
  calendarDayOf,
  calendarMonthStart,
} from "@openbot/team-client/routine-calendar-dates";
import { HostUpdateNeededError } from "@openbot/team-client/routine-calendar-older-host";
import { useQuery } from "@tanstack/react-query";
import { router, useLocalSearchParams } from "expo-router";
import { Typography } from "heroui-native";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { View } from "react-native";
import { useSharedValue } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useQueryScope } from "@/features/auth/context/mobile-session-context";
import { routinePerfMarks } from "@/features/screen-metrics/perf-marks";
import { SchedulePage, SchedulePager, type SchedulePagerHandle } from "@/features/servers/components/schedule-calendar";
import { ScheduleDayList } from "@/features/servers/components/schedule-day-list";
import { ScheduleFilterTokens } from "@/features/servers/components/schedule-filter-tokens";
import { ScheduleFold } from "@/features/servers/components/schedule-fold";
import { ScheduleHeaderActions } from "@/features/servers/components/schedule-header-actions";
import { ScheduleTitle } from "@/features/servers/components/schedule-title";
import { useScheduleAgents, useScheduleOwners } from "@/features/servers/components/use-schedule-owners";
import {
  daysBetween,
  MONTH_RADIUS,
  middleOfWeek,
  monthGrid,
  monthsBetween,
  phoneTimeZone,
  scheduleMonthQuery,
  scheduleWeekStart,
  WEEK_DAYS,
  WEEK_RADIUS,
} from "@/features/servers/model/schedule-calendar";
import {
  onSchedulePick,
  type ScheduleRange,
  scheduleFilterCount,
  setScheduleFilter,
  setScheduleRange,
  useScheduleView,
} from "@/features/servers/model/schedule-view";
import { SettingsNote } from "@/features/settings/components/settings-content";
import {
  useMobileWorkspaceActions,
  useMobileWorkspaceSelector,
} from "@/features/workspace/context/mobile-workspace-context";
import { LargeTitleScrollView, useLargeTitleScroll } from "@/shared/components/large-title";
import { useFontScale } from "@/shared/lib/font-scale";
import { haptics } from "@/shared/lib/haptics";
import { useText } from "@/shared/lib/text";

const CLOCK_MS = 60_000;
const CELL_HEIGHT = 46;
const LARGEST_CELL_SCALE = 1.2;

export function ServerRoutinesScreen() {
  const { t } = useText();
  const { serverId } = useLocalSearchParams<{ serverId: string }>();
  const known = useMobileWorkspaceSelector((workspace) => workspace.servers.some((item) => item.id === serverId));
  if (!known)
    return (
      <LargeTitleScrollView title={t("mobile.app.route.schedule")} contentContainerClassName="px-4 pt-3">
        <SettingsNote>{t("mobile.server.unavailable")}</SettingsNote>
      </LargeTitleScrollView>
    );
  return <Schedule key={serverId} serverId={serverId} />;
}

function useToday(): CalendarDay {
  const [today, setToday] = useState(() => calendarDayOf(new Date(), phoneTimeZone()));
  useEffect(() => {
    const clock = setInterval(() => setToday(calendarDayOf(new Date(), phoneTimeZone())), CLOCK_MS);
    return () => clearInterval(clock);
  }, []);
  return today;
}

function Schedule({ serverId }: { serverId: string }) {
  const { t, format } = useText();
  const insets = useSafeAreaInsets();
  const scroll = useLargeTitleScroll();
  const cellHeight = Math.round(CELL_HEIGHT * Math.min(Math.max(useFontScale(), 1), LARGEST_CELL_SCALE));
  const queryScope = useQueryScope();
  const { loadRoutineMonth } = useMobileWorkspaceActions();
  const online = useMobileWorkspaceSelector(
    (workspace) => workspace.servers.find((item) => item.id === serverId)?.state === "online",
  );
  const { range, filter } = useScheduleView(serverId);
  const ownerOf = useScheduleOwners(serverId);
  const agents = useScheduleAgents(serverId);
  useEffect(() => {
    if (!online || agents.length === 0) return;
    const known = new Set(agents.map(({ id }) => id));
    const agentIds = filter.agentIds.filter((id) => known.has(id));
    if (agentIds.length < filter.agentIds.length) setScheduleFilter(serverId, { agentIds });
  }, [agents, filter.agentIds, online, serverId]);
  const today = useToday();
  const [origin] = useState(today);
  const [day, setDay] = useState(today);
  const [monthPage, setMonthPage] = useState(() => calendarMonthStart(today));
  const [weekPage, setWeekPage] = useState(() => scheduleWeekStart(today));
  const [shownRange, setShownRange] = useState(range);
  const [width, setWidth] = useState(0);
  const monthPager = useRef<SchedulePagerHandle>(null);
  const weekPager = useRef<SchedulePagerHandle>(null);

  const dayInMonth = calendarMonthStart(day) === monthPage;
  if (shownRange !== range) {
    setShownRange(range);
    if (range === "week" && !dayInMonth) setDay(monthPage);
  }
  const wantedWeek = scheduleWeekStart(dayInMonth ? day : monthPage);
  if (range === "month" && shownRange === range && weekPage !== wantedWeek) setWeekPage(wantedWeek);
  const wantedMonth = calendarMonthStart(scheduleWeekStart(day) === weekPage ? day : middleOfWeek(weekPage));
  if (range === "week" && shownRange === range && monthPage !== wantedMonth) setMonthPage(wantedMonth);

  const monthOrigin = calendarMonthStart(origin);
  const weekOrigin = scheduleWeekStart(origin);
  const monthIndex = useCallback(
    (target: CalendarDay) => MONTH_RADIUS + monthsBetween(monthOrigin, target),
    [monthOrigin],
  );
  const weekIndex = useCallback(
    (target: CalendarDay) => WEEK_RADIUS + daysBetween(weekOrigin, scheduleWeekStart(target)) / WEEK_DAYS,
    [weekOrigin],
  );
  const monthPosition = useSharedValue(monthIndex(monthPage));
  const weekPosition = useSharedValue(weekIndex(weekPage));
  useEffect(() => {
    if (range === "month") weekPager.current?.jump(weekIndex(weekPage));
    else monthPager.current?.jump(monthIndex(monthPage));
  }, [monthIndex, monthPage, range, weekIndex, weekPage]);

  const monthQuery = useQuery({
    ...scheduleMonthQuery(queryScope, serverId, monthPage, filter, loadRoutineMonth),
    enabled: online,
  });
  const monthReady = monthQuery.data !== undefined;
  useEffect(() => {
    if (monthReady) routinePerfMarks.routines("shown");
  }, [monthReady]);
  useEffect(() => {
    if (monthQuery.isError) routinePerfMarks.routines("failed");
  }, [monthQuery.isError]);
  const { refetch: refetchMonth } = monthQuery;
  const retryMonth = useCallback(() => void refetchMonth(), [refetchMonth]);
  const dayMark = monthQuery.data?.days.find((item) => item.day === day);

  const pickDay = useCallback(
    (next: CalendarDay) => {
      void haptics.selection();
      setDay(next);
      if (range === "month") monthPager.current?.show(monthIndex(next));
    },
    [monthIndex, range],
  );
  const showMonth = useCallback(
    (index: number) => setMonthPage(addCalendarMonths(monthOrigin, index - MONTH_RADIUS)),
    [monthOrigin],
  );
  const showWeek = useCallback(
    (index: number) => setWeekPage(addCalendarDays(weekOrigin, (index - WEEK_RADIUS) * WEEK_DAYS)),
    [weekOrigin],
  );
  const showDay = useCallback(
    (next: CalendarDay) => {
      setDay(next);
      if (range === "month") monthPager.current?.show(monthIndex(next));
      else weekPager.current?.show(weekIndex(next));
    },
    [monthIndex, range, weekIndex],
  );
  useEffect(
    () =>
      onSchedulePick((pickedServerId, pick) => {
        if (pickedServerId !== serverId) return;
        if ("day" in pick) showDay(pick.day);
        else if (pick.month === monthPage) return;
        else if (range === "month") monthPager.current?.show(monthIndex(pick.month));
        else showDay(pick.month === calendarMonthStart(today) ? today : pick.month);
      }),
    [monthIndex, monthPage, range, serverId, showDay, today],
  );
  const renderPage = useCallback(
    (month: CalendarDay, start: CalendarDay, weeks: number, wholeMonth: boolean, active: boolean) => (
      <SchedulePage
        serverId={serverId}
        month={month}
        start={start}
        weeks={weeks}
        wholeMonth={wholeMonth}
        active={online && active}
        selected={day >= start && day < addCalendarDays(start, weeks * WEEK_DAYS) ? day : null}
        today={today}
        filter={filter}
        width={width}
        cellHeight={cellHeight}
        ownerOf={ownerOf}
        onPickDay={pickDay}
      />
    ),
    [cellHeight, day, filter, online, ownerOf, pickDay, serverId, today, width],
  );
  const renderMonth = useCallback(
    (index: number) => {
      const month = addCalendarMonths(monthOrigin, index - MONTH_RADIUS);
      const { start, weeks } = monthGrid(month);
      return renderPage(month, start, weeks, true, month === monthPage);
    },
    [monthOrigin, monthPage, renderPage],
  );
  const renderWeek = useCallback(
    (index: number) => {
      const start = addCalendarDays(weekOrigin, (index - WEEK_RADIUS) * WEEK_DAYS);
      const active = start === weekPage;
      return renderPage(active ? monthPage : calendarMonthStart(middleOfWeek(start)), start, 1, false, active);
    },
    [monthPage, renderPage, weekOrigin, weekPage],
  );

  const changeRange = useCallback(
    (next: ScheduleRange) => {
      if (next === range) return;
      void haptics.selection();
      setScheduleRange(serverId, next);
    },
    [range, serverId],
  );
  const showsToday =
    day !== today ||
    (range === "month" ? monthPage !== calendarMonthStart(today) : weekPage !== scheduleWeekStart(today));
  const showPage = (target: CalendarDay, step: number) => {
    if (range === "month") monthPager.current?.show(monthIndex(target) + step);
    else weekPager.current?.show(weekIndex(target) + step);
  };
  const weekdays = useMemo(
    () =>
      Array.from({ length: WEEK_DAYS }, (_, index) => {
        const weekday = addCalendarDays(weekOrigin, index);
        return {
          id: weekday,
          text: format.date(calendarDayDate(weekday), { weekday: "narrow", timeZone: "UTC" }),
        };
      }),
    [format, weekOrigin],
  );
  const grid = monthGrid(monthPage);
  const shownWeek = Math.min(grid.weeks - 1, Math.max(0, daysBetween(grid.start, weekPage) / WEEK_DAYS));

  return (
    <View
      className="flex-1 bg-sheet"
      style={{ paddingTop: scroll.headerHeight, paddingLeft: insets.left, paddingRight: insets.right }}
    >
      <ScheduleHeaderActions
        showsToday={showsToday}
        filterCount={scheduleFilterCount(filter)}
        onToday={() => {
          void haptics.selection();
          showDay(today);
        }}
        onFilter={() => router.push({ pathname: "/schedule-filter", params: { serverId } })}
      />
      <ScheduleTitle
        range={range}
        monthOrigin={monthOrigin}
        weekOrigin={weekOrigin}
        monthPage={monthPage}
        day={day}
        monthPosition={monthPosition}
        weekPosition={weekPosition}
        width={width}
        onPress={() => router.push({ pathname: "/schedule-month", params: { serverId, month: monthPage } })}
        accessibilityActions={[
          {
            name: "decrement",
            label: t(
              range === "month" ? "mobile.server.routines.previousMonth" : "mobile.server.routines.previousWeek",
            ),
          },
          {
            name: "increment",
            label: t(range === "month" ? "mobile.server.routines.nextMonth" : "mobile.server.routines.nextWeek"),
          },
        ]}
        onAccessibilityAction={({ nativeEvent }) =>
          showPage(range === "month" ? monthPage : weekPage, nativeEvent.actionName === "increment" ? 1 : -1)
        }
      />
      <ScheduleFilterTokens serverId={serverId} filter={filter} />
      <View
        className="flex-row px-3"
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        onLayout={({ nativeEvent }) => setWidth(nativeEvent.layout.width)}
      >
        {weekdays.map(({ id, text }) => (
          <Typography key={id} type="body-xs" align="center" className="flex-1 text-grouped-secondary">
            {text}
          </Typography>
        ))}
      </View>
      <ScheduleFold
        range={range}
        weeks={grid.weeks}
        shownWeek={shownWeek}
        cellHeight={cellHeight}
        handleLabel={t(range === "month" ? "mobile.server.routines.showWeek" : "mobile.server.routines.showMonth")}
        onRangeChange={changeRange}
        month={
          width > 0 ? (
            <SchedulePager
              key={width}
              ref={monthPager}
              count={2 * MONTH_RADIUS + 1}
              initialIndex={monthIndex(monthPage)}
              width={width}
              position={monthPosition}
              renderPage={renderMonth}
              onIndexChange={showMonth}
            />
          ) : null
        }
        week={
          width > 0 ? (
            <SchedulePager
              key={width}
              ref={weekPager}
              count={2 * WEEK_RADIUS + 1}
              initialIndex={weekIndex(weekPage)}
              width={width}
              position={weekPosition}
              renderPage={renderWeek}
              onIndexChange={showWeek}
            />
          ) : null
        }
      >
        <ScheduleDayList
          key={day}
          serverId={serverId}
          day={day}
          today={today}
          online={online}
          empty={dayMark?.count === 0}
          noRoutines={monthQuery.data?.total === 0}
          hiddenBottom={range === "month" ? (grid.weeks - 1) * cellHeight : 0}
          monthFailed={monthQuery.isError}
          monthNeedsUpdate={monthQuery.error instanceof HostUpdateNeededError}
          monthRetrying={monthQuery.isError && monthQuery.isFetching}
          onRetryMonth={retryMonth}
          filter={filter}
          ownerOf={ownerOf}
        />
      </ScheduleFold>
    </View>
  );
}
