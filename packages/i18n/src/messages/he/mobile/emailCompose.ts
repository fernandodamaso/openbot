import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/mobile/emailCompose";

export const messages = {
  "mobile.emailCompose.senderReplaced": "נשלח מ-{address}",
  "mobile.emailCompose.senderReplacedHint":
    "Gmail לא השתמש בכתובת {alias}. ב-Gmail, יש לבדוק שהיא נוספה ואומתה בהגדרות > חשבונות > שליחת דואר בתור.",
  "mobile.emailCompose.savedWithoutAttachments": "הטיוטה נשמרה ללא קבצים מצורפים",
  "mobile.emailCompose.saveWithoutAttachments": "שמירה ללא קבצים מצורפים",
} as const satisfies PartialTranslation<typeof source>;
