import type { PartialTranslation } from "../../message";
import type { messages as source } from "../en/liveApp";

export const messages = {
  "liveApp.pause.title": "هذا التطبيق يأخذ قيلولة",
  "liveApp.pause.body": "استخدمه عدد كبير من الناس حتى وصل إلى حدّه.",
  "liveApp.pause.opens": "يعمل من جديد",
  "liveApp.pause.note": "لا يزال بإمكانك فتح التطبيق، لكن لا يمكنك اللعب مع الآخرين أو إرسال الإجابات حتى ذلك الحين.",
  "liveApp.pause.close": "متابعة",
} as const satisfies PartialTranslation<typeof source>;
