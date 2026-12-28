import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/mobile/emailCompose";

export const messages = {
  "mobile.emailCompose.senderReplaced": "Enviado de {address}",
  "mobile.emailCompose.senderReplacedHint":
    "O Gmail não usou {alias}. No Gmail, verifique se ele foi adicionado e confirmado em Configurações > Contas > Enviar e-mail como.",
  "mobile.emailCompose.savedWithoutAttachments": "Rascunho salvo sem anexos",
  "mobile.emailCompose.saveWithoutAttachments": "Salvar sem anexos",
} as const satisfies PartialTranslation<typeof source>;
