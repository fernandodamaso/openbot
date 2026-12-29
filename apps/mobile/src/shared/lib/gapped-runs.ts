interface Gap {
  pending: (() => void) | null;
  timer: ReturnType<typeof setTimeout>;
}

interface GappedRuns {
  run(key: string, task: () => void): void;
  reset(key: string): void;
}

export function createGappedRuns(gapMs: number): GappedRuns {
  const gaps = new Map<string, Gap>();

  function start(key: string, task: () => void) {
    const gap: Gap = {
      pending: null,
      timer: setTimeout(() => {
        gaps.delete(key);
        if (gap.pending) start(key, gap.pending);
      }, gapMs),
    };
    gaps.set(key, gap);
    task();
  }

  return {
    run(key, task) {
      const gap = gaps.get(key);
      if (gap) gap.pending = task;
      else start(key, task);
    },
    reset(key) {
      const gap = gaps.get(key);
      if (!gap) return;
      clearTimeout(gap.timer);
      gaps.delete(key);
      gap.pending?.();
    },
  };
}
