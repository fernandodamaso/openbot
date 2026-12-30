import {
  ROUTINE_CALENDAR_DAY_PARTS,
  type RoutineCalendarDay,
  type RoutineCalendarDayPart,
} from "@openbot/contracts/team-protocol/routine-calendar-overview-v1";
import { type CalendarDay, calendarDayDate } from "@openbot/team-client/routine-calendar-dates";
import { HostUpdateNeededError } from "@openbot/team-client/routine-calendar-older-host";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { Typography } from "heroui-native";
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { FlatList, type ListViewToken, Pressable, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useQueryScope } from "@/features/auth/context/mobile-session-context";
import { routinePerfMarks } from "@/features/screen-metrics/perf-marks";
import { ServerUnavailableView } from "@/features/servers/components/server-unavailable-view";
import { phoneTimeZone, scheduleDayQuery } from "@/features/servers/model/schedule-calendar";
import {
  type ScheduleDayItem,
  type ScheduleDayParts,
  type ScheduleDayPartView,
  scheduleDayItems,
  scheduleMoreKey,
} from "@/features/servers/model/schedule-day-items";
import { resetScheduleFilter, type ScheduleFilter, scheduleFilterCount } from "@/features/servers/model/schedule-view";
import { useMobileWorkspaceActions } from "@/features/workspace/context/mobile-workspace-context";
import { RetryLine } from "@/shared/components/states/state-views";
import { useText } from "@/shared/lib/text";
import { typeScale } from "@/shared/lib/type-scale";
import {
  ScheduleAlertRow,
  ScheduleEntryRow,
  ScheduleHeading,
  ScheduleMoreRow,
  ScheduleNextRow,
} from "./schedule-day-rows";
import { SCHEDULE_HANDLE_HEIGHT } from "./schedule-fold";
import type { FindScheduleOwner } from "./use-schedule-owners";

const NO_ITEMS: ScheduleDayItem[] = [];
const VIEWABILITY = { itemVisiblePercentThreshold: 1 } as const;

interface DayPartState extends ScheduleDayPartView {
  loading: boolean;
  load: () => void;
}

function useDayPart(
  serverId: string,
  day: CalendarDay,
  filter: ScheduleFilter,
  part: RoutineCalendarDayPart,
  open: boolean,
  online: boolean,
): DayPartState {
  const queryScope = useQueryScope();
  const { loadRoutineDay } = useMobileWorkspaceActions();
  const query = useInfiniteQuery({
    ...scheduleDayQuery(queryScope, serverId, day, filter, loadRoutineDay, part),
    enabled: open && online,
    initialPageParam: "",
    getNextPageParam: (page: RoutineCalendarDay) => page.next ?? undefined,
    retry: false,
    staleTime: ({ state }) =>
      (state.data?.pages.length ?? 0) > 1 || (state.fetchStatus === "fetching" && state.fetchMeta?.fetchMore)
        ? "static"
        : 60_000,
    gcTime: 0,
  });
  const { data, isError, isFetching, hasNextPage, fetchNextPage, refetch } = query;
  const load = useCallback(() => {
    if (isFetching || !online) return;
    if (hasNextPage) void fetchNextPage();
    else if (isError) void refetch();
  }, [fetchNextPage, hasNextPage, isError, isFetching, online, refetch]);
  const pages = data?.pages;
  return useMemo(
    () => ({ open, pages, hasMore: hasNextPage, failed: isError, loading: open && isFetching, load }),
    [hasNextPage, isError, isFetching, load, open, pages],
  );
}

export const ScheduleDayList = memo(function ScheduleDayList({
  serverId,
  day,
  today,
  online,
  empty,
  noRoutines,
  hiddenBottom,
  monthFailed,
  monthNeedsUpdate,
  monthRetrying,
  onRetryMonth,
  filter,
  ownerOf,
}: {
  serverId: string;
  day: CalendarDay;
  today: CalendarDay;
  online: boolean;
  empty: boolean;
  noRoutines: boolean;
  hiddenBottom: number;
  monthFailed: boolean;
  monthNeedsUpdate: boolean;
  monthRetrying: boolean;
  onRetryMonth: () => void;
  filter: ScheduleFilter;
  ownerOf: FindScheduleOwner;
}) {
  const { t, format } = useText();
  const insets = useSafeAreaInsets();
  const queryScope = useQueryScope();
  const { loadRoutineDay } = useMobileWorkspaceActions();
  const { queryKey, queryFn } = scheduleDayQuery(queryScope, serverId, day, filter, loadRoutineDay);
  const { data, error, isPending, isError, isFetching, refetch } = useQuery({
    queryKey,
    queryFn: () => queryFn({ pageParam: "" }),
    enabled: online && !empty,
    retry: false,
    staleTime: 60_000,
  });
  const ready = empty || data !== undefined;
  useEffect(() => {
    if (ready) routinePerfMarks.routines("complete");
  }, [ready]);
  useEffect(() => {
    if (isError) routinePerfMarks.routines("failed");
  }, [isError]);

  const [opened, setOpened] = useState<Partial<Record<RoutineCalendarDayPart, boolean>>>({});
  const reads = online && !empty;
  const failed = useDayPart(serverId, day, filter, "failed", opened.failed ?? false, reads);
  const planned = useDayPart(serverId, day, filter, "planned", opened.planned ?? false, reads);
  const completed = useDayPart(serverId, day, filter, "completed", opened.completed ?? false, reads);
  const frequent = useDayPart(serverId, day, filter, "frequent", opened.frequent ?? false, reads);
  const parts = useMemo(
    () => ({ failed, planned, completed, frequent }) satisfies ScheduleDayParts,
    [completed, failed, frequent, planned],
  );
  const items = useMemo(
    () => (data && !empty ? scheduleDayItems(data, parts, day === today) : NO_ITEMS),
    [data, day, empty, parts, today],
  );

  const showMore = (part: RoutineCalendarDayPart) => {
    if (parts[part].open) parts[part].load();
    else setOpened((current) => ({ ...current, [part]: true }));
  };
  const seeMore = (part: RoutineCalendarDayPart) => {
    if (parts[part].open && !parts[part].failed) parts[part].load();
  };
  const latest = useRef(seeMore);
  useLayoutEffect(() => {
    latest.current = seeMore;
  });
  const onViewableItemsChanged = useCallback(({ viewableItems }: { viewableItems: ListViewToken[] }) => {
    const seen = new Set(viewableItems.map(({ key }) => key));
    for (const part of ROUTINE_CALENDAR_DAY_PARTS) if (seen.has(scheduleMoreKey(part))) latest.current(part);
  }, []);

  const timeZone = phoneTimeZone();
  const renderItem = ({ item }: { item: ScheduleDayItem }) => {
    switch (item.kind) {
      case "heading":
        return <ScheduleHeading part={item.part} next={item.next} />;
      case "alert":
        return <ScheduleAlertRow serverId={serverId} entry={item.entry} timeZone={timeZone} ownerOf={ownerOf} />;
      case "next":
        return <ScheduleNextRow serverId={serverId} entry={item.entry} timeZone={timeZone} ownerOf={ownerOf} />;
      case "row":
        return <ScheduleEntryRow serverId={serverId} entry={item.entry} timeZone={timeZone} ownerOf={ownerOf} />;
      case "more":
        return parts[item.part].failed ? (
          <View className="px-5 py-2">
            <RetryLine
              message={t("mobile.server.routines.loadFailed")}
              retrying={parts[item.part].loading}
              onRetry={() => parts[item.part].load()}
            />
          </View>
        ) : (
          <ScheduleMoreRow left={item.left} loading={parts[item.part].loading} onPress={() => showMore(item.part)} />
        );
    }
  };

  const filtered = scheduleFilterCount(filter) > 0;
  const needsUpdate = monthNeedsUpdate || error instanceof HostUpdateNeededError;
  const longDay = format.date(calendarDayDate(day), {
    weekday: "long",
    month: "long",
    day: "numeric",
    timeZone: "UTC",
  });

  return (
    <FlatList
      className="flex-1"
      data={items}
      extraData={parts}
      initialNumToRender={12}
      maxToRenderPerBatch={10}
      windowSize={5}
      alwaysBounceVertical={false}
      contentInsetAdjustmentBehavior="never"
      showsVerticalScrollIndicator={false}
      contentContainerStyle={{ paddingTop: SCHEDULE_HANDLE_HEIGHT, paddingBottom: insets.bottom + 20 + hiddenBottom }}
      keyExtractor={(item) => item.key}
      renderItem={renderItem}
      viewabilityConfig={VIEWABILITY}
      onViewableItemsChanged={onViewableItemsChanged}
      ListHeaderComponent={
        <>
          {needsUpdate ? (
            <Typography.Paragraph className="px-5 pt-5 text-grouped-secondary" style={typeScale.body}>
              {t("mobile.server.routines.filterNeedsUpdate")}
            </Typography.Paragraph>
          ) : monthFailed ? (
            <View className="px-5 pt-4">
              <RetryLine
                message={t("mobile.server.routines.loadFailed")}
                retrying={monthRetrying}
                onRetry={onRetryMonth}
              />
            </View>
          ) : null}
          {day === today ? null : (
            <Typography type="body-xs" className="px-5 pt-4 text-grouped-secondary">
              {longDay}
            </Typography>
          )}
        </>
      }
      ListEmptyComponent={
        <View className="gap-1 px-5 pt-5">
          {!ready && !online ? (
            <ServerUnavailableView serverId={serverId} cause="offline" message={t("mobile.server.routines.offline")} />
          ) : !ready && !isPending ? null : (
            <Typography.Paragraph className="text-grouped-secondary" style={typeScale.body}>
              {t(
                !ready
                  ? "mobile.server.routines.loading"
                  : filtered
                    ? "mobile.server.routines.noMatches"
                    : noRoutines
                      ? "mobile.server.routines.empty"
                      : "mobile.server.routines.dayEmpty",
              )}
            </Typography.Paragraph>
          )}
          {(ready || needsUpdate) && filtered ? (
            <Pressable
              accessibilityRole="button"
              className="min-h-11 justify-center"
              style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
              onPress={() => resetScheduleFilter(serverId)}
            >
              <Typography.Paragraph className="text-accent-text" style={typeScale.body}>
                {t("mobile.server.routines.filterResetAll")}
              </Typography.Paragraph>
            </Pressable>
          ) : null}
        </View>
      }
      ListFooterComponent={
        isError && !monthFailed && !needsUpdate ? (
          <View className="px-5 pt-4">
            <RetryLine
              message={t("mobile.server.routines.loadFailed")}
              retrying={isFetching}
              onRetry={() => void refetch()}
            />
          </View>
        ) : data?.partial ? (
          <Typography.Paragraph className="px-5 pt-6 text-grouped-secondary" style={typeScale.preview}>
            {t("mobile.server.routines.partialDay")}
          </Typography.Paragraph>
        ) : undefined
      }
    />
  );
});
