import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/error/host";

export const messages = {
  "error.host.iceServersMissing": "Masofaviy Signal xizmati ICE serverlarini taqdim etmadi.",
  "error.host.keyRotationUnavailable": "Ushbu server hisob xizmatisiz oʻz kalitini oʻzgartira olmaydi.",
  "error.host.keyRotationRefused": "Hisob xizmati yangi server kalitini qabul qilmadi. Joriy kalit amalda qoladi.",
  "error.host.webRtcNotConfigured": "WebRTC xost xizmati sozlanmagan.",
  "error.host.runtimeNotInstalled": "Masofaviy ish stoli muhiti oʻrnatilmagan.",
  "error.host.setupUnavailable": "Ruxsatlarni sozlash mavjud emas.",
  "error.host.accountChangedDuringUpdate": "Ushbu server yangilanayotganda tizimga kirilgan hisob oʻzgardi.",
  "error.host.nameBeforePublish": "Nashr qilishdan oldin ushbu OpenBot ga nom bering.",
  "error.host.memberNotFound": "Masofaviy aʼzo topilmadi.",
  "error.host.publishBeforeInvite": "Taklifnoma yaratishdan oldin ushbu OpenBot ni ochiq qiling.",
  "error.host.teamAccessUnavailable": "Jamoangiz ruxsati mavjud emas.",
  "error.host.ownerIdentityUnavailable": "Xost egasining identifikatori mavjud emas.",
  "error.host.reserveAddressFailed": "Ochiq manzilni band qilib boʻlmadi.",
  "error.host.publishFailed": "Ushbu OpenBot ni nashr qilib boʻlmadi.",
  "error.host.mobileConnectPublishFailed": "Ushbu OpenBot ni Mobile Connect uchun nashr qilib boʻlmadi.",
  "error.host.mobileConnectHostChanged": "Mobile Connect xosti oʻzgardi. Qayta urinib koʻring.",
  "error.host.mobileConnectHostMismatch":
    "Hisobingizda ushbu server uchun boshqa kalit saqlangan. Qayta urinib koʻring.",
  "error.host.noServer": "Ushbu kompyuterda oʻzgartirish uchun server yoʻq.",
  "error.host.identityLocalOnly":
    "Server nomi va logotipini faqat uni ishga tushirgan kompyuterda oʻzgartirish mumkin.",
  "error.host.timezoneInvalid": "Ushbu vaqt mintaqasi nomaʼlum.",
  "error.host.signalHomeUnknown": "Ushbu Signal serveri mavjud emas.",
  "error.host.turnLimitInvalid": "Ushbu tarmoq cheklovi notoʻgʻri.",
  "error.host.agentLimitInvalid": "Ushbu agent cheklovi notoʻgʻri.",
  "error.host.maintenanceInterrupted":
    "Xostga texnik xizmat koʻrsatish uzilib qoldi. Qayta urinishdan oldin ilovani tekshiring va xost holatini tiklang.",
  "error.host.updateFailed":
    "Xostni yangilash {phase} bosqichida xato bilan tugadi. Holatni tiklashdan oldin toʻplam egaligini, imzoni, ijarachi holatini va diskdagi boʻsh joyni tekshiring.",
  "error.host.tenantsNotIdle": "Ijarachilar ikki soat ichida besh daqiqa davomida boʻsh holatda qolmadi.",
  "error.host.tenantShutdownTimeout": "Ijarachini oʻchirish vaqti tugadi. Ilovani almashtirish boshlanmadi.",
  "error.host.tenantHealthMissing":
    "Qayta ishga tushirilgandan soʻng ijarachilar holati hisobotlari yoʻq yoki nosoz. Keyingi yangilashdan oldin ijarachi seanslarini tekshiring.",
  "error.host.sharedInstructionsInvalid": "Ushbu matn notoʻgʻri yoki juda uzun.",
  "error.host.personalityInvalid": "Ushbu javob uslubi nomaʼlum.",
} as const satisfies PartialTranslation<typeof source>;
