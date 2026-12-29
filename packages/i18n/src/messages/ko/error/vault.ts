import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/error/vault";

export const messages = {
  "error.vault.closed": "OpenBot이 Vault를 읽을 수 없어요. 서버 설정 > Vault에서 해결 방법을 확인하세요.",
} as const satisfies PartialTranslation<typeof source>;
