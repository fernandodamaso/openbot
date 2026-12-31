import type { PartialTranslation } from "../../message";
import type { messages as source } from "../en/preview";

export const messages = {
  "preview.panel.label": "Faylni oldindan koʻrish",
  "preview.panel.resize": "Faylni oldindan koʻrish oʻlchamini oʻzgartirish",
  "preview.panel.copy": "Fayl matnini nusxalash",
  "preview.panel.openExternally": "Faylni tashqi ilovada ochish",
  "preview.panel.download": "Faylni yuklab olish",
  "preview.panel.reveal": "Faylni jildda koʻrsatish",
  "preview.panel.transfer.title": "Serverdan yuklab olinmoqda",
  "preview.panel.transfer.speed": "{size}/s",
  "preview.panel.transfer.timeLeft": "{time} qoldi",
  "preview.panel.close": "Oldindan koʻrishni yopish",
  "preview.panel.back": "Orqaga",
  "preview.panel.rawMarkdown": "Markdown manbasini koʻrsatish",
  "preview.panel.rawHtml": "HTML manbasini koʻrsatish",
  "preview.panel.wrapLines": "Uzun satrlarni koʻchirish",
  "preview.folder.empty": "Bu jild boʻsh.",
  "preview.folder.truncated": "Faqat dastlabki {limit} ta element koʻrsatilmoqda.",
  "preview.truncated": "Oldindan koʻrish {limit} belgidan keyin qisqartirildi.",
  "preview.withoutColors": "Fayl yoki uning bir satri juda uzun boʻlgani uchun ranglarsiz koʻrsatilmoqda.",
  "preview.unavailable": "Oldindan koʻrish mavjud emas.",
  "preview.unsupported.title": "Oldindan koʻrish mavjud emas",
  "preview.unsupported.description": "Bu fayl turini standart ilovasida ochish mumkin.",
  "preview.unsupported.openExternally": "Tashqi ilovada ochish",
  "preview.blankPage.description":
    "Bu sahifaga oldindan koʻrishda mavjud boʻlmagan fayllar yoki brauzer funksiyalari kerak. Agentdan bu yerda ishlaydigan versiyasini tayyorlashni soʻrang.",
  "preview.tooLarge.title": "Fayl oldindan koʻrish uchun juda katta",
  "preview.tooLarge.description":
    "Oldindan koʻrish 100 MB gacha ishlaydi. Bu faylni standart ilovasida ochishingiz mumkin.",
  "preview.tooLarge.pageDescription":
    "HTML sahifalar bu yerda {megabytes} MB gacha koʻrsatiladi. Koʻrish uchun faylni OpenBot tashqarisida oching.",
  "preview.opening": "{name} ochilmoqda…",
  "preview.spreadsheet.readFailed": "Bu jadvalni oʻqib boʻlmadi.",
  "preview.spreadsheet.tooLarge":
    "Bu jadval oldindan koʻrish uchun juda katta. Hammasini koʻrish uchun faylni oching yoki yuklab oling.",
  "preview.spreadsheet.truncated": "Oldindan koʻrish dastlabki {rows} qator va {columns} ustun bilan cheklangan.",
  "preview.spreadsheet.editCell": "{cell} katagini tahrirlash",
  "preview.spreadsheet.readCellFailed": "Bu katakni oʻqib boʻlmadi.",
  "preview.spreadsheet.saveCellFailed": "Bu katakni saqlab boʻlmadi.",
  "preview.document.readFailed": "Bu hujjatni oʻqib boʻlmadi.",
  "preview.document.empty": "Bu hujjatda koʻrsatish uchun matn yoʻq.",
  "preview.document.truncated": "Oldindan koʻrish hujjatning dastlabki qismi bilan cheklangan.",
} as const satisfies PartialTranslation<typeof source>;
