import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/error/vault";

export const messages = {
  "error.vault.closed":
    "OpenBot, Vault'u okuyamıyor. Ne yapacağınızı Sunucu ayarları > Vault bölümünde görebilirsiniz.",
} as const satisfies PartialTranslation<typeof source>;
