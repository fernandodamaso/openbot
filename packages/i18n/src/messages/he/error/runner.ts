import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/error/runner";

export const messages = {
  "error.runner.computerBusy": "סוכן עובד עכשיו על {name}. יש להמתין לסיום או לעצור אותו, ואז להסיר את המחשב.",
  "error.runner.fileTooLarge": "הקובץ {path} גדול מ-100 MB, ולכן הוא נשאר ב-{name}. OpenBot לא העתיק אותו למחשב הזה.",
} as const satisfies PartialTranslation<typeof source>;
