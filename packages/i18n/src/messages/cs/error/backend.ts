import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/error/backend";

export const messages = {
  "error.backend.eventsUnavailable": "Události nejsou na tomto hostiteli dostupné.",
  "error.backend.databaseIntegrity": "Kontrola integrity databáze OpenBot selhala.",
  "error.backend.creditsHoldAdminOnly":
    "Používání kreditů agenty může povolit pouze vlastník nebo správce tohoto serveru.",
  "error.backend.creditsHoldShort": "Zatím není dostatek kreditů.",
  "error.backend.creditsHoldAgentsOff":
    "Agenti na tomto serveru nemohou používat kredity. Požádejte vlastníka nebo správce serveru, aby to zapnul.",
  "error.backend.webhookRouteLimit": "Hostitel může mít nejvýše {limit} webhookových rutin.",
  "error.backend.webhookSettingsInvalid": "Zkontrolujte nastavení webhooku a zkuste to znovu.",
  "error.backend.webhookSenderSecretInvalid":
    "Vložte celý podpisový klíč od odesílatele. Má 16 až 1024 znaků a neobsahuje mezery.",
  "error.backend.webhookRouteUnavailable":
    "Veřejná trasa webhooku není připravena. Zkontrolujte připojení hostitele a zkuste to znovu.",
  "error.backend.webhookTestUnavailable":
    "Hostitel nyní nemůže přijmout zkušební událost. Ujistěte se, že je přihlášený, a zkuste to znovu.",
  "error.backend.webhookTestFailed": "Zkušební událost nedorazila k rutině. Zkuste to znovu.",
  "error.backend.browserViewRemoteOnly": "Živý náhled prohlížeče je k dispozici pouze pro vzdáleného hostitele.",
  "error.backend.browserViewUnsupported": "Tento vzdálený hostitel nepodporuje živý náhled prohlížeče.",
  "error.backend.browserViewLimit": "Na tomto hostiteli je otevřeno příliš mnoho náhledů prohlížeče.",
  "error.backend.browserViewEnded": "Živý náhled této stránky skončil.",
  "error.backend.browserViewFailed": "Živý náhled této stránky selhal.",
  "error.backend.windowTemporarilyUnavailable": "Okno OpenBot je dočasně nedostupné.",
  "error.backend.windowUnavailable": "Okno OpenBot není dostupné.",
  "error.backend.sunshineApiHttp": "API Sunshine selhalo s kódem HTTP {status}.",
  "error.backend.sunshinePortsUnavailable":
    "Nepodařilo se vyhradit volnou skupinu portů Sunshine pro Vzdálenou plochu.",
  "error.backend.moonlightPortsUnavailable":
    "Nepodařilo se vyhradit volný rozsah WebRTC portů Moonlight pro Vzdálenou plochu.",
  "error.backend.iceServerNoPort": "ICE server Vzdálené plochy nezískal port.",
  "error.backend.remoteDesktopStoppedWhileStarting": "Runtime vzdálené plochy byl během spouštění zastaven.",
  "error.backend.sunshineNotStarted": "Sunshine se nespustil na vyhrazené skupině portů.",
  "error.backend.moonlightNoHost": "Moonlight nemá spárovaného lokálního hostitele.",
  "error.backend.sunshineNoDesktop": "Sunshine nezveřejnil aplikaci Desktop.",
  "error.backend.sunshineAmbiguousPairing": "Sunshine vrátil nejednoznačné požadavky na lokální párování.",
  "error.backend.sunshineNoPairingRequest": "Sunshine neobdržel očekávaný požadavek na lokální párování.",
  "error.backend.moonlightPairingHttp": "Párování Moonlight selhalo s kódem HTTP {status}.",
  "error.backend.moonlightRejectedPairing": "Moonlight odmítl párování se Sunshine.",
  "error.backend.moonlightNoPin": "Moonlight nevrátil párovací PIN.",
  "error.backend.moonlightPairingIncomplete": "Párování Moonlight nebylo dokončeno.",
  "error.backend.moonlightWebNotEmbedded": "Moonlight Web není vestavěné sestavení OpenBot.",
  "error.backend.moonlightEmptyResponse": "Moonlight vrátil prázdnou odpověď.",
  "error.backend.remoteDesktopTimeout": "Časový limit požadavku vzdálené plochy vypršel.",
  "error.backend.moonlightApiHttp": "API Moonlight selhalo s kódem HTTP {status}.",
  "error.backend.sunshineExited": "Sunshine se ukončil dříve, než bylo jeho HTTPS API na portu {port} připraveno.",
  "error.backend.sunshineNoAnswer": "Sunshine neodpověděl.",
  "error.backend.sunshineTlsUnexpected": "Sunshine vrátil neočekávaný TLS certifikát.",
  "error.backend.moonlightWebExited": "Moonlight Web se ukončil dříve, než byla adresa {url} připravena.",
  "error.backend.moonlightWebNotReady": "Moonlight Web se nepřipravil.",
  "error.backend.channelDeleteUnsupported": "Tento server nepodporuje mazání kanálů.",
  "error.backend.browserNavigateUnsupported": "Tento vzdálený hostitel nepodporuje zadání adresy do existující karty.",
  "error.backend.browserUserControlBusy":
    "Tato karta prohlížeče čeká na tajný údaj. Nejprve odpovězte na žádost o tajný údaj.",
  "error.backend.browserTeachBusy": "Tuto kartu prohlížeče ovládá jiná osoba. Zkuste to znovu, až skončí.",
  "error.backend.browserTeachUnavailable": "Na této kartě prohlížeče není žádný agent, který by se mohl naučit úkol.",
  "error.backend.browserTeachUnsupported": "Tento vzdálený hostitel nepodporuje záznam úkolu.",
  "error.backend.browserUserControlUnsupported":
    "Tento vzdálený hostitel nepodporuje převzetí ovládání karty prohlížeče.",
  "error.backend.browserSignInUnsupported": "Tento vzdálený hostitel nemůže převzít přihlášení z tohoto počítače.",
  "error.backend.browserSignInOpenFailed": "OpenBot nemohl otevřít přihlašovací okno.",
  "error.backend.browserSignInLoadFailed":
    "OpenBot nemohl načíst stránku v přihlašovacím okně. Zkontrolujte připojení k internetu a otevřete přihlašovací okno znovu.",
  "error.backend.browserSignInReadFailed": "OpenBot nemohl z okna načíst přihlášení.",
  "error.backend.browserSignInSitePrompt":
    "Tento web vyžaduje vlastní uživatelské jméno a heslo. OpenBot tento typ přihlášení z tohoto počítače nemůže odeslat.",
  "error.backend.browserStopUnsupported": "Tento vzdálený hostitel nemůže zastavit načítání stránky.",
  "error.backend.browserSiteDataUnsupported": "Tento vzdálený hostitel nemůže vymazat data webu.",
  "error.backend.browserSiteDataUnavailable":
    "Tato karta nezobrazuje webovou stránku, takže nemá žádná data webu k vymazání.",
  "error.backend.browserSiteDataMoved":
    "Tato karta nyní zobrazuje jiný web, takže se nic nevymazalo. Otevřete nabídku karty znovu.",
  "error.backend.browserLocationFailed": "Polohu pro stránku se nepodařilo nastavit.",
  "error.backend.browserPermissionsUnsupported": "Tento vzdálený hostitel nemůže odpovídat na žádosti o polohu.",
  "error.backend.browserLocationRequired": "Pro povolení žádosti odešlete polohu zařízení.",
  "error.backend.browserHttpSignInInactive":
    "Tento web už nežádá o přihlášení. Chcete-li to zkusit znovu, stránku znovu načtěte.",
  "error.backend.browserHttpSignInUnsupported": "Tento vzdálený hostitel nemůže přijmout přihlášení k webu.",
  "error.backend.browserElementNotesUnavailable":
    "Poznámky k prvkům stránky nejsou na této kartě nebo hostiteli dostupné.",
  "error.backend.browserElementNotesLimit":
    "Tato karta může mít nejvýše {limit} poznámek. Chcete-li přidat další, poznámky odešlete nebo odeberte.",
  "error.backend.sharedDataLocalOnly": "Sdílená data se spravují na počítači, kde tito agenti běží.",
  "error.backend.browserUrlProtocol": "Povoleny jsou pouze adresy URL prohlížeče HTTP(S).",
  "error.backend.sunshineNotReady": "Sunshine se nepřipravil.",
  "error.backend.sunshineNotReadyReason": "Sunshine se nepřipravil. {reason}",
  "error.backend.channelLeadModelUnavailable": "Model vedoucího kanálu není k dispozici.",
  "error.backend.contextCompactionIneffective":
    "Komprimace tento chat nezmenší: po dvou komprimacích stále využívá {percent} % kontextového okna modelu, takže OpenBot komprimaci zastavuje. Většinu okna zabírají nástroje a pokyny. Vypněte MCP servery nebo ovládání počítače, které tento agent nepotřebuje, nebo vyberte model s větším oknem. Poté začněte nový chat.",
  "error.backend.contextCompactionStopped":
    "Dvě komprimace tohoto chatu za sebou selhaly, takže OpenBot automatickou komprimaci zastavuje. Každý pokus odesílá celý chat modelu a spotřebovává váš limit tarifu. Zvolte Zkomprimovat nyní pro nový pokus, nebo začněte nový chat.",
  "error.backend.contextCompactionStoppedLocal":
    "Dvě komprimace tohoto chatu za sebou selhaly, takže OpenBot automatickou komprimaci zastavuje. Zvolte Zkomprimovat nyní pro nový pokus, nebo začněte nový chat.",
  "error.backend.contextCompactionRetrying":
    "Poskytovatel nemohl tento chat zkomprimovat a zkouší to znovu. Nové zprávy v tomto chatu čekají na dokončení komprimace. Pokud brzy neskončí, OpenBot ji zastaví a odešle vaše zprávy.",
  "error.backend.contextCompactionFailed":
    "Komprimace tohoto chatu selhala. Chat se nezměnil. Čekající zprávy nyní jdou k agentovi.",
  "error.backend.contextCompactionRefused":
    "Poskytovatel {provider} odmítl tento chat zkomprimovat. Chat se nezměnil. Čekající zprávy nyní jdou k agentovi. Zvolte Zkomprimovat nyní pro nový pokus, nebo začněte nový chat.",
  "error.backend.contextCompactionRefusedStopped":
    "Poskytovatel {provider} odmítl tento chat zkomprimovat. Dvě komprimace za sebou selhaly, takže OpenBot automatickou komprimaci zastavuje. Zvolte Zkomprimovat nyní pro nový pokus, nebo začněte nový chat.",
  "error.backend.contextCompactionCancelled":
    "Rozšíření Pi tuto komprimaci zrušilo, takže se chat nezměnil. Rozšíření může chat zmenšit samo. Chcete-li nechat komprimaci na OpenBot, změňte nastavení rozšíření nebo ho vypněte.",
  "error.backend.contextCompactionTimedOut":
    "Časový limit komprimace tohoto chatu vypršel, takže ji OpenBot zastavil. Chat se nezměnil. Čekající zprávy nyní jdou k agentovi.",
  "error.backend.providerModelAtCapacity":
    "Model je plně vytížený. Poskytovatel to zkusí znovu za několik minut. Chcete-li pokračovat hned, zastavte zpracování a vyberte jiný model.",
  "error.backend.providerModelRerouted":
    "OpenAI odpovědělo modelem {toModel} místo {fromModel}. Nastavení vašeho agenta se nezměnilo.",
  "error.backend.providerModelReroutedCyber":
    "OpenAI odpovědělo modelem {toModel} místo {fromModel}, protože tento účet označilo pro možnou vysoce rizikovou kybernetickou aktivitu. Chcete-li znovu používat vybraný model, ověřte účet u OpenAI.",
  "error.backend.providerRetrying":
    "Poskytovatel u tohoto požadavku {attempts}× selhal a zkouší to znovu. Pokud agent nepokračuje, zastavte zpracování.",
  "error.backend.providerRetryingNetwork":
    "Poskytovatel u tohoto požadavku {attempts}× selhal a zkouší to znovu. Naposledy selhalo připojení k poskytovateli. Pokud agent nepokračuje, zastavte zpracování.",
  "error.backend.providerRetryingTimeout":
    "Poskytovatel u tohoto požadavku {attempts}× selhal a zkouší to znovu. Naposledy poskytovatel včas neodpověděl. Pokud agent nepokračuje, zastavte zpracování.",
  "error.backend.providerRetryingRateLimited":
    "Poskytovatel u tohoto požadavku {attempts}× selhal a zkouší to znovu. Poskytovatel nyní omezuje četnost požadavků, takže to může trvat několik minut. Chcete-li pokračovat hned, zastavte zpracování a vyberte jiný model.",
  "error.backend.providerRetryingServerError":
    "Poskytovatel u tohoto požadavku {attempts}× selhal a zkouší to znovu. Naposledy byl server poskytovatele zaneprázdněný nebo měl chybu. Pokud agent nepokračuje, zastavte zpracování.",
  "error.backend.providerRetryingSignIn":
    "Poskytovatel u tohoto požadavku {attempts}× selhal a zkouší to znovu. Naposledy poskytovatel nepřijal přihlášení. Pokud agent nepokračuje, zastavte zpracování.",
  "error.backend.providerRetryingLargeContext":
    "Poskytovatel u tohoto požadavku {attempts}× selhal a zkouší to znovu. Tento chat využívá {percent} % kontextového okna modelu. Pokud agent nepokračuje, zastavte zpracování: OpenBot pak chat před další zprávou zkomprimuje.",
  "error.backend.sharedDataUnavailable": "Sdílená data nejsou dostupná.",
  "error.backend.sharedTableMissing": "Tato tabulka už neexistuje.",
  "error.backend.shuttingDown": "OpenBot se vypíná.",
  "error.backend.channelUnconfirmedStart":
    "Kanál má nepotvrzené zahájení přiřazení. Před smazáním zkontrolujte jeho výsledek.",
  "error.backend.channelNotFound": "Kanál nebyl nalezen.",
  "error.backend.channelIdNear":
    "Žádný kanál nemá ID {id}. Kanál {name} má ID {nearId}, které je téměř stejné. Pokud myslíte tento kanál, zkuste to znovu s jeho ID.",
  "error.backend.channelMemberUnavailable": "Člen kanálu není dostupný.",
  "error.backend.channelInstructionsTooLong": "Zkraťte pokyny na 2 000 znaků. Delší pokyny se neuloží.",
  "error.backend.channelWaitBeforeNewConversation":
    "Počkejte, až práce v tomto kanálu skončí, a potom začněte novou konverzaci.",
  "error.backend.channelWaitBeforeCompact": "Počkejte, až práce v tomto kanálu skončí, a potom ho zkomprimujte.",
  "error.backend.channelWaitBeforeDeleteHistory":
    "Počkejte, až práce v tomto kanálu skončí, a potom smažte jeho historii.",
  "error.backend.channelCompactUnavailable":
    "Žádný člen tohoto kanálu nyní nemůže zkomprimovat svůj kontext. Člen musí nejprve v kanálu odpovědět a jeho poskytovatel musí podporovat komprimaci.",
  "error.backend.channelCompactNoSession":
    "Členové tohoto kanálu zatím nemají žádnou konverzaci ke komprimaci. Zkomprimujte kanál poté, co některý člen odpoví.",
  "error.backend.channelCompactNotSupported":
    "Žádný člen tohoto kanálu neumí komprimovat na vyžádání. Členové, kteří to podporují, komprimují svůj kontext automaticky, když je téměř plný.",
  "error.backend.channelCompactProviderUnavailable":
    "Poskytovatel členů kanálu nyní nefunguje. Obnovte poskytovatele a potom kanál zkomprimujte znovu.",
  "error.backend.channelCompactSessionUnavailable":
    "Členové nemohli otevřít svou konverzaci v kanálu pro komprimaci. Pošlete v kanálu zprávu a zkuste komprimaci znovu.",
  "error.backend.channelCompactStartFailed":
    "Poskytovatel členů kanálu nespustil komprimaci. Zkomprimujte kanál znovu později, nebo začněte novou konverzaci.",
  "error.backend.channelMemberCompactNotStarted":
    "Tento agent nemohl zkomprimovat svou konverzaci v kanálu. Ostatní členové kanálu své konverzace zkomprimovali. Zkomprimujte kanál znovu později.",
  "error.backend.channelArchived": "Před odesíláním zpráv nebo změnou úkolů tento kanál obnovte.",
  "error.backend.channelArchiveRunning": "Zastavte běžící práci v tomto kanálu a potom ho smažte.",
  "error.backend.channelReferenceUnavailable": "Odkazovaná zpráva v kanálu není dostupná.",
  "error.backend.channelTaskNotFound": "Úkol kanálu nebyl nalezen.",
  "error.backend.channelTaskComplete": "Tento úkol je už dokončen.",
  "error.backend.channelTaskNotStopped": "Zrušit lze pouze zastavený nebo neúspěšný úkol.",
  "error.backend.channelSelectAgent": "Vyberte agenta.",
  "error.backend.channelLeadRequired":
    "Vyberte dostupného vedoucího kanálu, nebo tento úkol přiřaďte některému členovi.",
  "error.backend.channelRoutingTooLong":
    "Tento požadavek překračuje limit kontextu pro směrování. Vyberte člena nebo odešlete kratší požadavek.",
  "error.backend.channelTaskMemberRequired": "Vyberte pro tento úkol člena.",
  "error.backend.channelPromptBlocked":
    "Codex zablokoval požadavek před zahájením úkolu. Upravte požadavek nebo úkol přiřaďte jinam.",
  "error.backend.channelTaskStopped": "Zastaveno. Pokračujte v tomto úkolu, nebo ho přiřaďte jinam.",
  "error.backend.channelSteerUnconfirmed":
    "Agent nepotvrdil, že dostal vaši novou zprávu. Zkontrolujte jeho poslední odpověď a poté v úkolu pokračujte nebo ho přiřaďte jinam.",
  "error.backend.channelTaskUnconfirmed":
    "Předchozí krok nemá potvrzený výsledek. Před pokračováním zkontrolujte jeho práci.",
  "error.backend.channelRoutingUnreadable": "Vedoucí nemohl tuto zprávu nasměrovat. Přiřaďte ji některému členovi.",
  "error.backend.channelRoutingFailed": "Směrování selhalo. Vyberte člena nebo to zkuste znovu.",
  "error.backend.channelLeadTimedOut": "Vedoucí kanálu včas neodpověděl. Vyberte člena nebo to zkuste znovu.",
  "error.backend.channelLeadFailed":
    "Vedoucí kanálu nemohl tuto zprávu nasměrovat. Vyberte člena nebo to zkuste znovu.",
  "error.backend.channelLeadBusy":
    "Model vedoucího je nyní zaneprázdněný. Zkuste to za několik minut, nebo vyberte člena.",
  "error.backend.channelLeadOffline": "Model vedoucího ztratil připojení. Zkuste to znovu, nebo vyberte člena.",
  "error.backend.channelLeadSignIn":
    "Přihlášení k poskytovateli vedoucího vypršelo. Přihlaste se znovu, nebo vyberte člena.",
  "error.backend.channelLeadModelGone":
    "Model vedoucího není k dispozici. Vyberte pro vedoucího jiný model, nebo vyberte člena.",
  "error.backend.channelLeadRefused":
    "Model vedoucího tento požadavek odmítl. Vyberte člena, nebo zvolte pro vedoucího jiný model.",
  "error.backend.channelLeadNotPermitted":
    "Poskytovatel vedoucího odmítl přístup pro tento účet. Zkontrolujte účet, nebo vyberte člena.",
  "error.backend.channelLeadBilling":
    "Účet vedoucího nemá žádný kredit nebo jeho tarif nezahrnuje tento model. Zkontrolujte tarif, nebo vyberte člena.",
  "error.backend.channelLeadUsageLimit":
    "Model vedoucího dosáhl svého limitu využití. Vyberte člena, nebo zvolte pro vedoucího jiný model.",
  "error.backend.channelLeadBlocked":
    "Poskytovatel vedoucího tento požadavek zablokoval. Upravte požadavek, nebo vyberte člena.",
  "error.backend.channelLeadSafetyBlocked":
    "Model vedoucího tento požadavek zablokoval kvůli svým bezpečnostním pravidlům. Mohou to způsobit i dřívější zprávy v tomto kanálu. Chcete-li pokračovat, přiřaďte tento úkol některému členovi. Nebo zvolte Zrušit úlohu, začněte novou konverzaci v Nastavení kanálu a odešlete požadavek znovu jinými slovy.",
  "error.backend.channelLeadNoAnswer": "Model vedoucího nepodal žádnou odpověď. Zkuste to znovu, nebo vyberte člena.",
  "error.backend.channelLeadProviderError":
    "Poskytovatel vedoucího zaznamenal chybu. Zkuste to znovu za několik minut, nebo vyberte člena.",
  "error.backend.channelLeadStopped":
    "Model vedoucího se zastavil dříve, než odpověděl. Zkuste to znovu, nebo vyberte člena.",
  "error.backend.channelRequestMemberRequired": "Vyberte pro tento požadavek člena.",
  "error.backend.channelDeliveryNotCreated": "Doručení v kanálu nebylo vytvořeno.",
  "error.backend.channelAssignmentStopped": "Toto přiřazení v kanálu bylo zastaveno nebo nahrazeno.",
  "error.backend.channelAssigneeUnavailable": "Přiřazený agent není dostupný.",
  "error.backend.channelAssigneeRemoved": "Přiřazený člen byl odebrán.",
  "error.backend.channelAssigneeReassign": "Přiřazený člen není dostupný. Přiřaďte tento úkol jinam.",
  "error.backend.channelAssignmentChanged": "Toto přiřazení v kanálu se změnilo.",
  "error.backend.channelMemberRequired": "Vyberte dostupného člena tohoto kanálu.",
  "error.backend.memoryEssentialBudget":
    "Základní vzpomínky překračují limit zadání. Nastavte některou položku na vyhledávání podle potřeby a zkuste to znovu.",
  "error.backend.memorySelectionConflict": "Vzpomínka se změnila. Znovu ji načtěte a zkuste to znovu.",
  "error.backend.memorySelectionUserControlled": "Tento výběr vzpomínek řídí uživatel. Zachovejte volbu uživatele.",
  "error.backend.memorySearchQuery": "Zadejte jedno nebo více hledaných slov do 256 znaků.",
  "error.backend.memoryOperationFailed": "Operace se vzpomínkou selhala. Zkuste to znovu.",
  "error.backend.memoryGone": "Tato vzpomínka už neexistuje.",
  "error.backend.routineGone": "Tato rutina už neexistuje.",
  "error.backend.routineCheckScriptInvalid": "Kontrolní skript musí být název souboru ve složce skriptů agenta.",
  "error.backend.routineEndTimeInvalid": "Čas konce musí být platné datum a čas.",
  "error.backend.routineEndTimePassed": "Čas konce musí být v budoucnosti.",
  "error.backend.routineRunGone": "Toto spuštění rutiny už neexistuje.",
  "error.backend.routineProviderFailures":
    "Požadavky na poskytovatele selhaly v posledních třech naplánovaných spuštěních rutiny „{name}“. Rozvrh je stále aktivní. Zkontrolujte historii spuštění a model agenta.",
  "error.backend.routineProviderFailuresSlowed":
    "Požadavky na poskytovatele selhaly v posledních třech naplánovaných spuštěních rutiny „{name}“. OpenBot ji spouští méně často, dokud některé spuštění neuspěje. Zkontrolujte historii spuštění a model agenta.",
  "error.backend.routineRunFailedNoReason":
    "Spuštění skončilo chybou, ale bez udání důvodu. Otevřete spuštění a podívejte se, co agent udělal.",
  "error.backend.routineRunNotStarted": "OpenBot nemohl otevřít složku agenta, takže se toto spuštění nespustilo.",
  "error.backend.scheduledRunFolderUnavailable":
    "OpenBot nemohl otevřít složku agenta, takže se toto spuštění nespustilo. Jakmile bude složka znovu dostupná, otevřete rutinu a zvolte Zkušební spuštění.",
  "error.backend.turnNotStarted": "Poskytovatel tento krok nespustil.",
  "error.backend.turnStartUnconfirmed":
    "Poskytovatel {provider} včas nepotvrdil, že tuto zprávu spustil. OpenBot ji znovu neodesílá, aby se práce nespustila dvakrát. OpenBot čeká až 5 minut na spuštění agenta.",
  "error.backend.turnStartAbandoned": "Agent tuto zprávu do 5 minut nespustil. Odešlete zprávu znovu.",
  "error.backend.routineResultConnectionOff": "Toto připojení zpráv je vypnuté nebo odebrané. Vyberte jiné místo.",
  "error.backend.routineResultNoDelivery": "Toto spuštění nemá žádnou odpověď k opětovnému odeslání.",
  "error.backend.channelMemoryLimit": "Kanál může mít nejvýše {limit} vzpomínek.",
  "error.backend.channelRoutineLimit": "Kanál může mít nejvýše {limit} rutin.",
  "error.backend.agentRoutineLimit": "Agent může mít nejvýše {limit} rutin.",
  "error.backend.agentMemoryLimit": "Agent může mít nejvýše {limit} vzpomínek.",
  "error.backend.agentMemoryLimitReached":
    "Máte {saved} z {limit} vzpomínek. Chcete-li uvolnit místo, aktualizujte jednu vzpomínku pomocí memoryId sloučeným textem dvou souvisejících vzpomínek a druhou zapomeňte, nebo zapomeňte vzpomínku, která už neplatí. Pak to zkuste znovu.",
  "error.backend.agentMemoryArchivesLeastUsed":
    "Máte {saved} z {limit} vzpomínek. Po uložení této vzpomínky se nejdéle nepoužitá vzpomínka přesune do archivu. Nástroj search_memories najde i archivované vzpomínky a obnoví je.",
  "error.backend.agentMemoryArchiveFull":
    "Tento agent má {limit} vzpomínek a žádnou z nich nelze přesunout do archivu. Nejprve některou vzpomínku smažte nebo archivujte.",
  "error.backend.agentMemoryLimitExceeded":
    "Máte {saved} vzpomínek a limit je {limit}. Uživatel nastavil limit pod počet uložených vzpomínek. Nezapomínejte vzpomínky kvůli uvolnění místa. Řekněte uživateli, že tato vzpomínka nebyla uložena.",
  "error.backend.channelHistoryArriving": "Sdílená zpráva stále přichází. Pokračujte, až bude kompletní.",
  "error.backend.channelHistoryLeadRequired": "Vyberte vedoucího kanálu pro přípravu sdílené historie.",
  "error.backend.channelHistoryInvalid": "Shrnutí historie není platné. Pokračujte pro nový pokus.",
  "error.backend.channelContextTooLong":
    "Toto přiřazení překračuje limit sdíleného kontextu. Odešlete kratší požadavek nebo ho přiřaďte jinam.",
  "error.backend.draftAttachmentLimit": "Uchovávejte nejvýše {limit} příloh konceptu.",
  "error.backend.recipientRequired": "Je vyžadován alespoň jeden příjemce.",
  "error.backend.recipientLimit": "Zpráva může mít nejvýše {limit} příjemců.",
  "error.backend.attachmentDraftGone": "Přiložený soubor už není k dispozici. Odeberte ho a přiložte znovu.",
  "error.backend.attachmentInQueueEdit": "Příloha patří k úpravě zprávy ve frontě.",
  "error.backend.messageEmpty": "Zpráva nemůže být prázdná.",
  "error.backend.attachLimit": "Přiložte nejvýše {limit} souborů.",
  "error.backend.queuedMessageNotFound": "Zpráva ve frontě nebyla nalezena.",
  "error.backend.cancelQueuedOnly": "Zrušit lze pouze zprávy ve frontě.",
  "error.backend.messageBeingEdited": "Tato zpráva se upravuje. Nejprve úpravu uložte nebo zrušte.",
  "error.backend.queuedMessageUnavailable": "Tato zpráva ve frontě už není k dispozici.",
  "error.backend.editedOnOtherDevice": "Tato zpráva se upravuje na jiném zařízení.",
  "error.backend.editUnavailable": "Tato úprava už není k dispozici.",
  "error.backend.attachmentInOtherEdit": "Příloha patří k jiné úpravě.",
  "error.backend.messageBeingSaved": "Tato zpráva se ukládá. Zkuste to znovu po dokončení.",
  "error.backend.editQueuedOnly": "Upravovat lze pouze zprávy ve frontě.",
  "error.backend.attachmentNotInMessage": "Příloha nepatří k této zprávě ve frontě.",
  "error.backend.queueOrderStale": "Pořadí fronty je zastaralé. Obnovte frontu a zkuste to znovu.",
  "error.backend.fileGone": "Soubor neexistuje nebo už byl smazán.",
  "error.backend.managedAttachmentChanged": "Spravovaná příloha chybí nebo se změnila: {name}",
  "error.backend.mailboxStateCorrupt":
    "Stav schránky je poškozený nebo pochází z novější verze OpenBot; odmítám ho přepsat.",
  "error.backend.recipientDeleting": "Příjemce se právě maže. Zkuste to znovu po dokončení mazání.",
  "error.backend.recipientHidden": "Tento agent je skrytý. Pro odesílání zpráv ho obnovte.",
  "error.backend.agentIdUnknown": "Žádný agent nemá ID {id}. Získejte ID pomocí openbot.list_agents a zkuste to znovu.",
  "error.backend.agentIdNear":
    "Žádný agent nemá ID {id}. Agent {name} má ID {nearId}, které je téměř stejné. Pokud myslíte tohoto agenta, zkuste to znovu s jeho ID.",
  "error.backend.replyReferenceUnknown":
    "replyToMessageId {id} neodpovídá žádné zprávě. Použijte Message ID zprávy, na kterou odpovídáte, nebo replyToMessageId vynechejte.",
  "error.backend.replyReferenceRequests": "Zprávy od těchto příjemců v tomto kroku: {ids}.",
  "error.backend.attachBetween": "Přiložte 1 až {limit} souborů.",
  "error.backend.attachmentNotFile": "Příloha není soubor: {path}",
  "error.backend.generatedImageTooLarge": "Vygenerovaný obrázek překračuje limit 100 MB.",
  "error.backend.generatedVideoTooLarge": "Vygenerované video překračuje limit 100 MB.",
  "error.backend.videoGenerationFailed": "Generování videa selhalo.",
  "error.backend.videoGenerationNoVideo": "Generování videa nevrátilo žádné video.",
  "error.backend.videoGenerationInterrupted": "Generování videa bylo přerušeno.",
  "error.backend.imageGenerationNoReason": "Poskytovatel obrázek nevytvořil a neuvedl důvod. Zkuste to znovu.",
  "error.backend.imageGenerationNoImage": "Generování obrázku nevrátilo žádný obrázek.",
  "error.backend.imageGenerationInterrupted": "Generování obrázku bylo přerušeno.",
  "error.backend.grokVideoNoQuota": "Váš účet Grok nemůže vytvářet videa. Vygenerujte video raději pomocí kreditů.",
  "error.backend.attachmentNotRegularFile": "Přiložit lze pouze běžné soubory: {name}",
  "error.backend.attachmentCopyFailed": "OpenBot nemohl zkopírovat {name}.",
  "error.backend.routineNameRequired": "Název rutiny je povinný.",
  "error.backend.routineNameTooLong": "Název rutiny je příliš dlouhý.",
  "error.backend.routineInstructionRequired": "Pokyn rutiny je povinný.",
  "error.backend.routineInstructionTooLong": "Pokyn rutiny je příliš dlouhý.",
  "error.backend.routineScheduleInvalid": "Rozvrh rutiny není platný.",
  "error.backend.routineIntervalTooShort":
    "Intervaly rutin musí být alespoň {minutes} minut. Použijte {minutes} minut nebo více, případně denní, týdenní nebo cron rozvrh.",
  "error.backend.routineIntervalTooShortFixed":
    "Intervaly rutin musí být alespoň {minutes} minut. Použijte {minutes} minut nebo více, případně pevný čas.",
  "error.backend.routineCronTooOften": "Vlastní rozvrhy nesmějí běžet častěji než každých {minutes} minut.",
  "error.backend.routineAnchorInvalid": "Kotevní bod intervalu rutiny není platný.",
  "error.backend.routineNoOccurrence": "Rozvrh nemá žádný termín v příštích pěti letech.",
  "error.backend.routineOncePassed": "Čas této jednorázové rutiny je v minulosti. Vyberte pozdější datum nebo čas.",
  "error.backend.routineTimezoneInvalid": "Časové pásmo rutiny není platné.",
  "error.backend.routineCronFields": "Vlastní rozvrhy musí obsahovat pět polí cron.",
  "error.backend.routineCronValueInvalid": "Hodnota pole cron {field} není platná.",
  "error.backend.routineCronFieldEmpty": "Pole cron {field} je prázdné.",
  "error.backend.routineDeletionBusy": "Pro tohoto agenta už probíhá jiné mazání rutiny.",
  "error.backend.routineWaitForAgent": "Před spuštěním rutiny počkejte na dokončení operace agenta.",
  "error.backend.routineRunStarting": "Toto spuštění rutiny se stále spouští. Zkuste to znovu, jakmile začne.",
  "error.backend.routineRunNoSession":
    "OpenBot nemůže přerušit aktivní spuštění rutiny, protože relace jejího poskytovatele není dostupná.",
  "error.backend.interruptSelf": "Agent nemůže přerušit sám sebe.",
  "error.backend.interruptOtherWork":
    "Tento agent pracuje na úkolu, který vaše zpráva nespustila. Zastavit ho může pouze uživatel nebo odesílatel daného úkolu.",
  "error.backend.interruptSharedWork":
    "Aktuální zpracování tohoto agenta pracuje na vaší zprávě a také na zprávě od uživatele nebo jiného agenta. Zastavit ho může pouze uživatel pomocí Zastavit agenta v chatu daného agenta.",
  "error.backend.interruptStarting": "Tento agent stále zahajuje zpracování. Zkuste to znovu po jeho spuštění.",
  "error.backend.interruptStartingCancelled":
    "Vaše požadavky ve frontě byly zrušeny. Zpracování se stále spouští. Chcete-li ho zastavit, zkuste to znovu po jeho spuštění.",
  "error.backend.interruptNoSession":
    "OpenBot nemůže tohoto agenta přerušit, protože relace jeho poskytovatele není dostupná.",
  "error.backend.memoryTextRequired": "Text vzpomínky je povinný.",
  "error.backend.memoryTextTooLong": "Text vzpomínky je příliš dlouhý.",
  "error.backend.mcpServerGone": "Tento MCP server už neexistuje.",
  "error.backend.routineFlowLinkGone": "Toto propojení už neexistuje.",
  "error.backend.routineFlowSameAgent": "Agent nemůže předat práci sám sobě.",
  "error.backend.routineFlowIntoOwner":
    "Rutina začíná svým vlastním agentem, takže tento agent nemůže přebírat práci od jiného.",
  "error.backend.routineFlowNotOnPath": "Tento agent ještě není součástí rutiny. Nejprve ho k rutině připojte.",
  "error.backend.routineFlowDuplicate": "Tito agenti už jsou v této rutině propojeni.",
  "error.backend.routineFlowCycle": "Toto propojení by vytvořilo smyčku.",
  "error.backend.routineFlowLinkLimit": "Rutina může mít nejvýše {limit} propojení.",
  "error.backend.agentWaitLimit":
    "Tento agent už má {count} otevřených čekání. Před otevřením dalšího některé zavřete pomocí openbot.close_wait.",
  "error.backend.agentWaitGone": "Toto čekání není otevřené. Agent ho zavřel, nebo ho někdo zrušil.",
  "error.backend.agentWaitOtherAgent":
    "Toto čekání je otevřené, ale patří jinému agentovi. Chcete-li ho zavřít, zavolejte openbot.close_wait znovu s agentId {agentId}.",
  "error.backend.agentWaitUnknown":
    "Žádné otevřené čekání nemá toto ID. Čekání je už zavřené, nebo je ID špatné. Výsledek uvádí otevřená čekání.",
  "error.backend.agentWaitNoRequest": "Čekání potřebuje zprávu pro pokračování. Tento krok nemá žádnou zprávu.",
  "error.backend.agentWaitOwnChatOnly":
    "Čekání otevřete ve svém vlastním chatu nebo ve vedlejším vlákně. Kanál ani konverzace ze zpráv nemůže čekat.",
  "error.backend.agentWaitNoteRequired": "Uveďte krátkou poznámku, na co se čeká.",
  "error.backend.agentWaitUnknownFields":
    "{fields}: není polem openbot.await_event. Uveďte pouze note a případně routineId. OpenBot vytvoří waitId a vrátí ho ve výsledku.",
  "error.backend.agentWaitRoutineGone": "Tento agent nemá žádnou rutinu s tímto ID.",
  "error.backend.agentWaitNoRoutine":
    "Čekání probudí pouze spuštění některé z vašich rutin, a vy žádnou rutinu nemáte. Vytvořte ji pomocí openbot.create_routine a potom čekání otevřete.",
  "error.backend.markUnreadRemoteUnsupported":
    "Označení zprávy jako nepřečtené je dostupné pouze pro agenty na tomto počítači.",
  "error.backend.messageDeleteUnsupported": "Tento server nepodporuje mazání zpráv.",
  "error.backend.messageDeleteNotFound": "Tato zpráva v chatu není.",
  "error.backend.messageDeleteBusy": "Tato zpráva je součástí probíhajícího zpracování. Smažte ji, až skončí.",
  "error.backend.messageDeleteForbidden": "Můžete mazat pouze zprávy, které jste sami odeslali.",
  "error.backend.messagePinNotFound": "Zpráva k připnutí v tomto chatu není.",
  "error.backend.messagePinLimit": "Tento chat má 50 připnutých zpráv. Než připnete další, některou odepněte.",
  "error.backend.routineFlowHandoffFailed": "Rutina nemohla předat práci tomuto agentovi.",
  "error.backend.routineFlowNoReport": "Předchozí agent skončil bez zprávy, takže se tento agent nespustil.",
  "error.backend.routineFlowEarlierAgentEnded":
    "Předchozí agent nedokončil svou práci, takže se tento agent nespustil.",
  "error.backend.mcpServerLimit": "OpenBot uchovává nejvýše {limit} MCP serverů.",
  "error.backend.mcpServerNameTaken": "MCP server s názvem {name} už existuje.",
  "error.backend.mcpServerInvalid": "OpenBot nemůže tuto konfiguraci MCP serveru uložit.",
  "error.backend.mcpHeaderNameInvalid":
    "Názvy hlaviček nesmějí obsahovat mezery ani znaky jako : ( ) /. Použijte název jako Authorization a klíč nebo token vložte do pole Hodnota.",
  "error.backend.mcpServerNoAnswer": "Server neodpověděl do {seconds} sekund.",
  "error.backend.mcpServerNoAnswerWithOutput": "Server neodpověděl do {seconds} sekund. Vypsal: {detail}",
  "error.backend.mcpSignInNotAccepted": "Server toto přihlášení nepřijal.",
  "error.backend.mcpSignInGrantRefused":
    "Server nepřijal přihlášení. Přihlaste se znovu. Pokud problém přetrvává, ujistěte se, že váš účet je na stejném webu nebo ve stejném regionu jako tato aplikace.",
  "error.backend.mcpSignInAccountRefused":
    "Server odmítl účet, kterým jste se přihlásili. Zkontrolujte, zda tento účet může službu používat. Chcete-li použít jiný účet, odhlaste se a přihlaste se znovu.",
  "error.backend.mcpSignInUnsavedAccountRefused":
    "Server tento účet odmítl. Zkontrolujte, zda má účet přístup, nebo v prohlížeči přepněte účet a zkuste to znovu.",
  "error.backend.mcpSignInClientRefused":
    "Přihlašovací server při dokončování přihlášení nepřijal OpenBot. Přihlaste se znovu: OpenBot se u serveru znovu zaregistruje.",
  "error.backend.googleSignInNeedsAccount":
    "Nejprve se přihlaste ke svému účtu OpenBot. OpenBot ho potřebuje k dokončení přihlášení přes Google.",
  "error.backend.googleSignInUnavailable": "OpenBot nemohl dokončit přihlášení přes Google. Zkuste to později.",
  "error.backend.googleSignInHostRemoved":
    "Tento OpenBot byl odebrán z vašeho účtu, takže nemůže dokončit přihlášení přes Google. Pro pokračování ho znovu připojte.",
  "error.backend.googleSignInOtherAccount":
    "Tento OpenBot patří k jinému účtu OpenBot. Chcete-li připojit aplikace Google, přihlaste se tímto účtem.",
  "error.backend.googleSignInServerDeleted":
    "Lokální server na tomto počítači byl smazán, takže nemůže dokončit přihlášení přes Google. Pro pokračování server obnovte.",
  "error.backend.googleMcpDailyLimit":
    "Služba {service} dosáhla dnešního limitu OpenBot pro tento účet Google. Zítra bude znovu fungovat.",
  "error.backend.googleMcpLimited": "Google nyní omezil používání služby {service}. Zkuste to později.",
  "error.backend.googleAppsLimitReached":
    "Služba {service} se zastavila: tento server vyčerpal svůj měsíční limit kreditů pro aplikace Google. Vlastník nebo správce může limit změnit v Nastavení serveru > Aplikace Google.",
  "error.backend.googleAppsNoCredits":
    "Služba {service} se zastavila: tento server nemá dostatek kreditů pro další volání aplikací Google. Vlastník nebo správce může kredity koupit v Nastavení serveru > Aplikace Google.",
  "error.backend.googleAppsBuyOnComputer":
    "Služba {service} se zastavila: tento server vyčerpal svá bezplatná volání aplikací Google pro tento měsíc a nemá dostatek kreditů na další. Nová bezplatná volání začnou příští měsíc. Na počítači může vlastník nebo správce koupit kredity v Nastavení serveru > Aplikace Google.",
  "error.backend.googleAppsCreditsUnavailable":
    "OpenBot nyní nemůže získat kredity pro volání služby {service}. Zkuste to později.",
  "error.backend.googleAppsMonthlyLimit":
    "Tomuto serveru nezbývají tento měsíc žádná placená volání aplikací Google. Přidejte kredity a zkuste to znovu.",
  "error.backend.googleCalendarWithheld":
    "Google tento požadavek odmítl: pravidlo ochrany dat Google chrání jeden nebo více kalendářů či událostí v něm. OpenBot toto pravidlo nemůže změnit. Chcete-li události přečíst, zkuste to znovu jen s hlavním kalendářem nebo kratším časovým rozsahem.",
  "error.backend.mcpSignInAppRefused":
    "Přihlašovací server nepřijal přihlašovací aplikaci tohoto serveru. Zkontrolujte client ID a client secret přihlašovací aplikace a přihlaste se znovu.",
  "error.backend.mcpSignInAppSecretMissing":
    "Přihlašovací server vyžaduje client secret. Zadejte client secret v přihlašovací aplikaci tohoto serveru a přihlaste se znovu.",
  "error.backend.mcpCommandNotFound": "Příkaz nenalezen: {command}",
  "error.backend.mcpPaperDesktopMissing":
    "OpenBot nemohl najít Paper. Nainstalujte Paper Desktop na počítač, na kterém běží OpenBot. Spusťte Paper Desktop, otevřete soubor a připojte se znovu. Nebo připojte aplikaci Paper Cloud, která funguje bez Paper Desktop.",
  "error.backend.mcpProviderLimit":
    "Tento agent může používat jen omezený počet MCP serverů. Chcete-li tento server použít, vypněte MCP server, který agent nepotřebuje.",
  "error.backend.mcpWorkingDirectoryConfined":
    "Agent v režimu Pouze pracovní prostor nemůže spustit MCP server v pracovní složce. Vymažte pracovní složku serveru, nebo v nastavení agenta zvolte Plný přístup.",
  "error.backend.mcpRegistrationRefused":
    "Přihlašovací server zatím nepřijímá OpenBot jako aplikaci. Příčinou není váš účet. Použijte jiný způsob připojení, například lokální MCP server.",
  "error.backend.mcpRegistrationUnavailable":
    "Přihlašovací server nemůže zaregistrovat OpenBot jako aplikaci. Příčinou není váš účet. Chcete-li se připojit, uložte tento server v Marketplace, Aplikace a potom k němu přidejte přihlašovací aplikaci.",
  "error.backend.mcpSignInAppNeeded":
    "Přihlašovací server nemůže zaregistrovat OpenBot jako aplikaci. Příčinou není váš účet. Chcete-li se připojit, otevřete tento server v Marketplace, Aplikace, klikněte na Otestovat připojení a potom přidejte přihlašovací aplikaci.",
  "error.backend.mcpSignInAbandonedGeneric": "Přihlášení bylo přerušeno.",
  "error.backend.mcpSignInForgotten": "Přihlášení k MCP bylo během průběhu zapomenuto.",
  "error.backend.mcpSignInAbandoned": "Přihlášení bylo přerušeno.",
  "error.backend.mcpSignInNoBrowser": "Toto přihlášení k MCP nemůže otevřít prohlížeč.",
  "error.backend.mcpSignInNotWebPage": "Přihlašovací adresa není webová stránka.",
  "error.backend.mcpSignInRequired": "Tento server vyžaduje přihlášení. Zvolte Přihlásit se a pokračujte v prohlížeči.",
  "error.backend.mcpSignInOnHost":
    "Tento server vyžaduje přihlášení. Přihlaste se k němu v OpenBot na hostitelském počítači.",
  "error.backend.mcpSignInRenewalUnreached":
    "OpenBot nyní nemohl obnovit přihlášení k tomuto serveru, protože jeho přihlašovací služba neodpověděla. Stále jste přihlášeni. Zkuste to znovu za několik minut.",
  "error.backend.mcpSignInNeedsHttps":
    "Tento server vyžaduje přihlášení a OpenBot se přihlašuje pouze přes https. Změňte URL na {url}.",
  "error.backend.mcpSignInOtherAddress":
    "Tento server se přihlašuje pouze na adrese {url}. Změňte URL na tuto adresu a přihlaste se znovu.",
  "error.backend.mcpSignInCancelled": "Přihlášení bylo zrušeno.",
  "error.backend.mcpSignInTimedOut": "Přihlášení nebylo v prohlížeči dokončeno.",
  "error.backend.mcpSignInReturnTaken":
    "Jiný program na tomto počítači blokuje návrat z přihlašovací stránky. Zavřete ostatní kopie OpenBot, restartujte OpenBot a přihlaste se znovu. Můžete se také přihlásit z mobilní aplikace OpenBot nebo na openbot.run/app.",
  "error.backend.mcpSignInRefused": "Přihlašovací stránka odmítla přístup. Přihlaste se znovu.",
  "error.backend.mcpSignInResponseTimedOut": "Odpověď přihlášení nedorazila včas.",
  "error.backend.mcpSignInMetadataUnreadable":
    "OpenBot nemohl přečíst přihlašovací údaje tohoto serveru. Zkontrolujte adresu serveru a zkuste to znovu.",
  "error.backend.mcpSignInAnswerUnreadable":
    "Přihlašovací server poslal odpověď, kterou OpenBot nemůže přečíst. Pokud vám služba poskytuje API klíč nebo token, přidejte ho v nastavení tohoto serveru a znovu otestujte připojení.",
  "error.backend.mcpSignInMetadataInvalid":
    "Tento server poslal přihlašovací údaje, které OpenBot nemůže použít. Server možná nezná svou vlastní adresu: v aplikaci, která server spouští, nastavte jeho URL a přihlaste se znovu. Nebo pokud vám služba poskytuje API klíč či token, přidejte ho v části Hlavičky a znovu otestujte připojení.",
  "error.backend.mcpServerExited":
    "Server se zastavil dříve, než odpověděl. Spusťte příkaz v terminálu, abyste viděli jeho chybu.",
  "error.backend.mcpServerExitedWithOutput": "Server se zastavil dříve, než odpověděl. Vypsal: {detail}",
  "error.backend.mcpServerExitedWithCode":
    "Server se zastavil s návratovým kódem {code} dříve, než odpověděl. Vypsal: {detail}",
  "error.backend.mcpServerExitedSilentlyWithCode":
    "Server se zastavil s návratovým kódem {code} dříve, než odpověděl, a nevypsal žádnou chybu. OpenBot ho spouští s menším počtem proměnných prostředí než terminál a mimo složku terminálu. Pokud potřebuje proměnnou, například API klíč, přidejte její název do Předávání proměnných prostředí: server pak hodnotu získá z počítače, kde běží OpenBot. Pokud čte soubory ze složky, nastavte Pracovní adresář na tuto složku: pak tento server dostanou pouze agenti Claude a Codex.",
  "error.backend.mcpServerDownloadFailed":
    "Server se nespustil, protože jeho stažení selhalo. Zkontrolujte připojení k internetu a zkuste to znovu.",
  "error.backend.mcpServerDownloadUnfinished":
    "Server se nespustil, protože jeho stažení neskončilo do {seconds} sekund. Žádný klíč ještě nebyl ověřen. Zkuste to znovu: už stažené části zůstanou zachovány.",
  "error.backend.mcpServerCaFileUnusable":
    "Server se nespustil, protože soubor certifikátu {path} chybí nebo není platný. Opravte nebo odstraňte řádek cafile v souboru .npmrc nebo .bunfig.toml v domovské složce počítače, na kterém běží OpenBot, a zkuste to znovu.",
  "error.backend.mcpServerFailedToStart": "Server se nespustil: {reason}",
  "error.backend.mcpServerProgramMissing":
    "OpenBot nemohl spustit MCP server {name}, protože jeho program není nainstalovaný na počítači, kde běží OpenBot. Nainstalujte na daný počítač aplikaci, která {name} poskytuje, nebo {name} vypněte v Marketplace, Aplikace.",
  "error.backend.mcpServerToolNameUnsupported":
    "Poskytovatel {provider} nemůže používat MCP server {name}, protože nepřijímá název nástroje {tool}. Ostatní poskytovatelé mohou {name} nadále používat.",
  "error.backend.mcpServerToolSchemaUnsupported":
    "Poskytovatel {provider} nemůže používat MCP server {name}, protože jeho nástroj {tool} má formát vstupu, který {provider} nepodporuje. Agenti na {provider} pracují bez {name}. Agenti s jinými poskytovateli ho mohou nadále používat.",
  "error.backend.mcpServerToolsLeftOut":
    "Poskytovatel {provider} nepřijímá tyto nástroje MCP serveru {name}: {tools}. Jeho ostatní nástroje fungují. Agenti s jinými poskytovateli mohou používat všechny.",
  "error.backend.mcpServerToolCheckPending":
    "Agenti na {provider} v tomto chatu nepoužívají MCP server {name}, protože {name} včas neposlal seznam svých nástrojů. Pozdější chat může {name} použít, jakmile OpenBot jeho nástroje zkontroluje.",
  "error.backend.mcpServerStartAbandoned":
    "Poskytovatel {provider} přestal čekat před spuštěním serveru, takže jeho agenti nezískají nástroje tohoto serveru.",
  "error.backend.mcpServerStoppedDuringCall": "MCP server se zastavil dříve, než na toto volání odpověděl.",
  "error.backend.mcpToolSchemaRefused":
    "Jeho nástroj {tool} má formát vstupu, který tento poskytovatel neumí přečíst. Agenti u jiných poskytovatelů tento server stále dostanou.",
  "error.backend.mcpServerToolFormatRefusedByModel":
    "Model agenta OpenCode neumí přečíst formát vstupu nástroje {tool} ze serveru {name}, takže agent v daném chatu pracuje bez {name}. Chcete-li používat {name}, vyberte jiný model a začněte nový chat.",
  "error.backend.mcpServerSignInForProvider":
    "Poskytovatel {provider} nemohl použít MCP server {name}, protože server vyžaduje přihlášení. Otevřete {name} v Marketplace, Aplikace a zvolte Přihlásit se.",
  "error.backend.mcpServerKeyForProvider":
    "Poskytovatel {provider} nemohl použít MCP server {name}, protože server vyžaduje klíč. Otevřete {name} v Marketplace, Aplikace, zvolte Upravit a zadejte správný klíč v části Hlavičky.",
  "error.backend.mcpServerFailedForProvider":
    "Poskytovatel {provider} nemohl spustit MCP server {name}. Otevřete {name} v Marketplace, Aplikace a zvolte Otestovat připojení pro zjištění příčiny.",
  "error.backend.mcpServerFailedInProvider":
    "Poskytovatel {provider} nemohl spustit MCP server {name}. Jeho nástroje nejsou pro {provider} dostupné. Poskytovatel {provider} spouští server sám, takže test připojení v OpenBot může projít. Pro nový pokus začněte nový chat.",
  "error.backend.mcpServerRateLimitedInProvider":
    "Poskytovatel {provider} nemohl spustit MCP server {name}, protože server dostal příliš mnoho požadavků. Počkejte několik minut a pro nový pokus začněte nový chat.",
  "error.backend.mcpServerTimedOutInProvider":
    "Poskytovatel {provider} nemohl spustit MCP server {name}, protože server včas neodpověděl. Pro nový pokus začněte nový chat.",
  "error.backend.mcpServerUnavailableInProvider":
    "Poskytovatel {provider} nemohl spustit MCP server {name}, protože server nyní není dostupný. Počkejte několik minut a pro nový pokus začněte nový chat.",
  "error.backend.mcpServerUnreachableInProvider":
    "Poskytovatel {provider} se nemohl spojit s MCP serverem {name}. Otevřete {name} v Marketplace, Aplikace a ujistěte se, že je jeho adresa správná a že server běží. Pak pro nový pokus začněte nový chat.",
  "error.backend.mcpServerNoToolListInProvider":
    "Poskytovatel {provider} se spojil s MCP serverem {name}, ale nedostal seznam použitelných nástrojů. Ujistěte se, že aplikace, která server spouští, je otevřená, připravená a aktuální. Počkejte minutu a odešlete novou zprávu.",
  "error.backend.mcpServerAccessRefusedInProvider":
    "Poskytovatel {provider} nemohl spustit MCP server {name}, protože server odmítl přístup. Otevřete ho v Marketplace, Aplikace a přihlaste se znovu nebo zkontrolujte jeho klíč. Váš účet možná tento server nemůže používat.",
  "error.backend.mcpServerSignInNotRenewedInProvider":
    "Poskytovatel {provider} nemohl spustit MCP server {name}, protože OpenBot nemohl obnovit přihlášení. Pokud se toto varování vrátí, otevřete server v Marketplace, Aplikace, zvolte Odhlásit se a přihlaste se znovu.",
  "error.backend.mcpServerAddressUnusableInProvider":
    "Poskytovatel {provider} nemohl spustit MCP server {name}, protože jeho adresa nevrátila použitelnou odpověď. Otevřete server v Marketplace, Aplikace a zkontrolujte jeho adresu.",
  "error.backend.mcpServerNotStartedInProvider":
    "Poskytovatel {provider} nemohl spustit MCP server {name}, takže jeho nástroje nejsou dostupné. Poskytovatel {provider} to zkusí znovu při pozdější zprávě. Pokud se toto varování vrátí, agent s jiným poskytovatelem může server případně použít.",
  "error.backend.mcpServerLastStartFailed":
    "Test prošel, ale poslední spuštění poskytovatelem {provider} selhalo. Pro nový pokus odešlete novou zprávu. Důvod: {reason}",
  "error.backend.mcpServerAnswerRefusedByProvider":
    "Poskytovatel {provider} nemůže používat MCP server {name}, protože nepřijímá odpověď serveru. Nový chat nepomůže. Agenti s jinými poskytovateli ho mohou případně použít.",
  "error.backend.mcpServerAnswerRefusedAtLastStart":
    "Při posledním spuštění MCP serveru {name} poskytovatel {provider} nepřijal odpověď serveru. Agenti s jinými poskytovateli ho mohou případně použít.",
  "error.backend.mcpServerToolRefusedByProvider":
    "Poskytovatel {provider} nemůže používat MCP server {name}, protože nepřijímá formát nástroje {tool}. Nový chat nepomůže. Agenti s jinými poskytovateli ho mohou případně použít.",
  "error.backend.mcpServerProgramNotFoundForProvider":
    "Poskytovatel {provider} nemohl spustit MCP server {name}, protože OpenBot nenašel jeho program. Pro nový pokus začněte nový chat. Pokud se stále nespustí, otevřete {name} v Marketplace, Aplikace, zvolte Upravit a zkontrolujte jeho příkaz.",
  "error.backend.mcpServerNameConflictForProvider":
    "Poskytovatel {provider} nemůže používat MCP server {name}, protože jiný MCP server má pro {provider} stejný název. Otevřete {name} v Marketplace, Aplikace, zvolte Upravit a dejte mu jiný název.",
  "error.backend.mcpServerWorkingDirectoryForProvider":
    "Poskytovatel {provider} nemůže spustit MCP server {name}, protože {provider} neumí spustit server v pracovní složce. Agenti s jinými poskytovateli mohou {name} nadále používat.",
  "error.backend.mcpServerWorkingDirectoryConfinedForProvider":
    "Poskytovatel {provider} nemohl spustit MCP server {name}, protože agent v režimu Pouze pracovní prostor nemůže spustit MCP server v pracovní složce. Vymažte pracovní složku serveru {name}, nebo v nastavení agenta zvolte Plný přístup.",
  "error.backend.mcpServerOverLimitForProvider":
    "Agenti na {provider} nedostanou MCP server {name}, protože mohou používat jen omezený počet MCP serverů. Chcete-li {name} použít, vypněte MCP server, který agenti nepotřebují.",
  "error.backend.mcpServerConnectionForProvider":
    "Poskytovatel {provider} nemohl použít MCP server {name}, protože OpenBot nemohl připravit jeho připojení. Restartujte OpenBot a zkuste to znovu.",
  "error.backend.githubToolsNotStarted":
    "Poskytovatel {provider} nemohl získat nástroje GitHub, protože GitHub neodpověděl. Otevřete GitHub v Marketplace, Aplikace a v případě výzvy ho znovu připojte. Pak pro nový pokus začněte nový chat.",
  "error.backend.computerUseNotStarted":
    "Poskytovatel {provider} nemohl spustit Ovládání počítače, takže agenti nyní nemohou používat jiné aplikace. Pro nový pokus začněte nový chat. Pokud selže znovu, restartujte OpenBot a zkontrolujte nastavení v Nastavení, Ovládání počítače.",
  "error.backend.computerUseNotStartedInMainChat":
    "Ovládání počítače se pro agenta {agent} v hlavním chatu nespustilo, takže tento agent tam nemůže používat jiné aplikace. Pro nový pokus začněte s tímto agentem nový chat. Pokud selže znovu, restartujte OpenBot a zkontrolujte Nastavení, Ovládání počítače.",
  "error.backend.computerUseNotStartedInThread":
    "Ovládání počítače se pro agenta {agent} ve vlákně „{thread}“ nespustilo, takže tento agent tam nemůže používat jiné aplikace. Pro nový pokus začněte nový chat nebo vlákno. Pokud selže znovu, restartujte OpenBot a zkontrolujte Nastavení, Ovládání počítače.",
  "error.backend.mcpAppReconnect":
    "{name} v ChatGPT vás žádá o nové přihlášení. Znovu připojte {name} v ChatGPT a pak se agenta zeptejte znovu.",
  "error.backend.mcpAppNeedsAccess":
    "Agent nemá potřebný přístup k {name} v ChatGPT. Připojte {name} v ChatGPT a pak se agenta zeptejte znovu.",
  "error.backend.mcpAppAutoReview":
    "Tato aplikace ChatGPT nefunguje, když má agent nastaveno Nejprve se zeptat nebo Plný přístup. Aplikace vyžaduje automatickou kontrolu schválení Codex, kterou OpenBot zatím nepodporuje. Můžete v nastavení agenta zkusit nastavit Přístup na Pouze pracovní prostor a pak se agenta zeptat znovu.",
  "error.backend.codexAutoReviewRequired":
    "Zásady Codex vaší organizace vyžadují automatickou kontrolu. Akce tohoto agenta schvaluje nebo zamítá Codex, takže se vás OpenBot předem neptá.",
  "error.backend.mcpServerSignInPage":
    "MCP server {name} vás požádal o přihlášení na webové stránce. OpenBot tuto stránku za server neotevírá, takže žádost odmítl. Otevřete {name} v Marketplace, Aplikace, přihlaste se a pak se agenta zeptejte znovu.",
  "error.backend.mcpServerRequestDeclined":
    "MCP server {name} požádal o něco, co OpenBot neumí zobrazit, takže to OpenBot odmítl.",
  "error.backend.mcpRequestDeclined": "MCP server požádal o něco, co OpenBot neumí zobrazit, takže to OpenBot odmítl.",
  "error.backend.mcpOAuthProxyUnavailable":
    "OpenBot nemohl spustit své lokální přihlašovací připojení pro tento server. Restartujte OpenBot a zkuste to znovu.",
  "error.backend.mcpOAuthProxyBusy":
    "OpenBot nyní odesílá na MCP servery jiné velké požadavky. Počkejte na jejich dokončení a odešlete tento požadavek znovu.",
  "error.backend.mcpOAuthSignInNeeded":
    "Přihlášení k tomuto MCP serveru skončilo. Uživatel se k němu musí v OpenBot znovu přihlásit.",
  "error.backend.mcpOAuthRenewalFailed":
    "OpenBot nyní nemohl obnovit přihlášení k tomuto MCP serveru. Přihlášení zůstává zachováno a další požadavek to zkusí znovu. Pokud chyba přetrvává, uživatel se může ze serveru v OpenBot odhlásit a znovu přihlásit.",
  "error.backend.mcpOAuthRequestRefused":
    "MCP server tento požadavek odmítl, ale přihlášení k němu je stále aktivní. Účet možná nemůže tento nástroj používat, nebo přihlášení neudělilo veškerý potřebný přístup. Uživatel může zkontrolovat tarif a přístup účtu u dané služby, nebo se k serveru v OpenBot přihlásit znovu a povolit veškerý požadovaný přístup.",
  "error.backend.mcpOAuthRequestTooLarge":
    "Tento požadavek je příliš velký na to, aby ho OpenBot mohl odeslat na MCP server. OpenBot v jednom požadavku odešle nejvýše {limit} MB a soubor v požadavku je přibližně o třetinu větší než soubor na disku. Řekněte uživateli, aby použil menší soubor, nebo soubor nahrál na webu služby.",
  "error.backend.mcpOAuthScopeNeeded":
    "MCP server pro tento požadavek potřebuje širší přístup, než poskytuje stávající přihlášení. Přihlášení zůstává zachováno pro ostatní nástroje. Uživatel se musí k serveru v OpenBot znovu přihlásit a povolit požadovaný přístup.",
  "error.backend.mcpApprovalDeclined":
    "Uživatel tuto akci v OpenBot neschválil, takže ji aplikace neprovedla. Nezkoušejte to znovu, pokud o to uživatel nepožádá.",
  "error.backend.mcpApprovalClosed":
    "Schválení pro tuto akci se zavřelo dříve, než uživatel odpověděl, takže ji aplikace neprovedla. Než to zkusíte znovu, zeptejte se uživatele.",
  "error.backend.mcpApprovalNobodyAnswers":
    "Tato aplikace vyžaduje pro tuto akci schválení uživatele, ale v této konverzaci nikdo schválení nemůže potvrdit – například v chatovací aplikaci nebo když OpenBot nedokáže určit, který chat volání provedl. Aplikace akci neprovedla. Požádejte uživatele, aby ji provedl v chatu OpenBot nebo přímo v samotné aplikaci.",
  "error.backend.googleItemsWithheld":
    "Google z tohoto výsledku zadržel jednu nebo více položek kvůli pravidlu ochrany dat a žádné schválení je neuvolnilo. Neznamená to, že nic neodpovídalo. Řekněte uživateli, že některé položky chybějí. Nezkoušejte to znovu, pokud o to uživatel nepožádá. V chatu OpenBot může Google uživatele požádat o schválení, ale stále může položky zadržet kvůli pravidlu jeho organizace. Uživatel může položky otevřít přímo v aplikaci Google.",
  "error.backend.mcpOAuthScopeUnavailable":
    "MCP server pro tento požadavek potřebuje širší přístup, než může poskytnout přihlášení přes OpenBot. Přihlášení zůstává zachováno pro ostatní nástroje a nové přihlášení tento přístup nezíská. Uživatel může tuto akci provést přímo v aplikaci, například na jejím webu, nebo si v OpenBot uložit vlastní přihlašovací aplikaci pro tento server.",
  "error.backend.mcpCallNoAnswer":
    "Server neodpověděl do {seconds} sekund. Akce už mohla proběhnout. Než nástroj zavoláte znovu, zkontrolujte výsledek.",
  "error.backend.mcpApprovalUnavailable":
    "Tato aplikace vyžaduje pro tuto akci schválení uživatele, ale tento agent zatím schválení neumí zobrazit. Nic se nezměnilo. Uživatel může tuto akci provést přímo v aplikaci, například na jejím webu.",
  "error.backend.mcpServerUnreachable": "OpenBot se nemohl spojit se serverem. Zkontrolujte URL a svou síť.",
  "error.backend.mcpServerUnreachableAt":
    "Počítač, na kterém běží OpenBot, se nemohl připojit k {host}. Ujistěte se, že tuto adresu neblokuje firewall, VPN, proxy ani DNS filtr na daném počítači.",
  "error.backend.mcpServerCertificateUntrusted":
    "OpenBot nedůvěřuje bezpečnostnímu certifikátu tohoto serveru. Ujistěte se, že mu počítač, na kterém běží OpenBot, důvěřuje. Pokud jste mu důvěru udělili až po spuštění OpenBot, ukončete OpenBot na daném počítači a otevřete ho znovu.",
  "error.backend.mcpLocalServerOff":
    "Na adrese {address} na tomto počítači žádný server neodpovídá. Spusťte server nebo ho zapněte v aplikaci, která ho provozuje, a zkuste to znovu.",
  "error.backend.mcpServerBlocked":
    "Tento počítač zablokoval připojení k serveru. Zkontrolujte firewall nebo bezpečnostní software a zkuste to znovu.",
  "error.backend.mcpServerCookieCheck":
    "Tento server vyžaduje kontrolu prohlížeče, která ukládá soubor cookie. OpenBot tento soubor cookie nemůže uchovat, takže se nemůže připojit. Požádejte vlastníka serveru o odebrání této kontroly pro danou adresu, nebo použijte jinou adresu.",
  "error.backend.mcpServerIncompatible":
    "Na této adrese něco odpovědělo, ale ne jako MCP server přes Streamable HTTP. Zkontrolujte URL a aktualizujte aplikaci, která server spouští.",
  "error.backend.mcpServerNoToolList":
    "Server odpověděl, ale neposkytl seznam nástrojů, které OpenBot může použít. Ujistěte se, že aplikace, která server spouští, je otevřená, připravená a aktuální, a otestujte připojení znovu.",
  "error.backend.mcpServerKeyNotAccepted": "Server nepřijal API klíč. Zkontrolujte klíč a zkuste to znovu.",
  "error.backend.mcpRemoteBridge":
    "{reason} Tento příkaz spouští most mcp-remote. Zvolte raději Streamable HTTP s adresou URL {url} a OpenBot vás přihlásí.",
  "error.backend.oauthNotHttps":
    "Koncový bod OAuth {origin} nepoužívá https, takže přihlašovací údaje nebyly odeslány.",
  "error.backend.oauthTooManyRedirects": "Koncový bod OAuth přesměroval příliš mnohokrát.",
  "error.backend.oauthRedirectOrigin":
    "Koncový bod OAuth přesměroval na {origin}, takže přihlašovací údaje nebyly předány.",
  "error.backend.oauthTimedOut": "Z koncového bodu OAuth {origin} včas nedorazila odpověď.",
  "error.backend.oauthResponseTooLarge": "Koncový bod OAuth {origin} poslal příliš velkou odpověď.",
  "error.backend.oauthResponseUnreadable": "Odpověď koncového bodu OAuth {origin} se nepodařilo přečíst.",
  "error.backend.mcpOAuthPrivateEndpoint":
    "Koncový bod OAuth {origin} je v privátní síti, ale MCP server je veřejný, takže přihlašovací údaje nebyly odeslány.",
  "error.backend.sidebarSectionLimit": "Server může mít nejvýše {limit} sekcí postranního panelu.",
  "error.backend.sectionNameRequired": "Název sekce je povinný.",
  "error.backend.sectionNameTooLong": "Název sekce je příliš dlouhý.",
  "error.backend.sidebarFolderTooDeep": "Složky mohou být vnořené nejvýše do tří úrovní.",
  "error.backend.sidebarFolderMoveInvalid": "Tuto složku nelze přesunout sem.",
  "error.backend.libraryFolderName": "Název složky musí mít 1 až {limit} znaků.",
  "error.backend.libraryFolderLimit": "Server může mít nejvýše {limit} složek Knihovny.",
  "error.backend.libraryFolderFileLimit": "Ve složkách Knihovny je příliš mnoho souborů.",
  "error.backend.libraryFolderTooDeep": "Složky Knihovny mohou být vnořené nejvýše do {limit} úrovní.",
  "error.backend.libraryFolderGone": "Složka neexistuje nebo už byla smazána.",
  "error.backend.libraryFolderOtherAgent": "Soubor lze vložit pouze do složky jeho agenta.",
  "error.backend.libraryFolderMoveInvalid": "Tato složka sem nemůže být přesunuta.",
  "error.backend.dashboardCardLimit": "Nástěnka může obsahovat nejvýše {limit} karet.",
  "error.backend.dashboardCardGone": "Karta neexistuje nebo už byla odebrána.",
  "error.backend.customWidgetLimit": "Tento server může mít nejvýše {limit} widgetů na ploše.",
  "error.backend.customWidgetGone": "Widget neexistuje nebo už byl odebrán.",
  "error.backend.customWidgetPictureGone": "Obrázek widgetu neexistuje nebo už byl nahrazen.",
  "error.backend.dashboardCardSize": "Karta nemůže mít tuto velikost.",
  "error.backend.dashboardChart": "Graf na kartě není platný.",
  "error.backend.dashboardContent": "Název nebo obsah karty je prázdný nebo příliš dlouhý.",
  "error.backend.dashboardRefresh": "Automatická aktualizace vyžaduje příkaz a interval od 10 sekund do 1 dne.",
  "error.backend.dashboardTabLimit": "Nástěnka může obsahovat nejvýše {limit} záložek.",
  "error.backend.dashboardTabGone": "Záložka neexistuje nebo už byla smazána.",
  "error.backend.dashboardTabAccess":
    "Tato záložka obsahuje karty agentů, které nemůžete používat. Požádejte správce o její úpravu.",
  "error.backend.dashboardPageLimit": "Nástěnka může obsahovat nejvýše {limit} stránek.",
  "error.backend.dashboardPageGone": "Stránka neexistuje nebo už byla odebrána.",
  "error.backend.dashboardPagePublishUnavailable": "Pro publikování stránky se přihlaste do OpenBot.",
  "error.backend.dashboardPageContent":
    "Název nebo text stránky je prázdný nebo příliš dlouhý, případně její zdroje nebo rutina nejsou platné.",
  "error.backend.dashboardPageMasked":
    "OpenBot při zobrazování stránky skrývá tajné údaje a skryl by část textu pole {field} na řádku {line}, znak {column}. Součástí slova nebo barvy tam může být uložené heslo, PIN či klíč, nebo tam pole může mít tajný název jako key. Tuto část upravte a stránku zapište znovu.",
  "error.backend.workflowFolderLimit": "Server může mít nejvýše {limit} složek workflow.",
  "error.backend.workflowFolderPlacementLimit": "Ve složkách je příliš mnoho workflow.",
  "error.backend.sectionNameDuplicate": "Názvy sekcí musí být jedinečné.",
  "error.backend.directMessageRequired": "Nejprve napište zprávu.",
  "error.backend.directMessageTooLong": "Přímá zpráva může mít nejvýše {limit} znaků.",
  "error.backend.directMessageSelf": "Nemůžete poslat přímou zprávu sami sobě.",
  "error.backend.readBoundaryUnavailable": "Hranice přečtení už není dostupná.",
  "error.backend.sharedFileOutside": "Sdílený soubor musí být uvnitř sdílené složky.",
  "error.backend.sharedPathIsFolder": "Sdílená cesta je složka, nikoli soubor.",
  "error.backend.pathIsFolder":
    "Tento odkaz vede na složku, nikoli na soubor. Požádejte agenta o odkaz na soubor ve složce.",
  "error.backend.spreadsheetTooLarge": "Tento sešit je příliš velký pro úpravy zde. Otevřete ho v jiné aplikaci.",
  "error.backend.spreadsheetSheetMissing": "Tento list už v sešitu není. Otevřete soubor znovu.",
  "error.backend.spreadsheetEditFailed": "OpenBot nemohl tento sešit upravit.",
  "error.backend.sharedPathNotFile": "Sdílená cesta není soubor.",
  "error.backend.workspaceFileOutside": "Soubor pracovního prostoru musí být uvnitř pracovního prostoru agenta.",
  "error.backend.workspacePathNotFile": "Cesta v pracovním prostoru není soubor.",
  "error.backend.workspacePathNotDirectory": "Cesta v pracovním prostoru není složka.",
  "error.backend.workspacePathMissing": "Na cestě {path} v pracovním prostoru agenta {root} nic neexistuje.",
  "error.backend.workspacePathMissingForMember": "Na cestě {path} v pracovním prostoru agenta nic neexistuje.",
  "error.backend.useChannelTaskControls": "Pro toto přiřazení použijte ovládací prvky úkolů kanálu.",
  "error.backend.editFinished": "Tato úprava už skončila.",
  "error.backend.editCancelled": "Tato úprava byla zrušena, takže zpráva si ponechala původní text.",
  "error.backend.editSaved": "Tato úprava už byla uložena.",
  "error.backend.editSavedDifferent": "Tato úprava už byla uložena s jiným obsahem. Vaše změny nebyly uloženy.",
  "error.backend.useChannelTaskControlsWork": "Pro práci v kanálu použijte ovládací prvky úkolů kanálu.",
  "error.backend.steerTurnChanged": "Aktivní zpracování se změnilo dříve, než bylo možné tuto zprávu nasměrovat.",
  "error.backend.steerUnsupported":
    "Tento poskytovatel neumí nasměrovat probíhající zpracování. Vaše zpráva zůstává ve frontě.",
  "error.backend.steerRoutineRun": "Právě běží rutina. Vaše zpráva zůstává ve frontě a spustí se po dokončení rutiny.",
  "error.backend.steerQueuedOnly": "Nasměrovat lze pouze zprávy ve frontě.",
  "error.backend.promptInactive": "Tato výzva už není aktivní.",
  "error.backend.promptAnswerMismatch": "Odpověď na výzvu neodpovídá aktivní otázce.",
  "error.backend.promptChoiceOnly": "Tato otázka přijímá pouze uvedené možnosti. Odpovězte jednou z nich.",
  "error.backend.promptTooManyChoices": {
    one: "Tato otázka přijímá pouze {count} volbu. Odeberte ostatní a odešlete odpověď znovu.",
    few: "Tato otázka přijímá nejvýše {count} volby. Některé odeberte a odešlete odpověď znovu.",
    many: "Tato otázka přijímá nejvýše {count} volby. Některé odeberte a odešlete odpověď znovu.",
    other: "Tato otázka přijímá nejvýše {count} voleb. Některé odeberte a odešlete odpověď znovu.",
  },
  "error.backend.uiBlockAnswerInvalid": "Tato odpověď neodpovídá bloku agenta.",
  "error.backend.uiBlockActionNotAllowed": "Tuto akci může zvolit pouze vlastník nebo správce serveru.",
  "error.backend.approvalInactive": "Toto schválení už není aktivní.",
  "error.backend.approvalOwnerOnly": "Tuto akci může schválit pouze vlastník serveru.",
  "error.backend.feedbackNeedsPhone":
    "Toto hlášení může odeslat pouze mobilní aplikace OpenBot, protože přikládá verzi telefonu a protokol podpory. Otevřete tento chat v telefonu. Pokud tuto zprávu vidíte i tam, aktualizujte mobilní aplikaci.",
  "error.backend.takeoverInactive": "Toto převzetí prohlížeče už není aktivní.",
  "error.backend.authSubmitting": "Odesílání ověření už probíhá.",
  "error.backend.apiKeyListFailed": "OpenBot nemohl načíst uložené API klíče.",
  "error.backend.apiKeySaveFailed": "OpenBot nemohl uložit API klíč. Zkuste to znovu.",
  "error.backend.apiKeySaving": "API klíč se už ukládá.",
  "error.backend.apiKeyAnswerUnreadable":
    "OpenBot nemohl přečíst API klíč. Zadejte klíč o délce nejvýše 8 000 znaků a vyberte, kdo ho může používat.",
  "error.backend.vaultItemSaving": "Položka Trezoru se už ukládá.",
  "error.backend.authRequestInactive": "Tento požadavek na zabezpečené ověření už není aktivní.",
  "error.backend.secureAuthUnavailable": "Zabezpečené ověření není k dispozici.",
  "error.backend.browserUrlRequired": "Adresa URL prohlížeče je povinná.",
  "error.backend.browserUrlTooLong": "Adresa URL prohlížeče je příliš dlouhá.",
  "error.backend.browserTabLimit": "Prohlížeč může mít otevřeno nejvýše {limit} karet.",
  "error.backend.browserProfileMissing":
    "Profil prohlížeče tohoto agenta už neexistuje. Vyberte jiný profil v nastavení agenta.",
  "error.backend.browserProfileNotFound": "Tento profil prohlížeče už neexistuje.",
  "error.backend.browserProfileNameTaken": "Profil prohlížeče s tímto názvem už existuje.",
  "error.backend.browserSessionInUse": "Tuto relaci prohlížeče stále používá některá karta. Zkuste to znovu.",
  "error.backend.browserProfileLimit": "Můžete mít nejvýše {limit} profilů prohlížeče.",
  "error.backend.browserProxyNotFound": "Toto proxy už neexistuje.",
  "error.backend.browserProxyAddressInvalid":
    "Zadejte adresu proxy, například socks5://host:1080 nebo http://user:password@host:3128.",
  "error.backend.browserProxyLimit": "Můžete mít nejvýše {limit} proxy serverů.",
  "error.backend.browserProxyTaken": "Proxy s touto adresou už existuje.",
  "error.backend.browserProxyChanged": "Toto proxy se po otevření změnilo. Zkontrolujte ho a zkuste to znovu.",
  "error.backend.browserProxyUnreachable": "Proxy {name} neodpovídá, takže se stránka neotevřela.",
  "error.backend.browserProxySignInRefused": "Proxy {name} odmítlo přihlášení, takže se stránka neotevřela.",
  "error.backend.browserSystemProxyFailed":
    "Proxy v nastavení počítače, na kterém běží OpenBot, neodpovídá nebo odmítlo připojení, takže se stránka neotevřela. Zkontrolujte nastavení proxy daného počítače.",
  "error.backend.browserSystemProxyOrSiteClosed":
    "Web nebo proxy v nastavení počítače, na kterém běží OpenBot, ukončilo připojení bez odpovědi, takže se stránka neotevřela. Pokud se neotevírá žádný web, zkontrolujte nastavení proxy daného počítače.",
  "error.backend.browserProfileProxyOrSiteClosed":
    "Web nebo proxy tohoto profilu prohlížeče ukončilo připojení bez odpovědi, takže se stránka neotevřela. Pokud se neotevírá žádný web, zkontrolujte proxy profilu.",
  "error.backend.browserProxyComputerUnreachable":
    "Počítač, který tento profil používá, neodpovídá, takže se stránka neotevřela.",
  "error.backend.browserProxyMemberComputerOffline":
    "Počítač uživatele {name} je offline, takže se stránka neotevřela. Otevřete OpenBot na daném počítači. Vlastník nebo správce může také změnit proxy tohoto profilu prohlížeče na Automaticky.",
  "error.backend.browserProxyComputerOffline":
    "Počítač, který tento profil používá, je offline, takže se stránka neotevřela. Otevřete OpenBot na daném počítači. Vlastník nebo správce může také změnit proxy tohoto profilu prohlížeče na Automaticky.",
  "error.backend.browserProxyComputerSiteNotFound":
    "Počítač, který tento profil používá, nemůže tento web najít, takže se stránka neotevřela. Zkontrolujte adresu. Pokud se neotevírá žádný web, zkontrolujte připojení k internetu daného počítače.",
  "error.backend.browserProxyComputerSiteNoAnswer":
    "Tento web neodpovídá počítači, který tento profil používá, takže se stránka neotevřela. Zkuste to později. Pokud se neotevírá žádný web, zkontrolujte připojení k internetu daného počítače.",
  "error.backend.browserProxyComputerLocalAddress":
    "Počítač, který tento profil používá, otevírá pouze veřejné weby. Neotevírá adresy v lokální síti, takže se stránka neotevřela.",
  "error.backend.browserCertificateUntrusted":
    "Bezpečnostní certifikát tohoto webu není důvěryhodný, takže se stránka neotevřela.",
  "error.backend.browserPageKeptOpen":
    "Tato stránka zůstala otevřená: obsahuje neuložené změny. Uložte je, nebo zavřením karty je zahoďte.",
  "error.backend.browserLowMemory":
    "Tomuto serveru dochází paměť, takže prohlížeč nemůže otevřít další kartu. Zavřete některou kartu nebo počkejte, až ostatní agenti skončí.",
  "error.backend.browserLowMemoryComputer":
    "Tomuto počítači dochází paměť, takže prohlížeč nemůže otevřít další kartu. Zavřete některou kartu nebo počkejte, až ostatní agenti skončí.",
  "error.backend.browserNoMemory":
    "Tomuto serveru téměř došla paměť, takže prohlížeč nyní nemůže otevřít kartu. Počkejte, až ostatní agenti skončí, a zkuste to znovu.",
  "error.backend.browserNoMemoryComputer":
    "Tomuto počítači téměř došla paměť, takže prohlížeč nyní nemůže otevřít kartu. Počkejte, až ostatní agenti skončí, a zkuste to znovu.",
  "error.backend.browserProcessLimit":
    "Prohlížeč nemohl tuto stránku spustit, pravděpodobně protože tento server dosáhl limitu {limit} procesů a vláken. Požádejte vlastníka serveru o zvýšení tohoto limitu, například limitu procesů jeho kontejneru, a poté restartujte OpenBot. {detail}",
  "error.backend.browserOpenFailed": "Nepodařilo se otevřít {url}: {reason}",
  "error.backend.popupSecureInput":
    "Vyskakovací okna jsou během zabezpečeného zadávání zablokovaná. Dokončete nebo zrušte zabezpečené zadávání a zkuste to ze stránky znovu.",
  "error.backend.popupUnsupportedType":
    "Tento typ vyskakovacího okna není podporován. Použijte běžný odkaz nebo tlačítko pro přihlášení na stránce.",
  "error.backend.popupUnsupportedAddress":
    "Toto vyskakovací okno používá nepodporovanou adresu. Použijte možnost přihlášení přes HTTP nebo HTTPS na stránce.",
  "error.backend.popupTabLimit":
    "Byl dosažen limit karet prohlížeče. Zavřete některou kartu a zkuste to ze stránky znovu.",
  "error.backend.popupLoadFailed": "Vyskakovací okno se nepodařilo načíst. Zkuste přihlášení znovu z původní stránky.",
  "error.backend.browserTabNotFound": "Karta prohlížeče nebyla nalezena.",
  "error.backend.authActive": "Ověření je už aktivní.",
  "error.backend.authWebPageRequired": "Zabezpečené ověření vyžaduje HTTP nebo HTTPS.",
  "error.backend.authDigitsRange": "Ověřovací kódy vyžadují 4–12 číslic.",
  "error.backend.authExpired": "Platnost požadavku na ověření vypršela.",
  "error.backend.authDigitsRequired": "Zadejte požadovaný počet číslic.",
  "error.backend.authCodeRequired": "Zadejte celý kód.",
  "error.backend.browserViewProtected": "Náhled prohlížeče je během ověřování chráněný.",
  "error.backend.browserPreviewPageChanged": "Stránka prohlížeče se během náhledu změnila. Zkuste to znovu.",
  "error.backend.browserInputProtected": "Vstup prohlížeče je během ověřování chráněný.",
  "error.backend.browserClickMoved":
    "Na nic se nekliklo. Stránka posunula cíl, když se kurzor přiblížil, a kliknutí dopadlo na {element}. Pořiďte čerstvý snímek.",
  "error.backend.browserTypingFocusMoved":
    "Stránka přesunula fokus mimo cílové pole před psaním. Nic se nenapsalo. Pořiďte čerstvý snímek.",
  "error.backend.browserTypingFocusMovedWhileTyping":
    "Stránka přesunula fokus pryč před dopsáním celého textu. V poli je pouze první část textu. Pořiďte čerstvý snímek a před dalším psaním pole zkontrolujte.",
  "error.backend.browserScreenshotViewportCut":
    "Snímek obrazovky nemohl zachytit celou emulovanou zobrazovanou oblast, protože zobrazení prohlížeče během pořizování změnilo velikost. Pořiďte snímek znovu.",
  "error.backend.browserAppNotDrawing":
    "OpenBot přestal vykreslovat svá okna, takže prohlížeč nemůže pořídit snímek obrazovky. OpenBot se to pokusí opravit, až bude počítač odemčený a používaný. Zkuste to za minutu znovu. Pokud okno OpenBot zůstane zamrzlé, ukončete OpenBot a otevřete ho znovu.",
  "error.backend.browserTypingSubmitSkipped":
    "Text je v poli, ale stránka přesunula fokus pryč, takže klávesa Enter nebyla odeslána. Nepište text znovu. Pořiďte čerstvý snímek.",
  "error.backend.browserTypingTargetHidden":
    "Pole je skryté, takže se nic nenapsalo. Klikněte na ovládací prvek, který ho zobrazí (například okolní řádek nebo tlačítko), pořiďte čerstvý snímek a zkuste psát znovu.",
  "error.backend.browserTypingTargetNotFocusable":
    "Pole nyní nemůže přijmout fokus, takže se nic nenapsalo. Může být zakázané nebo za otevřeným dialogem. Pořiďte čerstvý snímek.",
  "error.backend.browserTypingValueRefused":
    "Pole nepřijalo text a ponechalo si původní hodnotu. Použijte formát {format}.",
  "error.backend.browserTypingReadOnly": "Pole je jen pro čtení a ponechalo si původní hodnotu.",
  "error.backend.browserTypingValueChanged":
    "Stránka po zadání hodnotu změnila. Před pokračováním přečtěte hodnotu pole.",
  "error.backend.browserTargetNoMatch":
    "Žádný prvek neodpovídá {target}. Pokud je prvek skrytý, klikněte nejprve na ovládací prvek, který ho zobrazí.",
  "error.backend.mcpServerHttpCredentials":
    "Server odpověděl {status}. Zkontrolujte API klíč nebo jiné přihlašovací údaje.",
  "error.backend.mcpServerHttpUrl":
    "Server odpověděl {status}. Zkontrolujte URL. Odkaz může být nesprávný, vypršel nebo byl smazán.",
  "error.backend.mcpServerTemporaryFailure": "Hostitel {host} má nyní problém. Zkuste to znovu za několik minut.",
  "error.backend.mcpServerBlocksNetwork":
    "Hostitel {host} blokuje připojení ze sítě počítače, na kterém běží OpenBot. Opětovné přihlášení nepomůže. Zkuste to později, nebo použijte jinou síť.",
  "error.backend.mcpServerBearerKey":
    "Tento server vyžaduje API klíč, nikoli přihlášení. V části Hlavičky nastavte klíč na Authorization a hodnotu na Bearer, mezeru a váš API klíč.",
  "error.backend.mcpSignInAppUrl": "Přihlašovací aplikace potřebuje platnou adresu URL serveru.",
  "error.backend.mcpSignInAppClientId": "Zadejte client ID přihlašovací aplikace.",
  "error.backend.mcpSignInAppIssuerChanged":
    "Přihlašovací server tohoto MCP serveru se změnil, takže mu OpenBot přihlašovací aplikaci neodeslal. Pokud je změna správná, odeberte přihlašovací aplikaci a přidejte ji znovu.",
  "error.backend.mcpSignInAppNoServer":
    "Před přidáním přihlašovací aplikace uložte tento MCP server jako server s URL.",
  "error.backend.mcpSignInAppUnavailable": "Tento počítač nemůže uchovávat přihlašovací aplikaci.",
  "error.backend.taskMoveRefused": "Jako úkol lze spustit pouze zprávu, kterou jste poslali jen tomuto agentovi.",
  "error.backend.archiveThreadsInUse": "Tato vlákna se znovu používají, takže zůstávají otevřená.",
  "error.backend.taskNotFound": "Tento úkol není dostupný.",
  "error.backend.taskClosed": "Tento úkol je zavřený. Pro odeslání zprávy ho znovu otevřete.",
  "error.backend.taskStillRunning": "Tento úkol stále běží. Počkejte, až se zastaví, a potom ho zavřete.",
  "error.backend.threadNotFound": "Toto vlákno není dostupné.",
  "error.backend.threadStillRunning": "Toto vlákno stále běží. Zastavte ho a zkuste to znovu.",
  "error.backend.threadArchived": "Toto vlákno je archivované. Pro odeslání zprávy ho obnovte.",
  "error.backend.threadTitleRequired": "Dejte vláknu krátký název.",
  "error.backend.threadOpenLimitReached":
    "Tento agent má {count} otevřených vláken. Archivujte některé vlákno a pak začněte nebo obnovte další.",
  "error.backend.threadRemoteUnsupported": "Vlákna jsou dostupná pouze pro agenty na tomto počítači.",
  "error.backend.branchSourceBusy": "Před rozvětvením tohoto chatu zastavte aktuální zpracování.",
  "error.backend.branchMessageNotFound": "Rozvětvit lze pouze z dokončené odpovědi agenta.",
  "error.backend.branchRemoteUnsupported": "Větve jsou dostupné pouze pro agenty na tomto počítači.",
  "error.backend.feedbackWithdrawRemoteUnsupported": "Chcete-li toto hlášení odebrat, požádejte o to agenta.",
  "error.backend.threadMoveRefused":
    "V novém vlákně lze spustit pouze zprávu, kterou jste poslali jen tomuto agentovi.",
  "error.backend.taskTitleRequired": "Dejte úkolu krátký název.",
  "error.backend.taskToolInvalid": "Dejte úkolu název do 120 znaků a zadání, co má udělat.",
  "error.backend.taskControlInvalid": "Uveďte taskId úkolu, který jste spustili. Zpráva musí také obsahovat text.",
  "error.backend.taskOwnChatOnly":
    "Úkol spouštějte pouze ze svého vlastního chatu. Kanál, konverzace ze zpráv ani jiný úkol nemůže úkol spustit.",
  "error.backend.taskUnfinishedLimit":
    "Tento agent už má {count} nedokončených úkolů. Další úkol spusťte, až některý z nich skončí.",
  "error.backend.taskOpenLimitReached":
    "Tento agent má {count} otevřených úkolů. Zavřete některý úkol a pak spusťte nebo otevřete další.",
  "error.backend.taskRemoteUnsupported": "Úkoly jsou dostupné pouze pro agenty na tomto počítači.",
  "error.backend.taskFollowUpFailed": "Navazující kontrola v {time} UTC v úkolu „{title}“ selhala. {reason}",
  "error.backend.taskMessageFailed": "OpenBot nemohl zprávu úkolu odeslat. Zkuste to později.",
  "error.backend.taskStartFailed": "OpenBot nemohl úkol spustit. Proveďte práci raději v tomto kroku.",
  "error.backend.uiBlockActionRunning": "OpenBot tuto akci stále provádí. Počkejte na její dokončení.",
  "error.backend.gmailDraftChanged":
    "Koncept se po zobrazení v OpenBot změnil, takže nebyl odeslán. Požádejte agenta, aby ho zobrazil znovu.",
  "error.backend.gmailSendFailed": "Gmail koncept neodeslal: {reason}",
  "error.backend.outlookSendFailed": "Outlook koncept neodeslal: {reason}",
  "error.backend.memorySourceSignedOut":
    "Zdroj {name} není pro tohoto agenta přihlášen. Požádejte uživatele o opětovné přihlášení v nastavení.",
  "error.backend.memorySourceUnavailable":
    "Zdroj {name} není pro tohoto agenta dostupný. Požádejte uživatele o jeho opětovné připojení v nastavení.",
  "error.backend.webhookDomainInvalid": "Zadejte název domény, například hooks.example.com.",
  "error.backend.webhookDomainUnreachable":
    "OpenBot se nemohl spojit s https://{domain}. Zkontrolujte záznam DNS a certifikát TLS a zkuste to znovu.",
  "error.backend.webhookDomainNotForwarded":
    "Doména {domain} nepřeposílá požadavky webhooku beze změny na hooks.openbot.run. Zkontrolujte proxy a zkuste to znovu.",
  "error.backend.dashboardPageChanged": "Stránka Nástěnky se změnila. Zkontrolujte ji a zkuste to znovu.",
} as const satisfies PartialTranslation<typeof source>;
