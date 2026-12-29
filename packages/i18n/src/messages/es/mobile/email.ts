import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/mobile/email";

export const messages = {
  "mobile.email.list.unsearchable":
    "El servidor de correo de {mailboxes} no puede buscar correo. Busca en el correo web de tu proveedor.",
  "mobile.email.filter.anyTag": "Cualquiera",
  "mobile.email.sort.label": "Ordenar por",
  "mobile.email.sort.date": "Fecha",
  "mobile.email.sort.tags": "Etiquetas",
  "mobile.email.thread.content": "Contenido del mensaje",
  "mobile.email.thread.showPictures": "Mostrar imágenes",
} as const satisfies PartialTranslation<typeof source>;
