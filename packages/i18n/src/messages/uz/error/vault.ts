import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/error/vault";

export const messages = {
  "error.vault.closed":
    "OpenBot Omborni oʻqiy olmaydi. Nima qilish kerakligi Server sozlamalari > Ombor boʻlimida koʻrsatilgan.",
  "error.vault.unavailable": "Bu kompyuterda maxfiy xotira yoʻq, shuning uchun Ombor elementlarni saqlay olmaydi.",
  "error.vault.unreadable": "Ombor faylini oʻqib boʻlmaydi. Undan qayta foydalanish uchun Omborni tiklang.",
  "error.vault.tooLarge": "Ombor toʻla. Baʼzi elementlarni oʻchiring, soʻng qayta urinib koʻring.",
  "error.vault.itemMissing": "Bu element endi Omborda mavjud emas.",
  "error.vault.valueTooLong": "Qiymat juda uzun.",
  "error.vault.websiteInvalid": "HTTP yoki HTTPS veb-sayt manzilini kiriting.",
  "error.vault.passwordRequired": "Parolni kiriting.",
  "error.vault.twoStepKeyInvalid":
    "Bu ikki bosqichli kalit emas. Saytning sozlash kalitini yoki otpauth:// havolasini kiriting.",
  "error.vault.cardNumberInvalid": "Toʻgʻri karta raqamini kiriting.",
  "error.vault.securityCodeInvalid": "3 yoki 4 raqamdan iborat xavfsizlik kodini kiriting.",
  "error.vault.expiryInvalid": "Toʻgʻri amal qilish oyi va yilini kiriting.",
  "error.vault.contactEmpty": "Ism, manzil, telefon raqami yoki elektron pochta manzilini kiriting.",
  "error.vault.contactMissing": "Toʻlov kontakti endi Omborda mavjud emas.",
  "error.vault.apiKeyRequired": "API kalitini kiriting.",
  "error.vault.apiKeyNameInvalid":
    "Harf bilan boshlanadigan, A–Z katta harflari, raqamlar va _ belgisidan iborat oʻzgaruvchi nomini kiriting, masalan OPENAI_API_KEY.",
  "error.vault.apiKeyNameTaken": "Omborda ushbu oʻzgaruvchi nomiga ega API kaliti allaqachon mavjud.",
  "error.vault.apiKeyAgentTaken": "Siz tanlagan agentda ushbu oʻzgaruvchi nomiga ega API kaliti allaqachon mavjud.",
  "error.vault.agentsRequired": "Kamida bitta agentni tanlang.",
  "error.vault.csvInvalid": "Bu fayl CSV formatidagi parol eksporti emas.",
  "error.vault.csvTooLarge": "CSV fayli juda katta.",
  "error.vault.csvRowTooLarge":
    "CSV faylidagi bitta element {size} KB dan katta. Uning qaydlarini oʻchiring yoki elementni fayldan olib tashlang, soʻng faylni qayta import qiling.",
  "error.vault.csvListTooLarge":
    "Bu faylda ushbu server Ombori uchun juda koʻp login bor, shuning uchun hech narsa import qilinmadi. Ombor bitta serverdan {limit} ta elementni koʻrsata oladi, elementlarda uzun qaydlar boʻlsa esa undan ham kamroq. Kamroq login yoki qisqaroq qaydlarga ega faylni import qiling.",
  "error.vault.csvListFull": {
    one: "Ombor bu fayldan {count} ta loginni import qildi va qolganlari uchun joy qolmadi. U bitta serverdan {limit} ta elementni koʻrsata oladi, elementlarda uzun qaydlar boʻlsa esa undan ham kamroq. Baʼzi elementlarni oʻchiring, soʻng faylni qayta import qiling.",
    other:
      "Ombor bu fayldan {count} ta loginni import qildi va qolganlari uchun joy qolmadi. U bitta serverdan {limit} ta elementni koʻrsata oladi, elementlarda uzun qaydlar boʻlsa esa undan ham kamroq. Baʼzi elementlarni oʻchiring, soʻng faylni qayta import qiling.",
  },
  "error.vault.csvPartlyImported": {
    one: "{reason} Ushbu xatodan oldin Ombor {count} ta loginni import qildi. Qolgan loginlarni qoʻshish uchun faylni qayta import qiling. Ombor oʻzida allaqachon bor loginlarni oʻtkazib yuboradi.",
    other:
      "{reason} Ushbu xatodan oldin Ombor {count} ta loginni import qildi. Qolgan loginlarni qoʻshish uchun faylni qayta import qiling. Ombor oʻzida allaqachon bor loginlarni oʻtkazib yuboradi.",
  },
} as const satisfies PartialTranslation<typeof source>;
