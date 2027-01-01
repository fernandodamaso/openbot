import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/error/messaging";

export const messages = {
  "error.messaging.notConnected": "Tento pracovní prostor Slack není připojen.",
  "error.messaging.unsupported": "Tento počítač se nemůže připojit ke Slacku.",
  "error.messaging.relayUnavailable":
    "OpenBot v tomto počítači nemůže přijímat události ze Slacku. Přihlaste se, pojmenujte tento počítač a zkuste to znovu.",
  "error.messaging.discordNotConnected": "Tento server Discord není připojen.",
  "error.messaging.discordUnsupported": "Tento počítač se nemůže připojit k Discordu.",
  "error.messaging.discordRelayUnavailable":
    "OpenBot v tomto počítači nemůže přijímat události z Discordu. Přihlaste se, pojmenujte tento počítač a zkuste to znovu.",
  "error.messaging.discordRolesUnsupported": "OpenBot zatím neumí zobrazit role Discordu. Zkuste to později.",
  "error.messaging.telegramNotConnected": "Tento chat Telegram není připojen.",
  "error.messaging.telegramUnsupported": "Tento počítač se nemůže připojit k Telegramu.",
  "error.messaging.telegramRelayUnavailable":
    "OpenBot se z tohoto počítače nemůže spojit s Telegramem. Přihlaste se, pojmenujte tento počítač a zkuste to znovu.",
  "error.messaging.telegramRelayUnreachable":
    "OpenBot se z tohoto počítače nemůže připojit ke své službě. Zkontrolujte připojení k internetu, VPN, proxy nebo firewall a zkuste to znovu.",
  "error.messaging.telegramRelayCertificate":
    "OpenBot nemůže z tohoto počítače navázat zabezpečené připojení ke své službě. Může to způsobit bezpečnostní software kontrolující provoz HTTPS nebo nesprávné datum a čas v tomto počítači. Zkontrolujte je a zkuste to znovu.",
  "error.messaging.telegramServiceUnavailable": "OpenBot teď nemůže Telegram připojit. Zkuste to později.",
  "error.messaging.whatsappNotConnected": "Toto číslo WhatsApp není připojeno.",
  "error.messaging.whatsappUnsupported": "Tento počítač se nemůže připojit k WhatsAppu.",
  "error.messaging.whatsappTooManySenders": "Číslo WhatsApp může povolit nejvýše 200 kontaktů a skupin.",
  "error.messaging.whatsappNumberNotFound":
    "Toto číslo nemá účet WhatsApp. Zadejte ho s předvolbou země, například +44 7700 900123.",
  "error.messaging.whatsappSenderNotFound": "Tento kontakt nebo skupina teď není na seznamu.",
  "error.messaging.whatsappRequestEnded": "Tento požadavek skončil. Požádejte osobu, aby napsala znovu pro nový kód.",
  "error.messaging.whatsappAgentUnsupported": "Tento počítač nemůže připojit agenta WhatsApp.",
  "error.messaging.whatsappAgentAgentMissing": "Tento agent teď neexistuje. Vyberte jiného agenta.",
  "error.messaging.whatsappAgentTokenRefused":
    "WhatsApp tento klíč API nepřijal. Zkopírujte klíč znovu z WhatsApp → Nastavení → Agenti nebo vytvořte nový klíč.",
  "error.messaging.whatsappAgentUnreachable":
    "OpenBot se teď nemůže spojit s WhatsAppem. Zkontrolujte připojení k internetu a zkuste to znovu.",
  "error.messaging.whatsappAgentLimit":
    "WhatsApp umožňuje nejvýše 5 agentů. Jednoho zde odpojte a pak připojte nový klíč.",
  "error.messaging.memoryLimit":
    "Připojený pracovní prostor může mít nejvýše {limit} vzpomínek. Nejprve některou smažte.",
} as const satisfies PartialTranslation<typeof source>;
