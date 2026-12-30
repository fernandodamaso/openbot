import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/mobile/emailCompose";

export const messages = {
  "mobile.emailCompose.senderReplaced": "Inviata da {address}",
  "mobile.emailCompose.senderReplacedHint":
    "Gmail non ha usato {alias}. In Gmail, controlla che sia aggiunto e verificato in Impostazioni > Account > Invia messaggio come.",
  "mobile.emailCompose.notInSent": "Non salvata in Inviate",
  "mobile.emailCompose.notInSentHint":
    "La tua email a {recipient} è stata inviata. Non inviarla di nuovo. OpenBot non ha potuto salvare una copia in Inviate.",
  "mobile.emailCompose.notInSentCopyHint":
    "La tua email a {recipient} è stata inviata. Non inviarla di nuovo. OpenBot non ha potuto salvare una copia in Inviate. Una copia è in Archivio.",
  "mobile.emailCompose.notInSentDraftHint":
    "La tua email a {recipient} è stata inviata. Non inviarla di nuovo. OpenBot non ha potuto salvare una copia in Inviate. L’ultima bozza salvata è in Archivio.",
  "mobile.emailCompose.savedWithoutAttachments": "Bozza salvata senza allegati",
  "mobile.emailCompose.saveWithoutAttachments": "Salva senza allegati",
} as const satisfies PartialTranslation<typeof source>;
