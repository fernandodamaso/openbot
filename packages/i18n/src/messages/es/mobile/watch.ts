import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/mobile/watch";

export const messages = {
  "mobile.watch.android.question.next": "Siguiente",
} as const satisfies PartialTranslation<typeof source>;
