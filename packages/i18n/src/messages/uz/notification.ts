import type { PartialTranslation } from "../../message";
import type { messages as source } from "../en/notification";

export const messages = {
  "notification.needsInput": "Sizning javobingiz kerak.",
  "notification.needsApproval": "Sizning tasdiqlashingiz kerak.",
  "notification.needsBrowserStep": "Brauzerda bir bosqichni yakunlashingiz kerak.",
  "notification.waitsForSignIn": "{provider} hisobiga kirishingiz kutilmoqda.",
  "notification.requestReminder.one": "Hali sizni kutmoqda: {request}",
  "notification.requestReminder.many": {
    one: "{count} soʻrov hali sizni kutmoqda.",
    other: "{count} soʻrov hali sizni kutmoqda.",
  },
  "notification.requestReminder.agents": {
    one: "{count} agent sizni kutmoqda",
    other: "{count} agent sizni kutmoqda",
  },
  "notification.needsApprovalFor": "Sizning tasdiqlashingiz kerak: {action}",
  "notification.finished": "Ish yakunlandi.",
  "notification.workflowApproval": "Bir bosqich sizning tasdiqlashingizni kutmoqda.",
  "notification.workflowOutput": "Ish jarayonida yangi natija bor.",
  "notification.workflowFailed": "Ish jarayoni bajarilmadi. Sababini koʻrish uchun uni oching.",
  "notification.failed": "Xatolik bilan toʻxtadi.",
  "notification.workStopped": "Ish tugamasdan toʻxtadi. Davom eting yoki uni qayta tayinlang.",
  "notification.subagentFailed": "Yordamchi agent xatolik bilan toʻxtadi.",
  "notification.subagentFailedFor": "Yordamchi agent xatolik bilan toʻxtadi: {task}",
  "notification.channelTitle": "{channel} kanalida {agent}",
  "notification.channelMessage": "Xabar yubordi.",
  "notification.usageLimit.title": "{provider} hisobi foydalanish chegarasiga yetdi",
  "notification.usageLimit.body": {
    one: "{count} agent kutmoqda. OpenBot keyinroq qayta urinib koʻradi.",
    other: "{count} agent kutmoqda. OpenBot keyinroq qayta urinib koʻradi.",
  },
  "notification.usageLimit.bodyResets": {
    one: "{count} agent kutmoqda. Qayta tiklanadi: {reset}.",
    other: "{count} agent kutmoqda. Qayta tiklanadi: {reset}.",
  },
  "notification.machineAlert.disk": "{server}: disk {percent} toʻlgan",
  "notification.machineAlert.memory": "{server}: xotira {percent} band",
  "notification.machineAlert.cpu": "{server}: CPU {percent} band",
  "notification.machineAlert.body":
    "U {level} ogohlantirish chegarasidan oshdi. Server sozlamalari > Saqlash joyi boʻlimiga qarang.",
  "notification.test": "Bildirishnomalar ishlayapti.",
  "notification.welcome": "Agentga yordamingiz kerak boʻlganda OpenBot sizga shu yerda xabar beradi.",
  "notification.toast.region": "Bildirishnomalar",
  "notification.toast.close": "Bildirishnomani yopish",
} as const satisfies PartialTranslation<typeof source>;
