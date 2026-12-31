import { avatarHeadColor, avatarStyleForSeed } from "@openbot/brand/bloub-avatar";
import { type AvatarMood, avatarMoodIsBusy, avatarMoodPresentation } from "@openbot/brand/bloub-avatar-motion";
import type { AvatarColor, AvatarHue } from "@openbot/contracts/ipc";
import { Canvas, Picture } from "@shopify/react-native-skia";
import { Image } from "expo-image";
import { useThemeColor } from "heroui-native/hooks";
import { memo, type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { PixelRatio, StyleSheet, View } from "react-native";
import Animated, {
  convertToRGBA,
  type DerivedValue,
  Easing,
  ReduceMotion,
  useAnimatedReaction,
  useAnimatedStyle,
  useDerivedValue,
  useSharedValue,
  withRepeat,
  withSequence,
  withSpring,
  withTiming,
} from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import { usePlushFrame } from "@/features/agents/components/use-plush-frame";
import { loadedPlushArt, loadPlushArt, plushPixels } from "@/features/agents/model/plush/plush-assets";
import { type PlushArt, recordPlush } from "@/features/agents/model/plush/plush-draw";
import { PLUSH_BODY_SCALE } from "@/features/agents/model/plush/plush-felt";
import { type PlushGeometry, plushGeometry } from "@/features/agents/model/plush/plush-frames";
import {
  type AvatarPart,
  discardFailedPlushPicture,
  loadPlushPicture,
  type PlushPictureSpec,
  plushPictureName,
  savedPlushPicture,
} from "@/features/agents/model/plush/plush-picture";
import { useAgentMood } from "@/features/workspace/components/use-agent-activity";
import {
  DISCONNECTED_APPEARANCE,
  useConnectionAppearance,
} from "@/features/workspace/components/use-connection-appearance";
import { useMobileWorkspaceSelector } from "@/features/workspace/context/mobile-workspace-context";
import { showsOnline } from "@/features/workspace/model/server-status";
import { useLoopingMotionPreference, useMotionPreference } from "@/shared/lib/motion";
import { useScreenFocusedWhile } from "@/shared/lib/use-screen-focused-while";
import { AgentPhoto, type AgentPhotoProps } from "./agent-photo";

interface BloubAvatarProps extends AgentPhotoProps {
  agentId: string;
  hue: AvatarHue | null;
  color?: AvatarColor | null;
  seed: string;
  size?: number;
  animateIdle?: boolean;
  paused?: boolean;
  thinkingDots?: boolean;
}

type PlushTransition = "pop" | "cut";

export function BloubAvatar({
  activityMood,
  ...props
}: BloubAvatarProps & {
  activityMood?: AvatarMood;
}) {
  if (activityMood !== undefined) return <LiveBloubAvatar {...props} activityMood={activityMood} />;
  return <ChatBloubAvatar {...props} />;
}

function ChatBloubAvatar(props: BloubAvatarProps) {
  return <LiveBloubAvatar {...props} activityMood={useAgentMood(props.agentId)} />;
}

function LiveBloubAvatar({ activityMood, ...props }: BloubAvatarProps & { activityMood: AvatarMood }) {
  const serverId = useMobileWorkspaceSelector(
    (workspace) => props.serverId ?? workspace.agents.find((agent) => agent.id === props.agentId)?.serverId,
  );
  const disconnected = useMobileWorkspaceSelector(
    (workspace) => !workspace.servers.some((server) => server.id === serverId && showsOnline(server)),
  );
  return (
    <BloubAvatarPreview
      {...props}
      serverId={serverId}
      disconnected={disconnected}
      mood={disconnected ? "idle" : activityMood}
    />
  );
}

interface AvatarPreviewOptions {
  mood?: AvatarMood;
  transition?: PlushTransition;
}

export const BloubAvatarPreview = memo(function BloubAvatarPreview(
  props: Omit<BloubAvatarProps, "agentId"> & AgentPhotoProps & AvatarPreviewOptions,
) {
  const size = props.size ?? 54;
  return (
    <AgentPhoto {...props} size={size}>
      <PlushAvatar
        seed={props.seed}
        hue={props.hue}
        color={props.color ?? null}
        size={size}
        mood={props.mood}
        thinkingDots={props.thinkingDots}
        animateIdle={props.animateIdle}
        paused={props.paused}
        disconnected={props.disconnected}
        transition={props.transition}
      />
    </AgentPhoto>
  );
});

const PlushAvatar = memo(function PlushAvatar({
  seed,
  hue,
  color,
  size,
  mood = "idle",
  thinkingDots = true,
  animateIdle = true,
  paused = false,
  disconnected = false,
  transition = "cut",
}: {
  seed: string;
  hue: AvatarHue | null;
  color: AvatarColor | null;
  size: number;
  mood?: AvatarMood;
  thinkingDots?: boolean;
  animateIdle?: boolean;
  paused?: boolean;
  disconnected?: boolean;
  transition?: PlushTransition;
}) {
  const facesMove = useMotionPreference("agentFaces");
  const facesLoop = useLoopingMotionPreference("agentFaces");
  const wantsMotion = facesLoop && !paused && !disconnected && (avatarMoodIsBusy(mood) || animateIdle);
  const focused = useScreenFocusedWhile(wantsMotion);
  const animate = wantsMotion && focused;
  const [live, setLive] = useState(animate);
  if (animate && !live) setLive(true);
  const { shown, style: popStyle } = usePlushPop(seed, hue, color, transition === "pop" && facesMove);
  const appearance = useConnectionAppearance(disconnected);
  const [saturated, setSaturated] = useState(!disconnected);
  useAnimatedReaction(
    () => appearance.get().saturation >= 1,
    (full, previous) => {
      if (full !== previous) scheduleOnRN(setSaturated, full);
    },
  );
  const settling = live && !wantsMotion && !disconnected;
  const [stillShown, setStillShown] = useState(false);
  const showStill = useCallback(() => setStillShown(true), []);
  if (!settling && stillShown) setStillShown(false);
  if (settling && stillShown && saturated) setLive(false);
  const appearanceStyle = useAnimatedStyle(() => ({ opacity: appearance.get().opacity }));
  const saturation = useDerivedValue(() => appearance.get().saturation);
  const drawn = size * PLUSH_BODY_SCALE;
  const pixels = plushPixels(drawn, PixelRatio.get());
  const picture = (
    <PlushPicture
      seed={shown.seed}
      hue={shown.hue}
      color={shown.color}
      mood={mood}
      thinkingDots={thinkingDots}
      size={size}
      pixels={pixels}
      saturation={disconnected ? DISCONNECTED_APPEARANCE.saturation : 1}
      onDisplay={settling ? showStill : undefined}
    />
  );
  return (
    <Animated.View pointerEvents="none" style={[{ width: size, height: size }, appearanceStyle]}>
      <Animated.View
        style={[
          { position: "absolute", left: (size - drawn) / 2, top: (size - drawn) / 2, width: drawn, height: drawn },
          popStyle,
        ]}
      >
        {avatarStyleForSeed(shown.seed) === "flat" ? (
          <FlatBreath amount={animate ? avatarMoodPresentation(mood).breathe : 0} size={drawn}>
            {picture}
          </FlatBreath>
        ) : (
          <>
            {settling || !live ? <View style={StyleSheet.absoluteFill}>{picture}</View> : null}
            {live ? (
              <PlushCanvas
                seed={shown.seed}
                hue={shown.hue}
                color={shown.color}
                mood={mood}
                thinkingDots={thinkingDots}
                size={size}
                pixels={pixels}
                animate={animate}
                saturation={saturation}
                fallback={picture}
              />
            ) : null}
          </>
        )}
      </Animated.View>
    </Animated.View>
  );
});

const BREATH_MS = 1300;

function FlatBreath({ amount, size, children }: { amount: number; size: number; children: ReactNode }) {
  const scale = useSharedValue(1);
  useEffect(() => {
    if (amount <= 0) {
      scale.set(withTiming(1, { duration: 300 }));
      return;
    }
    const easing = Easing.inOut(Easing.sin);
    scale.set(
      withSequence(
        withTiming(1 - amount, { duration: BREATH_MS / 2, easing }),
        withRepeat(withTiming(1 + amount, { duration: BREATH_MS, easing }), -1, true),
      ),
    );
  }, [amount, scale]);
  const style = useAnimatedStyle(() => ({ transform: [{ scale: scale.get() }] }));
  return <Animated.View style={[{ width: size, height: size }, style]}>{children}</Animated.View>;
}

function usePlushPop(seed: string, hue: AvatarHue | null, color: AvatarColor | null, pop: boolean) {
  const [shown, setShown] = useState({ seed, hue, color });
  const target = useRef({ seed, hue, color });
  target.current = { seed, hue, color };
  const scale = useSharedValue(1);
  const changed = shown.seed !== seed || shown.hue !== hue || shown.color !== color;
  useEffect(() => {
    if (!changed) return;
    if (!pop) {
      scale.set(1);
      setShown(target.current);
      return;
    }
    const swap = () => {
      setShown(target.current);
      scale.set(withSpring(1, { duration: 420, dampingRatio: 0.55, reduceMotion: ReduceMotion.Never }));
    };
    scale.set(
      withTiming(
        0,
        { duration: 225, easing: Easing.inOut(Easing.cubic), reduceMotion: ReduceMotion.Never },
        (finished) => {
          if (finished) scheduleOnRN(swap);
        },
      ),
    );
  }, [changed, pop, scale]);
  const style = useAnimatedStyle(() => ({ transform: [{ scale: scale.get() }] }));
  return { shown: changed && !pop ? { seed, hue, color } : shown, style };
}

function usePlushArt(shape: PlushGeometry["shape"], color: string, pixels: number): PlushArt | null {
  const key = `${shape}|${color}|${pixels}`;
  const ready = loadedPlushArt(shape, color, pixels);
  const [loaded, setLoaded] = useState<{ key: string; art: PlushArt } | null>(null);
  useEffect(() => {
    if (ready) return;
    let current = true;
    loadPlushArt(shape, color, pixels).then(
      (art) => {
        if (current) setLoaded({ key, art });
      },
      () => undefined,
    );
    return () => {
      current = false;
    };
  }, [color, key, pixels, ready, shape]);
  return ready ?? (loaded?.key === key ? loaded.art : null);
}

function PlushCanvas({
  seed,
  hue,
  color,
  mood,
  thinkingDots,
  size,
  pixels,
  animate,
  saturation,
  fallback,
}: {
  seed: string;
  hue: AvatarHue | null;
  color: AvatarColor | null;
  mood: AvatarMood;
  thinkingDots: boolean;
  size: number;
  pixels: number;
  animate: boolean;
  saturation: DerivedValue<number>;
  fallback: ReactNode;
}) {
  const drawn = size * PLUSH_BODY_SCALE;
  const geometry = useMemo(() => plushGeometry(seed, mood, thinkingDots, size), [seed, mood, thinkingDots, size]);
  const art = usePlushArt(geometry.shape, avatarHeadColor(seed, hue, color), pixels);
  const frame = usePlushFrame(geometry, animate && art !== null);
  const picture = useDerivedValue(() => recordPlush(frame.get(), art, drawn, saturation.get()));
  if (!art) return fallback;
  return (
    <Canvas accessibilityElementsHidden accessible={false} pointerEvents="none" style={{ width: drawn, height: drawn }}>
      <Picture picture={picture} />
    </Canvas>
  );
}

function usePlushPicture(spec: PlushPictureSpec): string | null {
  const name = plushPictureName(spec);
  const known = savedPlushPicture(spec);
  const [loaded, setLoaded] = useState<{ name: string; uri: string } | null>(null);
  const { seed, hue, color, mood, thinkingDots, size, pixels, saturation, part } = spec;
  useEffect(() => {
    if (known) return;
    let current = true;
    void loadPlushPicture({ seed, hue, color, mood, thinkingDots, size, pixels, saturation, part }).then((uri) => {
      if (current && uri) setLoaded({ name, uri });
    });
    return () => {
      current = false;
    };
  }, [color, hue, known, mood, name, part, pixels, saturation, seed, size, thinkingDots]);
  return known ?? (loaded?.name === name ? loaded.uri : null);
}

function usePlushPictureRecovery(spec: PlushPictureSpec) {
  const wanted = useRef(spec);
  wanted.current = spec;
  const redrawn = useRef<string | null>(null);
  const [reloads, setReloads] = useState(0);
  const [lostPicture, setLostPicture] = useState<{ name: string } | null>(null);
  const lost = lostPicture?.name === plushPictureName(spec) && !savedPlushPicture(spec);
  const onLoad = () => {
    redrawn.current = null;
  };
  const onError = () => {
    const name = plushPictureName(spec);
    if (redrawn.current === name) return;
    redrawn.current = name;
    discardFailedPlushPicture(spec);
    void loadPlushPicture(spec).then((uri) => {
      if (plushPictureName(wanted.current) !== name) return;
      if (uri) {
        setReloads((count) => count + 1);
        return;
      }
      redrawn.current = null;
      setLostPicture({ name });
    });
  };
  return { reloads, lost, onLoad, onError };
}

function PlushPicture({
  seed,
  hue,
  color,
  mood,
  thinkingDots,
  size,
  pixels,
  saturation,
  part,
  tint,
  crossfade = false,
  keepsLast = false,
  onDisplay,
}: PlushPictureSpec & {
  size: number;
  tint?: string;
  crossfade?: boolean;
  keepsLast?: boolean;
  onDisplay?: () => void;
}) {
  const spec = { seed, hue, color, mood, thinkingDots, size, pixels, saturation, part };
  const drawn = usePlushPicture(spec);
  const { reloads, lost, onLoad, onError } = usePlushPictureRecovery(spec);
  const side = size * PLUSH_BODY_SCALE;
  const identity = `${seed}|${hue ?? ""}|${color ?? ""}`;
  const last = useRef<{ identity: string; uri: string; tint: string | undefined } | null>(null);
  if (drawn) last.current = { identity, uri: drawn, tint };
  const shown = keepsLast || last.current?.identity === identity ? last.current : null;
  return (
    <Image
      key={reloads}
      accessible={false}
      source={shown && !lost ? { uri: shown.uri } : null}
      recyclingKey={keepsLast ? null : identity}
      cachePolicy="memory"
      tintColor={shown?.tint}
      transition={crossfade ? 150 : 0}
      onLoad={onLoad}
      onError={drawn ? onError : undefined}
      onDisplay={onDisplay}
      style={{ width: side, height: side }}
    />
  );
}

export const BloubAvatarThumbnail = memo(function BloubAvatarThumbnail(
  props: Omit<BloubAvatarProps, "agentId"> & AgentPhotoProps,
) {
  return (
    <AgentPhoto {...props} size={props.size ?? 48}>
      <AvatarThumbnail {...props} />
    </AgentPhoto>
  );
});

const PREPARE_DELAY_MS = 300;

export function usePreparedThumbnails(
  options: () => readonly { seed: string; size: number }[],
  hue: AvatarHue | null,
  color: AvatarColor | null,
) {
  useEffect(() => {
    let current = true;
    const prepare = async () => {
      for (const { seed, size } of options()) {
        if (!current) return;
        const pixels = plushPixels(size * PLUSH_BODY_SCALE, PixelRatio.get());
        await loadPlushPicture({ seed, hue, color, mood: "idle", size, pixels, saturation: 1 });
      }
    };
    const timer = setTimeout(() => void prepare(), PREPARE_DELAY_MS);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [color, hue, options]);
}

export const AvatarThumbnail = memo(function AvatarThumbnail({
  seed,
  hue,
  color = null,
  size = 48,
  disconnected = false,
  animateColor = false,
  keepsLast = false,
  part,
}: Omit<BloubAvatarProps, "agentId"> & {
  animateColor?: boolean;
  keepsLast?: boolean;
  part?: AvatarPart;
}) {
  const foreground = useThemeColor("foreground");
  const drawn = size * PLUSH_BODY_SCALE;
  return (
    <View
      pointerEvents="none"
      style={{ width: size, height: size, opacity: disconnected ? DISCONNECTED_APPEARANCE.opacity : 1 }}
    >
      <View style={{ position: "absolute", left: (size - drawn) / 2, top: (size - drawn) / 2 }}>
        <PlushPicture
          seed={seed}
          hue={hue}
          color={color}
          mood="idle"
          size={size}
          pixels={plushPixels(drawn, PixelRatio.get())}
          saturation={disconnected ? DISCONNECTED_APPEARANCE.saturation : 1}
          crossfade={animateColor}
          keepsLast={keepsLast}
          part={part}
          tint={part === "eyes" && avatarStyleForSeed(seed) === "flat" ? foreground : undefined}
        />
      </View>
    </View>
  );
});

function saturateColor(color: string, saturation: number) {
  if (saturation >= 1) return color;
  const [r, g, b, a] = convertToRGBA(color);
  const gray = r * 0.213 + g * 0.715 + b * 0.072;
  const channel = (value: number) => Math.round((gray + (value - gray) * saturation) * 255);
  return `rgba(${channel(r)}, ${channel(g)}, ${channel(b)}, ${a})`;
}

export function thumbnailColor(color: string, disconnected: boolean) {
  return disconnected ? saturateColor(color, DISCONNECTED_APPEARANCE.saturation) : color;
}
