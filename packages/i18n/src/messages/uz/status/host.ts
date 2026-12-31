import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/status/host";

export const messages = {
  "status.host.sessionRecovery":
    "OpenBot saqlangan seansni oʻqiy olmayapti. Asl kalitlar toʻplami qulflangan yoki yoʻqolgan boʻlishi mumkin. Qayta kirish yoki Omborni tiklashdan oldin unga kirishni tiklang va serverni qayta ishga tushiring.",
  "status.host.registered": "Ushbu OpenBot WebRTC ulanishi uchun roʻyxatdan oʻtkazildi.",
  "status.host.keyRotated": "Server kaliti oʻzgartirildi. Ulangan qurilmalar ulangan holda qoladi.",
  "status.host.identityUpdated": "Server identifikatori yangilandi.",
  "status.host.starting": "WebRTC xosti ishga tushirilmoqda…",
  "status.host.ready": "Ushbu OpenBot WebRTC ulanishlari uchun tayyor.",
  "status.host.readyEmailSubject": "OpenBot serveringiz tayyor",
  "status.host.readyEmailTitle": "Serveringiz tayyor",
  "status.host.readyEmailInstructions":
    "Ushbu elektron pochta manzili bilan OpenBot tizimiga kiring. Soʻngra serverlar roʻyxatidan {name} serverini tanlang.",
  "status.host.readyEmailOpen": "OpenBot ilovasiga oʻtish",
  "status.host.readyEmailHelp": "Yordam kerakmi? Ushbu xatga javob yozing.",
  "status.host.readyEmailFooter": "Maxsus server buyurtma qilganingiz uchun ushbu xatni oldingiz.",
  "status.host.computerLinkEmailSubject": "Kompyuteringizda OpenBot ilovasini sozlang",
  "status.host.computerLinkEmailIntro": "Ushbu xatni kompyuteringizda oching. Telefoningiz uni kutmoqda.",
  "status.host.computerLinkEmailStepInstall": "OpenBot ilovasini yuklab oling va oʻrnating.",
  "status.host.computerLinkEmailStepSignIn": "Ushbu elektron pochta manzili bilan kiring.",
  "status.host.computerLinkEmailStepPhone": "Telefoningizga qayting. U oʻzi ulanadi.",
  "status.host.computerLinkEmailDownload": "OpenBot ilovasini yuklab olish",
  "status.host.computerLinkEmailFooter":
    "Telefoningizdagi OpenBot ilovasidan soʻraganingiz uchun ushbu xatni oldingiz.",
  "status.host.signalLost": "Boshqa qurilmalar hozir ushbu OpenBot bilan bogʻlana olmayapti. U qayta ulanmoqda.",
  "status.host.stopping": "Ushbu OpenBot maxfiy qilinmoqda…",
  "status.host.private": "Ushbu OpenBot maxfiy.",
  "status.host.removed": "Ushbu OpenBot hisobingizdan oʻchirildi. Ulashish uchun uni qayta nashr qiling.",
} as const satisfies PartialTranslation<typeof source>;
