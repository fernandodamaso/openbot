import type { LegendListRef } from "@legendapp/list/react-native";
import { type PropsWithChildren, type RefObject, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import Animated, {
  FadeIn,
  FadeOut,
  LinearTransition,
  ReduceMotion,
  type SharedValue,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import type { ChatListItem, ChatListRow } from "@/features/agents/model/chat-list-rows";
import { EASE_OUT, MOTION_MS } from "@/shared/lib/motion-values";

const TOGGLE_WINDOW_MS = 400;
const ROW_IN = FadeIn.duration(MOTION_MS.close).delay(40).easing(EASE_OUT).reduceMotion(ReduceMotion.System);
const ROW_OUT = FadeOut.duration(MOTION_MS.fast).easing(EASE_OUT).reduceMotion(ReduceMotion.System);
const NO_KEYS: ReadonlySet<string> = new Set();

const LIST_REFLOW = LinearTransition.duration(MOTION_MS.move).easing(EASE_OUT).reduceMotion(ReduceMotion.System);
const SPACE_CLOSE = { duration: MOTION_MS.move, easing: EASE_OUT, reduceMotion: ReduceMotion.System };
const LIST_STILL = LinearTransition.duration(0);

export function listLayoutMotion(revealed: boolean, reducedMotion: boolean) {
  return revealed && !reducedMotion ? LIST_REFLOW : LIST_STILL;
}

let toggledAt = Number.NEGATIVE_INFINITY;

export function markSectionToggle(): void {
  toggledAt = performance.now();
}

export function useShownRows<Item extends ChatListItem>(
  rows: readonly ChatListRow<Item>[],
): readonly ChatListRow<Item>[] {
  const previous = useRef(rows);
  const [departed, setDeparted] = useState(rows);
  const shown = useMemo(() => {
    const leaving = departed === rows ? NO_KEYS : new Set(previous.current.map((row) => row.key));
    const next = rows.filter((row) => !row.hidden || leaving.has(row.key));
    return next.length === rows.length ? rows : next;
  }, [rows, departed]);
  useLayoutEffect(() => {
    previous.current = shown;
    if (shown.some((row) => row.hidden)) setDeparted(rows);
  }, [rows, shown]);
  return shown;
}

export function SectionRow({
  hidden,
  reducedMotion,
  children,
}: PropsWithChildren<{ hidden: boolean; reducedMotion: boolean }>) {
  const [entering] = useState(() => performance.now() - toggledAt < TOGGLE_WINDOW_MS);
  return (
    <Animated.View
      collapsable={false}
      needsOffscreenAlphaCompositing
      entering={entering && !reducedMotion ? ROW_IN : undefined}
      exiting={hidden && !reducedMotion ? ROW_OUT : undefined}
      pointerEvents={hidden ? "none" : "auto"}
    >
      {children}
    </Animated.View>
  );
}

interface ScrollBounds {
  offset: number;
  end: number;
  rest: number;
}

interface ScrollSpace {
  id: number;
  height: number;
}

export function useSectionScrollSpace({
  shownRows,
  listRef,
  rowSize,
  readScroll,
  reducedMotion,
}: {
  shownRows: readonly ChatListRow[];
  listRef: RefObject<LegendListRef | null>;
  rowSize: number;
  readScroll: () => ScrollBounds;
  reducedMotion: boolean;
}) {
  const [space, setSpace] = useState<ScrollSpace | null>(null);
  const read = useRef(readScroll);
  read.current = readScroll;
  const closing = useRef<SharedValue<number> | null>(null);
  useLayoutEffect(() => {
    const leaving = shownRows.filter((row) => row.hidden);
    if (leaving.length === 0 || reducedMotion) return;
    const sizes = listRef.current?.getState().sizes;
    const removed = leaving.reduce((total, row) => total + (sizes?.get(row.key) ?? rowSize), 0);
    const { offset, end, rest } = read.current();
    const remaining = closing.current?.get() ?? 0;
    const height = Math.min(removed + remaining, offset - Math.max(rest, end - remaining - removed));
    if (height > 0) setSpace((current) => ({ id: (current?.id ?? 0) + 1, height }));
  }, [shownRows, listRef, rowSize, reducedMotion]);
  return space ? (
    <SectionScrollSpace key={space.id} height={space.height} closing={closing} onClosed={() => setSpace(null)} />
  ) : null;
}

function SectionScrollSpace({
  height,
  closing,
  onClosed,
}: {
  height: number;
  closing: RefObject<SharedValue<number> | null>;
  onClosed: () => void;
}) {
  const shown = useSharedValue(height);
  useLayoutEffect(() => {
    closing.current = shown;
    return () => {
      if (closing.current === shown) closing.current = null;
    };
  }, [closing, shown]);
  const closed = useRef(onClosed);
  useEffect(() => {
    const finish = () => closed.current();
    shown.set(
      withTiming(0, SPACE_CLOSE, (finished) => {
        if (finished) scheduleOnRN(finish);
      }),
    );
  }, [shown]);
  const style = useAnimatedStyle(() => ({ height: shown.get() }));
  return <Animated.View pointerEvents="none" style={style} />;
}
