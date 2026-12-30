import {
  defaultRangeExtractor,
  elementScroll,
  measureElement as measureRowElement,
  observeElementOffset,
  observeElementRect,
  type Range,
  type VirtualItem,
  Virtualizer,
} from "@tanstack/virtual-core";
import { createEffect, createMemo, createSignal, createStore, flush, onCleanup, onSettled, untrack } from "solid-js";

interface ChatVirtualizerOptions<TScrollElement extends Element, TItemElement extends Element> {
  count: () => number;
  getScrollElement: () => TScrollElement | null;
  estimateSize: (index: number) => number;
  getItemKey: (index: number) => string | number;
  scrollMargin: () => number;
  keptIndexes?: () => readonly number[];
  stickToLatest?: () => boolean;
  followLatest?: (element: TScrollElement) => void;
  followsAtOnce?: () => boolean;
  onChange?: (virtualizer: Virtualizer<TScrollElement, TItemElement>) => void;
  drawLatestFirst?: () => boolean;
  onRowsDrawn?: (element: TScrollElement) => void;
}

export interface ChatVirtualizer<TItemElement extends Element> {
  getVirtualItems: () => VirtualItem[];
  getTotalSize: () => number;
  isVirtualized: () => boolean;
  measureElement: (element: TItemElement | null) => void;
  scrollMargin: () => number;
  itemStart: (index: number) => number | undefined;
  scrollToIndex: (index: number, options?: { smooth?: boolean }) => void;
  scrollToOffset: (offset: number) => void;
  firstDrawnIndex: () => number;
  drawAllRows: () => void;
  noteOpeningScrollWrite: () => void;
}

const STATIC_CHAT_LIMIT = 36;
const STATIC_CHAT_RETURN = 6;
const LATEST_ROWS_FIRST = 10;
const EARLIER_ROWS_PER_FRAME = 5;
const SCROLL_END_THRESHOLD = 80;
const SMOOTH_JUMP_SETTLE_FRAMES = 4;
const NEXT_JUMP_START_MS = 150;

export function createChatVirtualizer<TScrollElement extends Element, TItemElement extends Element>(
  options: ChatVirtualizerOptions<TScrollElement, TItemElement>,
): ChatVirtualizer<TItemElement> {
  const initialCount = untrack(options.count);
  const drawsLatestFirst = (): boolean => untrack(() => options.drawLatestFirst?.() === true);
  const latestRowsStart = (count: number): number => Math.max(0, count - LATEST_ROWS_FIRST);
  let drawFrom = initialCount > STATIC_CHAT_LIMIT || !drawsLatestFirst() ? 0 : latestRowsStart(initialCount);
  let drawFrame: number | undefined;
  const [virtualItems, setVirtualItems] = createSignal<VirtualItem[]>(
    untrack(() =>
      fallbackItems(
        initialCount,
        fallbackStart(initialCount, drawFrom),
        options.estimateSize,
        options.getItemKey,
        options.scrollMargin(),
      ),
    ),
  );
  const [totalSize, setTotalSize] = createSignal(initialCount * options.estimateSize(0));
  const stableItems = new Map<VirtualItem["key"], { item: VirtualItem; update: (next: VirtualItem) => void }>();
  const syncScrollEndThreshold = (instance: Virtualizer<TScrollElement, TItemElement>): void => {
    instance.options.scrollEndThreshold = options.stickToLatest?.() === false ? -1 : SCROLL_END_THRESHOLD;
  };
  let itemKeys: readonly (string | number)[] | undefined;
  let itemKey = options.getItemKey;
  let reportScrollOffset: ((offset: number, isScrolling: boolean) => void) | undefined;
  let virtualizerWriteUnread = false;
  let measuresAddedRows = false;
  const writeScroll = (
    offset: number,
    scroll: Parameters<typeof elementScroll>[1],
    instance: Virtualizer<TScrollElement, TItemElement>,
  ): void => {
    const element = instance.scrollElement;
    const scrollTopBefore = element?.scrollTop;
    elementScroll(offset, scroll, instance);
    if (element && element.scrollTop !== scrollTopBefore) virtualizerWriteUnread = true;
  };
  const virtualizer = new Virtualizer<TScrollElement, TItemElement>({
    count: 0,
    getScrollElement: options.getScrollElement,
    estimateSize: options.estimateSize,
    getItemKey: itemKey,
    observeElementRect,
    observeElementOffset: (instance, report) => {
      reportScrollOffset = report;
      return observeElementOffset(instance, (offset, isScrolling) => {
        virtualizerWriteUnread = false;
        report(offset, isScrolling);
      });
    },
    measureElement: (element, entry, instance) => {
      syncScrollEndThreshold(instance);
      if (!entry) {
        const index = instance.indexFromElement(element);
        return (
          instance.itemSizeCache.get(instance.options.getItemKey(index)) ??
          instance.measurementsCache[index]?.size ??
          instance.options.estimateSize(index)
        );
      }
      return measureRowElement(element, entry, instance);
    },
    scrollToFn: (offset, scroll, instance) => {
      const element = instance.scrollElement;
      if (scroll.adjustments === undefined || !element || !options.stickToLatest?.()) {
        writeScroll(offset, scroll, instance);
        return;
      }
      if (measuresAddedRows) return;
      options.followLatest?.(element);
    },
    overscan: 5,
    anchorTo: "end",
    followOnAppend: "auto",
    scrollEndThreshold: SCROLL_END_THRESHOLD,
    initialRect: { width: 1, height: 600 },
  });
  const virtualized = createMemo((previous?: boolean) => {
    const count = options.count();
    return previous ? count > STATIC_CHAT_LIMIT - STATIC_CHAT_RETURN : count > STATIC_CHAT_LIMIT;
  });
  let refreshQueued = false;
  let smoothJumpPending = false;
  let wasScrolling = false;
  let settleFrame: number | undefined;
  let settleNotBefore = 0;
  const measureRenderedRows = (): void => {
    syncScrollEndThreshold(virtualizer);
    const sizes = [...virtualizer.elementsCache.values()]
      .filter((element) => element.isConnected)
      .map((element) => [virtualizer.indexFromElement(element), element.getBoundingClientRect().height] as const);
    for (const [index, size] of sizes) virtualizer.resizeItem(index, Math.round(size));
  };
  const settleSmoothJump = (frames: number): void => {
    settleFrame = requestAnimationFrame(() => {
      settleFrame = undefined;
      if (virtualizer.isScrolling) return;
      if (frames > 1 || performance.now() < settleNotBefore) {
        settleSmoothJump(frames - 1);
        return;
      }
      smoothJumpPending = false;
      virtualizer.cancelScroll();
      if (untrack(virtualized)) measureRenderedRows();
    });
  };
  const restartPendingSettle = (): void => {
    if (settleFrame === undefined) return;
    cancelAnimationFrame(settleFrame);
    settleNotBefore = performance.now() + NEXT_JUMP_START_MS;
    settleSmoothJump(SMOOTH_JUMP_SETTLE_FRAMES);
  };
  const measureRowsAfterSmoothJump = (): void => {
    const ended = wasScrolling && !virtualizer.isScrolling;
    wasScrolling = virtualizer.isScrolling;
    if (smoothJumpPending && ended && settleFrame === undefined) settleSmoothJump(SMOOTH_JUMP_SETTLE_FRAMES);
  };
  onCleanup(() => {
    if (settleFrame !== undefined) cancelAnimationFrame(settleFrame);
  });

  const stopDrawingEarlierRows = (): void => {
    if (drawFrame !== undefined) cancelAnimationFrame(drawFrame);
    drawFrame = undefined;
    drawFrom = 0;
  };

  const reportLiveScrollOffset = (element: TScrollElement): void => {
    if (!virtualizerWriteUnread) reportScrollOffset?.(element.scrollTop, virtualizer.isScrolling);
  };

  const unmeasuredRows = new Set<TItemElement>();
  let measureQueued = false;
  let measureEnteredRows = false;
  let pruneQueued = false;
  let staticPrependAnchor:
    | {
        scrollElement: TScrollElement;
        scrollTop: number;
        scrollHeight: number;
        anchorIndex: number;
        anchorOffset: number;
      }
    | undefined;

  const pruneDisconnectedElements = (): void => {
    if (virtualizer.elementsCache.size > 0) virtualizer.measureElement(null);
    for (const element of unmeasuredRows) {
      if (!element.isConnected) unmeasuredRows.delete(element);
    }
  };

  const schedulePrune = (): void => {
    if (pruneQueued) return;
    pruneQueued = true;
    queueMicrotask(() => {
      pruneQueued = false;
      pruneDisconnectedElements();
    });
  };

  const arrivedRowHeights = (): (readonly [index: number, height: number])[] => {
    const follows = untrack(() => options.followsAtOnce?.() === true && options.stickToLatest?.() === true);
    if (!follows || virtualizer.itemSizeCache.size === 0) return [];
    return [...unmeasuredRows].flatMap((row) => {
      const index = row.isConnected ? virtualizer.indexFromElement(row) : -1;
      if (index < 0 || virtualizer.itemSizeCache.has(options.getItemKey(index))) return [];
      return [[index, Math.round(row.getBoundingClientRect().height)] as const];
    });
  };

  const measureNewRows = (): void => {
    measureQueued = false;
    pruneDisconnectedElements();
    const arrived = arrivedRowHeights();
    for (const element of unmeasuredRows) if (element.isConnected) virtualizer.measureElement(element);
    unmeasuredRows.clear();
    for (const [index, height] of arrived) virtualizer.resizeItem(index, height);
  };

  const drawRowsFrom = (index: number): void => {
    const element = options.getScrollElement();
    const distanceFromEnd = element ? element.scrollHeight - element.scrollTop : undefined;
    drawFrom = index;
    flush(() => refresh());
    if (untrack(virtualized)) {
      const drawnHeights = [...unmeasuredRows]
        .filter((row) => row.isConnected)
        .map((row) => [row, Math.round(row.getBoundingClientRect().height)] as const);
      measureNewRows();
      for (const [row, height] of drawnHeights) virtualizer.resizeItem(virtualizer.indexFromElement(row), height);
    }
    if (element && distanceFromEnd !== undefined) {
      element.scrollTop = element.scrollHeight - distanceFromEnd;
      reportLiveScrollOffset(element);
      untrack(() => options.onRowsDrawn?.(element));
    }
    untrack(() => options.onChange?.(virtualizer));
  };

  const drawEarlierRows = (): void => {
    drawFrame = undefined;
    if (drawFrom === 0) return;
    drawRowsFrom(Math.max(0, drawFrom - EARLIER_ROWS_PER_FRAME));
    if (drawFrom > 0) drawFrame = requestAnimationFrame(drawEarlierRows);
  };

  const drawAllRows = (then?: () => void): void => {
    if (drawFrom === 0) {
      then?.();
      return;
    }
    if (drawFrame !== undefined) cancelAnimationFrame(drawFrame);
    drawFrame = requestAnimationFrame(() => {
      drawFrame = undefined;
      if (drawFrom > 0) drawRowsFrom(0);
      then?.();
    });
  };

  const opensOtherRows = (keys: readonly (string | number)[]): boolean => {
    const count = keys.length;
    if (!drawsLatestFirst() || count <= LATEST_ROWS_FIRST || untrack(virtualized)) return false;
    const checkedRows = drawFrom > 0 ? count : count - LATEST_ROWS_FIRST;
    for (let index = 0; index < checkedRows; index += 1) {
      const key = keys[index];
      if (key !== undefined && stableItems.has(key)) return false;
    }
    return true;
  };

  const keepsDrawnLatestRows = (
    previousKeys: readonly (string | number)[] | undefined,
    keys: readonly (string | number)[],
  ): boolean => {
    const count = keys.length;
    if (!previousKeys || count === 0) return false;
    const offset = previousKeys.length - count;
    if (offset <= 0) return false;
    const lastKey = keys[count - 1];
    if (lastKey === undefined || !stableItems.has(lastKey)) return false;
    for (let index = count - 1; index >= 0; index -= 1) {
      if (previousKeys[offset + index] !== keys[index]) return false;
    }
    return true;
  };

  const drawLatestRowsFirst = (count: number): void => {
    stopDrawingEarlierRows();
    drawFrom = latestRowsStart(count);
    drawFrame = requestAnimationFrame(() => {
      drawFrame = requestAnimationFrame(drawEarlierRows);
    });
  };

  const refresh = (updateTotalSize = true): void => {
    const isVirtualized = untrack(virtualized);
    const count = options.count();
    if (isVirtualized) {
      pruneDisconnectedElements();
      stopDrawingEarlierRows();
    } else if (virtualizer.elementsCache.size > 0) {
      pruneDisconnectedElements();
    }
    drawFrom = Math.min(drawFrom, latestRowsStart(count));
    const measured = isVirtualized ? [...virtualizer.getVirtualItems()] : [];
    const items =
      !isVirtualized || measured.length === 0
        ? fallbackItems(
            count,
            fallbackStart(count, isVirtualized ? 0 : drawFrom),
            options.estimateSize,
            options.getItemKey,
            options.scrollMargin(),
          )
        : measured;
    const activeKeys = new Set(items.map((item) => item.key));
    const nextItems = items.map((item) => {
      const existing = stableItems.get(item.key);
      if (existing) {
        if (!virtualItemsEqual(existing.item, item)) existing.update(item);
        return existing.item;
      }
      const [stored, setStored] = createStore(Object.assign({}, item));
      stableItems.set(item.key, { item: stored, update: (next) => setStored(() => next) });
      return stored;
    });
    for (const key of stableItems.keys()) {
      if (!activeKeys.has(key)) stableItems.delete(key);
    }
    setVirtualItems((current) =>
      current.length === nextItems.length && current.every((item, index) => item === nextItems[index])
        ? current
        : nextItems,
    );
    if (updateTotalSize)
      setTotalSize((isVirtualized ? virtualizer.getTotalSize() : 0) || count * options.estimateSize(0));
    if (isVirtualized && virtualizer.elementsCache.size > nextItems.length) schedulePrune();
    if (isVirtualized && measureEnteredRows) {
      measureEnteredRows = false;
      queueMicrotask(() => {
        if (!untrack(virtualized)) return;
        const scrollElement = options.getScrollElement();
        if (!scrollElement) return;
        for (const row of scrollElement.querySelectorAll<TItemElement>(".virtual-chat-row[data-index]")) {
          if (row.isConnected) unmeasuredRows.add(row);
        }
        if (unmeasuredRows.size > 0 && !measureQueued) measureNewRows();
      });
    }
    if (!isVirtualized && staticPrependAnchor) {
      const anchor = staticPrependAnchor;
      staticPrependAnchor = undefined;
      queueMicrotask(() => {
        if (untrack(virtualized) || !anchor.scrollElement.isConnected) return;
        const element = anchor.scrollElement;
        if (anchor.anchorIndex >= 0) {
          const row = element.querySelector<HTMLElement>(`.virtual-chat-row[data-index="${anchor.anchorIndex}"]`);
          if (row) {
            const delta = row.getBoundingClientRect().top - element.getBoundingClientRect().top - anchor.anchorOffset;
            if (delta !== 0) {
              element.scrollTop += delta;
              reportLiveScrollOffset(element);
            }
            return;
          }
        }
        const delta = element.scrollHeight - anchor.scrollHeight;
        if (delta > 0) {
          element.scrollTop = anchor.scrollTop + delta;
          reportLiveScrollOffset(element);
        }
      });
    }
  };

  const measureAddedRows = (): void => {
    if (!untrack(virtualized) || virtualizer.itemSizeCache.size === 0 || !untrack(() => options.stickToLatest?.()))
      return;
    const readFrom = virtualizer.scrollOffset ?? 0;
    const added = virtualizer
      .getVirtualItems()
      .filter((item) => item.start >= readFrom && !virtualizer.itemSizeCache.has(item.key));
    if (added.length === 0) return;
    flush(() => refresh(false));
    const scrollElement = options.getScrollElement();
    const heights = added.flatMap(({ index }) => {
      const row = scrollElement?.querySelector(`.virtual-chat-row[data-index="${index}"]`);
      const height = row ? Math.round(row.getBoundingClientRect().height) : 0;
      return height > 0 ? [{ index, height }] : [];
    });
    measuresAddedRows = true;
    for (const { index, height } of heights) virtualizer.resizeItem(index, height);
    measuresAddedRows = false;
  };

  const scheduleRefresh = (): void => {
    if (refreshQueued) return;
    refreshQueued = true;
    queueMicrotask(() => {
      refreshQueued = false;
      measureAddedRows();
      refresh();
    });
  };

  let keptRows: SelectedRows | undefined;
  let keptKeys: readonly [VirtualItem["key"], VirtualItem["key"]] | undefined;
  let keptPageIndexes: readonly number[] = [];

  let focusKeepsRow = false;

  const focusedRowIndex = (count: number): number | undefined => {
    const focused = document.activeElement;
    const scrollElement = virtualizer.scrollElement ?? options.getScrollElement();
    if (!focused || !scrollElement || focused === scrollElement || !scrollElement.contains(focused)) {
      focusKeepsRow = false;
      return undefined;
    }
    let keptKey: VirtualItem["key"] | undefined;
    for (const [key, element] of virtualizer.elementsCache) {
      if (element.contains(focused)) {
        keptKey = key;
        break;
      }
    }
    focusKeepsRow = keptKey !== undefined;
    if (keptKey === undefined) return undefined;
    return untrack(() => rowsWithKeys([keptKey, keptKey], count))?.[0];
  };

  const drawnIndexes = (range: Range): number[] => {
    const base = keptRows ? withSelectedRows(range, keptRows) : defaultRangeExtractor(range);
    const focusedIndex = focusedRowIndex(range.count);
    if (keptPageIndexes.length === 0 && focusedIndex === undefined) return base;
    const kept = focusedIndex === undefined ? keptPageIndexes : [...keptPageIndexes, focusedIndex];
    return withKeptIndexes(base, kept, range.count);
  };

  const updateKeptRows = (): void => {
    virtualizer.setOptions({
      ...virtualizer.options,
      rangeExtractor: (range) => drawnIndexes(range),
    });
    scheduleRefresh();
  };

  const keepRows = (rows: SelectedRows | undefined): void => {
    if (rows?.[0] === keptRows?.[0] && rows?.[1] === keptRows?.[1]) return;
    keptRows = rows;
    keptKeys = rows && [options.getItemKey(rows[0]), options.getItemKey(rows[1])];
    updateKeptRows();
  };

  const selectedRows = (): SelectedRows | undefined => {
    if (!untrack(virtualized)) return undefined;
    const selection = document.getSelection();
    if (!selection || selection.rangeCount === 0) return undefined;
    const scrollElement = virtualizer.scrollElement ?? options.getScrollElement();
    if (!scrollElement) return undefined;
    const range = selection.getRangeAt(0);
    const ancestor = range.commonAncestorContainer;
    if (!scrollElement.contains(ancestor) && !ancestor.contains(scrollElement)) return undefined;
    let first = Number.POSITIVE_INFINITY;
    let last = -1;
    let hasDisconnected = false;
    for (const element of virtualizer.elementsCache.values()) {
      if (!element.isConnected) {
        hasDisconnected = true;
        continue;
      }
      if (!range.intersectsNode(element)) continue;
      const index = virtualizer.indexFromElement(element);
      first = Math.min(first, index);
      last = Math.max(last, index);
    }
    if (hasDisconnected) virtualizer.measureElement(null);
    return last < 0 ? undefined : [first, last];
  };

  const rowsWithKeys = (keys: readonly [VirtualItem["key"], VirtualItem["key"]], count: number) => {
    let first = -1;
    let last = -1;
    for (let index = 0; index < count; index += 1) {
      const key = options.getItemKey(index);
      if (key === keys[0]) first = index;
      if (key === keys[1]) last = index;
    }
    return first < 0 || last < first ? undefined : ([first, last] as const);
  };

  let drawnRowsKeys: readonly (string | number)[] | undefined;

  const rowKeys = createMemo<readonly (string | number)[]>((previous) => {
    const count = options.count();
    if (previous && previous.length === count) {
      let index = 0;
      for (; index < count; index += 1) {
        if (previous[index] !== options.getItemKey(index)) break;
      }
      if (index === count) return previous;
      const next = previous.slice(0, index);
      for (; index < count; index += 1) next.push(options.getItemKey(index));
      return next;
    }
    const next = new Array<string | number>(count);
    for (let index = 0; index < count; index += 1) next[index] = options.getItemKey(index);
    return next;
  });

  let wasVirtualized = false;

  createEffect(
    () => {
      const keys = rowKeys();
      return {
        count: keys.length,
        keys,
        isVirtualized: virtualized(),
        scrollMargin: options.scrollMargin(),
        kept: options.keptIndexes?.() ?? [],
      };
    },
    ({ count, keys, isVirtualized, scrollMargin, kept }) => {
      untrack(() => {
        keptPageIndexes = kept;
        const previousKeys = itemKeys;
        const keysChanged = keys !== itemKeys;
        if (keysChanged) {
          itemKeys = keys;
          itemKey = (index) => keys[index] ?? options.getItemKey(index);
        }
        if (keys !== drawnRowsKeys && !keepsDrawnLatestRows(previousKeys, keys) && opensOtherRows(keys))
          drawLatestRowsFirst(count);
        drawnRowsKeys = keys;
        if (!isVirtualized) {
          const leavingVirtual = wasVirtualized;
          if (leavingVirtual) {
            wasVirtualized = false;
            measureEnteredRows = false;
            staticPrependAnchor = undefined;
            unmeasuredRows.clear();
            if (virtualizer.elementsCache.size > 0) virtualizer.measureElement(null);
          } else if (previousKeys && previousKeys.length > 0 && count > previousKeys.length) {
            const firstPrevKey = previousKeys[0];
            const prepended = firstPrevKey !== undefined ? keys.indexOf(firstPrevKey) : -1;
            if (prepended > 0) {
              const scrollElement = options.getScrollElement();
              if (scrollElement) {
                const viewTop = scrollElement.getBoundingClientRect().top;
                let anchorIndex = -1;
                let anchorOffset = 0;
                for (const row of scrollElement.querySelectorAll<HTMLElement>(".virtual-chat-row[data-index]")) {
                  const raw = row.getAttribute("data-index");
                  const index = raw === null ? Number.NaN : Number(raw);
                  if (!Number.isInteger(index) || index < 0 || index >= previousKeys.length) continue;
                  const rect = row.getBoundingClientRect();
                  if (rect.bottom > viewTop) {
                    anchorIndex = index + prepended;
                    anchorOffset = rect.top - viewTop;
                    break;
                  }
                }
                staticPrependAnchor = {
                  scrollElement,
                  scrollTop: scrollElement.scrollTop,
                  scrollHeight: scrollElement.scrollHeight,
                  anchorIndex,
                  anchorOffset,
                };
              }
            }
          }
          const staticCount = count > 0 ? 1 : 0;
          if (leavingVirtual || virtualizer.options.count !== staticCount) {
            virtualizer.setOptions({
              ...virtualizer.options,
              count: staticCount,
              getScrollElement: options.getScrollElement,
              estimateSize: options.estimateSize,
              getItemKey: itemKey,
              scrollMargin,
              rangeExtractor: (range) => (range.count > 0 ? [0] : []),
              onChange: (instance) => {
                untrack(() => options.onChange?.(instance));
              },
            });
            virtualizer._willUpdate();
            if (staticCount > 0) untrack(() => options.onChange?.(virtualizer));
          }
          return;
        }
        staticPrependAnchor = undefined;
        const enteredVirtual = !wasVirtualized;
        wasVirtualized = true;
        if (keptKeys) keepRows(rowsWithKeys(keptKeys, count));
        syncScrollEndThreshold(virtualizer);
        if (keysChanged && virtualizer.itemSizeCache.size > 0) {
          if (count === 0) {
            virtualizer.itemSizeCache.clear();
          } else if (virtualizer.itemSizeCache.size > count) {
            const currentKeys = new Set<VirtualItem["key"]>(keys);
            for (const key of virtualizer.itemSizeCache.keys()) {
              if (!currentKeys.has(key)) virtualizer.itemSizeCache.delete(key);
            }
          } else {
            let overlaps = false;
            for (let index = 0; index < count; index += 1) {
              const key = keys[index];
              if (key !== undefined && virtualizer.itemSizeCache.has(key)) {
                overlaps = true;
                break;
              }
            }
            if (!overlaps) virtualizer.itemSizeCache.clear();
          }
        }
        if (enteredVirtual) {
          measureEnteredRows = true;
          const scrollElement = options.getScrollElement();
          if (scrollElement && previousKeys && previousKeys.length > 0) {
            const nextKeySet = new Set<VirtualItem["key"]>(keys);
            for (const row of scrollElement.querySelectorAll<TItemElement>(".virtual-chat-row[data-index]")) {
              const rawIndex = row.getAttribute("data-index");
              const index = rawIndex === null ? Number.NaN : Number(rawIndex);
              if (!Number.isInteger(index) || index < 0 || index >= previousKeys.length) continue;
              const prevKey = previousKeys[index];
              if (prevKey === undefined || !nextKeySet.has(prevKey)) continue;
              const height = Math.round(row.getBoundingClientRect().height);
              if (height > 0) virtualizer.itemSizeCache.set(prevKey, height);
            }
          }
        }
        virtualizer.setOptions({
          ...virtualizer.options,
          followOnAppend: options.followLatest || options.stickToLatest?.() === false ? false : "auto",
          count,
          getScrollElement: options.getScrollElement,
          estimateSize: options.estimateSize,
          getItemKey: itemKey,
          scrollMargin,
          rangeExtractor: (range) => drawnIndexes(range),
          onChange: (instance) => {
            measureRowsAfterSmoothJump();
            scheduleRefresh();
            untrack(() => options.onChange?.(instance));
          },
        });
        virtualizer._willUpdate();
      });
      scheduleRefresh();
    },
  );

  onCleanup(() => {
    stopDrawingEarlierRows();
    measureEnteredRows = false;
    staticPrependAnchor = undefined;
    unmeasuredRows.clear();
  });

  onSettled(() => {
    const cleanup = virtualizer._didMount();
    virtualizer._willUpdate();
    scheduleRefresh();
    const keepSelectedRows = () => keepRows(selectedRows());
    const releaseUnfocusedRow = () => {
      if (focusKeepsRow) updateKeptRows();
    };
    document.addEventListener("selectionchange", keepSelectedRows);
    document.addEventListener("focusin", releaseUnfocusedRow);
    return () => {
      document.removeEventListener("selectionchange", keepSelectedRows);
      document.removeEventListener("focusin", releaseUnfocusedRow);
      cleanup();
      virtualizer.elementsCache.clear();
      virtualizer.itemSizeCache.clear();
      unmeasuredRows.clear();
      stableItems.clear();
    };
  });

  return {
    getVirtualItems: virtualItems,
    getTotalSize: totalSize,
    isVirtualized: virtualized,
    measureElement: (element) => {
      if (!untrack(virtualized)) {
        if (!element && virtualizer.elementsCache.size > 0) pruneDisconnectedElements();
        return;
      }
      if (!element) {
        pruneDisconnectedElements();
        return;
      }
      unmeasuredRows.add(element);
      if (measureQueued) return;
      measureQueued = true;
      queueMicrotask(measureNewRows);
    },
    scrollMargin: options.scrollMargin,
    itemStart: (index) => {
      if (untrack(virtualized)) return virtualizer.measurementsCache[index]?.start;
      if (index < 0 || index >= untrack(options.count)) return undefined;
      const element = options.getScrollElement();
      const row = element?.querySelector<HTMLElement>(`.virtual-chat-row[data-index="${index}"]`);
      if (element && row) {
        return Math.max(0, row.getBoundingClientRect().top - element.getBoundingClientRect().top + element.scrollTop);
      }
      return untrack(options.scrollMargin) + index * options.estimateSize(index);
    },
    scrollToIndex: (index, scroll) =>
      drawAllRows(() => {
        if (!untrack(virtualized)) {
          const element = options.getScrollElement();
          const row = element?.querySelector<HTMLElement>(`.virtual-chat-row[data-index="${index}"]`);
          if (element && row && typeof element.scrollTo === "function") {
            const top = row.getBoundingClientRect().top - element.getBoundingClientRect().top + element.scrollTop;
            element.scrollTo({ top: Math.max(0, top), behavior: scroll?.smooth ? "smooth" : "auto" });
            return;
          }
        }
        if (scroll?.smooth) smoothJumpPending = true;
        virtualizer.scrollToIndex(index, { align: "start", behavior: scroll?.smooth ? "smooth" : "auto" });
        restartPendingSettle();
      }),
    scrollToOffset: (offset) => {
      if (!untrack(virtualized)) {
        const element = options.getScrollElement();
        if (element && typeof element.scrollTo === "function") {
          element.scrollTo({ top: Math.max(0, offset), behavior: "auto" });
          return;
        }
      }
      virtualizer.scrollToOffset(offset, { align: "start", behavior: "auto" });
      restartPendingSettle();
    },
    firstDrawnIndex: () => drawFrom,
    drawAllRows: () => drawAllRows(),
    noteOpeningScrollWrite: () => {
      const element = options.getScrollElement();
      if (element && drawFrom > 0) reportLiveScrollOffset(element);
    },
  };
}

const HISTORY_BOUNDARY_ROWS = 5;
const HISTORY_BOUNDARY_DISTANCE = 80;

export function chatHistoryBoundaryReached(
  scrollElement: HTMLElement | undefined,
  firstRenderedIndex: number,
  followsLatest = false,
): boolean {
  if (!scrollElement) return false;
  const readerTop = followsLatest ? scrollElement.scrollHeight - scrollElement.clientHeight : scrollElement.scrollTop;
  return readerTop <= HISTORY_BOUNDARY_DISTANCE && firstRenderedIndex <= HISTORY_BOUNDARY_ROWS;
}

export function calculateChatScrollMargin(
  scrollElement: HTMLElement | undefined,
  virtualRoot: HTMLElement | undefined,
): number {
  if (!scrollElement || !virtualRoot) return 0;
  return Math.max(
    0,
    virtualRoot.getBoundingClientRect().top - scrollElement.getBoundingClientRect().top + scrollElement.scrollTop,
  );
}

function withKeptIndexes(drawn: number[], kept: readonly number[], count: number): number[] {
  if (kept.length === 0) return drawn;
  const added = new Set(kept.filter((index) => index >= 0 && index < count && !drawn.includes(index)));
  return added.size === 0 ? drawn : [...drawn, ...added].sort((left, right) => left - right);
}

function virtualItemsEqual(left: VirtualItem, right: VirtualItem): boolean {
  return (
    left.key === right.key &&
    left.index === right.index &&
    left.start === right.start &&
    left.end === right.end &&
    left.size === right.size &&
    left.lane === right.lane
  );
}

type SelectedRows = readonly [first: number, last: number];

function withSelectedRows(range: Range, [first, last]: SelectedRows): number[] {
  const indexes = new Set(defaultRangeExtractor(range));
  for (let index = first; index <= Math.min(last, range.count - 1); index += 1) indexes.add(index);
  return [...indexes].sort((left, right) => left - right);
}

function fallbackStart(count: number, drawFrom: number): number {
  return count <= STATIC_CHAT_LIMIT ? drawFrom : Math.max(0, count - STATIC_CHAT_RETURN);
}

function fallbackItems(
  count: number,
  startIndex: number,
  estimateSize: (index: number) => number,
  getItemKey: (index: number) => string | number,
  scrollMargin: number,
): VirtualItem[] {
  return Array.from({ length: count - startIndex }, (_, offset): VirtualItem => {
    const index = startIndex + offset;
    const size = estimateSize(index);
    const start = scrollMargin + index * size;
    return { key: getItemKey(index), index, start, end: start + size, size, lane: 0 };
  });
}
