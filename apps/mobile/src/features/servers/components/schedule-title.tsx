import { addCalendarMonths, type CalendarDay, calendarDayDate } from "@openbot/team-client/routine-calendar-dates";
import { Typography } from "heroui-native";
import { memo } from "react";
import { type AccessibilityActionEvent, type AccessibilityActionInfo, Pressable, View } from "react-native";
import Animated, {
  Extrapolation,
  interpolate,
  type SharedValue,
  useAnimatedStyle,
  useDerivedValue,
} from "react-native-reanimated";
import { useCSSVariable } from "uniwind";
import {
  daysBetween,
  MONTH_RADIUS,
  middleOfWeek,
  monthsBetween,
  scheduleWeekStart,
  WEEK_DAYS,
  WEEK_RADIUS,
} from "@/features/servers/model/schedule-calendar";
import type { ScheduleRange } from "@/features/servers/model/schedule-view";
import { ANDROID_BLUR } from "@/shared/components/glass-capsule";
import { TITLE_BOTTOM_PADDING } from "@/shared/components/large-title";
import { useReducedMotion } from "@/shared/lib/motion";
import { isAndroid, isIOS } from "@/shared/lib/platform";
import { useText } from "@/shared/lib/text";
import { END_X } from "@/shared/lib/text-direction";
import { typeScale } from "@/shared/lib/type-scale";
import { ChevronsUpDown } from "@/shared/ui/icons";
import { SoftTitle } from "./schedule-soft-title";

const WEEK_MS = WEEK_DAYS * 86_400_000;
const EDGE = 20;
const NEIGHBORS = [-2, -1, 0, 1, 2] as const;
const PARALLAX = 0.35;
const GONE_AT = 0.75;
const ANDROID_BLUR_RADIUS = 6;
const SOFTENS = [0.02, 0.3];
const SOFT_PADDING = 16;
const SOFT_FRAME = {
  position: "absolute",
  top: -SOFT_PADDING,
  bottom: -SOFT_PADDING,
  left: -SOFT_PADDING,
  right: -SOFT_PADDING,
} as const;

export function ScheduleTitle({
  range,
  monthOrigin,
  weekOrigin,
  monthPage,
  day,
  monthPosition,
  weekPosition,
  width,
  accessibilityActions,
  onAccessibilityAction,
  onPress,
}: {
  range: ScheduleRange;
  monthOrigin: CalendarDay;
  weekOrigin: CalendarDay;
  monthPage: CalendarDay;
  day: CalendarDay;
  monthPosition: SharedValue<number>;
  weekPosition: SharedValue<number>;
  width: number;
  accessibilityActions: readonly AccessibilityActionInfo[];
  onAccessibilityAction: (event: AccessibilityActionEvent) => void;
  onPress: () => void;
}) {
  const { t, format } = useText();
  const titleOf = (month: CalendarDay) =>
    format.date(calendarDayDate(month), { month: "long", year: "numeric", timeZone: "UTC" });
  const weekView = range === "week";
  const originMiddle = calendarDayDate(middleOfWeek(weekOrigin)).getTime();
  const originMonth = Number(monthOrigin.slice(0, 4)) * 12 + Number(monthOrigin.slice(5, 7)) - 1;
  const dayWeek = WEEK_RADIUS + daysBetween(weekOrigin, scheduleWeekStart(day)) / WEEK_DAYS;
  const dayMonth = MONTH_RADIUS + monthsBetween(monthOrigin, day);
  const position = useDerivedValue(() => {
    if (!weekView) return monthPosition.get();
    const monthOfWeek = (week: number) => {
      if (week === dayWeek) return dayMonth;
      const middle = new Date(originMiddle + (week - WEEK_RADIUS) * WEEK_MS);
      return MONTH_RADIUS + middle.getUTCFullYear() * 12 + middle.getUTCMonth() - originMonth;
    };
    const week = Math.floor(weekPosition.get());
    const from = monthOfWeek(week);
    return from + (monthOfWeek(week + 1) - from) * (weekPosition.get() - week);
  }, [dayMonth, dayWeek, monthPosition, originMiddle, originMonth, weekPosition, weekView]);
  const reducedMotion = useReducedMotion();
  const androidBlurStyle = useAnimatedStyle(() => {
    if (!ANDROID_BLUR) return {};
    const between = position.get() - Math.floor(position.get());
    return { filter: [{ blur: reducedMotion ? 0 : 4 * between * (1 - between) * ANDROID_BLUR_RADIUS }] };
  }, [position, reducedMotion]);
  const page = MONTH_RADIUS + monthsBetween(monthOrigin, monthPage);
  const title = titleOf(monthPage);
  return (
    <Animated.View
      className={isAndroid ? "overflow-hidden pt-2" : "overflow-hidden"}
      style={[{ paddingHorizontal: EDGE, paddingBottom: TITLE_BOTTOM_PADDING }, androidBlurStyle]}
    >
      <Pressable
        accessibilityRole="adjustable"
        accessibilityLabel={title}
        accessibilityHint={t("mobile.server.routines.chooseMonth")}
        accessibilityLiveRegion="polite"
        accessibilityActions={accessibilityActions}
        onAccessibilityAction={onAccessibilityAction}
        className="max-w-full self-start"
        style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
        onPress={onPress}
      >
        <View style={{ opacity: width > 0 ? 0 : 1 }}>
          <TitleText text={title} />
        </View>
        {width > 0
          ? NEIGHBORS.map((step) => {
              const month = addCalendarMonths(monthPage, step);
              return (
                <MovingTitle key={month} text={titleOf(month)} index={page + step} position={position} width={width} />
              );
            })
          : null}
      </Pressable>
    </Animated.View>
  );
}

const MovingTitle = memo(function MovingTitle({
  text,
  index,
  position,
  width,
}: {
  text: string;
  index: number;
  position: SharedValue<number>;
  width: number;
}) {
  const reducedMotion = useReducedMotion();
  const softens = isIOS && !reducedMotion;
  const style = useAnimatedStyle(() => {
    const offset = Math.min(1, Math.max(-1, index - position.get()));
    return { transform: [{ translateX: reducedMotion ? 0 : offset * width * PARALLAX * END_X }] };
  }, [index, position, reducedMotion, width]);
  const sharpStyle = useAnimatedStyle(() => {
    if (reducedMotion) return { opacity: Math.round(position.get()) === index ? 1 : 0 };
    const distance = Math.abs(index - position.get());
    const shown = interpolate(distance, [0, GONE_AT], [1, 0], Extrapolation.CLAMP);
    return { opacity: softens ? shown * interpolate(distance, SOFTENS, [1, 0], Extrapolation.CLAMP) : shown };
  }, [index, position, reducedMotion, softens]);
  const softStyle = useAnimatedStyle(() => {
    const distance = Math.abs(index - position.get());
    return {
      opacity:
        interpolate(distance, [0, GONE_AT], [1, 0], Extrapolation.CLAMP) *
        interpolate(distance, SOFTENS, [0, 1], Extrapolation.CLAMP),
    };
  }, [index, position]);
  return (
    <Animated.View
      pointerEvents="none"
      style={[{ position: "absolute", top: 0, start: 0, width: width - 2 * EDGE }, style]}
    >
      <Animated.View style={sharpStyle}>
        <TitleText text={text} />
      </Animated.View>
      {softens ? (
        <Animated.View style={[SOFT_FRAME, softStyle]}>
          <SoftTitle>
            <View style={{ flex: 1, padding: SOFT_PADDING }}>
              <TitleText text={text} />
            </View>
          </SoftTitle>
        </Animated.View>
      ) : null}
    </Animated.View>
  );
});

function TitleText({ text }: { text: string }) {
  const muted = String(useCSSVariable("--openbot-text-grouped-secondary"));
  return (
    <View className="flex-row items-center gap-1.5">
      <Typography.Heading
        className="shrink font-bold"
        numberOfLines={1}
        adjustsFontSizeToFit
        minimumFontScale={0.82}
        style={isAndroid ? typeScale.largeTitleAndroid : typeScale.largeTitle}
      >
        {text}
      </Typography.Heading>
      <ChevronsUpDown color={muted} size={20} />
    </View>
  );
}
