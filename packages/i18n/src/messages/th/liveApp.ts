import type { PartialTranslation } from "../../message";
import type { messages as source } from "../en/liveApp";

export const messages = {
  "liveApp.pause.title": "แอปนี้กำลังงีบหลับ",
  "liveApp.pause.body": "มีคนใช้เยอะมากจนถึงขีดจำกัดแล้ว",
  "liveApp.pause.opens": "กลับมาใช้ได้",
  "liveApp.pause.note": "คุณยังเปิดแอปได้ แต่จะเล่นกับคนอื่นหรือส่งคำตอบไม่ได้จนกว่าจะถึงเวลานั้น",
  "liveApp.pause.close": "ต่อไป",
} as const satisfies PartialTranslation<typeof source>;
