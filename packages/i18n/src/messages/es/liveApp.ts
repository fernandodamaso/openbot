import type { PartialTranslation } from "../../message";
import type { messages as source } from "../en/liveApp";

export const messages = {
  "liveApp.pause.title": "Esta app se está echando una siesta",
  "liveApp.pause.body": "La ha usado tanta gente que ha llegado a su límite.",
  "liveApp.pause.opens": "Vuelve a funcionar",
  "liveApp.pause.note":
    "Puedes seguir abriendo la app, pero hasta entonces no puedes jugar con otros ni enviar respuestas.",
  "liveApp.pause.close": "Continuar",
} as const satisfies PartialTranslation<typeof source>;
