import type { AvatarColor } from "@openbot/contracts/ipc";
import { Pressable, View } from "react-native";
import { readableOn } from "@/features/onboarding/model/onboarding-colors";
import { Check } from "@/shared/ui/icons";

export interface ColorSwatch<T extends AvatarColor | null> {
  id: string;
  label: string;
  value: T;
  color: string;
}

export function ColorSwatches<T extends AvatarColor | null>({
  label,
  swatches,
  value,
  disabled,
  onChange,
}: {
  label: string;
  swatches: readonly ColorSwatch<T>[];
  value: AvatarColor | null;
  disabled: boolean;
  onChange: (value: T) => void;
}) {
  return (
    <View
      className="flex-row flex-wrap gap-3 px-4 py-3"
      style={{ opacity: disabled ? 0.45 : 1 }}
      accessibilityRole="radiogroup"
      accessibilityLabel={label}
    >
      {swatches.map((swatch) => {
        const checked = swatch.value === value;
        return (
          <Pressable
            key={swatch.id}
            accessibilityRole="radio"
            accessibilityLabel={swatch.label}
            accessibilityState={{ checked, disabled }}
            disabled={disabled}
            hitSlop={4}
            onPress={() => {
              if (!checked) onChange(swatch.value);
            }}
          >
            {({ pressed }) => (
              <View
                className="size-8 items-center justify-center rounded-full border border-border"
                style={{ backgroundColor: swatch.color, opacity: pressed && !checked ? 0.6 : 1 }}
              >
                {checked ? <Check size={18} color={readableOn(swatch.color)} /> : null}
              </View>
            )}
          </Pressable>
        );
      })}
    </View>
  );
}
