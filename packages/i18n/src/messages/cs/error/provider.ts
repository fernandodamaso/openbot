import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/error/provider";

export const messages = {
  "error.provider.mcpConfig":
    "OpenBot nemohl zaregistrovat MCP servery v konfiguraci Codex. Zkontrolujte, zda je váš soubor config.toml pro Codex platný a zapisovatelný, a potom restartujte OpenBot.",
  "error.provider.computerUseConfig":
    "OpenBot nemohl zaregistrovat Ovládání počítače v konfiguraci Codex. Zkontrolujte, zda je váš soubor config.toml pro Codex platný a zapisovatelný, a potom restartujte OpenBot. Chcete-li pokračovat bez něj, můžete Ovládání počítače vypnout v nastavení agenta.",
  "error.provider.codexSettingsRefused":
    "Codex nepřijal své nastavení. Opravte níže uvedený problém a odešlete zprávu znovu.\n{detail}",
  "error.provider.codexComputerUseSettingsRefused":
    "Codex nepřijal své nastavení. Opravte tento problém a odešlete zprávu znovu.\n{detail}\nChcete-li pokračovat bez něj, můžete Ovládání počítače vypnout v nastavení agenta.",
  "error.provider.codexUnresponsive": "Codex přestal odpovídat, takže OpenBot ukončil jeho proces.",
  "error.provider.acpUnresponsive": "Poskytovatel {provider} včas neodpověděl, takže OpenBot ukončil jeho proces.",
  "error.provider.acpSignInLost":
    "Poskytovatel {provider} ztratil přihlášení, takže OpenBot ukončil jeho proces. Odešlete zprávu znovu.",
  "error.provider.acpRefusedUntilRestart":
    "Poskytovatel {provider} odmítl zprávu, takže OpenBot ukončil jeho proces. Odešlete zprávu znovu.",
  "error.provider.acpServerLost": "Poskytovatel {provider} ztratil připojení. Odešlete zprávu znovu.",
  "error.provider.accountCheckFailed":
    "Poskytovatele {provider} se nepodařilo ověřit. Zachovává se stávající připojení.",
  "error.provider.acpServerLostEnded": "Poskytovatel {provider} ztratil připojení, takže OpenBot ukončil jeho proces.",
  "error.provider.acpModelLimited":
    "Poskytovatel {provider} nyní nemůže tento model spustit. Zkuste to za chvíli znovu, nebo vyberte jiný model.",
  "error.provider.acpProviderFailed":
    "Na straně poskytovatele {provider} došlo k chybě, takže se odpověď zastavila. Odešlete zprávu znovu, nebo vyberte jiný model.",
  "error.provider.acpStopUnfinished":
    "Poskytovatel {provider} nedokončil zastavené zpracování, takže OpenBot ukončil jeho proces.",
  "error.provider.acpSettingsTimedOut": "Poskytovatel {provider} včas neodpověděl. Zkuste to za chvíli znovu.",
  "error.provider.acpPlanUsedUp":
    "Poskytovatel {provider} hlásí, že váš tarif je vyčerpán. Vyberte jiný model, nebo navyšte svůj tarif u {provider}.",
  "error.provider.acpPaymentNeeded":
    "Poskytovatel {provider} pro pokračování vyžaduje platební metodu. Zkontrolujte nastavení využití a plateb ve svém účtu {provider}, nebo vyberte jiný model.",
  "error.provider.acpMcpNotLoaded":
    "Poskytovatel {provider} nenačetl nástroje OpenBot, takže je tento agent nemůže používat ani se spojit s ostatními agenty. Týmové zásady {provider} mohou blokovat lokální MCP servery. Požádejte správce týmu o jejich povolení a zkuste to znovu.",
  "error.provider.acpToolsNotLoaded":
    "Poskytovatel {provider} spustil tuto zprávu bez nástrojů OpenBot, takže se agent nemohl spojit s ostatními agenty, používat prohlížeč ani přikládat soubory. Zkuste to znovu.",
  "error.provider.acpToolsNotLoadedBeforeStart":
    "Poskytovatel {provider} nemohl načíst nástroje OpenBot, takže tato zpráva nezačala a nic se neprovedlo. Chvíli počkejte a zkuste to znovu.",
  "error.provider.acpToolsMissingInChat":
    "Poskytovatel {provider} v tomto chatu nenačetl nástroje OpenBot, takže se agent nemůže spojit s ostatními agenty, používat prohlížeč ani zde přikládat soubory. Chcete-li je znovu načíst, začněte nový chat.",
  "error.provider.acpRefusesOpenBotTools":
    "Poskytovatel {provider} nepřijímá nástroje OpenBot, takže tento agent pracuje bez nich. Nemůže se spojit s ostatními agenty, používat prohlížeč, přikládat soubory ani používat vaše MCP servery.",
  "error.provider.acpToolsUnreached":
    "Poskytovatel {provider} se nepřipojil k nástrojům OpenBot, takže se tento agent nemůže spojit s ostatními agenty, používat prohlížeč ani přikládat soubory. Ujistěte se, že agent může používat MCP servery přes HTTP, a začněte nový chat.",
  "error.provider.acpToolsUnreachedWsl":
    "Poskytovatel {provider} běží ve WSL a nemůže se spojit s nástroji OpenBot, takže se tento agent nemůže spojit s ostatními agenty, používat prohlížeč ani přikládat soubory. Otevřete WSL Settings, nastavte Networking mode na Mirrored, restartujte počítač a začněte nový chat.",
  "error.provider.acpOwnMcpServerFailed":
    "Poskytovatel {provider} nemohl spustit MCP server {name}, takže se odpověď zastavila. Tento server je ve vašem vlastním nastavení {provider}, nikoli v OpenBot. Odeberte ho tam nebo ho opravte a začněte nový chat.",
  "error.provider.endpointsReadOnly":
    "Uložené koncové body zapsala novější verze OpenBot, nebo soubor nelze přečíst. Chcete-li je změnit, aktualizujte OpenBot.",
  "error.provider.endpointsNewer":
    "Uložené koncové body zapsala novější verze OpenBot. Chcete-li je změnit, aktualizujte OpenBot.",
  "error.provider.endpointsUnreadable":
    "OpenBot nemůže přečíst uložené koncové body, takže změnu neuložil. V Nastavení serveru → Poskytovatelé → Vlastní poskytovatel založte nový seznam. Poté to zkuste znovu.",
  "error.provider.endpointNoSecureStorage":
    "Tento počítač nemá zabezpečené úložiště, takže API klíč ani hlavičku nelze uložit. Odeberte je, nebo použijte koncový bod, který nevyžaduje přihlašovací údaje.",
  "error.provider.endpointDuplicate":
    "Koncový bod s tímto ID poskytovatele je už uložený. Nejprve ho odeberte, nebo použijte jiné ID.",
  "error.provider.endpointNotSaved": "Tento koncový bod není uložený. Obnovte seznam a zkuste to znovu.",
  "error.provider.endpointKeyForNewAddress":
    "Adresa má nového hostitele nebo port. Zadejte API klíč a hlavičky znovu, aby se uložené údaje neposílaly na novou adresu.",
  "error.provider.endpointSecretUnreadable":
    "Tento počítač nemůže přečíst uložený API klíč a hlavičky. Zadejte API klíč a hlavičky znovu, aby se žádný z údajů neztratil.",
  "error.provider.discoveryTimeout": "Hostitel {host} včas neodpověděl.",
  "error.provider.discoveryUnreachable": "OpenBot se nemohl připojit k {host}.",
  "error.provider.discoveryRedirect": "Hostitel {host} poslal přesměrování. Zadejte konečnou adresu serveru.",
  "error.provider.discoveryRefused": "Hostitel {host} požadavek odmítl. Zkontrolujte API klíč a hlavičky.",
  "error.provider.discoveryHttp": "Hostitel {host} odpověděl kódem HTTP {status}.",
  "error.provider.discoveryTooLarge": "Seznam modelů od {host} je příliš velký.",
  "error.provider.discoveryInvalid": "Hostitel {host} neposlal seznam modelů kompatibilní s OpenAI.",
  "error.provider.detectionSettingsReadOnly":
    "Nastavení zjišťování zapsala novější verze OpenBot, nebo soubor nelze přečíst. Chcete-li je změnit, aktualizujte OpenBot.",
  "error.provider.detectionEntryInvalid":
    "Adresa musí být URL začínající http:// nebo https:// bez hesla a složka musí být absolutní cesta.",
  "error.provider.detectionEntriesTooMany": "Je zadáno příliš mnoho adres nebo složek.",
  "error.provider.credentialFileUnreadable": "Soubor s přihlašovacími údaji poskytovatele nelze přečíst.",
  "error.provider.credentialFileTooLarge": "Soubor s přihlašovacími údaji poskytovatele je příliš velký.",
  "error.provider.environmentNameInvalid":
    "{name} není platný název proměnné. Použijte písmena, číslice a _ a nezačínejte číslicí.",
  "error.provider.environmentNameReserved": "Proměnnou {name} nastavuje pro tohoto poskytovatele OpenBot. Odeberte ji.",
  "error.provider.environmentNameDuplicate": "Proměnná {name} je v seznamu více než jednou.",
  "error.provider.environmentValueTooLong": "Hodnota proměnné {name} je příliš dlouhá.",
  "error.provider.environmentTooMany": "Poskytovatel může mít nejvýše {limit} proměnných.",
  "error.provider.environmentSecretsTooLarge":
    "Citlivé hodnoty jsou dohromady příliš dlouhé. Uložte kratší hodnoty nebo jich uložte méně.",
  "error.provider.archiveSpecialFile": "Archiv runtimu obsahuje odkaz nebo speciální soubor.",
  "error.provider.archiveUnsafePath": "Archiv runtimu obsahuje nebezpečnou cestu.",
  "error.provider.runtimeSpecialFile": "Runtime obsahuje odkaz nebo speciální soubor.",
  "error.provider.codexArchivePath": "Archiv Codex má neočekávanou cestu.",
  "error.provider.codexVersionUnexpected": "Neočekávaná verze runtimu Codex.",
  "error.provider.claudeArchivePath": "Archiv Claude má neočekávanou cestu.",
  "error.provider.claudePackageMismatch": "Balíček Claude neodpovídá katalogu runtimů.",
  "error.provider.claudeChecksum": "Kontrolní součet runtimu Claude nesouhlasí.",
  "error.provider.claudeLicenseChecksum": "Kontrolní součet licence Claude nesouhlasí.",
  "error.provider.opencodeArchivePath": "Archiv OpenCode má neočekávanou cestu.",
  "error.provider.opencodePackageMismatch": "Balíček OpenCode neodpovídá katalogu runtimů.",
  "error.provider.opencodeChecksum": "Kontrolní součet runtimu OpenCode nesouhlasí.",
  "error.provider.opencodeLicenseChecksum": "Kontrolní součet licence OpenCode nesouhlasí.",
  "error.provider.grokChecksum": "Kontrolní součet runtimu Grok nesouhlasí.",
  "error.provider.grokLicenseChecksum": "Kontrolní součet licence Grok nesouhlasí.",
  "error.provider.grokNoticesChecksum": "Kontrolní součet oznámení Grok nesouhlasí.",
  "error.provider.bunArchivePath": "Archiv Bun má neočekávanou cestu.",
  "error.provider.bunPackageMismatch": "Balíček Bun neodpovídá katalogu runtimů.",
  "error.provider.bunChecksum": "Kontrolní součet runtimu Bun nesouhlasí.",
  "error.provider.bunLicenseChecksum": "Kontrolní součet licence Bun nesouhlasí.",
  "error.provider.bunxDamaged": "Spouštěč správce balíčků Bun chybí nebo je poškozený.",
  "error.provider.releaseSourcesUnreachable":
    "OpenBot se nemohl spojit se zdroji vydání poskytovatelů. Zkontrolujte připojení a zkuste to znovu.",
  "error.provider.runtimesUnsupported": "Runtimy poskytovatelů nejsou na této platformě dostupné.",
  "error.provider.closing": "OpenBot se zavírá.",
  "error.provider.removeWhileOn": "Před odebráním staženého poskytovatele ho vypněte.",
  "error.provider.removeWhileDownloading": "Počkejte na dokončení stahování a potom ho odeberte.",
  "error.provider.removeIncomplete": "Některé soubory tohoto CLI používá jiný program. Zavřete ho a zkuste to znovu.",
  "error.provider.removeDownloadsFailed": "Stažené CLI poskytovatelů {providers} se nepodařilo odebrat.",
  "error.provider.cliOverride": "Před aktualizací v OpenBot odstraňte ruční přepsání cesty CLI.",
  "error.provider.runtimeUpdateIncomplete": "Aktualizace runtimu nebyla dokončena.",
  "error.provider.downloadHttp": "Stahování runtimu selhalo s kódem HTTP {status}.",
  "error.provider.downloadNoData": "Stahování runtimu nevrátilo žádná data.",
  "error.provider.downloadStalled":
    "Stahování se zastavilo, protože minutu nedorazila žádná data. Zkontrolujte připojení k internetu a zkuste to znovu.",
  "error.provider.downloadUnreachable":
    "Soubor runtimu se nestáhl. Zkontrolujte připojení k internetu a zkuste to znovu.",
  "error.provider.downloadSize": "Stažený runtime má neočekávanou velikost.",
  "error.provider.downloadIntegrity": "Kontrola integrity staženého runtimu selhala.",
  "error.provider.runtimeReplacing": "Runtime nelze nainstalovat, protože ho nahrazuje jiná instance.",
  "error.provider.runtimeFilesInUse":
    "Runtime nelze nainstalovat, protože jeho soubory má otevřené jiný program. Zavřete ho a zkuste to znovu.",
  "error.provider.runtimeInstallFailed":
    "Stahování je hotové, ale OpenBot nemohl soubory nainstalovat. Může je blokovat antivirus nebo jiný program. Zkuste to znovu.",
  "error.provider.runtimeStartTimedOut":
    "Stahování je hotové, ale program se včas nespustil. Počítač může být zaneprázdněný. Zkuste to znovu. Pokud se to opakuje, restartujte počítač, na kterém běží OpenBot.",
  "error.provider.runtimeFilesNotInstalled":
    "Stahování je hotové, ale OpenBot nemohl soubory na tento počítač nainstalovat. Zkuste to znovu. Pokud chyba přetrvává, nahlaste problém OpenBot.",
  "error.provider.runtimeSetupFailed": "OpenBot nemohl dokončit nastavení. Zkuste to znovu.",
  "error.provider.metadataHttp": "Stahování metadat runtimu selhalo s kódem HTTP {status}.",
  "error.provider.metadataIntegrity": "Kontrola integrity metadat runtimu selhala.",
  "error.provider.diskSpace": "Pro tohoto poskytovatele není na disku dostatek volného místa.",
  "error.provider.storageLimit": "OpenBot dosáhl limitu úložiště na tomto počítači. Uvolněte místo a zkuste to znovu.",
  "error.provider.unexpectedVersion": "Runtime poskytovatele vrátil neočekávanou verzi.",
  "error.provider.metadataNoData": "Stahování metadat runtimu nevrátilo žádná data.",
  "error.provider.metadataTooLarge": "Metadata runtimu jsou příliš velká.",
  "error.provider.requestFailed": "OpenBot nemohl stáhnout {url}. {reason}",
  "error.provider.installRecordMismatch": "Záznam instalace runtimu nesouhlasí.",
  "error.provider.runtimeChecksum": "Kontrolní součet runtimu poskytovatele nesouhlasí.",
  "error.provider.codexReleaseShape": "Vydání Codex má neočekávanou strukturu.",
  "error.provider.codexReleaseNoDownload": "Vydání Codex nemá pro tento počítač ověřitelný soubor ke stažení.",
  "error.provider.claudeReleaseShape": "Vydání Claude má neočekávanou strukturu.",
  "error.provider.grokReleaseVersion": "Vydání Grok má neočekávanou verzi.",
  "error.provider.blockedListShape": "Seznam blokovaných verzí má neočekávanou strukturu.",
  "error.provider.releaseNoDownload": "Vydání {name} nemá ověřitelný soubor ke stažení.",
  "error.provider.releaseSizeUnknown": "Stahovaný soubor vydání nemá známou velikost.",
  "error.provider.releaseMetadataNotObject": "Metadata vydání nejsou objekt JSON.",
  "error.provider.releaseCheckHttp": "Kontrola vydání selhala s kódem HTTP {status}.",
  "error.provider.releaseMetadataTooLarge": "Metadata vydání jsou příliš velká.",
  "error.provider.idInvalid": "ID poskytovatele musí obsahovat pouze malá písmena, číslice, `-` nebo `_`.",
  "error.provider.baseUrlInvalid": "Základní URL není platná adresa URL.",
  "error.provider.baseUrlProtocol": "Základní URL musí začínat http:// nebo https://.",
  "error.provider.baseUrlCredentials":
    "Základní URL nesmí obsahovat uživatelské jméno ani heslo. Přihlašovací údaje vložte do hlavičky.",
  "error.provider.modelsRequired": "Je vyžadován alespoň jeden model.",
  "error.provider.modelsTooMany": "Je zadáno příliš mnoho modelů.",
  "error.provider.modelIdCharacter": "ID modelu obsahuje nepovolený znak.",
  "error.provider.modelIdDuplicate": "Dva modely mají stejné ID.",
  "error.provider.contextWindowInvalid": "Kontextové okno modelu musí být celé číslo tokenů od {min} do {max}.",
  "error.provider.maxOutputInvalid": "Max. výstup modelu musí být celé číslo tokenů od {min} do {max}.",
  "error.provider.maxOutputAboveWindow": "Max. výstup modelu musí být menší než jeho kontextové okno.",
  "error.provider.reasoningEffortsInvalid": "Úrovně uvažování modelu nejsou platné.",
  "error.provider.inputsInvalid": "Typy vstupů modelu nejsou platné.",
  "error.provider.headersTooMany": "Je zadáno příliš mnoho hlaviček.",
  "error.provider.headerNameCharacter": "Název hlavičky obsahuje znak, který protokol HTTP nepovoluje.",
  "error.provider.headerNameTooLong": "Název hlavičky je příliš dlouhý.",
  "error.provider.headerNameDuplicate": "Dvě hlavičky mají stejný název.",
  "error.provider.headerValueInvalid": "Hodnota hlavičky chybí nebo je příliš dlouhá.",
  "error.provider.headerValueCharacter": "Hodnota hlavičky obsahuje znak, který protokol HTTP nepovoluje.",
  "error.provider.headerValueMissing": "Hlavička {name} vyžaduje hodnotu.",
  "error.provider.apiKeyTooLong": "API klíč je příliš dlouhý.",
  "error.provider.localOnly": "Poskytovatele lze měnit pouze na počítači, kde agenti běží.",
  "error.provider.keyRequired": "Klíč poskytovatele je povinný.",
  "error.provider.keyTooLong": "Klíč poskytovatele je příliš dlouhý.",
  "error.provider.keyInvalidCharacters": "Klíč poskytovatele obsahuje mezeru nebo znak, který klíč nesmí obsahovat.",
  "error.provider.noModel": "Vybraný poskytovatel nemá žádný dostupný model.",
  "error.provider.noModelNamed": "Poskytovatel {provider} nemá žádný dostupný model.",
  "error.provider.acpModelsNotLoaded": "Poskytovatel {provider} nemohl načíst své modely. Odešlete zprávu znovu.",
  "error.provider.acpNoModels": "ACP CLI nenabídlo žádné ACP modely. OpenBot nebude hádat záložní model.",
  "error.provider.endpointRemoveBusy":
    "Před odebráním tohoto koncového bodu počkejte na dokončení aktivního kroku a fronty.",
  "error.provider.codexOutdated": "Codex CLI {version} je příliš staré. OpenBot vyžaduje verzi 0.156.0 nebo novější.",
  "error.provider.codexNotStarted": "Codex CLI bylo nalezeno, ale nepodařilo se ho spustit.",
  "error.provider.codexNotStartedHint":
    "Codex CLI bylo nalezeno, ale nepodařilo se ho spustit. Spusťte `codex --version` v novém terminálu.",
  "error.provider.codexManagedNotStarted":
    "ChatGPT bylo staženo, ale nepodařilo se ho spustit. Stáhněte ho v OpenBot znovu.",
  "error.provider.codexMissing": "ChatGPT není staženo. Pro pokračování ho stáhněte v OpenBot.",
  "error.provider.codexToolHostMissing":
    "V Codexu chybí část, kterou potřebuje ke spouštění příkazů. V Nastavení serveru > Poskytovatelé > ChatGPT použijte verzi od OpenBotu, nebo Codex nainstalujte znovu. Potom zprávu pošlete znovu. Na serveru to udělá vlastník nebo správce.",
  "error.provider.claudeOutdated":
    "Claude Code {version} je příliš staré. OpenBot vyžaduje verzi 2.1.232 nebo novější.",
  "error.provider.claudeNotStarted": "Claude CLI bylo nalezeno, ale nepodařilo se ho spustit.",
  "error.provider.claudeNotStartedHint":
    "Claude CLI bylo nalezeno, ale nepodařilo se ho spustit. Spusťte `claude --version` v novém terminálu.",
  "error.provider.claudeManagedNotStarted":
    "Claude bylo staženo, ale nepodařilo se ho spustit. Stáhněte ho v OpenBot znovu.",
  "error.provider.claudeMissing": "Claude není staženo. Pro pokračování ho stáhněte v OpenBot.",
  "error.provider.claudeCannotReadOpenBotFiles":
    "Toto Claude Code nemůže otevřít soubory, které mu OpenBot předá. To se může stát, když běží ve WSL. Pokud v Poskytovatelích vidíte pro Claude možnost „Použít verzi od OpenBotu“, vyberte ji. Jinak odstraňte toto Claude Code z PATH na počítači, kde běží OpenBot, a restartujte OpenBot.",
  "error.provider.grokOutdated": "Grok CLI {version} je příliš staré. OpenBot vyžaduje verzi 1.0.5 nebo novější.",
  "error.provider.grokNotStarted": "Grok CLI bylo nalezeno, ale nepodařilo se ho spustit.",
  "error.provider.grokNotStartedHint":
    "Grok CLI bylo nalezeno, ale nepodařilo se ho spustit. Spusťte `grok --version` v novém terminálu.",
  "error.provider.grokMissing": "Grok není stažen. Pro pokračování ho stáhněte v OpenBot.",
  "error.provider.opencodeNotStarted": "OpenCode se nepodařilo spustit. Spusťte `opencode --version` v terminálu.",
  "error.provider.opencodeMissing": "OpenCode není staženo. Pro pokračování ho stáhněte v OpenBot.",
  "error.provider.codexVersionUnreadable": "Verzi Codex CLI nelze přečíst.",
  "error.provider.claudeVersionUnreadable": "Verzi Claude CLI nelze přečíst.",
  "error.provider.grokVersionUnreadable": "Verzi Grok CLI nelze přečíst.",
  "error.provider.opencodeVersionUnreadable": "Verzi OpenCode CLI nelze přečíst.",
  "error.provider.bunVersionUnreadable": "Verzi runtimu Bun nelze přečíst.",
  "error.provider.connectBeforeProfile": "Před vygenerováním profilu připojte vybraného poskytovatele.",
  "error.provider.cliNotReady": "CLI poskytovatele {provider} není připravené nebo přihlášené.",
  "error.provider.cliTimedOut":
    "Poskytovatel {provider} včas neodpověděl. Počítač může být zaneprázdněný. OpenBot to zkusí znovu.",
  "error.provider.cliTimedOutRefresh":
    "Poskytovatel {provider} včas neodpověděl. Počítač může být zaneprázdněný. Pro nový pokus obnovte poskytovatele.",
  "error.provider.stoppedBeforeStart":
    "Poskytovatel {provider} se zastavil dříve, než tato zpráva začala. Odešlete zprávu znovu.",
  "error.provider.acpNotReadyBeforeStart":
    "Poskytovatel {provider} nebyl připravený, takže tato zpráva nezačala. Chvíli počkejte a odešlete zprávu znovu.",
  "error.provider.taskStartFailed":
    "Poskytovatel {provider} nemohl tento úkol spustit. Zkuste to znovu, nebo restartujte {provider} v Poskytovatelích.",
  "error.provider.taskTurnEnded": "Poskytovatel {provider} se zastavil před dokončením tohoto úkolu. Zkuste to znovu.",
  "error.provider.sessionStartTimedOut":
    "Poskytovatel {provider} včas neotevřel nový chat, takže tato zpráva nezačala. Na počítači, kde běží OpenBot, otevřete Poskytovatele, vyberte {provider} a klikněte na Restartovat. Pak to zkuste znovu.",
  "error.provider.sessionResumeTimedOut":
    "Poskytovatel {provider} včas neotevřel tento chat, takže tato zpráva nezačala. Na počítači, kde běží OpenBot, otevřete Poskytovatele, vyberte {provider} a klikněte na Restartovat. Pak to zkuste znovu.",
  "error.provider.acpSessionOpenTimedOut":
    "Poskytovatel {provider} včas neotevřel tento chat, takže tato zpráva nezačala. Odešlete zprávu znovu.",
  "error.provider.serviceUnreachable":
    "Poskytovatel {provider} se nemůže připojit ke své službě. Zkontrolujte připojení k internetu. OpenBot to zkusí znovu.",
  "error.provider.serviceUnreachableRefresh":
    "Poskytovatel {provider} se nemůže připojit ke své službě. Zkontrolujte připojení k internetu a obnovte poskytovatele.",
  "error.provider.serviceUnreachableTryAgain":
    "Poskytovatel {provider} se nemůže připojit ke své službě. Zkontrolujte připojení k internetu a zkuste to znovu.",
  "error.provider.serviceUnreachableCheckComputer":
    "Poskytovatel {provider} se nemůže připojit ke své službě. Zkontrolujte připojení k internetu v počítači, na kterém tento agent běží, a případně jeho VPN, proxy nebo firewall. Pak to zkuste znovu.\n{detail}",
  "error.provider.acpStartTimedOut":
    "Poskytovatel {provider} se nespustil do {seconds} s. Počítač může být zaneprázdněný.",
  "error.provider.acpModelsTimedOut":
    "Poskytovatel {provider} nenačetl seznam modelů do {seconds} s. Počítač může být zaneprázdněný.",
  "error.provider.acpChatUnsupported":
    "Poskytovatel {provider} nemůže spustit chat. Tato verze {provider} nepodporuje chaty v OpenBot. Otevřete Poskytovatele, vyberte {provider} a odeberte ho. Až jeho výrobce vydá novou verzi, můžete ho znovu nainstalovat.",
  "error.provider.startStopped":
    "Poskytovatel {provider} se několikrát za sebou nespustil, takže to OpenBot přestal zkoušet. Pro nový pokus obnovte poskytovatele.",
  "error.provider.startPaused":
    "Poskytovatel {provider} se několikrát za sebou nespustil. OpenBot to zkusí znovu při další zprávě nebo rutině. Chcete-li to zkusit hned, obnovte poskytovatele.",
  "error.provider.tempDiskSpace":
    "Poskytovatel {provider} potřebuje ke spuštění alespoň 1 GB volného místa na disku. Uvolněte místo a obnovte poskytovatele.",
  "error.provider.noCodeSignIn": "K poskytovateli {provider} se nelze přihlásit pomocí kódu.",
  "error.provider.codeLoginNoLink": "Poskytovatel nezobrazil přihlašovací odkaz. Zkuste to znovu.",
  "error.provider.hostSignInEnded": "Poskytovatel {provider} přihlášení nedokončil. Zkuste to znovu.",
  "error.provider.codeLoginNotWaiting": "Žádné přihlášení nečeká na kód. Zahajte přihlášení znovu.",
  "error.provider.codeLoginBadCode": "Vložte kód, který zobrazuje přihlašovací stránka.",
  "error.provider.codeLoginRefused": "Poskytovatel kód nepřijal. Zahajte přihlášení znovu.",
  "error.provider.codeLoginNotFinished": "Přihlášení nebylo dokončeno. Zahajte přihlášení znovu.",
  "error.provider.codeLoginUnsupported":
    "Tento server se nemůže přihlásit vloženým kódem. Přihlaste se na počítači serveru v jeho prohlížeči.",
  "error.provider.claudeLoginNotSaved":
    "Claude nemohl uložit své přihlášení na Macu. Restartujte Mac, na kterém běží OpenBot, a znovu připojte Claude.",
  "error.provider.cliBusyRetry": "CLI poskytovatele {provider} právě pracuje. Počkejte na dokončení a zkuste to znovu.",
  "error.provider.cliSigningIn":
    "CLI poskytovatele {provider} se právě přihlašuje. Dokončete nebo zrušte přihlášení a pak aktualizujte.",
  "error.provider.cliSelectFailed": "OpenBot nemohl vybrat nainstalované spravované CLI.",
  "error.provider.noAuthenticatedAccount": "Poskytovatel {provider} nevrátil ověřený účet.",
  "error.provider.codexModelProvider":
    "Codex na tomto počítači používá jiného poskytovatele modelů a ten nepoužívá přihlášení k ChatGPT ani API klíč OpenAI. Agenti ChatGPT nyní mohou používat tohoto poskytovatele. Chcete-li používat svůj účet ChatGPT, nastavte poskytovatele modelů Codex zpět na OpenAI.",
  "error.provider.signInExpired":
    "Vaše přihlášení k poskytovateli {provider} vypršelo. Pro pokračování se přihlaste znovu.",
  "error.provider.claudeFolderUnavailable":
    "Claude nemůže obnovit přihlášení, protože jeho složka {path} není dostupná. Připojte disk, který tuto složku obsahuje, nebo přejmenujte odkaz, aby Claude mohl vytvořit novou složku. Pak to zkuste znovu.",
  "error.provider.claudeFolderReadOnly":
    "Claude nemůže obnovit přihlášení, protože nemůže zapisovat do své složky {path}. Udělte svému uživatelskému účtu oprávnění k zápisu do této složky a odešlete zprávu znovu.",
  "error.provider.cliActivateFailed": "OpenBot nemohl aktivovat spravované CLI.",
  "error.provider.noMainlandChinaSignIn": "Poskytovatel {provider} nemá přihlášení pro pevninskou Čínu.",
  "error.provider.cliNewVersionNotStarted": "Nová verze se nespustila.",
  "error.provider.cliVersionNotStarted":
    "Verze {version} se na tomto počítači nespustí. OpenBot ponechává funkční verzi.",
  "error.provider.cliBusyReconnect":
    "CLI poskytovatele {provider} právě pracuje. Počkejte na dokončení a připojte se znovu.",
  "error.provider.signOutBusyAgents":
    "Tito agenti stále používají {provider}: {agents}. Zastavte jejich práci nebo počkejte na její skončení a pak se odpojte. Agent nemůže odpojit poskytovatele, kterého používá.",
  "error.provider.signOutBusyBackground":
    "OpenBot stále používá {provider} pro práci na pozadí. Chvíli počkejte a pak se odpojte.",
  "error.provider.opencodeCredentialsRejected":
    "Poskytovatel modelů odmítl API klíč. Opravte klíč OpenCode v Nastavení, nebo klíč poskytovatele příkazem `opencode auth login`. Pak to zkuste znovu nebo vyberte jiný model.\n{detail}",
  "error.provider.opencodeAuthRequired":
    "OpenCode nemá přihlášení pro poskytovatele modelů „{provider}“. Vyberte model s označením Zdarma, nebo poskytovatele připojte: vložte klíč OpenCode Go v nastavení OpenCode, nebo v terminálu spusťte `opencode auth login`. Pak to zkuste znovu.",
  "error.provider.opencodeAuthRequiredUnknown":
    "OpenCode nemá přihlášení pro poskytovatele tohoto modelu. Vyberte model s označením Zdarma, nebo poskytovatele připojte: vložte klíč OpenCode Go v nastavení OpenCode, nebo v terminálu spusťte `opencode auth login`. Pak to zkuste znovu.",
  "error.provider.opencodeProviderRefused":
    "Poskytovatel modelů „{provider}“ požadavek odmítl. OpenCode klíč pro tohoto poskytovatele má, takže příčinou může být vaše síť: někteří poskytovatelé blokují VPN, proxy nebo některé země. Vypněte VPN nebo použijte jinou síť a zkuste to znovu. Pokud chyba přetrvává, klíč může být nesprávný: spusťte v terminálu `opencode auth login` a zadejte klíč znovu.",
  "error.provider.opencodeProviderKeyRefused":
    "Poskytovatel modelů „{provider}“ odmítl API klíč, který pro něj OpenCode má. Spusťte v terminálu `opencode auth login` a zadejte správný klíč pro tohoto poskytovatele. Pak to zkuste znovu.",
  "error.provider.opencodeProviderRefusedReason":
    "Poskytovatel modelů „{provider}“ požadavek odmítl. Zkontrolujte tam svůj tarif, zůstatek a API klíč, nebo vyberte jiný model. Důvod:\n{detail}",
  "error.provider.opencodeFreeModelRefused":
    "OpenCode tento bezplatný model odmítlo. Některé bezplatné modely nejsou dostupné v každé zemi. Vyberte jiný model s označením Zdarma, nebo vložte klíč OpenCode Go v nastavení OpenCode a vyberte model OpenCode Go.",
  "error.provider.customEndpointKeyRefused":
    "Koncový bod „{provider}“ odmítl svůj API klíč nebo hlavičky. Zadejte je znovu v Nastavení serveru → Poskytovatelé a zkuste to znovu.",
  "error.provider.customEndpointAccessRefused":
    "Koncový bod „{provider}“ požadavek odmítl. Jeho API klíč nebo hlavičky mohou být nesprávné, nebo jeho účet nemůže tento model používat. Zkontrolujte je v Nastavení serveru → Poskytovatelé, nebo vyberte jiný model. Pak to zkuste znovu.",
  "error.provider.customEndpointRefusalReason":
    "Koncový bod „{provider}“ požadavek odmítl. Zkuste to později, zkontrolujte ho v Nastavení serveru → Poskytovatelé, nebo vyberte jiný model. Důvod:\n{detail}",
  "error.provider.customEndpointKeyMissing":
    "Koncový bod „{provider}“ vyžaduje API klíč. Přidejte klíč v Nastavení serveru → Poskytovatelé a zkuste to znovu.",
  "error.provider.customEndpointEffortRefused":
    "Koncový bod „{provider}“ odmítl úroveň uvažování tohoto modelu. V Nastavení serveru → Poskytovatelé upravte „{provider}“. V části Úsilí ponechte pouze úrovně, které tento model přijímá, nebo vyberte Bez uvažování. Pak to zkuste znovu.",
  "error.provider.customEndpointThinkingLimit":
    "Tento model potřebuje pro své uvažování limit výstupu vyšší než {tokens} tokenů. V Nastavení serveru → Poskytovatelé upravte „{provider}“ a nastavte pro tento model Kontextové okno a větší Max. výstup. Nebo vyberte nižší úsilí či jiný model.",
  "error.provider.customEndpointEffortNeeded":
    "Tento model vyžaduje jednu z těchto úrovní uvažování: {levels}. V Nastavení serveru → Poskytovatelé upravte „{provider}“. V části Úsilí vyberte pouze tyto úrovně. Pak to zkuste znovu.",
  "error.provider.customEndpointNotFound":
    "OpenBot nemůže najít {host}, adresu koncového bodu „{provider}“. Zkontrolujte jeho Základní URL v Nastavení serveru → Poskytovatelé. Pokud je adresa správná, zkontrolujte síťové připojení počítače, na kterém běží OpenBot. Pak to zkuste znovu.\n{detail}",
  "error.provider.customEndpointRefused":
    "Koncový bod „{provider}“ na {host} nepřijal připojení nebo ho ukončil. Ujistěte se, že jeho server běží a že ho neblokuje firewall ani proxy. Pak to zkuste znovu.\n{detail}",
  "error.provider.customEndpointCertificate":
    "Bezpečnostní certifikát koncového bodu „{provider}“ na {host} není na počítači, kde běží OpenBot, důvěryhodný. V Nastavení serveru → Poskytovatelé použijte adresu s důvěryhodným certifikátem, nebo certifikát na daný počítač přidejte. Pak to zkuste znovu.\n{detail}",
  "error.provider.customEndpointRequestNotFound":
    "Koncový bod „{provider}“ na {host} nemohl najít tento model nebo adresu požadavku. V Nastavení serveru → Poskytovatelé zkontrolujte Základní URL a ID modelu pro „{provider}“. Nebo vyberte jiný model. Pak to zkuste znovu.\n{detail}",
  "error.provider.customEndpointUnreachable":
    "OpenBot se nemohl připojit ke koncovému bodu „{provider}“ na {host}. Zkontrolujte jeho Základní URL v Nastavení serveru → Poskytovatelé a síťové připojení počítače, na kterém běží OpenBot. Pak to zkuste znovu.\n{detail}",
  "error.provider.opencodeKeyExpired":
    "Platnost vašeho API klíče OpenCode vypršela. Vytvořte nový klíč v OpenCode Console, vložte ho v nastavení OpenCode a zkuste to znovu.",
  "error.provider.opencodeKeyRefused":
    "OpenCode Go odmítlo váš uložený API klíč. Jeho platnost možná vypršela. Vytvořte nový klíč v OpenCode Console, vložte ho v nastavení OpenCode a zkuste to znovu.",
  "error.provider.opencodeOwnGoKeyRefused":
    "OpenCode nepoužilo klíč, který jste uložili v OpenBot. Použilo jiný klíč OpenCode Go, který si OpenCode uchovává samo, a OpenCode Go tento klíč odmítlo. Chcete-li ho odebrat, spusťte v terminálu na počítači, kde běží agent, příkaz `opencode auth logout opencode-go` a vyberte klíč. Pak to zkuste znovu.",
  "error.provider.opencodeGoRequestRefused":
    "OpenCode Go požadavek odmítlo. Nový API klíč to nevyřeší. Váš tarif OpenCode Go možná není aktivní, nebo OpenCode Go blokuje vaši síť: některé služby blokují VPN, proxy nebo některé země. Ujistěte se v OpenCode Console, že je váš tarif aktivní, nebo vypněte VPN a zkuste to znovu. Můžete také vybrat jiný model.",
  "error.provider.opencodeGoRefusalReason":
    "OpenCode Go požadavek odmítlo. Zkontrolujte svůj tarif a API klíč v OpenCode Console, nebo vyberte jiný model.\n{detail}",
  "error.provider.opencodeAccountRenewalFailed":
    "OpenCode nyní nemohlo obnovit přihlášení vašeho účtu OpenCode. Odešlete zprávu znovu za chvíli. Pokud chyba přetrvává, zkontrolujte připojení k internetu na počítači, kde agent běží.",
  "error.provider.opencodeServiceFailure":
    "OpenCode nemohlo tento krok dokončit, protože jeho lokální služba selhala. Zkuste to znovu. Pokud chyba přetrvává, znovu připojte OpenCode v Nastavení.",
  "error.provider.opencodeStorageFailure":
    "OpenCode nemohlo tento krok uložit do vlastního úložiště, takže se zpracování zastavilo. Odešlete zprávu znovu. Pokud k tomu dochází často, nechte současně pracovat méně agentů OpenCode a ujistěte se, že je na disku volné místo.",
  "error.provider.opencodeEventTooLarge":
    "OpenCode se zastavilo, protože agent otevřel soubor, který je pro něj příliš velký. Tím se současně zastavila práce všech agentů OpenCode. Odešlete zprávu znovu. Řekněte agentům, aby neotvírali soubory větší než zhruba 7 MB.",
  "error.provider.opencodeStillStarting": "OpenCode se včas nenačetlo. OpenBot to zkusí znovu.",
  "error.provider.opencodeLocalServiceBlocked":
    "OpenCode se nemůže spojit se svou lokální službou na počítači, kde běží. Může ji blokovat firewall, bezpečnostní aplikace, proxy nebo VPN. Povolte OpenCode v dané aplikaci a zkuste to znovu.",
  "error.provider.opencodeRateLimited":
    "Poskytovatel modelů požadavek odmítl kvůli limitu četnosti. Počkejte několik minut nebo vyberte jiný model a zkuste to znovu.\n{detail}",
  "error.provider.opencodeRateLimitedMinutes":
    "Poskytovatel modelů požadavek odmítl kvůli limitu četnosti. Požadavky znovu přijme přibližně za {minutes} min. Počkejte, nebo vyberte jiný model a zkuste to znovu.\n{detail}",
  "error.provider.opencodeRateLimitedHours":
    "Poskytovatel modelů požadavek odmítl kvůli limitu četnosti. Požadavky znovu přijme přibližně za {hours} h. Počkejte, nebo vyberte jiný model a zkuste to znovu.\n{detail}",
  "error.provider.opencodeBilling":
    "Poskytovatel modelů požadavek odmítl kvůli fakturaci účtu. Čekání to nevyřeší. Přidejte platební metodu nebo prostředky v účtu poskytovatele, nebo vyberte jiný model.\n{detail}",
  "error.provider.opencodeInvalidUpload":
    "Poskytovatel modelů OpenCode nahlásil neplatný požadavek na nahrání. Vyberte jiný model a pokračujte. Než znovu vytvoříte uložené rutiny, zkontrolujte je.\n{detail}",
  "error.provider.opencodeUnreadableContent":
    "Tento model neumí přečíst soubor nebo obrázek v tomto chatu. OpenBot spustil novou relaci OpenCode s historií chatu. Odešlete zprávu znovu bez souboru, nebo vyberte model, který umí číst soubory. Pokud jste tento model přidali k vlastnímu poskytovateli, zrušte v jeho nastavení u položky Přijímá volbu Obrázky.",
  "error.provider.opencodeOutOfMemory":
    "Modelovému serveru došla pro tento chat paměť. Začněte nový chat, nebo model načtěte s menší délkou kontextu a zadejte stejné okno v jeho nastavení poskytovatele v OpenBot.",
  "error.provider.modelServerContextFull":
    "Modelovému serveru nezbývá žádný volný kontext, pravděpodobně protože ho současně využívaly jiné chaty. Počkejte, až skončí, a zkuste to znovu. Pokud se to opakuje a model provozujete sami, načtěte ho s větší délkou kontextu.",
  "error.provider.opencodeContextTooSmall":
    "Tento chat se nevejde do kontextového okna modelu. V Ollama nebo LM Studio načtěte model s větší délkou kontextu a zadejte stejné okno v nastavení poskytovatele v OpenBot. Nebo vyberte větší model.",
  "error.provider.customEndpointContextTooSmall":
    "Tento chat se nevejde do kontextového okna modelu. Zadejte skutečné kontextové okno modelu v jeho nastavení poskytovatele v OpenBot, nebo vyberte model s větším oknem.",
  "error.provider.customEndpointContextOverflow":
    "Pokyny agenta, nástroje a tento chat se nevejdou do kontextového okna „{provider}“. Načtěte tam model s větší délkou kontextu a zadejte stejné okno v OpenBot. Nebo vyberte větší model.",
  "error.provider.contextOverflow":
    "Pokyny agenta, nástroje a tento chat se nevejdou do kontextového okna modelu. Vyberte větší model. Pokud model provozujete sami, můžete ho také načíst s větší délkou kontextu a zadat stejné okno v nastavení poskytovatele v OpenBot.",
  "error.provider.opencodeTokensPerMinuteTooSmall":
    "Tarif poskytovatele modelů přijímá pouze {limit} tokenů za minutu. Tato zpráva potřebuje {requested} tokenů, protože obsahuje i pokyny a nástroje agenta. Čekání ani kratší zpráva nepomůže. Vyberte jiný model, nebo vyšší tarif v účtu poskytovatele.",
  "error.provider.opencodeFreeLimit":
    "Bezplatné modely OpenCode dosáhly svého limitu využití. Všechny bezplatné modely tento limit sdílejí. Chcete-li pokračovat, vložte klíč OpenCode Go v nastavení OpenCode, nebo vyberte model od jiného poskytovatele.",
  "error.provider.opencodeFreeLimitWithGo":
    "Bezplatné modely OpenCode dosáhly svého limitu využití. Všechny bezplatné modely tento limit sdílejí. Váš pracovní prostor má OpenCode Go. Chcete-li pokračovat, vyberte model OpenCode Go nebo model od jiného poskytovatele.",
  "error.provider.opencodeFreeLimitResetMinutes": {
    one: "Bezplatné modely OpenCode dosáhly svého limitu využití. Všechny bezplatné modely tento limit sdílejí a není vázán na účet. Obnoví se přibližně za {count} minutu. Chcete-li pokračovat hned, vložte klíč OpenCode Go v nastavení OpenCode, nebo vyberte model od jiného poskytovatele.",
    few: "Bezplatné modely OpenCode dosáhly svého limitu využití. Všechny bezplatné modely tento limit sdílejí a není vázán na účet. Obnoví se přibližně za {count} minuty. Chcete-li pokračovat hned, vložte klíč OpenCode Go v nastavení OpenCode, nebo vyberte model od jiného poskytovatele.",
    many: "Bezplatné modely OpenCode dosáhly svého limitu využití. Všechny bezplatné modely tento limit sdílejí a není vázán na účet. Obnoví se přibližně za {count} minuty. Chcete-li pokračovat hned, vložte klíč OpenCode Go v nastavení OpenCode, nebo vyberte model od jiného poskytovatele.",
    other:
      "Bezplatné modely OpenCode dosáhly svého limitu využití. Všechny bezplatné modely tento limit sdílejí a není vázán na účet. Obnoví se přibližně za {count} minut. Chcete-li pokračovat hned, vložte klíč OpenCode Go v nastavení OpenCode, nebo vyberte model od jiného poskytovatele.",
  },
  "error.provider.opencodeFreeLimitResetHours": {
    one: "Bezplatné modely OpenCode dosáhly svého limitu využití. Všechny bezplatné modely tento limit sdílejí a není vázán na účet. Obnoví se přibližně za {count} hodinu. Chcete-li pokračovat hned, vložte klíč OpenCode Go v nastavení OpenCode, nebo vyberte model od jiného poskytovatele.",
    few: "Bezplatné modely OpenCode dosáhly svého limitu využití. Všechny bezplatné modely tento limit sdílejí a není vázán na účet. Obnoví se přibližně za {count} hodiny. Chcete-li pokračovat hned, vložte klíč OpenCode Go v nastavení OpenCode, nebo vyberte model od jiného poskytovatele.",
    many: "Bezplatné modely OpenCode dosáhly svého limitu využití. Všechny bezplatné modely tento limit sdílejí a není vázán na účet. Obnoví se přibližně za {count} hodiny. Chcete-li pokračovat hned, vložte klíč OpenCode Go v nastavení OpenCode, nebo vyberte model od jiného poskytovatele.",
    other:
      "Bezplatné modely OpenCode dosáhly svého limitu využití. Všechny bezplatné modely tento limit sdílejí a není vázán na účet. Obnoví se přibližně za {count} hodin. Chcete-li pokračovat hned, vložte klíč OpenCode Go v nastavení OpenCode, nebo vyberte model od jiného poskytovatele.",
  },
  "error.provider.opencodeProviderFailed":
    "Na straně poskytovatele modelů došlo k chybě. Příčinou není vaše připojení. Zkuste to později nebo vyberte jiný model.\n{detail}",
  "error.provider.opencodeModelUnavailable":
    "Tento model pro vás není dostupný. Vyberte pro tohoto agenta jiný model.\n{detail}",
  "error.provider.opencodeRequestNotFound":
    "Poskytovatel modelů nemohl najít tento model nebo adresu požadavku. Vyberte jiný model a odešlete zprávu znovu.\n{detail}",
  "error.provider.opencodeIncompleteReply":
    "Odpověď modelu byla useknuta nebo nebyla platná. Odešlete zprávu znovu, nebo vyberte jiný model.\n{detail}",
  "error.provider.opencodeOutputLimit":
    "Odpověď modelu třikrát překročila jeho limit výstupu, takže se zpracování zastavilo. Vyberte nižší úsilí nebo jiný model a odešlete zprávu znovu.",
  "error.provider.opencodeThinkingLimit":
    "Tento model potřebuje pro své uvažování limit výstupu vyšší než {tokens} tokenů. Vyberte nižší úsilí nebo jiný model, případně nastavte pro tento model vyšší limit výstupu v konfiguraci OpenCode. Pak to zkuste znovu.",
  "error.provider.opencodeOutputLimitEndpoint":
    "Odpověď modelu třikrát překročila jeho limit výstupu, takže se zpracování zastavilo. V Nastavení otevřete Vlastní poskytovatel, u tohoto koncového bodu klikněte na Upravit a nastavte pro tento model větší Max. výstup. Nebo vyberte nižší úsilí či jiný model.",
  "error.provider.opencodeOutputLimitEndpointNoLowerEffort":
    "Odpověď modelu třikrát překročila jeho limit výstupu, takže se zpracování zastavilo. V Nastavení otevřete Vlastní poskytovatel, u tohoto koncového bodu klikněte na Upravit a nastavte pro tento model větší Max. výstup. Nebo vyberte jiný model.",
  "error.provider.opencodeOutputLimitNoLowerEffort":
    "Odpověď modelu třikrát překročila jeho limit výstupu, takže se zpracování zastavilo. Vyberte jiný model a odešlete zprávu znovu.",
  "error.provider.opencodeContextFull":
    "Tento chat zaplnil kontextové okno modelu, takže model neměl prostor odpovědět. Zkomprimujte kontext nebo začněte nový chat a odešlete zprávu znovu.",
  "error.provider.opencodeReasoningOverlap":
    "OpenCode nemohlo přečíst uvažování tohoto modelu při této úrovni úsilí. Vyberte nižší úsilí nebo jiný model a odešlete zprávu znovu.",
  "error.provider.opencodeModelNeedsOtherApi":
    "Tento model přes tohoto poskytovatele nefunguje. Vyberte jiný model a odešlete zprávu znovu.\n{detail}",
  "error.provider.opencodeModelNotServed":
    "Poskytovatel modelů tento model nyní vašemu účtu nenabízí. Vyberte jiný model a odešlete zprávu znovu.",
  "error.provider.opencodeToolFormatRefused":
    "Tento model neumí přečíst formát vstupu nástroje z jedné z vašich aplikací, takže tento agent neodpověděl. Vyberte jiný model, nebo postupně vypínejte aplikace v Marketplace, Aplikace a odešlete zprávu znovu. Nástroj může pocházet také z MCP serveru ve vašem vlastním nastavení OpenCode.",
  "error.provider.opencodeSafetyBlocked":
    "Poskytovatel modelů tuto zprávu zablokoval kvůli svým bezpečnostním pravidlům. Odešlete požadavek znovu jinými slovy. Pokud zablokuje i další zprávy, začněte nový chat nebo vyberte jiný model.",
  "error.provider.opencodeNetwork":
    "OpenCode se nemohlo připojit k poskytovateli modelů. Zkontrolujte síťové připojení počítače, na kterém běží OpenBot, a zkuste to znovu.\n{detail}",
  "error.provider.opencodeConnectionClosed":
    "Poskytovatel modelů ukončil připojení dříve, než odpověděl. Stává se to častěji ve velmi dlouhých chatech. Počkejte několik minut a odešlete zprávu znovu. Pokud selže znovu, začněte nový chat nebo v nastavení agenta přidejte záložní model.\n{detail}",
  "error.provider.codexStateBusy":
    "ChatGPT stále připravuje svou lokální historii po dřívějším spuštění. Počkejte několik minut a zkuste to znovu.",
  "error.provider.codexWorkspaceMissing":
    "Poskytovatel {provider} nepřijal pracovní prostor, který jste vybrali. Přihlaste se znovu a vyberte osobní účet nebo jiný pracovní prostor.",
  "error.provider.codexThreadInUse":
    "Tento chat má otevřený jiná aplikace Codex, například desktopová aplikace Codex, Codex CLI nebo rozšíření IDE. Do chatu Codex může současně zapisovat jen jedna aplikace. Zavřete chat v dané aplikaci a odešlete zprávu znovu.",
  "error.provider.codexHistoryBusy":
    "Codex byl zaneprázdněný ukládáním historie chatu, takže tato zpráva nezačala. Chvíli počkejte a odešlete zprávu znovu. Pokud k tomu dochází často, nechte současně pracovat méně agentů Codex.",
  "error.provider.codexManagedPolicyRefused":
    "Zásady Codex vaší organizace nepovolují přístup, který tento agent používá. Požádejte správce o změnu zásad, nebo vyberte pro tohoto agenta jiného poskytovatele.",
  "error.provider.realtimeLimitZero":
    "Linux zastavil poskytovatele, protože OpenBot má limit reálného času CPU nastavený na 0. Tento limit pochází z vašeho systému. Nainstalujte a spusťte rtkit (`rtkit-daemon`), spusťte `systemctl --user restart xdg-desktop-portal` a pak restartujte OpenBot. Samotný restart xdg-desktop-portal nepomůže, pokud rtkit chybí.",
  "error.provider.cpuUnsupported":
    "Procesor tohoto počítače nemůže tohoto poskytovatele spustit. Použijte jiného poskytovatele.",
  "error.provider.programNotAllowed":
    "Tento počítač nedovoluje OpenBot spouštět programy z jeho datové složky. Požádejte osobu, která tento počítač spravuje, o povolení.",
  "error.provider.programRefused":
    "Operační systém tohoto počítače nemůže tohoto poskytovatele spustit. Použijte jiného poskytovatele.",
  "error.provider.programRefusedUpdate":
    "Operační systém tohoto počítače nemůže spustit novou verzi {provider}. OpenBot nadále používá stávající verzi.",
  "error.provider.largeMemoryPages":
    "Tento poskytovatel nemůže běžet na tomto jádru Linuxu, protože jádro používá paměťové stránky větší než 4 KiB, jako na Raspberry Pi 5 nebo Asahi Linuxu. Použijte jádro se 4KiB stránkami nebo jiného poskytovatele.",
  "error.provider.ipv6Missing":
    "Tento poskytovatel vyžaduje IPv6 a IPv6 je na tomto počítači vypnuté. Zapněte IPv6 a zkuste to znovu. Ve WSL odstraňte ipv6.disable=1 ze souboru .wslconfig a spusťte wsl --shutdown.",
  "error.provider.windowsBlocked":
    "Nastavení zabezpečení Windows, například Smart App Control, zabránilo spuštění tohoto poskytovatele. Použijte jiného poskytovatele.",
  "error.provider.windowsBlockedStart":
    "Systém Windows nebo bezpečnostní program na počítači, kde běží OpenBot, mohl zabránit spuštění {provider}, například Smart App Control nebo antivirus. Zkuste to znovu. Pokud selže znovu, použijte jiného poskytovatele.",
  "error.provider.processLimitStart":
    "Poskytovatel {provider} se nemohl spustit, protože počítač nebo server, na kterém běží OpenBot, nyní nemůže spouštět další procesy. Počkejte, až ostatní agenti skončí, a zkuste to znovu. Pokud problém přetrvává, restartujte OpenBot nebo zvyšte limit procesů daného počítače či serveru.",
  "error.provider.windowsBlockedUpdate":
    "Systém Windows nebo bezpečnostní program na tomto počítači, například Smart App Control nebo antivirus, zablokoval soubor nové verze {provider}. OpenBot nadále používá stávající verzi.",
  "error.provider.opencodeDatabaseNewer":
    "OpenCode nemohlo otevřít svou databázi, protože ji změnila novější verze OpenCode. Aktualizujte OpenCode na verzi 2 nebo novější a zkuste to znovu.",
  "error.provider.grokDefaultModelNotAllowed":
    "Grok se nespustil, protože nastavení allowed_models v jeho konfiguraci nezahrnuje jeho výchozí model. Přidejte výchozí model do allowed_models nebo allowed_models odstraňte a zkuste to znovu.",
  "error.provider.hermesContextTooSmall":
    "Hermes se nespustil, protože kontextové okno jeho výchozího modelu je menší než 64 000 tokenů, které Hermes vyžaduje. V Ollama, LM Studio nebo na jiném lokálním serveru načtěte model s větší délkou kontextu. Nebo v Hermes vyberte jiný výchozí model. Pak to zkuste znovu.",
  "error.provider.opencodeNoAnswer":
    "Model OpenCode ukončil zpracování bez odpovědi. Zkuste to znovu, nebo vyberte jiný model.",
  "error.provider.opencodeSubagentNoAnswer": "Podagent skončil bez odpovědi. Požádejte agenta, aby ho spustil znovu.",
  "error.provider.opencodeReasoningWithoutAnswer":
    "Model OpenCode ukončil zpracování po svém uvažování bez odpovědi. Zkuste to znovu, nebo vyberte jiný model.",
  "error.provider.opencodeToolCallsAsText":
    "Model OpenCode zapsal své akce jako text a neprovedl je. Zkuste to znovu, nebo vyberte jiný model.",
  "error.provider.acpNoAnswer":
    "Poskytovatel {provider} ukončil zpracování bez odpovědi. Odešlete zprávu znovu, nebo začněte nový chat.",
  "error.provider.teammateResultsNoAnswer":
    "Poskytovatel {provider} přijal výsledky od ostatních agentů a pak ukončil zpracování bez odpovědi. Požádejte agenta, aby pokračoval.",
  "error.provider.noAnswerAfterSteps":
    "Poskytovatel {provider} provedl několik kroků a pak ukončil zpracování bez odpovědi. Než odešlete stejný požadavek znovu, zeptejte se agenta, co udělal.",
  "error.provider.stepsWithoutAnswer":
    "Poskytovatel {provider} provedl několik kroků, ale neodpověděl. Než to zkusíte znovu, zeptejte se agenta, co udělal.",
  "error.provider.routineNoReport":
    "Poskytovatel {provider} provedl několik kroků, ale neposlal žádnou zprávu. Než rutinu spustíte znovu, otevřete spuštění a podívejte se, co agent udělal.",
  "error.provider.workflowStepNoAnswer":
    "Poskytovatel {provider} provedl část práce, ale pro tento krok nenapsal žádnou odpověď. Než krok spustíte znovu, otevřete chat agenta a podívejte se, co udělal.",
  "error.provider.acpRefusedNoReason": "Poskytovatel {provider} se zastavil bez odpovědi. Odešlete zprávu znovu.",
  "error.provider.channelNoAnswer":
    "Poskytovatel {provider} ukončil zpracování bez odpovědi. V kanálu klikněte na Pokračovat pro opětovné spuštění úkolu, nebo na Přeřadit pro předání jinému členovi.",
  "error.provider.channelStepsWithoutAnswer":
    "Poskytovatel {provider} provedl několik kroků, ale neodpověděl. Volba Pokračovat může tyto kroky zopakovat.",
  "error.provider.acpProcessStopped":
    "Poskytovatel {provider} se zastavil dříve, než odpověděl. Odešlete zprávu znovu.",
  "error.provider.acpProcessStoppedWithOutput":
    "Poskytovatel {provider} se zastavil dříve, než odpověděl. Odešlete zprávu znovu. Vypsal: {detail}",
  "error.provider.lowMemoryStopped":
    "Poskytovatel {provider} se zastavil, když tomuto serveru docházela paměť. Nechte současně pracovat méně agentů a odešlete zprávu znovu.",
  "error.provider.lowMemoryStoppedHosted":
    "Poskytovatel {provider} se zastavil, když tomuto serveru docházela paměť. Nechte současně pracovat méně agentů a odešlete zprávu znovu. Vyšší tarif dá serveru více paměti.",
  "error.provider.lowMemoryStoppedComputer":
    "Poskytovatel {provider} se zastavil, když tomuto počítači docházela paměť. Nechte současně pracovat méně agentů a odešlete zprávu znovu.",
  "error.provider.chatgptPageFailed": "OpenBot nemohl otevřít stránku pro připojení ChatGPT.",
  "error.provider.noneReady": "Žádný poskytovatel agentů není připraven.",
  "error.provider.claudeTurnActive": "Před obnovením kontextu počkejte na dokončení aktivního kroku Claude.",
  "error.provider.codexLoginRequired": "Codex vyžaduje přihlášení s předplatným ChatGPT. Spusťte `codex login`.",
  "error.provider.cliUpdateFailed": "OpenBot nemohl aktualizovat CLI poskytovatele {provider}. {reason}",
  "error.provider.tryAgain": "Zkuste to znovu.",
  "error.provider.noAgentProcess": "Poskytovatel {provider} nemá pro tohoto agenta spuštěný žádný proces.",
  "error.provider.stoppedBeforeAgentProcess": "Poskytovatel {provider} se zastavil před spuštěním procesu agenta.",
  "error.provider.archiveUnreadable": "Archiv runtimu nelze přečíst nebo používá nepodporovaný formát.",
  "error.provider.antigravityMissing": "Gemini není staženo. Pro pokračování ho stáhněte v OpenBot.",
  "error.provider.antigravityNotStarted": "Server Gemini byl nalezen, ale jeho verzi nelze přečíst.",
  "error.provider.antigravityOverrideInvalid":
    "Server Gemini v proměnné OPENBOT_ANTIGRAVITY_PATH chybí nebo není spustitelný. Opravte cestu nebo proměnnou odstraňte a potom restartujte OpenBot.",
  "error.provider.antigravityVersionUnreadable": "Verzi serveru Gemini nelze přečíst.",
  "error.provider.antigravitySignIn": "Pro používání Gemini se přihlaste pomocí Google.",
  "error.provider.antigravityModelAtCapacity":
    "Google nyní nemá pro tento model Gemini volnou kapacitu. Příčinou není kvóta vašeho tarifu. Zkuste to za několik minut, nebo vyberte jiný model.\n{detail}",
  "error.provider.antigravityRateLimited":
    "Gemini odmítl požadavek, protože byl dosažen limit četnosti nebo kvóta tarifu. Počkejte několik minut nebo vyberte jiný model a zkuste to znovu.\n{detail}",
  "error.provider.antigravityQuotaReached":
    "Google hlásí, že bylo dosaženo limitu využití Gemini. Limit se může týkat jen jednoho modelu, takže stránka využití vašeho tarifu může ukazovat zbývající kapacitu. Vyberte jiný model Gemini, nebo počkejte na obnovení limitu.\n{detail}",
  "error.provider.antigravityQuotaLocked":
    "Google pozastavil skupinu modelů ve vašem tarifu do obnovení limitu. Jiný model Gemini může mít stejný limit. Počkejte na obnovení, nebo vyberte model od jiného poskytovatele.\n{detail}",
  "error.provider.antigravityModelUnavailable":
    "Gemini nyní nemůže tento model použít. Vyberte jiný model a zkuste to znovu.\n{detail}",
  "error.provider.antigravityServiceFailure":
    "Služba Google Gemini požadavek nedokončila. Zkuste to znovu za několik minut.\n{detail}",
  "error.provider.antigravitySignInRefused":
    "Google nepřijal přihlášení k Gemini pro tento požadavek. Odešlete zprávu znovu. Pokud chyba přetrvává, znovu připojte Gemini v Nastavení.\n{detail}",
  "error.provider.antigravityToolFormatRefused":
    "Gemini neumí přečíst formát vstupu nástroje z jedné z vašich aplikací, takže tento agent neodpověděl. V Marketplace, Aplikace postupně vypínejte aplikace a odešlete zprávu znovu, nebo vyberte model od jiného poskytovatele.",
  "error.provider.antigravityRequestRejected":
    "Gemini tento požadavek odmítl. Vyberte jiný model a odešlete zprávu znovu. Pokud selže znovu, začněte nový chat.\n{detail}",
  "error.provider.antigravityNetwork": "Gemini ztratil připojení. Odešlete zprávu znovu. ({cause})",
  "error.provider.antigravitySessionRejected":
    "Gemini tento požadavek odmítl bez udání příčiny. OpenBot spustil novou relaci Gemini s historií chatu. Zkuste to znovu. Pokud chyba přetrvává, vyberte jiný model.",
  "error.provider.antigravityHistoryUnreadable":
    "Gemini nemohl přečíst uloženou historii tohoto chatu. OpenBot spustil novou relaci Gemini s historií chatu. Odešlete zprávu znovu.",
  "error.provider.antigravityStoppedInNewSession":
    "Gemini se zastavil dříve, než odpověděl, a to i v nové relaci Gemini. Příčinou může být program, který Gemini spouští na počítači, kde tento agent běží. Vyberte jiný model nebo poskytovatele a odešlete zprávu znovu.",
  "error.provider.acpTurnStuck":
    "Poskytovatel {provider} neukončil předchozí krok, takže tuto zprávu nepřijal. OpenBot spustil novou relaci {provider} s historií chatu. Odešlete zprávu znovu.",
  "error.provider.antigravityLicenseRefused":
    "Google hlásí, že váš účet nemá licenci pro používání tohoto modelu. Vyberte jiný model a odešlete zprávu znovu.\n{detail}",
  "error.provider.antigravityLocationUnsupported":
    "Google neumožňuje provoz Gemini ze síťové polohy počítače, na kterém tento agent běží. Použijte Gemini na jiném počítači, nebo vyberte pro tohoto agenta jiného poskytovatele.\n{detail}",
  "error.provider.antigravityTurnStopped":
    "Gemini se zastavil kvůli chybě. Odešlete zprávu znovu. Pokud se zastaví znovu, vyberte jiný model nebo poskytovatele.",
  "error.provider.antigravityConnectionLost":
    "Gemini ztratil připojení ke svému agentovi a zastavil se. Pro pokračování odešlete zprávu.",
  "error.provider.grokConnectionFailed":
    "Grok se nemůže připojit ke své službě. Zkontrolujte připojení k internetu a odešlete zprávu znovu.",
  "error.provider.grokRefused":
    "Model Grok tento požadavek odmítl. Upravte požadavek nebo vyberte pro tohoto agenta jiný model a zkuste to znovu.\n{detail}",
  "error.provider.grokRequestRefused":
    "Poskytovatel modelů tento chat odmítl. OpenBot spustil novou relaci Grok s historií chatu. Pokud se tato chyba zobrazí znovu, odešlete zprávu v novém vlákně nebo vyberte jiný model.\n{detail}",
  "error.provider.kiroNeedsV3Engine":
    "Poskytovatel {provider} nemůže na svém starším jádru používat nástroje tohoto agenta. Upravte tohoto vlastního ACP agenta, přidejte „--agent-engine=v3“ na konec pole Argumenty a odešlete zprávu znovu. Vyžaduje Kiro CLI 2.36 nebo novější.",
  "error.provider.antigravityRemoteWindowsSignIn":
    "Na hostiteli s Windows otevírá Gemini stránku Google přímo na hostiteli. Připojte Gemini na hostitelském počítači.",
  "error.provider.cursorArchivePath": "Archiv Cursor obsahuje neočekávaný soubor.",
  "error.provider.cursorChecksum": "Kontrolní součet runtimu Cursor nesouhlasí.",
  "error.provider.cursorReleaseShape": "Vydání Cursor má neočekávanou strukturu.",
  "error.provider.cursorMissing": "Cursor není stažen. Pro pokračování ho stáhněte v OpenBot.",
  "error.provider.cursorNotStarted": "Agent Cursor byl nalezen, ale jeho verzi nelze přečíst.",
  "error.provider.cursorVersionUnreadable": "Verzi agenta Cursor nelze přečíst.",
  "error.provider.cursorSignIn": "Pro používání Cursor se přihlaste pomocí Cursor nebo nastavte CURSOR_API_KEY.",
  "error.provider.cursorSignInUnusable":
    "Cursor se s vaším přihlášením nemohl připojit ke svému serveru. Zkontrolujte připojení k internetu a přihlaste se do Cursor znovu.",
  "error.provider.copilotAccountRefused":
    "GitHub tomuto účtu nepovoluje používat Copilot CLI. Opětovné přihlášení nepomůže. Požádejte správce své organizace na GitHub o zapnutí zásady Copilot CLI, nebo zkontrolujte svůj tarif Copilot.",
  "error.provider.cursorCommandNoResult": "Cursor pro tento příkaz nevrátil žádný výsledek. Možná se nespustil.",
  "error.provider.cursorNoModels":
    "Cursor neposlal seznam svých modelů. Zvolte Připojit a přihlaste se do Cursor znovu. Pokud tato zpráva zůstane, zkontrolujte, zda váš tarif Cursor zahrnuje modely.",
  "error.provider.geminiNoModels":
    "Gemini neposlal seznam svých modelů. Zvolte Připojit a přihlaste se pomocí Google znovu. Pokud tato zpráva zůstane, zkontrolujte, zda váš účet Google může používat Gemini.",
  "error.provider.geminiModelsVerifyAccount":
    "Google musí tento účet Google ověřit, než ho bude moci Gemini používat. Přihlaste se tímto účtem do aplikace Google Antigravity a dokončete kroky ověření. Poté zvolte Připojit.",
  "error.provider.geminiModelsAccountRefused":
    "Google tomuto účtu Google nepovoluje používat Gemini. Opětovné přihlášení tímto účtem nepomůže. Zvolte Připojit a přihlaste se jiným účtem Google.",
  "error.provider.clineArchivePath": "Archiv Cline má neočekávanou cestu.",
  "error.provider.clinePackageMismatch": "Balíček Cline neodpovídá katalogu runtimů.",
  "error.provider.clineChecksum": "Kontrolní součet runtimu Cline nesouhlasí.",
  "error.provider.clineLicenseChecksum": "Kontrolní součet licence Cline nesouhlasí.",
  "error.provider.clineMissing": "Cline není stažen. Pro pokračování ho stáhněte v OpenBot.",
  "error.provider.clineOutdated": "Cline CLI {version} je příliš staré. OpenBot vyžaduje verzi 3.0.68 nebo novější.",
  "error.provider.clineNotStarted": "Cline se nepodařilo spustit. Spusťte `cline --version` v terminálu.",
  "error.provider.clineVersionUnreadable": "Verzi Cline CLI nelze přečíst.",
  "error.provider.clineSignIn": "Pro používání Cline se přihlaste pomocí Cline nebo nastavte CLINE_API_KEY.",
  "error.provider.kimiArchivePath": "Archiv Kimi má neočekávanou cestu.",
  "error.provider.kimiChecksum": "Kontrolní součet runtimu Kimi nesouhlasí.",
  "error.provider.kimiLicenseChecksum": "Kontrolní součet licence Kimi nesouhlasí.",
  "error.provider.kimiMissing": "Kimi není stažen. Pro pokračování ho stáhněte v OpenBot.",
  "error.provider.kimiOutdated": "Kimi CLI {version} je příliš staré. OpenBot vyžaduje verzi 1.52.0 nebo novější.",
  "error.provider.kimiNotStarted": "Kimi se nepodařilo spustit. Spusťte `kimi --version` v terminálu.",
  "error.provider.kimiNeedsGit":
    "Kimi se nespustil, protože vyžaduje Git for Windows. Nainstalujte Git for Windows z gitforwindows.org na počítač, kde běží OpenBot, a zkuste to znovu.",
  "error.provider.kimiVersionUnreadable": "Verzi Kimi CLI nelze přečíst.",
  "error.provider.kimiSignIn": "Pro používání Kimi se přihlaste pomocí Kimi Code.",
  "error.provider.kimiAccessDenied":
    "Kimi odmítl přístup (HTTP 403). Zkontrolujte, zda váš tarif zahrnuje Kimi Code a vybraný model.",
  "error.provider.kimiRejectedRequest":
    "Kimi odmítl požadavek (HTTP {status}). Než to zkusíte znovu, zkontrolujte model, soubory a připojené aplikace.",
  "error.provider.devinSignIn": "Pro používání Devin se přihlaste pomocí Devin.",
  "error.provider.copilotSignIn":
    "Pro používání GitHub Copilot se přihlaste přes GitHub nebo nastavte COPILOT_GITHUB_TOKEN.",
  "error.provider.mistralSignIn": "Pro používání Mistral se přihlaste pomocí Mistral nebo nastavte MISTRAL_API_KEY.",
  "error.provider.hermesMissing": "Hermes Agent není nainstalovaný. Nainstalujte ho a zkuste to znovu.",
  "error.provider.hermesNotStarted": "Hermes Agent se nepodařilo spustit. Spusťte `hermes --version` v terminálu.",
  "error.provider.hermesOutdated":
    "Hermes Agent {version} se nemůže na Windows připojit k OpenBot. Spusťte v terminálu `hermes update` pro aktualizaci na verzi 0.23.6 nebo novější a pak restartujte OpenBot.",
  "error.provider.hermesVersionUnreadable": "Verzi Hermes Agent nelze přečíst.",
  "error.provider.hermesSignIn":
    "Pro používání Hermes se přihlaste přes Nous Portal, nebo spusťte `hermes setup` v terminálu.",
  "error.provider.hermesImageRejected":
    "Model nemohl použít obrázek v tomto chatu. Pošlete menší obrázek, nebo použijte jiný soubor.",
  "error.provider.hermesRequestInvalid":
    "Model odmítl formát požadavku Hermes. Začněte nový chat nebo vyberte jiný model.",
  "error.provider.hermesTurnFailed":
    "Hermes nemohl tento krok dokončit. Pokud jeho odpověď výše uvádí důvod, postupujte podle ní. Jinak odešlete zprávu znovu, nebo vyberte pro tohoto agenta jiný model.",
  "error.provider.hermesProviderFailed":
    "Hermes nemohl tento krok dokončit, protože jeho poskytovatel modelů vrátil chybu. Postupujte podle zprávy poskytovatele níže, nebo vyberte pro tohoto agenta jiný model a odešlete zprávu znovu.\n{detail}",
  "error.provider.hermesRefused":
    "Hermes tuto zprávu odmítl před spuštěním. Odešlete ji znovu. Pokud Hermes odmítá každou zprávu, restartujte OpenBot na počítači, kde tento agent běží.",
  "error.provider.hermesConnectionLost":
    "Hermes během této zprávy ztratil připojení, takže neví, zda byla práce dokončena. Než zprávu odešlete znovu, zkontrolujte, co agent udělal.",
  "error.provider.hermesModelSwitchFailed":
    "Hermes nemohl přepnout na tento model. Zkontrolujte názvy modelu a poskytovatele ve své zprávě, nebo vyberte model pro tohoto agenta v nabídce modelů.",
  "error.provider.hermesBackgroundTaskOff":
    "Hermes se nemůže spustit, protože jeho úloha na pozadí je ve Windows vypnutá. Otevřete Plánovač úloh, klikněte pravým tlačítkem na úlohu Hermes a zvolte Povolit. Poté restartujte OpenBot.",
  "error.provider.hermesBackgroundServiceUnavailable":
    "Hermes nemůže spustit svou službu na pozadí, takže agenti Hermes nyní nemohou pracovat. Vaši ostatní agenti nadále fungují. Zkontrolujte instalaci Hermes na počítači, kde běží, a pak restartujte OpenBot.",
  "error.provider.copilotThinkingRejected":
    "GitHub Copilot nemohl tento model použít: model nepřijal své nastavení uvažování. Vyberte pro tohoto agenta jiný model a odešlete zprávu znovu.",
  "error.provider.copilotAnswerIncomplete":
    "Model se zastavil před dokončením odpovědi. Odešlete zprávu znovu, nebo vyberte pro tohoto agenta jiný model.",
  "error.provider.usageLimitReached": "Účet dosáhl svého limitu využití.",
  "error.provider.claudeContextFull":
    "Tento chat byl pro Claude příliš dlouhý. OpenBot spustil novou relaci Claude Code s historií chatu. Zkuste to znovu.",
  "error.provider.claudeCompactionStopped":
    "Claude tento chat opakovaně komprimoval, ale zůstal příliš zaplněný. Vaše příští zpráva zde spustí novou relaci Claude. Agent může zapomenout podrobnosti, proto zopakujte, co je důležité. Pokud se to opakuje a model to umožňuje, zvolte větší hodnotu u „Komprimovat chaty při“ v Nastavení serveru → Poskytovatelé.",
  "error.provider.codexContextFull":
    "Tento chat byl pro {provider} příliš dlouhý. OpenBot spustil novou relaci {provider} s nedávnou historií chatu. Odešlete zprávu znovu. Pokud se tato zpráva vrátí, otevřete nastavení agenta a začněte nový chat.",
  "error.provider.codexContextRestarted":
    "Tento chat byl pro {provider} příliš dlouhý. OpenBot spustil novou relaci {provider} s nedávnou historií chatu a odeslal vaši zprávu znovu.",
  "error.provider.codexCompactionRefused":
    "Poskytovatel {provider} odmítl tento chat zkomprimovat. OpenBot spustil novou relaci {provider} s nedávnou historií chatu. Agent může zapomenout starší podrobnosti. Odešlete zprávu znovu. Pokud se tato zpráva vrátí, začněte nový chat.",
  "error.provider.codexCompactionRestarted":
    "Poskytovatel {provider} odmítl tento chat zkomprimovat. OpenBot spustil novou relaci {provider} s nedávnou historií chatu a odeslal vaši zprávu znovu. Agent může zapomenout starší podrobnosti.",
  "error.provider.claudeApiKeyNoCredit":
    "Zůstatek kreditu API klíče Anthropic je příliš nízký. Tarif Claude nepokrývá požadavky přes API klíč. Přidejte kredit v Anthropic Console, nebo se v Nastavení přihlaste k Claude a v nabídce modelů agenta vyberte účet Claude.",
  "error.provider.claudeAccountNoCredit":
    "Zůstatek kreditu vašeho účtu Claude je příliš nízký. Některé požadavky, například rychlý režim, spotřebovávají kredity využití i tehdy, když vašemu tarifu Claude zbývá volná kapacita. Přidejte kredity využití na svůj účet Claude, nebo vyberte jiný model v nabídce modelů agenta.",
  "error.provider.claudeSpendLimitReached":
    "Vaše organizace Claude nastavila pro váš účet Claude limit útraty a vy jste ho dosáhli. Požádejte správce své organizace Claude o jeho zvýšení. Chcete-li pokračovat hned, vyberte v nabídce modelů agenta model od jiného poskytovatele nebo z jiného účtu Claude.",
  "error.provider.claudeEnvTokenRefused":
    "Claude odmítl přihlašovací token v CLAUDE_CODE_OAUTH_TOKEN. Opětovné přihlášení ho nenahradí. Odeberte nebo nahraďte tuto proměnnou v prostředí nebo v nastavení Claude Code počítače, na kterém běží OpenBot, a potom restartujte OpenBot.",
  "error.provider.claudeEnvTokenRefusedSetting":
    "Claude odmítl přihlašovací token v CLAUDE_CODE_OAUTH_TOKEN v části Prostředí nastavení Claude. Opětovné přihlášení ho nenahradí. Odeberte nebo nahraďte tam tuto proměnnou a odešlete zprávu znovu.",
  "error.provider.codexWorkspaceNoCredit":
    "Vašemu pracovnímu prostoru ChatGPT došly kredity. Jde o kredity ChatGPT, nikoli kredity OpenBot. Přidejte kredity do pracovního prostoru ve svém účtu ChatGPT, nebo vyberte jiný model v nabídce modelů agenta.",
  "error.provider.codexWorkspaceMemberNoCredit":
    "Vašemu pracovnímu prostoru ChatGPT došly kredity. Jde o kredity ChatGPT, nikoli kredity OpenBot. Požádejte vlastníka pracovního prostoru ChatGPT o přidání kreditů, nebo vyberte jiný model v nabídce modelů agenta.",
  "error.provider.claudeExternalApiKeyRefused":
    "Claude Code používá místo vašeho tarifu Claude neplatný API klíč Anthropic. Odeberte klíč z nastavení Claude Code nebo z proměnných prostředí a potom restartujte OpenBot.",
  "error.provider.claudeCustomEndpointBilling":
    "Claude Code posílá požadavky na {host}, nikoli do Anthropic: tuto adresu API nastavuje konfigurace Claude Code nebo proměnné prostředí. Hostitel {host} požadavek odmítl kvůli zůstatku účtu, nikoli kvůli vašemu tarifu Claude. Přidejte prostředky na svůj účet u {host}, nebo vyberte jiný model v nabídce modelů agenta.\n{detail}",
  "error.provider.claudeCustomEndpointAccountBilling":
    "Účet Claude tohoto agenta používá {host}, který požadavek odmítl kvůli zůstatku. Přidejte tam prostředky, nebo v nabídce modelů vyberte jiný účet Claude. Účty přidáte v Poskytovatelé > Claude.\n{detail}",
  "error.provider.claudeServiceBlocked":
    "Služba Claude tento požadavek zablokovala. Obvykle jde o krátkodobý problém na straně Claude, nikoli problém s vaším účtem. Odešlete zprávu znovu za několik minut.",
  "error.provider.foreignReasoning":
    "Poskytovatel {provider} nepřijal dřívější uvažování v tomto chatu, protože pocházelo z jiného účtu nebo API klíče. OpenBot spustil novou relaci {provider} s historií chatu. Zkuste to znovu.",
  "error.provider.pinnedReasoning":
    "Poskytovatel {provider} nemohl odeslat tento chat poskytovateli modelů, kterého vaše nastavení {provider} povoluje, protože dřívější uvažování v tomto chatu dokáže přečíst jen poskytovatel, který ho vytvořil. Odešlete zprávu znovu pro spuštění nové relace {provider} s historií chatu.",
  "error.provider.blankHistoryText":
    "Model tento chat nepřijal, protože jeho uložená historie obsahuje prázdnou zprávu. OpenBot spustil novou relaci {provider} s historií chatu. Zkuste to znovu.",
  "error.provider.duplicateToolResult":
    "Model tento chat nepřijal, protože jeho uložená historie obsahuje dva výsledky pro jedno volání nástroje. OpenBot spustil novou relaci {provider} s historií chatu. Zkuste to znovu.",
  "error.provider.incompleteToolCall":
    "Model tento chat nepřijal, protože volání nástroje v jeho uložené historii není úplné. OpenBot spustil novou relaci {provider} s historií chatu. Zkuste to znovu.",
  "error.provider.codexHistoryItemMissing":
    "Codex nemohl v tomto chatu pokračovat, protože v jeho uložené historii chybí položka. OpenBot spustil novou relaci Codex s historií chatu. Zkuste to znovu.",
  "error.provider.codexHistoryStepIncomplete":
    "Codex nemohl v tomto chatu pokračovat, protože krok v jeho uložené historii není úplný. Vaše příští zpráva půjde do nové relace Codex s historií chatu. Zkuste to znovu.",
  "error.provider.codexRequestRefused":
    "Poskytovatel {provider} odmítl požadavek pro tento chat bez udání příčiny. Může se to stát v dlouhém chatu s mnoha obrázky. OpenBot spustil novou relaci {provider} s historií chatu. Zkuste to znovu.",
  "error.provider.codexSafetyBlockedAdvice":
    "Poskytovatel {provider} tuto zprávu zablokoval kvůli svým bezpečnostním pravidlům: {reason} Odešlete požadavek znovu jinými slovy. Pokud {provider} dál blokuje vaše zprávy, začněte nový chat.",
  "error.provider.codexSafetyBlockedThreadAdvice":
    "Poskytovatel {provider} tuto zprávu zablokoval kvůli svým bezpečnostním pravidlům: {reason} Odešlete požadavek znovu jinými slovy. Pokud {provider} dál blokuje vaše zprávy, použijte hlavní chat nebo nové vedlejší vlákno.",
  "error.provider.codexSafetyBlockedChannelAdvice":
    "Poskytovatel {provider} tuto zprávu zablokoval kvůli svým bezpečnostním pravidlům: {reason} Odešlete požadavek znovu jinými slovy. Pokud {provider} dál blokuje vaše zprávy, začněte novou konverzaci v nastavení kanálu.",
  "error.provider.codexSafetyBlockedLinkedChatAdvice":
    "Poskytovatel {provider} tuto zprávu zablokoval kvůli svým bezpečnostním pravidlům: {reason} Odešlete požadavek znovu jinými slovy. Pokud {provider} dál blokuje vaše zprávy, vyberte pro agenta jiného poskytovatele.",
  "error.provider.codexSafetyBlocked":
    "Poskytovatel {provider} tuto zprávu zablokoval kvůli svým bezpečnostním pravidlům: {reason} Agent nyní tuto zprávu nevidí, takže nezablokuje vaše další zprávy. Odešlete požadavek znovu jinými slovy.",
  "error.provider.codexSafetyBlockedKept":
    "Poskytovatel {provider} tuto zprávu zablokoval kvůli svým bezpečnostním pravidlům: {reason} Pokud {provider} zablokuje i vaše další zprávy, začněte nový chat.",
  "error.provider.codexChatStopped":
    "Poskytovatel {provider} tento chat preventivně zastavil: {reason} Jiná slova ani jiný model nemusí pomoci. Chcete-li pokračovat se stejným agentem, začněte nový chat.",
  "error.provider.codexConversationStopped":
    "Poskytovatel {provider} tuto konverzaci preventivně zastavil: {reason} Jiná slova ani jiný model nemusí pomoci. Chcete-li pokračovat, použijte nové vedlejší vlákno nebo začněte novou konverzaci v nastavení kanálu.",
  "error.provider.codexLinkedChatStopped":
    "Poskytovatel {provider} tento propojený chat preventivně zastavil: {reason} Jiná slova ani jiný model nemusí pomoci. Chcete-li zde pokračovat, vyberte pro agenta jiného poskytovatele.",
  "error.provider.claudeSafetyBlocked":
    "Poskytovatel {provider} tuto zprávu zablokoval kvůli svým bezpečnostním pravidlům. Agent nyní tuto zprávu nevidí, takže nezablokuje vaše další zprávy. Odešlete požadavek znovu jinými slovy.",
  "error.provider.claudeSafetyBlockedKept":
    "Poskytovatel {provider} tuto zprávu zablokoval kvůli svým bezpečnostním pravidlům. Pokud {provider} zablokuje i vaše další zprávy, začněte nový chat.",
  "error.provider.claudeSafetyBlockedDroppedAdvice":
    "Poskytovatel {provider} tuto zprávu zablokoval kvůli svým bezpečnostním pravidlům. Agent už tuto zprávu nevidí. Odešlete požadavek znovu jinými slovy. Pokud {provider} zablokuje i vaše další zprávy, začněte nový chat.",
  "error.provider.claudeSafetyBlockedKeptAdvice":
    "Poskytovatel {provider} tuto zprávu zablokoval kvůli svým bezpečnostním pravidlům. Odešlete požadavek znovu jinými slovy. Pokud {provider} zablokuje i vaše další zprávy, začněte nový chat.",
  "error.provider.claudeSafetyBlockedThreadAdvice":
    "Poskytovatel {provider} tuto zprávu zablokoval kvůli svým bezpečnostním pravidlům. Odešlete požadavek znovu jinými slovy. Pokud {provider} zablokuje i vaše další zprávy, použijte nové vedlejší vlákno nebo začněte novou konverzaci v nastavení kanálu.",
  "error.provider.claudeSafetyBlockedLinkedChatAdvice":
    "Poskytovatel {provider} tuto zprávu zablokoval kvůli svým bezpečnostním pravidlům. Odešlete požadavek znovu jinými slovy. Pokud {provider} zablokuje i vaše další zprávy, vyberte pro agenta jiného poskytovatele.",
  "error.provider.codexAudioRefused":
    "Tento model neumí poslouchat zvuk, takže zvuk v tomto chatu nepřijal. OpenBot spustil novou relaci Codex s historií chatu. Chcete-li pokračovat, odešlete požadavek znovu a požádejte agenta, aby pracoval bez zvuku. Pro kontrolu zvuku vyberte v nabídce modelů agenta model, který umí poslouchat zvuk.",
  "error.provider.codexAudioUnreadable":
    "Model nemohl přečíst zvuk v tomto chatu. OpenBot spustil novou relaci Codex s historií chatu. Zkuste to znovu. Pokud jste poslali zvukový soubor, pošlete jiný.",
  "error.provider.codexAccountSettingsUnreadable":
    "Codex nemohl načíst nastavení vašeho účtu ChatGPT, takže se agent zastavil. Zkuste to znovu. Pokud se zastaví znovu, zvolte pro ChatGPT možnost Znovu připojit v Nastavení serveru → Poskytovatelé.",
  "error.provider.imageTooSmall":
    "Model nepřijal obrázek v tomto chatu, protože je příliš malý. OpenBot spustil novou relaci {provider} s historií chatu. Zkuste to znovu.",
  "error.provider.imageTooLarge":
    "Model nepřijal obrázek v tomto chatu, protože je příliš velký. OpenBot spustil novou relaci {provider} s historií chatu. Zkuste to znovu.",
  "error.provider.imageCountLimit":
    "Model tento chat nepřijal, protože obsahuje příliš mnoho obrázků. OpenBot spustil novou relaci {provider} s historií chatu. Zkuste to znovu.",
  "error.provider.imageCountLimitRepeated":
    "Model tento chat znovu nepřijal: obsahuje příliš mnoho obrázků. Jeden úkol otevírá více obrázků, než tento model přijímá, takže nová relace nepomůže. Zvolte Nový chat a požádejte agenta, aby v každém kroku otevíral méně obrázků, nebo vyberte model, který přijímá více obrázků.",
  "error.provider.imageUnreadable":
    "Model nemohl přečíst obrázek v tomto chatu. OpenBot spustil novou relaci {provider} s historií chatu. Zkuste to znovu. Pokud jste poslali obrázek, pošlete jiný.",
  "error.provider.mediaUnreadable":
    "Model nemohl přečíst soubor v tomto chatu. OpenBot spustil novou relaci {provider} s historií chatu. Zkuste to znovu. Pokud jste poslali obrázek nebo soubor, pošlete jiný. Pokud chyba přetrvává, vyberte jiný model.",
  "error.provider.requestTooLarge":
    "Tento chat je příliš velký na to, aby šel odeslat modelu. Často to způsobují obrázky v chatu. OpenBot spustil novou relaci {provider} s historií chatu. Zkuste to znovu.",
  "error.provider.opencodeSessionRejected":
    "OpenCode požadavek odmítlo bez udání příčiny. Může k tomu dojít v dlouhém chatu nebo po změně modelu. OpenBot spustil novou relaci OpenCode s historií chatu. Zkuste to znovu. Pokud chyba přetrvává, vyberte jiný model nebo nižší úsilí.",
  "error.provider.opencodeRequestRefused":
    "Poskytovatel modelů tento chat odmítl. OpenBot spustil novou relaci OpenCode s historií chatu. Pokud se tato chyba zobrazí znovu, odešlete zprávu v novém vlákně nebo vyberte jiný model.\n{detail}",
  "error.provider.opencodeInputRefused":
    "Model odmítl obsah tohoto chatu bez udání příčiny. Příčinou může být soubor v chatu, například PDF nebo obrázek. OpenBot spustil novou relaci OpenCode s historií chatu. Odešlete zprávu znovu bez souboru, nebo vyberte jiný model.",
  "error.provider.opencodeImageRequestCancelled":
    "Poskytovatel modelů zastavil požadavek s vaším obrázkem bez udání příčiny. OpenBot pokračuje v tomto chatu bez obrázku. Odešlete zprávu znovu bez obrázku, nebo vyberte model, který umí číst obrázky.",
  "error.provider.opencodeCompactionFailed":
    "Model nemohl tento dlouhý chat shrnout, aby uvolnil místo ve svém kontextovém okně. OpenBot spustil novou relaci OpenCode s historií chatu. Zkuste to znovu. Pokud chyba přetrvává, vyberte výkonnější model.",
  "error.provider.museMcpStartupFault":
    "Muse Code nemohl spustit MCP server a v této relaci MCP zablokoval. OpenBot spustil novou relaci Muse Code s historií chatu. Zkuste to znovu. Pokud chyba přetrvává, vypněte u tohoto agenta Ovládání počítače nebo selhávající MCP server.",
  "error.provider.claudeSessionMissing":
    "Claude Code nemohl najít uloženou relaci tohoto chatu. OpenBot spustil novou relaci Claude Code s historií chatu. Zkuste to znovu.",
  "error.provider.claudeMcpHistoryRefused":
    "Model nemohl přečíst dřívější volání nástroje v tomto chatu. OpenBot spustil novou relaci Claude Code s historií chatu. Zkuste to znovu. Pokud chyba přetrvává, vyberte jiný model.",
  "error.provider.opencodeSessionMissing":
    "OpenCode nemohlo najít uloženou relaci tohoto chatu. OpenBot spustil novou relaci OpenCode s historií chatu. Zkuste to znovu.",
  "error.provider.sessionTurnLimit":
    "Služba modelu povoluje jen omezený počet tahů v jedné relaci a tento chat ho dosáhl. OpenBot spustil novou relaci {provider} s historií chatu. Zkuste to znovu.",
  "error.provider.grokSignIn": "Pro používání Grok spusťte `grok login` nebo nastavte XAI_API_KEY.",
  "error.provider.acpSignInNoStart":
    "Poskytovatel se nespustil, takže přihlášení nemohlo začít. Zkuste to znovu, nebo restartujte OpenBot.",
  "error.provider.acpSignInTimedOut": "Časový limit přihlášení vypršel.",
  "error.provider.acpSignInStopped": "Přihlášení se zastavilo před dokončením.",
  "error.provider.geminiNoBrowserUseCode":
    "Tento počítač nemá prohlížeč pro přihlášení přes Google. Zvolte Přihlásit se pomocí kódu, otevřete odkaz na libovolném zařízení a poté vložte kód.",
  "error.provider.geminiOtherDeviceUseCode":
    "Gemini může zobrazit svou přihlašovací stránku jen na počítači, kde běží. Zvolte Přihlásit se pomocí kódu, otevřete odkaz na libovolném zařízení a poté vložte kód.",
  "error.provider.geminiOtherDeviceAccount":
    "Gemini může zobrazit svou přihlašovací stránku jen na počítači, kde běží. Zvolte Přidat účet pomocí kódu, otevřete odkaz na libovolném zařízení a poté vložte kód.",
  "error.provider.geminiBrowserUnavailable":
    "Gemini nemohl otevřít přihlašovací stránku. Nainstalujte prohlížeč a xdg-utils a připojte se z desktopové relace na tomto hostiteli. Server bez grafického prostředí toto přihlášení nemůže dokončit.",
  "error.provider.geminiBrowserOpenFailed":
    "Gemini nemohl otevřít přihlašovací stránku ve vašem prohlížeči. Zkontrolujte výchozí prohlížeč a připojte se znovu.",
  "error.provider.acpSignInFailed": "Přihlášení nebylo dokončeno.",
  "error.provider.acpSignInFailedReason": "Přihlášení nebylo dokončeno: {reason}",
  "error.provider.acpSignInNetwork":
    "Přihlášení se nemohlo spojit se serverem poskytovatele. Zkontrolujte síťové připojení a nastavení DNS počítače, na kterém běží OpenBot, a zkuste to znovu.",
  "error.provider.cursorBrowserOpenFailed":
    "Cursor nemohl otevřít přihlašovací stránku ve vašem prohlížeči. Zvolte Přihlásit se pomocí kódu pro otevření stránky z OpenBot, nebo se připojte pomocí API klíče Cursor.",
  "error.provider.cursorSignInUnfinished":
    "Přihlášení do Cursor nebylo dokončeno. Zkuste to znovu. Pokud selže znovu, ujistěte se, že Cursor na tomto počítači neblokuje VPN ani antivirus.",
  "error.provider.acpSignOutFailed": "Odhlášení nebylo dokončeno.",
  "error.provider.acpSignOutFailedReason": "Odhlášení nebylo dokončeno: {reason}",
  "error.provider.acpSignInMethodMissing":
    "Tento poskytovatel toto přihlášení na tomto počítači nenabízí. Aktualizujte poskytovatele a zkuste to znovu.",
  "error.provider.httpsSignInLinkOnly": "V prohlížeči lze otevírat pouze přihlašovací odkazy HTTPS.",
  "error.provider.geminiKeyRefused":
    "Gemini odmítl uložený API klíč. Nahraďte nebo odeberte klíč v Nastavení a připojte se znovu.",
  "error.provider.geminiKeyRateLimited":
    "Gemini odmítl požadavek, protože váš uložený Gemini API klíč dosáhl limitu četnosti nebo své kvóty. Klíč se používá místo vašeho tarifu Google. Počkejte několik minut nebo vyberte jiný model a zkuste to znovu. Chcete-li používat svůj tarif Google, odeberte klíč v Nastavení.\n{detail}",
  "error.provider.geminiKeyCreditsDepleted":
    "Vašemu uloženému Gemini API klíči došly kredity. Klíč se používá místo vašeho tarifu Google. Přidejte ke klíči kredity v AI Studio, nebo klíč v Nastavení odeberte a použijte svůj tarif Google.\n{detail}",
  "error.provider.geminiKeyQuotaZero":
    "Váš uložený Gemini API klíč nemá pro tento model žádnou kvótu. Klíč se používá místo vašeho tarifu Google. Vyberte jiný model, nebo klíč v Nastavení odeberte a použijte svůj tarif Google.\n{detail}",
  "error.provider.geminiAccountSettingsUnreadable":
    "Gemini nemůže otevřít soubor s nastavením tohoto účtu, takže se nemůže přihlásit. Odeberte tento účet a přidejte ho znovu.",
  "error.provider.geminiSettingsUnreadable":
    "Gemini nemůže otevřít svůj soubor s nastavením na tomto počítači, takže se nemůže přihlásit. Ukončete ostatní aplikace, které Gemini používají, a poté ukončete a znovu otevřete OpenBot.",
  "error.provider.geminiAccountDisabled":
    "Google tomuto účtu Google zakázal přístup k Gemini. Blokace je na účtu, nikoli na vaší zprávě. Vyberte model od jiného poskytovatele, nebo požádejte Google o opětovné povolení účtu: {link}",
  "error.provider.geminiVerificationRequired":
    "Google musí váš účet ověřit, než bude moci Gemini odpovídat. Ověřte svůj účet Google v prohlížeči a odešlete zprávu znovu.",
  "error.provider.geminiSignInVerifyAccount":
    "Google musí tento účet Google ověřit, než ho bude moci Gemini používat. Na první kartě Antigravity ve vašem prohlížeči klikněte na Ověřit a dokončete kroky Google. Pak to zkuste znovu.",
  "error.provider.geminiSignInAccountRefused":
    "Google tomuto účtu Google nepovoluje používat Gemini. Důvod ukazuje první karta Antigravity ve vašem prohlížeči. Opravte problém na dané stránce, nebo použijte jiný účet Google. Pak to zkuste znovu.",
  "error.provider.geminiSignInCheckUnreachable":
    "Gemini se nemohl spojit s Google pro ověření přihlášení. Zkontrolujte síťové připojení počítače, na kterém běží OpenBot, a případně jeho VPN nebo proxy. Pak to zkuste znovu.",
  "error.provider.geminiSignInGoogleUnreachable":
    "Google přihlášení přijal, ale Gemini se s Google poté nemohl spojit. Zkontrolujte síťové připojení počítače, na kterém běží OpenBot, a případně jeho proxy. Pak to zkuste znovu.",
  "error.provider.geminiSignInSetupFailed":
    "Google přihlášení přijal, ale nemohl pro tento účet nastavit Gemini. Zkuste to později.",
  "error.provider.keyProviderRefused":
    "Poskytovatel {provider} odmítl uložený API klíč. Nahraďte nebo odeberte klíč v Nastavení a zkuste to znovu.",
  "error.provider.keyProviderNoBalance":
    "Účet {provider} patřící k uloženému API klíči nemá žádný zůstatek. Přidejte na účet kredit a zkuste to znovu.",
  "error.provider.keyProviderLowCredit":
    "Účet {provider} patřící k uloženému API klíči nemá dostatek kreditu pro odpověď z tohoto modelu. Přidejte na účet kredit, nebo vyberte jiný model a zkuste to znovu.",
  "error.provider.modelServiceFailure":
    "Služba {provider} je zaneprázdněná nebo má chybu. Zkuste to znovu za několik minut, nebo vyberte jiný model.",
  "error.provider.modelServiceRefused":
    "Služba modelu požadavek odmítla. Vyberte jiný model, nebo u služby zkontrolujte svůj přístup k tomuto modelu.",
  "error.provider.modelServiceRefusedReason":
    "Služba modelu požadavek odmítla: {reason}. Vyberte jiný model, nebo u služby zkontrolujte svůj přístup k tomuto modelu.",
  "error.provider.openrouterGuardrailBlocked":
    "Ochrana proti prompt injection na OpenRouter tento požadavek zablokovala. Váš klíč funguje. Na openrouter.ai nastavte Prompt injection detection na Flag nebo Off. Tento chat nebo vlákno zablokovaný text uchovává. Pokud toto nastavení nemůžete změnit, pokračujte v novém.",
  "error.provider.openrouterGuardrailBlockedPatterns":
    "Ochrana proti prompt injection na OpenRouter tento požadavek zablokovala. Váš klíč funguje. Na openrouter.ai nastavte Prompt injection detection na Flag nebo Off. Tento chat nebo vlákno zablokovaný text uchovává. Pokud toto nastavení nemůžete změnit, pokračujte v novém.\nVzory: {patterns}",
  "error.provider.messageTooLarge": "OpenBot zastavil {provider}, protože poslal zprávu větší než {limit} MB.",
  "error.provider.customAgentIdInvalid":
    "ID agenta musí obsahovat pouze malá písmena, číslice nebo `-` a nemůže být ID vestavěného poskytovatele.",
  "error.provider.customAgentEnvInvalid":
    "Název proměnné musí obsahovat písmena, číslice nebo `_` a nesmí začínat číslicí. Každý název použijte jednou, nejvýše 16 názvů.",
  "error.provider.customAgentUsagePromptInvalid": "Příkaz využití musí mít jeden řádek a nejvýše 256 znaků.",
  "error.provider.customAgentCommandInvalid":
    "Příkaz musí být úplná cesta, cesta začínající ~/ nebo název příkazu bez mezer.",
  "error.provider.customAgentArgsInvalid": "Argument nesmí obsahovat zalomení řádku. Použijte nejvýše 32 argumentů.",
  "error.provider.customAgentWindowsScript":
    "Příkaz .cmd nebo .bat může mít v argumentech pouze písmena, číslice a znaky - _ . , : = @ + / \\.",
  "error.provider.customAgentNotFound": "OpenBot nemůže najít {command}. Zadejte úplnou cestu k příkazu.",
  "error.provider.customAgentProgramMissing":
    "OpenBot nemůže najít program agenta {agent}. V Nastavení serveru → Poskytovatelé ho znovu nainstalujte z registru ACP, nebo změňte jeho příkaz v části Vlastní agenti.",
  "error.provider.customAgentCheckTimedOut": "Agent neodpověděl do 20 sekund.",
  "error.provider.customAgentCheckStopped": "Agent se zastavil dříve, než odpověděl.",
  "error.provider.customAgentProtocolVersion": "Agent používá ACP verze {version}. OpenBot používá verzi 1.",
  "error.provider.customAgentCheckFailed": "Agent neodpověděl jako ACP agent.",
  "error.provider.customAgentRequestRefused":
    "Agent {agent} nepřijal požadavek na relaci od OpenBot. Aktualizujte {agent}, nebo změňte jeho příkaz v části Vlastní agenti.",
  "error.provider.customAgentRemoveBusy":
    "Před odebráním tohoto vlastního agenta počkejte na dokončení aktivního kroku a fronty.",
  "error.provider.customAgentNone": "Není uložen žádný vlastní agent.",
  "error.provider.customAgentsUnavailable":
    "Tento server nemůže měnit své vlastní agenty. Aktualizujte na něm OpenBot.",
  "error.provider.customAgentMissing": "Tento vlastní agent nyní není uložen. Vyberte jiný model.",
  "error.provider.customAgentSignIn": "Přihlaste se vlastním příkazem agenta a zkuste to znovu.",
  "error.provider.customAgentsReadOnly":
    "Uložené vlastní agenty zapsala novější verze OpenBot, nebo soubor nelze přečíst. Chcete-li je změnit, aktualizujte OpenBot.",
  "error.provider.customAgentNoSecureStorage":
    "Tento počítač nemá zabezpečené úložiště, takže hodnoty proměnných prostředí nelze uložit. Odeberte je a zkuste to znovu.",
  "error.provider.customAgentNotSaved": "Tento vlastní agent není uložen. Obnovte seznam a zkuste to znovu.",
  "error.provider.customAgentWorkspaceOnly": "{reason}. Režim Pouze pracovní prostor to blokuje. Zkuste Plný přístup.",
  "error.provider.qoderSessionFolder":
    "Režim Pouze pracovní prostor zablokoval Qoderu uložení jeho relace. V Nastavení agenta > Složky > Přidat složku… vyberte nebo zadejte pouze „~/{home}/projects/{folder}“. Plný přístup zkoušejte jen tehdy, pokud Qoderu důvěřujete.",
  "error.provider.qoderSessionBlocked":
    "Režim Pouze pracovní prostor zablokoval Qoderu uložení jeho relace. V Nastavení agenta > Složky > Přidat složku… vyberte nebo zadejte pouze složku tohoto projektu v „~/{home}/projects“. Plný přístup zkoušejte jen tehdy, pokud Qoderu důvěřujete.",
  "error.provider.customAgentModelsNotListed": "Agent {agent} neuvedl své modely. {reason}",
  "error.provider.customAgentTooMany": "Můžete uložit nejvýše {count} vlastních agentů.",
  "error.provider.customAgentEnvValueMissing": "Zadejte hodnotu pro {name}.",
  "error.provider.off": "Poskytovatel {provider} je v OpenBot vypnutý. Nejprve ho zapněte v nastavení poskytovatelů.",
  "error.provider.inUse": "Některý agent používá {provider}. Před vypnutím tohoto poskytovatele změňte jeho model.",
  "error.provider.useBusy": "Počkejte na dokončení kontroly nebo přihlášení poskytovatele a zkuste to znovu.",
  "error.provider.useSettingsReadOnly":
    "Uložené nastavení poskytovatelů nelze přečíst. Před jeho změnou aktualizujte OpenBot.",
  "error.provider.useChangeFailed": "OpenBot nemohl změnit nastavení poskytovatele.",
  "error.provider.accountsUnsupported": "Poskytovatel {provider} může mít jen jeden účet.",
  "error.provider.accountPoolUnsupported":
    "Poskytovatel {provider} nemůže sdílet agenty mezi účty. Vyberte účet pro každého agenta.",
  "error.provider.accountNeedsConnection": "Před přidáním dalšího účtu připojte {provider}.",
  "error.provider.usageResetUnsupported": "Poskytovatel {provider} neumí resetovat limity využití.",
  "error.provider.signOutUnsupported": "OpenBot nemůže odpojit přihlášení k {provider}.",
  "error.provider.usageResetNotConnected": "Před resetováním využití se k tomuto účtu {provider} znovu přihlaste.",
  "error.provider.accountLimit": "Poskytovatel {provider} může mít nejvýše {limit} účtů.",
  "error.provider.accountNotFound": "Tento účet {provider} není na tomto počítači. Obnovte a zkuste to znovu.",
  "error.provider.accountAlreadyAdded": "Tento účet {provider} je už připojen.",
  "error.provider.accountAlreadyAddedFromBrowser":
    "Google přihlásil účet {provider}, který je už připojený. Google používá účet přihlášený ve vašem webovém prohlížeči. Chcete-li přidat jiný účet, zvolte Přidat účet pomocí kódu a na stránce Google vyberte požadovaný účet.",
  "error.provider.accountNeedsSignIn":
    "Tento účet {provider} je už v seznamu ({account}), ale vyžaduje nové přihlášení. Zvolte u něj Znovu se přihlásit v Nastavení serveru → Poskytovatelé.",
  "error.provider.accountNeedsSignInFromBrowser":
    "Google přihlásil účet {provider}, který je už v seznamu ({account}), ale vyžaduje nové přihlášení. Zvolte u něj Znovu se přihlásit. Chcete-li přidat jiný účet, zvolte Přidat účet pomocí kódu a na stránce Google vyberte požadovaný účet.",
  "error.provider.claudeAccountAlreadyAdded":
    "Tento účet Claude je už připojen. Chcete-li přidat jiný účet Claude, odhlaste se na webu Claude v prohlížeči a pak účet přidejte znovu.",
  "error.provider.codexWorkspaceAlreadyAdded":
    "Pracovní prostor {provider} „{workspace}“ je už připojen. Chcete-li přidat jiný pracovní prostor, klikněte znovu na Přidat účet a na přihlašovací stránce vyberte jiný pracovní prostor. Pokud se stránka na pracovní prostor neptá, odhlaste se nejprve na chatgpt.com v prohlížeči.",
  "error.provider.codexAccountAlreadyAdded":
    "Tento účet {provider} je už připojen. Chcete-li přidat jiný pracovní prostor, klikněte znovu na Přidat účet a na přihlašovací stránce vyberte jiný pracovní prostor. Pokud se stránka na pracovní prostor neptá, odhlaste se nejprve na chatgpt.com v prohlížeči.",
  "error.provider.accountDefault": "První účet {provider} nelze odebrat.",
  "error.provider.accountUsesKey":
    "Tento účet {provider} používá uložený API klíč a nemá přihlášení. Klíč změníte v Nastavení serveru → Poskytovatelé.",
  "error.provider.accountNeedsKey":
    "Další účet {provider} po prvním používá API klíč. Aktualizujte OpenBot na tomto zařízení a zkuste to znovu.",
  "error.provider.accountKeyRefused":
    "Poskytovatel {provider} tento API klíč nepřijal. Zkontrolujte klíč a zkuste to znovu.",
  "error.provider.accountKeyUnreachable":
    "OpenBot se nemohl spojit s {provider} pro ověření API klíče. Zkontrolujte připojení k internetu a zkuste to znovu.",
  "error.provider.accountKeySignedOut":
    "Poskytovatel {provider} už nepřijímá API klíč tohoto účtu. Zadejte účtu nový klíč.",
  "error.provider.accountInUse": "Agent na tomto účtu právě pracuje. Zkuste to znovu, až agent skončí.",
  "error.provider.accountsReadOnly":
    "Uložené účty poskytovatelů nelze přečíst. Před jejich změnou aktualizujte OpenBot.",
  "error.provider.accountSignedOut": "Tento účet {provider} je odhlášený. Přihlaste se znovu.",
  "error.provider.poolSignedOut": "Účet 1 poskytovatele {provider} je odhlášený. {reason}",
  "error.provider.poolSignedOutNamed": "Účet {provider} „{account}“ je odhlášený. {reason}",
  "error.provider.poolLeftOut":
    "Všechny ostatní účty jsou vyřazeny ze sdílené skupiny. Přihlaste se znovu nebo účet vraťte do skupiny v Nastavení serveru > Poskytovatelé.",
  "error.provider.poolLimited":
    "Všechny ostatní účty dosáhly svého limitu využití. Přihlaste se znovu v Nastavení serveru > Poskytovatelé, nebo počkejte na obnovení limitu a odešlete zprávu znovu.",
  "error.provider.poolLimitedUntil":
    "Všechny ostatní účty dosáhly svého limitu využití. Přihlaste se znovu v Nastavení serveru > Poskytovatelé, nebo odešlete zprávu znovu po {time}.",
  "error.provider.poolLeftOutOrLimited":
    "Ostatní účty jsou vyřazeny ze sdílené skupiny nebo dosáhly svého limitu využití. Přihlaste se znovu nebo účet vraťte do skupiny v Nastavení serveru > Poskytovatelé.",
  "error.provider.poolNoneReady":
    "Žádný jiný účet ve sdílené skupině není připraven. Přihlaste se znovu nebo účty zkontrolujte v Nastavení serveru > Poskytovatelé.",
  "error.provider.workflowChatClaudeKey":
    "Vaše přihlášení k Claude vypršelo. Přihlaste se znovu, nebo použijte svůj API klíč: v Nastavení serveru > Poskytovatelé zvolte u odhlášeného účtu Claude možnost Odpojit. Všichni agenti na tomto účtu pak použijí klíč.",
  "error.provider.sessionSettingUnavailable": "Toto nastavení není v aktuální relaci poskytovatele dostupné.",
  "error.provider.sessionSettingInvalid": "Tato hodnota není pro toto nastavení dostupná.",
  "error.provider.sessionSettingsBusy": "Před změnou nastavení relace počkejte na dokončení aktuálního kroku.",
  "error.provider.sessionSettingsTimedOut": "Relace agenta včas neodpověděla. Zkuste to znovu.",
  "error.provider.piOutdated":
    "Pi {version} je příliš staré. Pro nativní podporu RPC a MCP nainstalujte Pi 1.1.0 nebo novější.",
  "error.provider.nativeMissing": "CLI poskytovatele {provider} není nainstalované. Stáhněte ho v Nastavení.",
  "error.provider.nativeNotStarted":
    "OpenBot našel vámi nainstalovaného poskytovatele {provider}, ale nespustil se. Aktualizujte nebo přeinstalujte {provider} a zkuste to znovu.",
  "error.provider.nativeManagedNotStarted":
    "Poskytovatel {provider} se nespustil na počítači, kde běží tento server. Restartujte OpenBot na daném počítači. Pokud se stále nespustí, zvolte Nápověda > Nahlásit problém.",
  "error.provider.nativeVersionUnreadable": "Verzi CLI poskytovatele {provider} se nepodařilo přečíst.",
  "error.provider.piSessionBusy": "Počkejte na dokončení aktuálního kroku Pi.",
  "error.provider.acpSessionBusy": "Poskytovatel {provider} stále dokončuje zastavený krok. Zkuste to za chvíli znovu.",
  "error.provider.acpSettingsConflict":
    "Poskytovatel {provider} tento chat změnil, zatímco OpenBot ukládal jeho nastavení. Zkuste to znovu.",
  "error.provider.acpSessionStale":
    "Poskytovatel {provider} nemohl načíst nejnovější verzi tohoto chatu. Odešlete zprávu znovu.",
  "error.provider.acpModelNotOffered":
    "Poskytovatel {provider} nyní model {model} nenabízí. Vyberte pro tohoto agenta jiný model a zkuste to znovu.",
  "error.provider.acpModelNotFound":
    "Poskytovatel {provider} nemohl najít model {model}. Vyberte pro tohoto agenta jiný model a odešlete zprávu znovu.\n{detail}",
  "error.provider.acpModelNotFoundUnnamed":
    "Poskytovatel {provider} nemohl najít model tohoto agenta. Vyberte pro tohoto agenta jiný model a odešlete zprávu znovu.\n{detail}",
  "error.provider.piStopped": "Pi neběží. Připojte Pi a zkuste to znovu.",
  "error.provider.piStartTimeout": "Spuštění {provider} trvalo příliš dlouho. Pro nový pokus restartujte {provider}.",
  "error.provider.piSessionMissing": "Soubor relace Pi není na tomto počítači dostupný.",
  "error.provider.piResumeCancelled": "Pi zrušilo obnovení relace. Zkuste to znovu.",
  "error.provider.piSessionIdentity": "Pi vrátilo jinou relaci. Uložená relace nebyla nahrazena.",
  "error.provider.piExtensionFailed":
    "Pi se zastavilo, protože nemohlo načíst rozšíření. Toto rozšíření odeberte nebo aktualizujte a zkuste to znovu. {detail}",
  "error.provider.piWorkspaceOnlyBlocked":
    "Pi se zastavilo, protože režim Pouze pracovní prostor blokuje soubor, který používá. Zkuste Plný přístup.",
  "error.provider.piThreadStopped":
    "Pi se neočekávaně zastavilo před dokončením tohoto kroku. Pro pokračování odešlete zprávu.",
  "error.provider.piSummaryRefused":
    "Model nemohl tento chat shrnout, takže se chat nezměnil. Vyberte jiný model v Nastavení agenta, nebo začněte nový chat.",
  "error.provider.piModelInvalid": "Vyberte model Pi, který obsahuje svého poskytovatele.",
  "error.provider.piNetwork":
    "OpenBot se nemohl připojit k poskytovateli modelů. Zkontrolujte síťové připojení počítače, na kterém běží OpenBot, a zkuste to znovu.\n{detail}",
  "error.provider.piToolInvalid": "Nástroj vrátil neplatný výsledek.",
  "error.provider.piSignIn": "Použijte /login v Pi na hostitelském počítači. Po dokončení přihlášení Pi zavřete.",
  "error.provider.piSetup":
    "Pi zatím nemá žádný model. Otevřete Poskytovatele (na serveru Nastavení serveru > Poskytovatelé), otevřete „Vlastní poskytovatel“, klikněte na „Přidat“ a nastavte „Běží na“ na Pi. Na serveru to provede vlastník nebo správce v desktopové nebo webové aplikaci. Můžete také použít /login v Pi na hostitelském počítači. Po dokončení přihlášení Pi zavřete.",
  "error.provider.museBusy": "Relace Muse Code je zaneprázdněná.",
  "error.provider.museStopped": "Klient Muse Code neběží.",
  "error.provider.museUnexpectedProvider": "Muse Code vrátil neočekávaného poskytovatele modelů.",
  "error.provider.museNoActiveTurn": "Muse Code nemá žádný aktivní krok k nasměrování.",
  "error.provider.museInvalidProtocol": "Muse Code vrátil neplatnou odpověď protokolu.",
  "error.provider.museNativeWindows": "Muse Code vyžaduje na Windows nativní spustitelný soubor.",
  "error.provider.museStartTimeout": "Časový limit inicializace Muse Code vypršel.",
  "error.provider.museStartStopped": "Muse Code se zastavil během inicializace.",
  "error.provider.museProtocolVersion": "Nepodporovaná verze protokolu Muse Code.",
  "error.provider.museHistoryRequired": "Muse Code musí uchovávat historii relace.",
  "error.provider.museRequestUnsupported": "Nepodporovaný požadavek serveru Muse Code.",
  "error.provider.museConnectionFailed":
    "Připojení k Muse Code selhalo. Obnovte konverzaci pro zotavení její uložené historie.",
  "error.provider.museChatStopped": "Muse Code se během této odpovědi zastavil. Odešlete zprávu znovu.",
  "error.provider.museSessionInUse":
    "Muse Code stále drží tento chat otevřený z dřívějšího spuštění, takže v něm nyní nemůže pokračovat. Počkejte minutu a odešlete zprávu znovu. Pokud to nepomůže, restartujte OpenBot na počítači, kde tento agent běží.",
  "error.provider.museUnknownSession": "Neznámá relace Muse Code.",
  "error.provider.museInvalidToolResult": "Neplatný výsledek nástroje OpenBot.",
  "error.provider.museMcpRequired": "Muse Code musí podporovat MCP servery relace.",
  "error.provider.museSessionMismatch": "Muse Code vrátil jinou relaci.",
  "error.provider.museCompactRejected": "Muse Code nepřijal komprimaci.",
  "error.provider.museTurnMismatch": "Muse Code vrátil jiný krok.",
  "error.provider.museHistoryMismatch": "Historie Muse Code překročila hranici relací.",
  "error.provider.museRecoveryFailed": "Muse Code nemohl obnovit chybějící události.",
  "error.provider.museHistoryStalled": "Kurzor historie Muse Code se neposunul.",
  "error.provider.museApprovalUnavailable": "Muse Code tuto odpověď schválení nenabídl.",
  "error.provider.museHistoryOwner": "Historie Muse Code patří jiné relaci.",
  "error.provider.museHistoryMissing": "Muse Code nevrátil historii relace.",
  "error.provider.museEmptyInput": "Muse Code potřebuje text nebo obrázek.",
  "error.provider.museMethodUnsupported": "Muse Code nepodporuje {method}.",
  "error.provider.museTurnFailed": "Krok Muse Code selhal.",
  "error.provider.museModelUnavailable":
    "Muse Code nemůže tento model použít. Muse Code možná není dostupný v zemi, kde tento agent běží, nebo tento účet nemá k modelu přístup. Vyberte jiný model a zkuste to znovu.\n{detail}",
  "error.provider.museSavedKeyFailed":
    "Muse Code nemohl tento požadavek dokončit. Muse Code používá váš uložený Meta API klíč, nikoli vaše přihlášení. Nahraďte klíč, nebo ho v Nastavení odeberte a použijte své přihlášení.\n{detail}",
  "error.provider.museProfileUnsupported":
    "Muse Code nemůže vygenerovat profil bez přístupu k externím nástrojům. Pro vygenerování profilu použijte jiného poskytovatele a potom pro agenta vyberte Muse Code.",
  "error.provider.museAuthUnverified":
    "Ověření Muse není potvrzeno. Připojte se na hostitelském počítači, nebo nastavte Meta API klíč.",
  "error.provider.museSignIn": "Pro pokračování se přihlaste k Muse na hostitelském počítači.",
  "error.provider.inceptionSignIn": "Pro pokračování přidejte Inception API klíč.",
  "error.provider.deepseekSignIn": "Pro pokračování přidejte DeepSeek API klíč.",
  "error.provider.openrouterKeyLimit":
    "Tento požadavek překračuje limit útraty uloženého OpenRouter API klíče. Zkontrolujte limit na stránce Keys v OpenRouter.",
  "error.provider.openrouterInFlightBudget":
    "Vaše aktivní požadavky dosáhly dočasného limitu útraty OpenRouter. Chvíli počkejte a zkuste to znovu.",
  "error.provider.openrouterCreditLimit":
    "OpenRouter tento požadavek odmítl. V OpenRouter zkontrolujte limit API klíče v části Keys a zůstatek v části Credits. Můžete také zkusit levnější model.",
  "error.provider.openrouterSignIn": "Pro pokračování přidejte OpenRouter API klíč.",
  "error.provider.terminalLoginFailed":
    "Přihlašovací terminál se nepodařilo otevřít. Otevřete CLI poskytovatele na tomto hostiteli, přihlaste se tam a pak obnovte poskytovatele.",
  "error.provider.nativeArchiveInvalid": "Stažený soubor poskytovatele neobsahuje platnou instalaci.",
  "error.provider.nativeChecksum": "Instalace poskytovatele neprošla kontrolou integrity.",
  "error.provider.registryUnavailable": "Registr ACP není dostupný. Zkuste to znovu.",
  "error.provider.registryInvalid": "Registr ACP vrátil neplatná data.",
  "error.provider.registryMissing": "Tento agent není v registru ACP.",
  "error.provider.registryBusy": "Instalace tohoto agenta už probíhá.",
  "error.provider.registryCancelled": "Instalace agenta byla zrušena.",
  "error.provider.registryPrerequisite": "Před instalací tohoto agenta nainstalujte na hostiteli {tool}.",
  "error.provider.registryBindingChanged": "Vlastní agent se během instalace změnil. Zkuste to znovu.",
  "error.provider.registryInstallFailed": "Instalace agenta selhala. Předchozí instalace zůstala beze změny.",
  "error.provider.hermesInstallFailed":
    "Hermes Agent se nenainstaloval. Zkuste to znovu, nebo postupujte podle instalačního návodu.",
  "error.provider.hermesNeedsGitCurl": "Hermes Agent vyžaduje git a curl. Nainstalujte je a zkuste to znovu.",
  "error.provider.registryRemoveBusy":
    "Před odebráním agenta počkejte na dokončení jeho instalace a aktivní práce ACP.",
} as const satisfies PartialTranslation<typeof source>;
