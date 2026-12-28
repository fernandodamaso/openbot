import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/mobile/emailCompose";

export const messages = {
  "mobile.emailCompose.senderReplaced": "Enviado desde {address}",
  "mobile.emailCompose.senderReplacedHint":
    "Gmail no usó {alias}. En Gmail, comprueba que esté añadida y verificada en Configuración > Cuentas > Enviar como.",
  "mobile.emailCompose.savedWithoutAttachments": "Borrador guardado sin adjuntos",
  "mobile.emailCompose.saveWithoutAttachments": "Guardar sin adjuntos",
} as const satisfies PartialTranslation<typeof source>;
