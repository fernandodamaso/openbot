import { useKeyboardScrollToEnd } from "@legendapp/list/keyboard";
import type { AnchoredEndSpaceConfig, LegendListRef } from "@legendapp/list/react-native";
import { type RefObject, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Keyboard, type LayoutChangeEvent, type NativeScrollEvent, type ViewInstance } from "react-native";
import { useKeyboardHandler } from "react-native-keyboard-controller";
import {
  cancelAnimation,
  Easing,
  ReduceMotion,
  useAnimatedReaction,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import { perfMarks } from "@/features/screen-metrics/perf-marks";
import { clearChartTooltips } from "@/shared/components/chart-tooltips";
import { useReducedMotion } from "@/shared/lib/motion";
import { MOTION_MS } from "@/shared/lib/motion-values";
import { chatContentIsVisible } from "../model/chat-layout";
import { useRowGlide } from "./use-row-glide";

export const CHAT_ROW_GAP = 10;
export const FOCUS_GAP = 12;

type ListState = ReturnType<LegendListRef["getState"]>;

function rowsMeasured(state: ListState, first: number, last: number): boolean {
  if (state.data.length === 0) return true;
  if (first < 0 || last < first) return false;
  for (let index = first; index <= last; index += 1) {
    if (state.sizeAtIndex(index) === undefined) return false;
  }
  return true;
}

const OPENING_FOLLOW_MS = 600;
const LANDED_DISTANCE = 2;
const SCROLL_END_MARGIN = 16;
const SEND_SETTLE_FALLBACK_MS = 1000;
const ARRIVAL_MEASURE_FRAMES = 30;
const ARRIVAL_SETTLED_FRAMES = 2;
const ARRIVAL_SCROLL_MS = 450;
const ARRIVAL_REST_MS = 100;
const FOLD_SCROLL_MS = 450;
const UNFOLDED_SHARE = 0.5;
const ARRIVAL_GLIDES = 1;
const FOCUS_SETTLED_MS = 300;
const FIRST_COMPOSER_HEIGHT = 98;

let lastComposerHeight = FIRST_COMPOSER_HEIGHT;

type AnchorReadyInfo = Parameters<NonNullable<AnchoredEndSpaceConfig["onReady"]>>[0];

function useChatVisibility(initial: boolean) {
  const [visible, setVisible] = useState(initial);
  const latest = useRef(initial);
  const timeout = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cancel = useCallback(() => {
    if (timeout.current !== null) clearTimeout(timeout.current);
    timeout.current = null;
  }, []);
  useEffect(() => cancel, [cancel]);
  const update = useCallback(
    (next: boolean) => {
      cancel();
      const commit = () => {
        timeout.current = null;
        latest.current = next;
        setVisible(next);
      };
      if (next) commit();
      else timeout.current = setTimeout(commit, 250);
    },
    [cancel],
  );
  return { visible, latest, update };
}

export function useChatMotion(
  header: number,
  keyboardOffset: number,
  ready: boolean,
  hasRows: boolean,
  lastUserId: string | null,
  requiredInputId: string | null = null,
  catchingUp = false,
) {
  const listRef = useRef<LegendListRef>(null);
  const reducedMotion = useReducedMotion();
  const keyboardHeight = useSharedValue(0);
  const keyboardProgress = useSharedValue(0);
  const keyboardDismissed = useSharedValue(false);
  const keyboardFreeze = useSharedValue(false);
  const sendClosesKeyboard = useRef(false);
  const { scrollMessageToEnd } = useKeyboardScrollToEnd({ freeze: keyboardFreeze, listRef });
  const releaseSendFreeze = useCallback(() => {
    if (!sendClosesKeyboard.current) return;
    sendClosesKeyboard.current = false;
    keyboardFreeze.set(false);
  }, [keyboardFreeze]);
  useKeyboardHandler(
    {
      onStart: (event) => {
        "worklet";
        const gestureMovesKeyboard = event.duration < 0;
        if (event.height > 0) {
          cancelAnimation(keyboardHeight);
          cancelAnimation(keyboardProgress);
          keyboardDismissed.set(false);
          if (keyboardFreeze.get()) scheduleOnRN(releaseSendFreeze);
        } else if (!gestureMovesKeyboard) {
          keyboardDismissed.set(true);
          const timing = {
            duration: event.duration,
            easing: Easing.out(Easing.cubic),
            reduceMotion: ReduceMotion.System,
          };
          keyboardHeight.set(withTiming(0, timing));
          keyboardProgress.set(withTiming(0, timing));
        }
      },
      onMove: (event) => {
        "worklet";
        if (keyboardDismissed.get()) return;
        keyboardHeight.set(event.progress === 0 ? 0 : event.height);
        keyboardProgress.set(event.progress);
      },
      onInteractive: (event) => {
        "worklet";
        if (keyboardDismissed.get()) return;
        keyboardHeight.set(event.progress === 0 ? 0 : event.height);
        keyboardProgress.set(event.progress);
      },
      onEnd: (event) => {
        "worklet";
        if (event.height <= 0 || event.progress === 0) {
          keyboardDismissed.set(true);
          keyboardHeight.set(0);
          keyboardProgress.set(0);
        } else if (!keyboardDismissed.get()) {
          keyboardHeight.set(event.height);
          keyboardProgress.set(event.progress);
        }
      },
    },
    [keyboardHeight, keyboardProgress, keyboardDismissed, keyboardFreeze, releaseSendFreeze],
  );
  useEffect(() => {
    const subscription = Keyboard.addListener("keyboardDidHide", () => {
      keyboardDismissed.set(true);
      keyboardHeight.set(0);
      keyboardProgress.set(0);
    });
    return () => subscription.remove();
  }, [keyboardHeight, keyboardProgress, keyboardDismissed]);
  const composerStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: -Math.max(0, keyboardHeight.get() - keyboardOffset) }],
  }));
  const composerHeight = useSharedValue(lastComposerHeight);
  const viewport = useSharedValue(0);
  const content = useSharedValue(0);
  const scrollOffset = useSharedValue(0);
  const dragging = useSharedValue(false);
  const atEnd = useSharedValue(false);
  const lowestOffset = useSharedValue(0);
  const scrolledUp = useSharedValue(false);
  const firstOffset = useSharedValue(0);
  const firstOpacity = useSharedValue(1);
  const responseOpacity = useSharedValue(1);
  const revealed = useSharedValue(false);
  const endSpace = useSharedValue(0);
  const { attachScrollView, keptRows, glideUpTo, cancelGlide } = useRowGlide(listRef);
  const jumping = useRef(false);
  const jumpStopped = useRef(false);
  const onReaderMoveOn = useRef<(() => void) | null>(null);
  const dropJump = useCallback(() => {
    jumpStopped.current = true;
    onReaderMoveOn.current?.();
    cancelGlide();
  }, [cancelGlide]);
  const { visible: atLatest, latest: atLatestNow, update: updateAtLatest } = useChatVisibility(false);
  const { visible: atScrollEnd, latest: atScrollEndNow, update: reportEnd } = useChatVisibility(true);
  const [sendLanding, setSendLanding] = useState(false);
  const landingSend = useRef(0);
  const landedSend = useRef(0);
  const [userScrolled, setUserScrolled] = useState(false);
  const [historyVisible, setHistoryVisible] = useState(false);
  const [responseVisible, setResponseVisible] = useState(true);
  const [sendSettling, setSendSettling] = useState(false);
  const pending = useRef<{ baseline: string | null; first: boolean; fromLatest: boolean } | null>(null);
  const followLatest = useRef(true);
  const [keyboardLiftBehavior, setKeyboardLiftBehavior] = useState<"whenAtEnd" | "never">("whenAtEnd");
  const [latestGeneration, setLatestGeneration] = useState(0);
  const lastRequiredInputId = useRef(requiredInputId);
  const requiredInputFrame = useRef<number | null>(null);
  const sendScrollFrame = useRef<number | null>(null);
  const arrivalFrame = useRef<number | null>(null);
  const arrivalScroll = useRef<Promise<void> | null>(null);
  const measurements = useRef({ viewport: 0, content: 0, composer: lastComposerHeight });
  const shown = useRef(false);
  const [openingFollow, setOpeningFollow] = useState(true);
  const [pinnedToLatest, setPinnedToLatest] = useState(false);
  const [positionHeld, setPositionHeld] = useState(false);
  const current = useRef({ lastUserId });
  current.current = { lastUserId };

  const finishFirstMessage = useCallback(() => setResponseVisible(true), []);
  const reveal = useCallback(() => {
    if (shown.current) return;
    shown.current = true;
    revealed.set(true);
    setHistoryVisible(true);
  }, [revealed]);
  const visibleRoom = useCallback(() => {
    const m = measurements.current;
    return m.viewport - header - m.composer - Math.max(0, keyboardHeight.get() - keyboardOffset);
  }, [header, keyboardHeight, keyboardOffset]);
  const opensWithArrival = useRef(false);
  const endOpeningFollow = useCallback(() => {
    listRef.current?.cancelScroll();
    opensWithArrival.current = true;
    setOpeningFollow(false);
  }, []);
  const revealFrame = useRef<number | null>(null);
  const startPlacement = useCallback(
    (atEnd: boolean) => {
      if (pending.current) return;
      followLatest.current = atEnd;
      scrolledUp.set(false);
      lowestOffset.set(0);
      setUserScrolled(false);
      setPositionHeld(false);
      setOpeningFollow(atEnd);
      setKeyboardLiftBehavior(atEnd ? "whenAtEnd" : "never");
    },
    [lowestOffset, scrolledUp],
  );
  const onListReady = useCallback(
    (withRows: boolean) => {
      perfMarks.stage(withRows ? "list-ready" : "list-empty");
      if (!withRows) return;
      perfMarks.historyShown();
      if (shown.current || revealFrame.current !== null) return;
      revealFrame.current = requestAnimationFrame(() => {
        revealFrame.current = null;
        reveal();
      });
    },
    [reveal],
  );
  useEffect(() => {
    if (ready && !hasRows) reveal();
  }, [ready, hasRows, reveal]);
  useEffect(() => perfMarks.stage("mounted"), []);
  useEffect(() => {
    if (ready) perfMarks.stage("ready");
  }, [ready]);
  useEffect(() => {
    if (hasRows) perfMarks.stage("has-rows");
  }, [hasRows]);
  const onEndSpaceChange = useCallback((size: number) => endSpace.set(size), [endSpace]);
  const updateAtScrollEnd = useCallback(
    (atEnd: boolean) => {
      reportEnd(atEnd);
      if (atEnd && landedSend.current === landingSend.current) setSendLanding(false);
    },
    [reportEnd],
  );

  useEffect(() => {
    if (!sendSettling) return;
    const timer = setTimeout(() => {
      setSendSettling(false);
      releaseSendFreeze();
    }, SEND_SETTLE_FALLBACK_MS);
    return () => clearTimeout(timer);
  }, [sendSettling, releaseSendFreeze]);
  useEffect(() => {
    if (!openingFollow || !ready || catchingUp) return;
    const timer = setTimeout(() => setOpeningFollow(false), OPENING_FOLLOW_MS);
    return () => clearTimeout(timer);
  }, [openingFollow, ready, catchingUp]);
  useLayoutEffect(() => {
    if (requiredInputId !== lastRequiredInputId.current && requiredInputId && followLatest.current && shown.current) {
      if (requiredInputFrame.current !== null) cancelAnimationFrame(requiredInputFrame.current);
      setPositionHeld(false);
      requiredInputFrame.current = requestAnimationFrame(() => {
        requiredInputFrame.current = null;
        if (followLatest.current) void listRef.current?.scrollToEnd({ animated: !reducedMotion });
      });
    }
    lastRequiredInputId.current = requiredInputId;
  }, [requiredInputId, reducedMotion]);
  useEffect(
    () => () => {
      if (requiredInputFrame.current !== null) cancelAnimationFrame(requiredInputFrame.current);
      if (sendScrollFrame.current !== null) cancelAnimationFrame(sendScrollFrame.current);
      if (arrivalFrame.current !== null) cancelAnimationFrame(arrivalFrame.current);
      if (revealFrame.current !== null) cancelAnimationFrame(revealFrame.current);
    },
    [],
  );

  const onViewportLayout = useCallback(
    (event: Pick<LayoutChangeEvent, "nativeEvent">) => {
      measurements.current.viewport = event.nativeEvent.layout.height;
      viewport.set(event.nativeEvent.layout.height);
    },
    [viewport],
  );
  const onContentSizeChange = useCallback(
    (_width: number, height: number) => {
      measurements.current.content = height;
      content.set(height);
    },
    [content],
  );
  const resizeComposer = useCallback(
    (contentHeight: number) => {
      const height = contentHeight + 20;
      lastComposerHeight = height;
      measurements.current.composer = height;
      composerHeight.set(height);
    },
    [composerHeight],
  );
  const onComposerLayout = useCallback(
    (event: Pick<LayoutChangeEvent, "nativeEvent">) => resizeComposer(event.nativeEvent.layout.height),
    [resizeComposer],
  );
  const composerRef = useRef<ViewInstance | null>(null);
  useLayoutEffect(() => {
    composerRef.current?.measure((_x, _y, _width, height) => {
      if (height > 0) resizeComposer(height);
    });
  }, [resizeComposer]);
  const getOpeningEndInset = useCallback(() => measurements.current.composer, []);
  const onAnchorReady = useCallback(
    (info: AnchorReadyInfo, anchorMaxSize?: number) => {
      const send = pending.current;
      const list = listRef.current;
      if (!send || !list || info.anchorKey === undefined || info.anchorKey === send.baseline) return;
      pending.current = null;
      setSendSettling(false);
      reveal();
      const animated = !send.first && send.fromLatest && !reducedMotion;
      const landing = landingSend.current;
      const landed = () => {
        landedSend.current = landing;
        if (atScrollEndNow.current && landingSend.current === landing) setSendLanding(false);
      };
      if (sendScrollFrame.current !== null) cancelAnimationFrame(sendScrollFrame.current);
      const scrollToEnd = (scrollAnimated: boolean) => {
        const closesKeyboard = sendClosesKeyboard.current;
        sendClosesKeyboard.current = false;
        return closesKeyboard
          ? scrollMessageToEnd({ animated: scrollAnimated, closeKeyboard: true })
          : (listRef.current?.scrollToEnd({ animated: scrollAnimated }) ?? Promise.resolve());
      };
      if (animated) {
        sendScrollFrame.current = requestAnimationFrame(() => {
          sendScrollFrame.current = requestAnimationFrame(() => {
            sendScrollFrame.current = null;
            void scrollToEnd(true).then(landed);
          });
        });
      } else {
        sendScrollFrame.current = null;
        void scrollToEnd(false).then(landed);
      }
      if (!send.first || info.anchorIndex === undefined) return;
      const m = measurements.current;
      const lift = Math.max(0, keyboardHeight.get() - keyboardOffset);
      const rowHeight = list.getState().sizeAtIndex(info.anchorIndex);
      const userHeight = Math.max(0, Math.min(rowHeight, anchorMaxSize ?? rowHeight) - CHAT_ROW_GAP);
      firstOffset.set(Math.max(0, m.viewport - lift - m.composer - header - userHeight));
      firstOpacity.set(withTiming(1, { duration: 200, reduceMotion: ReduceMotion.System }));
      firstOffset.set(
        withSpring(0, { duration: 400, dampingRatio: 1, reduceMotion: ReduceMotion.System }, (finished) => {
          if (!finished) return;
          responseOpacity.set(withTiming(1, { duration: 350, reduceMotion: ReduceMotion.System }));
          scheduleOnRN(finishFirstMessage);
        }),
      );
    },
    [
      atScrollEndNow,
      finishFirstMessage,
      firstOffset,
      firstOpacity,
      header,
      keyboardHeight,
      keyboardOffset,
      reducedMotion,
      responseOpacity,
      reveal,
      scrollMessageToEnd,
    ],
  );

  const composerSpace = () => {
    "worklet";
    const height = composerHeight.get();
    if (keyboardDismissed.get()) return height;
    const lift = keyboardHeight.get() - keyboardOffset;
    return lift > 0 ? height + lift : height;
  };
  useAnimatedReaction(
    () => revealed.get() && chatContentIsVisible(content.get(), viewport.get(), scrollOffset.get(), composerSpace()),
    (visible, previous) => {
      if (visible !== previous) scheduleOnRN(updateAtLatest, visible);
    },
  );
  useAnimatedReaction(
    () =>
      !revealed.get() ||
      chatContentIsVisible(
        content.get(),
        viewport.get(),
        scrollOffset.get(),
        Math.max(endSpace.get(), composerSpace()),
        SCROLL_END_MARGIN,
      ),
    (atEnd, previous) => {
      if (atEnd !== previous) scheduleOnRN(updateAtScrollEnd, atEnd);
    },
  );
  useAnimatedReaction(
    () => scrollOffset.get(),
    (y) => {
      if (!revealed.get() || scrolledUp.get()) return;
      lowestOffset.set(Math.max(lowestOffset.get(), y));
      if (y >= lowestOffset.get() - 24) return;
      scrolledUp.set(true);
      scheduleOnRN(setUserScrolled, true);
    },
  );
  const firstMessageStyle = useAnimatedStyle(() => ({
    opacity: firstOpacity.get(),
    transform: [{ translateY: firstOffset.get() }],
  }));
  const responseStyle = useAnimatedStyle(() => ({ opacity: responseOpacity.get() }));

  const holdPosition = useCallback(() => {
    setOpeningFollow(false);
    setPinnedToLatest(false);
    setPositionHeld(true);
  }, []);
  const beginSend = useCallback(() => {
    dropJump();
    setPositionHeld(false);
    setOpeningFollow(false);
    setPinnedToLatest(false);
    followLatest.current = true;
    setKeyboardLiftBehavior("whenAtEnd");
    const baseline = current.current.lastUserId;
    const first = baseline === null;
    pending.current = { baseline, first, fromLatest: atLatestNow.current };
    setSendSettling(true);
    landingSend.current += 1;
    setSendLanding(true);
    if (first) {
      firstOpacity.set(0);
      responseOpacity.set(0);
      setResponseVisible(false);
    }
  }, [atLatestNow, dropJump, firstOpacity, responseOpacity]);
  const beginSendClosingKeyboard = useCallback(() => {
    beginSend();
    if (keyboardHeight.get() <= keyboardOffset || keyboardDismissed.get()) return;
    sendClosesKeyboard.current = true;
    keyboardFreeze.set(true);
  }, [beginSend, keyboardHeight, keyboardOffset, keyboardDismissed, keyboardFreeze]);
  const cancelSend = useCallback(() => {
    pending.current = null;
    releaseSendFreeze();
    setSendSettling(false);
    setSendLanding(false);
    if (sendScrollFrame.current !== null) cancelAnimationFrame(sendScrollFrame.current);
    sendScrollFrame.current = null;
    cancelAnimation(firstOffset);
    firstOffset.set(0);
    firstOpacity.set(1);
    responseOpacity.set(1);
    setResponseVisible(true);
  }, [firstOffset, firstOpacity, responseOpacity, releaseSendFreeze]);
  const leaveLatest = useCallback(() => {
    setUserScrolled(true);
    setPinnedToLatest(false);
    followLatest.current = false;
    setKeyboardLiftBehavior("never");
  }, []);
  const followFrom = useCallback(
    (scrollY: number) => {
      const m = measurements.current;
      followLatest.current = chatContentIsVisible(
        m.content,
        m.viewport,
        scrollY,
        m.composer + Math.max(0, keyboardHeight.get() - keyboardOffset),
      );
      setKeyboardLiftBehavior(followLatest.current ? "whenAtEnd" : "never");
    },
    [keyboardHeight, keyboardOffset],
  );
  const drags = useRef(0);
  const userScrolls = useRef(false);
  const onScrollBeginDrag = useCallback(() => {
    clearChartTooltips();
    drags.current += 1;
    userScrolls.current = true;
    dragging.set(true);
    setOpeningFollow(false);
    leaveLatest();
    reveal();
    cancelSend();
    dropJump();
  }, [leaveLatest, reveal, cancelSend, dropJump, dragging]);
  const settleFocus = useCallback(
    (unread: boolean) => {
      if (!unread) {
        leaveLatest();
        return;
      }
      const startDrags = drags.current;
      setTimeout(() => {
        const state = drags.current === startDrags ? listRef.current?.getState() : undefined;
        if (state) followFrom(state.scroll);
      }, FOCUS_SETTLED_MS);
    },
    [leaveLatest, followFrom],
  );
  const expectLatest = useCallback(() => {
    dropJump();
    followLatest.current = true;
    setKeyboardLiftBehavior("whenAtEnd");
  }, [dropJump]);
  const returnToLatest = useCallback((pin = false) => {
    followLatest.current = true;
    setPositionHeld(false);
    setPinnedToLatest(pin);
    setKeyboardLiftBehavior("whenAtEnd");
    if (shown.current) setLatestGeneration((generation) => generation + 1);
  }, []);
  const onScrollEndDrag = useCallback(
    (event: { nativeEvent: Pick<NativeScrollEvent, "contentOffset"> }) => {
      dragging.set(false);
      followFrom(event.nativeEvent.contentOffset.y);
    },
    [followFrom, dragging],
  );
  const onMomentumScrollEnd = useCallback(
    (event: { nativeEvent: Pick<NativeScrollEvent, "contentOffset"> }) => {
      dragging.set(false);
      if (userScrolls.current || !followLatest.current) followFrom(event.nativeEvent.contentOffset.y);
      userScrolls.current = false;
    },
    [followFrom, dragging],
  );
  const scrollToLatest = useCallback(() => {
    dropJump();
    followLatest.current = true;
    setPositionHeld(false);
    setKeyboardLiftBehavior("whenAtEnd");
    void listRef.current?.scrollToEnd({ animated: !reducedMotion });
  }, [dropJump, reducedMotion]);
  const pinToLatest = useCallback(() => {
    setPinnedToLatest(true);
    scrollToLatest();
  }, [scrollToLatest]);
  const foldTaps = useRef(0);
  const showUnfolded = useCallback(
    async (foldHeight: RefObject<number>) => {
      foldTaps.current += 1;
      const startTaps = foldTaps.current;
      const startDrags = drags.current;
      await new Promise((resolve) => setTimeout(resolve, MOTION_MS.open));
      if (drags.current !== startDrags || foldTaps.current !== startTaps) return;
      const room = visibleRoom();
      const shown = Math.min(foldHeight.current, room * UNFOLDED_SHARE);
      const offset = measurements.current.content - foldHeight.current + shown - header - room;
      if (offset - scrollOffset.get() <= LANDED_DISTANCE) return;
      void listRef.current?.scrollToOffset({ offset, animated: !reducedMotion });
    },
    [header, reducedMotion, scrollOffset, visibleRoom],
  );
  const settleBeforeFold = useCallback(
    async (foldHeight: number) => {
      foldTaps.current += 1;
      holdPosition();
      const list = listRef.current;
      if (!list) return;
      const state = list.getState();
      const { lastUserId: tailId } = current.current;
      const tailTop = tailId === null ? undefined : state.positionByKey(tailId);
      const tailAtTop = tailTop === undefined ? 0 : tailTop + state.startOffset - header;
      const endAtBottom = measurements.current.content - foldHeight - header - visibleRoom();
      const foldedEnd = Math.max(0, tailAtTop, endAtBottom);
      if (scrollOffset.get() - foldedEnd <= LANDED_DISTANCE) return;
      const scroll = list.scrollToOffset({ offset: foldedEnd, animated: !reducedMotion });
      await Promise.race([scroll, new Promise((resolve) => setTimeout(resolve, FOLD_SCROLL_MS))]);
    },
    [header, holdPosition, reducedMotion, scrollOffset, visibleRoom],
  );
  const glideToEnd = useCallback(
    (animated: boolean, startDrags: number) => {
      const interrupted = () => drags.current !== startDrags || pending.current !== null || !followLatest.current;
      const glide = (glidesLeft: number) => {
        const scroll = listRef.current?.scrollToEnd({ animated });
        if (!scroll) return;
        arrivalScroll.current = scroll;
        const finish = () => {
          if (arrivalScroll.current !== scroll) return;
          arrivalScroll.current = null;
          if (interrupted()) return;
          listRef.current?.cancelScroll();
          const hidden = listRef.current?.getState().distanceFromEnd ?? 0;
          if (glidesLeft > 0 && hidden > LANDED_DISTANCE && hidden <= visibleRoom()) glide(glidesLeft - 1);
        };
        let restingAt: number | null = null;
        const finishAtRest = () => {
          if (arrivalScroll.current !== scroll || interrupted()) return;
          const offset = scrollOffset.get();
          if (offset === restingAt) {
            finish();
            return;
          }
          restingAt = offset;
          setTimeout(finishAtRest, ARRIVAL_REST_MS);
        };
        setTimeout(finishAtRest, ARRIVAL_SCROLL_MS);
        void scroll.then(finish, finish);
      };
      glide(ARRIVAL_GLIDES);
    },
    [scrollOffset, visibleRoom],
  );
  const followArrival = useCallback(
    (firstNewId: string, afterOwnMessage: boolean) => {
      const opening = opensWithArrival.current;
      opensWithArrival.current = false;
      if (arrivalFrame.current !== null) return;
      const following = opening || atLatestNow.current || arrivalScroll.current !== null;
      if (!shown.current || pending.current || !followLatest.current || !following) return;
      const startDrags = drags.current;
      let frames = 0;
      let settledFrames = 0;
      arrivalFrame.current = requestAnimationFrame(function place() {
        arrivalFrame.current = null;
        const list = listRef.current;
        const state = list?.getState();
        if (!list || !state || pending.current || !followLatest.current || drags.current !== startDrags) return;
        const index = state.indexByKey(firstNewId);
        if (index === undefined) return;
        const arrivedSizes = state.data
          .slice(index)
          .map((_row, offset): number | undefined => state.sizeAtIndex(index + offset));
        const measured = arrivedSizes.every((size) => size !== undefined);
        frames += 1;
        const settled = measured && rowsMeasured(state, state.startBuffered, state.endBuffered);
        settledFrames = settled ? settledFrames + 1 : 0;
        if (settledFrames < ARRIVAL_SETTLED_FRAMES && frames < ARRIVAL_MEASURE_FRAMES) {
          arrivalFrame.current = requestAnimationFrame(place);
          return;
        }
        const arrived = measured
          ? arrivedSizes.reduce<number>((total, size) => total + (size ?? 0), 0)
          : Number.POSITIVE_INFINITY;
        const animated = !reducedMotion;
        if (state.distanceFromEnd <= LANDED_DISTANCE) return;
        if (arrived <= visibleRoom()) glideToEnd(animated, startDrags);
        else if (!afterOwnMessage)
          void list.scrollToIndex({ index, viewPosition: 0, viewOffset: header + FOCUS_GAP, animated });
      });
    },
    [atLatestNow, header, visibleRoom, reducedMotion, glideToEnd],
  );

  const arrivingRow = useRef<string | null>(null);
  const isJumping = useCallback(() => jumping.current, []);
  const stopJump = useCallback(() => {
    const list = listRef.current;
    if (!jumping.current || !list) return;
    jumpStopped.current = true;
    const moving = cancelGlide();
    const offset = scrollOffset.get();
    const arrivingIndex = arrivingRow.current ? list.getState().indexByKey(arrivingRow.current) : undefined;
    if (moving) void list.scrollToOffset({ offset, animated: false });
    else {
      list.cancelScroll();
      if (arrivingIndex !== undefined) {
        jumpStopped.current = false;
        void list.scrollToIndex({ index: arrivingIndex, viewOffset: header + FOCUS_GAP, animated: false });
        return;
      }
    }
    followFrom(offset);
  }, [cancelGlide, followFrom, header, scrollOffset]);
  const showsWholeRow = useCallback(
    (state: ListState, index: number) => {
      const position = state.positionAtIndex(index);
      const size = state.sizeAtIndex(index);
      if (position === undefined || size === undefined) return false;
      const top = position + state.startOffset - state.scroll;
      return top >= header && top + size - CHAT_ROW_GAP <= header + visibleRoom();
    },
    [header, visibleRoom],
  );
  const jumpToRow = useCallback(
    async (rowId: string, after: "tap" | "load"): Promise<boolean> => {
      const list = listRef.current;
      const state = list?.getState();
      const index = state?.indexByKey(rowId);
      if (!list || !state || index === undefined || jumping.current) return false;
      if (showsWholeRow(state, index)) return true;
      setOpeningFollow(false);
      leaveLatest();
      cancelSend();
      jumpStopped.current = false;
      jumping.current = true;
      try {
        const topInset = header + FOCUS_GAP;
        if (reducedMotion || index > state.start)
          await list.scrollToIndex({ index, viewOffset: topInset, animated: !reducedMotion });
        else if (!(await glideUpTo(rowId, topInset, after))) return false;
      } finally {
        jumping.current = false;
      }
      if (jumpStopped.current || listRef.current !== list) return false;
      followFrom(list.getState().scroll);
      return true;
    },
    [cancelSend, followFrom, glideUpTo, header, leaveLatest, reducedMotion, showsWholeRow],
  );

  const arriveAtRow = useCallback(
    async (rowId: string): Promise<boolean> => {
      leaveLatest();
      if (jumping.current) return false;
      jumpStopped.current = false;
      jumping.current = true;
      arrivingRow.current = rowId;
      try {
        await glideUpTo(rowId, header + FOCUS_GAP, "load", true);
        return !jumpStopped.current;
      } finally {
        arrivingRow.current = null;
        jumping.current = false;
      }
    },
    [glideUpTo, header, leaveLatest],
  );

  const readerMoved = userScrolled || positionHeld || sendSettling;
  const followsInput = requiredInputId !== null && keyboardLiftBehavior === "whenAtEnd";
  const followsOpening = !positionHeld && !followsInput && !pinnedToLatest && openingFollow;
  const followsEnd = followsOpening || (!positionHeld && (followsInput || pinnedToLatest));

  return useMemo(
    () => ({
      listRef,
      atLatest,
      atBottom: atScrollEnd || ((sendLanding || !userScrolled) && atLatest),
      userScrolled,
      readerMoved,
      historyVisible,
      responseVisible,
      sendSettling,
      composerHeight,
      composerStyle,
      keyboardHeight,
      keyboardProgress,
      keyboardFreeze,
      keyboardLiftBehavior,
      followsEnd,
      followsOpening,
      endOpeningFollow,
      startPlacement,
      settleFocus,
      composerRef,
      getOpeningEndInset,
      expectLatest,
      scrollOffset,
      dragging,
      atEnd,
      firstMessageStyle,
      responseStyle,
      onListReady,
      onEndSpaceChange,
      onAnchorReady,
      onViewportLayout,
      onContentSizeChange,
      onComposerLayout,
      onScrollBeginDrag,
      onScrollEndDrag,
      onMomentumScrollEnd,
      beginSend,
      beginSendClosingKeyboard,
      cancelSend,
      scrollToLatest,
      pinToLatest,
      showUnfolded,
      settleBeforeFold,
      followArrival,
      jumpToRow,
      arriveAtRow,
      isJumping,
      stopJump,
      onReaderMoveOn,
      attachScrollView,
      keptRows,
      holdPosition,
      returnToLatest,
      latestGeneration,
    }),
    [
      followsEnd,
      followsOpening,
      endOpeningFollow,
      startPlacement,
      settleFocus,
      getOpeningEndInset,
      expectLatest,
      holdPosition,
      atLatest,
      atScrollEnd,
      sendLanding,
      userScrolled,
      readerMoved,
      historyVisible,
      responseVisible,
      sendSettling,
      composerHeight,
      composerStyle,
      keyboardHeight,
      keyboardProgress,
      keyboardFreeze,
      keyboardLiftBehavior,
      scrollOffset,
      dragging,
      atEnd,
      firstMessageStyle,
      responseStyle,
      onListReady,
      onEndSpaceChange,
      onAnchorReady,
      onViewportLayout,
      onContentSizeChange,
      onComposerLayout,
      onScrollBeginDrag,
      onScrollEndDrag,
      onMomentumScrollEnd,
      beginSend,
      beginSendClosingKeyboard,
      cancelSend,
      scrollToLatest,
      pinToLatest,
      showUnfolded,
      settleBeforeFold,
      followArrival,
      jumpToRow,
      arriveAtRow,
      isJumping,
      stopJump,
      attachScrollView,
      keptRows,
      returnToLatest,
      latestGeneration,
    ],
  );
}

export type ChatMotion = ReturnType<typeof useChatMotion>;
