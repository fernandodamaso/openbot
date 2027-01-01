import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/status/host";

export const messages = {
  "status.host.sessionRecovery":
    "OpenBot nemůže přečíst uloženou relaci. Původní klíčenka může být zamčená nebo chybí. Obnovte k ní přístup a restartujte server, než se znovu přihlásíte nebo resetujete Trezor.",
  "status.host.registered": "Tento OpenBot byl zaregistrován pro přístup přes WebRTC.",
  "status.host.keyRotated": "Klíč serveru byl změněn. Spárovaná zařízení zůstávají spárovaná.",
  "status.host.identityUpdated": "Identita serveru byla aktualizována.",
  "status.host.starting": "Spouštění hostitele WebRTC…",
  "status.host.ready": "Tento OpenBot je připraven na připojení WebRTC.",
  "status.host.readyEmailSubject": "Váš server OpenBot je připraven",
  "status.host.readyEmailTitle": "Váš server je připraven",
  "status.host.readyEmailInstructions":
    "Přihlaste se do OpenBotu pomocí této e-mailové adresy. Pak ze seznamu serverů vyberte {name}.",
  "status.host.readyEmailOpen": "Přejít do OpenBotu",
  "status.host.readyEmailHelp": "Potřebujete pomoc? Odpovězte na tento e-mail.",
  "status.host.readyEmailFooter": "Tento e-mail jste obdrželi, protože jste si objednali vlastní server.",
  "status.host.computerLinkEmailSubject": "Nastavte si OpenBot na počítači",
  "status.host.computerLinkEmailIntro": "Otevřete tento e-mail na počítači. Váš telefon na něj čeká.",
  "status.host.computerLinkEmailStepInstall": "Stáhněte a nainstalujte OpenBot.",
  "status.host.computerLinkEmailStepSignIn": "Přihlaste se pomocí této e-mailové adresy.",
  "status.host.computerLinkEmailStepPhone": "Vraťte se na telefon. Připojí se sám.",
  "status.host.computerLinkEmailDownload": "Stáhnout OpenBot",
  "status.host.computerLinkEmailFooter":
    "Tento e-mail jste obdrželi, protože jste o něj požádali v aplikaci OpenBot v telefonu.",
  "status.host.signalLost":
    "Ostatní zařízení se k tomuto OpenBotu nyní nemohou připojit. Znovu se připojí automaticky.",
  "status.host.stopping": "Přepínání tohoto OpenBotu na soukromý…",
  "status.host.private": "Tento OpenBot je soukromý.",
  "status.host.removed": "Tento OpenBot byl odebrán z vašeho účtu. Chcete-li jej sdílet, publikujte jej znovu.",
} as const satisfies PartialTranslation<typeof source>;
