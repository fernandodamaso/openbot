import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/mobile/workspace";

export const messages = {
  "mobile.workspace.status.notConnected": "Nepřipojeno",
  "mobile.workspace.status.online": "Online",
  "mobile.workspace.status.offline": "Offline",
  "mobile.workspace.status.error": "Chyba připojení",
  "mobile.workspace.status.reconnecting": "Znovu se připojuje",
  "mobile.workspace.status.unreachable": "Server není dostupný",
  "mobile.workspace.status.unreachableHint": "Zkontrolujte, zda je server zapnutý a připojený.",
  "mobile.workspace.status.attempt": "Pokus {attempt}/{limit}",
  "mobile.workspace.status.attemptPrefix": "Pokus ",
  "mobile.workspace.status.retryIn": "Další pokus za {seconds} s",
  "mobile.workspace.status.savedCopy": "Uložená kopie",
  "mobile.workspace.status.tryNow": "Zkusit nyní",
  "mobile.workspace.section.agents": "Agenti",
  "mobile.workspace.error.directoryUnavailable": "Adresář serverů není k dispozici.",
  "mobile.workspace.error.sectionsLoadFailed": "Složky se nepodařilo načíst. Zkuste to znovu.",
  "mobile.workspace.error.transportNotReady": "Mobilní přenos není připravený.",
  "mobile.workspace.error.sectionsUnsupported": "Tento hostitel nepodporuje změny složek.",
  "mobile.workspace.error.sidebarOffline": "Pro změnu složek se připojte k tomuto serveru.",
  "mobile.workspace.error.leaveOwnServer": "Opustit lze pouze připojené vzdálené servery.",
  "mobile.workspace.error.removeOwnedServerOnly": "Tento server může odebrat pouze vlastník.",
  "mobile.workspace.error.agentNotOnHost": "Agent není na tomto hostiteli.",
  "mobile.workspace.error.filesUnsupported":
    "Tento hostitel nepodporuje správu souborů. Aktualizujte OpenBot na hostiteli.",
  "mobile.workspace.error.agentUnavailableOnHost": "Agent není na tomto hostiteli dostupný.",
  "mobile.workspace.error.agentUnavailable": "Agent není dostupný.",
  "mobile.workspace.error.formUnavailable":
    "Tento formulář je zavřený. Pokud agent stále potřebuje vaši odpověď, pošlete ji jako zprávu.",
  "mobile.workspace.error.approvalInactive":
    "Tento požadavek už nečeká. Odpovědělo na něj jiné zařízení, nebo se úkol zastavil.",
  "mobile.workspace.error.approvalOffline": "Pro odpověď na tento požadavek se připojte k serveru.",
  "mobile.workspace.alert.preferencesTitle": "Předvolby chatu se nepodařilo uložit",
  "mobile.workspace.alert.preferencesBody": "Vaše předchozí předvolby zůstaly zachovány. Zkuste to znovu.",
  "mobile.workspace.alert.updateRequiredTitle": "Vyžadována aktualizace",
  "mobile.workspace.alert.updateRequiredUnread":
    "Pro označování konverzací jako nepřečtených aktualizujte tento počítačový server.",
  "mobile.workspace.alert.markUnreadTitle": "Nepodařilo se označit jako nepřečtené",
  "mobile.workspace.alert.markUnreadBody": "Znovu se připojte k serveru a zkuste to znovu.",
  "mobile.workspace.alert.markAllReadTitle": "Nepodařilo se označit vše jako přečtené",
  "mobile.workspace.alert.markAllReadBody":
    "Některé chaty jsou stále nepřečtené. Znovu se připojte k serveru a zkuste to znovu.",
  "mobile.workspace.alert.serverOrderTitle": "Pořadí serverů se nepodařilo uložit",
  "mobile.workspace.alert.serverOrderBody": "Vaše předchozí pořadí zůstalo zachováno. Zkuste to znovu.",
  "mobile.workspace.error.connectFailed": "Připojení k serveru selhalo.",
  "mobile.workspace.error.queueEditRejected": "Hostitel tuto úpravu nepřijal.",
} as const satisfies PartialTranslation<typeof source>;
