import type { PartialTranslation } from "../../message";
import type { messages as source } from "../en/attachment";

export const messages = {
  "attachment.openFile": "Faylni ochish",
  "attachment.preview": "{name} faylini oldindan koʻrish",
  "attachment.download": "{name} faylini yuklab olish",
  "attachment.downloadProgress": "{total} dan {received}",
  "attachment.stopDownload": "{name} yuklab olishini toʻxtatish, {percent}%",
  "attachment.downloadFailed": "Yuklab olib boʻlmadi",
  "attachment.retryDownload": "{name} faylini qayta yuklab olish",
  "attachment.open": "{name} faylini ochish",
  "attachment.loadMedia": "{name} faylini ijro etish",
  "attachment.showPicture": "{name} rasmini koʻrsatish",
  "attachment.previewUnavailable": "Oldindan koʻrish mavjud emas.",
  "attachment.error.preview": "{name} faylini oldindan koʻrib boʻlmadi. Qayta urinib koʻring.",
  "attachment.error.download": "Biriktirmalarni yuklab olib boʻlmadi. Qayta urinib koʻring.",
  "attachment.error.open": "Ushbu biriktirmani ochib yoki saqlab boʻlmadi. Qayta urinib koʻring.",
  "attachment.error.openFile": "Ushbu faylni ochib boʻlmadi. Qayta urinib koʻring.",
  "attachment.error.fileFallback": "Fayl",
  "attachment.error.fileNotFound": "“{name}” ushbu yoʻlda topilmadi. U koʻchirilgan yoki oʻchirilgan boʻlishi mumkin.",
  "attachment.error.linkBesideOriginal":
    "Bu havola asl faylga nisbatan berilgan, biriktirma esa oʻz jildini saqlamaydi. Agentdan havola qilingan faylni ham yuborishni soʻrang yoki asl faylni agent jildidan oching.",
  "attachment.error.previewFile": "“{name}” faylini oldindan koʻrib boʻlmadi. Qayta urinib koʻring.",
} as const satisfies PartialTranslation<typeof source>;
