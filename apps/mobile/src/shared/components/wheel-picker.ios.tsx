import { Host } from "@expo/ui";
import { Picker, Text } from "@expo/ui/swift-ui";
import { labelsHidden, pickerStyle, tag } from "@expo/ui/swift-ui/modifiers";
import { useUniwind } from "uniwind";
import { useNativeLabelFont } from "@/shared/lib/native-label-font";
import type { WheelPickerProps } from "./wheel-picker.types";

const WHEEL_HEIGHT = 216;
const WHEEL = [pickerStyle("wheel"), labelsHidden()];

export function WheelPicker({ label, value, options, onChange }: WheelPickerProps) {
  const { theme } = useUniwind();
  const labelFont = useNativeLabelFont();
  return (
    <Host
      ignoreSafeArea="all"
      colorScheme={theme === "dark" ? "dark" : "light"}
      style={{ flex: 1, height: WHEEL_HEIGHT }}
    >
      <Picker
        label={label}
        selection={value}
        modifiers={WHEEL}
        onSelectionChange={(next) => {
          if (typeof next === "number") onChange(next);
        }}
      >
        {options.map((option) => (
          <Text key={option.value} modifiers={[...labelFont, tag(option.value)]}>
            {option.label}
          </Text>
        ))}
      </Picker>
    </Host>
  );
}
