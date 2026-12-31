import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/error/kind";

export const messages = {
  "error.kind.network": "Ulanib boʻlmadi. Ulanishingizni tekshiring va qayta urinib koʻring.",
  "error.kind.timeout": "Soʻrov juda uzoq davom etdi. Qayta urinishdan oldin amal bajarilganini tekshiring.",
  "error.kind.storage":
    "Saqlash joyi yetarli emas. OpenBot ishlayotgan kompyuterda biroz joy boʻshating, soʻngra qayta urinib koʻring.",
  "error.kind.databaseBusy":
    "Maʼlumotlar bazasi band boʻlgani uchun OpenBot saqlay olmadi. Biroz kuting, soʻngra qayta urinib koʻring. Bunga OpenBot ishlayotgan kompyuterdagi boshqa dastur sabab boʻlishi mumkin.",
  "error.kind.filePermission":
    "OpenBot ushbu amalni bajarish uchun ruxsatga ega emas. Fayl yoki jild ruxsatlarini tekshiring, soʻngra qayta urinib koʻring.",
  "error.kind.notFound":
    "Kerakli fayl yoki jild topilmadi. Uni tiklang yoki boshqasini tanlang, soʻngra qayta urinib koʻring.",
  "error.kind.readOnly":
    "Bu jild faqat oʻqish uchun. Yozish mumkin boʻlgan jildni tanlang, soʻngra qayta urinib koʻring.",
  "error.kind.conflict": "Bu nomdagi element allaqachon mavjud. Boshqa nom tanlang, soʻngra qayta urinib koʻring.",
  "error.kind.auth":
    "Autentifikatsiya amalga oshmadi. Hisobingiz yoki server ulanishini tekshiring, soʻngra qayta urinib koʻring.",
  "error.kind.permission": "Sizda bu amalni bajarish uchun ruxsat yoʻq. Ruxsat olish uchun egasidan soʻrang.",
  "error.kind.rateLimit": "Soʻrovlar juda koʻp. Biroz kuting, soʻngra qayta urinib koʻring.",
  "error.kind.service": "Xizmat mavjud emas. Biroz kuting, soʻngra qayta urinib koʻring.",
  "error.kind.clock":
    "OpenBot ishlayotgan kompyuterda sana yoki vaqt notoʻgʻri boʻlgani sababli xavfsiz ulanish amalga oshmadi. Sana va vaqtni toʻgʻrilang, soʻngra qayta urinib koʻring.",
  "error.kind.interrupted": "Javob tugashidan oldin ulanish uzildi. Xabaringizni qayta yuboring.",
} as const satisfies PartialTranslation<typeof source>;
