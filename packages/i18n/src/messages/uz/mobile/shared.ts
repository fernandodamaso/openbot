import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/mobile/shared";

export const messages = {
  "mobile.shared.crop.choose": "Tanlash",
  "mobile.shared.crop.label": "Suratni kesish",
  "mobile.shared.crop.hint": "Suratni siljitish uchun torting. Masshtabini oʻzgartirish uchun chimchilang.",
  "mobile.shared.splash.loading": "Hisob yuklanmoqda",
  "mobile.shared.photo.openFailed": "Bu suratni ochib boʻlmadi. Qayta urinib koʻring.",
  "mobile.shared.photo.tooLarge": "OpenBot bu suratni yetarlicha kichraytira olmadi. Soddaroq surat tanlang.",
  "mobile.shared.save.changes": "Oʻzgarishlarni saqlash",
  "mobile.shared.permission.openSettings": "Sozlamalarni ochish",
  "mobile.shared.permission.notNow": "Hozir emas",
  "mobile.shared.permission.camera.title": "Kamera ruxsati oʻchirilgan",
  "mobile.shared.permission.camera.body":
    "Kodlarni skanerlash va suratga olish uchun Sozlamalarda OpenBot ga kamera ruxsatini yoqing.",
  "mobile.shared.permission.microphone.title": "Mikrofon oʻchirilgan",
  "mobile.shared.permission.microphone.body":
    "Diktovka qilish va gaplashish uchun Sozlamalarda OpenBot ga mikrofon ruxsatini yoqing.",
  "mobile.shared.permission.photos.title": "Suratlar ruxsati oʻchirilgan",
  "mobile.shared.permission.photos.body":
    "Suratlarni saqlash va biriktirish uchun Sozlamalarda OpenBot ga suratlar ruxsatini yoqing.",
  "mobile.shared.permission.notifications.title": "Bildirishnomalar oʻchirilgan",
  "mobile.shared.permission.notifications.body":
    "Javoblar va soʻrovlarni olish uchun Sozlamalarda OpenBot uchun bildirishnomalarni yoqing.",
  "mobile.shared.permission.location.title": "Joylashuv ruxsati oʻchirilgan",
  "mobile.shared.permission.location.body":
    "Joylashuvingizni ulashish uchun Sozlamalarda OpenBot ga joylashuv ruxsatini yoqing.",
  "mobile.shared.unavailable.permissionTitle": "Rolingiz uchun mavjud emas",
  "mobile.shared.unavailable.permissionBody": "Bu server egasidan yoki maʼmuridan soʻrang.",
  "mobile.shared.unavailable.updateTitle": "Bu serverni yangilash kerak",
  "mobile.shared.unavailable.updateBody":
    "Telefoningizda bundan foydalanish uchun ushbu serverda OpenBot ni yangilang.",
  "mobile.shared.unavailable.offlineTitle": "Bu server oflayn",
  "mobile.shared.unavailable.offlineBody": "Server ulanganda bu yerda koʻrinadi.",
} as const satisfies PartialTranslation<typeof source>;
