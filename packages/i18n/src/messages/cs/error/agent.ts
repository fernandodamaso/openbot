import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/error/agent";

export const messages = {
  "error.agent.followUpsChange": "Proaktivitu se nepodařilo změnit. Zkontrolujte své oprávnění a zkuste to znovu.",
  "error.agent.followUpsStale": "Proaktivita byla změněna na jiném zařízení. Načtěte ji znovu.",
  "error.agent.followUpsRead": "Proaktivitu se nepodařilo načíst.",
  "error.agent.historyUnavailable":
    "Historie není pro tento požadavek dostupná. Načtěte nedávnou historii znovu nebo pro práci v kanálu použijte channel_history.",
  "error.agent.historyArgumentsInvalid":
    "Neplatné argumenty historie: {detail} Opravte argumenty a zkuste to znovu. Schéma vrátí openbot.tool_describe.",
  "error.agent.toolRequestInvalid":
    "Neplatné argumenty pro vyhledání nástrojů. Použijte deklarované schéma a původní kvalifikovaný název nástroje.",
  "error.agent.mcpTaskToolsOff":
    "Nástroj se nespustil. Nástroje OpenBot jsou vypnuté v úloze, kterou poslal jiný server nebo aplikace. Spustí se pouze delegování, pokud to oprávnění odesílatele povolují. V této úloze nezkoušejte jiné nástroje OpenBot. Odpovězte textem.",
  "error.agent.toolCallArgumentsNotObject":
    "Nástroj se nespustil. V tool_call musí být arguments objekt JSON, nikoli text. Odešlete volání znovu s arguments jako objektem.",
  "error.agent.toolCallDiscoveryTool":
    "Nástroj se nespustil. tool_call nemůže spouštět openbot.tool_search ani openbot.tool_describe. Volejte je přímo se stejnými argumenty.",
  "error.agent.toolCallEnvelopeKeys":
    "Nástroj se nespustil. tool_call přijímá pouze name a arguments. Vložte argumenty nástroje do arguments jako objekt a odešlete volání znovu.",
  "error.agent.toolCallMissingName":
    "Nástroj se nespustil. Volání tool_call nemá název. Vložte do name kvalifikovaný název z tool_search, například openbot.history_read, a odešlete volání znovu.",
  "error.agent.toolCallUnknownTool":
    "Nástroj se nespustil. tool_call nenašel žádný nástroj s tímto názvem. Použijte přesný kvalifikovaný název z tool_search, například openbot_browser.snapshot.",
  "error.agent.toolCallUnknownToolSuggest":
    "Nástroj se nespustil. tool_call nenašel žádný nástroj s tímto názvem. Kvalifikovaný název může být {name}. Pokud ano, odešlete volání znovu s tímto názvem.",
  "error.agent.toolCallNullValue":
    "Nástroj se nespustil. {name} vyžaduje objekt nebo seznam na pozici {paths}, ale každá z těchto položek seznamu dorazila jako null. Odešlete volání znovu a každou z těchto položek předejte jako řetězec obsahující její JSON.",
  "error.agent.toolDescribeUnknownNames":
    "tool_describe nenašel žádný nástroj OpenBot s názvem {names}. Popisuje pouze nástroje OpenBot a prohlížeče, které uvádí openbot.tool_search, nikoli nástroje MCP.",
  "error.agent.toolDescribeDiscoveryNames": "Volejte {names} přímo. tool_describe nepopisuje vyhledávací nástroje.",
  "error.agent.routineScheduleArgumentsInvalid":
    "Plán rutiny je neplatný: {detail} Opravte plán a zkuste to znovu. Schéma vrátí openbot.tool_describe.",
  "error.agent.approvalWhileDeleting": "Nelze udělit schválení, zatímco se agent maže.",
  "error.agent.accessLocalOnly": "Přístup k agentovi lze měnit pouze v počítači, na kterém agent běží.",
  "error.agent.duplicateCleanupFailed": "Duplikování agenta se nezdařilo a neúplnou kopii nebylo možné odstranit.",
  "error.agent.commitEffectsFailed": "Transakce byla potvrzena, ale její uložené efekty selhaly.",
  "error.agent.settingsLocalOnly": "Nastavení agenta lze měnit pouze v počítači, na kterém agent běží.",
  "error.agent.skillsLocalOnly": "Dovednosti lze měnit pouze v počítači, na kterém agent běží.",
  "error.agent.addLocalOnly": "Agenty lze přidávat pouze v počítači, na kterém běží.",
  "error.agent.joinedServerUpdate": "Agenta na připojeném serveru nelze odsud aktualizovat.",
  "error.agent.searchQueryRequired": "Je vyžadován vyhledávací dotaz.",
  "error.agent.searchTimedOut": "Vyhledávání trvalo příliš dlouho. Použijte konkrétnější slova a zkuste to znovu.",
  "error.agent.searchBusy": "Nyní probíhá příliš mnoho vyhledávání. Zkuste to za chvíli znovu.",
  "error.agent.messageTooLong": "Zpráva je příliš dlouhá.",
  "error.agent.messageOrAttachmentRequired": "Je vyžadována zpráva nebo příloha.",
  "error.agent.promptAnswersTooLong": "Odpovědi na dotaz jsou příliš dlouhé.",
  "error.agent.gone": "Tento agent již neexistuje.",
  "error.agent.instructionsTooLarge":
    "Soubor s instrukcemi je příliš velký na otevření zde. Zkraťte jej v textovém editoru.",
  "error.agent.instructionsOutside":
    "Soubor s instrukcemi odkazuje mimo pracovní prostor agenta, proto jej OpenBot neotevře.",
  "error.agent.instructionsReadFailed": "Soubor s instrukcemi se nepodařilo načíst.",
  "error.agent.instructionsSaveFailed": "Soubor s instrukcemi se nepodařilo uložit.",
  "error.agent.profileGenerationBusy": "Generování profilu je zaneprázdněno. Zkuste to za chvíli znovu.",
  "error.agent.instructionsHiddenSecrets":
    "Instrukce obsahují tajné údaje, které skripty nevidí. Změňte je v nastavení agenta v aplikaci OpenBot.",
  "error.agent.routineHiddenText":
    "Tato rutina obsahuje části, které skripty nevidí, například e-mailové adresy nebo klíče, a aktualizace by je smazala. Odešlete text se skutečnými hodnotami, nebo rutinu upravte v aplikaci OpenBot.",
  "error.agent.instructionsChanged":
    "Agent změnil soubor s instrukcemi. Vaše poslední změna nebyla uložena. Proveďte ji znovu.",
  "error.agent.initialMessageRequired": "Je vyžadována úvodní zpráva.",
  "error.agent.initialMessageTooLong": "Úvodní zpráva je příliš dlouhá.",
  "error.agent.setupCleanupFailed": "Nastavení agenta se nezdařilo a neúplného agenta nebylo možné odstranit.",
  "error.agent.modelUnavailable": "Vybraný model agenta není k dispozici.",
  "error.agent.modelProviderNotConnected":
    "Vybraný model agenta „{model}“ není k dispozici: poskytovatel {provider} není připojen.",
  "error.agent.modelProviderFailed":
    "Vybraný model agenta „{model}“ není k dispozici. Poskytovatel {provider} hlásí chybu: {detail}",
  "error.agent.modelProviderFailedCheck":
    "Vybraný model agenta „{model}“ není k dispozici. Zkontrolujte poskytovatele {provider} v Nastavení serveru > Poskytovatelé a zkuste to znovu. Poslední chyba: {detail}",
  "error.agent.modelProviderSignInRequired":
    "Vybraný model agenta „{model}“ není k dispozici: poskytovatel {provider} vyžaduje přihlášení. Přihlaste se k {provider} a zkuste to znovu.",
  "error.agent.modelProviderNotInstalled":
    "Vybraný model agenta „{model}“ není k dispozici: poskytovatel {provider} není nainstalován.",
  "error.agent.modelProviderOutdated":
    "Vybraný model agenta „{model}“ není k dispozici: poskytovatel {provider} vyžaduje aktualizaci.",
  "error.agent.modelListEmpty":
    "Vybraný model agenta „{model}“ není k dispozici: poskytovatel {provider} nevrátil žádné modely. Poslední chyba: {detail}",
  "error.agent.modelListEmptyNoError":
    "Vybraný model agenta „{model}“ není k dispozici: poskytovatel {provider} nevrátil žádné modely.",
  "error.agent.modelNotInProviderList":
    "Vybraný model agenta „{model}“ není k dispozici: poskytovatel {provider} jej neuvádí.",
  "error.agent.modelVariantNotListed":
    "Vybraný model agenta „{model}“ není k dispozici: poskytovatel {provider} jej neuvádí. Použijte jednu z hodnot, které {provider} pro tento model uvádí: {models}.",
  "error.agent.modelProviderMismatch": "Vybraný model nepatří tomuto poskytovateli.",
  "error.agent.modelNotListed": "Model „{model}“ není k dispozici. Dostupné modely: {models}.",
  "error.agent.modelOnOtherAccounts":
    "{reason} Připojené účty, které jej mohou spustit: {accounts}. Chcete-li některý použít, zavolejte znovu start_task s jeho hodnotami provider a providerAccountId.",
  "error.agent.modelEndpointLoading": "Model „{model}“ ještě není k dispozici. {reason} Poté to zkuste znovu.",
  "error.agent.endpointLoading": "{runner} načte poslední změnu tohoto koncového bodu po skončení aktuální úlohy.",
  "error.agent.endpointWaitsForAgents":
    "{runner} má stále rozpracovanou práci na pozadí (příkaz na pozadí nebo podagenta) v chatech agentů {agents}. {runner} načte poslední změnu tohoto koncového bodu, jakmile tato práce skončí, nejpozději 30 minut po jejím utichnutí. Restart {runner} v sekci {settings} změnu načte ihned a tuto práci zastaví.",
  "error.agent.endpointWaitsForWork":
    "{runner} má stále rozpracovanou práci na pozadí (příkaz na pozadí nebo podagenta) ve svých chatech. {runner} načte poslední změnu tohoto koncového bodu, jakmile tato práce skončí, nejpozději 30 minut po jejím utichnutí. Restart {runner} v sekci {settings} změnu načte ihned a tuto práci zastaví.",
  "error.agent.providerNotListed":
    "Momentálně není dostupný žádný model poskytovatele {provider}. Dostupné modely zobrazíte voláním list_models.",
  "error.agent.providerNotReady":
    "Poskytovatel {provider} nyní nemůže běžet: {reason} Uživatel to může opravit v {settings}.",
  "error.agent.providerOff": "Poskytovatel {provider} je vypnutý. Uživatel jej může zapnout v {settings}.",
  "error.agent.creatorModelNotListed":
    "Váš model „{model}“ nyní není v seznamu modelů, takže na něm nový agent nemůže začít. Zkuste to za pár sekund znovu, nebo nastavte provider a model na model ze seznamu list_models.",
  "error.agent.reasoningEffortUnsupported":
    "Model „{model}“ nepodporuje úroveň uvažování „{effort}“. Podporované úrovně: {efforts}.",
  "error.agent.reasoningEffortNotConfigurable":
    "Model „{model}“ nemá nastavení úrovně uvažování, takže jeho úroveň nelze změnit.",
  "error.agent.reasoningEffortsPending":
    "OpenBot zatím nenačetl úrovně uvažování modelu „{model}“. Nastavte model nyní bez úrovně uvažování a úroveň nastavte znovu za několik minut.",
  "error.agent.providerNotConnected":
    "Poskytovatel {provider} není připojen. Připojte jej v Nastavení serveru → Poskytovatelé.",
  "error.agent.noStartingModelInSettings":
    "Poskytovatel {provider} nemá žádný dostupný model a žádný jiný přihlášený poskytovatel také ne. Přihlaste se k poskytovateli nebo změňte výchozího poskytovatele v Nastavení serveru → Poskytovatelé.",
  "error.agent.noStartingModel":
    "Poskytovatel {provider} nemá žádný dostupný model a žádný jiný přihlášený poskytovatel také ne. Přihlaste se k poskytovateli nebo změňte výchozího poskytovatele v sekci Poskytovatelé a oprávnění.",
  "error.agent.waitBeforeProviderChange": "Před změnou poskytovatele počkejte na dokončení aktuálního kroku a fronty.",
  "error.agent.waitForTasksBeforeProviderChange":
    "Úlohy tohoto agenta stále běží. Před změnou poskytovatele počkejte na jejich dokončení nebo je zastavte.",
  "error.agent.waitBeforeClearContext": "Před zahájením nového chatu počkejte na dokončení aktuálního kroku a fronty.",
  "error.agent.stopBeforeClearContext":
    "Agent pracuje nebo ve frontě čekají zprávy. Zastavte agenta a odstraňte čekající zprávy, nebo počkejte na dokončení. Poté zahajte nový chat.",
  "error.agent.compactWhileWorking":
    "Agent pracuje. Chcete-li zkomprimovat kontext, počkejte na dokončení nebo jej zastavte.",
  "error.agent.stopBeforeCompactContext":
    "Agent pracuje, komprimuje kontext nebo ve frontě čekají zprávy. Zastavte agenta a odstraňte čekající zprávy, nebo počkejte na dokončení. Poté zkomprimujte kontext.",
  "error.agent.waitBeforeCompactContext": "Před komprimací kontextu počkejte na dokončení aktuálního kroku a fronty.",
  "error.agent.waitBeforeDeleteHistory": "Před smazáním historie počkejte na dokončení aktuálního kroku a fronty.",
  "error.agent.compactContextUnavailable": "Tento agent nyní nemůže zkomprimovat svůj kontext.",
  "error.agent.endpointReloadWaits": "{provider} se restartuje po dokončení běžících úkolů. Pak to zkuste znovu.",
  "error.agent.compactProviderUnavailable":
    "Poskytovatel tohoto agenta nyní nefunguje. Obnovte poskytovatele a poté kontext zkomprimujte znovu.",
  "error.agent.unknown": "Neznámý agent: {id}",
  "error.agent.onlyUserWidensSettings":
    "Pouze uživatel může agentovi udělit Plný přístup nebo zapnout Ovládání počítače. Požádejte uživatele, aby to změnil v nastavení agenta.",
  "error.agent.queuedMessageCreateFailed": "Zprávu ve frontě se nepodařilo vytvořit.",
  "error.agent.messageUnavailable": "Zpráva již není k dispozici.",
  "error.agent.hostLimit": "Hostitel může mít nejvýše {limit} agentů.",
  "error.agent.changedWhileDuplicating": "Agent se během duplikování změnil. Zkuste to znovu.",
  "error.agent.duplicatedAgentGone": "Duplikovaný agent již neexistuje.",
  "error.agent.stateCorrupt": "Stav agentů je poškozený nebo pochází z novější verze OpenBot; přepsání bylo odmítnuto.",
  "error.agent.oldRoleField":
    "Uložené profily agentů používají staré pole role; před spuštěním aplikace OpenBot data aktualizujte.",
  "error.agent.duplicateIds": "Stav agentů obsahuje duplicitní ID agentů; přepsání bylo odmítnuto.",
  "error.agent.copyNameFailed": "OpenBot nemohl vytvořit jedinečný název pro kopii agenta.",
  "error.agent.endpointRemoved": "Koncový bod, který tento agent používal, byl odebrán. Vyberte pro něj jiný model.",
  "error.agent.turnStalled":
    "Poskytovatel {provider} přestal odpovídat, proto OpenBot tento krok ukončil. Odešlete zprávu znovu nebo vyberte jiný model.",
  "error.agent.endpointUnreachable":
    "Počítač, na kterém tento agent běží, se nemůže připojit k {provider}, proto OpenBot tento krok ukončil. Ověřte, že {provider} běží a je z tohoto počítače dostupný, nebo vyberte jiný model.",
  "error.agent.stepStalled":
    "Krok „{detail}“ dlouhou dobu nevykazoval žádný pokrok, proto OpenBot tento tah ukončil. Odešlete zprávu znovu.",
  "error.agent.promptCancelled":
    "Poskytovatel {provider} tuto zprávu zrušil ještě před jejím zahájením. Odešlete zprávu znovu.",
  "error.agent.toolLoopStopped":
    "Poskytovatel {provider} opakoval neúspěšný krok příliš mnohokrát, proto OpenBot tento tah zastavil. Odešlete zprávu znovu nebo vyberte jiný model.",
  "error.agent.repeatedStepStopped":
    "Poskytovatel {provider} opakoval stejný krok příliš mnohokrát, proto OpenBot tento tah zastavil. Odešlete zprávu znovu nebo vyberte jiný model.",
  "error.agent.repetitionStopped":
    "Poskytovatel {provider} opakovaně psal stejný text, proto OpenBot tento tah zastavil. Odešlete zprávu znovu nebo vyberte jiný model.",
  "error.agent.answerCutOff":
    "Agent skončil dříve, než dokončil odpověď, takže odpověď není úplná. Odešlete zprávu znovu.",
  "error.agent.routineProviderStopped":
    "Tato rutina se zastavila, protože {provider} neočekávaně skončil. Její práce nemusí být úplná. Požádejte agenta o dokončení nebo rutinu spusťte znovu.",
  "error.agent.routineRestarted":
    "Tato rutina se zastavila, protože se OpenBot restartoval. Její práce nemusí být úplná. Požádejte agenta o dokončení nebo rutinu spusťte znovu.",
  "error.agent.compactionConnectionLost":
    "Během komprimace kontextu agenta se přerušilo připojení, takže se úloha zastavila. Zkontrolujte připojení k internetu a odešlete zprávu pro pokračování.",
  "error.agent.compactionConnectionLostAddress":
    "Během komprimace kontextu agenta se přerušilo připojení, takže se úloha zastavila. Zkontrolujte připojení k internetu. Také ověřte, že proměnná {variable} v sekci Proměnné v nastavení poskytovatele {provider} obsahuje adresu API vaší modelové služby, která často končí na /v1. Poté odešlete zprávu.",
  "error.agent.offlineRunsAgain":
    "Poskytovatel {provider} nemohl odpovědět, protože tento počítač nemá připojení k internetu. Zpráva se znovu spustí, jakmile se připojení obnoví.",
  "error.agent.compactionLoopStopped":
    "Poskytovatel {provider} opakovaně komprimoval kontext, který však pokaždé zůstal příliš plný pro pokračování, proto OpenBot tento tah zastavil. Vyberte model s větším kontextovým oknem. Pokud jste vy nebo agent změnili, kdy {provider} komprimuje kontext, vraťte tuto změnu zpět.",
  "error.agent.compactionLoopFreshSession":
    "Poskytovatel {provider} opakovaně komprimoval kontext, který však pokaždé zůstal příliš plný pro pokračování, proto OpenBot tento tah zastavil. Vaše další zpráva zahájí v tomto chatu novou relaci {provider}. Agent může zapomenout některé podrobnosti dřívější práce, proto zopakujte, co je důležité.",
  "error.agent.compactionRepeatStopped":
    "Poskytovatel {provider} musel v jednom tahu opakovaně zkracovat tento chat, protože soubor nebo výsledek nástroje se nevejde do kontextového okna modelu. OpenBot tento tah zastavil. Požádejte agenta, aby přečetl menší část souboru, nebo vyberte model s větším kontextovým oknem.",
  "error.agent.selectedGone": "Vybraný agent již neexistuje.",
  "error.agent.profileEndpointsChanged": "Vlastní koncové body se během generování změnily. Zkuste to znovu.",
  "error.agent.profileInvalid": "Poskytovatel vrátil neplatný profil. Zkuste upravit své zadání.",
  "error.agent.profileSectionUnavailable":
    "Vygenerovaná sekce není k dispozici. Zkuste to znovu nebo sekci vyberte ručně.",
  "error.agent.profileTimedOut": "Vypršel časový limit generování profilu. Zkuste to znovu.",
  "error.agent.profileDisconnected": "Poskytovatel se během generování profilu odpojil.",
  "error.agent.profileToolUse": "Poskytovatel se pokusil použít nástroj. Zkuste upravit své zadání.",
  "error.agent.profileFailed": "Poskytovatel nemohl vygenerovat profil. Zkuste to znovu.",
  "error.agent.profileTooLarge": "Vygenerovaný profil je příliš velký. Zkuste kratší zadání.",
  "error.agent.profileNotStarted": "Poskytovatel nemohl spustit generování profilu.",
  "error.agent.deletionBusy": "Mazání agenta již probíhá.",
  "error.agent.stopBeforeDelete": "Před smazáním agenta jej zastavte a zrušte jeho zprávy ve frontě.",
  "error.agent.setupGuideProtected": "Agenta OpenBot můžete skrýt nebo přesunout. Nemůžete jej smazat.",
  "error.agent.deleteIncomplete": "Data agenta nebylo možné úplně odstranit. Zkuste agenta smazat znovu.",
  "error.agent.deleteDataDamaged":
    "Data aplikace OpenBot v počítači, na kterém tento agent běží, jsou poškozená, proto agenta nebylo možné smazat. Další pokus nepomůže. Některé soubory tohoto agenta už mohou být pryč. Uchovejte si kopii datové složky OpenBot z daného počítače.",
  "error.agent.deleteRepairLater":
    "Data aplikace OpenBot v počítači, na kterém tento agent běží, jsou poškozená a OpenBot je nyní nemohl opravit. Agent nebyl smazán, ale některé jeho soubory už mohou být pryč. Ujistěte se, že má počítač volné místo na disku a není vytížený, a zkuste agenta smazat později.",
  "error.agent.deleteFolderInUse":
    "Složku tohoto agenta stále používá práce jiného agenta. Smažte tohoto agenta znovu po skončení dané práce nebo po restartu aplikace OpenBot.",
  "error.agent.deleteFolderLocked":
    "Složku tohoto agenta stále používá jiný program, například program, který agent spustil. Zavřete tento program nebo restartujte počítač, na kterém agent běží, a pak agenta smažte znovu.",
  "error.agent.deleteFolderNoPermission":
    "OpenBot nemá oprávnění odstranit některé soubory ve složce tohoto agenta. Požádejte správce počítače, na kterém agent běží, aby je odstranil, a pak agenta smažte znovu.",
  "error.agent.deleteFolderPartlyRefused":
    "OpenBot nemá oprávnění odstranit některé soubory ve složce tohoto agenta. Agent nebyl smazán, ale některé jeho soubory už mohou být pryč. Požádejte správce počítače, na kterém agent běží, aby odstranil zbytek, a pak agenta smažte znovu.",
  "error.agent.deletedFolderHeld":
    "Složku smazaného agenta stále používá jiný program. Zavřete jej a OpenBot složku sám odstraní.",
  "error.agent.deletedFolderRefused":
    "Systém Windows odmítl odstranit některé soubory smazaného agenta. Zavřete programy spuštěné agentem nebo restartujte počítač a OpenBot soubory sám odstraní. Pokud soubory ve složce Agents aplikace OpenBot zůstanou, požádejte o jejich odstranění správce.",
  "error.agent.deleteWhenFolderFree":
    "Složku tohoto agenta stále používá jiná práce v aplikaci OpenBot. OpenBot tohoto agenta smaže, jakmile ta práce skončí. Pokud se OpenBot mezitím zavře nebo restartuje, smažte agenta znovu.",
  "error.agent.duplicationBusy": "Tento agent se již duplikuje.",
  "error.agent.waitBeforeDuplicate": "Před duplikováním agenta počkejte, až dokončí práci a vyprázdní frontu.",
  "error.agent.saveOtherAgent": "Toto uložení patří jinému agentovi.",
  "error.agent.savedGone": "Uložený agent již neexistuje.",
  "error.agent.storedProfileUnreadable":
    "Uložený profil agenta má nečitelnou hodnotu „{field}“; před spuštěním aplikace OpenBot data aktualizujte.",
  "error.agent.storedProfileUnreadableId":
    "Uložený profil agenta {id} má nečitelnou hodnotu „{field}“; před spuštěním aplikace OpenBot data aktualizujte.",
  "error.agent.queueEditRejected": "Úprava fronty byla zamítnuta: {reason}",
  "error.agent.computerUseLocalOnly": "Ovládání počítače lze měnit pouze v počítači, na kterém agent běží.",
  "error.agent.automationLocalOnly": "Místní skripty lze povolit pouze v počítači, na kterém agent běží.",
  "error.agent.newChatLocalOnly": "Pouze počítač, na kterém agent běží, mu může povolit zahajovat nové chaty.",
  "error.agent.quickAcknowledgementLocalOnly": "Toto nastavení lze měnit pouze v počítači, na kterém agent běží.",
  "error.agent.sideQuestionBusy": "Běží příliš mnoho vedlejších dotazů. Zkuste to za chvíli znovu.",
  "error.agent.sideQuestionFailed": "Agent nemohl na vedlejší dotaz odpovědět. Zkuste to znovu.",
  "error.agent.webSearchSignIn": "Vyhledávání na webu vyžaduje přihlášení do Codex přes účet ChatGPT.",
  "error.agent.webSearchBusy": "Běží příliš mnoho vyhledávání a vedlejších dotazů. Zkuste to za chvíli znovu.",
  "error.agent.webSearchFailed": "Vyhledávání na webu se nedokončilo. Zkuste to znovu.",
  "error.agent.webSearchAccount":
    "Tento účet {provider} nemůže používat vyhledávání na webu. Zkontrolujte jeho tarif nebo se k {provider} přihlaste jiným účtem.",
  "error.agent.webSearchRefused":
    "Poskytovatel {provider} vyhledávání na webu odmítl. Může blokovat tuto síť: některé služby blokují VPN, proxy servery nebo některé země. Účet také nemusí mít vyhledávání povoleno. Vypněte VPN nebo použijte jinou síť a zkuste to znovu. Pokud chyba přetrvá, zkontrolujte účet {provider}.",
  "error.agent.webSearchProviderBusy":
    "Poskytovatel {provider} je zaneprázdněný. Počkejte několik minut a hledejte znovu.",
  "error.agent.webSearchOffline":
    "OpenBot se nemohl spojit s {provider} pro vyhledávání na webu. Zkontrolujte připojení k internetu a hledejte znovu.",
  "error.agent.webSearchUnavailable": "Poskytovatel {provider} nemohl provést vyhledávání na webu.",
  "error.agent.busyMessageModeLocalOnly":
    "Chování zpráv během práce agenta lze nastavit pouze v počítači, na kterém agent běží.",
  "error.agent.backupModelsLocalOnly": "Záložní modely lze nastavit pouze v počítači, na kterém agent běží.",
  "error.agent.backupModelsAtLimit":
    "Žádný záložní model nyní nemůže převzít práci: každý dosáhl limitu využití nebo nedávno selhal. Modely jednoho účtu mohou sdílet jeden limit. Chcete-li pokračovat ihned, přidejte záložní model od jiného poskytovatele nebo z jiného účtu, nebo počkejte na obnovení limitu.",
  "error.agent.backupModelsWorkspaceOnly":
    "Žádný záložní model nyní nemůže převzít práci: ve Windows a Linuxu záložní modely tohoto agenta nefungují v režimu Pouze pracovní prostor. Chcete-li pokračovat ihned, změňte v nastavení agenta Oprávnění na Plný přístup, přidejte záložní model od Claude nebo ChatGPT, nebo počkejte na obnovení limitu.",
  "error.agent.backupModelsProviderPaused":
    "Žádný záložní model nyní nemůže převzít práci: poskytovatel záložního modelu se několikrát po sobě nespustil. OpenBot se jej pokouší spustit znovu. Až se spustí, odešlete zprávu znovu. Pokud se nespustí, obnovte poskytovatele nebo počkejte na obnovení limitu.",
  "error.agent.backupNoteAtLimit":
    "{detail}\n\nŽádný záložní model nepřevzal práci: každý je na svém limitu nebo nedávno selhal. Přidejte v nastavení agenta model od jiného poskytovatele.",
  "error.agent.backupNoteWorkspaceOnly":
    "{detail}\n\nŽádný záložní model nepřevzal práci: záložní model zde nefunguje v režimu Pouze pracovní prostor. Přidejte v nastavení agenta model od Claude nebo ChatGPT.",
  "error.agent.backupNoteProviderPaused":
    "{detail}\n\nŽádný záložní model nepřevzal práci: poskytovatel záložního modelu se několikrát po sobě nespustil. OpenBot se jej pokouší spustit znovu.",
  "error.agent.backupNoteStarting":
    "{detail}\n\nŽádný záložní model nepřevzal práci: poskytovatel záložního modelu se ještě spouštěl. Zkuste to za chvíli znovu.",
  "error.agent.backupNoteSignIn":
    "{detail}\n\nŽádný záložní model nepřevzal práci: musíte se přihlásit k poskytovateli záložního modelu. Přihlaste se a zkuste to znovu.",
  "error.agent.backupNoteShort": "{detail}\n\nŽádný záložní model nebyl připraven.",
  "error.agent.backupNoteUnavailable":
    "{detail}\n\nŽádný záložní model nepřevzal práci: žádný nyní není dostupný. Zkontrolujte Záložní modely v nastavení agenta.",
  "error.agent.taskLimitLocalOnly": "Limit úloh lze nastavit pouze v počítači, na kterém agent běží.",
  "error.agent.avatarFrameLocalOnly": "Tvar rámečku avataru lze změnit pouze na počítači, na kterém agent běží.",
  "error.agent.localScriptsOff": "Tento agent nepovoluje místní skripty.",
  "error.agent.localScriptsViewOnly": "Tento agent povoluje místním skriptům pouze zobrazit svůj název, avatar a stav.",
  "error.agent.localScriptsRateLimited":
    "Místní skripty poslaly tomuto agentovi za poslední hodinu {limit} zpráv nebo požadavků na rutiny. Zkuste to později.",
  "error.agent.automationOff": "Tento agent nepovoluje místním skriptům spouštět jeho rutiny.",
  "error.agent.automationPayloadTooLong": "Datová část je delší než {limit} znaků.",
  "error.agent.automationRateLimited":
    "Místní skripty spustily rutiny tohoto agenta za poslední hodinu {limit}×. Zkuste to později.",
  "error.agent.workspaceOnlyNeedsMac":
    "Režim Pouze pracovní prostor je pro tohoto poskytovatele dostupný jen v macOS. V nastavení agenta vyberte Nejprve se zeptat nebo Plný přístup.",
  "error.agent.workspaceOnlyMacOnly":
    "Režim Pouze pracovní prostor je pro tohoto poskytovatele dostupný jen v macOS. V nastavení agenta vyberte Plný přístup.",
  "error.agent.lowMemory":
    "Tomuto serveru dochází paměť. Vaše zpráva čeká ve frontě a spustí se, jakmile se paměť uvolní. Vyšší tarif poskytne serveru více paměti.",
  "error.agent.lowMemoryServer":
    "Tomuto serveru dochází paměť. Vaše zpráva čeká ve frontě a spustí se, jakmile se paměť uvolní.",
  "error.agent.lowMemoryComputer":
    "Tomuto počítači dochází paměť. Vaše zpráva čeká ve frontě a spustí se, jakmile se paměť uvolní. Zavřete nepoužívané aplikace, abyste uvolnili paměť.",
  "error.agent.workspaceOnlyToolMissing":
    "Režim Pouze pracovní prostor vyžaduje nástroj {tool}, který OpenBot nenašel. Nainstalujte jej nebo v nastavení agenta vyberte Plný přístup.",
  "error.agent.codexSandboxUnavailable":
    "Režim Pouze pracovní prostor vyžaduje sandbox Codex, který Codex nemůže v tomto počítači spustit, takže příkazy agenta selhávají. V nastavení agenta vyberte Nejprve se zeptat nebo Plný přístup.",
  "error.agent.codexSandboxFolderRefused":
    "Režim Pouze pracovní prostor nemůže použít složku „{folder}“: Windows neumožnil Codex ji chránit. OpenBot ji vynechal, odešlete tedy zprávu znovu. Chcete-li agentovi povolit měnit soubory v této složce, vyberte v nastavení agenta Nejprve se zeptat nebo Plný přístup.",
  "error.agent.codexSandboxFoldersFailed":
    "Režim Pouze pracovní prostor nemohl připravit složky tohoto agenta, takže jeho příkazy selhávají. Odeberte v nastavení agenta složky, které nejsou na disku tohoto počítače, nebo vyberte Nejprve se zeptat či Plný přístup.",
  "error.agent.codexSandboxLinkRefused":
    "Režim Pouze pracovní prostor nemůže použít jednu ze složek tohoto agenta, protože její cesta vede přes odkaz, který může agent v režimu Pouze pracovní prostor změnit. Odstraňte tento odkaz nebo v nastavení agenta vyberte Nejprve se zeptat či Plný přístup.",
  "error.agent.claudeSandboxUnavailable":
    "Režim Pouze pracovní prostor vyžaduje sandbox Claude, který Claude nemůže v tomto počítači spustit: {reason}. V nastavení agenta vyberte Plný přístup nebo jiného poskytovatele.",
  "error.agent.claudeNoSandbox":
    "Claude nemůže v tomto počítači použít sandbox, takže režim Pouze pracovní prostor pro něj nefunguje. V nastavení agenta vyberte Plný přístup nebo jiného poskytovatele.",
  "error.agent.claudeSandboxBlocked":
    "Režim Pouze pracovní prostor vyžaduje sandbox Claude, který Claude nemůže v tomto počítači spustit, takže příkazy agenta selhávají. V nastavení agenta vyberte Plný přístup nebo jiného poskytovatele.",
  "error.agent.claudeSandboxConnectionBlocked":
    "Příkaz se nemohl připojit k jinému počítači. V režimu Pouze pracovní prostor sandbox Claude neumožňuje příkazům připojovat se přímo k jiným počítačům, například přes SSH nebo k databázi. Chcete-li tato připojení povolit, vyberte v nastavení agenta Plný přístup nebo jiného poskytovatele.",
  "error.agent.claudeModelRestricted": "Vaše organizace nepovoluje {requested}, proto Claude používá {effective}.",
  "error.agent.claudeSkillsBlocked":
    "Nastavení Claude vaší organizace tomuto agentovi nedovoluje používat jeho dovednosti v tomto počítači. Agent může nadále chatovat a používat ostatní nástroje.",
  "error.agent.screenCaptureOff":
    "Snímání obrazovky je pro tohoto agenta vypnuté. Uživatel může v nastavení agenta zapnout Ovládání počítače.",
  "error.agent.screenCaptureUnavailable": "Snímání obrazovky není v tomto počítači k dispozici.",
  "error.agent.screenCaptureShared":
    "Snímání obrazovky nefunguje v konverzacích Slack, Discord ani Telegram, protože soubory dostávají i další lidé.",
  "error.agent.screenCaptureDeclined": "Uživatel toto snímání obrazovky nepovolil. Nic nebylo zachyceno.",
  "error.agent.creditMediaDeclined": "Uživatel toto generování nepovolil. Nebyly utraceny žádné kredity.",
  "error.agent.creditMediaNotSaved": "Soubor byl vytvořen, ale OpenBot jej nemohl uložit do chatu.",
  "error.agent.cardDiskFull":
    "Karta se nezobrazila, protože disk počítače, na kterém běží OpenBot, je plný. Nic nebylo provedeno. Požádejte uživatele o uvolnění místa na disku a zeptejte se znovu.",
  "error.agent.cardNotSaved":
    "Karta se nezobrazila, protože ji OpenBot nemohl uložit. Nic nebylo provedeno. Zkuste to znovu.",
  "error.agent.mcpServerDeclined": "Uživatel tuto změnu MCP serveru nepovolil. Nic se nezměnilo.",
  "error.agent.mcpToolDeclined": "Uživatel toto volání nástroje MCP nepovolil. Nástroj se nespustil.",
  "error.agent.mcpServerNotForAgent":
    "Aplikace {name} není pro tohoto agenta zapnutá. Uživatel může vybrat agenty, kteří ji smí používat, v Marketplace > Aplikace > {name} > Agenti.",
  "error.agent.mcpServerNotSaved": "MCP server neodpověděl, proto nebyl uložen. {error}",
  "error.agent.mcpServerKeysMove":
    "MCP server {name} uchovává klíče pro svůj aktuální server. Požádejte uživatele, aby změnil jeho adresu, příkaz, argumenty nebo přenos v Marketplace > Aplikace > {name}.",
  "error.agent.mcpServerHeadersNeedHttp":
    "MCP server {name} spouští místní příkaz, proto nepřijímá hlavičky. Požádejte uživatele, aby zadal jeho klíče v Marketplace > Aplikace > {name}.",
  "error.agent.mcpServerHeadersNeedPerson":
    "Klíče MCP serveru {name} může zadat pouze uživatel tohoto OpenBot v chatu s vámi. Požádejte uživatele, aby je zadal v Marketplace > Aplikace > {name}.",
  "error.agent.mcpServerBuiltIn":
    "{name} je součástí aplikace OpenBot, takže nástroje MCP jej nemohou testovat, zapínat, vypínat ani odebírat. Uživatel jej ovládá v počítači, kde OpenBot běží: připojení GitHub v Marketplace > Aplikace > GitHub a Ovládání počítače v Nastavení > Ovládání počítače.",
  "error.agent.mcpServerUnknown":
    "Neexistuje žádný MCP server s názvem {name}. Názvy získáte voláním list_mcp_servers.",
  "error.agent.screenCaptureWindowMissing":
    "Toto okno nyní není otevřené. Aktuální ID oken získáte voláním list_capture_sources.",
  "error.agent.screenCaptureDisplayMissing":
    "Tento displej nyní není připojený. Aktuální ID displejů získáte voláním list_capture_sources.",
  "error.agent.screenCaptureRegionOutside":
    "Oblast neleží uvnitř jednoho displeje. Použijte souřadnice plochy uvnitř mezí jednoho displeje z list_capture_sources.",
  "error.agent.screenCapturePermissionMissing":
    "OpenBot nemá oprávnění k záznamu obrazovky. Požádejte uživatele, aby otevřel Nastavení systému > Soukromí a zabezpečení > Záznam obrazovky a systémového zvuku, zapnul OpenBot a poté OpenBot ukončil a znovu otevřel.",
  "error.agent.screenPermissionForUser":
    "Povolte v Nastavení systému záznam obrazovky pro OpenBot. Poté OpenBot ukončete a znovu otevřete.",
  "error.agent.screenCaptureListPermission":
    "OpenBot zatím nemá oprávnění k záznamu obrazovky, takže nemůže zobrazit seznam oken. Chcete-li zachytit displej, zavolejte capture_screen s cílem screen. Uživatel nejprve snímání schválí a poté jej macOS může požádat o oprávnění.",
  "error.agent.screenCaptureEmptyWindows":
    "Windows vrátil prázdný obrázek. Požádejte uživatele, aby odemkl počítač a zavřel chráněný obsah. Snímání obrazovky mohou blokovat i zásady organizace.",
  "error.agent.screenCaptureFailed": "Snímání obrazovky se nezdařilo. Zkuste to znovu.",
  "error.agent.screenCaptureDenied":
    "Vaše pracovní prostředí nedovolilo aplikaci OpenBot pořídit snímek obrazovky. Povolte snímky obrazovky pro OpenBot v nastavení soukromí svého prostředí a zkuste to znovu.",
  "error.agent.screenCaptureMonitorUnknown":
    "OpenBot nedokáže určit, který monitor systém zachytil. Připojte snímek obrazovky do chatu raději ručně.",
  "error.agent.terminalNoAgent": "Složka tohoto agenta není v tomto počítači.",
  "error.agent.terminalFailed": "Terminál se nepodařilo spustit.",
  "error.agent.retryUnavailable": "Tento krok nyní nelze zopakovat.",
  "error.agent.retryAfterWork": "Agent už v tomto kroku provedl určitou práci. Zastavte jej a odešlete zprávu znovu.",
  "error.agent.retryWorksAgain": "Agent znovu pracuje. Zpráva nebyla odeslána znovu.",
  "error.agent.retryModelUnavailable": "Tento model nyní není pro tohoto agenta k dispozici.",
  "error.agent.memorySourceAccount": "Nejprve se přihlaste k aplikaci paměti pro tohoto agenta.",
  "error.agent.subagentTimedOut": "Vypršel časový limit podagenta.",
  "error.agent.subagentStartFailed": "Vlákno podagenta se nepodařilo spustit.",
  "error.agent.subagentDisconnected": "Poskytovatel podagenta se odpojil.",
  "error.agent.subagentFailed": "Podagent selhal.",
  "error.agent.subagentReadOnlyUnavailable":
    "{provider} na tomto počítači nemůže provést úkol jen pro čtení s nástroji. Použijte pro podagenta model ChatGPT nebo Claude, spusťte ho bez nástrojů, nebo nechte úkol udělat samotného agenta.",
  "error.agent.subagentReadOnlyToolsRequired":
    "{provider} na tomto počítači nemůže provést úkol jen pro čtení s nástroji. Použijte pro podagenta model ChatGPT nebo Claude, nebo nechte úkol udělat samotného agenta.",
  "error.agent.subagentNoAnswer": "Podagent skončil bez odpovědi. Část práce už mohl udělat.",
} as const satisfies PartialTranslation<typeof source>;
