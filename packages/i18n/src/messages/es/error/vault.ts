import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/error/vault";

export const messages = {
  "error.vault.closed": "OpenBot no puede leer el Vault. En Ajustes del servidor > Vault se indica qué hacer.",
} as const satisfies PartialTranslation<typeof source>;
