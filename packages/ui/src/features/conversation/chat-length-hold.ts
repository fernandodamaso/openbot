import { rendererDuration } from "./activity-timing";

const MAX_ROOM_PX = 240;
const MAX_ANSWER_ROOM_PX = 480;
const MIN_CONTENT_PX = 200;
const LAYOUT_CHANGE_WINDOW_MS = 600;
const UNUSED_ROOM_MS = 1_500;
const UNUSED_ROOM_CHECK_MS = 250;
export const WAITING_CARD =
  ':is(.ui-block-card[data-status="pending"], .question-prompt-bubble:not([data-state="done"])):not([data-report], [data-chat-search-message] *, .result-wave[data-moving] *)';
export const CHAT_ROOM_RELEASE_DELAY_MS = 800;
const OPEN_STEPS = ".agent-activity-steps";
const STEPS_BUTTON = ".agent-steps-toggle";

export interface ChatLengthHold {
  readonly tail: HTMLElement;
  keep(following: boolean, grownAboveCard?: number): void;
  noteScroll(following: boolean): void;
  notePress(): void;
  noteReaderAction(click: MouseEvent): void;
  notePageChange(): void;
  scrollForCard(target: number): void;
  heldRoom(): number;
  release(): void;
  reset(): void;
}

export function createChatLengthHold(
  scroller: HTMLElement,
  tail: HTMLElement,
  awaitsAnswerRecord: () => boolean,
  roomMayClose: (keepsCard: boolean) => boolean,
): ChatLengthHold {
  let room = 0;
  let roomBeforeKeep = 0;
  let roomKeepsCard = false;
  let heldEnd: number | undefined;
  let lastEnd: number | undefined;
  let width = scroller.clientWidth;
  let steadyTop = scroller.scrollTop;
  let wasFollowing = false;
  let layoutChangedAt = Number.NEGATIVE_INFINITY;
  let pressedAt = Number.NEGATIVE_INFINITY;
  let card: Element | undefined;
  const seenCards = new WeakSet<Element>();
  let closedAt: number | undefined;
  let maxRoom = MAX_ROOM_PX;
  let roomUsedAt = Number.NEGATIVE_INFINITY;
  let unusedRoomCheck: number | undefined;
  let closing: Animation | undefined;

  function setRoom(next: number): void {
    if (next === room) return;
    room = next;
    if (next === 0) roomKeepsCard = false;
    closing?.cancel();
    closing = undefined;
    tail.style.marginBottom = next > 0 ? `${next}px` : "";
    watchUnusedRoom();
  }

  function watchUnusedRoom(): void {
    window.clearInterval(unusedRoomCheck);
    if (room === 0) return;
    roomUsedAt = performance.now();
    unusedRoomCheck = window.setInterval(closeUnusedRoom, UNUSED_ROOM_CHECK_MS);
  }

  function closeUnusedRoom(): void {
    if (!roomMayClose(roomKeepsCard && tail.querySelector(OPEN_STEPS) !== null)) roomUsedAt = performance.now();
    if (performance.now() - roomUsedAt < UNUSED_ROOM_MS) return;
    heldEnd = lastEnd;
    slideRoomClosed();
  }

  function slideRoomClosed(): void {
    const from = room;
    setRoom(0);
    const duration = rendererDuration("--openbot-duration-overlay", 240);
    if (duration > 0) {
      const animation = tail.animate([{ marginBottom: `${from}px` }, { marginBottom: "0px" }], {
        duration,
        easing: "ease-out",
      });
      closing = animation;
      const clear = () => {
        if (closing === animation) closing = undefined;
      };
      animation.addEventListener("finish", clear, { once: true });
      animation.addEventListener("cancel", clear, { once: true });
    }
  }

  function watch(next: Element | undefined): void {
    card = next;
    closedAt = undefined;
  }

  function noteLayoutChange(): void {
    layoutChangedAt = performance.now();
    if (cardClosed()) watch(undefined);
  }

  function watchOpenedCard(): void {
    const waiting = [...scroller.querySelectorAll(WAITING_CARD)];
    const opened = waiting.findLast((candidate) => !seenCards.has(candidate));
    for (const candidate of waiting) seenCards.add(candidate);
    if (!opened) return;
    watch(opened);
    maxRoom = Math.max(MAX_ROOM_PX, room);
  }

  function cardClosed(): boolean {
    return card !== undefined && !(card.isConnected && card.matches(WAITING_CARD));
  }

  function noteCardClosed(): void {
    if (closedAt !== undefined) return;
    closedAt = performance.now();
    maxRoom = Math.max(maxRoom, Math.min(room + MAX_ROOM_PX, MAX_ANSWER_ROOM_PX));
  }

  function roomLimit(clientHeight: number): number {
    return Math.max(MAX_ROOM_PX, Math.min(maxRoom, clientHeight - MIN_CONTENT_PX));
  }

  function measureEnd(scrollTop = scroller.scrollTop): number {
    return Math.round(tail.getBoundingClientRect().bottom - scroller.getBoundingClientRect().top + scrollTop);
  }

  function captureBaseline(scrollTop = scroller.scrollTop): void {
    const end = measureEnd(scrollTop);
    width = scroller.clientWidth;
    heldEnd = end + room;
    lastEnd = end;
    watchOpenedCard();
  }

  function forgetRoom(): void {
    setRoom(0);
    heldEnd = undefined;
    lastEnd = undefined;
    watch(undefined);
    maxRoom = MAX_ROOM_PX;
  }

  return {
    tail,
    keep(following, grownAboveCard = 0) {
      roomBeforeKeep = room;
      if (!following && room === 0 && heldEnd === undefined && card === undefined) return;
      const scrollTop = scroller.scrollTop;
      const clientWidth = scroller.clientWidth;
      const clientHeight = scroller.clientHeight;
      const scrollHeight = scroller.scrollHeight;
      const end = measureEnd(scrollTop);
      if (clientWidth !== width) {
        width = clientWidth;
        if (heldEnd !== undefined) noteLayoutChange();
      }
      const layoutSettled = performance.now() - layoutChangedAt > LAYOUT_CHANGE_WINDOW_MS;
      if (following || card) watchOpenedCard();
      const closed = cardClosed();
      if (closed) noteCardClosed();
      const mayGrow = following && (layoutSettled || closed);
      const rowsMayReturn = mayGrow && closed && awaitsAnswerRecord();
      if (!rowsMayReturn && heldEnd !== undefined && lastEnd !== undefined) heldEnd = Math.min(heldEnd, lastEnd + room);
      if (heldEnd !== undefined) heldEnd += grownAboveCard;
      const lost = Math.max(0, (heldEnd ?? end + room) - end);
      const next = Math.min(lost, roomLimit(clientHeight), mayGrow ? maxRoom : room);
      const hadClosingAnimation = closing?.playState === "running";
      const previousRoom = room;
      setRoom(next);
      if (grownAboveCard > 0 && next > previousRoom) roomKeepsCard = true;
      if (end !== lastEnd) roomUsedAt = performance.now();
      heldEnd = end + (rowsMayReturn ? lost : next);
      lastEnd = end;
      if (!rowsMayReturn) maxRoom = Math.max(MAX_ROOM_PX, Math.min(maxRoom, next));
      if (mayGrow && scrollTop < steadyTop) scroller.scrollTop = steadyTop;
      const maxScroll =
        next === previousRoom
          ? scrollHeight - clientHeight
          : !hadClosingAnimation && scrollHeight > clientHeight
            ? Math.max(0, scrollHeight + (next - previousRoom) - clientHeight)
            : scroller.scrollHeight - scroller.clientHeight;
      steadyTop = Math.min(steadyTop, maxScroll);
    },
    noteScroll(following) {
      const steady = following && closing?.playState !== "running";
      const scrollTop = scroller.scrollTop;
      steadyTop = steady ? Math.max(steadyTop, scrollTop) : scrollTop;
      if (following && !wasFollowing && heldEnd === undefined) captureBaseline(scrollTop);
      wasFollowing = following;
    },
    notePress() {
      pressedAt = performance.now();
      if (heldEnd === undefined) captureBaseline();
    },
    noteReaderAction(click) {
      const pressClosedCard = click.detail > 0 && closedAt !== undefined && pressedAt < closedAt;
      if (pressClosedCard) return;
      noteLayoutChange();
      if (roomKeepsCard && click.target instanceof Element && click.target.closest(STEPS_BUTTON)) {
        setRoom(0);
        heldEnd = lastEnd;
      }
      const pressed = click.target instanceof Element ? click.target.closest(WAITING_CARD) : null;
      if (pressed) {
        if (heldEnd === undefined) captureBaseline();
        watch(pressed);
      }
    },
    notePageChange() {
      heldEnd = undefined;
      lastEnd = undefined;
      steadyTop = 0;
      wasFollowing = false;
      noteLayoutChange();
    },
    scrollForCard(target) {
      scroller.scrollTop = target;
      const next = Math.min(roomBeforeKeep, room + Math.ceil(target - scroller.scrollTop));
      if (next > room && lastEnd !== undefined) {
        setRoom(next);
        heldEnd = lastEnd + next;
        maxRoom = Math.max(maxRoom, next);
        scroller.scrollTop = target;
      }
      steadyTop = scroller.scrollTop;
    },
    heldRoom: () => room,
    release() {
      if (room === 0) return;
      slideRoomClosed();
      forgetRoom();
    },
    reset() {
      forgetRoom();
      steadyTop = 0;
      wasFollowing = false;
    },
  };
}
