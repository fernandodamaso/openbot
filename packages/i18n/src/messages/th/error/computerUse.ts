import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/error/computerUse";

export const messages = {
  "error.computerUse.noAppToDrag": "OpenBot รุ่นนี้ไม่มีแอปพลิเคชันให้ลาก",
  "error.computerUse.helpWindowChanged": "หน้าต่างช่วยเหลือเรื่องสิทธิ์เปลี่ยนไปก่อนเริ่มลาก",
  "error.computerUse.noAppToShow": "OpenBot รุ่นนี้ไม่มีแอปพลิเคชันให้แสดง",
  "error.computerUse.screenModel": "Glide ต้องใช้โมเดล Codex, Claude หรือ Gemini ที่พร้อมใช้งานและอ่านรูปภาพได้",
  "error.computerUse.assistantFailed": "ผู้ช่วยทำขั้นตอนนี้ไม่สำเร็จ โปรดลองอีกครั้ง",
  "error.computerUse.noAnswer": "โมเดลไม่ตอบ โปรดพูดอีกครั้ง",
  "error.computerUse.signedOut": "บัญชี AI ออกจากระบบแล้ว ลงชื่อเข้าใช้อีกครั้งใน OpenBot",
  "error.computerUse.busy": "OpenBot กำลังทำคำขออื่นอยู่ ลองอีกครั้งในอีกสักครู่",
  "error.computerUse.overloaded": "ขณะนี้โมเดลไม่ว่าง ลองอีกครั้งในอีกสักครู่",
  "error.computerUse.offline": "เชื่อมต่อโมเดลไม่ได้ ตรวจสอบการเชื่อมต่ออินเทอร์เน็ต",
  "error.computerUse.permissionRequest": "ตรวจสอบคำขอสิทธิ์ของระบบ OpenBot หยุดทำงานและล้างคิวแล้ว",
  "error.computerUse.queueFull": "คิวเต็ม โปรดรอให้คำขอหนึ่งเสร็จสิ้น",
  "error.computerUse.enable": "หากต้องการควบคุมแอป ให้เปิดการใช้คอมพิวเตอร์ใน OpenBot แล้วอนุญาตให้เข้าถึงหน้าจอ",
  "error.computerUse.changed": "หน้าต่างเป้าหมายเปลี่ยนไป โปรดบอกฉันว่าต้องทำอะไรต่อ",
  "error.computerUse.promptInTheWay": "ข้อความของ macOS บังตำแหน่งนั้นอยู่ โปรดตอบข้อความก่อน แล้วสั่งฉันอีกครั้ง",
  "error.computerUse.backgroundDrag": "ฉันหยุดแล้วเพราะการลากในหน้าต่างนี้ต้องเลื่อนตัวชี้ของคุณ",
  "error.computerUse.protectedApp":
    "ฉันควบคุม OpenBot ตัวจัดการรหัสผ่าน เทอร์มินัล หรือการตั้งค่าและเครื่องมือของระบบไม่ได้ โปรดทำขั้นตอนนี้ด้วยตนเอง",
  "error.computerUse.limit": "ฉันหยุดงานนี้ชั่วคราวแล้ว โปรดบอกให้ฉันทำต่อ",
  "error.computerUse.noDriver": "คอมพิวเตอร์เครื่องนี้ไม่มีไดรเวอร์ควบคุมคอมพิวเตอร์",
  "error.computerUse.socketPathTooLong":
    "เส้นทางซ็อกเก็ตของการควบคุมคอมพิวเตอร์ยาว {length} อักขระ แต่ระบบนี้อนุญาต {limit} อักขระ",
  "error.computerUse.socketDirectoryNotDirectory": "ไดเรกทอรีซ็อกเก็ตของการควบคุมคอมพิวเตอร์ {path} ไม่ใช่ไดเรกทอรี",
  "error.computerUse.socketDirectoryOtherOwner": "ไดเรกทอรีซ็อกเก็ตของการควบคุมคอมพิวเตอร์ {path} เป็นของผู้ใช้อื่น",
  "error.computerUse.socketDirectoryShared": "ไดเรกทอรีซ็อกเก็ตของการควบคุมคอมพิวเตอร์ {path} เปิดให้ผู้ใช้อื่นเข้าถึงได้",
  "error.computerUse.socketNotReady": "ไม่ได้รับการเชื่อมต่อภายใน {seconds} วินาที {reason}",
  "error.computerUse.stoppedByUser": "ผู้ใช้หยุดการควบคุมคอมพิวเตอร์ของเอเจนต์นี้แล้ว อย่าใช้การควบคุมคอมพิวเตอร์อีกในรอบนี้",
  "error.computerUse.pressUnconfirmed":
    "{detail} แอปไม่ได้ยืนยันการกดนี้ จึงอาจมีผลไปแล้ว ก่อนกดอีกครั้ง ให้อ่านหน้าต่างและตรวจสอบผลลัพธ์ เช่น คิวการพิมพ์",
} as const satisfies PartialTranslation<typeof source>;
