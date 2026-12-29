import type { PartialTranslation } from "../../message";
import type { messages as source } from "../en/liveApp";

export const messages = {
  "liveApp.pause.title": "Deze app doet een dutje",
  "liveApp.pause.body": "Zoveel mensen hebben hem gebruikt dat hij zijn limiet heeft bereikt.",
  "liveApp.pause.opens": "Werkt weer",
  "liveApp.pause.note": "Je kunt de app nog openen, maar tot dan kun je niet met anderen spelen of antwoorden sturen.",
  "liveApp.pause.close": "Doorgaan",
} as const satisfies PartialTranslation<typeof source>;
