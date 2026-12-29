import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/mobile/email";

export const messages = {
  "mobile.email.list.unsearchable":
    "Il server di posta di {mailboxes} non può cercare nella posta. Cerca nella webmail del tuo provider.",
  "mobile.email.filter.anyTag": "Qualsiasi tag",
  "mobile.email.sort.label": "Ordina per",
  "mobile.email.sort.date": "Data",
  "mobile.email.sort.tags": "Tag",
  "mobile.email.thread.content": "Contenuto del messaggio",
  "mobile.email.thread.showPictures": "Mostra immagini",
} as const satisfies PartialTranslation<typeof source>;
