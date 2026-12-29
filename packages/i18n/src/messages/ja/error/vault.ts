import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/error/vault";

export const messages = {
  "error.vault.closed": "OpenBot は Vault を読み取れません。対処方法は サーバー設定 > Vault に表示されます。",
} as const satisfies PartialTranslation<typeof source>;
