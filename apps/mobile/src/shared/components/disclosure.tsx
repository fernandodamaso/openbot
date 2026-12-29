import { createContext, type PropsWithChildren, useContext, useEffect, useRef, useState } from "react";
import type { LayoutChangeEvent } from "react-native";
import { View } from "react-native";
import Animated, {
  Easing,
  interpolate,
  ReduceMotion,
  type SharedValue,
  useAnimatedReaction,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import { useReducedMotion } from "@/shared/lib/motion";
import { EASE_OUT, MOTION_MS } from "@/shared/lib/motion-values";

const OPEN = { duration: MOTION_MS.open, easing: EASE_OUT };
const CLOSE = { duration: MOTION_MS.close, easing: Easing.bezier(0.32, 0.08, 0.24, 1) };
const NATURAL_HEIGHT = -1;
const STAGGER_MS = 24;
const STAGGER_ITEMS = 8;
const CONTENT_CLIP = { overflow: "scroll", flexShrink: 0 } as const;

interface DisclosureProgress {
  shown: SharedValue<number>;
  opening: SharedValue<boolean>;
}

const DisclosureProgressContext = createContext<DisclosureProgress | null>(null);

function heightStyle(height: number) {
  "worklet";
  return { height: height < 0 ? ("auto" as const) : height };
}

export function DisclosurePanel({
  open,
  className,
  gap = 0,
  keepMounted = false,
  contentLagFrames = 0,
  children,
}: PropsWithChildren<{
  open: boolean;
  className?: string;
  gap?: number;
  keepMounted?: boolean;
  contentLagFrames?: number;
}>) {
  const reducedMotion = useReducedMotion();
  const reduceMotion = reducedMotion ? ReduceMotion.Always : ReduceMotion.System;
  const [mounted, setMounted] = useState(open);
  if (open && !mounted) setMounted(true);
  const height = useSharedValue(open ? NATURAL_HEIGHT : 0);
  const revealed = useSharedValue(open ? NATURAL_HEIGHT : 0);
  const shown = useSharedValue(open ? 1 : 0);
  const opening = useSharedValue(open);
  const [progress] = useState<DisclosureProgress>({ shown, opening });
  const contentHeight = useRef(0);
  const settledOpen = useRef(open);
  const latestOpen = useRef(open);
  latestOpen.current = open;
  const awaitsContent = useRef(false);

  const unfold = () => {
    awaitsContent.current = false;
    opening.set(true);
    shown.set(withTiming(1, { ...OPEN, reduceMotion }));
    height.set(
      withTiming(contentHeight.current, { ...OPEN, reduceMotion }, (finished) => {
        if (finished) height.set(NATURAL_HEIGHT);
      }),
    );
  };
  const release = () => {
    if (keepMounted || latestOpen.current) return;
    contentHeight.current = 0;
    setMounted(false);
  };
  const fold = () => {
    awaitsContent.current = false;
    opening.set(false);
    shown.set(withTiming(0, { ...CLOSE, reduceMotion }));
    if (contentHeight.current > 0) {
      const natural = contentHeight.current;
      height.modify((current) => {
        "worklet";
        return current < 0 ? natural : current;
      });
    }
    height.set(
      withTiming(0, { ...CLOSE, reduceMotion }, (finished) => {
        if (finished) scheduleOnRN(release);
      }),
    );
  };
  const act = useRef({ unfold, fold });
  act.current = { unfold, fold };
  useEffect(() => {
    if (settledOpen.current === open) return;
    settledOpen.current = open;
    if (open) {
      if (contentHeight.current > 0) act.current.unfold();
      else awaitsContent.current = true;
      return;
    }
    let started = false;
    const frame = requestAnimationFrame(() => {
      started = true;
      act.current.fold();
    });
    return () => {
      if (started) return;
      cancelAnimationFrame(frame);
      settledOpen.current = true;
    };
  }, [open]);

  useAnimatedReaction(
    () => height.get(),
    (next, previous) => {
      if (contentLagFrames === 0 || previous === null || next === previous) return;
      const follow = (frames: number) => {
        requestAnimationFrame(() => {
          if (frames > 1) follow(frames - 1);
          else revealed.set(next);
        });
      };
      follow(contentLagFrames);
    },
    [contentLagFrames],
  );
  const spaceStyle = useAnimatedStyle(() => ({
    ...heightStyle(height.get()),
    marginTop: gap === 0 ? 0 : gap * (shown.get() - 1),
  }));
  const revealStyle = useAnimatedStyle(() => heightStyle(contentLagFrames > 0 ? revealed.get() : height.get()));

  const onContentLayout = (event: LayoutChangeEvent) => {
    contentHeight.current = event.nativeEvent.layout.height;
    if (awaitsContent.current && contentHeight.current > 0) unfold();
  };

  if (!mounted && !keepMounted) return null;
  return (
    <Animated.View
      style={[{ alignSelf: "stretch" }, spaceStyle]}
      pointerEvents={open ? "auto" : "none"}
      accessibilityElementsHidden={!open}
      importantForAccessibility={open ? "auto" : "no-hide-descendants"}
    >
      <Animated.View style={[CONTENT_CLIP, revealStyle]}>
        {mounted ? (
          <View className={className} style={{ flexShrink: 0 }} onLayout={onContentLayout}>
            <DisclosureProgressContext value={progress}>{children}</DisclosureProgressContext>
          </View>
        ) : null}
      </Animated.View>
    </Animated.View>
  );
}

function DisclosureItemBody({
  index,
  progress,
  children,
}: PropsWithChildren<{ index: number; progress: DisclosureProgress }>) {
  const start = (Math.min(index, STAGGER_ITEMS) * STAGGER_MS) / OPEN.duration;
  const style = useAnimatedStyle(() => {
    const value = progress.shown.get();
    const shown = progress.opening.get() ? interpolate(value, [start, 1], [0, 1], "clamp") : value;
    return { opacity: shown, transform: [{ translateY: -4 * (1 - shown) }] };
  });
  return <Animated.View style={style}>{children}</Animated.View>;
}

export function DisclosureItem({ index = 0, children }: PropsWithChildren<{ index?: number }>) {
  const progress = useContext(DisclosureProgressContext);
  if (!progress) return children;
  return (
    <DisclosureItemBody index={index} progress={progress}>
      {children}
    </DisclosureItemBody>
  );
}

export function Disclosure({
  open,
  gap,
  className,
  children,
}: PropsWithChildren<{ open: boolean; gap?: number; className?: string }>) {
  const [kept, setKept] = useState(children);
  if (open && kept !== children) setKept(children);
  return (
    <DisclosurePanel open={open} gap={gap}>
      <DisclosureItem>
        <View className={className}>{open ? children : kept}</View>
      </DisclosureItem>
    </DisclosurePanel>
  );
}
