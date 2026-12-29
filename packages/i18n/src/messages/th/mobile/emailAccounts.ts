import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/mobile/emailAccounts";

export const messages = {
  "mobile.emailAccounts.signIn.waiting": "ลงชื่อเข้าใช้ให้เสร็จในหน้า Microsoft บนเบราว์เซอร์ของคุณ",
  "mobile.emailAccounts.signIn.pasteRequired": "หน้า Microsoft สุดท้ายจะไม่โหลด ซึ่งถูกต้องแล้ว คัดลอกที่อยู่แบบเต็มแล้ววางที่นี่",
  "mobile.emailAccounts.signIn.failed": "ลงชื่อเข้าใช้ด้วย Microsoft ไม่สำเร็จ ลองอีกครั้ง",
  "mobile.emailAccounts.signIn.ended": "Microsoft สิ้นสุดการลงชื่อเข้าใช้กล่องจดหมายนี้แล้ว ลงชื่อเข้าใช้อีกครั้งเพื่อรับอีเมลใหม่",
  "mobile.emailAccounts.signIn.onPage": "คุณกรอกในหน้า Microsoft",
  "mobile.emailAccounts.signIn.again": "ลงชื่อเข้าใช้อีกครั้ง",
} as const satisfies PartialTranslation<typeof source>;
