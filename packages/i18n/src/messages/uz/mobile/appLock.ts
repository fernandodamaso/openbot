import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/mobile/appLock";

export const messages = {
  "mobile.appLock.title": "Ilova qulfi",
  "mobile.appLock.method.pin": "PIN kod",
  "mobile.appLock.method.faceId": "Face ID",
  "mobile.appLock.method.touchId": "Touch ID",
  "mobile.appLock.method.phone": "Telefon qulfi",
  "mobile.appLock.methods.title": "Qulfni ochish usuli",
  "mobile.appLock.methods.footer":
    "PIN, {method} yoki ikkalasini yoqing. Shunda chiqqaningizda OpenBot qulflanadi va qaytganingizda ulardan birini soʻraydi.",
  "mobile.appLock.methods.footerPinOnly":
    "PIN kodni yoqing. Shunda chiqqaningizda OpenBot qulflanadi va qaytganingizda PIN kodni soʻraydi.",
  "mobile.appLock.changePin": "PIN kodni oʻzgartirish",
  "mobile.appLock.lockAfter.title": "OpenBotʼni qulflash",
  "mobile.appLock.lockAfter.immediately": "Darhol",
  "mobile.appLock.lockAfter.minutes": { one: "{count} daqiqadan soʻng", other: "{count} daqiqadan soʻng" },
  "mobile.appLock.lockAfter.hours": { one: "{count} soatdan soʻng", other: "{count} soatdan soʻng" },
  "mobile.appLock.lockWithPhone": "Telefon qulflanganda",
  "mobile.appLock.device.turnOnPrompt": "OpenBot uchun {method} funksiyasini yoqish",
  "mobile.appLock.device.failed": "{method} tasdiqlanmadi. Qayta urinib koʻring.",
  "mobile.appLock.device.unavailable": "Avval telefoningizda parol oʻrnating.",
  "mobile.appLock.pinSetup.title": "PIN kod",
  "mobile.appLock.pinSetup.enter": "Yangi 4 xonali PIN kiriting",
  "mobile.appLock.pinSetup.confirm": "PIN kodni qayta kiriting",
  "mobile.appLock.pinSetup.mismatch": "PIN kodlar mos kelmadi. Qayta urinib koʻring.",
  "mobile.appLock.pinSetup.saveFailed": "PIN kodni saqlab boʻlmadi. Qayta urinib koʻring.",
  "mobile.appLock.lock.title": "OpenBot qulflangan",
  "mobile.appLock.lock.confirmTitle": "Shaxsingizni tasdiqlang",
  "mobile.appLock.lock.enterPin": "PIN kodingizni kiriting",
  "mobile.appLock.lock.unlockPrompt": "OpenBot qulfini ochish",
  "mobile.appLock.lock.useDevice": "{method} dan foydalanish",
  "mobile.appLock.lock.unlock": "Qulfni ochish",
  "mobile.appLock.lock.wrongPin": "PIN kod notoʻgʻri.",
  "mobile.appLock.lock.attemptsLeft": {
    one: "PIN kod notoʻgʻri. Chiqishdan oldin {count} ta urinish qoldi.",
    other: "PIN kod notoʻgʻri. Chiqishdan oldin {count} ta urinish qoldi.",
  },
  "mobile.appLock.lock.waitSeconds": {
    one: "Juda koʻp urinish. {count} soniyadan keyin qayta urinib koʻring.",
    other: "Juda koʻp urinish. {count} soniyadan keyin qayta urinib koʻring.",
  },
  "mobile.appLock.lock.waitMinutes": {
    one: "Juda koʻp urinish. {count} daqiqadan keyin qayta urinib koʻring.",
    other: "Juda koʻp urinish. {count} daqiqadan keyin qayta urinib koʻring.",
  },
  "mobile.appLock.lock.checkFailed": "PIN kodni tekshirib boʻlmadi. Qayta urinib koʻring.",
  "mobile.appLock.lock.pinMissing": "Bu telefonda OpenBot uchun PIN kod yoʻq. Ilova qulfini tiklash uchun chiqing.",
  "mobile.appLock.lock.loadFailed": "Ilova qulfi sozlamalarini oʻqib boʻlmadi.",
  "mobile.appLock.lock.retry": "Qayta urinish",
  "mobile.appLock.lock.forgotPin": "PIN kodni unutdingizmi?",
  "mobile.appLock.lock.signOut": "Chiqish",
  "mobile.appLock.lock.signOutTitle": "OpenBotʼdan chiqilsinmi?",
  "mobile.appLock.lock.signOutBody":
    "Bu ilova qulfini oʻchiradi va ushbu telefondagi hisobingizdan chiqaradi. Qayta ulanish uchun kompyuteringizdagi OpenBotʼdan yangi kodni skanerlang.",
  "mobile.appLock.lock.delete": "Raqamni oʻchirish",
  "mobile.appLock.lock.progress": {
    one: "4 ta raqamdan {count} tasi kiritildi",
    other: "4 ta raqamdan {count} tasi kiritildi",
  },
} as const satisfies PartialTranslation<typeof source>;
