import { useIsFocused } from "expo-router";
import { Typography } from "heroui-native";
import { View } from "react-native";
import { useCSSVariable, useUniwind } from "uniwind";
import {
  ChatBackdropLayer,
  useBackdropReplyFill,
  useChatBackdropBase,
  useChatScreenBackground,
} from "@/features/chat/components/chat-backdrop-layer";
import { readableOn } from "@/features/onboarding/model/onboarding-colors";
import { PICTURE_CORNERS } from "@/features/settings/components/picture-tile";
import { useChatBackdrop } from "@/features/settings/model/chat-backdrop";
import {
  PLAIN_BUBBLE_SHARE,
  tintedMessageColor,
  useCustomMessageColor,
  useMessageColor,
} from "@/features/settings/model/message-color";
import { mixColor } from "@/shared/lib/mix-color";
import { useText } from "@/shared/lib/text";

const PREVIEW_HEIGHT = 156;
export const SAMPLE_AGENT_COLOR = "#b474f4";

export function AppearancePreview() {
  const { t } = useText();
  const focused = useIsFocused();
  const dark = useUniwind().theme === "dark";
  const mode = useMessageColor((state) => state.mode);
  const customColor = useCustomMessageColor();
  const style = useMessageColor((state) => state.style);
  const seeThrough = useMessageColor((state) => state.seeThrough);
  const pageColor = useChatBackdrop((state) =>
    state.choice === "agent" ? state.agentPage?.bubbles?.yours : undefined,
  );
  const [surfaceColor, controlColor] = useCSSVariable(["--openbot-bg-surface", "--openbot-bg-control"]);
  const surface = String(surfaceColor);
  const control = String(controlColor);
  const backdropBase = useChatBackdropBase();
  const base = useChatScreenBackground();
  const plain =
    seeThrough && backdropBase !== null ? `${control}99` : (mixColor(base, control, PLAIN_BUBBLE_SHARE) ?? control);
  const reply = useBackdropReplyFill() ?? plain;
  const solid = pageColor ?? (mode === "custom" ? customColor : SAMPLE_AGENT_COLOR);
  const bubble = mode === "none" ? plain : style === "tint" ? tintedMessageColor(solid, surface, dark) : solid;
  return (
    <View
      className="px-[15px] pt-[15px] pb-2.5"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      <View
        className={`overflow-hidden ${PICTURE_CORNERS}`}
        style={{ minHeight: PREVIEW_HEIGHT, borderCurve: "continuous", backgroundColor: base }}
      >
        <ChatBackdropLayer variant="preview" active={focused} />
        <View className="grow justify-center gap-2 p-4">
          <View className="max-w-[80%] self-end rounded-2xl px-3 py-2" style={{ backgroundColor: bubble }}>
            <Typography type="body-sm" style={{ color: readableOn(bubble) }}>
              {t("mobile.settings.appearance.backdrop.previewQuestion")}
            </Typography>
          </View>
          <View className="max-w-[85%] self-start rounded-2xl px-3 py-2" style={{ backgroundColor: reply }}>
            <Typography type="body-sm" className="text-foreground">
              {t("mobile.settings.appearance.backdrop.previewAnswer")}
            </Typography>
          </View>
        </View>
      </View>
    </View>
  );
}
