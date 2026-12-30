import type { AgentMessage } from "@openbot/ui/data";
import type { VirtualItem } from "@tanstack/virtual-core";
import { createEffect, onCleanup, untrack } from "solid-js";
import { type ChatReadingPlace, chatReadingPlaces } from "../reading-places";

const ROW_WAIT_FRAMES = 30;

export interface ReadingPlaceStoreDeps {
  identity: () => string;
  loaded: () => boolean;
  covered: () => boolean;
  messageFocusPending: () => boolean;
  unreadBoundaryMessageId: () => string | null;
  scrollElement: () => HTMLDivElement | undefined;
  timelineMessages: () => readonly AgentMessage[];
  timelineIndexById: () => ReadonlyMap<VirtualItem["key"], number>;
  scrollToIndex: (index: number) => void;
  followsLatest: () => boolean;
  readerInputSince: (time: number) => boolean;
  leaveLatest: () => void;
  placed: (element: HTMLDivElement) => void;
}

function rowTop(element: HTMLElement, row: HTMLElement): number {
  return row.getBoundingClientRect().top - element.getBoundingClientRect().top;
}

function layoutSize(element: HTMLElement): string {
  return `${element.scrollHeight}:${element.clientHeight}:${element.clientWidth}`;
}

export function createReadingPlaceStore(deps: ReadingPlaceStoreDeps) {
  let shownIdentity: string | undefined;
  let shownCovered = false;
  let placeToRestore: ChatReadingPlace | undefined;
  let shownPlace: ChatReadingPlace | undefined;
  let answerStart: { place: ChatReadingPlace; shownAt: number; scrollTop: number; layout: string } | undefined;
  let restoreFrame: number | undefined;
  let restoreStartedAt: number | undefined;
  let rememberFrame: number | undefined;
  let rememberElement: HTMLElement | undefined;

  function cancelRestore(): void {
    if (restoreFrame !== undefined) cancelAnimationFrame(restoreFrame);
    restoreFrame = undefined;
    restoreStartedAt = undefined;
  }

  function cancelRemember(): void {
    if (rememberFrame !== undefined) cancelAnimationFrame(rememberFrame);
    rememberFrame = undefined;
    rememberElement = undefined;
  }

  onCleanup(() => {
    cancelRestore();
    cancelRemember();
  });

  function drawnRow(element: HTMLElement, rowId: string): HTMLElement | undefined {
    const index = untrack(deps.timelineIndexById).get(rowId);
    return element.querySelector<HTMLElement>(`.virtual-chat-row[data-index="${index}"]`) ?? undefined;
  }

  function firstVisiblePlace(
    element: HTMLElement,
    scrollerTop = element.getBoundingClientRect().top,
  ): ChatReadingPlace | undefined {
    const rows = untrack(deps.timelineMessages);
    const rowElements = element.querySelectorAll<HTMLElement>(".virtual-chat-row[data-index]");
    if (rowElements.length === 0) return undefined;
    if (element.querySelector(".virtual-chat-list:not(.virtual-chat-list-static)") !== null) {
      for (const row of rowElements) {
        const rect = row.getBoundingClientRect();
        const rowId = rows[Number(row.dataset.index)]?.id;
        if (rect.bottom > scrollerTop && rowId) return { rowId, offset: rect.top - scrollerTop };
      }
      return undefined;
    }
    let low = 0;
    let high = rowElements.length;
    let foundIndex = -1;
    let foundRect: DOMRect | undefined;
    while (low < high) {
      const mid = (low + high) >>> 1;
      const row = rowElements[mid];
      if (!row) break;
      const rect = row.getBoundingClientRect();
      if (rect.bottom > scrollerTop) {
        foundIndex = mid;
        foundRect = rect;
        high = mid;
      } else {
        low = mid + 1;
      }
    }
    if (foundIndex < 0) return undefined;
    for (let index = foundIndex; index < rowElements.length; index += 1) {
      const row = rowElements[index];
      if (!row) continue;
      const rowId = rows[Number(row.dataset.index)]?.id;
      if (!rowId) continue;
      const rect = index === foundIndex && foundRect ? foundRect : row.getBoundingClientRect();
      if (rect.bottom > scrollerTop) return { rowId, offset: rect.top - scrollerTop };
    }
    return undefined;
  }

  function markAnswerStart(element: HTMLElement, place: ChatReadingPlace, shownAt: number): void {
    answerStart = { place, shownAt, scrollTop: element.scrollTop, layout: layoutSize(element) };
  }

  function staysAtAnswerStart(element: HTMLElement, place: ChatReadingPlace, scrollerTop: number): boolean {
    if (!answerStart) return false;
    const { place: marked, shownAt, scrollTop, layout } = answerStart;
    const row = drawnRow(element, marked.rowId);
    const rowStays = row !== undefined && Math.abs(row.getBoundingClientRect().top - scrollerTop - marked.offset) <= 1;
    if (layout !== layoutSize(element) && !deps.readerInputSince(shownAt)) markAnswerStart(element, place, shownAt);
    else if (rowStays) markAnswerStart(element, marked, shownAt);
    else if (Math.abs(element.scrollTop - scrollTop) > 1) answerStart = undefined;
    return answerStart !== undefined;
  }

  function showAnswerStart(element: HTMLElement, start: number): void {
    cancelRemember();
    element.scrollTop = start;
    const scrollerTop = element.getBoundingClientRect().top;
    const place = firstVisiblePlace(element, scrollerTop);
    if (place) markAnswerStart(element, place, performance.now());
    rememberNow(element, place, scrollerTop);
  }

  function leaveAnswerStart(): void {
    answerStart = undefined;
  }

  function forget(): void {
    cancelRestore();
    cancelRemember();
    placeToRestore = undefined;
    shownPlace = undefined;
    leaveAnswerStart();
    if (shownIdentity !== undefined) chatReadingPlaces.write(shownIdentity, undefined);
  }

  function rememberNow(
    element: HTMLElement,
    precomputedPlace?: ChatReadingPlace,
    precomputedScrollerTop?: number,
  ): void {
    const identity = shownIdentity;
    if (identity === undefined || identity !== untrack(deps.identity) || placeToRestore) return;
    if (untrack(deps.covered) || !untrack(deps.loaded)) return;
    if (deps.followsLatest()) {
      shownPlace = undefined;
      leaveAnswerStart();
      chatReadingPlaces.write(identity, undefined);
      return;
    }
    const scrollerTop = precomputedScrollerTop ?? element.getBoundingClientRect().top;
    const place = precomputedPlace ?? firstVisiblePlace(element, scrollerTop);
    if (!place) return;
    shownPlace = place;
    chatReadingPlaces.write(identity, staysAtAnswerStart(element, place, scrollerTop) ? undefined : place);
  }

  function remember(element: HTMLElement): void {
    if (placeToRestore && restoreStartedAt !== undefined && deps.readerInputSince(restoreStartedAt)) {
      cancelRestore();
      placeToRestore = undefined;
    }
    const identity = shownIdentity;
    if (identity === undefined || identity !== untrack(deps.identity) || placeToRestore) return;
    if (untrack(deps.covered) || !untrack(deps.loaded)) return;
    if (deps.followsLatest()) {
      cancelRemember();
      shownPlace = undefined;
      leaveAnswerStart();
      chatReadingPlaces.write(identity, undefined);
      return;
    }
    rememberElement = element;
    if (rememberFrame !== undefined) return;
    rememberFrame = requestAnimationFrame(() => {
      rememberFrame = undefined;
      const target = rememberElement;
      rememberElement = undefined;
      if (target) rememberNow(target);
    });
  }

  function restore(place: ChatReadingPlace, frame: number, settling: boolean, startedAt: number): void {
    if (deps.readerInputSince(startedAt)) {
      restoreStartedAt = undefined;
      placeToRestore = undefined;
      return;
    }
    restoreStartedAt = startedAt;
    restoreFrame = requestAnimationFrame(() => {
      restoreFrame = undefined;
      const element = deps.scrollElement();
      const index = untrack(deps.timelineIndexById).get(place.rowId);
      if (placeToRestore !== place) return;
      if (!element || index === undefined || frame > ROW_WAIT_FRAMES || deps.readerInputSince(startedAt)) {
        restoreStartedAt = undefined;
        placeToRestore = undefined;
        return;
      }
      deps.leaveLatest();
      const row = element.querySelector<HTMLElement>(`.virtual-chat-row[data-index="${index}"]`);
      if (!row) {
        deps.scrollToIndex(index);
        restore(place, frame + 1, settling, startedAt);
        return;
      }
      element.scrollTop += rowTop(element, row) - place.offset;
      deps.placed(element);
      if (settling) {
        restoreStartedAt = undefined;
        placeToRestore = undefined;
      } else {
        restore(place, frame + 1, true, startedAt);
      }
    });
  }

  createEffect(
    () => ({
      identity: deps.identity(),
      covered: deps.covered(),
      focusing: deps.messageFocusPending(),
      ready: deps.loaded() && deps.timelineMessages().length > 0,
      unread: deps.unreadBoundaryMessageId() !== null,
      indexes: deps.timelineIndexById(),
    }),
    ({ identity, covered, focusing, ready, unread, indexes }) => {
      const uncovered = shownCovered && !covered;
      shownCovered = covered;
      const opened = identity !== shownIdentity;
      if (opened || uncovered) {
        shownIdentity = identity;
        cancelRestore();
        cancelRemember();
        if (opened) shownPlace = chatReadingPlaces.read(identity);
        placeToRestore = shownPlace;
      }
      if (focusing) {
        cancelRestore();
        cancelRemember();
        placeToRestore = undefined;
        return;
      }
      const place = placeToRestore;
      if (!place || covered || !ready || restoreFrame !== undefined) return;
      if (unread || !indexes.has(place.rowId)) {
        placeToRestore = undefined;
        return;
      }
      restore(place, 0, false, performance.now());
    },
  );

  return { remember, showAnswerStart, leaveAnswerStart, forget };
}
