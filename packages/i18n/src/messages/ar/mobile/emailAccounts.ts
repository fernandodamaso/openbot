import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/mobile/emailAccounts";

export const messages = {
  "mobile.emailAccounts.signIn.waiting": "أكمل تسجيل الدخول في صفحة Microsoft في متصفحك.",
  "mobile.emailAccounts.signIn.pasteRequired":
    "لا يتم تحميل صفحة Microsoft الأخيرة، وهذا صحيح. انسخ عنوانها الكامل والصقه هنا.",
  "mobile.emailAccounts.signIn.failed": "لم ينجح تسجيل الدخول عبر Microsoft. حاول مرة أخرى.",
  "mobile.emailAccounts.signIn.ended":
    "أنهت Microsoft تسجيل الدخول إلى صندوق البريد هذا. سجّل الدخول مجددًا لتلقي البريد الجديد.",
  "mobile.emailAccounts.signIn.onPage": "تُدخلها في صفحة Microsoft",
  "mobile.emailAccounts.signIn.again": "تسجيل الدخول مجددًا",
} as const satisfies PartialTranslation<typeof source>;
