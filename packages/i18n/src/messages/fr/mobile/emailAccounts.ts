import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/mobile/emailAccounts";

export const messages = {
  "mobile.emailAccounts.signIn.waiting": "Terminez la connexion sur la page Microsoft dans votre navigateur.",
  "mobile.emailAccounts.signIn.pasteRequired":
    "La dernière page Microsoft ne se charge pas. C’est normal. Copiez son adresse complète et collez-la ici.",
  "mobile.emailAccounts.signIn.failed": "La connexion avec Microsoft n’a pas fonctionné. Réessayez.",
  "mobile.emailAccounts.signIn.ended":
    "Microsoft a mis fin à la connexion à cette boîte mail. Reconnectez-vous pour recevoir les nouveaux e-mails.",
  "mobile.emailAccounts.signIn.onPage": "À saisir sur la page Microsoft",
  "mobile.emailAccounts.signIn.again": "Se reconnecter",
} as const satisfies PartialTranslation<typeof source>;
