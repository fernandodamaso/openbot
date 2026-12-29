import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/error/vault";

export const messages = {
  "error.vault.closed": "O OpenBot não consegue ler o Vault. Veja o que fazer em Configurações do servidor > Vault.",
} as const satisfies PartialTranslation<typeof source>;
