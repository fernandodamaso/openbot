import { Typography } from "heroui-native";
import type { ReactNode } from "react";
import { Pressable, View } from "react-native";

export const PICTURE_CORNERS = "rounded-[11px]";

export function PictureTile({
  label,
  picture,
  checked,
  disabled,
  aspectRatio = 1.3,
  className,
  onPress,
}: {
  label: string;
  picture: ReactNode;
  checked: boolean;
  disabled: boolean;
  aspectRatio?: number;
  className: string;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="radio"
      accessibilityLabel={label}
      accessibilityState={{ checked, disabled }}
      disabled={disabled}
      className={`items-center gap-1.5 ${className}`}
      style={{ opacity: disabled ? 0.45 : 1 }}
      onPress={onPress}
    >
      {({ pressed }) => (
        <>
          <View
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
            className={`w-full rounded-grouped border-2 p-[3px] ${checked ? "border-accent" : "border-transparent"}`}
            style={{ transform: [{ scale: pressed && !disabled ? 0.97 : 1 }] }}
          >
            <View className={`w-full overflow-hidden bg-sheet ${PICTURE_CORNERS}`} style={{ aspectRatio }}>
              {picture}
            </View>
          </View>
          <Typography
            type="body-xs"
            numberOfLines={2}
            className={`text-center ${checked ? "font-semibold text-foreground" : "text-grouped-secondary"}`}
          >
            {label}
          </Typography>
        </>
      )}
    </Pressable>
  );
}
