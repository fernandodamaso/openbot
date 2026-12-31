import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/status/remote";

export const messages = {
  "status.remote.setupMacOnly": "Ruxsatlarni sozlash faqat macOS tizimida mavjud.",
  "status.remote.setupInstallHost": "Masofaviy ish stoli xost komponentini oʻrnating, soʻngra qayta tekshiring.",
  "status.remote.setupUpdateRuntime":
    "macOS ruxsatlarini tekshirish uchun masofaviy ish stoli bajarish muhitini yangilang.",
  "status.remote.setupCheckFailed":
    "Sunshine ruxsatlar tekshiruvini yakunlay olmadi. Xost seansini tekshiring, soʻngra qayta urinib koʻring.",
  "status.remote.setupServiceFailed":
    "Masofaviy ish stoli xizmati ishga tushmadi. Ushbu macOS foydalanuvchisida faol GUI seansi borligini tekshiring.",
  "status.remote.connectingSunshine": "Sunshine orqali ulanilmoqda…",
  "status.remote.switchingMonitor": "Ulashilgan monitor almashtirilmoqda…",
  "status.remote.controlConnected": "Masofaviy boshqaruv ulandi.",
  "status.remote.controlFailed": "Masofaviy boshqaruv amalga oshmadi.",
  "status.remote.stagePreferences": "Mahalliy chat sozlamalari yuklanmoqda: {reason}",
  "status.remote.stageConnection": "Ish stoliga ulanilmoqda: {reason}",
  "status.remote.stageCompatibility": "Ish stoli mosligi tekshirilmoqda: {reason}",
  "status.remote.stageAgents": "Agentlar yuklanmoqda: {reason}",
  "status.remote.stageReads": "Oʻqilganlik holati yuklanmoqda: {reason}",
  "status.remote.suspendedDetail": "Ulanishdan oldin OpenBot Mobile yoki ish stoli ilovasini yangilang.\n{detail}",
  "status.remote.cooldownDetail":
    "{limit} ta urinishdan soʻng ulanish amalga oshmadi. {minutes}:{seconds} dan keyin qayta uriniladi.\n{detail}",
  "status.remote.cooldown":
    "{limit} ta urinishdan soʻng ulanish amalga oshmadi. {minutes}:{seconds} dan keyin qayta uriniladi.",
  "status.remote.connectionLostDetail": {
    one: "Ulanish uzildi. {count} soniyadan keyin qayta uriniladi.\n{detail}",
    other: "Ulanish uzildi. {count} soniyadan keyin qayta uriniladi.\n{detail}",
  },
  "status.remote.connectionLost": {
    one: "Ulanish uzildi. {count} soniyadan keyin qayta uriniladi.",
    other: "Ulanish uzildi. {count} soniyadan keyin qayta uriniladi.",
  },
  "status.remote.attemptFailedDetail": {
    one: "Ulanish urinishi amalga oshmadi. {count} soniyadan keyin qayta uriniladi.\n{detail}",
    other: "Ulanish urinishi amalga oshmadi. {count} soniyadan keyin qayta uriniladi.\n{detail}",
  },
  "status.remote.attemptFailed": {
    one: "Ulanish urinishi amalga oshmadi. {count} soniyadan keyin qayta uriniladi.",
    other: "Ulanish urinishi amalga oshmadi. {count} soniyadan keyin qayta uriniladi.",
  },
  "status.remote.reconnectingDetail": {
    one: "Qayta ulanilmoqda {attempt}/{count}\n{detail}",
    other: "Qayta ulanilmoqda {attempt}/{count}\n{detail}",
  },
  "status.remote.reconnecting": {
    one: "Qayta ulanilmoqda {attempt}/{count}",
    other: "Qayta ulanilmoqda {attempt}/{count}",
  },
  "status.remote.messageCut":
    "[Bu xabarning {size} MB qismi ushbu qurilmada koʻrsatilmaydi. Toʻliq oʻqish uchun uni server ishlayotgan kompyuterda oching.]",
} as const satisfies PartialTranslation<typeof source>;
