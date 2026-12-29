import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/mobile/email";

export const messages = {
  "mobile.email.list.unsearchable": "שרת הדואר של {mailboxes} לא יכול לחפש בדואר. יש לחפש בדואר האינטרנט של ספק הדואר.",
  "mobile.email.filter.anyTag": "כל תגית",
  "mobile.email.sort.label": "מיון לפי",
  "mobile.email.sort.date": "תאריך",
  "mobile.email.sort.tags": "תגיות",
  "mobile.email.thread.content": "תוכן ההודעה",
  "mobile.email.thread.showPictures": "הצגת תמונות",
} as const satisfies PartialTranslation<typeof source>;
