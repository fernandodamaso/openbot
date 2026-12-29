import { type Accessor, createSignal, onCleanup } from "solid-js";

type VisibilityListener = (intersecting: boolean) => void;

interface MarginObserver {
  observer: IntersectionObserver;
  listeners: WeakMap<Element, Set<VisibilityListener>>;
}

const observersByConstructor = new WeakMap<typeof IntersectionObserver, Map<string, MarginObserver>>();

function observerFor(rootMargin: string): MarginObserver | null {
  const Observer = globalThis.IntersectionObserver;
  if (typeof Observer !== "function") return null;
  let byMargin = observersByConstructor.get(Observer);
  if (!byMargin) {
    byMargin = new Map();
    observersByConstructor.set(Observer, byMargin);
  }
  const existing = byMargin.get(rootMargin);
  if (existing) return existing;
  const listeners = new WeakMap<Element, Set<VisibilityListener>>();
  const observer = new Observer(
    (entries) => {
      for (const entry of entries) {
        const set = listeners.get(entry.target);
        if (!set) continue;
        for (const listener of [...set]) listener(entry.isIntersecting);
      }
    },
    { rootMargin },
  );
  const created = { observer, listeners };
  byMargin.set(rootMargin, created);
  return created;
}

export function createViewportVisibility(
  rootMargin: string,
  once = true,
): {
  visible: Accessor<boolean>;
  observe: (element: Element | undefined) => void;
} {
  let settled = typeof globalThis.IntersectionObserver !== "function";
  const [visible, setVisible] = createSignal(settled);
  const targets = new Map<Element, { entry: MarginObserver; listener: VisibilityListener }>();
  const intersecting = new Set<Element>();

  const stop = () => {
    for (const [element, { entry, listener }] of targets) {
      const set = entry.listeners.get(element);
      if (set) {
        set.delete(listener);
        if (set.size === 0) {
          entry.listeners.delete(element);
          entry.observer.unobserve(element);
        }
      }
    }
    targets.clear();
    intersecting.clear();
  };

  onCleanup(stop);

  const observe = (element: Element | undefined) => {
    if ((once && settled) || !element || targets.has(element)) return;
    const entry = observerFor(rootMargin);
    if (!entry) {
      settled = true;
      setVisible(true);
      return;
    }
    const listener: VisibilityListener = (shown) => {
      if (once) {
        if (!shown) return;
        settled = true;
        stop();
        setVisible(true);
        return;
      }
      if (shown) intersecting.add(element);
      else intersecting.delete(element);
      for (const seen of intersecting) {
        if (!seen.isConnected) intersecting.delete(seen);
      }
      setVisible(intersecting.size > 0);
    };
    let set = entry.listeners.get(element);
    const first = set === undefined;
    if (!set) {
      set = new Set();
      entry.listeners.set(element, set);
    }
    set.add(listener);
    targets.set(element, { entry, listener });
    if (first) entry.observer.observe(element);
  };

  return { visible, observe };
}
