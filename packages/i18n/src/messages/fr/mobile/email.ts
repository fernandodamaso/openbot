import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/mobile/email";

export const messages = {
  "mobile.email.list.unsearchable":
    "Le serveur de messagerie de {mailboxes} ne peut pas rechercher les e-mails. Recherchez dans le webmail de votre fournisseur.",
  "mobile.email.filter.anyTag": "Toutes",
  "mobile.email.sort.label": "Trier par",
  "mobile.email.sort.date": "Date",
  "mobile.email.sort.tags": "Étiquettes",
  "mobile.email.thread.content": "Contenu du message",
  "mobile.email.thread.showPictures": "Afficher les images",
} as const satisfies PartialTranslation<typeof source>;
