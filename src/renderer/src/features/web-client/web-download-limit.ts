interface DownloadLimitOptions {
  priority?: boolean | undefined;
  signal?: AbortSignal | undefined;
}

export type DownloadLimit = <T>(task: () => Promise<T>, options?: DownloadLimitOptions) => Promise<T>;

interface Waiter {
  start: () => void;
}

function abortError(signal: AbortSignal): Error {
  return signal.reason instanceof Error ? signal.reason : new DOMException("The operation was aborted.", "AbortError");
}

export function createDownloadLimit(limit: number, newestFirst = false, priorityReserve = 0): DownloadLimit {
  let active = 0;
  const maxActive = limit + Math.max(0, priorityReserve);
  const priorityWaiting: Waiter[] = [];
  const waiting: Waiter[] = [];
  const takeFrom = (queue: Waiter[]): Waiter | undefined => (newestFirst ? queue.pop() : queue.shift());
  const wakeNext = () => {
    if (priorityWaiting.length > 0 && active < maxActive) {
      const next = takeFrom(priorityWaiting);
      if (next) {
        active += 1;
        next.start();
        return;
      }
    }
    if (waiting.length > 0 && active < limit) {
      const next = takeFrom(waiting);
      if (next) {
        active += 1;
        next.start();
      }
    }
  };
  return async function run<T>(task: () => Promise<T>, options?: DownloadLimitOptions): Promise<T> {
    const signal = options?.signal;
    if (signal?.aborted) throw abortError(signal);
    const priority = options?.priority === true;
    const allowed = priority ? maxActive : limit;
    if (active < allowed) {
      active += 1;
    } else {
      const queue = priority ? priorityWaiting : waiting;
      await new Promise<void>((resolve, reject) => {
        const onAbort = () => {
          const index = queue.indexOf(waiter);
          if (index !== -1) queue.splice(index, 1);
          if (signal) reject(abortError(signal));
        };
        const waiter: Waiter = {
          start: () => {
            signal?.removeEventListener("abort", onAbort);
            resolve();
          },
        };
        signal?.addEventListener("abort", onAbort, { once: true });
        queue.push(waiter);
      });
    }
    try {
      return await task();
    } finally {
      active -= 1;
      wakeNext();
    }
  };
}
