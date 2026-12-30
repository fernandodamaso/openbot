import {
  addCalendarMonths,
  calendarDayDate,
  calendarDayOf,
  calendarMonthStart,
} from "@openbot/team-client/routine-calendar-dates";
import { router, Stack, useLocalSearchParams } from "expo-router";
import { useMemo, useState } from "react";
import { View } from "react-native";
import { PICKER_YEARS, phoneTimeZone } from "@/features/servers/model/schedule-calendar";
import { pickInSchedule } from "@/features/servers/model/schedule-view";
import { SettingsContent } from "@/features/settings/components/settings-content";
import { AndroidHeaderButton } from "@/shared/components/android-header-button";
import { SheetCloseAction } from "@/shared/components/sheet-close-action";
import { WheelPicker } from "@/shared/components/wheel-picker";
import { haptics } from "@/shared/lib/haptics";
import { isAndroid } from "@/shared/lib/platform";
import { useText } from "@/shared/lib/text";

const MONTHS = 12;

export function ScheduleMonthScreen() {
  const { t, format } = useText();
  const { serverId, month: shown } = useLocalSearchParams<{ serverId: string; month: string }>();
  const [today] = useState(() => calendarDayOf(new Date(), phoneTimeZone()));
  const [picked, setPicked] = useState(shown);
  const thisMonth = calendarMonthStart(today);
  const year = Number(picked.slice(0, 4));
  const month = Number(picked.slice(5, 7));
  const thisYear = Number(today.slice(0, 4));
  const firstYear = Math.min(thisYear - PICKER_YEARS, Number(shown.slice(0, 4)));
  const lastYear = Math.max(thisYear + PICKER_YEARS, Number(shown.slice(0, 4)));
  const months = useMemo(
    () =>
      Array.from({ length: MONTHS }, (_, index) => ({
        value: index + 1,
        label: format.date(calendarDayDate(addCalendarMonths("2026-01-01", index)), { month: "long", timeZone: "UTC" }),
      })),
    [format],
  );
  const years = useMemo(
    () =>
      Array.from({ length: lastYear - firstYear + 1 }, (_, index) => ({
        value: firstYear + index,
        label: format.date(calendarDayDate(`${firstYear + index}-01-01`), { year: "numeric", timeZone: "UTC" }),
      })),
    [firstYear, format, lastYear],
  );
  const yearFirst = format
    .date(calendarDayDate(thisMonth), { month: "long", year: "numeric", timeZone: "UTC" })
    .startsWith(format.date(calendarDayDate(thisMonth), { year: "numeric", timeZone: "UTC" }));
  const reset = t("mobile.server.routines.today");

  function pick(nextYear: number, nextMonth: number) {
    const next = `${nextYear}-${String(nextMonth).padStart(2, "0")}-01`;
    if (next === picked) return;
    setPicked(next);
    pickInSchedule(serverId, { month: next });
  }

  function showToday() {
    void haptics.impact("light");
    setPicked(thisMonth);
    pickInSchedule(serverId, { day: today });
  }

  return (
    <SettingsContent scrollEnabled={!isAndroid}>
      <SheetCloseAction onPress={() => router.dismiss()} />
      {isAndroid ? (
        <AndroidHeaderButton
          placement="right"
          text={reset}
          accessibilityLabel={reset}
          hidden={picked === thisMonth}
          onPress={showToday}
        />
      ) : (
        <Stack.Toolbar placement="right">
          <Stack.Toolbar.Button accessibilityLabel={reset} hidden={picked === thisMonth} onPress={showToday}>
            {reset}
          </Stack.Toolbar.Button>
        </Stack.Toolbar>
      )}
      <View className={yearFirst ? "flex-row-reverse gap-2" : "flex-row gap-2"}>
        <WheelPicker
          label={t("mobile.server.routines.pickerMonth")}
          value={month}
          options={months}
          onChange={(next) => pick(year, next)}
        />
        <WheelPicker
          label={t("mobile.server.routines.pickerYear")}
          value={year}
          options={years}
          onChange={(next) => pick(next, month)}
        />
      </View>
    </SettingsContent>
  );
}
