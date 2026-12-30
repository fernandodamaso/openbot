import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/mobile/emailCompose";

export const messages = {
  "mobile.emailCompose.senderReplaced": "Verstuurd vanaf {address}",
  "mobile.emailCompose.senderReplacedHint":
    "Gmail heeft {alias} niet gebruikt. Controleer in Gmail of het adres is toegevoegd en geverifieerd via Instellingen > Accounts > E-mail verzenden als.",
  "mobile.emailCompose.notInSent": "Niet bewaard in Verzonden",
  "mobile.emailCompose.notInSentHint":
    "Je e-mail aan {recipient} is verzonden. Verstuur hem niet opnieuw. OpenBot kon geen kopie bewaren in Verzonden.",
  "mobile.emailCompose.notInSentCopyHint":
    "Je e-mail aan {recipient} is verzonden. Verstuur hem niet opnieuw. OpenBot kon geen kopie bewaren in Verzonden. Er staat een kopie in Archief.",
  "mobile.emailCompose.notInSentDraftHint":
    "Je e-mail aan {recipient} is verzonden. Verstuur hem niet opnieuw. OpenBot kon geen kopie bewaren in Verzonden. Het laatst bewaarde concept staat in Archief.",
  "mobile.emailCompose.savedWithoutAttachments": "Concept opgeslagen zonder bijlagen",
  "mobile.emailCompose.saveWithoutAttachments": "Opslaan zonder bijlagen",
} as const satisfies PartialTranslation<typeof source>;
