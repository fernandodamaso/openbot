import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/mobile/emailCompose";

export const messages = {
  "mobile.emailCompose.senderReplaced": "Von {address} gesendet",
  "mobile.emailCompose.senderReplacedHint":
    "Gmail hat {alias} nicht verwendet. Prüfe in Gmail unter „Einstellungen > Konten > Senden als“, ob die Adresse hinzugefügt und bestätigt ist.",
  "mobile.emailCompose.savedWithoutAttachments": "Entwurf ohne Anhänge gespeichert",
  "mobile.emailCompose.saveWithoutAttachments": "Ohne Anhänge speichern",
} as const satisfies PartialTranslation<typeof source>;
