import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/mobile/emailCompose";

export const messages = {
  "mobile.emailCompose.senderReplaced": "Von {address} gesendet",
  "mobile.emailCompose.senderReplacedHint":
    "Gmail hat {alias} nicht verwendet. Prüfe in Gmail unter „Einstellungen > Konten > Senden als“, ob die Adresse hinzugefügt und bestätigt ist.",
  "mobile.emailCompose.notInSent": "Nicht in „Gesendet“ gespeichert",
  "mobile.emailCompose.notInSentHint":
    "Deine E-Mail an {recipient} wurde gesendet. Sende sie nicht noch einmal. OpenBot konnte keine Kopie in „Gesendet“ speichern.",
  "mobile.emailCompose.notInSentCopyHint":
    "Deine E-Mail an {recipient} wurde gesendet. Sende sie nicht noch einmal. OpenBot konnte keine Kopie in „Gesendet“ speichern. Eine Kopie ist in „Archiv“.",
  "mobile.emailCompose.notInSentDraftHint":
    "Deine E-Mail an {recipient} wurde gesendet. Sende sie nicht noch einmal. OpenBot konnte keine Kopie in „Gesendet“ speichern. Der zuletzt gespeicherte Entwurf ist in „Archiv“.",
  "mobile.emailCompose.savedWithoutAttachments": "Entwurf ohne Anhänge gespeichert",
  "mobile.emailCompose.saveWithoutAttachments": "Ohne Anhänge speichern",
} as const satisfies PartialTranslation<typeof source>;
