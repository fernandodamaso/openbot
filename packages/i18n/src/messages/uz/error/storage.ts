import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/error/storage";

export const messages = {
  "error.storage.unsupported": "Ushbu server xotira saqlashni qoʻllab-quvvatlamaydi.",
  "error.storage.agentMissing": "Agent mavjud emas.",
  "error.storage.unreadableFile": "OpenBot {path} faylini oʻqiy olmadi. Fayl shikastlangan.",
  "error.storage.studioToolsInUse": "App Studio oʻz vositalaridan foydalanmoqda. U tugagach qayta urinib koʻring.",
} as const satisfies PartialTranslation<typeof source>;
