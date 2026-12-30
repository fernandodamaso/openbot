import { WAITING_CARD } from "./chat-length-hold";
import { UI_BLOCK_EARLY_POINTER_MS } from "./ui-blocks/ui-block-support";

const LIVE_CARD = `${WAITING_CARD}:not(.virtual-chat-row[data-index] *)`;
const RUNNING_SUBAGENTS = '.subagents-group[data-kind="subagents"][data-running]';
const READER_ACTION_MS = 600;

export interface WaitingCardHold {
  keep(readerScrolls: boolean): number;
  noteScroll(): void;
  noteRest(): void;
  noteReaderAction(click: MouseEvent): void;
  rests(): boolean;
  inView(): boolean;
}

interface HeldCard {
  card: HTMLElement;
  offset: number;
  scrollTop: number;
  shownAt: number;
  rested: boolean;
}

export function createWaitingCardHold(scroller: HTMLElement, scrollTo: (target: number) => void): WaitingCardHold {
  let held: HeldCard | undefined;
  let readerActedAt = Number.NEGATIVE_INFINITY;

  const settled = (card: HeldCard) => performance.now() - card.shownAt >= UI_BLOCK_EARLY_POINTER_MS;
  const readerActs = () => performance.now() - readerActedAt < READER_ACTION_MS;

  const lastCard = () => [...scroller.querySelectorAll<HTMLElement>(LIVE_CARD)].at(-1);

  function waitingCard(): HTMLElement | undefined {
    return held?.card.isConnected && held.card.matches(LIVE_CARD) ? held.card : lastCard();
  }

  function contentOffset(card: HTMLElement): number {
    let offset = 0;
    let node: Element | null = card;
    while (node instanceof HTMLElement && node !== scroller && scroller.contains(node)) {
      offset += node.offsetTop;
      node = node.offsetParent;
    }
    return offset;
  }

  function showsMiddle(card: HTMLElement, movedDown = 0): boolean {
    const view = scroller.getBoundingClientRect();
    const box = card.getBoundingClientRect();
    const middle = (box.top + box.bottom) / 2 - movedDown;
    return middle > view.top && middle < view.bottom;
  }

  return {
    keep(readerScrolls) {
      const card = waitingCard();
      const before = held?.card === card ? held : undefined;
      held = undefined;
      if (!card) return 0;
      const offset = contentOffset(card);
      const scrollTop = scroller.scrollTop;
      if (before && settled(before)) {
        const shift = offset - before.offset;
        const scrolled = scrollTop - before.scrollTop;
        const already = Math.max(Math.min(shift, 0), Math.min(Math.max(shift, 0), scrolled));
        const movedDown = shift - already;
        const readerMoves = readerActs() || (readerScrolls && scrolled !== 0);
        if (movedDown !== 0 && !readerMoves && showsMiddle(card, movedDown)) scrollTo(scrollTop + movedDown);
      }
      held = {
        card,
        offset,
        scrollTop: scroller.scrollTop,
        shownAt: before?.shownAt ?? performance.now(),
        rested: before?.rested ?? false,
      };
      return held.scrollTop - scrollTop;
    },
    noteScroll() {
      if (held && contentOffset(held.card) === held.offset) held.scrollTop = scroller.scrollTop;
    },
    noteRest() {
      if (held) held.rested = true;
    },
    noteReaderAction(click) {
      const inCard = click.target instanceof Node && held?.card.contains(click.target);
      if (!inCard) readerActedAt = performance.now();
    },
    rests() {
      if (!held?.rested || !settled(held) || readerActs()) return false;
      const view = scroller.getBoundingClientRect();
      const lowest = (lastCard() ?? held.card).getBoundingClientRect();
      return held.card.getBoundingClientRect().top >= view.top && lowest.bottom <= view.bottom;
    },
    inView: () => held !== undefined && showsMiddle(held.card),
  };
}

export interface RunningCardWatch {
  note(): number;
  row(): Element | undefined;
}

export function createRunningCardWatch(list: () => HTMLElement | undefined): RunningCardWatch {
  let running: { element: HTMLElement; row: Element; top: number } | undefined;

  return {
    note() {
      const before = running;
      const root = list();
      const row = root?.lastElementChild;
      const element = row?.querySelector<HTMLElement>(RUNNING_SUBAGENTS);
      if (!element || !(row instanceof HTMLElement)) {
        running = undefined;
        return 0;
      }
      let top = new DOMMatrixReadOnly(row.style.transform).m42;
      let node: Element | null = element;
      while (node instanceof HTMLElement && node !== root) {
        top += node.offsetTop;
        node = node.offsetParent;
      }
      running = { element, row, top };
      return before?.element === element ? Math.max(0, top - before.top) : 0;
    },
    row: () => (running?.element.isConnected && running.element.matches(RUNNING_SUBAGENTS) ? running.row : undefined),
  };
}
