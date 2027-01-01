import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/status/computerUse";

export const messages = {
  "status.computerUse.driverNotStarted": "Kompyuter boshqaruvi drayveri ishga tushmadi. {reason}",
  "status.computerUse.driverStoppedBeforeAnswer": "Kompyuter boshqaruvi drayveri javob berishdan oldin toʻxtadi.",
  "status.computerUse.driverNoAnswer": "Kompyuter boshqaruvi drayveri javob bermadi. {reason}",
  "status.computerUse.driverStopped": "Kompyuter boshqaruvi drayveri toʻxtadi.",
  "status.computerUse.unsupported": "Kompyuter boshqaruvi macOS, Windows va Linux tizimlarida mavjud.",
  "status.computerUse.driverMissing": "OpenBotʼning ushbu yigʻmasida Kompyuter boshqaruvi drayveri yoʻq.",
  "status.computerUse.restartServer":
    "Ikkala ruxsat ham yoqilgan boʻlsa-da, macOS bosish va matn kiritishni bloklamoqda. Shu Mac’dagi OpenBot ilovasida ushbu serverni oʻng tugma bilan bosing va “Serverni qayta ishga tushirish”ni tanlang. Bu yana takrorlansa, OpenBot ni “Accessibility” (macOS 27 da “System & App Protection Override”) roʻyxatidan oʻchiring, qayta qoʻshing va serverni qayta ishga tushiring.",
  "status.computerUse.restartApp":
    "Ikkala ruxsat ham yoqilgan boʻlsa-da, macOS bosish va matn kiritishni bloklamoqda. Shu Mac’dagi OpenBot ilovasida Sozlamalar > Kompyuter boshqaruvi boʻlimini oching va “OpenBot ni qayta ishga tushirish”ni tanlang. Bu yana takrorlansa, OpenBot ni “Accessibility” (macOS 27 da “System & App Protection Override”) roʻyxatidan oʻchiring, qayta qoʻshing va OpenBot ni qayta ishga tushiring.",
  "status.computerUse.inputRefused":
    "Ushbu ish stolida OpenBot boshqa ilovalarda yozolmaydi yoki bosolmaydi. Veb-saytlardagi vazifalar uchun agentdan OpenBot brauzeridan foydalanishni soʻrang.",
  "status.computerUse.progressActing": "Ushbu kompyuterdagi ilovadan foydalanilmoqda…",
  "status.computerUse.progressDeciding": "Ilovadagi keyingi qadam tanlanmoqda…",
} as const satisfies PartialTranslation<typeof source>;
