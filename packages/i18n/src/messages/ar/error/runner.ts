import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/error/runner";

export const messages = {
  "error.runner.computerBusy": "يعمل وكيل على {name} الآن. انتظر حتى ينتهي أو أوقفه، ثم أزل الكمبيوتر.",
  "error.runner.fileTooLarge":
    "حجم {path} أكبر من 100 ميغابايت، لذلك يبقى على {name}. لم ينسخه OpenBot إلى هذا الكمبيوتر.",
} as const satisfies PartialTranslation<typeof source>;
