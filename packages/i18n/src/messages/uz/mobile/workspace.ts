import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/mobile/workspace";

export const messages = {
  "mobile.workspace.status.notConnected": "Ulanmagan",
  "mobile.workspace.status.online": "Onlayn",
  "mobile.workspace.status.offline": "Oflayn",
  "mobile.workspace.status.error": "Ulanish xatosi",
  "mobile.workspace.status.reconnecting": "Qayta ulanmoqda",
  "mobile.workspace.status.unreachable": "Serverga ulanib boʻlmadi",
  "mobile.workspace.status.unreachableHint": "Server yoqilgani va tarmoqqa ulanganini tekshiring.",
  "mobile.workspace.status.attempt": "Urinish {attempt}/{limit}",
  "mobile.workspace.status.attemptPrefix": "Urinish ",
  "mobile.workspace.status.retryIn": "{seconds} soniyadan soʻng qayta uriniladi",
  "mobile.workspace.status.savedCopy": "Saqlangan nusxa",
  "mobile.workspace.status.tryNow": "Hozir urinish",
  "mobile.workspace.section.agents": "Agentlar",
  "mobile.workspace.error.directoryUnavailable": "Server jildi mavjud emas.",
  "mobile.workspace.error.sectionsLoadFailed": "Jildlarni yuklab boʻlmadi. Qayta urinib koʻring.",
  "mobile.workspace.error.transportNotReady": "Mobil ulanish tayyor emas.",
  "mobile.workspace.error.sectionsUnsupported": "Bu xost jildlarni oʻzgartirishni qoʻllab-quvvatlamaydi.",
  "mobile.workspace.error.sidebarOffline": "Jildlarini oʻzgartirish uchun bu serverga ulaning.",
  "mobile.workspace.error.leaveOwnServer": "Faqat qoʻshilgan masofaviy serverlardan chiqish mumkin.",
  "mobile.workspace.error.removeOwnedServerOnly": "Bu serverni faqat egasi oʻchira oladi.",
  "mobile.workspace.error.agentNotOnHost": "Agent bu xostda emas.",
  "mobile.workspace.error.filesUnsupported":
    "Bu xost fayllarni boshqarishni qoʻllab-quvvatlamaydi. Xostdagi OpenBot ilovasini yangilang.",
  "mobile.workspace.error.agentUnavailableOnHost": "Agent bu xostda mavjud emas.",
  "mobile.workspace.error.agentUnavailable": "Agent mavjud emas.",
  "mobile.workspace.error.formUnavailable":
    "Bu shakl yopilgan. Agar agentga hali ham javobingiz kerak boʻlsa, uni xabar sifatida yuboring.",
  "mobile.workspace.error.approvalInactive":
    "Bu soʻrov hozir kutmayapti. Boshqa qurilma javob bergan yoki vazifa toʻxtagan.",
  "mobile.workspace.error.approvalOffline": "Bu soʻrovga javob berish uchun serverga ulaning.",
  "mobile.workspace.alert.preferencesTitle": "Chat parametrlarini saqlab boʻlmadi",
  "mobile.workspace.alert.preferencesBody": "Oldingi parametrlaringiz saqlanib qoldi. Qayta urinib koʻring.",
  "mobile.workspace.alert.updateRequiredTitle": "Yangilash talab qilinadi",
  "mobile.workspace.alert.updateRequiredUnread":
    "Suhbatlarni oʻqilmagan deb belgilash uchun bu kompyuter serverini yangilang.",
  "mobile.workspace.alert.markUnreadTitle": "Oʻqilmagan deb belgilab boʻlmadi",
  "mobile.workspace.alert.markUnreadBody": "Serverga qayta ulanib, qayta urinib koʻring.",
  "mobile.workspace.alert.markAllReadTitle": "Barchasini oʻqilgan deb belgilab boʻlmadi",
  "mobile.workspace.alert.markAllReadBody":
    "Baʼzi chatlar hali ham oʻqilmagan. Serverga qayta ulanib, qayta urinib koʻring.",
  "mobile.workspace.alert.serverOrderTitle": "Serverlar tartibini saqlab boʻlmadi",
  "mobile.workspace.alert.serverOrderBody": "Oldingi tartibingiz saqlanib qoldi. Qayta urinib koʻring.",
  "mobile.workspace.error.connectFailed": "Serverga ulanish amalga oshmadi.",
  "mobile.workspace.error.queueEditRejected": "Xost bu tahrirni qabul qilmadi.",
} as const satisfies PartialTranslation<typeof source>;
