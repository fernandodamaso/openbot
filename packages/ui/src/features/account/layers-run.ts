import type { LayersPicture } from "./layers-frame";
import type { LayersLook } from "./layers-looks";
import { type AppWindowView, GENERIC_WINDOW, type WindowDrawing } from "./window-drawing";

const HANDOFF_MS = 1000;
const LONGEST_STEP_MS = 34;
const MOST_HELD_MS = 500;

interface LayersClock {
  time: number;
  readAt: number | undefined;
  held: number;
}

interface LayersRun {
  drawing: WindowDrawing;
  remembered: boolean;
  look: LayersLook;
  pictures: Map<string, LayersPicture>;
  clock: LayersClock;
  startedAt: number;
  waiting: Set<object>;
  screens: Set<object>;
  leaving: boolean;
  restedAt: number | undefined;
}

export interface LayersSeat {
  drawing: WindowDrawing;
  remembered: boolean;
  look: LayersLook;
  pictures: Map<string, LayersPicture>;
  age: () => number;
  animationTime: (now: number) => number;
  restedAt: () => number | undefined;
  rest: (time: number) => void;
  alone: () => boolean;
  handOver: () => void;
  land: () => void;
  stay: () => void;
  leave: () => void;
}

const shared: {
  run: LayersRun | undefined;
  lastLeft: number;
  clearTimer: ReturnType<typeof setTimeout> | undefined;
} = {
  run: undefined,
  lastLeft: Number.NEGATIVE_INFINITY,
  clearTimer: undefined,
};

function cancelPendingClear(): void {
  if (shared.clearTimer === undefined) return;
  clearTimeout(shared.clearTimer);
  shared.clearTimer = undefined;
}

function readClock(clock: LayersClock, now: number): number {
  const passed = Math.max(0, now - (clock.readAt ?? now));
  const held = Math.min(Math.max(0, passed - LONGEST_STEP_MS), MOST_HELD_MS - clock.held);
  clock.readAt = Math.max(now, clock.readAt ?? now);
  clock.held += held;
  clock.time += passed - held;
  return clock.time;
}

export function takeLayersSeat(appWindow: AppWindowView | undefined): LayersSeat {
  cancelPendingClear();
  const now = performance.now();
  const last = shared.run;
  const recent = last && (last.screens.size > 0 || now - shared.lastLeft <= HANDOFF_MS);
  const reused = last && recent && !last.leaving;
  if (last && !reused && last.screens.size === 0) last.pictures.clear();
  const run: LayersRun = reused
    ? last
    : {
        drawing: appWindow?.drawing ?? GENERIC_WINDOW,
        remembered: Boolean(appWindow?.drawing),
        look: appWindow?.nextLook() ?? "blueprint",
        pictures: new Map(),
        clock: { time: 0, readAt: undefined, held: 0 },
        startedAt: now,
        waiting: new Set(),
        screens: new Set(),
        leaving: false,
        restedAt: undefined,
      };
  shared.run = run;
  const token = {};
  run.screens.add(token);
  run.waiting.add(token);
  return {
    drawing: run.drawing,
    remembered: run.remembered,
    look: run.look,
    pictures: run.pictures,
    age: () => performance.now() - run.startedAt,
    animationTime: (at) => readClock(run.clock, at),
    restedAt: () => run.restedAt,
    rest: (time) => {
      run.restedAt = time;
    },
    alone: () => run.waiting.size === 1 && run.waiting.has(token),
    handOver: () => {
      run.waiting.delete(token);
    },
    land: () => {
      run.leaving = true;
    },
    stay: () => {
      run.leaving = false;
    },
    leave: () => {
      run.screens.delete(token);
      run.waiting.delete(token);
      shared.lastLeft = performance.now();
      if (run.screens.size > 0) return;
      if (shared.run !== run) {
        run.pictures.clear();
        return;
      }
      cancelPendingClear();
      shared.clearTimer = setTimeout(() => {
        shared.clearTimer = undefined;
        if (shared.run === run && run.screens.size === 0) {
          run.pictures.clear();
          shared.run = undefined;
        }
      }, HANDOFF_MS);
    },
  };
}
