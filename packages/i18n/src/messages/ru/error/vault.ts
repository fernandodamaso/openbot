import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/error/vault";

export const messages = {
  "error.vault.closed": "OpenBot не может прочитать Vault. Что делать, показано в разделе «Настройки сервера > Vault».",
} as const satisfies PartialTranslation<typeof source>;
