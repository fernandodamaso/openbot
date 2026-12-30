import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/mobile/emailCompose";

export const messages = {
  "mobile.emailCompose.senderReplaced": "Envoyé depuis {address}",
  "mobile.emailCompose.senderReplacedHint":
    "Gmail n’a pas utilisé {alias}. Dans Gmail, vérifiez que cette adresse est ajoutée et validée dans Paramètres > Comptes > Envoyer des e-mails en tant que.",
  "mobile.emailCompose.notInSent": "Non enregistré dans Envoyés",
  "mobile.emailCompose.notInSentHint":
    "Votre e-mail à {recipient} a été envoyé. Ne l’envoyez pas une deuxième fois. OpenBot n’a pas pu enregistrer de copie dans Envoyés.",
  "mobile.emailCompose.notInSentCopyHint":
    "Votre e-mail à {recipient} a été envoyé. Ne l’envoyez pas une deuxième fois. OpenBot n’a pas pu enregistrer de copie dans Envoyés. Une copie est dans Archives.",
  "mobile.emailCompose.notInSentDraftHint":
    "Votre e-mail à {recipient} a été envoyé. Ne l’envoyez pas une deuxième fois. OpenBot n’a pas pu enregistrer de copie dans Envoyés. Le dernier brouillon enregistré est dans Archives.",
  "mobile.emailCompose.savedWithoutAttachments": "Brouillon enregistré sans pièces jointes",
  "mobile.emailCompose.saveWithoutAttachments": "Enregistrer sans pièces jointes",
} as const satisfies PartialTranslation<typeof source>;
