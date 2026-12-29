import type { PartialTranslation } from "../../message";
import type { messages as source } from "../en/liveApp";

export const messages = {
  "liveApp.pause.title": "Questa app sta facendo un pisolino",
  "liveApp.pause.body": "L’hanno usata così tante persone che ha raggiunto il suo limite.",
  "liveApp.pause.opens": "Torna attiva",
  "liveApp.pause.note": "Puoi comunque aprire l’app, ma fino ad allora non puoi giocare con altri o inviare risposte.",
  "liveApp.pause.close": "Continua",
} as const satisfies PartialTranslation<typeof source>;
