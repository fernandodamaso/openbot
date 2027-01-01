import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/mobile/share";

export const messages = {
  "mobile.share.signInTitle": "Pro sdílení se přihlaste",
  "mobile.share.signInDescription":
    "Naskenujte QR kód v OpenBot na svém počítači. Poté můžete vybrat agenta nebo kanál, kterému sdílený obsah pošlete.",
  "mobile.share.reading": "Načítání sdíleného obsahu…",
  "mobile.share.readFailedTitle": "Sdílený obsah se nepodařilo načíst",
  "mobile.share.readFailed": "OpenBot nemohl sdílený obsah přečíst. Sdílejte ho znovu.",
  "mobile.share.content": "Ke sdílení",
  "mobile.share.footer": "Chat se otevře s tímto obsahem v poli pro zprávu. Nic se neodešle, dokud to neodešlete vy.",
  "mobile.share.sendFooter": "OpenBot obsah odešle a potom otevře chat.",
  "mobile.share.lastUsed": "Naposledy použité",
  "mobile.share.noAgents": "Žádní agenti ani kanály",
  "mobile.share.chooseAgent": "Vybrat chat",
  "mobile.share.action": "Sdílet s {name}",
  "mobile.share.extension.send": "Odeslat",
  "mobile.share.extension.footer": "OpenBot obsah ihned odešle. Aplikace se neotevře.",
  "mobile.share.extension.message": "Přidat zprávu",
  "mobile.share.extension.sending": "Odesílání pro {name}…",
  "mobile.share.extension.sent": "Odesláno pro {name}",
  "mobile.share.extension.failed": "OpenBot nemohl obsah odeslat. Otevřete aplikaci a odešlete ho odtud.",
  "mobile.share.extension.unconfirmed": "Server zprávu nepotvrdil. Než ji odešlete znovu, podívejte se do chatu.",
  "mobile.share.extension.openApp": "Otevřít OpenBot",
} as const satisfies PartialTranslation<typeof source>;
