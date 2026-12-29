import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/mobile/emailAccounts";

export const messages = {
  "mobile.emailAccounts.signIn.waiting": "Schließe die Anmeldung auf der Microsoft-Seite in deinem Browser ab.",
  "mobile.emailAccounts.signIn.pasteRequired":
    "Die letzte Microsoft-Seite lädt nicht. Das ist richtig so. Kopiere ihre vollständige Adresse und füge sie hier ein.",
  "mobile.emailAccounts.signIn.failed": "Die Microsoft-Anmeldung hat nicht geklappt. Versuche es noch einmal.",
  "mobile.emailAccounts.signIn.ended":
    "Microsoft hat die Anmeldung bei diesem Postfach beendet. Melde dich neu an, um neue E-Mails zu erhalten.",
  "mobile.emailAccounts.signIn.onPage": "Eingabe auf der Microsoft-Seite",
  "mobile.emailAccounts.signIn.again": "Neu anmelden",
} as const satisfies PartialTranslation<typeof source>;
