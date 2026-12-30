import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/mobile/emailCompose";

export const messages = {
  "mobile.emailCompose.senderReplaced": "أُرسلت من {address}",
  "mobile.emailCompose.senderReplacedHint":
    "لم يستخدم Gmail العنوان {alias}. تحقق في Gmail من إضافته وتأكيده في الإعدادات > الحسابات > إرسال البريد باسم.",
  "mobile.emailCompose.notInSent": "لم تُحفظ في المرسلة",
  "mobile.emailCompose.notInSentHint":
    "أُرسل بريدك إلى {recipient}. لا ترسله مرة أخرى. لم يتمكن OpenBot من حفظ نسخة في المرسلة.",
  "mobile.emailCompose.notInSentCopyHint":
    "أُرسل بريدك إلى {recipient}. لا ترسله مرة أخرى. لم يتمكن OpenBot من حفظ نسخة في المرسلة. توجد نسخة في الأرشيف.",
  "mobile.emailCompose.notInSentDraftHint":
    "أُرسل بريدك إلى {recipient}. لا ترسله مرة أخرى. لم يتمكن OpenBot من حفظ نسخة في المرسلة. آخر مسودة محفوظة له موجودة في الأرشيف.",
  "mobile.emailCompose.savedWithoutAttachments": "تم حفظ المسودة بدون مرفقات",
  "mobile.emailCompose.saveWithoutAttachments": "حفظ بدون مرفقات",
} as const satisfies PartialTranslation<typeof source>;
