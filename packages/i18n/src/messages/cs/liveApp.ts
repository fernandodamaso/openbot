import type { PartialTranslation } from "../../message";
import type { messages as source } from "../en/liveApp";

export const messages = {
  "liveApp.pause.title": "Tato aplikace si dává pauzu",
  "liveApp.pause.body": "Používalo ji tolik lidí, že dosáhla svého limitu.",
  "liveApp.pause.opens": "Znovu bude fungovat",
  "liveApp.pause.note": "Aplikaci stále můžete otevřít, ale do té doby nemůžete hrát s ostatními ani posílat odpovědi.",
  "liveApp.pause.close": "Pokračovat",
} as const satisfies PartialTranslation<typeof source>;
