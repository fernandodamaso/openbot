import { Button, Capsule, HStack, Image, Spacer, Text, VStack } from "@expo/ui/swift-ui";
import {
  Animation,
  activityBackgroundTint,
  animation,
  background,
  buttonStyle,
  clipShape,
  font,
  foregroundStyle,
  frame,
  lineLimit,
  monospacedDigit,
  multilineTextAlignment,
  padding,
  privacySensitive,
  resizable,
  shapes,
} from "@expo/ui/swift-ui/modifiers";
import {
  addUserInteractionListener,
  createLiveActivity,
  type LiveActivityEnvironment,
  type LiveActivityLayout,
  widgetsDirectory,
} from "expo-widgets";
import { DICTATION_LINK } from "@/features/voice/model/voice-call-link";
import type {
  DictationActivityCommand,
  DictationActivityLoader,
  DictationActivityNative,
  DictationActivityProps,
} from "./dictation-activity.types";

type DictationLayoutProps = DictationActivityProps & { dir: string; relevanceScore: number };

function dictationLayout(props: DictationLayoutProps, environment: LiveActivityEnvironment): LiveActivityLayout {
  "widget";
  const stale = environment.isStale === true;
  const ink = "#FFFFFF";
  const faint = "#FFFFFF99";
  const warning = "#FF9F0A";
  const live = props.recording && !stale;
  const avatar = (size: number) =>
    props.avatar ? (
      <Image
        uiImage={props.dir + props.avatar}
        modifiers={
          props.photo
            ? [resizable(), frame({ width: size, height: size }), clipShape("circle")]
            : [resizable(), frame({ width: size, height: size })]
        }
      />
    ) : (
      <Image systemName="mic.fill" color={props.tint} size={size * 0.6} />
    );
  const wave = (count: number, height: number, bar: number, gap: number) => {
    const shown = props.levels.slice(-count);
    const quiet: number[] = new Array(count - shown.length).fill(0);
    const bars = quiet.concat(shown).map((level, index) => ({ id: `bar-${index}`, level }));
    return (
      <HStack spacing={gap} modifiers={[frame({ height })]}>
        {bars.map(({ id, level }) => (
          <Capsule
            key={id}
            modifiers={[
              foregroundStyle(props.muted || !live ? faint : props.tint),
              frame({ width: bar, height: props.muted || !live ? bar : bar + ((height - bar) * level) / 9 }),
              animation(Animation.easeInOut({ duration: 0.45 }), props.beat),
            ]}
          />
        ))}
      </HStack>
    );
  };
  const timer = (size: number, color: string, width: number) => (
    <Text
      timerInterval={{ lower: new Date(props.startedAt), upper: new Date(props.startedAt + 86_400_000) }}
      countsDown={false}
      modifiers={[
        font({ size, weight: "medium" }),
        monospacedDigit(),
        foregroundStyle(color),
        lineLimit(1),
        multilineTextAlignment("trailing"),
        frame({ width, alignment: "trailing" }),
      ]}
    />
  );
  const title = (size: number) => (
    <VStack alignment="leading" spacing={1}>
      <Text modifiers={[font({ size, weight: "semibold" }), foregroundStyle(ink), lineLimit(1), privacySensitive()]}>
        {props.name}
      </Text>
      <Text
        modifiers={[font({ size: size - 2 }), foregroundStyle(props.muted && live ? warning : faint), lineLimit(1)]}
      >
        {stale ? props.endedLabel : props.status}
      </Text>
    </VStack>
  );
  const header = (picture: number, size: number) => (
    <HStack spacing={12}>
      {avatar(picture)}
      {title(size)}
      <Spacer />
      {live ? timer(size, faint, 64) : null}
    </HStack>
  );
  const control = (
    action: string,
    symbol: "mic.fill" | "mic.slash.fill" | "xmark" | "arrow.up",
    size: number,
    color: string,
    fill: string,
  ) => (
    <Button key={action} target={`dictation:${action}:${props.dictationId}`} modifiers={[buttonStyle("plain")]}>
      <Image
        systemName={symbol}
        color={color}
        size={size * 0.42}
        modifiers={[frame({ width: size, height: size }), background(fill, shapes.circle())]}
      />
    </Button>
  );
  const panel = (size: number, bars: number) => (
    <HStack spacing={10}>
      {props.controls && live
        ? control(
            props.muted ? "unmute" : "mute",
            props.muted ? "mic.slash.fill" : "mic.fill",
            size,
            props.muted ? "#000000" : ink,
            props.muted ? ink : "#FFFFFF2E",
          )
        : null}
      <Spacer />
      {wave(bars, size * 0.7, 3, 3)}
      <Spacer />
      {props.controls && live ? control("cancel", "xmark", size, ink, "#FFFFFF2E") : null}
      {props.controls && live ? control("send", "arrow.up", size, props.sendInk, props.sendFill) : null}
    </HStack>
  );
  const compactState = () =>
    props.muted && live ? (
      <Image systemName="mic.slash.fill" color={warning} size={14} />
    ) : live ? (
      wave(5, 16, 3, 2)
    ) : (
      <Image systemName={stale ? "mic.slash.fill" : "paperplane.fill"} color={props.tint} size={13} />
    );
  return {
    banner: (
      <VStack spacing={12} modifiers={[padding({ horizontal: 16, vertical: 14 }), activityBackgroundTint("#000000")]}>
        {header(40, 16)}
        {live ? panel(42, 24) : null}
      </VStack>
    ),
    bannerSmall: (
      <HStack spacing={10} modifiers={[padding({ horizontal: 12, vertical: 10 }), activityBackgroundTint("#000000")]}>
        {avatar(34)}
        {title(15)}
        <Spacer />
        {compactState()}
      </HStack>
    ),
    compactLeading: <HStack modifiers={[padding({ leading: 4 })]}>{avatar(22)}</HStack>,
    narrowCompactLeading: avatar(22),
    compactTrailing: <HStack modifiers={[padding({ trailing: 4 })]}>{compactState()}</HStack>,
    narrowCompactTrailing: compactState(),
    minimal: compactState(),
    expandedBottom: (
      <VStack spacing={10} modifiers={[padding({ horizontal: 6 })]}>
        {header(40, 15)}
        {live ? panel(42, 24) : null}
      </VStack>
    ),
  };
}

const ACTIVITY_NAME = "Dictation";
const RELEVANCE = 100;
const COMMAND = /^dictation:(mute|unmute|cancel|send):(.+)$/u;

function readCommand(target: string): DictationActivityCommand | null {
  const match = COMMAND.exec(target);
  const action = match?.[1];
  const dictationId = match?.[2];
  if (!dictationId || (action !== "mute" && action !== "unmute" && action !== "cancel" && action !== "send"))
    return null;
  return { action, dictationId };
}

let native: DictationActivityNative | undefined;
const endedIds = new Set<string>();

function endActivity(activity: { getId(): string; end(policy: "immediate"): Promise<void> }): Promise<void> {
  endedIds.add(activity.getId());
  return activity.end("immediate").catch(() => undefined);
}

export const dictationActivity: DictationActivityLoader = () => {
  if (native) return native;
  const dir = widgetsDirectory ?? "";
  const factory = createLiveActivity<DictationLayoutProps>(ACTIVITY_NAME, dictationLayout);
  const layoutProps = (props: DictationActivityProps) => ({ ...props, dir, relevanceScore: RELEVANCE });
  native = {
    start(props, staleDate) {
      const [existing, ...others] = factory.getInstances().filter((instance) => !endedIds.has(instance.getId()));
      for (const other of others) void endActivity(other);
      if (existing) void existing.update(layoutProps(props), staleDate).catch(() => undefined);
      const activity = existing ?? factory.start(layoutProps(props), DICTATION_LINK, staleDate);
      return {
        update: (next, nextStale) => activity.update(layoutProps(next), nextStale),
        end: () => endActivity(activity),
      };
    },
    endAll() {
      for (const activity of factory.getInstances()) void endActivity(activity);
    },
    onCommand(receive) {
      const subscription = addUserInteractionListener((event) => {
        const command = readCommand(event.target);
        if (command) receive(command);
      });
      return () => subscription.remove();
    },
  };
  return native;
};
