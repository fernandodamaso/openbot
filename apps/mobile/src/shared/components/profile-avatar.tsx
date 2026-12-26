import { Image } from "expo-image";
import { Typography } from "heroui-native";
import { useState } from "react";
import { View } from "react-native";
import { useCSSVariable } from "uniwind";
import { nameInitials } from "@/shared/lib/name-initials";

interface ProfileAvatarProps {
  name: string;
  imageUrl?: string | null;
  size?: number;
}

export function ProfileAvatar({ name, imageUrl, size = 48 }: ProfileAvatarProps) {
  const neutralBackground = String(useCSSVariable("--openbot-border-grouped"));
  const neutralForeground = String(useCSSVariable("--openbot-text-grouped-secondary"));
  const [failedImageUrl, setFailedImageUrl] = useState<string | null>(null);
  const imageFailed = imageUrl === failedImageUrl;

  return (
    <View
      className="items-center justify-center overflow-hidden"
      style={{
        backgroundColor: neutralBackground,
        borderCurve: "continuous",
        borderRadius: size / 2,
        height: size,
        width: size,
      }}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      <Typography
        weight="semibold"
        style={{
          fontSize: Math.max(12, size * 0.3),
          lineHeight: size * 0.4,
          color: neutralForeground,
        }}
      >
        {nameInitials(name)}
      </Typography>
      {imageUrl && !imageFailed ? (
        <Image
          source={{ uri: imageUrl }}
          contentFit="cover"
          style={{ height: size, position: "absolute", width: size }}
          onError={() => setFailedImageUrl(imageUrl)}
        />
      ) : null}
    </View>
  );
}
