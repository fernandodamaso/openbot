import type { PartialTranslation } from "../../message";
import type { messages as source } from "../en/liveApp";

export const messages = {
  "liveApp.pause.title": "Bu uygulama şekerleme yapıyor",
  "liveApp.pause.body": "O kadar çok kişi kullandı ki sınırına ulaştı.",
  "liveApp.pause.opens": "Yeniden açılıyor",
  "liveApp.pause.note":
    "Uygulamayı yine de açabilirsin ama o zamana kadar başkalarıyla oynayamaz veya yanıt gönderemezsin.",
  "liveApp.pause.close": "Devam et",
} as const satisfies PartialTranslation<typeof source>;
