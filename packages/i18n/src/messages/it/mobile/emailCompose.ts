import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/mobile/emailCompose";

export const messages = {
  "mobile.emailCompose.senderReplaced": "Inviata da {address}",
  "mobile.emailCompose.senderReplacedHint":
    "Gmail non ha usato {alias}. In Gmail, controlla che sia aggiunto e verificato in Impostazioni > Account > Invia messaggio come.",
  "mobile.emailCompose.savedWithoutAttachments": "Bozza salvata senza allegati",
  "mobile.emailCompose.saveWithoutAttachments": "Salva senza allegati",
} as const satisfies PartialTranslation<typeof source>;
