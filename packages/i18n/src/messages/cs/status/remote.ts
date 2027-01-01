import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/status/remote";

export const messages = {
  "status.remote.setupMacOnly": "Nastavení oprávnění je k dispozici na macOS.",
  "status.remote.setupInstallHost": "Nainstalujte hostitelskou součást vzdálené plochy a zkontrolujte to znovu.",
  "status.remote.setupUpdateRuntime": "Aktualizujte běhové prostředí vzdálené plochy pro kontrolu oprávnění macOS.",
  "status.remote.setupCheckFailed":
    "Sunshine nemohl dokončit kontrolu oprávnění. Zkontrolujte relaci hostitele a zkuste to znovu.",
  "status.remote.setupServiceFailed":
    "Službu vzdálené plochy se nepodařilo spustit. Zkontrolujte, zda má tento uživatel macOS aktivní grafickou relaci.",
  "status.remote.connectingSunshine": "Připojování přes Sunshine…",
  "status.remote.switchingMonitor": "Přepínání sdíleného monitoru…",
  "status.remote.controlConnected": "Vzdálené ovládání připojeno.",
  "status.remote.controlFailed": "Vzdálené ovládání selhalo.",
  "status.remote.stagePreferences": "Načítání místních předvoleb chatu: {reason}",
  "status.remote.stageConnection": "Připojování k počítači: {reason}",
  "status.remote.stageCompatibility": "Kontrola kompatibility počítače: {reason}",
  "status.remote.stageAgents": "Načítání agentů: {reason}",
  "status.remote.stageReads": "Načítání stavu přečtení: {reason}",
  "status.remote.suspendedDetail": "Před připojením aktualizujte OpenBot Mobile nebo počítačovou aplikaci.\n{detail}",
  "status.remote.cooldownDetail":
    "Připojení selhalo po {limit} pokusech. Další pokus za {minutes}:{seconds}.\n{detail}",
  "status.remote.cooldown": "Připojení selhalo po {limit} pokusech. Další pokus za {minutes}:{seconds}.",
  "status.remote.connectionLostDetail": {
    one: "Připojení bylo ztraceno. Další pokus za {count} s.\n{detail}",
    few: "Připojení bylo ztraceno. Další pokus za {count} s.\n{detail}",
    many: "Připojení bylo ztraceno. Další pokus za {count} s.\n{detail}",
    other: "Připojení bylo ztraceno. Další pokus za {count} s.\n{detail}",
  },
  "status.remote.connectionLost": {
    one: "Připojení bylo ztraceno. Další pokus za {count} s.",
    few: "Připojení bylo ztraceno. Další pokus za {count} s.",
    many: "Připojení bylo ztraceno. Další pokus za {count} s.",
    other: "Připojení bylo ztraceno. Další pokus za {count} s.",
  },
  "status.remote.attemptFailedDetail": {
    one: "Pokus o připojení selhal. Další pokus za {count} s.\n{detail}",
    few: "Pokus o připojení selhal. Další pokus za {count} s.\n{detail}",
    many: "Pokus o připojení selhal. Další pokus za {count} s.\n{detail}",
    other: "Pokus o připojení selhal. Další pokus za {count} s.\n{detail}",
  },
  "status.remote.attemptFailed": {
    one: "Pokus o připojení selhal. Další pokus za {count} s.",
    few: "Pokus o připojení selhal. Další pokus za {count} s.",
    many: "Pokus o připojení selhal. Další pokus za {count} s.",
    other: "Pokus o připojení selhal. Další pokus za {count} s.",
  },
  "status.remote.reconnectingDetail": {
    one: "Opětovné připojování {attempt}/{count}\n{detail}",
    few: "Opětovné připojování {attempt}/{count}\n{detail}",
    many: "Opětovné připojování {attempt}/{count}\n{detail}",
    other: "Opětovné připojování {attempt}/{count}\n{detail}",
  },
  "status.remote.reconnecting": {
    one: "Opětovné připojování {attempt}/{count}",
    few: "Opětovné připojování {attempt}/{count}",
    many: "Opětovné připojování {attempt}/{count}",
    other: "Opětovné připojování {attempt}/{count}",
  },
  "status.remote.messageCut":
    "[{size} MB této zprávy se na tomto zařízení nezobrazuje. Chcete-li si přečíst celou zprávu, otevřete ji na počítači, kde běží server.]",
} as const satisfies PartialTranslation<typeof source>;
