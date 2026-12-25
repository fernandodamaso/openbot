import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/mobile/email";

export const messages = {
  "mobile.email.list.unsearchable":
    "Der Mailserver von {mailboxes} kann keine E-Mails durchsuchen. Suche im Webmail deines E-Mail-Anbieters.",
  "mobile.email.thread.content": "Nachrichteninhalt",
  "mobile.email.thread.showPictures": "Bilder zeigen",
} as const satisfies PartialTranslation<typeof source>;
