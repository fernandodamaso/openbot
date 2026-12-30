import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/mobile/emailCompose";

export const messages = {
  "mobile.emailCompose.senderReplaced": "Enviado de {address}",
  "mobile.emailCompose.senderReplacedHint":
    "O Gmail não usou {alias}. No Gmail, verifique se ele foi adicionado e confirmado em Configurações > Contas > Enviar e-mail como.",
  "mobile.emailCompose.notInSent": "Não salvo em Enviados",
  "mobile.emailCompose.notInSentHint":
    "Seu e-mail para {recipient} foi enviado. Não envie de novo. O OpenBot não conseguiu salvar uma cópia em Enviados.",
  "mobile.emailCompose.notInSentCopyHint":
    "Seu e-mail para {recipient} foi enviado. Não envie de novo. O OpenBot não conseguiu salvar uma cópia em Enviados. Há uma cópia em Arquivo.",
  "mobile.emailCompose.notInSentDraftHint":
    "Seu e-mail para {recipient} foi enviado. Não envie de novo. O OpenBot não conseguiu salvar uma cópia em Enviados. O último rascunho salvo está em Arquivo.",
  "mobile.emailCompose.savedWithoutAttachments": "Rascunho salvo sem anexos",
  "mobile.emailCompose.saveWithoutAttachments": "Salvar sem anexos",
} as const satisfies PartialTranslation<typeof source>;
