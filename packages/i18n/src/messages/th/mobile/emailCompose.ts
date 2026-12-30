import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/mobile/emailCompose";

export const messages = {
  "mobile.emailCompose.senderReplaced": "ส่งจาก {address}",
  "mobile.emailCompose.senderReplacedHint":
    "Gmail ไม่ได้ใช้ {alias} ตรวจสอบใน Gmail ว่าเพิ่มและยืนยันที่อยู่นี้แล้วที่ การตั้งค่า > บัญชี > ส่งอีเมลในชื่อ",
  "mobile.emailCompose.notInSent": "ไม่ได้บันทึกในส่งแล้ว",
  "mobile.emailCompose.notInSentHint": "ส่งอีเมลถึง {recipient} แล้ว อย่าส่งซ้ำ OpenBot บันทึกสำเนาในส่งแล้วไม่ได้",
  "mobile.emailCompose.notInSentCopyHint":
    "ส่งอีเมลถึง {recipient} แล้ว อย่าส่งซ้ำ OpenBot บันทึกสำเนาในส่งแล้วไม่ได้ มีสำเนาอยู่ในเก็บถาวร",
  "mobile.emailCompose.notInSentDraftHint":
    "ส่งอีเมลถึง {recipient} แล้ว อย่าส่งซ้ำ OpenBot บันทึกสำเนาในส่งแล้วไม่ได้ ฉบับร่างล่าสุดที่บันทึกไว้อยู่ในเก็บถาวร",
  "mobile.emailCompose.savedWithoutAttachments": "บันทึกฉบับร่างโดยไม่รวมไฟล์แนบแล้ว",
  "mobile.emailCompose.saveWithoutAttachments": "บันทึกโดยไม่รวมไฟล์แนบ",
} as const satisfies PartialTranslation<typeof source>;
