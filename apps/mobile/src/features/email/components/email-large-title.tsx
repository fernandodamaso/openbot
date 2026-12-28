import { Typography } from "heroui-native";
import { useThemeColor } from "heroui-native/hooks";
import type { ReactNode } from "react";
import { Pressable, View } from "react-native";
import Animated from "react-native-reanimated";
import { type LargeTitleScroll, TITLE_BOTTOM_PADDING, useLargeTitleStyle } from "@/shared/components/large-title";
import { haptics } from "@/shared/lib/haptics";
import { isAndroid } from "@/shared/lib/platform";
import { useText } from "@/shared/lib/text";
import { typeScale } from "@/shared/lib/type-scale";
import { ChevronDown } from "@/shared/ui/icons";

export function EmailPlaceTitle({
  scroll,
  title,
  caption,
  accessibilityLabel,
  onPress,
  onRefresh,
}: {
  scroll: LargeTitleScroll;
  title: string;
  caption?: ReactNode;
  accessibilityLabel: string;
  onPress?: () => void;
  onRefresh?: () => void;
}) {
  const { t } = useText();
  const accent = String(useThemeColor("accent"));
  const titleStyle = useLargeTitleStyle(scroll);
  const heading = (
    <View className="min-w-0 flex-row items-center gap-1.5">
      <Typography.Heading
        className="shrink font-bold"
        numberOfLines={1}
        adjustsFontSizeToFit
        minimumFontScale={0.82}
        style={isAndroid ? typeScale.largeTitleAndroid : typeScale.largeTitle}
      >
        {title}
      </Typography.Heading>
      {onPress ? <ChevronDown size={22} color={accent} /> : null}
    </View>
  );
  return (
    <View
      className={isAndroid ? "px-5 pt-2" : "px-5"}
      style={{ paddingBottom: TITLE_BOTTOM_PADDING }}
      onLayout={(event) => scroll.titleHeight.set(event.nativeEvent.layout.height)}
    >
      {caption}
      <Animated.View style={[{ transformOrigin: "left center" }, titleStyle]}>
        {onPress ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={accessibilityLabel}
            accessibilityActions={
              onRefresh ? [{ name: "refresh", label: t("mobile.email.status.refresh") }] : undefined
            }
            onAccessibilityAction={(event) => {
              if (event.nativeEvent.actionName === "refresh") onRefresh?.();
            }}
            className="self-start"
            style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
            onPress={() => {
              void haptics.selection();
              onPress();
            }}
          >
            {heading}
          </Pressable>
        ) : (
          <View accessible accessibilityRole="header" accessibilityLabel={accessibilityLabel}>
            {heading}
          </View>
        )}
      </Animated.View>
    </View>
  );
}

export function EmailThreadHeading({
  scroll,
  title,
  children,
}: {
  scroll: LargeTitleScroll;
  title: string;
  children?: ReactNode;
}) {
  const titleStyle = useLargeTitleStyle(scroll);
  return (
    <View
      className={isAndroid ? "gap-2 px-5 pt-2" : "gap-2 px-5"}
      style={{ paddingBottom: TITLE_BOTTOM_PADDING }}
      onLayout={(event) => scroll.titleHeight.set(event.nativeEvent.layout.height)}
    >
      <Animated.View style={titleStyle}>
        <Typography.Heading accessibilityRole="header" className="font-bold" selectable style={typeScale.taskHeading}>
          {title}
        </Typography.Heading>
      </Animated.View>
      {children}
    </View>
  );
}
