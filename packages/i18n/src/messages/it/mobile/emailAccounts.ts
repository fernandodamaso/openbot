import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/mobile/emailAccounts";

export const messages = {
  "mobile.emailAccounts.signIn.waiting": "Completa l'accesso nella pagina Microsoft nel tuo browser.",
  "mobile.emailAccounts.signIn.pasteRequired":
    "L'ultima pagina Microsoft non si carica. È corretto. Copia l'indirizzo completo e incollalo qui.",
  "mobile.emailAccounts.signIn.failed": "L'accesso con Microsoft non è riuscito. Riprova.",
  "mobile.emailAccounts.signIn.ended":
    "Microsoft ha terminato l'accesso a questa casella. Accedi di nuovo per ricevere nuove email.",
  "mobile.emailAccounts.signIn.onPage": "La inserisci nella pagina Microsoft",
  "mobile.emailAccounts.signIn.again": "Accedi di nuovo",
} as const satisfies PartialTranslation<typeof source>;
