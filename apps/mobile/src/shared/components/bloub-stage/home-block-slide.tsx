import { useEffect, useState } from "react";
import type { ViewStyle } from "react-native";
import Animated, {
  type SharedValue,
  useAnimatedReaction,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import type { LargeTitleScroll } from "@/shared/components/large-title";
import { useReducedMotion } from "@/shared/lib/motion";
import { BLOUB_MOVE, bloubGradient, type useBloubColors } from "./bloub-look";

export const HOME_BLOCK_TOP_GAP = 2;
export const HOME_BLOCK_BOTTOM_PADDING = 20;
const BLOCK_RADIUS = 28;
const LIST_GAP = 12;
const HIDDEN_MARGIN = 20;

export function homeBlockShell(colors: ReturnType<typeof useBloubColors>, headerHeight: number): ViewStyle {
  return {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    paddingTop: headerHeight + HOME_BLOCK_TOP_GAP,
    paddingBottom: HOME_BLOCK_BOTTOM_PADDING,
    borderBottomLeftRadius: BLOCK_RADIUS,
    borderBottomRightRadius: BLOCK_RADIUS,
    borderCurve: "continuous",
    overflow: "hidden",
    backgroundColor: colors.body,
    experimental_backgroundImage: bloubGradient(colors.light, colors.body),
  };
}

export function HomeBlockSpacer({ pushDown }: { pushDown: SharedValue<number> }) {
  const style = useAnimatedStyle(() => ({ height: pushDown.get() }));
  return <Animated.View style={style} />;
}

export function useHomeBlockSlide({
  contentId,
  shown,
  hidden,
  measured,
  height,
  scroll,
  pushDown,
  setMoving,
  clear,
}: {
  contentId: string | null;
  shown: boolean;
  hidden: boolean;
  measured: boolean;
  height: SharedValue<number>;
  scroll: LargeTitleScroll;
  pushDown: SharedValue<number>;
  setMoving: (moving: boolean) => void;
  clear: () => void;
}) {
  const reduced = useReducedMotion();
  const [underStatusBar, setUnderStatusBar] = useState(false);
  const drop = useSharedValue(0);
  const { scrolled, barTop, headerHeight } = scroll;

  useAnimatedReaction(
    () => {
      const total = height.get();
      const bottom = total - (1 - drop.get()) * (total + HIDDEN_MARGIN) - Math.max(0, scrolled.get());
      return measured && bottom > barTop;
    },
    (next, previous) => {
      if (next !== previous) scheduleOnRN(setUnderStatusBar, next);
    },
  );
  useAnimatedReaction(
    () => (measured ? drop.get() * Math.max(0, height.get() - headerHeight + LIST_GAP) : 0),
    (next) => pushDown.set(next),
  );
  useEffect(() => () => pushDown.set(0), [pushDown]);

  useEffect(() => {
    if (contentId === null || !measured) return;
    if (reduced) {
      drop.set(shown ? 1 : 0);
      if (!shown) clear();
      return;
    }
    setMoving(true);
    drop.set(
      withTiming(shown ? 1 : 0, BLOUB_MOVE, (finished) => {
        if (!finished) return;
        if (shown) scheduleOnRN(setMoving, false);
        else scheduleOnRN(clear);
      }),
    );
  }, [clear, contentId, drop, measured, reduced, setMoving, shown]);

  const style = useAnimatedStyle(() => ({
    opacity: measured && !hidden ? 1 : 0,
    transform: [{ translateY: -(1 - drop.get()) * (height.get() + HIDDEN_MARGIN) - Math.max(0, scrolled.get()) }],
  }));
  return { style, underStatusBar: underStatusBar && !hidden };
}
