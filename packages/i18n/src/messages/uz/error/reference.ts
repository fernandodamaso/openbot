import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/error/reference";

export const messages = {
  "error.reference.label": "Kod: {code}",
  "error.reference.copy": "Xato kodini nusxalash",
  "error.reference.copied": "Xato kodi nusxalandi",
} as const satisfies PartialTranslation<typeof source>;
