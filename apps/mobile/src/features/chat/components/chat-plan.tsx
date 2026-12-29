import type { MobileTextKey } from "@openbot/i18n/mobile";
import { Typography } from "heroui-native";
import { type ReactNode, useCallback, useEffect, useRef } from "react";
import {
  type LayoutChangeEvent,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  Pressable,
  View,
} from "react-native";
import Animated, {
  cancelAnimation,
  Easing,
  interpolate,
  Keyframe,
  LayoutAnimationConfig,
  ReduceMotion,
  type SharedValue,
  useAnimatedProps,
  useAnimatedRef,
  useAnimatedScrollHandler,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withTiming,
} from "react-native-reanimated";
import Svg, { Circle, Path } from "react-native-svg";
import { useCSSVariable } from "uniwind";
import type { ChatMessage, ChatPlanStepState } from "@/features/chat/model/chat-messages";
import { useFontScale } from "@/shared/lib/font-scale";
import { haptics } from "@/shared/lib/haptics";
import { useLoopingMotion, useReducedMotion } from "@/shared/lib/motion";
import { EASE_OUT, EASE_OUT_CSS } from "@/shared/lib/motion-values";
import { useText } from "@/shared/lib/text";
import { ChevronDown } from "@/shared/ui/icons";
import { ThinkingTextGradient } from "./thinking-text-gradient";
import { useKeptOpen } from "./use-kept-open";

type PlanMessage = Extract<ChatMessage, { kind: "plan" }>;

const GLYPH = 16;
const RING_RADIUS = 7.25;
const RING_LENGTH = 2 * Math.PI * RING_RADIUS;

const LONG_PLAN_STEPS = 7;
const ROWS_ABOVE_CURRENT = 2;
const ROW_HEIGHT = 24;
const ROW_GAP = 4;
const FADE_HEIGHT = 32;

const OPEN_MS = 320;
const CLOSE_MS = 200;
const STAGGER_MS = 28;
const STAGGER_ROWS = 8;
const EASE_CLOSE = Easing.bezier(0.32, 0.08, 0.24, 1);
const TITLE_ENTER = new Keyframe({
  0: { opacity: 0, transform: [{ translateY: 4 }] },
  100: { opacity: 1, transform: [{ translateY: 0 }], easing: EASE_OUT },
})
  .duration(OPEN_MS)
  .reduceMotion(ReduceMotion.System);

const AnimatedCircle = Animated.createAnimatedComponent(Circle);

const STATE_LABELS = {
  pending: "mobile.chat.plan.state.pending",
  active: "mobile.chat.plan.state.active",
  done: "mobile.chat.plan.state.done",
} as const satisfies Record<ChatPlanStepState, MobileTextKey>;

interface PlanColors {
  primary: string;
  muted: string;
  dim: string;
  border: string;
  track: string;
  canvas: string;
}

function usePlanColors(): PlanColors {
  const [primary, muted, dim, border, track, canvas] = useCSSVariable([
    "--openbot-text-primary",
    "--openbot-text-muted",
    "--openbot-text-dim",
    "--openbot-border",
    "--openbot-border-strong",
    "--openbot-bg-native-canvas",
  ]);
  return {
    primary: String(primary),
    muted: String(muted),
    dim: String(dim),
    border: String(border),
    track: String(track),
    canvas: String(canvas),
  };
}

function SpinningArc({ colors }: { colors: PlanColors }) {
  const turn = useSharedValue(0);
  const loops = useLoopingMotion();
  useEffect(() => {
    turn.set(0);
    if (loops) turn.set(withRepeat(withTiming(1, { duration: 900, easing: Easing.linear }), -1, false));
    return () => cancelAnimation(turn);
  }, [loops, turn]);
  const style = useAnimatedStyle(() => ({ transform: [{ rotate: `${turn.get() * 360}deg` }] }));
  return (
    <Animated.View style={[{ width: GLYPH, height: GLYPH }, style]}>
      <Svg width={GLYPH} height={GLYPH} viewBox="0 0 16 16" fill="none">
        <Circle cx={8} cy={8} r={RING_RADIUS} stroke={colors.track} strokeWidth={1.5} />
        <Circle
          cx={8}
          cy={8}
          r={RING_RADIUS}
          stroke={colors.primary}
          strokeWidth={1.5}
          strokeLinecap="round"
          strokeDasharray="12 100"
        />
      </Svg>
    </Animated.View>
  );
}

function DoneMark({ colors }: { colors: PlanColors }) {
  return (
    <Svg width={GLYPH} height={GLYPH} viewBox="0 0 16 16" fill="none">
      <Circle cx={8} cy={8} r={8} fill={colors.dim} />
      <Path
        d="M4.8 8.4 7.04 10.8 11.52 6"
        stroke={colors.canvas}
        strokeWidth={1.75}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </Svg>
  );
}

function StepMark({ state, colors }: { state: ChatPlanStepState; colors: PlanColors }) {
  if (state === "active") return <SpinningArc colors={colors} />;
  if (state === "done") return <DoneMark colors={colors} />;
  return (
    <Svg width={GLYPH} height={GLYPH} viewBox="0 0 16 16" fill="none">
      <Circle cx={8} cy={8} r={RING_RADIUS} stroke={colors.dim} strokeWidth={1.5} strokeDasharray="1.2 2" />
    </Svg>
  );
}

function SummaryMark({ done, total, colors }: { done: number; total: number; colors: PlanColors }) {
  const share = done / Math.max(total, 1);
  const progress = useSharedValue(share);
  useEffect(() => {
    progress.set(withTiming(share, { duration: 200, easing: EASE_OUT, reduceMotion: ReduceMotion.System }));
  }, [progress, share]);
  const arc = useAnimatedProps(() => ({ strokeDashoffset: RING_LENGTH * (1 - progress.get()) }));
  if (total > 0 && done === total) return <DoneMark colors={colors} />;
  return (
    <Svg width={GLYPH} height={GLYPH} viewBox="0 0 16 16" fill="none">
      <Circle cx={8} cy={8} r={RING_RADIUS} stroke={colors.track} strokeWidth={1.5} />
      <AnimatedCircle
        cx={8}
        cy={8}
        r={RING_RADIUS}
        stroke={colors.primary}
        strokeWidth={1.5}
        strokeDasharray={`${RING_LENGTH}`}
        animatedProps={arc}
        transform="rotate(-90 8 8)"
      />
    </Svg>
  );
}

function PlanStep({
  step,
  index,
  openness,
  opening,
  colors,
  label,
  onLayout,
}: {
  step: PlanMessage["steps"][number];
  index: number;
  openness: SharedValue<number>;
  opening: SharedValue<boolean>;
  colors: PlanColors;
  label: string;
  onLayout?: ((event: LayoutChangeEvent) => void) | undefined;
}) {
  const start = (Math.min(index, STAGGER_ROWS) * STAGGER_MS) / OPEN_MS;
  const style = useAnimatedStyle(() => {
    const value = openness.get();
    const shown = opening.get() ? interpolate(value, [start, 1], [0, 1], "clamp") : value;
    return {
      opacity: shown,
      transform: [{ translateY: -4 * (1 - shown) }, { scale: 0.98 + 0.02 * shown }],
    };
  });
  return (
    <Animated.View
      style={style}
      accessible
      accessibilityLabel={label}
      className="flex-row items-start gap-3"
      onLayout={onLayout}
    >
      <View className="h-6 justify-center">
        <StepMark state={step.state} colors={colors} />
      </View>
      <View className="min-w-0 flex-1">
        {step.state === "active" ? (
          <ThinkingTextGradient text={step.text} type="body" enabled foreground={colors.primary} muted={colors.muted} />
        ) : (
          <Typography.Paragraph
            style={{
              color: step.state === "done" ? colors.dim : colors.muted,
              textDecorationLine: step.state === "done" ? "line-through" : "none",
            }}
          >
            {step.text}
          </Typography.Paragraph>
        )}
      </View>
    </Animated.View>
  );
}

function currentStepIndex(steps: PlanMessage["steps"]): number {
  const active = steps.findIndex((step) => step.state === "active");
  return active >= 0 ? active : steps.findIndex((step) => step.state !== "done");
}

type StepLayout = (index: number, event: LayoutChangeEvent) => void;

function PlanWindow({
  current,
  canvas,
  children,
}: {
  current: number;
  canvas: string;
  children: (onStepLayout: StepLayout) => ReactNode;
}) {
  const fontScale = useFontScale();
  const reducedMotion = useReducedMotion();
  const scrollRef = useAnimatedRef<Animated.ScrollView>();
  const rows = useRef(new Map<number, { y: number; height: number }>());
  const following = useRef(true);
  const placed = useRef(false);
  const offset = useSharedValue(0);
  const viewportHeight = useSharedValue(0);
  const contentHeight = useSharedValue(0);
  const follow = useCallback(
    (animated: boolean) => {
      const row = rows.current.get(current);
      if (!row || !following.current) return false;
      const above = ROWS_ABOVE_CURRENT * (ROW_HEIGHT + ROW_GAP) * fontScale;
      scrollRef.current?.scrollTo({ y: Math.max(row.y - above, 0), animated });
      return true;
    },
    [current, fontScale, scrollRef],
  );
  useEffect(() => {
    if (placed.current) follow(!reducedMotion);
  }, [follow, reducedMotion]);
  const place = () => {
    if (!placed.current && contentHeight.get() > 0) placed.current = follow(false);
  };
  const onScroll = useAnimatedScrollHandler((event) => {
    offset.set(event.contentOffset.y);
  });
  const noteReading = ({ nativeEvent }: NativeSyntheticEvent<NativeScrollEvent>) => {
    const row = rows.current.get(current);
    const top = nativeEvent.contentOffset.y;
    following.current =
      row === undefined || (row.y + row.height > top && row.y < top + nativeEvent.layoutMeasurement.height);
  };
  const topFade = useAnimatedStyle(() => ({
    opacity: interpolate(offset.get(), [0, FADE_HEIGHT], [0, 1], "clamp"),
  }));
  const bottomFade = useAnimatedStyle(() => ({
    opacity: interpolate(contentHeight.get() - viewportHeight.get() - offset.get(), [0, FADE_HEIGHT], [0, 1], "clamp"),
  }));
  return (
    <View>
      <Animated.ScrollView
        ref={scrollRef}
        nestedScrollEnabled
        alwaysBounceVertical={false}
        style={{ flexGrow: 0, maxHeight: (LONG_PLAN_STEPS + 0.5) * (ROW_HEIGHT + ROW_GAP) * fontScale }}
        contentContainerStyle={{ gap: ROW_GAP, paddingBottom: 12 }}
        scrollEventThrottle={16}
        onScroll={onScroll}
        onScrollBeginDrag={() => {
          following.current = false;
        }}
        onScrollEndDrag={noteReading}
        onMomentumScrollEnd={noteReading}
        onLayout={(event) => viewportHeight.set(event.nativeEvent.layout.height)}
        onContentSizeChange={(_, height) => {
          contentHeight.set(height);
          place();
        }}
      >
        {children((index, { nativeEvent }) => {
          rows.current.set(index, { y: nativeEvent.layout.y, height: nativeEvent.layout.height });
          if (index !== current) return;
          if (placed.current) follow(!reducedMotion);
          else place();
        })}
      </Animated.ScrollView>
      <Animated.View
        pointerEvents="none"
        className="absolute inset-x-0 top-0"
        style={[
          { height: FADE_HEIGHT, experimental_backgroundImage: `linear-gradient(to bottom, ${canvas}, ${canvas}00)` },
          topFade,
        ]}
      />
      <Animated.View
        pointerEvents="none"
        className="absolute inset-x-0 bottom-0"
        style={[
          { height: FADE_HEIGHT, experimental_backgroundImage: `linear-gradient(to top, ${canvas}, ${canvas}00)` },
          bottomFade,
        ]}
      />
    </View>
  );
}

export function ChatPlan({ message }: { message: PlanMessage }) {
  const { t } = useText();
  const colors = usePlanColors();
  const reducedMotion = useReducedMotion();
  const [open, setOpen] = useKeptOpen(`plan:${message.id}`, true);
  const openness = useSharedValue(open ? 1 : 0);
  const opening = useSharedValue(open);
  const contentHeight = useSharedValue(-1);
  useEffect(() => {
    opening.set(open);
    openness.set(
      withTiming(open ? 1 : 0, {
        duration: open ? OPEN_MS : CLOSE_MS,
        easing: open ? EASE_OUT : EASE_CLOSE,
        reduceMotion: ReduceMotion.System,
      }),
    );
  }, [open, opening, openness]);
  const panelStyle = useAnimatedStyle(() => {
    const height = contentHeight.get();
    if (height < 0) return openness.get() === 0 ? { height: 0 } : {};
    return { height: height * openness.get() };
  });
  const total = message.steps.length;
  const done = message.steps.filter((step) => step.state === "done").length;
  const active = message.steps.find((step) => step.state === "active");
  const title = message.stopped ? t("mobile.chat.plan.stopped") : (message.heading ?? t("mobile.chat.plan.title"));
  const headerText = !open && active ? active.text : title;
  const long = total > LONG_PLAN_STEPS;
  const stepRows = (onStepLayout?: StepLayout) =>
    message.steps.map((step, index) => (
      <PlanStep
        key={step.id}
        step={step}
        index={index}
        openness={openness}
        opening={opening}
        colors={colors}
        label={`${t(STATE_LABELS[step.state])}, ${step.text}`}
        onLayout={onStepLayout && ((event) => onStepLayout(index, event))}
      />
    ));
  return (
    <LayoutAnimationConfig skipEntering>
      <View
        className="w-full self-stretch overflow-hidden rounded-[14px] border"
        style={{ borderColor: colors.border, backgroundColor: colors.canvas, borderCurve: "continuous" }}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded: open }}
          accessibilityLabel={`${title}, ${t("mobile.chat.plan.summary", { done, total })}`}
          onPress={() => {
            void haptics.selection();
            setOpen((value) => !value);
          }}
          className="flex-row items-center gap-3 p-3"
          style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
        >
          <SummaryMark done={done} total={total} colors={colors} />
          <Animated.View key={headerText} entering={TITLE_ENTER} className="min-w-0 flex-1">
            <Typography.Paragraph numberOfLines={1} style={{ color: colors.primary }}>
              {headerText}
            </Typography.Paragraph>
          </Animated.View>
          <Typography.Paragraph style={{ color: colors.muted, fontVariant: ["tabular-nums"] }}>
            {t("mobile.chat.plan.count", { done, total })}
          </Typography.Paragraph>
          <Animated.View
            style={{
              transform: [{ rotate: open ? "0deg" : "-90deg" }],
              transitionProperty: "transform",
              transitionDuration: reducedMotion ? 0 : 160,
              transitionTimingFunction: EASE_OUT_CSS,
            }}
          >
            <ChevronDown size={GLYPH} color={colors.muted} />
          </Animated.View>
        </Pressable>
        <Animated.View
          style={[{ overflow: "hidden" }, panelStyle]}
          pointerEvents={open ? "auto" : "none"}
          accessibilityElementsHidden={!open}
          importantForAccessibility={open ? "auto" : "no-hide-descendants"}
        >
          <View
            className={long ? "gap-1 px-3" : "gap-1 px-3 pb-3"}
            onLayout={(event) => contentHeight.set(event.nativeEvent.layout.height)}
          >
            {message.explanation ? (
              <Typography.Paragraph type="body-sm" style={{ color: colors.muted }}>
                {message.explanation}
              </Typography.Paragraph>
            ) : null}
            {long ? (
              <PlanWindow current={currentStepIndex(message.steps)} canvas={colors.canvas}>
                {stepRows}
              </PlanWindow>
            ) : (
              stepRows()
            )}
          </View>
        </Animated.View>
      </View>
    </LayoutAnimationConfig>
  );
}
