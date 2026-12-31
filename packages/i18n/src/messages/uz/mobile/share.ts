import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/mobile/share";

export const messages = {
  "mobile.share.signInTitle": "Ulashish uchun kiring",
  "mobile.share.signInDescription":
    "Kompyuteringizdagi OpenBotʼda QR kodini skanerlang. Shundan soʻng ulashgan narsangizni oladigan agent yoki kanalni tanlashingiz mumkin.",
  "mobile.share.reading": "Ulashgan narsangiz oʻqilmoqda…",
  "mobile.share.readFailedTitle": "Ulashilgan maʼlumotni oʻqib boʻlmadi",
  "mobile.share.readFailed": "OpenBot ulashgan narsangizni oʻqiy olmadi. Qaytadan ulashing.",
  "mobile.share.content": "Ulashish uchun",
  "mobile.share.footer": "Chat xabar maydonida shu matn bilan ochiladi. Yubormaguningizcha hech narsa yuborilmaydi.",
  "mobile.share.sendFooter": "OpenBot buni yuboradi, soʻng chatni ochadi.",
  "mobile.share.lastUsed": "Oxirgi ishlatilgan",
  "mobile.share.noAgents": "Agentlar yoki kanallar yoʻq",
  "mobile.share.chooseAgent": "Chat tanlang",
  "mobile.share.action": "{name} bilan ulashish",
  "mobile.share.extension.send": "Yuborish",
  "mobile.share.extension.footer": "OpenBot buni hozir yuboradi. Ilova ochilmaydi.",
  "mobile.share.extension.message": "Xabar qoʻshish",
  "mobile.share.extension.sending": "{name} ga yuborilmoqda…",
  "mobile.share.extension.sent": "{name} ga yuborildi",
  "mobile.share.extension.failed": "OpenBot buni yubora olmadi. Oʻsha yerdan yuborish uchun ilovani oching.",
  "mobile.share.extension.unconfirmed": "Server xabarni tasdiqlamadi. Qayta yuborishdan oldin chatni tekshiring.",
  "mobile.share.extension.openApp": "OpenBotʼni ochish",
} as const satisfies PartialTranslation<typeof source>;
