import { Stack } from "expo-router";
import { Typography } from "heroui-native";
import { useLayoutEffect, useMemo, useRef } from "react";
import { Pressable, View } from "react-native";
import { useCSSVariable } from "uniwind";
import { GlassCircle } from "@/shared/components/android-header-button";
import { useChromeGlass } from "@/shared/lib/chrome-glass";
import { isAndroid } from "@/shared/lib/platform";
import { useText } from "@/shared/lib/text";
import { Calendar, type OpenBotIcon, SlidersHorizontal } from "@/shared/ui/icons";

const ICON_RIPPLE = { borderless: true, radius: 20 } as const;

export function ScheduleHeaderActions({
  showsToday,
  filterCount,
  onToday,
  onFilter,
}: {
  showsToday: boolean;
  filterCount: number;
  onToday: () => void;
  onFilter: () => void;
}) {
  const { t } = useText();
  const accent = String(useCSSVariable("--openbot-accent"));
  const today = t("mobile.server.routines.today");
  const filter =
    filterCount > 0 ? t("mobile.server.routines.filterOn", { count: filterCount }) : t("mobile.server.routines.filter");
  const latest = useRef({ onToday, onFilter });
  useLayoutEffect(() => {
    latest.current = { onToday, onFilter };
  });
  const androidOptions = useMemo(
    () => ({
      headerRight: () => (
        <View className="flex-row items-center">
          {showsToday ? <AndroidAction icon={Calendar} label={today} onPress={() => latest.current.onToday()} /> : null}
          <AndroidAction
            icon={SlidersHorizontal}
            label={filter}
            count={filterCount}
            onPress={() => latest.current.onFilter()}
          />
        </View>
      ),
    }),
    [filter, filterCount, showsToday, today],
  );
  if (isAndroid) return <Stack.Screen options={androidOptions} />;
  return (
    <Stack.Toolbar placement="right">
      <Stack.Toolbar.Button icon="calendar" accessibilityLabel={today} hidden={!showsToday} onPress={onToday} />
      <Stack.Toolbar.Button
        icon="slider.horizontal.3"
        accessibilityLabel={filter}
        selected={filterCount > 0}
        tintColor={filterCount > 0 ? accent : undefined}
        onPress={onFilter}
      >
        {filterCount > 0 ? <Stack.Toolbar.Badge>{String(filterCount)}</Stack.Toolbar.Badge> : null}
      </Stack.Toolbar.Button>
    </Stack.Toolbar>
  );
}

function AndroidAction({
  icon: Icon,
  label,
  count = 0,
  onPress,
}: {
  icon: OpenBotIcon;
  label: string;
  count?: number;
  onPress: () => void;
}) {
  const [foreground, accent] = useCSSVariable(["--openbot-text-primary", "--openbot-accent-text"]).map(String);
  const glass = useChromeGlass({ shadow: false });
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected: count > 0 }}
      android_ripple={ICON_RIPPLE}
      className="size-12 items-center justify-center rounded-full"
      onPress={onPress}
    >
      <GlassCircle glass={glass}>
        <Icon color={count > 0 ? accent : foreground} size={22} />
      </GlassCircle>
      {count > 0 ? (
        <View className="absolute top-1.5 right-1 h-4 min-w-4 items-center justify-center rounded-full bg-accent px-1">
          <Typography
            className="text-[11px] text-accent-foreground leading-4"
            weight="semibold"
            allowFontScaling={false}
          >
            {count}
          </Typography>
        </View>
      ) : null}
    </Pressable>
  );
}
