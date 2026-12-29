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

const STATIC_CHAT_LIMIT = 100;
const STATIC_CHAT_RETURN = 10;
const LATEST_ROWS_FIRST = 10;
const EARLIER_ROWS_PER_FRAME = 5;
const SCROLL_END_THRESHOLD = 80;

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
  let itemKeys = "";
  let itemKey = options.getItemKey;
  let reportScrollOffset: ((offset: number, isScrolling: boolean) => void) | undefined;
  let virtualizerWriteUnread = false;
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
  let pruneQueued = false;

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

  const measureNewRows = (): void => {
    measureQueued = false;
    pruneDisconnectedElements();
    for (const element of unmeasuredRows) if (element.isConnected) virtualizer.measureElement(element);
    unmeasuredRows.clear();
  };

  const drawRowsFrom = (index: number): void => {
    const element = options.getScrollElement();
    const distanceFromEnd = element ? element.scrollHeight - element.scrollTop : undefined;
    drawFrom = index;
    flush(refresh);
    const drawnHeights = [...unmeasuredRows]
      .filter((row) => row.isConnected)
      .map((row) => [row, Math.round(row.getBoundingClientRect().height)] as const);
    measureNewRows();
    for (const [row, height] of drawnHeights) virtualizer.resizeItem(virtualizer.indexFromElement(row), height);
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

  const opensOtherRows = (count: number): boolean => {
    if (!drawsLatestFirst() || count <= LATEST_ROWS_FIRST || untrack(virtualized)) return false;
    const checkedRows = drawFrom > 0 ? count : count - LATEST_ROWS_FIRST;
    return !Array.from({ length: checkedRows }, (_, index) => options.getItemKey(index)).some((key) =>
      stableItems.has(key),
    );
  };

  const keepsDrawnLatestRows = (previousKeys: string, keys: string, count: number): boolean =>
    count > 0 &&
    keys.length < previousKeys.length &&
    previousKeys.endsWith(`\n${keys}`) &&
    stableItems.has(options.getItemKey(count - 1));

  const drawLatestRowsFirst = (count: number): void => {
    stopDrawingEarlierRows();
    drawFrom = latestRowsStart(count);
    drawFrame = requestAnimationFrame(() => {
      drawFrame = requestAnimationFrame(drawEarlierRows);
    });
  };

  const refresh = (): void => {
    pruneDisconnectedElements();
    const measured = [...virtualizer.getVirtualItems()];
    const count = options.count();
    const isVirtualized = untrack(virtualized);
    if (isVirtualized) stopDrawingEarlierRows();
    drawFrom = Math.min(drawFrom, latestRowsStart(count));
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
    setTotalSize(virtualizer.getTotalSize() || count * options.estimateSize(0));
    if (virtualizer.elementsCache.size > nextItems.length) schedulePrune();
  };

  const scheduleRefresh = (): void => {
    if (refreshQueued) return;
    refreshQueued = true;
    queueMicrotask(() => {
      refreshQueued = false;
      refresh();
    });
  };

  let keptRows: SelectedRows | undefined;
  let keptKeys: readonly [VirtualItem["key"], VirtualItem["key"]] | undefined;
  let keptPageIndexes: readonly number[] = [];

  const drawnIndexes = (range: Range): number[] =>
    withKeptIndexes(
      keptRows ? withSelectedRows(range, keptRows) : defaultRangeExtractor(range),
      [...keptPageIndexes, ...focusedRow(range.count)],
      range.count,
    );

  let focusKeepsRow = false;

  const focusedRow = (count: number): readonly number[] => {
    const focused = document.activeElement;
    const kept = [...virtualizer.elementsCache].find(([, element]) => element.contains(focused));
    focusKeepsRow = kept !== undefined;
    return (kept && untrack(() => rowsWithKeys([kept[0], kept[0]], count))?.slice(0, 1)) ?? [];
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

  let drawnRowsVersion: unknown;

  createEffect(
    () => {
      const count = options.count();
      return {
        count,
        keys: Array.from({ length: count }, (_, index) => String(options.getItemKey(index))).join("\n"),
        scrollMargin: options.scrollMargin(),
        kept: options.keptIndexes?.() ?? [],
      };
    },
    ({ count, keys, scrollMargin, kept }) => {
      untrack(() => {
        keptPageIndexes = kept;
        const previousKeys = itemKeys;
        const keysChanged = keys !== itemKeys;
        if (keysChanged) {
          itemKeys = keys;
          itemKey = (index) => options.getItemKey(index);
        }
        const rowsVersion = `${count}:${keys}`;
        if (
          rowsVersion !== drawnRowsVersion &&
          !keepsDrawnLatestRows(previousKeys, keys, count) &&
          opensOtherRows(count)
        )
          drawLatestRowsFirst(count);
        drawnRowsVersion = rowsVersion;
        if (keptKeys) keepRows(rowsWithKeys(keptKeys, count));
        syncScrollEndThreshold(virtualizer);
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
            scheduleRefresh();
            untrack(() => options.onChange?.(instance));
          },
        });
        if (keysChanged && virtualizer.itemSizeCache.size > 0) {
          if (count === 0) {
            virtualizer.itemSizeCache.clear();
          } else if (virtualizer.itemSizeCache.size > count) {
            const currentKeys = new Set<VirtualItem["key"]>();
            for (let index = 0; index < count; index += 1) currentKeys.add(options.getItemKey(index));
            for (const key of virtualizer.itemSizeCache.keys()) {
              if (!currentKeys.has(key)) virtualizer.itemSizeCache.delete(key);
            }
          } else {
            let overlaps = false;
            for (let index = 0; index < count; index += 1) {
              if (virtualizer.itemSizeCache.has(options.getItemKey(index))) {
                overlaps = true;
                break;
              }
            }
            if (!overlaps) virtualizer.itemSizeCache.clear();
          }
        }
        virtualizer._willUpdate();
      });
      scheduleRefresh();
    },
  );

  onCleanup(() => {
    stopDrawingEarlierRows();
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
    itemStart: (index) => virtualizer.measurementsCache[index]?.start,
    scrollToIndex: (index, scroll) =>
      drawAllRows(() =>
        virtualizer.scrollToIndex(index, { align: "start", behavior: scroll?.smooth ? "smooth" : "auto" }),
      ),
    scrollToOffset: (offset) => virtualizer.scrollToOffset(offset, { align: "start", behavior: "auto" }),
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
