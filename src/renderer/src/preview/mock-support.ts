export type Listener<T> = (value: T) => void;

export interface MockRuntime {
  emit: <T>(listeners: Set<Listener<T>>, value: T) => void;
  schedule: (callback: () => void, delay?: number) => void;
}

export function clone<T>(value: T): T {
  return structuredClone(value);
}

export function createMockStatus<Status>(initial: Status) {
  let status = initial;
  const listeners = new Set<Listener<Status>>();
  return {
    get: () => clone(status),
    set(next: Status): Status {
      status = next;
      for (const listener of listeners) listener(clone(status));
      return clone(status);
    },
    onChanged(listener: Listener<Status>) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

export function matchesQuery(text: string, query: string | undefined): boolean {
  return !query || text.toLowerCase().includes(query.toLowerCase());
}
