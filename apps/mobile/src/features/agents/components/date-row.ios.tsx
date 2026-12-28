import { Host } from "@expo/ui";
import { DatePicker } from "@expo/ui/swift-ui";
import { datePickerStyle, disabled as disabledModifier, fixedSize, labelsHidden } from "@expo/ui/swift-ui/modifiers";
import { Typography } from "heroui-native";
import { useUniwind } from "uniwind";
import { SettingsRow } from "@/features/settings/components/settings-content";
import { localDay } from "@/shared/lib/local-day";
import { localDate } from "./usage-date";

export function DateRow({
  label,
  date,
  max,
  disabled = false,
  onChange,
}: {
  label: string;
  date: string;
  max?: string;
  disabled?: boolean;
  onChange: (date: string) => void;
}) {
  const { theme } = useUniwind();
  return (
    <SettingsRow
      trailing={
        <Host matchContents colorScheme={theme === "dark" ? "dark" : "light"} style={{ marginRight: 12 }}>
          <DatePicker
            title={label}
            selection={localDate(date)}
            range={max ? { end: localDate(max) } : undefined}
            displayedComponents={["date"]}
            modifiers={[datePickerStyle("compact"), labelsHidden(), fixedSize(), disabledModifier(disabled)]}
            onDateChange={(value) => onChange(localDay(value))}
          />
        </Host>
      }
    >
      <Typography.Paragraph>{label}</Typography.Paragraph>
    </SettingsRow>
  );
}
