import type { PartialTranslation } from "../../message";
import type { messages as source } from "../en/window";

export const messages = {
  "window.localHostTitle": "OpenBot – místní hostitel",
  "window.localClientTitle": "OpenBot – místní klient",
  "window.computerUsePermissionTitle": "Zapnout Ovládání počítače",
  "window.rendererStoppedTitle": "OpenBot přestal pracovat",
  "window.rendererStoppedBody": "Okno se několikrát zastavilo. Vaše chaty jsou uložené a agenti dál pracují.",
  "window.rendererStoppedReload": "Znovu načíst",
} as const satisfies PartialTranslation<typeof source>;
