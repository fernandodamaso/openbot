import { Spinner, Typography } from "heroui-native";
import { Pressable, View } from "react-native";
import { useText } from "@/shared/lib/text";
import { lineDirectionStyle, MIRROR_IN_RTL } from "@/shared/lib/text-direction";
import { CornerUpRight } from "@/shared/ui/icons";

const ICON_SIZE = 14;
const TOUCH_AREA = { top: 14, bottom: 8, left: 12, right: 12 };

export function ChatReplyReference({
  preview,
  align,
  loading,
  muted,
  onOpen,
}: {
  preview: string;
  align: "start" | "end";
  loading: boolean;
  muted: string;
  onOpen: (() => void) | undefined;
}) {
  const { t } = useText();
  return (
    <Pressable
      accessible
      accessibilityRole={onOpen ? "button" : "text"}
      accessibilityLabel={t("mobile.chat.reply.to", { text: preview })}
      accessibilityHint={onOpen ? t("mobile.chat.reply.showOriginal") : undefined}
      accessibilityState={{ busy: loading }}
      disabled={!onOpen}
      hitSlop={TOUCH_AREA}
      onPress={onOpen}
      className={`flex-row items-center gap-1 ${align === "end" ? "self-end" : "self-start"}`}
      style={({ pressed }) => ({ opacity: pressed ? 0.55 : 1 })}
    >
      <View className="items-center justify-center" style={{ width: ICON_SIZE, height: ICON_SIZE }}>
        {loading ? (
          <Spinner size="sm" color={muted} style={{ transform: [{ scale: 0.7 }] }} />
        ) : (
          <CornerUpRight size={ICON_SIZE} color={muted} style={MIRROR_IN_RTL} />
        )}
      </View>
      <Typography.Paragraph
        type="body-xs"
        numberOfLines={1}
        className="shrink text-muted"
        style={lineDirectionStyle(preview)}
      >
        {preview}
      </Typography.Paragraph>
    </Pressable>
  );
}
