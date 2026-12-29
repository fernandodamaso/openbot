import {
  type AttachmentSummary,
  type ImageGenerationAspectRatio,
  type ImageGenerationInfo,
  imageAspectRatioOf,
  imagePixelSize,
} from "@openbot/contracts/ipc";
import { ATTACHMENT_PREVIEW_EDGE } from "@openbot/contracts/team-protocol/attachment-preview-v1";
import MaskedView from "@react-native-masked-view/masked-view";
import { Image } from "expo-image";
import { Button, Typography } from "heroui-native";
import { useThemeColor } from "heroui-native/hooks";
import { useEffect, useState } from "react";
import { PixelRatio, Platform, Pressable, useWindowDimensions, View } from "react-native";
import Animated, { ReduceMotion, useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";
import Svg, { Defs, RadialGradient, Rect, Stop } from "react-native-svg";
import { scheduleOnRN } from "react-native-worklets";
import { useReducedMotion } from "@/shared/lib/motion";
import { EASE_OUT } from "@/shared/lib/motion-values";
import { useText } from "@/shared/lib/text";
import { Download, X } from "@/shared/ui/icons";
import type { ImageDimensions } from "../model/image-dimensions";
import { useAttachmentDownload } from "../model/large-files";
import { PLACEHOLDER_IMAGE, thumbhashPlaceholder, useAttachmentFile } from "./attachment-preview";
import { isViewableImage, useChatImageSource } from "./chat-image-viewer";
import { ImageGenerationCanvas } from "./image-generation-canvas";

export type ImageGenerationStatus = "generating" | "completed" | "failed" | "interrupted";

const MAX_WIDTH = 300;
const MAX_HEIGHT = 380;
const REVEAL_DURATION = 720;
const FRAME_RADIUS = 22;
const COPY_MAX_STRETCH = 1.2;

export function imageGenerationStatus(streaming: boolean, status: string | undefined): ImageGenerationStatus {
  if (streaming || status === "streaming") return "generating";
  if (status === "failed") return "failed";
  if (status === "interrupted") return "interrupted";
  return "completed";
}

function requestedRatio(aspectRatio: ImageGenerationAspectRatio) {
  if (aspectRatio === "portrait") return 4 / 5;
  if (aspectRatio === "landscape") return 4 / 3;
  return 1;
}

function generationFrame(ratio: number, maxWidth: number) {
  const width = Math.min(maxWidth, MAX_HEIGHT * ratio);
  return { width: Math.round(width), height: Math.round(width / ratio) };
}

export function ChatImageGeneration({
  generation,
  status,
  attachment,
  serverId,
}: {
  generation: ImageGenerationInfo;
  status: ImageGenerationStatus;
  attachment: AttachmentSummary | undefined;
  serverId: string;
}) {
  const { width: windowWidth } = useWindowDimensions();
  const { t, format, sourceText } = useText();
  const [base, accent, surface, muted] = useThemeColor(["muted", "accent", "surface-secondary", "muted"]);
  const [copyFailed, setCopyFailed] = useState(false);
  const [previewError, setPreviewError] = useState(false);
  const [loaded, setLoaded] = useState<ImageDimensions | null>(null);
  const [revealed, setRevealed] = useState(false);
  const [watched, setWatched] = useState(status === "generating");
  if (status === "generating" && !watched) setWatched(true);
  const shown = attachment ?? PLACEHOLDER_IMAGE;
  const completed = status === "completed" && Boolean(attachment);
  const { download, request } = useAttachmentDownload(serverId, shown);
  const ask = completed && download === "ask";
  const tooLarge = completed && download === "desktop";
  const copy = useAttachmentFile(serverId, shown, completed, false, true);
  const hostSize = status === "completed" ? imagePixelSize(generation.resolution) : null;
  const dimensions =
    copy.dimensions ??
    loaded ??
    (hostSize && imageAspectRatioOf(hostSize) === generation.aspectRatio ? hostSize : null);
  const ratio = dimensions ? dimensions.width / dimensions.height : requestedRatio(generation.aspectRatio);
  const frame = generationFrame(ratio, Math.min(MAX_WIDTH, windowWidth - 64));
  const copyIsSharp =
    Math.max(frame.width, frame.height) * PixelRatio.get() <= ATTACHMENT_PREVIEW_EDGE * COPY_MAX_STRETCH;
  const wantsFull = completed && (copyFailed || (!copyIsSharp && Boolean(copy.uri)));
  const full = useAttachmentFile(serverId, shown, wantsFull, false, false);
  const copyUri = copyFailed ? null : copy.uri;
  const uri = full.uri ?? copyUri;
  const queryError = full.query.error ?? copy.query.error;
  const unavailable = status === "completed" && !attachment;
  const downloadFailed = previewError || (!uri && Boolean(queryError));
  const failed = status === "failed" || status === "interrupted" || unavailable || downloadFailed;
  const ready = status === "completed" && Boolean(uri) && !downloadFailed;
  const source = useChatImageSource(
    ready && attachment && isViewableImage(attachment) ? attachment.id : null,
    FRAME_RADIUS,
  );
  const label = unavailable
    ? t("mobile.chat.imageGeneration.unavailable")
    : downloadFailed
      ? t("mobile.chat.imageGeneration.loadFailed")
      : status === "failed"
        ? t("mobile.chat.imageGeneration.failed")
        : status === "interrupted"
          ? t("mobile.chat.imageGeneration.interrupted")
          : tooLarge
            ? t("mobile.chat.attachment.openOnDesktopDetail", { size: format.fileSize(shown.size) })
            : ask
              ? t("mobile.chat.attachment.downloadLargeDetail", { size: format.fileSize(shown.size) })
              : ready && loaded
                ? t("mobile.chat.imageGeneration.image")
                : status === "completed"
                  ? t("mobile.chat.imageGeneration.loading")
                  : t("mobile.chat.imageGeneration.generating");
  const error = downloadFailed
    ? queryError
      ? sourceText(queryError.message)
      : t("mobile.chat.imageGeneration.previewUnavailable")
    : unavailable
      ? t("mobile.chat.imageGeneration.previewUnavailable")
      : status === "failed"
        ? generation.error
          ? sourceText(generation.error)
          : t("mobile.chat.imageGeneration.didNotComplete")
        : status === "interrupted"
          ? generation.error
            ? sourceText(generation.error)
            : t("mobile.chat.imageGeneration.wasInterrupted")
          : null;

  return (
    <View className="max-w-full gap-2" accessibilityLiveRegion="polite">
      <Animated.View
        ref={source.origin}
        collapsable={false}
        accessible={!loaded && !ask}
        accessibilityRole="image"
        accessibilityLabel={label}
        accessibilityState={{ busy: !failed && !ask && !tooLarge && !loaded }}
        style={{
          width: frame.width,
          height: frame.height,
          maxWidth: "100%",
          borderRadius: FRAME_RADIUS,
          borderCurve: "continuous",
          overflow: "hidden",
          backgroundColor: surface,
        }}
      >
        {!revealed ? (
          <ImageGenerationCanvas
            width={frame.width}
            height={frame.height}
            running={!failed && !ask && !tooLarge}
            failed={failed}
            base={base}
            accent={accent}
          />
        ) : null}
        {failed ? (
          <View className="absolute inset-0 items-center justify-center" pointerEvents="none">
            <View className="size-10 items-center justify-center rounded-full bg-background/80">
              <X size={20} color={String(muted)} />
            </View>
          </View>
        ) : null}
        {ask && !uri && !failed ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={label}
            accessibilityHint={t("mobile.chat.attachment.downloadLargeHint")}
            className="absolute inset-0 items-center justify-center"
            onPress={request}
          >
            <View className="size-10 items-center justify-center rounded-full bg-background/80">
              <Download size={20} color={String(muted)} />
            </View>
          </Pressable>
        ) : null}
        {!revealed && generation.resolution ? (
          <View className="absolute top-2.5 left-2.5 rounded-full bg-background/70 px-2 py-0.5" pointerEvents="none">
            <Typography.Paragraph type="body-xs" className="text-muted">
              {generation.resolution}
            </Typography.Paragraph>
          </View>
        ) : null}
        {!revealed && !failed ? (
          <View className="absolute bottom-2.5 left-2.5 rounded-full bg-background/70 px-2.5 py-1" pointerEvents="none">
            <Typography.Paragraph type="body-xs" className="font-semibold text-foreground">
              {label}
            </Typography.Paragraph>
          </View>
        ) : null}
        {ready && uri ? (
          <GeneratedImageReveal
            uri={uri}
            placeholder={copyUri && copyUri !== uri ? { uri: copyUri } : thumbhashPlaceholder(shown)}
            width={frame.width}
            height={frame.height}
            prompt={generation.prompt}
            animate={watched}
            onLoad={(size) =>
              setLoaded((current) => (current?.width === size.width && current.height === size.height ? current : size))
            }
            onRevealed={() => setRevealed(true)}
            onError={() => {
              if (uri === copyUri && !full.uri) setCopyFailed(true);
              else setPreviewError(true);
            }}
            hiddenStyle={source.hiddenStyle}
            onPress={() => {
              if (attachment) source.open?.(attachment);
            }}
          />
        ) : null}
      </Animated.View>
      {generation.prompt || error ? (
        <View className="gap-0.5 px-1" style={{ maxWidth: frame.width }}>
          {failed ? (
            <Typography.Paragraph type="body-sm" className="font-semibold text-foreground">
              {label}
            </Typography.Paragraph>
          ) : null}
          {generation.prompt ? (
            <Typography.Paragraph type="body-xs" numberOfLines={2} className="text-muted">
              “{generation.prompt}”
            </Typography.Paragraph>
          ) : null}
          {error ? (
            <Typography.Paragraph type="body-xs" accessibilityRole="alert" className="text-danger-text">
              {error}
            </Typography.Paragraph>
          ) : null}
        </View>
      ) : null}
      {downloadFailed && attachment ? (
        <Button
          variant="ghost"
          size="sm"
          className="self-start"
          onPress={() => {
            setPreviewError(false);
            if (!copyFailed) void copy.query.refetch();
            if (wantsFull) void full.query.refetch();
          }}
        >
          <Button.Label>{t("mobile.chat.attachment.retryImage")}</Button.Label>
        </Button>
      ) : null}
    </View>
  );
}

function GeneratedImageReveal({
  uri,
  placeholder,
  width,
  height,
  prompt,
  animate,
  hiddenStyle,
  onLoad,
  onRevealed,
  onError,
  onPress,
}: {
  uri: string;
  placeholder: ReturnType<typeof thumbhashPlaceholder> | { uri: string };
  width: number;
  height: number;
  prompt: string | undefined;
  animate: boolean;
  hiddenStyle: ReturnType<typeof useChatImageSource>["hiddenStyle"];
  onLoad: (size: ImageDimensions) => void;
  onRevealed: () => void;
  onError: () => void;
  onPress: () => void;
}) {
  const reducedMotion = useReducedMotion();
  const masked = Platform.OS === "ios" && !reducedMotion && animate;
  const progress = useSharedValue(0);
  const { t } = useText();
  const [decoded, setDecoded] = useState(false);
  const [revealed, setRevealed] = useState(false);
  useEffect(() => {
    if (!decoded) return;
    progress.set(
      withTiming(
        1,
        {
          duration: animate && !reducedMotion ? REVEAL_DURATION : 150,
          easing: EASE_OUT,
          reduceMotion: ReduceMotion.Never,
        },
        (finished) => {
          if (finished) scheduleOnRN(setRevealed, true);
        },
      ),
    );
  }, [animate, decoded, progress, reducedMotion]);
  useEffect(() => {
    if (revealed) onRevealed();
  }, [revealed, onRevealed]);
  const diameter = Math.hypot(width, height) * 1.25;
  const maskStyle = useAnimatedStyle(() => ({
    transform: [{ scale: 0.04 + progress.get() * 0.96 }],
  }));
  const fadeStyle = useAnimatedStyle(() => ({
    opacity: progress.get(),
    transform: [{ scale: 1.03 - progress.get() * 0.03 }],
  }));
  const image = (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={t("mobile.chat.imageGeneration.preview")}
      onPress={onPress}
      style={{ width, height }}
    >
      <Animated.View style={[{ width, height }, hiddenStyle]}>
        <Image
          source={uri}
          placeholder={placeholder}
          placeholderContentFit="cover"
          contentFit="cover"
          transition={0}
          accessibilityLabel={prompt ?? t("mobile.chat.imageGeneration.image")}
          style={{ width, height }}
          onLoad={({ source }) => {
            setDecoded(true);
            if (source.width > 0 && source.height > 0) onLoad({ width: source.width, height: source.height });
          }}
          onError={onError}
        />
      </Animated.View>
    </Pressable>
  );
  if (revealed || !masked)
    return (
      <Animated.View style={[{ position: "absolute", inset: 0 }, revealed ? null : fadeStyle]}>{image}</Animated.View>
    );
  return (
    <MaskedView
      style={{ position: "absolute", inset: 0 }}
      maskElement={
        <View style={{ flex: 1, alignItems: "center", justifyContent: "center" }}>
          <Animated.View style={[{ width: diameter, height: diameter }, maskStyle]}>
            <Svg width="100%" height="100%">
              <Defs>
                <RadialGradient id="generated-image-reveal" cx="50%" cy="50%" r="50%">
                  <Stop offset="0" stopColor="#000" stopOpacity={1} />
                  <Stop offset="0.72" stopColor="#000" stopOpacity={1} />
                  <Stop offset="1" stopColor="#000" stopOpacity={0} />
                </RadialGradient>
              </Defs>
              <Rect width="100%" height="100%" fill="url(#generated-image-reveal)" />
            </Svg>
          </Animated.View>
        </View>
      }
    >
      {image}
    </MaskedView>
  );
}
