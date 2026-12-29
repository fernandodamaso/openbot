import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/error/vault";

export const messages = {
  "error.vault.closed": "OpenBot ne peut pas lire le Vault. Réglages du serveur > Vault indique quoi faire.",
} as const satisfies PartialTranslation<typeof source>;
