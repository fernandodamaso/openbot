import { type ReactNode, useState } from "react";
import { View } from "react-native";
import { PictureTile } from "@/features/settings/components/picture-tile";
import { haptics } from "@/shared/lib/haptics";

export interface SettingsPictureOption<T> {
  value: T;
  label: string;
  picture: (play: number) => ReactNode;
}

const PAIR_ASPECT_RATIO = 1.7;

export function SettingsPictureChoice<T extends string | boolean>({
  label,
  value,
  options,
  disabled = false,
  onChange,
}: {
  label: string;
  value: T;
  options: readonly SettingsPictureOption<T>[];
  disabled?: boolean;
  onChange: (value: T) => void;
}) {
  const [play, setPlay] = useState<{ value: T; count: number } | null>(null);
  return (
    <View accessibilityRole="radiogroup" accessibilityLabel={label} className="flex-row gap-1.5 px-2.5 py-3">
      {options.map((option) => (
        <PictureTile
          key={String(option.value)}
          label={option.label}
          picture={option.picture(play?.value === option.value ? play.count : 0)}
          checked={option.value === value}
          disabled={disabled}
          aspectRatio={options.length === 2 ? PAIR_ASPECT_RATIO : undefined}
          className="flex-1"
          onPress={() => {
            void haptics.selection();
            setPlay((current) => ({ value: option.value, count: (current?.count ?? 0) + 1 }));
            if (option.value !== value) onChange(option.value);
          }}
        />
      ))}
    </View>
  );
}
