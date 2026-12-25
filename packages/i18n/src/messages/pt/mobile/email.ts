import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/mobile/email";

export const messages = {
  "mobile.email.list.unsearchable":
    "O servidor de e-mail de {mailboxes} não consegue buscar e-mails. Busque no webmail do seu provedor.",
  "mobile.email.thread.content": "Conteúdo da mensagem",
  "mobile.email.thread.showPictures": "Mostrar imagens",
} as const satisfies PartialTranslation<typeof source>;
