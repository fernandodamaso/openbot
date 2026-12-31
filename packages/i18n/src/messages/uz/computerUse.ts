import type { PartialTranslation } from "../../message";
import type { messages as source } from "../en/computerUse";

export const messages = {
  "computerUse.permission.screenRecording.title": "Ekranni yozib olish",
  "computerUse.permission.screenRecording.description": "OpenBot ga ilova oynalarini koʻrish imkonini beradi.",
  "computerUse.permission.screenRecording.stillMissing":
    "Agar tugma allaqachon yoqilgan boʻlsa, OpenBot ni Screen & System Audio Recording roʻyxatidan − tugmasi bilan oʻchiring va qayta qoʻshing. Soʻng OpenBot ni qayta ishga tushiring.",
  "computerUse.permission.screenRecording.pane": "Screen & System Audio Recording",
  "computerUse.permission.accessibility.title": "Maxsus imkoniyatlar",
  "computerUse.permission.accessibility.description": "OpenBot ga bosish va matn kiritish imkonini beradi.",
  "computerUse.permission.accessibility.stillMissing":
    "Agar tugma allaqachon yoqilgan boʻlsa, OpenBot ni Accessibility roʻyxatidan − tugmasi bilan oʻchiring va qayta qoʻshing.",
  "computerUse.permission.accessibility.pane": "Accessibility",
  "computerUse.permission.accessibility.newName":
    "macOS 27 tizimida Accessibility “System & App Protection Override” deb nomlanadi.",
  "computerUse.error.check": "OpenBot Kompyuter boshqaruvini tekshira olmadi.",
  "computerUse.error.openSettings": "OpenBot Tizim sozlamalarini ocha olmadi.",
  "computerUse.error.startDriver": "OpenBot Kompyuter boshqaruvi drayverini ishga tushira olmadi.",
  "computerUse.checkAgain": "Qayta tekshirish",
  "computerUse.checking": "Kompyuter boshqaruvi tekshirilmoqda",
  "computerUse.unavailable.title": "Kompyuter boshqaruvi hali mavjud emas",
  "computerUse.permissions.title": "Tizim ruxsatlari",
  "computerUse.permissions.description": "Ruxsatlar macOS tomonidan boshqariladi.",
  "computerUse.browserProfileAccess.title": "Kirilgan brauzer profillaridan foydalanish",
  "computerUse.browserProfileAccess.description":
    "Ushbu kompyuterdagi Kompyuter boshqaruvi yoqilgan barcha agentlar Chrome va boshqa qoʻllab-quvvatlanadigan brauzerlardagi hisoblaringizga kirish uchun masofadan nosozliklarni tuzatish (remote debugging) imkoniyatidan foydalanishi mumkin. Ushbu sozlamani oʻzgartirish Kompyuter boshqaruvini qayta ishga tushiradi.",
  "computerUse.ready.title": "Kompyuter boshqaruvi tayyor",
  "computerUse.ready.description":
    "OpenBot ushbu kompyuterdagi ilovalarni koʻrishi va ular bilan ishlashi mumkin. Bu tizim qoʻshimcha ruxsat soʻramaydi.",
  "computerUse.limited.title": "Ushbu ish stolida Kompyuter boshqaruvi cheklangan",
  "computerUse.openSettingsFailed.title": "Tizim sozlamalarini ochib boʻlmadi",
  "computerUse.restartRequired.title": "Qayta ishga tushirish zarur",
  "computerUse.restartRequired.description":
    "macOS hali ham bosish va matn kiritishni bloklamoqda. Qayta ishga tushirgandan keyin ham bu holat qaytarilsa, OpenBot ni Accessibility roʻyxatidan oʻchiring va qayta qoʻshing.",
  "computerUse.restartRequired.action": "OpenBot ni qayta ishga tushirish",
  "computerUse.compact.title": "Kompyuter boshqaruvini yoqish",
  "computerUse.compact.description":
    "OpenBot ga ushbu kompyuterdagi ilovalarni koʻrish va ular bilan ishlashga ruxsat bering.",
  "computerUse.granted": "Berilgan",
  "computerUse.opening": "Ochilmoqda…",
  "computerUse.manage": "Boshqarish",
  "computerUse.grant": "Ruxsat berish",
  "computerUse.manageLabel": "{permission} ruxsatini boshqarish",
  "computerUse.grantLabel": "{permission} ruxsatini berish",
  "computerUse.help.title": "{permission} ruxsatini yoqing",
  "computerUse.help.macos27Title": "{name} ga ruxsat bering",
  "computerUse.help.enabled": "{permission} yoqilgan",
  "computerUse.help.enableApp": "{name} yonidagi tugmani yoqing.",
  "computerUse.help.macos27Drag": "{name} ilovasini System & App Protection Override roʻyxatiga sudrab tashlang.",
  "computerUse.help.alreadyListed": "Allaqachon roʻyxatdami?",
  "computerUse.help.resetEntry": "Yozuvni tiklash",
  "computerUse.help.resetDone": "Yozuv tozalandi. Endi {name} ilovasini roʻyxatga sudrab tashlang.",
  "computerUse.help.resetFailed": "OpenBot ruxsat yozuvini tiklay olmadi.",
  "computerUse.help.ifMissing": "Agar u yoʻq boʻlsa, ilovani roʻyxatga sudrab tashlang.",
  "computerUse.help.select": "Hududni tanlash uchun {shortcut} tugmalarini bosing.",
  "computerUse.help.reopen": "Agar macOS soʻrasa, {name} ilovasidan chiqing va uni qayta oching.",
  "computerUse.help.dragLabel":
    "{name} ilovasini Tizim sozlamalariga sudrab tashlang yoki Finder da koʻrsatish uchun bosing",
  "computerUse.help.showInFinder": "Finder da koʻrsatish",
  "computerUse.help.revealFailed": "Ilovani Finder da koʻrsatib boʻlmadi.",
  "computerUse.help.dragFailed": "Ilovani sudrab boʻlmadi.",
  "computerUse.highlight.working": "OpenBot {title} oynasida ishlamoqda",
} as const satisfies PartialTranslation<typeof source>;
