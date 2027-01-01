import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/error/update";

export const messages = {
  "error.update.unsupported": "Aktualizace jsou dostupné v nainstalovaných desktopových verzích.",
  "error.update.notReady": "Aktualizace není připravena k instalaci.",
  "error.update.restartFailed": "OpenBot se nemohl restartovat kvůli instalaci aktualizace.",
  "error.update.downloadStalled": "Stahování aktualizace přestalo reagovat. Zkuste to znovu.",
  "error.update.downloadStopped":
    "Stahování aktualizace se zastavilo. Zkontrolujte připojení k internetu a zkuste to znovu.",
  "error.update.downloadNotChecked": "OpenBot aktualizaci stáhl, ale nemohl dokončit její ověření. Zkuste to znovu.",
  "error.update.installFailed":
    "Aktualizaci se nepodařilo nainstalovat. Ukončete a znovu otevřete OpenBot a zkuste to znovu.",
  "error.update.notInstalled": "Poslední restart aktualizaci nenainstaloval. Restartujte aplikaci a zkuste to znovu.",
  "error.update.notInstalledAgain":
    "Aktualizace se opět nenainstalovala. Stáhněte si OpenBot z openbot.run/download a nainstalujte jej ručně.",
  "error.update.needsAdministrator":
    "OpenBot nemohl aktualizaci nainstalovat sám, protože macOS vyžaduje k nahrazení aplikace OpenBot heslo správce. Klikněte v tomto počítači na Restartovat a zadejte heslo.",
  "error.update.downloadFailed": "Aktualizaci se nepodařilo stáhnout. Zkuste to znovu.",
  "error.update.signatureNotConfirmed":
    "OpenBot nemohl aktualizaci ověřit. Zkuste to znovu. Pokud chyba přetrvá, stáhněte si OpenBot z openbot.run/download.",
  "error.update.macSignatureRejected":
    "macOS nemohl ověřit podpis aktualizace. Stáhněte si OpenBot z openbot.run/download a nainstalujte jej ručně.",
  "error.update.checkFailed": "Nepodařilo se zkontrolovat aktualizace. Zkuste to znovu.",
  "error.update.checkStalled": "Kontrola aktualizací přestala reagovat. Zkuste to znovu.",
  "error.update.checkOffline":
    "Nepodařilo se spojit se službou aktualizací. Zkontrolujte připojení k internetu a zkuste to znovu.",
  "error.update.checkUnavailable": "Služba aktualizací neodpověděla. OpenBot to za několik minut zkusí sám znovu.",
  "error.update.checkUnavailableLater":
    "Služba aktualizací neodpověděla. OpenBot to přibližně za hodinu zkusí sám znovu.",
  "error.update.checkNoRelease":
    "Pro tuto platformu nebyla nalezena žádná vydaná aktualizace. OpenBot to za několik minut zkusí sám znovu.",
  "error.update.checkNoReleaseLater":
    "Pro tuto platformu nebyla nalezena žádná vydaná aktualizace. OpenBot to přibližně za hodinu zkusí sám znovu.",
  "error.update.managedByNix": "Aktualizace této kopie aplikace OpenBot instaluje Nix. Aktualizujte ji pomocí Nix.",
  "error.update.managedByHost":
    "Aktualizace na tomto Macu instaluje hostitel. Aktualizace zůstává připravená do další údržby hostitele.",
  "error.update.siblingSession":
    "Z této aplikace stále běží jiná relace OpenBot. Nejprve ukončete OpenBot ve všech ostatních uživatelských účtech macOS a poté aktualizaci nainstalujte znovu.",
  "error.update.siblingSessionSameAccount":
    "V tomto uživatelském účtu stále běží jiný proces OpenBot. Ukončete jej a poté aktualizaci nainstalujte znovu.",
  "error.update.siblingCheckFailed": "Nepodařilo se ověřit ostatní relace OpenBot. Před instalací to zkuste znovu.",
  "error.update.readOnlyLocation":
    "OpenBot nemůže z tohoto umístění instalovat aktualizace. Ukončete OpenBot. Ve Finderu přetáhněte OpenBot do složky Aplikace (pokud už tam je, přetáhněte jej ven a zpět dovnitř). Poté OpenBot otevřete a nainstalujte aktualizaci znovu.",
  "error.update.appImageMissing":
    "OpenBot nemůže aktualizaci nainstalovat, protože jeho soubor AppImage byl přesunut, přejmenován nebo nahrazen. Ukončete OpenBot a otevřete soubor AppImage znovu.",
  "error.update.appImageReadOnly":
    "OpenBot nemůže instalovat aktualizace ve složce svého souboru AppImage. Ukončete OpenBot, přesuňte soubor AppImage do složky ve své domovské složce, pak jej otevřete a aktualizaci nainstalujte znovu.",
  "error.update.remoteDisabled": "Aktualizace od správců serveru jsou na tomto počítači vypnuté.",
  "error.update.restartStarted": "OpenBot se již restartuje kvůli instalaci aktualizace.",
  "error.update.alreadyRestarting": "OpenBot se již restartuje.",
} as const satisfies PartialTranslation<typeof source>;
