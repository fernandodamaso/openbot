import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/mobile/email";

export const messages = {
  "mobile.email.list.unsearchable": "เซิร์ฟเวอร์อีเมลของ {mailboxes} ค้นหาอีเมลไม่ได้ ค้นหาในเว็บเมลของผู้ให้บริการอีเมลแทน",
  "mobile.email.thread.content": "เนื้อหาข้อความ",
  "mobile.email.thread.showPictures": "แสดงรูปภาพ",
} as const satisfies PartialTranslation<typeof source>;
