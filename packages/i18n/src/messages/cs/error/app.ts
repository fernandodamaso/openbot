import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/error/app";

export const messages = {
  "error.app.externalLinkProtocol": "V externím prohlížeči lze otevřít pouze odkazy HTTP(S).",
  "error.app.notificationsUnsupported": "Tento systém nepodporuje oznámení na ploše.",
  "error.app.notificationSettingsMissing": "Tento systém nemá stránku nastavení oznámení.",
  "error.app.notReady": "OpenBot není připraven.",
  "error.app.macSecureStorageUnavailable": "Zabezpečené úložiště macOS není dostupné.",
  "error.app.secretStorageUnavailable": "Systémové úložiště tajných údajů není dostupné.",
  "error.app.remoteIdentityUnavailable": "Identita vzdáleného hostitele není dostupná.",
  "error.app.iceServersMissing": "Vzdálený Signal zatím neposkytl servery ICE.",
  "error.app.finishLocalTest": "Před přepnutím obrazovek dokončete místní test.",
  "error.app.windowBlockedBySecuritySoftware":
    "Bezpečnostní software v tomto počítači pravděpodobně zablokoval okno aplikace OpenBot. Ve svém bezpečnostním softwaru, například Kaspersky, přidejte OpenBot.exe jako důvěryhodnou aplikaci. Poté OpenBot spusťte znovu.",
  "error.app.fileWindowUnavailable":
    "OpenBot nemůže otevřít okno pro výběr souborů, protože toto linuxové pracovní prostředí pro něj nedokáže načíst obrázky. Nainstalujte nebo opravte bubblewrap a nainstalujte desktopový portál s výběrem souborů, například xdg-desktop-portal-gtk. Poté OpenBot restartujte.",
} as const satisfies PartialTranslation<typeof source>;
