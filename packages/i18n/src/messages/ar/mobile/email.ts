import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/mobile/email";

export const messages = {
  "mobile.email.list.unsearchable":
    "لا يمكن لخادم البريد الخاص بـ {mailboxes} البحث في البريد. ابحث في بريد الويب لدى مزوّد بريدك.",
  "mobile.email.filter.anyTag": "أي وسم",
  "mobile.email.sort.label": "الترتيب حسب",
  "mobile.email.sort.date": "التاريخ",
  "mobile.email.sort.tags": "الوسوم",
  "mobile.email.thread.content": "محتوى الرسالة",
  "mobile.email.thread.showPictures": "إظهار الصور",
} as const satisfies PartialTranslation<typeof source>;
