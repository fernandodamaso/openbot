import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useWindowDimensions } from "react-native";
import {
  GestureStateManager,
  type PanGesture,
  type PanGestureConfig,
  usePanGesture,
  useSimultaneousGestures,
} from "react-native-gesture-handler";
import type { SwipeableMethods } from "react-native-gesture-handler/ReanimatedSwipeable";
import { ReduceMotion, useAnimatedStyle, useSharedValue, withSpring, withTiming } from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import { haptics } from "@/shared/lib/haptics";
import { useReducedMotion } from "@/shared/lib/motion";
import { EASE_OUT, MOTION_MS, PANEL_SPRING } from "@/shared/lib/motion-values";
import { isAndroid } from "@/shared/lib/platform";
import { END_X } from "@/shared/lib/text-direction";

export const SWIPE_ACTION_WIDTH = 88;
const COMMIT_EXTRA = 56;
const DISARM_MARGIN = 16;
const TOUCHED_DISTANCE = 4;
const LEAVE = { duration: MOTION_MS.fast, easing: EASE_OUT, reduceMotion: ReduceMotion.System };
const RETURN = { ...PANEL_SPRING, reduceMotion: ReduceMotion.System };
const RETURN_DELAY_MS = 500;

function thresholdFeedback() {
  void haptics.impact("light");
}

export function useRowSwipe(
  openingGesture: PanGesture,
  revealDistance: number,
  onCommit: ((withHaptic: boolean) => void) | undefined,
  blocked: boolean,
  leaves: boolean,
  dragGesture?: PanGesture,
) {
  const { width: leaveDistance } = useWindowDimensions();
  const reducedMotion = useReducedMotion();
  const commitDistance = revealDistance + COMMIT_EXTRA;
  const canCommit = onCommit !== undefined;
  const swipeable = useRef<SwipeableMethods>(null);
  const restOffset = useSharedValue(0);
  const leaveOffset = useSharedValue(0);
  const mounted = useRef(true);
  const returnTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const origin = useSharedValue({ x: 0, y: 0 });
  const start = useSharedValue(0);
  const active = useSharedValue(false);
  const armed = useSharedValue(false);
  const feedbackPlayed = useSharedValue(false);
  const committing = useSharedValue(false);
  const [revealed, setRevealed] = useState(false);
  const [pending, setPending] = useState(false);
  const [touched, setTouched] = useState(false);
  const touchedOnUI = useSharedValue(false);

  const close = useCallback(() => swipeable.current?.close(), []);
  const restore = useCallback(() => {
    if (restOffset.get() >= 0) swipeable.current?.close();
    else if (END_X === 1) swipeable.current?.openRight();
    else swipeable.current?.openLeft();
  }, [restOffset]);

  const latestCommit = useRef(onCommit);
  latestCommit.current = onCommit;
  const commit = useCallback(
    (withHaptic = true) => {
      if (committing.get()) return;
      committing.set(true);
      setPending(true);
      if (blocked) {
        void haptics.notification("warning");
        swipeable.current?.close();
        return;
      }
      const runCommit = latestCommit.current;
      if (!leaves || reducedMotion) {
        swipeable.current?.close();
        runCommit?.(withHaptic);
        return;
      }
      const finishLeaving = () => {
        runCommit?.(withHaptic);
        if (!mounted.current) return;
        returnTimer.current = setTimeout(() => {
          leaveOffset.set(withSpring(0, RETURN));
          swipeable.current?.close();
        }, RETURN_DELAY_MS);
      };
      leaveOffset.set(
        withTiming(-leaveDistance * END_X, LEAVE, () => {
          scheduleOnRN(finishLeaving);
        }),
      );
    },
    [committing, blocked, leaves, reducedMotion, leaveDistance, leaveOffset],
  );
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      if (returnTimer.current) clearTimeout(returnTimer.current);
    };
  }, []);
  const leaveStyle = useAnimatedStyle(() => ({ transform: [{ translateX: leaveOffset.get() }] }));

  const onWillOpen = () => {
    restOffset.set(-revealDistance);
    setRevealed(true);
  };
  const onWillClose = () => {
    restOffset.set(0);
    setRevealed(false);
  };
  const onClose = () => {
    committing.set(false);
    setPending(false);
  };

  const config = useMemo<PanGestureConfig>(
    () => ({
      manualActivation: true,
      block: openingGesture,
      requireToFail: dragGesture,
      onTouchesDown: (event) => {
        "worklet";
        if (active.get()) return;
        const touch = event.allTouches[0];
        if (!touch || event.numberOfTouches > 2 || committing.get()) {
          GestureStateManager.fail(event.handlerTag);
          return;
        }
        origin.set({ x: touch.absoluteX, y: touch.absoluteY });
      },
      onTouchesMove: (event) => {
        "worklet";
        if (active.get()) return;
        const touch = event.allTouches[0];
        if (!touch || event.numberOfTouches > 2) {
          GestureStateManager.fail(event.handlerTag);
          return;
        }
        const dx = (touch.absoluteX - origin.get().x) * END_X;
        const dy = touch.absoluteY - origin.get().y;
        if (!touchedOnUI.get() && dx < -TOUCHED_DISTANCE && -dx > Math.abs(dy)) {
          touchedOnUI.set(true);
          scheduleOnRN(setTouched, true);
        }
        if (Math.abs(dy) > 10) GestureStateManager.fail(event.handlerTag);
        else if (dx < -10 || (restOffset.get() < 0 && dx > 10)) GestureStateManager.activate(event.handlerTag);
        else if (dx > 10) GestureStateManager.fail(event.handlerTag);
      },
      onActivate: () => {
        "worklet";
        active.set(true);
        start.set(restOffset.get());
        armed.set(false);
        feedbackPlayed.set(false);
      },
      onUpdate: (event) => {
        "worklet";
        if (!canCommit) return;
        const distance = Math.max(0, -(start.get() + event.translationX * END_X));
        if (distance >= commitDistance && !armed.get()) {
          armed.set(true);
          if (!blocked && !feedbackPlayed.get()) {
            feedbackPlayed.set(true);
            scheduleOnRN(thresholdFeedback);
          }
        } else if (distance < commitDistance - DISARM_MARGIN) armed.set(false);
      },
      onDeactivate: (event) => {
        "worklet";
        if (!event.canceled && armed.get()) scheduleOnRN(commit, false);
      },
      onFinalize: (event) => {
        "worklet";
        if (!active.get()) return;
        active.set(false);
        armed.set(false);
        if (event.canceled && !committing.get()) scheduleOnRN(restore);
      },
    }),
    [
      active,
      armed,
      committing,
      dragGesture,
      feedbackPlayed,
      openingGesture,
      origin,
      canCommit,
      commit,
      commitDistance,
      blocked,
      restOffset,
      restore,
      start,
      touchedOnUI,
    ],
  );
  const gesture = usePanGesture(config);

  const guardOrigin = useSharedValue({ x: 0, y: 0 });
  const guardVertical = useSharedValue(false);
  const guardConfig = useMemo<PanGestureConfig>(
    () => ({
      manualActivation: true,
      onTouchesDown: (event) => {
        "worklet";
        const touch = event.allTouches[0];
        if (!touch || event.numberOfTouches > 1) return;
        guardOrigin.set({ x: touch.absoluteX, y: touch.absoluteY });
        guardVertical.set(false);
      },
      onTouchesMove: (event) => {
        "worklet";
        const touch = event.allTouches[0];
        if (!touch || guardVertical.get()) return;
        const dx = Math.abs(touch.absoluteX - guardOrigin.get().x);
        const dy = Math.abs(touch.absoluteY - guardOrigin.get().y);
        if (dx > 10 && dx > dy) GestureStateManager.fail(event.handlerTag);
        else if (dy > 10) guardVertical.set(true);
      },
      onTouchesUp: (event) => {
        "worklet";
        if (event.numberOfTouches === 0 && guardVertical.get()) GestureStateManager.deactivate(event.handlerTag);
      },
    }),
    [guardOrigin, guardVertical],
  );
  const scrollGuard = usePanGesture(guardConfig);
  const guardedGesture = useSimultaneousGestures(gesture, scrollGuard);
  const swipeRequires = useMemo(
    () => [openingGesture, ...(isAndroid ? [scrollGuard] : []), ...(dragGesture ? [dragGesture] : [])],
    [openingGesture, scrollGuard, dragGesture],
  );

  return {
    close,
    gesture,
    leaveStyle,
    detectorGesture: isAndroid ? guardedGesture : gesture,
    swipeRequires,
    onClose,
    onWillClose,
    onWillOpen,
    commit,
    commitDistance,
    pending,
    revealed,
    swipeable,
    touched,
  };
}
