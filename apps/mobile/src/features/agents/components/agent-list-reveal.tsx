import { useNavigation } from "expo-router";
import { type PropsWithChildren, useCallback, useLayoutEffect, useMemo, useState } from "react";
import type { StyleProp, ViewStyle } from "react-native";
import Animated, {
  cancelAnimation,
  ReduceMotion,
  type SharedValue,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import { useReducedMotion } from "@/shared/lib/motion";
import { EASE_OUT } from "@/shared/lib/motion-values";

const FADE = { duration: 150, easing: EASE_OUT, reduceMotion: ReduceMotion.Never } as const;
const SETTLE_GRACE = 1000;

export interface AgentListRevealState {
  opacity: SharedValue<number>;
  finished: boolean;
  reducedMotion: boolean;
  onLayout: () => void;
}

export function useAgentListReveal(ready: boolean, scope: string): AgentListRevealState {
  const opacity = useSharedValue(0);
  const reducedMotion = useReducedMotion();
  const [finishedScope, setFinishedScope] = useState<string | null>(null);
  const switched = ready && finishedScope !== null && finishedScope !== scope;
  if (switched) setFinishedScope(scope);
  const finished = switched || finishedScope === scope;
  const [laidOutScope, setLaidOutScope] = useState<string | null>(null);
  const onLayout = useCallback(() => {
    if (!finished) setLaidOutScope(scope);
  }, [finished, scope]);
  const navigation = useNavigation();

  useLayoutEffect(() => {
    if (!ready) {
      opacity.set(0);
      setFinishedScope(null);
      setLaidOutScope(null);
      return;
    }
    if (finished) return;
    opacity.set(0);
    if (!navigation.isFocused()) {
      setFinishedScope(scope);
      return;
    }
    let active = true;
    const finish = () => {
      if (active) setFinishedScope(scope);
    };
    const settleTimer = setTimeout(finish, FADE.duration + SETTLE_GRACE);
    if (laidOutScope === scope) {
      opacity.set(
        withTiming(1, FADE, (done) => {
          if (done) scheduleOnRN(finish);
        }),
      );
    }
    return () => {
      active = false;
      clearTimeout(settleTimer);
      cancelAnimation(opacity);
    };
  }, [finished, laidOutScope, navigation, opacity, ready, scope]);

  return useMemo(() => ({ opacity, finished, reducedMotion, onLayout }), [opacity, finished, reducedMotion, onLayout]);
}

export function AgentListRowReveal({
  children,
  reveal,
  skip = false,
  style,
}: PropsWithChildren<{ reveal: AgentListRevealState; skip?: boolean; style?: StyleProp<ViewStyle> }>) {
  const { opacity, finished } = reveal;
  const contentStyle = useAnimatedStyle(() => ({ opacity: finished || skip ? 1 : opacity.get() }));
  return <Animated.View style={[style, contentStyle]}>{children}</Animated.View>;
}
