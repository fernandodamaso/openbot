import type { PartialTranslation } from "../../message";
import type { messages as source } from "../en/liveApp";

export const messages = {
  "liveApp.pause.title": "Cette app fait une sieste",
  "liveApp.pause.body": "Tellement de monde l’a utilisée qu’elle a atteint sa limite.",
  "liveApp.pause.opens": "De retour",
  "liveApp.pause.note":
    "Vous pouvez toujours ouvrir l’app, mais pas jouer avec d’autres ni envoyer de réponses d’ici là.",
  "liveApp.pause.close": "Continuer",
} as const satisfies PartialTranslation<typeof source>;
