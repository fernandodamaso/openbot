import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/error/vault";

export const messages = {
  "error.vault.closed": "OpenBot kann den Vault nicht lesen. Unter Servereinstellungen > Vault steht, was zu tun ist.",
} as const satisfies PartialTranslation<typeof source>;
