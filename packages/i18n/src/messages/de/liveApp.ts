import type { PartialTranslation } from "../../message";
import type { messages as source } from "../en/liveApp";

export const messages = {
  "liveApp.pause.title": "Diese App macht ein Nickerchen",
  "liveApp.pause.body": "So viele haben sie benutzt, dass sie ihr Limit erreicht hat.",
  "liveApp.pause.opens": "Geht wieder",
  "liveApp.pause.note":
    "Du kannst die App weiter öffnen, aber bis dahin nicht mit anderen spielen oder Antworten senden.",
  "liveApp.pause.close": "Weiter",
} as const satisfies PartialTranslation<typeof source>;
