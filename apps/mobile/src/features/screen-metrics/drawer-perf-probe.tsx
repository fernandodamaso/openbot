import { useEffect } from "react";
import { type SharedValue, useFrameCallback, useSharedValue } from "react-native-reanimated";
import { forgetRoutineReads } from "@/features/workspace/model/routine-read-cache";
import { queryClient } from "@/shared/lib/query-client";
import { routinesPerfProbe } from "./routines-perf-probe";
import { afterFrames, type ControlHandler, type FrameWindow, watchFrames, workloadProbe } from "./workload-probe";

const FRAME_BUDGET_MS = 1000 / 60;
const SETTLE_FRAMES = 20;
const DRAWER_REST_MS = 900;
const WORK_WARM_UP_MS = 1_500;
const PAGE_HIDDEN_EXIT = 0.95;

interface DrawerControls {
  open: () => void;
  close: () => void;
  select: (serverId: string) => void;
  servers: () => { active: string; ids: string[] };
}

type SwitchMark = "selected" | "list" | "shown" | "closed";

type UiFrameReader = () => FrameWindow;

interface PageMotion {
  frames: number;
  lateFrames: number;
  longestMs: number;
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function difference(after: FrameWindow, before: FrameWindow): FrameWindow {
  return {
    frames: after.frames - before.frames,
    blockedMs: Math.round(after.blockedMs - before.blockedMs),
    longestMs: Math.round(after.longestMs),
  };
}

function createDrawerPerfProbe() {
  let controls: DrawerControls | null = null;
  let readUiFrames: UiFrameReader | null = null;
  let resetUiLongest: (() => void) | null = null;
  let readPageMotion: (() => PageMotion) | null = null;
  let switching: { startedAt: number; marks: Partial<Record<SwitchMark, number>> } | null = null;

  const measure = async (action: () => void, windowMs: number) => {
    resetUiLongest?.();
    const uiBefore = readUiFrames?.() ?? null;
    const requestsBefore = routinesPerfProbe?.requests() ?? 0;
    const stopJs = watchFrames();
    const startedAt = performance.now();
    action();
    await wait(windowMs);
    const js = stopJs();
    const wallMs = Math.round(performance.now() - startedAt);
    const uiAfter = readUiFrames?.() ?? null;
    return {
      wallMs,
      requests: (routinesPerfProbe?.requests() ?? 0) - requestsBefore,
      js: {
        frames: js.frames,
        blockedMs: Math.round(js.blockedMs),
        longestMs: Math.round(js.longestMs),
        droppedFrames: Math.max(0, Math.round(wallMs / FRAME_BUDGET_MS) - js.frames),
      },
      ui: uiBefore && uiAfter ? difference(uiAfter, uiBefore) : null,
    };
  };

  const cycle = async (holdMs: number, closeMs: number, cold: boolean) => {
    const current = controls;
    if (!current) throw new Error("The drawer is not mounted.");
    if (cold) {
      queryClient.removeQueries({ queryKey: ["server-routines"] });
      forgetRoutineReads();
    }
    await afterFrames(SETTLE_FRAMES);
    const open = await measure(current.open, holdMs);
    const close = await measure(current.close, closeMs);
    await afterFrames(SETTLE_FRAMES);
    return { open, close };
  };

  const switchServer = async (rounds: number, windowMs: number, eventsPerSecond: number) => {
    const current = controls;
    if (!current) throw new Error("The drawer is not mounted.");
    const runs = [];
    const stopWork = eventsPerSecond > 0 ? workloadProbe?.work(eventsPerSecond) : undefined;
    try {
      if (stopWork) await wait(WORK_WARM_UP_MS);
      for (let round = 0; round < rounds; round += 1) {
        const { active, ids } = current.servers();
        const target = ids[(ids.indexOf(active) + 1) % ids.length];
        if (!target || target === active) throw new Error("The switch needs two shown servers.");
        current.open();
        await wait(DRAWER_REST_MS);
        const marks: Partial<Record<SwitchMark, number>> = {};
        const frames = await measure(() => {
          switching = { startedAt: performance.now(), marks };
          current.select(target);
        }, windowMs);
        switching = null;
        runs.push({ marks, js: frames.js, ui: frames.ui, page: readPageMotion?.() ?? null });
      }
      return { runs };
    } finally {
      switching = null;
      stopWork?.();
    }
  };

  const number = (value: unknown, fallback: number) => (typeof value === "number" ? value : fallback);
  const calls: Record<string, ControlHandler> = {
    "drawer.cycle": async (args) =>
      JSON.stringify(await cycle(number(args[0], 1500), number(args[1], 800), args[2] === true)),
    "drawer.switch": async (args) =>
      JSON.stringify(await switchServer(number(args[0], 10), number(args[1], 2000), number(args[2], 0))),
    "frames.idle": async (args) => JSON.stringify(await measure(() => {}, number(args[0], 5000))),
  };
  workloadProbe?.registerCalls(calls);

  return {
    mark: (name: SwitchMark) => {
      if (switching && switching.marks[name] === undefined)
        switching.marks[name] = Math.round(performance.now() - switching.startedAt);
    },
    attach: (next: DrawerControls) => {
      controls = next;
      return () => {
        if (controls === next) controls = null;
      };
    },
    readUi: (reader: UiFrameReader, reset: () => void, motion: () => PageMotion) => {
      readUiFrames = reader;
      readPageMotion = motion;
      resetUiLongest = reset;
      return () => {
        if (readUiFrames === reader) {
          readUiFrames = null;
          resetUiLongest = null;
          readPageMotion = null;
        }
      };
    },
  };
}

export const drawerPerfProbe = workloadProbe ? createDrawerPerfProbe() : null;

export function UiFrameMeter({ progress, exit }: { progress: SharedValue<number>; exit?: SharedValue<number> }): null {
  const place = useSharedValue(0);
  const moving = useSharedValue(false);
  const page = useSharedValue<PageMotion>({ frames: 0, lateFrames: 0, longestMs: 0 });
  const frames = useSharedValue(0);
  const blocked = useSharedValue(0);
  const longest = useSharedValue(0);
  useFrameCallback(({ timeSincePreviousFrame }) => {
    "worklet";
    const gap = timeSincePreviousFrame ?? 0;
    frames.set(frames.get() + 1);
    blocked.set(blocked.get() + Math.max(0, gap - FRAME_BUDGET_MS * 1.5));
    longest.set(Math.max(longest.get(), gap));
    const away = exit?.get() ?? 0;
    const now = progress.get() + away;
    const moved = now !== place.get();
    if (moved && moving.get() && away < PAGE_HIDDEN_EXIT) {
      const before = page.get();
      page.set({
        frames: before.frames + 1,
        lateFrames: before.lateFrames + Math.max(0, Math.round(gap / FRAME_BUDGET_MS) - 1),
        longestMs: Math.max(before.longestMs, Math.round(gap)),
      });
    }
    place.set(now);
    moving.set(moved);
  });
  useEffect(
    () =>
      drawerPerfProbe?.readUi(
        () => ({ frames: frames.get(), blockedMs: blocked.get(), longestMs: longest.get() }),
        () => {
          longest.set(0);
          page.set({ frames: 0, lateFrames: 0, longestMs: 0 });
        },
        () => page.get(),
      ),
    [frames, blocked, longest, page],
  );
  return null;
}
