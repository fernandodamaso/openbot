import type { ConversationHistoryDate } from "@openbot/contracts/ipc";
import { markdownPreviewText } from "@openbot/contracts/markdown-preview-text";
import { Button } from "@openbot/ui";
import { useText } from "@openbot/ui/text";
import { prefersReducedMotion } from "@openbot/ui/utils";
import { Portal } from "@solidjs/web";
import { createEffect, createMemo, createSignal, createStore, For, onSettled, Show, untrack } from "solid-js";
import { type DayMarkerOptions, dayDateLabel } from "./chat-day-markers";
import type { ChatVirtualizer } from "./createChatVirtualizer";

const JUMP_MS = 450;

const NEAR_PX = 80;

const MIN_SECTIONS = 2;

const MARKER_BUFFER = 5;

const LABEL_LENGTH = 160;

const UNLOADED_AFTER_PX = 10_000;

const POINTER_REST_PX = 4;

const CARD_CLOSE_FALLBACK_MS = 380;

export interface ChatScrollSection {
  key: string;
  label: string;
  reply?: string;
  start: number | undefined;
  row?: number;
  date?: ConversationHistoryDate;
}

export interface ChatScrollRow {
  id: string;
}

export interface ChatScrollQuestion {
  index: number;
  key: string;
  label: string;
  reply?: string;
}

export interface UnloadedHistory {
  count: number;
  oldestAt?: string | undefined;
}

export interface HistoryDates {
  older: readonly ConversationHistoryDate[];
  newer: readonly ConversationHistoryDate[];
}

export function unloadedHistory(
  page: { olderCount?: number | undefined; oldestAt?: string | undefined } | null | undefined,
): UnloadedHistory | undefined {
  return page?.olderCount ? { count: page.olderCount, oldestAt: page.oldestAt } : undefined;
}

export function chatScrollQuestions<Row extends ChatScrollRow>(
  rows: readonly Row[],
  question: (row: Row) => string | undefined,
  labels: Map<string, string>,
  reply?: (row: Row) => string | undefined,
): { questions: ChatScrollQuestion[]; labels: Map<string, string> } {
  const questions: ChatScrollQuestion[] = [];
  const next = new Map<string, string>();
  const plain = (source: string | undefined): string | undefined => {
    const text = source?.slice(0, LABEL_LENGTH * 4);
    if (!text) return undefined;
    const label = next.get(text) ?? labels.get(text) ?? markdownPreviewText(text).slice(0, LABEL_LENGTH);
    next.set(text, label);
    return label || undefined;
  };
  let current: ChatScrollQuestion | undefined;
  rows.forEach((row, index) => {
    const text = question(row);
    if (text !== undefined) {
      const label = plain(text);
      current = label ? { index, key: row.id, label } : undefined;
      if (current) questions.push(current);
      return;
    }
    if (!reply || !current || current.reply) return;
    const answer = plain(reply(row));
    if (answer) current.reply = answer;
  });
  return { questions, labels: next };
}

function dateSections(
  dates: readonly ConversationHistoryDate[],
  start: (index: number) => number,
  text: Required<Pick<DayMarkerOptions, "t" | "format">>,
): ChatScrollSection[] {
  const now = new Date();
  const sections: ChatScrollSection[] = [];
  dates.forEach((date, index) => {
    const label = dayDateLabel(new Date(date.at), now, text);
    if (sections.at(-1)?.label === label) return;
    sections.push({ key: `date:${date.messageId}`, label, start: start(index), date });
  });
  return sections;
}

export function chatScrollSections(input: {
  questions: readonly ChatScrollQuestion[];
  rowCount: number;
  storedCount: number;
  itemStart: (index: number) => number | undefined;
  totalSize: number;
  unloaded: UnloadedHistory | undefined;
  dates?: HistoryDates | undefined;
  text: Required<Pick<DayMarkerOptions, "t" | "format">>;
}): ChatScrollSection[] {
  const loaded: ChatScrollSection[] = input.questions.map((question) => ({
    key: question.key,
    label: question.label,
    ...(question.reply ? { reply: question.reply } : {}),
    start: input.itemStart(question.index),
    row: question.index,
  }));
  const unloaded = input.unloaded;
  const firstStart = input.itemStart(0) ?? 0;
  const newer = dateSections(
    input.dates?.newer ?? [],
    (index) => firstStart + input.totalSize + UNLOADED_AFTER_PX + index,
    input.text,
  );
  if (!unloaded || unloaded.count === 0 || input.rowCount === 0 || input.storedCount === 0) {
    const first = loaded[0];
    if (first && first.start !== undefined) first.start = Math.min(first.start, firstStart);
    return [...loaded, ...newer];
  }
  const heightPerMessage = input.totalSize / input.storedCount;
  const unloadedHeight = unloaded.count * heightPerMessage;
  const older = input.dates?.older ?? [];
  if (older.length > 0) {
    const start = (index: number) => firstStart - (unloadedHeight * (older.length - index)) / older.length;
    return [...dateSections(older, start, input.text), ...loaded, ...newer];
  }
  const { t, format } = input.text;
  const oldest = unloaded.oldestAt ? new Date(unloaded.oldestAt) : undefined;
  const earlier: ChatScrollSection = {
    key: "",
    label:
      oldest && !Number.isNaN(oldest.getTime())
        ? t("chat.scrollRail.earlierSince", { date: format.date(oldest, { month: "short", day: "numeric" }) })
        : t("chat.scrollRail.earlier"),
    start: firstStart - unloadedHeight,
  };
  return [earlier, ...loaded, ...newer];
}

interface CardPlace {
  key: string;
  top: number;
  left: number;
  right: number;
}

interface RailState {
  shown: boolean;
  height: number;
  inset: number;
  active: number;
}

export interface ChatScrollRailProps {
  scrollElement: () => HTMLElement | undefined;
  sections: () => readonly ChatScrollSection[];
  totalSize?: () => number;
  onJump: (section: number) => void;
}

function sameScrollQuestions(left: readonly ChatScrollQuestion[], right: readonly ChatScrollQuestion[]): boolean {
  return (
    left.length === right.length &&
    left.every(
      (item, index) =>
        item.key === right[index]?.key &&
        item.index === right[index]?.index &&
        item.label === right[index]?.label &&
        item.reply === right[index]?.reply,
    )
  );
}

function sameScrollSections(left: readonly ChatScrollSection[], right: readonly ChatScrollSection[]): boolean {
  return (
    left.length === right.length &&
    left.every(
      (item, index) =>
        item.key === right[index]?.key &&
        item.label === right[index]?.label &&
        item.reply === right[index]?.reply &&
        item.row === right[index]?.row &&
        item.start === right[index]?.start,
    )
  );
}

export function createChatScrollRail<Row extends ChatScrollRow>(options: {
  rows: () => readonly Row[];
  question: (row: Row) => string | undefined;
  reply?: (row: Row) => string | undefined;
  storedCount?: () => number;
  unloaded: () => UnloadedHistory | undefined;
  dates?: () => HistoryDates | undefined;
  virtualizer: Pick<ChatVirtualizer<Element>, "itemStart" | "scrollToIndex" | "getTotalSize">;
  onLoadOlder: () => void;
  onOpenDate?: (date: ConversationHistoryDate) => void;
  onJump: () => void;
}): { ref: (element: HTMLElement) => void; props: ChatScrollRailProps } {
  const { t, format } = useText();
  const [scrollElement, setScrollElement] = createSignal<HTMLElement>();
  let labels = new Map<string, string>();
  const questions = createMemo(
    () => {
      const read = chatScrollQuestions(options.rows(), options.question, labels, options.reply);
      labels = read.labels;
      return read.questions;
    },
    { equals: sameScrollQuestions },
  );
  const totalSize = () => options.virtualizer.getTotalSize();
  const sections = createMemo(
    () => {
      const rowCount = options.rows().length;
      return chatScrollSections({
        questions: questions(),
        rowCount,
        storedCount: options.storedCount?.() ?? rowCount,
        itemStart: options.virtualizer.itemStart,
        totalSize: totalSize(),
        unloaded: options.unloaded(),
        dates: options.dates?.(),
        text: { t, format },
      });
    },
    { equals: sameScrollSections },
  );
  const onJump = (index: number) => {
    const section = sections()[index];
    if (!section) return;
    options.onJump();
    if (section.date) {
      options.onOpenDate?.(section.date);
      return;
    }
    if (section.row === undefined) {
      options.virtualizer.scrollToIndex(0);
      options.onLoadOlder();
      return;
    }
    options.virtualizer.scrollToIndex(section.row, { smooth: !prefersReducedMotion() });
  };
  return { ref: setScrollElement, props: { scrollElement, sections, totalSize, onJump } };
}

export function ChatScrollRail(props: ChatScrollRailProps) {
  const { t } = useText();
  const [rail, setRail] = createStore<RailState>({
    shown: false,
    height: 0,
    inset: 0,
    active: 0,
  });
  const [held, setHeld] = createSignal(false);
  const [near, setNear] = createSignal(false);
  const [card, setCard] = createSignal<CardPlace>();
  const [cardMounted, setCardMounted] = createSignal(false);
  const [focusedIndex, setFocusedIndex] = createSignal(-1);
  const [viewport, setViewport] = createStore({ pitch: 0, height: 0, offset: 0 });

  let nav: HTMLElement | undefined;
  let track: HTMLElement | undefined;
  let frame = 0;
  let relayout = true;
  let drawn: number | undefined;
  let jump: { from: number; startedAt: number } | undefined;
  let update = () => {};
  let opened: string | undefined;
  let restingAt: { x: number; y: number } | undefined;
  let cachedPitch = 0;
  let cardCloseTimer: number | undefined;
  const clearCardCloseTimer = () => {
    if (cardCloseTimer !== undefined) {
      window.clearTimeout(cardCloseTimer);
      cardCloseTimer = undefined;
    }
  };
  const schedule = (layout: boolean) => {
    if (layout) relayout = true;
    if (frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      update();
    });
  };

  createEffect(
    () => props.scrollElement(),
    (element) => {
      clearCardCloseTimer();
      setHeld(false);
      setNear(false);
      setCard(undefined);
      setCardMounted(false);
      opened = undefined;
      drawn = undefined;
      jump = undefined;
      cachedPitch = 0;
      relayout = true;
      if (!element) return;
      let inset: number | undefined;

      let nearBox: DOMRect | undefined;
      let lastHeight = -1;
      let lastContent = -1;
      let lastSections: readonly ChatScrollSection[] | undefined;
      let currentShown = untrack(() => rail.shown);
      let currentHeight = untrack(() => rail.height);
      let currentInset = untrack(() => rail.inset);

      let geometry: { starts: number[]; ends: number[]; lastScroll: number; height: number } | undefined;
      const layout = () => {
        const height = element.clientHeight;
        const content = element.scrollHeight;
        const sections = untrack(props.sections);
        if (height === lastHeight && content === lastContent && sections === lastSections && geometry !== undefined) {
          return;
        }
        lastHeight = height;
        lastContent = content;
        lastSections = sections;
        nearBox = undefined;
        const lastScroll = Math.max(0, content - height);
        if (lastScroll === 0 || sections.length < MIN_SECTIONS) {
          geometry = undefined;
          setHeld(false);
          setCard(undefined);
          if (currentShown) {
            currentShown = false;
            setRail((state) => {
              state.shown = false;
            });
          }
          return;
        }
        const starts: number[] = [];
        for (const section of sections) {
          const previous = starts.at(-1);
          starts.push(Math.max(section.start ?? previous ?? 0, previous ?? Number.NEGATIVE_INFINITY));
        }
        const ends = [...starts.slice(1), content];
        geometry = { starts, ends, lastScroll, height };
        inset ??= Number.parseFloat(getComputedStyle(element).paddingInlineEnd) || 0;
        const railInset = inset;
        if (!currentShown || currentHeight !== height || currentInset !== railInset) {
          currentShown = true;
          currentHeight = height;
          currentInset = railInset;
          setRail((state) => {
            state.shown = true;
            state.height = height;
            state.inset = railInset;
          });
        }
      };

      update = () => {
        if (relayout) {
          relayout = false;
          layout();
        }
        if (!geometry) return;
        const { starts, ends, lastScroll, height } = geometry;
        const reading = element.scrollTop + height * (element.scrollTop / Math.max(1, lastScroll));
        const openedIndex =
          opened === undefined ? -1 : untrack(props.sections).findIndex((section) => section.key === opened);
        const target =
          openedIndex >= 0
            ? Math.min(Math.max(element.scrollTop, starts[openedIndex] ?? 0), ends[openedIndex] ?? reading)
            : reading;
        let position = target;
        if (jump) {
          const progress = Math.min(1, (performance.now() - jump.startedAt) / JUMP_MS);
          if (progress < 1) {
            position = jump.from + (target - jump.from) * easeInOut(progress);
            schedule(false);
          } else jump = undefined;
        }
        drawn = position;
        setRail((state) => {
          state.active = openedIndex >= 0 && position === target ? openedIndex : lastSectionIndexAt(starts, position);
        });
      };

      const onInput = () => {
        opened = undefined;
        jump = undefined;
        schedule(false);
      };
      const onScroll = () => {
        if (opened !== undefined && !held() && !nav?.contains(document.activeElement)) opened = undefined;
        schedule(false);
      };
      const onPointerMove = (event: PointerEvent) => {
        if (event.pointerType === "touch" || !nav) return;
        nearBox ??= nav.getBoundingClientRect();
        const box = nearBox;
        const dx = Math.max(box.left - event.clientX, 0, event.clientX - box.right);
        const dy = Math.max(box.top - event.clientY, 0, event.clientY - box.bottom);
        setNear(dx <= NEAR_PX && dy <= NEAR_PX);
      };
      const onPointerLeave = () => setNear(false);
      const onKey = (event: KeyboardEvent) => {
        if (SCROLL_KEYS.has(event.key) && !editable(event.target)) onInput();
      };

      element.addEventListener("scroll", onScroll, { passive: true });
      element.addEventListener("wheel", onInput, { passive: true });
      element.addEventListener("touchmove", onInput, { passive: true });
      element.addEventListener("keydown", onKey);
      element.addEventListener("pointermove", onPointerMove, { passive: true });
      element.addEventListener("pointerleave", onPointerLeave);
      const resizes = new ResizeObserver(() => {
        inset = undefined;
        nearBox = undefined;
        cachedPitch = 0;
        lastHeight = -1;
        lastContent = -1;
        schedule(true);
      });
      resizes.observe(element);
      schedule(true);

      return () => {
        if (frame) {
          cancelAnimationFrame(frame);
          frame = 0;
        }
        clearCardCloseTimer();
        element.removeEventListener("scroll", onScroll);
        element.removeEventListener("wheel", onInput);
        element.removeEventListener("touchmove", onInput);
        element.removeEventListener("keydown", onKey);
        element.removeEventListener("pointermove", onPointerMove);
        element.removeEventListener("pointerleave", onPointerLeave);
        resizes.disconnect();
      };
    },
  );

  createEffect(
    () => {
      props.sections();
      props.totalSize?.();
    },
    () => schedule(true),
  );

  createEffect(
    () => (rail.shown ? rail.height : 0),
    (height) => {
      if (!height || !track) {
        setFocusedIndex(-1);
        return;
      }
      if (!(cachedPitch > 0)) {
        cachedPitch = Number.parseFloat(getComputedStyle(track).getPropertyValue("--chat-scroll-rail-pitch")) || 0;
      }
      if (!(cachedPitch > 0)) return;
      const pitch = cachedPitch;
      const trackHeight = track.clientHeight;
      const offset = track.scrollTop;
      setViewport(() => ({ pitch, height: trackHeight, offset }));
    },
  );

  const count = createMemo(() => props.sections().length);
  createEffect(
    () => ({ shown: rail.shown, index: rail.active, pitch: viewport.pitch, height: viewport.height, size: count() }),
    ({ shown, index, pitch, height, size }) => {
      if (!shown || !track || !pitch || !height || index >= size) return;
      const top = index * pitch;
      const target = Math.max(top + pitch - height, Math.min(top, track.scrollTop));
      if (track.scrollTop !== target) track.scrollTop = target;
      const offset = track.scrollTop;
      setViewport((state) => {
        state.offset = offset;
      });
    },
  );

  onSettled(() => () => {
    if (frame) {
      cancelAnimationFrame(frame);
      frame = 0;
    }
    clearCardCloseTimer();
  });

  const placeCard = (key: string) => {
    const index = props.sections().findIndex((section) => section.key === key);
    if (!nav || !track || index < 0) {
      setCard(undefined);
      return;
    }
    const box = nav.getBoundingClientRect();
    const padding = Math.max(0, (box.height - count() * viewport.pitch) / 2);
    const top = box.top + padding + (index + 0.5) * viewport.pitch - track.scrollTop;
    setCard({ key, top, left: box.left, right: box.right });
  };
  const pointAt = (event: PointerEvent, key: string) => {
    if (restingAt && Math.hypot(event.clientX - restingAt.x, event.clientY - restingAt.y) < POINTER_REST_PX) return;
    restingAt = undefined;
    if (card()?.key !== key) placeCard(key);
  };
  const closeCard = (key: string) => {
    if (card()?.key === key) setCard(undefined);
  };
  const onTrackScroll = () => {
    if (!track) return;
    const offset = track.scrollTop;
    setViewport((state) => {
      state.offset = offset;
    });
    const open = card();
    if (open) placeCard(open.key);
  };
  const leaveRail = () => {
    setHeld(false);
    restingAt = undefined;
    const key = props.sections()[focusedIndex()]?.key;
    if (key !== undefined && nav?.querySelector(":focus-visible")) placeCard(key);
    else setCard(undefined);
  };
  createEffect(
    () => card() !== undefined,
    (open) => {
      clearCardCloseTimer();
      if (open) {
        setCardMounted(true);
        const onKey = (event: KeyboardEvent) => {
          if (event.key === "Escape") setCard(undefined);
        };
        document.addEventListener("keydown", onKey);
        return () => document.removeEventListener("keydown", onKey);
      }
      if (!untrack(cardMounted)) return;
      if (prefersReducedMotion()) {
        setCardMounted(false);
        return;
      }
      cardCloseTimer = window.setTimeout(() => {
        cardCloseTimer = undefined;
        if (!untrack(card)) setCardMounted(false);
      }, CARD_CLOSE_FALLBACK_MS);
    },
  );
  const shownCard = createMemo<(CardPlace & { label: string; reply: string | undefined }) | undefined>((last) => {
    const open = card();
    const section = open ? props.sections().find((item) => item.key === open.key) : undefined;
    return open && section ? { ...open, label: section.label, reply: section.reply } : last;
  });
  const openIndex = createMemo(() => {
    const key = card()?.key;
    return key === undefined ? -1 : props.sections().findIndex((section) => section.key === key);
  });
  const openDistance = (index: number) => {
    const open = openIndex();
    const distance = Math.abs(index - open);
    return open >= 0 && (distance === 1 || distance === 2) ? String(distance) : undefined;
  };
  const state = (index: number) => {
    if (index === rail.active) return "active";
    return index < rail.active ? "read" : "unread";
  };
  const drawnRows = createMemo<{ index: number; gap: number }[]>(
    () => {
      const total = count();
      if (total === 0) return [];
      const focused = focusedIndex();
      const indexes = new Set<number>([0, total - 1]);
      if (rail.active >= 0 && rail.active < total) indexes.add(rail.active);
      const open = openIndex();
      if (open >= 0) {
        for (let offset = -2; offset <= 2; offset += 1) {
          const neighbor = open + offset;
          if (neighbor >= 0 && neighbor < total) indexes.add(neighbor);
        }
      }
      if (focused >= 0) {
        for (const index of [focused - 1, focused, focused + 1]) {
          if (index >= 0 && index < total) indexes.add(index);
        }
      }
      if (viewport.pitch > 0) {
        const start = Math.max(0, Math.floor(viewport.offset / viewport.pitch) - MARKER_BUFFER);
        const end = Math.min(total, Math.ceil((viewport.offset + viewport.height) / viewport.pitch) + MARKER_BUFFER);
        for (let index = start; index < end; index += 1) indexes.add(index);
      }
      const sorted = [...indexes].sort((left, right) => left - right);
      let previous = -1;
      return sorted.map((index) => {
        const gap = index - previous - 1;
        previous = index;
        return { index, gap };
      });
    },
    {
      equals: (left, right) =>
        left.length === right.length &&
        left.every((item, index) => item.index === right[index]?.index && item.gap === right[index]?.gap),
    },
  );

  return (
    <Show when={rail.shown}>
      <div
        class="chat-scroll-rail"
        data-near={near() ? "" : undefined}
        style={{
          height: `${rail.height}px`,
          "margin-bottom": `${-rail.height}px`,
          "--chat-scroll-rail-inset": `${rail.inset}px`,
        }}
      >
        <nav
          ref={(element) => {
            nav = element;
          }}
          class="chat-scroll-rail-nav"
          aria-label={t("chat.scrollRail.label")}
          onPointerEnter={() => setHeld(true)}
          onPointerLeave={leaveRail}
        >
          <div
            ref={(element) => {
              track = element;
            }}
            class="chat-scroll-rail-track"
            onScroll={onTrackScroll}
          >
            <ol class="chat-scroll-rail-list">
              <For each={drawnRows()} keyed={(row) => row.index}>
                {(row) => {
                  const index = untrack(row).index;
                  const section = () => props.sections()[index];
                  const markerState = createMemo(() => state(index));
                  const markerOpen = createMemo(() => {
                    const current = section();
                    return current !== undefined && card()?.key === current.key;
                  });
                  const markerOpenDistance = createMemo(() => openDistance(index));
                  const markerAriaCurrent = () => (markerState() === "active" ? "location" : undefined);
                  return (
                    <li
                      class="chat-scroll-rail-item"
                      aria-setsize={count()}
                      aria-posinset={index + 1}
                      data-state={markerState()}
                      data-open={markerOpen() ? "" : undefined}
                      data-open-distance={markerOpenDistance()}
                      style={
                        row().gap > 0
                          ? { "margin-block-start": `calc(${row().gap} * var(--chat-scroll-rail-pitch))` }
                          : undefined
                      }
                    >
                      <Show when={section()}>
                        {(current) => (
                          <Button
                            variant="link"
                            type="button"
                            class="chat-scroll-rail-link"
                            aria-label={current().label}
                            aria-current={markerAriaCurrent()}
                            onPointerEnter={(event) => pointAt(event, current().key)}
                            onPointerMove={(event) => {
                              if (restingAt) pointAt(event, current().key);
                            }}
                            onFocus={() => {
                              setFocusedIndex(index);
                              placeCard(current().key);
                            }}
                            onBlur={(event) => {
                              const windowLeft = document.activeElement === event.currentTarget;
                              const staysInRail =
                                event.relatedTarget instanceof Node && nav?.contains(event.relatedTarget);
                              if (!windowLeft && !staysInRail) setFocusedIndex(-1);
                              closeCard(current().key);
                            }}
                            onClick={(event) => {
                              opened = current().key;
                              if (current().row === undefined) {
                                restingAt = { x: event.clientX, y: event.clientY };
                                setCard(undefined);
                              }
                              jump =
                                drawn === undefined || prefersReducedMotion()
                                  ? undefined
                                  : { from: drawn, startedAt: performance.now() };
                              schedule(false);
                              props.onJump(index);
                            }}
                          >
                            <span class="chat-scroll-rail-tick" aria-hidden="true" />
                          </Button>
                        )}
                      </Show>
                    </li>
                  );
                }}
              </For>
            </ol>
          </div>
        </nav>
        <Show when={cardMounted()}>
          <Portal>
            <div
              class="chat-scroll-rail-card"
              aria-hidden="true"
              data-open={card() ? "" : undefined}
              data-closing={card() ? undefined : ""}
              style={{
                "--chat-scroll-rail-card-top": `${shownCard()?.top ?? 0}px`,
                "--chat-scroll-rail-card-left": `${shownCard()?.left ?? 0}px`,
                "--chat-scroll-rail-card-right": `${shownCard()?.right ?? 0}px`,
              }}
              onTransitionEnd={(event) => {
                if (event.target === event.currentTarget && event.propertyName === "opacity" && !card()) {
                  clearCardCloseTimer();
                  setCardMounted(false);
                }
              }}
            >
              <Show when={shownCard()}>
                {(open) => (
                  <>
                    <span class="chat-scroll-rail-card-title" dir="auto">
                      {open().label}
                    </span>
                    <Show when={open().reply}>
                      {(reply) => (
                        <span class="chat-scroll-rail-card-reply" dir="auto">
                          {reply()}
                        </span>
                      )}
                    </Show>
                  </>
                )}
              </Show>
            </div>
          </Portal>
        </Show>
      </div>
    </Show>
  );
}

const SCROLL_KEYS = new Set(["ArrowUp", "ArrowDown", "PageUp", "PageDown", "Home", "End", " "]);

function editable(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLElement && (target.isContentEditable || target.closest("input, textarea, select") !== null)
  );
}

function easeInOut(progress: number): number {
  return progress < 0.5 ? 4 * progress ** 3 : 1 - (-2 * progress + 2) ** 3 / 2;
}

export function lastSectionIndexAt(starts: readonly number[], position: number): number {
  let low = 0;
  let high = starts.length - 1;
  let found = 0;
  while (low <= high) {
    const mid = (low + high) >>> 1;
    if ((starts[mid] ?? Number.POSITIVE_INFINITY) <= position) {
      found = mid;
      low = mid + 1;
    } else {
      high = mid - 1;
    }
  }
  return found;
}
