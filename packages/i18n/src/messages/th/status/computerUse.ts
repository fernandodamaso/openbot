import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/status/computerUse";

export const messages = {
  "status.computerUse.driverNotStarted": "ไดรเวอร์ควบคุมคอมพิวเตอร์ไม่ได้เริ่มทำงาน {reason}",
  "status.computerUse.driverStoppedBeforeAnswer": "ไดรเวอร์ควบคุมคอมพิวเตอร์หยุดทำงานก่อนตอบกลับ",
  "status.computerUse.driverNoAnswer": "ไดรเวอร์ควบคุมคอมพิวเตอร์ไม่ตอบกลับ {reason}",
  "status.computerUse.driverStopped": "ไดรเวอร์ควบคุมคอมพิวเตอร์หยุดทำงาน",
  "status.computerUse.unsupported": "ควบคุมคอมพิวเตอร์ใช้ได้บน macOS, Windows และ Linux",
  "status.computerUse.driverMissing": "OpenBot บิลด์นี้ไม่มีไดรเวอร์ควบคุมคอมพิวเตอร์",
  "status.computerUse.restartServer":
    "macOS บล็อกการคลิกและการพิมพ์ แม้จะเปิดสิทธิ์ทั้งสองอย่างแล้ว ใน OpenBot บน Mac เครื่องนี้ ให้คลิกขวาที่เซิร์ฟเวอร์นี้แล้วเลือก “รีสตาร์ตเซิร์ฟเวอร์” หากเกิดขึ้นอีก ให้นำ OpenBot ออกจาก “การช่วยการเข้าถึง” (ใน macOS 27 คือ “การแทนที่การปกป้องของระบบและแอป”) เพิ่มกลับเข้าไปใหม่ แล้วรีสตาร์ตเซิร์ฟเวอร์",
  "status.computerUse.restartApp":
    "macOS บล็อกการคลิกและการพิมพ์ แม้จะเปิดสิทธิ์ทั้งสองอย่างแล้ว ใน OpenBot บน Mac เครื่องนี้ ให้เปิดการตั้งค่า > ควบคุมคอมพิวเตอร์ แล้วเลือก “รีสตาร์ต OpenBot” หากเกิดขึ้นอีก ให้นำ OpenBot ออกจาก “การช่วยการเข้าถึง” (ใน macOS 27 คือ “การแทนที่การปกป้องของระบบและแอป”) เพิ่มกลับเข้าไปใหม่ แล้วรีสตาร์ต OpenBot",
  "status.computerUse.inputRefused":
    "บนเดสก์ท็อปนี้ OpenBot ไม่สามารถพิมพ์หรือคลิกในแอปอื่น สำหรับงานบนเว็บไซต์ ให้ขอให้เอเจนต์ใช้เบราว์เซอร์ OpenBot",
  "status.computerUse.progressActing": "กำลังใช้แอปบนคอมพิวเตอร์นี้…",
  "status.computerUse.progressDeciding": "กำลังตัดสินใจขั้นตอนถัดไปในแอป…",
} as const satisfies PartialTranslation<typeof source>;
