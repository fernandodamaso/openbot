import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/mobile/emailAccounts";

export const messages = {
  "mobile.emailAccounts.signIn.waiting": "Rond het inloggen af op de Microsoft-pagina in je browser.",
  "mobile.emailAccounts.signIn.pasteRequired":
    "De laatste Microsoft-pagina laadt niet. Dat klopt. Kopieer het volledige adres en plak het hier.",
  "mobile.emailAccounts.signIn.failed": "Inloggen met Microsoft is niet gelukt. Probeer het opnieuw.",
  "mobile.emailAccounts.signIn.ended":
    "Microsoft heeft de aanmelding bij deze mailbox beëindigd. Log opnieuw in om nieuwe e-mail te ontvangen.",
  "mobile.emailAccounts.signIn.onPage": "Je voert het in op de Microsoft-pagina",
  "mobile.emailAccounts.signIn.again": "Opnieuw inloggen",
} as const satisfies PartialTranslation<typeof source>;
