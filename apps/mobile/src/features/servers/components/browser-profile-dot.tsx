import { avatarHueSwatch } from "@openbot/brand/bloub-avatar";
import type { AvatarHue } from "@openbot/contracts/ipc";
import { View } from "react-native";
import { useCSSVariable } from "uniwind";

export function BrowserProfileDot({ hue }: { hue: AvatarHue | "shared" | null }) {
  const muted = String(useCSSVariable("--openbot-text-grouped-secondary"));
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={{
        width: 12,
        height: 12,
        borderRadius: 6,
        backgroundColor: hue === null ? "transparent" : hue === "shared" ? muted : avatarHueSwatch(hue),
        borderWidth: hue === null ? 1.5 : 0,
        borderColor: muted,
      }}
    />
  );
}
