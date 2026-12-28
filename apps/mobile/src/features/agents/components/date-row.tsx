import { DateTimePicker } from "@expo/ui/community/datetime-picker";
import { Typography } from "heroui-native";
import { useState } from "react";
import { useUniwind } from "uniwind";
import { SettingsRow } from "@/features/settings/components/settings-content";
import { localDay } from "@/shared/lib/local-day";
import { useText } from "@/shared/lib/text";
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
  const { format } = useText();
  const { theme } = useUniwind();
  const [open, setOpen] = useState(false);
  const picker = (
    <DateTimePicker
      value={localDate(date)}
      maximumDate={max ? localDate(max) : undefined}
      mode="date"
      display="default"
      disabled={disabled}
      themeVariant={theme === "dark" ? "dark" : "light"}
      onDismiss={() => setOpen(false)}
      onChange={(event, next) => {
        setOpen(false);
        if (event.type === "set" && next) onChange(localDay(next));
      }}
    />
  );
  return (
    <>
      <SettingsRow
        disabled={disabled}
        disclosure={false}
        onPress={() => setOpen(true)}
        trailing={
          <Typography.Paragraph className="text-grouped-secondary">
            {format.date(localDate(date), { year: "numeric", month: "short", day: "numeric" })}
          </Typography.Paragraph>
        }
      >
        <Typography.Paragraph>{label}</Typography.Paragraph>
      </SettingsRow>
      {open ? picker : null}
    </>
  );
}
