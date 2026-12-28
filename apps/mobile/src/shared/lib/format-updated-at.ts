import { type AppFormat, formatUpdatedAt as formatUpdatedAtFrom } from "@openbot/i18n/mobile";
import { currentText } from "@/shared/lib/text";

export function formatUpdatedAt(value: string | null, format: AppFormat = currentText().format): string {
  return formatUpdatedAtFrom(value, format, Date.now()) ?? "";
}
