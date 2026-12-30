import { type PropsWithChildren, type ReactNode, useEffect, useMemo, useRef } from "react";
import { Pressable, View, type ViewInstance } from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Animated, { useAnimatedStyle, useSharedValue, withSpring, withTiming } from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import { DrawerEdgeBlur } from "@/features/servers/components/drawer-edge-blur";
import type { ScheduleRange } from "@/features/servers/model/schedule-view";
import { AndroidBlurTarget } from "@/shared/components/android-header-blur";
import { useReducedMotion } from "@/shared/lib/motion";
import { EASE_OUT, MOTION_MS, PANEL_SPRING } from "@/shared/lib/motion-values";

export const SCHEDULE_HANDLE_HEIGHT = 28;
const FLICK_VELOCITY = 400;
const LAYER = { position: "absolute", top: 0, left: 0, right: 0 } as const;

export function ScheduleFold({
  range,
  weeks,
  shownWeek,
  cellHeight,
  month,
  week,
  handleLabel,
  onRangeChange,
  children,
}: PropsWithChildren<{
  range: ScheduleRange;
  weeks: number;
  shownWeek: number;
  cellHeight: number;
  month: ReactNode;
  week: ReactNode;
  handleLabel: string;
  onRangeChange: (range: ScheduleRange) => void;
}>) {
  const reducedMotion = useReducedMotion();
  const blurTarget = useRef<ViewInstance>(null);
  const travel = (weeks - 1) * cellHeight;
  const open = useSharedValue(range === "month" ? 1 : 0);
  const target = useSharedValue(range === "month" ? 1 : 0);
  const distance = useSharedValue(travel);
  const dragStart = useSharedValue(0);

  useEffect(() => {
    distance.set(reducedMotion ? travel : withTiming(travel, { duration: MOTION_MS.move, easing: EASE_OUT }));
  }, [distance, reducedMotion, travel]);
  useEffect(() => {
    const next = range === "month" ? 1 : 0;
    if (target.get() === next) return;
    target.set(next);
    open.set(reducedMotion ? next : withSpring(next, PANEL_SPRING));
  }, [open, range, reducedMotion, target]);

  const pan = useMemo(
    () =>
      Gesture.Pan()
        .activeOffsetY([-6, 6])
        .hitSlop({ top: 8, bottom: 8 })
        .onStart(() => {
          "worklet";
          dragStart.set(open.get());
        })
        .onUpdate(({ translationY }) => {
          "worklet";
          open.set(Math.min(1, Math.max(0, dragStart.get() + translationY / distance.get())));
        })
        .onEnd(({ velocityY }) => {
          "worklet";
          const flicked = Math.abs(velocityY) > FLICK_VELOCITY;
          const next = (flicked ? velocityY > 0 : open.get() > 0.5) ? 1 : 0;
          target.set(next);
          open.set(reducedMotion ? next : withSpring(next, { ...PANEL_SPRING, velocity: velocityY / distance.get() }));
          scheduleOnRN(onRangeChange, next === 1 ? "month" : "week");
        }),
    [distance, dragStart, onRangeChange, open, reducedMotion, target],
  );

  const monthStyle = useAnimatedStyle(
    () => ({ transform: [{ translateY: (open.get() - 1) * shownWeek * cellHeight }] }),
    [cellHeight, shownWeek],
  );
  const weekStyle = useAnimatedStyle(() => ({ opacity: open.get() < 0.001 ? 1 : 0 }));
  const panelStyle = useAnimatedStyle(() => ({ transform: [{ translateY: open.get() * distance.get() }] }));
  const monthShown = range === "month";

  return (
    <View className="flex-1 overflow-hidden">
      <Animated.View
        style={[LAYER, { height: weeks * cellHeight }, monthStyle]}
        pointerEvents={monthShown ? "auto" : "none"}
        accessibilityElementsHidden={!monthShown}
        importantForAccessibility={monthShown ? "auto" : "no-hide-descendants"}
      >
        {month}
      </Animated.View>
      <Animated.View
        className="bg-sheet"
        style={[LAYER, { height: cellHeight }, weekStyle]}
        pointerEvents={monthShown ? "none" : "auto"}
        accessibilityElementsHidden={monthShown}
        importantForAccessibility={monthShown ? "no-hide-descendants" : "auto"}
      >
        {week}
      </Animated.View>
      <Animated.View
        className="bg-sheet"
        style={[{ position: "absolute", top: cellHeight, bottom: 0, left: 0, right: 0 }, panelStyle]}
      >
        <AndroidBlurTarget target={blurTarget} surface="sheet">
          {children}
        </AndroidBlurTarget>
        <DrawerEdgeBlur
          edge="top"
          left={0}
          target={blurTarget}
          barHeight={SCHEDULE_HANDLE_HEIGHT}
          surface="sheet"
          solid
        />
        <GestureDetector gesture={pan}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={handleLabel}
            className="absolute top-0 right-0 left-0 z-20 items-center justify-center"
            style={{ height: SCHEDULE_HANDLE_HEIGHT }}
            onPress={() => onRangeChange(monthShown ? "week" : "month")}
          >
            <View className="h-1.5 w-9 rounded-full bg-grouped-border" />
          </Pressable>
        </GestureDetector>
      </Animated.View>
    </View>
  );
}
