import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/error/messaging";

export const messages = {
  "error.messaging.notConnected": "Ushbu Slack ish maydoni ulanmagan.",
  "error.messaging.unsupported": "Ushbu kompyuter Slackʼga ulana olmaydi.",
  "error.messaging.relayUnavailable":
    "OpenBot ushbu kompyuterda Slack hodisalarini qabul qila olmaydi. Kiring, bu kompyuterga nom bering va qayta urinib koʻring.",
  "error.messaging.discordNotConnected": "Ushbu Discord serveri ulanmagan.",
  "error.messaging.discordUnsupported": "Ushbu kompyuter Discordʼga ulana olmaydi.",
  "error.messaging.discordRelayUnavailable":
    "OpenBot ushbu kompyuterda Discord hodisalarini qabul qila olmaydi. Kiring, bu kompyuterga nom bering va qayta urinib koʻring.",
  "error.messaging.discordRolesUnsupported":
    "OpenBot hozircha Discord rollarini roʻyxatlay olmaydi. Keyinroq qayta urinib koʻring.",
  "error.messaging.telegramNotConnected": "Ushbu Telegram chati ulanmagan.",
  "error.messaging.telegramUnsupported": "Ushbu kompyuter Telegramʼga ulana olmaydi.",
  "error.messaging.telegramRelayUnavailable":
    "OpenBot ushbu kompyuterda Telegramʼga ulana olmaydi. Kiring, bu kompyuterga nom bering va qayta urinib koʻring.",
  "error.messaging.telegramRelayUnreachable":
    "OpenBot ushbu kompyuterdan oʻz xizmatiga ulana olmaydi. Internet aloqasi, VPN, proksi yoki xavfsizlik devorini tekshiring va qayta urinib koʻring.",
  "error.messaging.telegramRelayCertificate":
    "OpenBot ushbu kompyuterdan oʻz xizmatiga xavfsiz ulana olmaydi. Bunga HTTPS trafikini tekshiruvchi xavfsizlik dasturi yoki kompyuterdagi notoʻgʻri sana va vaqt sabab boʻlishi mumkin. Ularni tekshiring va qayta urinib koʻring.",
  "error.messaging.telegramServiceUnavailable":
    "OpenBot hozir Telegramʼni ulay olmaydi. Keyinroq qayta urinib koʻring.",
  "error.messaging.whatsappNotConnected": "Ushbu WhatsApp raqami ulanmagan.",
  "error.messaging.whatsappUnsupported": "Ushbu kompyuter WhatsAppʼga ulana olmaydi.",
  "error.messaging.whatsappTooManySenders":
    "Bitta WhatsApp raqami koʻpi bilan 200 ta kontakt va guruhga ruxsat beradi.",
  "error.messaging.whatsappNumberNotFound":
    "Ushbu raqamda WhatsApp hisobi yoʻq. Uni mamlakat kodi bilan kiriting, masalan +44 7700 900123.",
  "error.messaging.whatsappSenderNotFound": "Bu kontakt yoki guruh hozir roʻyxatda yoʻq.",
  "error.messaging.whatsappRequestEnded":
    "Bu soʻrov tugadi. Yangi kod olish uchun oʻsha odamdan qayta yozishini soʻrang.",
  "error.messaging.whatsappAgentUnsupported": "Ushbu kompyuter WhatsApp agentini ulay olmaydi.",
  "error.messaging.whatsappAgentAgentMissing": "Bu agent hozir mavjud emas. Boshqa agent tanlang.",
  "error.messaging.whatsappAgentTokenRefused":
    "WhatsApp bu API kalitini qabul qilmadi. Kalitni WhatsApp → Sozlamalar → Agentlar boʻlimidan qayta nusxalang yoki yangi kalit yarating.",
  "error.messaging.whatsappAgentUnreachable":
    "OpenBot hozir WhatsAppʼga ulana olmaydi. Internet aloqasini tekshiring va qayta urinib koʻring.",
  "error.messaging.whatsappAgentLimit":
    "WhatsApp koʻpi bilan 5 ta agentga ruxsat beradi. Bu yerdan bittasini uzing, soʻng yangi kalitni ulang.",
  "error.messaging.memoryLimit":
    "Ulangan ish maydonida koʻpi bilan {limit} ta xotira boʻlishi mumkin. Avval bittasini oʻchiring.",
} as const satisfies PartialTranslation<typeof source>;
