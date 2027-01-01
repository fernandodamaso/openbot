import type { PartialTranslation } from "../../message";
import type { messages as source } from "../en/startup";

export const messages = {
  "startup.failedTitle": "OpenBot se nepodařilo spustit",
  "startup.failedBody":
    "{message}\n\nVaše místní data nebyla resetována ani přepsána. Postup obnovení najdete v průvodci řešením potíží.",
  "startup.damagedDataBody":
    "Data aplikace OpenBot v tomto počítači jsou poškozena a OpenBot je nemůže otevřít. Vaše místní data nebyla resetována ani přepsána.\n\nNemažte datovou složku OpenBot. Než to zkusíte znovu, udělejte si její kopii. Pokud se OpenBot po několika pokusech neotevře, zobrazí okno pro obnovení. V něm můžete exportovat diagnostiku a poslat soubor spolu s hlášením.",
  "startup.archiveChangedTitle": "Soubory aplikace OpenBot byly změněny",
  "startup.archiveChangedBody":
    "Jiný program změnil soubor app.asar aplikace OpenBot. OpenBot teď běží, ale po ukončení se už neotevře.\n\nChcete-li OpenBot opravit, nainstalujte ho znovu. Vaše místní data zůstanou zachována.",
  "startup.archiveChangedDownload": "Stáhnout OpenBot",
  "startup.filesDamagedBody":
    "Některé soubory aplikace OpenBot jsou poškozené nebo chybí.\n\nChcete-li OpenBot opravit, nainstalujte ho znovu. Vaše místní data zůstanou zachována.",
  "startup.newerDataUpdatingTitle": "Aktualizace aplikace OpenBot",
  "startup.newerDataUpdatingBody":
    "Vaše data uložila novější verze aplikace OpenBot. OpenBot nainstaluje nejnovější verzi a pak se znovu otevře.\n\nVaše místní data nebyla resetována ani přepsána.",
  "startup.newerDataTitle": "Nainstalujte nejnovější OpenBot",
  "startup.newerDataBody":
    "Vaše data uložila novější verze aplikace OpenBot a tato verze ({version}) je nedokáže otevřít. Chcete-li svá data otevřít, nainstalujte nejnovější verzi.\n\nVaše místní data nebyla resetována ani přepsána.",
  "startup.newerDataDownload": "Stáhnout OpenBot",
  "startup.newerDataGuide": "Otevřít průvodce",
  "startup.newerDataQuit": "Ukončit",
  "startup.newerDataLoopTitle": "Nejnovější OpenBot se neotevřel",
  "startup.newerDataLoopBody":
    "Vaše data uložila novější verze aplikace OpenBot a tato verze ({version}) je nedokáže otevřít. OpenBot {loopVersion} se několikrát za sebou zastavil před otevřením, proto se znovu neinstaluje.\n\nAž bude dostupná verze novější než {loopVersion}, nainstalujte ji. Nápovědu najdete v průvodci.\n\nVaše místní data nebyla resetována ani přepsána.",
  "startup.missingDataTitle": "OpenBot nemůže najít vaše agenty a chaty",
  "startup.missingDataBody":
    "Tento počítač obsahuje složky agentů z dřívějšího používání aplikace OpenBot, ale datový soubor OpenBot chybí. Pokud budete pokračovat, OpenBot se spustí bez agentů a bez chatů. Složky agentů zůstanou zachovány.\n\nPokud máte zálohu, nejprve ukončete OpenBot a obnovte datovou složku OpenBot.",
  "startup.missingDataStart": "Spustit prázdné",
  "startup.newerDataReleases": "Zobrazit vydání",
  "startup.windowBlockedTitle": "OpenBot nemohl otevřít své okno",
  "startup.windowBlockedBody":
    "Bezpečnostní software v tomto počítači pravděpodobně zablokoval okno aplikace OpenBot. Nainstalujte nejnovější verzi aplikace OpenBot a pak ji spusťte znovu. Pokud se OpenBot stále neotevře, přidejte ve svém bezpečnostním softwaru OpenBot.exe jako důvěryhodnou aplikaci. Funkce Smart App Control v Zabezpečení Windows pro toto nemá nastavení.\n\nVaše místní data nebyla resetována ani přepsána.",
  "startup.windowBlockedUpdatingBody":
    "Bezpečnostní software v tomto počítači pravděpodobně zablokoval okno aplikace OpenBot. OpenBot nainstaluje nejnovější verzi a pak se znovu otevře.\n\nVaše místní data nebyla resetována ani přepsána.",
  "startup.recoveryWindowTitle": "Obnovení aplikace OpenBot",
  "startup.recoveryTitle": "OpenBot se neotevřel",
  "startup.recoveryBody": {
    one: "OpenBot {version} se zastavil před otevřením ({count}× za sebou). Vaše místní data nebyla resetována ani přepsána.",
    few: "OpenBot {version} se zastavil před otevřením ({count}× za sebou). Vaše místní data nebyla resetována ani přepsána.",
    many: "OpenBot {version} se zastavil před otevřením ({count}× za sebou). Vaše místní data nebyla resetována ani přepsána.",
    other:
      "OpenBot {version} se zastavil před otevřením ({count}× za sebou). Vaše místní data nebyla resetována ani přepsána.",
  },
  "startup.recoveryHint":
    "Zkuste to znovu nebo nainstalujte poslední verzi, která se otevřela. Chcete-li pomoc, exportujte diagnostiku a pošlete soubor spolu s hlášením.",
  "startup.recoveryHintLatest":
    "OpenBot nenašel žádnou starší verzi, která by dokázala otevřít vaše data. Zkuste to znovu nebo nainstalujte nejnovější verzi. Chcete-li pomoc, exportujte diagnostiku a pošlete soubor spolu s hlášením.",
  "startup.recoveryHintDamagedData":
    "Data aplikace OpenBot v tomto počítači jsou poškozena. Jiná verze aplikace OpenBot je nemůže otevřít. Datovou složku nemažte: otevřete ji a udělejte si kopii. Pak exportujte diagnostiku a pošlete soubor spolu s hlášením.",
  "startup.recoveryRetry": "Zkusit znovu",
  "startup.recoveryPreviousVersion": "Stáhnout předchozí verzi",
  "startup.recoveryLatestVersion": "Stáhnout nejnovější verzi",
  "startup.recoveryExportDiagnostics": "Exportovat diagnostiku",
  "startup.recoveryOpenDataFolder": "Otevřít datovou složku",
  "startup.recoveryQuit": "Ukončit",
  "startup.recoveryDiagnosticsSaved": "Soubor diagnostiky byl uložen.",
  "startup.recoveryActionFailed": "OpenBot nemohl tuto akci provést.",
  "startup.databaseTitle": "Příprava vašich dat",
  "startup.databaseBody": "Jakmile bude vše hotovo, OpenBot se sám otevře.",
  "startup.databaseReading": "Čtení vašich dat",
  "startup.databaseReadAmount": "{read} z {total}",
  "startup.databaseUpdating": "Aktualizace vašich dat pro tuto verzi",
  "startup.databaseChecking": "Kontrola vašich dat na poškození",
} as const satisfies PartialTranslation<typeof source>;
