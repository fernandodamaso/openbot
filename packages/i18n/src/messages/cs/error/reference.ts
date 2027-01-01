import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/error/reference";

export const messages = {
  "error.reference.label": "Kód: {code}",
  "error.reference.copy": "Kopírovat kód chyby",
  "error.reference.copied": "Kód chyby zkopírován",
} as const satisfies PartialTranslation<typeof source>;
