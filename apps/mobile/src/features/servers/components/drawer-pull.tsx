import { createContext, type PropsWithChildren, useContext, useState } from "react";
import { type StyleProp, StyleSheet, View, type ViewStyle } from "react-native";
import Animated, { makeMutable, type SharedValue, useAnimatedStyle } from "react-native-reanimated";
import { END_X } from "@/shared/lib/text-direction";

const LAG_STEP = 0.045;
const MAX_LAG = 0.4;

export interface DrawerPull {
  exit: SharedValue<number>;
  focus: SharedValue<number>;
  chosenServer: SharedValue<string | null>;
  distance: number;
}

export const DrawerPullContext = createContext<DrawerPull>({
  exit: makeMutable(0),
  focus: makeMutable(0),
  chosenServer: makeMutable<string | null>(null),
  distance: 0,
});

function pulledBy(exit: number, order: number, focus: number): number {
  "worklet";
  const lag = Math.min(MAX_LAG, Math.abs(order - focus) * LAG_STEP);
  return Math.min(1, Math.max(0, (exit - lag) / (1 - lag)));
}

function usePulledStyle(order: number) {
  const { exit, focus, distance } = useContext(DrawerPullContext);
  return useAnimatedStyle(() => ({
    transform: [{ translateX: pulledBy(exit.get(), order, focus.get()) * distance * END_X }],
  }));
}

export function DrawerPulled({
  order,
  style,
  children,
}: PropsWithChildren<{ order: number; style?: StyleProp<ViewStyle> }>) {
  const pulled = usePulledStyle(order);
  return <Animated.View style={[style, pulled]}>{children}</Animated.View>;
}

export function DrawerRowFill({ order, color }: { order: number; color: string }) {
  const pulled = usePulledStyle(order);
  return (
    <View pointerEvents="none" style={StyleSheet.absoluteFill}>
      <View className="absolute inset-0 rounded-2xl" style={{ backgroundColor: color }} />
      <Animated.View className="absolute inset-0 rounded-2xl" style={[{ backgroundColor: color }, pulled]} />
    </View>
  );
}

export function ServerRowFill({
  serverId,
  selected,
  order,
  color,
}: {
  serverId: string;
  selected: boolean;
  order: number;
  color: string;
}) {
  const { chosenServer } = useContext(DrawerPullContext);
  const shown = useAnimatedStyle(() => {
    const chosen = chosenServer.get();
    return { opacity: (chosen === null ? selected : chosen === serverId) ? 1 : 0 };
  });
  return (
    <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, shown]}>
      <DrawerRowFill order={order} color={color} />
    </Animated.View>
  );
}

export function DrawerStretched({
  order,
  className,
  children,
}: PropsWithChildren<{ order: number; className?: string }>) {
  const { exit, focus, distance } = useContext(DrawerPullContext);
  const [width, setWidth] = useState(0);
  const stretched = useAnimatedStyle(() => ({
    transform: [{ scaleX: width > 0 ? 1 + (pulledBy(exit.get(), order, focus.get()) * distance) / width : 1 }],
  }));
  return (
    <Animated.View
      accessibilityElementsHidden={children === undefined}
      className={className}
      style={[{ transformOrigin: END_X === 1 ? "left center" : "right center" }, stretched]}
      onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
    >
      {children}
    </Animated.View>
  );
}
