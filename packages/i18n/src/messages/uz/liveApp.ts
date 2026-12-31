import type { PartialTranslation } from "../../message";
import type { messages as source } from "../en/liveApp";

export const messages = {
  "liveApp.pause.title": "Ushbu ilova dam olmoqda",
  "liveApp.pause.body": "Undan juda koʻp odam foydalangani sababli cheklovga yetdi.",
  "liveApp.pause.opens": "Qayta ishga tushadi",
  "liveApp.pause.note":
    "Ilovani ochishingiz mumkin, lekin ungacha boshqalar bilan oʻynay olmaysiz yoki javob yubora olmaysiz.",
  "liveApp.pause.close": "Davom etish",
} as const satisfies PartialTranslation<typeof source>;
