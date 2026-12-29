import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/mobile/email";

export const messages = {
  "mobile.email.list.unsearchable":
    "De mailserver van {mailboxes} kan geen e-mail doorzoeken. Zoek in de webmail van je e-mailprovider.",
  "mobile.email.filter.anyTag": "Elke tag",
  "mobile.email.sort.label": "Sorteren op",
  "mobile.email.sort.date": "Datum",
  "mobile.email.sort.tags": "Tags",
  "mobile.email.thread.content": "Inhoud van het bericht",
  "mobile.email.thread.showPictures": "Afbeeldingen tonen",
} as const satisfies PartialTranslation<typeof source>;
