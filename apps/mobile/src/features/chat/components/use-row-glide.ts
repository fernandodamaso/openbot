import type { LegendListRef } from "@legendapp/list/react-native";
import { type RefObject, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ScrollViewInstance } from "react-native";
import {
  cancelAnimation,
  Easing,
  ReduceMotion,
  scrollTo,
  useAnimatedReaction,
  useAnimatedRef,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";

const TRAVEL_SCREENS = 2;
const UNCUT_SCREENS = 3;
const SHORTEST_GLIDE_MS = 320;
const LONGEST_GLIDE_MS = 460;
const LEAVE_AND_ARRIVE = Easing.inOut(Easing.cubic);
const ARRIVE = Easing.out(Easing.cubic);
const ROWS_ABOVE = 2;
const DRAW_FRAMES = 30;
const CALM_FRAMES = { tap: 2, load: 5 } as const;
const READY_FRAMES_PER_CALM = 3;
const CALM_FRAME_SHARE = 1.5;
const DRAW_ROUNDS = 3;

type ListState = ReturnType<LegendListRef["getState"]>;

interface Glide {
  start: number;
  end: number;
  travel: number;
}

const nextFrame = () => new Promise<number>((resolve) => requestAnimationFrame(resolve));

async function waitForRows(ready: () => boolean, wanted: () => boolean, calm: number): Promise<void> {
  let calmFrames = 0;
  let readyFrames = 0;
  let shortest = Number.POSITIVE_INFINITY;
  let before = await nextFrame();
  for (let frame = 0; frame < DRAW_FRAMES && wanted(); frame += 1) {
    const now = await nextFrame();
    const gap = now - before;
    before = now;
    shortest = Math.min(shortest, gap);
    if (!ready()) continue;
    readyFrames += 1;
    calmFrames = gap <= shortest * CALM_FRAME_SHARE ? calmFrames + 1 : 0;
    if (calmFrames >= calm || readyFrames >= calm * READY_FRAMES_PER_CALM) return;
  }
}

function rowHeight(state: ListState, index: number): number {
  return state.sizeAtIndex(index) ?? (state.positionAtIndex(index + 1) ?? 0) - (state.positionAtIndex(index) ?? 0);
}

function lastRowOnTheWay(state: ListState, index: number, space: number): number {
  let last = index;
  let height = 0;
  while (last < state.end && height < space) {
    height += Math.max(0, rowHeight(state, last));
    last += 1;
  }
  return last;
}

function rowsDrawn(state: ListState, first: number, last: number): boolean {
  for (let index = first; index <= last; index += 1) {
    if (state.sizeAtIndex(index) === undefined || !state.elementAtIndex(index)) return false;
  }
  return true;
}

function offsetOfRow(state: ListState, rowId: string, topInset: number): number | null {
  const position = state.positionByKey(rowId);
  return position === undefined ? null : Math.max(0, position + state.startOffset - topInset);
}

export function useRowGlide(listRef: RefObject<LegendListRef | null>) {
  const scrollViewRef = useAnimatedRef<ScrollViewInstance>();
  const attachScrollView = useCallback(
    (view: ScrollViewInstance | null) => {
      scrollViewRef(view);
    },
    [scrollViewRef],
  );
  const [rowIds, setRowIds] = useState<string[] | null>(null);
  const run = useRef(0);
  const settle = useRef<((finished: boolean) => void) | null>(null);
  const glide = useSharedValue<Glide | null>(null);
  const progress = useSharedValue(0);

  useAnimatedReaction(
    () => progress.get(),
    (now, before) => {
      const current = glide.get();
      if (!current || before === null || now === before) return;
      const arrives = now >= 0.5 || current.start - current.end <= current.travel;
      const offset = arrives ? current.end + current.travel * (1 - now) : current.start - current.travel * now;
      scrollTo(scrollViewRef, 0, offset, false);
    },
  );

  const finish = useCallback((finished: boolean) => {
    settle.current?.(finished);
    settle.current = null;
  }, []);
  const cancelGlide = useCallback((): boolean => {
    const moving = settle.current !== null;
    run.current += 1;
    cancelAnimation(progress);
    glide.set(null);
    finish(false);
    listRef.current?.setScrollProcessingEnabled(true);
    setRowIds(null);
    return moving;
  }, [finish, glide, listRef, progress]);
  useEffect(
    () => () => {
      cancelGlide();
    },
    [cancelGlide],
  );

  const drawRows = useCallback(
    async (list: LegendListRef, rowId: string, space: number, wanted: () => boolean, calm: number): Promise<void> => {
      for (let round = 0; round < DRAW_ROUNDS; round += 1) {
        const state = list.getState();
        const index = state.indexByKey(rowId);
        if (index === undefined) return;
        const first = Math.max(0, index - ROWS_ABOVE);
        const last = lastRowOnTheWay(state, index, space);
        if (round > 0 && rowsDrawn(state, first, last)) return;
        setRowIds(state.data.slice(first, last + 1).map((row: { id: string }) => row.id));
        await waitForRows(() => rowsDrawn(list.getState(), first, last), wanted, calm);
        if (!wanted()) return;
      }
    },
    [],
  );

  const glideUpTo = useCallback(
    async (rowId: string, topInset: number, after: keyof typeof CALM_FRAMES, arrivesOnly = false): Promise<boolean> => {
      cancelGlide();
      const list = listRef.current;
      if (!list) return false;
      const current = run.current;
      const wanted = () => run.current === current && listRef.current === list;
      const screen = list.getState().scrollLength;
      await drawRows(list, rowId, screen * TRAVEL_SCREENS, wanted, CALM_FRAMES[after]);
      if (!wanted()) return false;
      const state = list.getState();
      const end = offsetOfRow(state, rowId, topInset);
      if (end === null) return false;
      list.cancelScroll();
      const start = state.scroll;
      const distance = Math.max(0, start - end);
      const travel = distance <= screen * UNCUT_SCREENS ? distance : screen * TRAVEL_SCREENS;
      const share = travel / (screen * TRAVEL_SCREENS);
      const finished = await new Promise<boolean>((resolve) => {
        settle.current = resolve;
        list.setScrollProcessingEnabled(false);
        glide.set({ start, end, travel });
        progress.set(0);
        progress.set(
          withTiming(
            1,
            {
              duration: SHORTEST_GLIDE_MS + (LONGEST_GLIDE_MS - SHORTEST_GLIDE_MS) * share,
              easing: arrivesOnly ? ARRIVE : LEAVE_AND_ARRIVE,
              reduceMotion: ReduceMotion.System,
            },
            (done) => {
              scheduleOnRN(finish, done === true);
            },
          ),
        );
      });
      if (!wanted()) return false;
      glide.set(null);
      list.setScrollProcessingEnabled(true);
      const settled = offsetOfRow(list.getState(), rowId, topInset);
      if (settled !== null) await list.scrollToOffset({ offset: settled, animated: false });
      setRowIds(null);
      return finished;
    },
    [cancelGlide, drawRows, finish, glide, listRef, progress],
  );

  const keptRows = useMemo(() => (rowIds ? { keys: rowIds } : undefined), [rowIds]);
  return { attachScrollView, keptRows, glideUpTo, cancelGlide };
}
