import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/mobile/emailCompose";

export const messages = {
  "mobile.emailCompose.senderReplaced": "Enviado desde {address}",
  "mobile.emailCompose.senderReplacedHint":
    "Gmail no usó {alias}. En Gmail, comprueba que esté añadida y verificada en Configuración > Cuentas > Enviar como.",
  "mobile.emailCompose.notInSent": "No se guardó en Enviados",
  "mobile.emailCompose.notInSentHint":
    "Tu correo a {recipient} se envió. No lo envíes otra vez. OpenBot no pudo guardar una copia en Enviados.",
  "mobile.emailCompose.notInSentCopyHint":
    "Tu correo a {recipient} se envió. No lo envíes otra vez. OpenBot no pudo guardar una copia en Enviados. Hay una copia en Archivo.",
  "mobile.emailCompose.notInSentDraftHint":
    "Tu correo a {recipient} se envió. No lo envíes otra vez. OpenBot no pudo guardar una copia en Enviados. El último borrador guardado está en Archivo.",
  "mobile.emailCompose.savedWithoutAttachments": "Borrador guardado sin adjuntos",
  "mobile.emailCompose.saveWithoutAttachments": "Guardar sin adjuntos",
} as const satisfies PartialTranslation<typeof source>;
