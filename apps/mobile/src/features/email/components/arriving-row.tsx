import { type PropsWithChildren, useEffect, useState } from "react";
import type { ViewStyle } from "react-native";
import Animated, { type AnimatedStyle, FadeIn } from "react-native-reanimated";

const ROW_ENTERING = FadeIn.duration(260);

export function ArrivingRow({
  itemKey,
  arrived,
  entered,
  style,
  children,
}: PropsWithChildren<{
  itemKey: string;
  arrived: boolean;
  entered: Set<string>;
  style: AnimatedStyle<ViewStyle> | undefined;
}>) {
  const [entering] = useState(() => arrived && !entered.has(itemKey));
  useEffect(() => {
    if (arrived) entered.add(itemKey);
  }, [arrived, entered, itemKey]);
  return (
    <Animated.View entering={entering ? ROW_ENTERING : undefined} style={style}>
      {children}
    </Animated.View>
  );
}
