import type { PartialTranslation } from "../../message";
import type { messages as source } from "../en/messaging";

export const messages = {
  "messaging.help.invalid_token":
    "Slack endi bu ish maydonida OpenBot ilovasini qabul qilmayapti. U oʻchirilgan boʻlishi mumkin. Ish maydonini qayta ulang.",
  "messaging.help.secret_storage_unavailable":
    "OpenBot bu kompyuterdagi saqlangan tokenlarni oʻqiy olmadi. Ish maydonini uzib, qayta ulang.",
  "messaging.help.relay_unavailable":
    "OpenBot bu kompyuterda Slack hodisalarini qabul qila olmaydi. Tizimga kiring, Server sozlamalarida bu kompyuterga nom bering va OpenBot ilovasini ochiq qoldiring.",
  "messaging.help.not_linked":
    "Bu ish maydoni ushbu serverga bogʻlanmagan. Uni bogʻlash uchun Qayta ulash tugmasini tanlang.",
  "messaging.discordHelp.invalid_token":
    "Discord endi bu Discord serverida OpenBot ilovasini qabul qilmayapti. U oʻchirilgan boʻlishi mumkin. Discord serverini qayta ulang.",
  "messaging.discordHelp.secret_storage_unavailable":
    "OpenBot bu kompyuterdagi saqlangan tokenlarni oʻqiy olmadi. Discord serverini uzib, qayta ulang.",
  "messaging.discordHelp.relay_unavailable":
    "OpenBot bu kompyuterda Discord hodisalarini qabul qila olmaydi. Tizimga kiring, Server sozlamalarida bu kompyuterga nom bering va OpenBot ilovasini ochiq qoldiring.",
  "messaging.discordHelp.not_linked":
    "Bu Discord serveri ushbu OpenBot serveriga bogʻlanmagan. Uni bogʻlash uchun Qayta ulash tugmasini tanlang.",
} as const satisfies PartialTranslation<typeof source>;
