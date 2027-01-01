import { isRunningInExpoGo } from "expo";
import { useThemeColor } from "heroui-native/hooks";
import {
  createContext,
  type ReactNode,
  use,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { type AccessibilityActionEvent, Dimensions, type ScaledSize, StyleSheet, View } from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Animated, {
  Extrapolation,
  interpolate,
  LayoutAnimationConfig,
  ReduceMotion,
  type SharedValue,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from "react-native-reanimated";
import { ReservedRegionsProvider, useReservedRegions } from "react-native-reserved-regions";
import { SafeAreaProvider, useSafeAreaInsets } from "react-native-safe-area-context";
import { scheduleOnRN } from "react-native-worklets";
import { EASE_OUT, PANEL_SPRING } from "@/shared/lib/motion-values";
import { isAndroid } from "@/shared/lib/platform";
import { type SplitPaneMode, setSplitPanePreference, useSplitPanePreference } from "@/shared/lib/split-pane-preference";
import { END_X } from "@/shared/lib/text-direction";

const SPLIT_MIN_WIDTH = 700;
const PANE_MIN_WIDTH = 320;
const PANE_MAX_WIDTH = 400;
const PANE_WIDTH_FRACTION = 0.36;
const PANE_DRAG_MAX_WIDTH = 520;
const DETAIL_MIN_WIDTH = 380;
const PANE_RAIL_WIDTH = 76;
const HANDLE_WIDTH = 24;
const GRABBER_REST_OPACITY = 0.8;
const RESIZE_STEP = 40;

const windowWidthListeners = new Set<() => void>();
let windowWidthSubscription: ReturnType<typeof Dimensions.addEventListener> | null = null;
let currentWindowWidth = Dimensions.get("window").width;

function subscribeWindowWidth(listener: () => void): () => void {
  if (windowWidthListeners.size === 0) {
    currentWindowWidth = Dimensions.get("window").width;
    windowWidthSubscription = Dimensions.addEventListener("change", ({ window }: { window: ScaledSize }) => {
      if (window.width === currentWindowWidth) return;
      currentWindowWidth = window.width;
      for (const notify of windowWidthListeners) notify();
    });
  }
  windowWidthListeners.add(listener);
  return () => {
    windowWidthListeners.delete(listener);
    if (windowWidthListeners.size === 0) {
      windowWidthSubscription?.remove();
      windowWidthSubscription = null;
    }
  };
}

function getWindowWidth(): number {
  return windowWidthListeners.size > 0 ? currentWindowWidth : Dimensions.get("window").width;
}

function useWindowWidth(): number {
  return useSyncExternalStore(subscribeWindowWidth, getWindowWidth, getWindowWidth);
}

export interface SplitLayout {
  mode: SplitPaneMode;
  paneWidth: number;
  listWidth: number;
  foldWidth: number;
  detailWidth: number;
}

const SplitLayoutContext = createContext<SplitLayout | null>(null);
const SplitPaneMotionContext = createContext<{
  shownWidth: SharedValue<number>;
  railWidth: number;
  bothLayersMounted: boolean;
} | null>(null);
const ColumnWidthContext = createContext<number | null>(null);

export function useSplitLayout(): SplitLayout | null {
  return use(SplitLayoutContext);
}

export function useColumnWidth(): number {
  const columnWidth = use(ColumnWidthContext);
  const width = useWindowWidth();
  return columnWidth ?? width;
}

interface Fold {
  x: number;
  width: number;
}

function listWidthLimit(width: number): number {
  return Math.max(PANE_MIN_WIDTH, Math.min(PANE_DRAG_MAX_WIDTH, width - DETAIL_MIN_WIDTH));
}

function splitFor(
  width: number,
  fold: Fold | null,
  mode: SplitPaneMode,
  draggedWidth: number | null,
  railInset: number,
): SplitLayout | null {
  if (width < SPLIT_MIN_WIDTH) return null;
  const foldSplits = fold !== null && fold.x >= PANE_MIN_WIDTH && width - fold.x - fold.width >= PANE_MIN_WIDTH;
  const listWidth = foldSplits
    ? fold.x
    : Math.round(
        Math.min(
          listWidthLimit(width),
          Math.max(PANE_MIN_WIDTH, draggedWidth ?? Math.min(PANE_MAX_WIDTH, width * PANE_WIDTH_FRACTION)),
        ),
      );
  const paneWidth = mode === "list" ? listWidth : PANE_RAIL_WIDTH + railInset;
  const foldWidth = mode === "list" && foldSplits ? fold.width : 0;
  return { mode, paneWidth, listWidth, foldWidth, detailWidth: width - paneWidth - foldWidth };
}

function modeAt(paneWidth: number, railWidth: number): SplitPaneMode {
  "worklet";
  return paneWidth < (railWidth + PANE_MIN_WIDTH) / 2 ? "rail" : "list";
}

interface SplitColumnsProps {
  enabled: boolean;
  compactKey: string | null;
  pane: ReactNode;
  resizeLabel: string;
  children: ReactNode;
}

function FoldSplitColumns(props: SplitColumnsProps) {
  const division = useReservedRegions().find(
    (region) => region.kind === "division" && region.frame.height > region.frame.width,
  );
  const fold = division ? { x: division.frame.x, width: division.frame.width } : null;
  return <SplitColumns {...props} fold={fold} />;
}

function SplitColumns({
  enabled,
  compactKey,
  pane,
  resizeLabel,
  children,
  fold,
}: SplitColumnsProps & { fold: Fold | null }) {
  const width = useWindowWidth();
  const windowInsets = useSafeAreaInsets();
  const preference = useSplitPanePreference();
  const [releasedKey, setReleasedKey] = useState<string | null>(null);
  const compactHeld = compactKey !== null && compactKey !== releasedKey;
  const shownMode = compactHeld ? "rail" : preference.mode;
  const railWidth = PANE_RAIL_WIDTH + windowInsets.left;
  const split = enabled ? splitFor(width, fold, shownMode, preference.width, windowInsets.left) : null;
  const splitShown = split !== null;
  const paneWidth = split?.paneWidth ?? 0;
  const listWidth = split?.listWidth ?? 0;
  const foldWidth = split?.foldWidth ?? 0;
  const mode = split?.mode ?? "list";
  const limit = listWidthLimit(width);

  const shownWidth = useSharedValue(paneWidth);
  const dragStart = useSharedValue(0);
  const dragging = useSharedValue(false);
  const dragToken = useSharedValue(0);
  const dragSettled = useSharedValue(true);
  const activeDragToken = useRef(0);
  const modeAnimToken = useRef(0);
  const modeRef = useRef(mode);
  modeRef.current = mode;
  const [dragActive, setDragActive] = useState(false);
  const [settledMode, setSettledMode] = useState<SplitPaneMode>(mode);
  const lastPreference = useRef(preference);
  const lastCompactHeld = useRef(compactHeld);
  const settledOnUI = useRef<number | null>(null);

  const beginDrag = useCallback((token: number) => {
    activeDragToken.current = token;
    setDragActive(true);
  }, []);

  const endDrag = useCallback((token: number) => {
    if (activeDragToken.current !== token) return;
    setDragActive(false);
    setSettledMode(modeRef.current);
  }, []);

  const finishModeAnim = useCallback((token: number, targetMode: SplitPaneMode) => {
    if (modeAnimToken.current !== token) return;
    setSettledMode(targetMode);
  }, []);

  useEffect(() => {
    if (!splitShown) {
      activeDragToken.current = -1;
      modeAnimToken.current += 1;
      setDragActive(false);
      setSettledMode(mode);
      return;
    }
    const chosen = lastPreference.current !== preference || lastCompactHeld.current !== compactHeld;
    lastPreference.current = preference;
    lastCompactHeld.current = compactHeld;
    const animating = settledOnUI.current === paneWidth;
    settledOnUI.current = null;
    if (chosen && animating) {
      setSettledMode(mode);
      return;
    }
    activeDragToken.current = -1;
    setDragActive(false);
    if (!chosen) {
      modeAnimToken.current += 1;
      shownWidth.set(paneWidth);
      setSettledMode(mode);
      return;
    }
    const token = modeAnimToken.current + 1;
    modeAnimToken.current = token;
    shownWidth.set(
      withTiming(paneWidth, { duration: 280, easing: EASE_OUT, reduceMotion: ReduceMotion.System }, (finished) => {
        "worklet";
        if (finished) scheduleOnRN(finishModeAnim, token, mode);
      }),
    );
  }, [splitShown, paneWidth, mode, preference, compactHeld, shownWidth, finishModeAnim]);

  const choose = (change: { mode?: SplitPaneMode; width?: number | null }) => {
    if (compactHeld && change.mode === "list") setReleasedKey(compactKey);
    setSplitPanePreference(change);
  };

  const commit = (next: SplitPaneMode, nextWidth: number | null, target: number) => {
    const changed = next !== mode || nextWidth !== preference.width;
    settledOnUI.current = changed ? target : null;
    if (changed) choose({ mode: next, width: nextWidth });
  };

  const foldX = fold ? fold.x : null;
  const draggedWidth = preference.width;
  const resize = Gesture.Pan()
    .activeOffsetX([-6, 6])
    .onStart(() => {
      "worklet";
      const token = dragToken.get() + 1;
      dragToken.set(token);
      dragSettled.set(false);
      dragStart.set(shownWidth.get());
      dragging.set(true);
      scheduleOnRN(beginDrag, token);
    })
    .onUpdate((event) => {
      "worklet";
      shownWidth.set(Math.min(limit, Math.max(railWidth, dragStart.get() + event.translationX * END_X)));
    })
    .onEnd((event) => {
      "worklet";
      const token = dragToken.get();
      dragSettled.set(true);
      const released = shownWidth.get() + event.velocityX * END_X * 0.08;
      const next = modeAt(released, railWidth);
      const nextWidth =
        next === "list" && foldX === null
          ? Math.round(Math.min(limit, Math.max(PANE_MIN_WIDTH, released)))
          : draggedWidth;
      const target = next === "rail" ? railWidth : (foldX ?? nextWidth ?? listWidth);
      shownWidth.set(
        withSpring(
          target,
          {
            ...PANEL_SPRING,
            velocity: event.velocityX * END_X,
            reduceMotion: ReduceMotion.System,
          },
          (finished) => {
            "worklet";
            if (finished && dragToken.get() === token) scheduleOnRN(endDrag, token);
          },
        ),
      );
      dragging.set(false);
      scheduleOnRN(commit, next, nextWidth, target);
    })
    .onFinalize(() => {
      "worklet";
      dragging.set(false);
      if (!dragSettled.get()) {
        dragSettled.set(true);
        scheduleOnRN(endDrag, dragToken.get());
      }
    });

  const onResizeAction = (event: AccessibilityActionEvent) => {
    const wider = event.nativeEvent.actionName === "increment";
    if (mode === "rail") {
      if (wider) choose({ mode: "list" });
      return;
    }
    if (fold) {
      if (!wider) setSplitPanePreference({ mode: "rail" });
      return;
    }
    const next = listWidth + (wider ? RESIZE_STEP : -RESIZE_STEP);
    if (next < PANE_MIN_WIDTH) setSplitPanePreference({ mode: "rail" });
    else setSplitPanePreference({ width: Math.min(limit, next) });
  };

  const paneStyle = useAnimatedStyle(() => ({ width: shownWidth.get() }));
  const handleStyle = useAnimatedStyle(() => ({ left: shownWidth.get() - HANDLE_WIDTH / 2 }));
  const grabberStyle = useAnimatedStyle(() => ({
    opacity: withTiming(dragging.get() ? 1 : GRABBER_REST_OPACITY, {
      duration: 160,
      reduceMotion: ReduceMotion.System,
    }),
  }));
  const bothLayersMounted = dragActive || settledMode !== mode;
  const motion = useMemo(
    () => ({ shownWidth, railWidth, bothLayersMounted }),
    [shownWidth, railWidth, bothLayersMounted],
  );
  const splitValue = useMemo(
    () => (splitShown ? { mode, paneWidth, listWidth, foldWidth, detailWidth: width - paneWidth - foldWidth } : null),
    [splitShown, mode, paneWidth, listWidth, foldWidth, width],
  );
  const detailBounds = heldDetailBounds(splitValue, width);

  return (
    <SplitLayoutContext value={splitValue}>
      {splitShown ? (
        <Animated.View key="pane" style={[styles.clip, paneStyle]}>
          <SplitPaneMotionContext value={motion}>
            <SafeAreaProvider style={styles.column}>
              <LayoutAnimationConfig skipEntering>{pane}</LayoutAnimationConfig>
            </SafeAreaProvider>
          </SplitPaneMotionContext>
        </Animated.View>
      ) : null}
      {splitShown ? (
        <View
          key="divider"
          className={foldWidth > 0 ? "bg-background" : "bg-border"}
          style={{ width: foldWidth > 0 ? foldWidth : StyleSheet.hairlineWidth }}
        />
      ) : null}
      <View key="detail" style={[styles.column, detailBounds]}>
        <ColumnWidthContext value={splitValue?.detailWidth ?? null}>
          <SafeAreaProvider style={styles.column}>{children}</SafeAreaProvider>
        </ColumnWidthContext>
      </View>
      {splitShown ? (
        <GestureDetector key="handle" gesture={resize}>
          <Animated.View
            accessible
            accessibilityRole="adjustable"
            accessibilityLabel={resizeLabel}
            accessibilityActions={[{ name: "increment" }, { name: "decrement" }]}
            onAccessibilityAction={onResizeAction}
            style={[styles.handle, handleStyle]}
          >
            <Animated.View className="h-10 w-1 rounded-full bg-muted" style={grabberStyle} />
          </Animated.View>
        </GestureDetector>
      ) : null}
    </SplitLayoutContext>
  );
}

function heldDetailBounds(split: SplitLayout | null, windowWidth: number) {
  if (!isAndroid) return null;
  if (!split) return { maxWidth: windowWidth };
  const divider = Math.max(split.foldWidth, StyleSheet.hairlineWidth);
  return { minWidth: Math.min(DETAIL_MIN_WIDTH, split.detailWidth) - divider };
}

export function SplitPaneLayers({ list, rail }: { list: ReactNode; rail: ReactNode }) {
  const split = useSplitLayout();
  const motion = use(SplitPaneMotionContext);
  const fallbackWidth = useSharedValue(0);
  const shownWidth = motion?.shownWidth ?? fallbackWidth;
  const railWidth = motion?.railWidth ?? PANE_RAIL_WIDTH;
  const listStyle = useAnimatedStyle(() => {
    const width = shownWidth.get();
    return {
      width: Math.max(width, PANE_MIN_WIDTH),
      opacity: interpolate(width, [railWidth, PANE_MIN_WIDTH], [0, 1], Extrapolation.CLAMP),
    };
  });
  const railStyle = useAnimatedStyle(() => {
    const width = shownWidth.get();
    return {
      opacity: interpolate(width, [railWidth, (railWidth + PANE_MIN_WIDTH) / 2], [1, 0], Extrapolation.CLAMP),
      transform: [{ translateX: interpolate(width, [railWidth, PANE_MIN_WIDTH], [0, -12], Extrapolation.CLAMP) }],
    };
  });
  if (!split || !motion) return list;
  const listShown = split.mode === "list";
  const mountRail = !listShown || motion.bothLayersMounted;
  return (
    <View style={styles.column}>
      <Animated.View
        style={[styles.layer, listStyle]}
        pointerEvents={listShown ? "auto" : "none"}
        accessibilityElementsHidden={!listShown}
        importantForAccessibility={listShown ? "auto" : "no-hide-descendants"}
      >
        <ColumnWidthContext value={split.listWidth}>{list}</ColumnWidthContext>
      </Animated.View>
      {mountRail ? (
        <Animated.View
          style={[styles.layer, { width: railWidth }, railStyle]}
          pointerEvents={listShown ? "none" : "auto"}
          accessibilityElementsHidden={listShown}
          importantForAccessibility={listShown ? "no-hide-descendants" : "auto"}
        >
          <ColumnWidthContext value={railWidth}>{rail}</ColumnWidthContext>
        </Animated.View>
      ) : null}
    </View>
  );
}

export function AdaptiveSplit({ enabled, compactKey, pane, resizeLabel, children }: SplitColumnsProps) {
  const background = useThemeColor("background");
  const rowStyle = isAndroid ? [styles.row, styles.heldRow, { backgroundColor: background }] : styles.row;
  if (isRunningInExpoGo()) {
    return (
      <View style={rowStyle}>
        <SplitColumns enabled={enabled} compactKey={compactKey} pane={pane} resizeLabel={resizeLabel} fold={null}>
          {children}
        </SplitColumns>
      </View>
    );
  }
  return (
    <ReservedRegionsProvider style={rowStyle}>
      <FoldSplitColumns enabled={enabled} compactKey={compactKey} pane={pane} resizeLabel={resizeLabel}>
        {children}
      </FoldSplitColumns>
    </ReservedRegionsProvider>
  );
}

const styles = StyleSheet.create({
  clip: { overflow: "hidden" },
  column: { flex: 1 },
  handle: {
    alignItems: "center",
    bottom: 0,
    justifyContent: "center",
    position: "absolute",
    top: 0,
    width: HANDLE_WIDTH,
    zIndex: 10,
  },
  layer: { bottom: 0, left: 0, position: "absolute", top: 0 },
  heldRow: { justifyContent: "flex-end" },
  row: { flex: 1, flexDirection: "row" },
});
