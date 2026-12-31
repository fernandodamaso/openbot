import type { PartialTranslation } from "../../message";
import type { messages as source } from "../en/sharedTable";

export const messages = {
  "sharedTable.title": "Jadvallar",
  "sharedTable.description":
    "Agentlar vazifalar orasida saqlaydigan maʼlumotlar va har bir yozuvlar toʻplamini boshlagan agent",
  "sharedTable.close": "Jadvallarni yopish",
  "sharedTable.loading": "Jadvallar yuklanmoqda…",
  "sharedTable.empty":
    "Hali jadvallar yoʻq. Vazifa navbatlar orasida yozuvlar talab qilganda agent uni oʻzi yaratadi va undan har bir agent foydalana oladi.",
  "sharedTable.loadFailed": "Jadvallarni yuklab boʻlmadi.",
  "sharedTable.deleteFailed": "Buni oʻchirib boʻlmadi.",
  "sharedTable.madeOutside": "OpenBot tashqarisida yaratilgan · istalgan agent oʻchirishi mumkin",
  "sharedTable.keptBy": "{name} saqlaydi",
  "sharedTable.keptByDeleted": "Endi mavjud boʻlmagan agent saqlaydi",
  "sharedTable.deleteName": "{name} ni oʻchirish",
  "sharedTable.confirmDelete": "Buni barcha agentlar uchun oʻchirasizmi? Yozuvlarni tiklab boʻlmaydi.",
  "sharedTable.notCounted": "sanalmagan",
  "sharedTable.records": { one: "{count} ta yozuv", other: "{count} ta yozuv" },
  "sharedTable.openName": "{name} ni ochish",
  "sharedTable.search": "Yozuvlarni qidirish",
  "sharedTable.loadingRecords": "Yozuvlar yuklanmoqda…",
  "sharedTable.readFailed": "Yozuvlarni yuklab boʻlmadi.",
  "sharedTable.noRecords": "Bu jadvalda hali yozuvlar yoʻq.",
  "sharedTable.noMatch": "Mos yozuvlar topilmadi.",
  "sharedTable.record": "Yozuv",
  "sharedTable.previousRecord": "Oldingi yozuv",
  "sharedTable.nextRecord": "Keyingi yozuv",
  "sharedTable.closeRecord": "Yozuvni yopish",
  "sharedTable.emptyValue": "Boʻsh",
} as const satisfies PartialTranslation<typeof source>;
