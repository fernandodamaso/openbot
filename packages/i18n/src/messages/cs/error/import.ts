import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/error/import";

export const messages = {
  "error.import.manifestNotJson": "{manifest} není platný JSON.",
  "error.import.notAgentExport": "{manifest} není export agentů OpenBot.",
  "error.import.newerExportSkill":
    "Tento export byl vytvořen novější dovedností pro export. Aktualizujte OpenBot a zkuste to znovu.",
  "error.import.noAgents": "Export neobsahuje žádné agenty.",
  "error.import.tooManyAgents": "Export obsahuje více než {limit} agentů.",
  "error.import.tooManyChannels": "Export obsahuje více než {limit} kanálů.",
  "error.import.channelSkipped": "{name}: kanál byl přeskočen, protože žádný z jeho agentů není v exportu.",
  "error.import.membersLeftOut": "{name}: členové, kteří nejsou agenty v tomto exportu, byli vynecháni.",
  "error.import.leadNotMember": "{name}: vedoucí není členem, takže kanál nemá vedoucího.",
  "error.import.routineLimit": "{name}: importuje se pouze prvních {limit} rutin.",
  "error.import.routineInvalid":
    "{name}: rutina „{routine}“ byla přeskočena, protože její název, text nebo plán je neplatný.",
  "error.import.memoriesSkipped": {
    one: "{name}: {count} vzpomínka byla přeskočena, protože je prázdná nebo delší než {limit} znaků.",
    few: "{name}: {count} vzpomínky byly přeskočeny, protože jsou prázdné nebo delší než {limit} znaků.",
    many: "{name}: {count} vzpomínky bylo přeskočeno, protože jsou prázdné nebo delší než {limit} znaků.",
    other: "{name}: {count} vzpomínek bylo přeskočeno, protože jsou prázdné nebo delší než {limit} znaků.",
  },
  "error.import.memoryLimit": "{name}: importuje se pouze prvních {limit} vzpomínek.",
  "error.import.memoryInclusionReset":
    "{name}: OpenBot nemohl obnovit, které vzpomínky se používají v každém chatu, proto je vybral znovu.",
  "error.import.manifestMissing": "Export musí obsahovat {manifest}.",
  "error.import.skillFolderMissing": "{name}: složka dovednosti {skill} neobsahuje SKILL.md.",
  "error.import.avatarSkipped": "{name}: avatar byl přeskočen, protože se nejedná o PNG, JPEG nebo WebP do 512 KB.",
  "error.import.exportClosed": "Export už není otevřený. Vyberte ho znovu.",
  "error.import.agentNotInExport": "Výběr obsahuje agenta, který v exportu není.",
  "error.import.channelNotInExport": "Výběr obsahuje kanál, který v exportu není.",
  "error.import.serverAgentLimit": "Server může mít nejvýše {limit} agentů.",
  "error.import.exportChanged": "Export se po kontrole změnil. Vyberte ho znovu.",
  "error.import.noMembersImported": "Žádný z jeho agentů nebyl importován.",
  "error.import.leadNotImported": "{name}: jeho vedoucí nebyl importován, takže nemá vedoucího.",
  "error.import.routineSkipped": "{name}: rutina „{routine}“ byla přeskočena. {reason}",
  "error.import.fileRenamed": "{name}: soubor {file} už existuje, takže tato kopie byla uložena jako {saved}.",
  "error.import.fileSkipped": "{name}: soubor {file} byl přeskočen. {reason}",
  "error.import.chooseZip": "Vyberte soubor .zip.",
  "error.import.unsafeFile": "Export obsahuje nebezpečný soubor: {name}",
  "error.import.tooManyFiles": "Export může mít nejvýše {limit} souborů.",
  "error.import.diskSpace":
    "{name}: jeho soubory vyžadují {size} GB volného místa na disku, ale volných je {free} GB. Uvolněte místo a poté agenta importujte znovu.",
  "error.import.remoteExpandedTooLarge": "Rozbalený export musí mít méně než 500 MB a nejvýše {limit} souborů.",
  "error.import.zipInvalid":
    "Vybraný soubor není platný .zip. Pokud ho Grok Bot ještě ukládá, počkejte a vyberte ho znovu.",
  "error.import.entryDamaged": "Soubor v exportu je poškozen.",
  "error.import.foldersSkipped": {
    one: "{count} soubor ve složkách .git a node_modules byl vynechán. Nástroj ho může vytvořit znovu.",
    few: "{count} soubory ve složkách .git a node_modules byly vynechány. Nástroj je může vytvořit znovu.",
    many: "{count} souboru ve složkách .git a node_modules bylo vynecháno. Nástroj je může vytvořit znovu.",
    other: "{count} souborů ve složkách .git a node_modules bylo vynecháno. Nástroj je může vytvořit znovu.",
  },
  "error.import.fullPathsSkipped": {
    one: "{count} soubor byl vynechán, protože jeho název je úplná cesta v počítači.",
    few: "{count} soubory byly vynechány, protože jejich názvy jsou úplné cesty v počítači.",
    many: "{count} souboru bylo vynecháno, protože jejich názvy jsou úplné cesty v počítači.",
    other: "{count} souborů bylo vynecháno, protože jejich názvy jsou úplné cesty v počítači.",
  },
  "error.import.fullPathSkillsSkipped": {
    one: "{name}: {count} dovednost byla vynechána, protože název její složky je úplná cesta v počítači.",
    few: "{name}: {count} dovednosti byly vynechány, protože názvy jejich složek jsou úplné cesty v počítači.",
    many: "{name}: {count} dovednosti bylo vynecháno, protože názvy jejich složek jsou úplné cesty v počítači.",
    other: "{name}: {count} dovedností bylo vynecháno, protože názvy jejich složek jsou úplné cesty v počítači.",
  },
  "error.import.agentsWithoutItems": {
    one: "{count} agent nemá v exportu žádné dovednosti ani rutiny ({names}). Pokud nějaké měl, vytvořte nový export a importujte místo toho tento nový soubor. Každý import přidá novou kopii agenta.",
    few: "{count} agenti nemají v exportu žádné dovednosti ani rutiny ({names}). Pokud nějaké měli, vytvořte nový export a importujte místo toho tento nový soubor. Každý import přidá novou kopii agenta.",
    many: "{count} agenta nemá v exportu žádné dovednosti ani rutiny ({names}). Pokud nějaké měli, vytvořte nový export a importujte místo toho tento nový soubor. Každý import přidá novou kopii agenta.",
    other:
      "{count} agentů nemá v exportu žádné dovednosti ani rutiny ({names}). Pokud nějaké měli, vytvořte nový export a importujte místo toho tento nový soubor. Každý import přidá novou kopii agenta.",
  },
  "error.import.unlistedSkillsSkipped": {
    one: "{count} dovednost byla vynechána, protože není v exportu uvedena (agenti: {names}). Chcete-li ji získat, vytvořte nový export a importujte místo toho tento nový soubor.",
    few: "{count} dovednosti byly vynechány, protože nejsou v exportu uvedeny (agenti: {names}). Chcete-li je získat, vytvořte nový export a importujte místo toho tento nový soubor.",
    many: "{count} dovednosti bylo vynecháno, protože nejsou v exportu uvedeny (agenti: {names}). Chcete-li je získat, vytvořte nový export a importujte místo toho tento nový soubor.",
    other:
      "{count} dovedností bylo vynecháno, protože nejsou v exportu uvedeny (agenti: {names}). Chcete-li je získat, vytvořte nový export a importujte místo toho tento nový soubor.",
  },
  "error.import.onlyFullPaths":
    "Všechny názvy souborů v exportu jsou úplné cesty v počítači, takže nelze nic importovat. Vytvořte export znovu pomocí exportního agenta OpenBot.",
  "error.import.transferChannelThreadsLeftOut": "Vlákna kanálu {name} nebyla přesunuta. Jeho hlavní chat ano.",
  "error.import.transferFoldersLeftOut":
    "Složky jako node_modules, .venv a .git jsou ze souborů pracovního prostoru vynechány.",
  "error.import.empty": "Export je prázdný.",
  "error.import.remoteZipTooLarge": "Pro import na připojený server musí být export soubor .zip do 100 MB.",
  "error.import.hostBusy": "Server právě čte jiné exporty. Zkuste to znovu za pár minut.",
  "error.import.uploadDiskSpace":
    "Export vyžaduje {size} GB volného místa na disku serveru, ale volných je {free} GB. Uvolněte na serveru místo a poté export vyberte znovu.",
  "error.import.remoteZipTooLargeOldHost":
    "Tento server přijímá export o velikosti nejvýše 100 MB. Pro import většího exportu aktualizujte OpenBot na serveru.",
  "error.import.skillKept":
    "{name}: server už má dovednost „{skill}“, takže agent používá ji. Požádejte správce o její aktualizaci.",
  "error.import.skillRenamed":
    "{name}: název dovednosti „{skill}“ je příliš podobný názvu jiné dovednosti, proto byla uložena jako „{renamed}“.",
  "error.import.hermesNoProfiles":
    "Tato složka neobsahuje žádné profily Hermes. Vyberte složku Hermes, která obsahuje config.yaml nebo SOUL.md.",
  "error.import.hermesClosed": "Profily Hermes už nejsou otevřené. Načtěte je znovu.",
  "error.import.hermesProfileMissing": "Výběr obsahuje profil Hermes, který nebyl načten.",
  "error.import.hermesSoulLong":
    "{name}: soubor SOUL.md je delší než {limit} znaků, takže instrukce obsahují jeho začátek. Celý soubor je v imported/hermes/SOUL.md.",
  "error.import.hermesSkillSkipped": "{name}: dovednost „{skill}“ byla přeskočena. {reason}",
  "error.import.hermesSkillCodeAdded":
    "Obsahuje kód, který při čtení profilů neměla. Načtěte profily znovu, chcete-li ji povolit.",
  "error.import.hermesLinkNotSaved":
    "{name}: OpenBot nemohl uložit, který agent pochází z tohoto profilu, takže příští import ho přidá jako nového agenta.",
  "error.import.transferRemoteTooLarge":
    "Soubor přenosu pro připojený server musí mít méně než 100 MB. Vypněte soubory pracovního prostoru nebo exportujte méně agentů.",
  "error.import.transferNotFile": "Tento soubor není soubor přenosu OpenBot.",
  "error.import.transferNewer":
    "Tento soubor vytvořila novější verze aplikace OpenBot. Aktualizujte OpenBot a zkuste to znovu.",
  "error.import.transferEmpty": "Soubor neobsahuje žádné agenty ani nastavení.",
  "error.import.transferTooLarge":
    "Soubor přenosu musí mít méně než 2 GB a 50 000 souborů. Vypněte soubory pracovního prostoru nebo exportujte méně agentů.",
  "error.import.transferOverLimit":
    "Soubor přenosu musí mít méně než 64 GB a 500 000 souborů. Vypněte soubory pracovního prostoru nebo exportujte méně agentů.",
  "error.import.transferHostUpdate":
    "Tento server přijímá soubory přenosu do 2 GB a 50 000 souborů. Pro odeslání většího souboru server aktualizujte.",
  "error.import.transferCopyHistoryUnavailable":
    "Jeden z těchto serverů neumí kopírovat historii chatů. Aktualizujte na něm OpenBot nebo vypněte možnost „Historie chatů“.",
  "error.import.transferMessagesHostUpdate":
    "Na tomto serveru běží starší verze aplikace OpenBot, která neumí importovat zprávy z chatů a kanálů. Chcete-li je zachovat, před importem tohoto souboru server aktualizujte.",
  "error.import.transferAgentInvalid": "Agent {number} v souboru je neplatný, proto byl přeskočen.",
  "error.import.transferSettingsInvalid": "Nastavení aplikace v souboru je neplatné, proto nebylo importováno.",
  "error.import.transferModelMissing":
    "{name}: model „{model}“ zde zatím není dostupný, proto agent používá výchozí model. Jakmile bude jeho poskytovatel připraven, vyberte model znovu.",
  "error.import.transferModelWaits":
    "{name}: agent si ponechává model „{model}“. Chcete-li agenta používat, připojte poskytovatele {provider}.",
  "error.import.transferAgentSettingSkipped": "{name}: nastavení agenta nebylo použito. {reason}",
  "error.import.transferChannelInstructionsCut":
    "{name}: v souboru je pouze prvních {limit} znaků instrukcí kanálu, protože nový kanál jich může mít nejvýše {limit}.",
  "error.import.transferSettingSkipped": "{name} nebylo importováno. {reason}",
  "error.import.transferRoutineModelMissing":
    "{name}: model „{model}“ rutiny „{routine}“ zde zatím není dostupný, proto rutina používá model agenta.",
  "error.import.transferRunsSkipped": "{name}: historie spuštění rutiny „{routine}“ nebyla importována.",
  "error.import.transferSharedSkillsSkipped": "Sdílené dovednosti se nepodařilo načíst, proto nejsou v souboru.",
  "error.import.transferThreadModelMissing":
    "{name}: model „{model}“ vlákna „{thread}“ zde zatím není dostupný, proto vlákno používá model agenta.",
  "error.import.transferSharedSkillsNotAdded": "Sdílené dovednosti ze souboru se nepodařilo přidat na tento server.",
  "error.import.transferMemberPreferencesSkipped": {
    one: "Předvolby {count} člena se nepodařilo uložit.",
    few: "Předvolby {count} členů se nepodařilo uložit.",
    many: "Předvolby {count} člena se nepodařilo uložit.",
    other: "Předvolby {count} členů se nepodařilo uložit.",
  },
  "error.import.transferSharedSkillExists":
    "Sdílená dovednost s tímto názvem a jinými soubory už na tomto serveru existuje.",
  "error.import.transferServerPreferencesSkipped": {
    one: "{count} předvolba serveru v souboru zde není platná, proto nebyla importována.",
    few: "{count} předvolby serveru v souboru zde nejsou platné, proto nebyly importovány.",
    many: "{count} předvolby serveru v souboru zde není platné, proto nebylo importováno.",
    other: "{count} předvoleb serveru v souboru zde není platných, proto nebylo importováno.",
  },
  "error.import.transferRoutineFlowSkipped": "Import vynechal tok rutiny. {reason}",
  "error.import.transferCustomAgentCommand":
    "{name}: vlastní agenti se neimportují, protože spouštějí příkaz. Zkontrolujte příkaz „{command}“ a přidejte agenta znovu v Nastavení.",
  "error.import.transferOlderSkillLimit":
    "Starší verze aplikace OpenBot importuje pouze prvních {limit} dovedností každého agenta.",
  "error.import.transferSkillLimit":
    "{name}: v souboru je pouze prvních {limit} z jeho {total} dovedností, protože agent může mít nejvýše {limit} dovedností.",
  "error.import.transferFilesGone": {
    one: "{count} soubor byl během exportu smazán, takže v souboru není.",
    few: "{count} soubory byly během exportu smazány, takže v souboru nejsou.",
    many: "{count} souboru bylo během exportu smazáno, takže v souboru nejsou.",
    other: "{count} souborů bylo během exportu smazáno, takže v souboru nejsou.",
  },
  "error.import.transferFileBusy":
    "Položku „{item}“ používá jiný program, takže ji export nemůže přečíst. Zavřete tento program a zkuste to znovu.",
  "error.import.transferFileNoAccess":
    "OpenBot nemá oprávnění číst položku „{item}“. Změňte oprávnění a zkuste to znovu.",
  "error.import.transferFilePathLong":
    "Cesta k položce „{item}“ je příliš dlouhá, takže ji export nemůže přečíst. Přesuňte ji nebo přejmenujte, aby byla cesta kratší, a zkuste to znovu.",
  "error.import.transferFileUnreadable":
    "Export nemůže přečíst položku „{item}“. Zavřete programy, které ji používají, nebo ji přesuňte mimo tuto složku a zkuste to znovu.",
  "error.import.transferProviderKey": "{name}: zadejte jeho klíč API znovu v Nastavení.",
  "error.import.transferAgentEnv": "{name}: zadejte hodnoty {names} znovu v Nastavení.",
  "error.import.transferMcpValues":
    "{name}: server MCP byl přidán vypnutý. Zkontrolujte jeho příkaz, zadejte znovu jeho hodnoty a celou adresu a zapněte ho v Marketplace, Aplikace.",
  "error.import.transferMcpSignIn":
    "{name}: aplikace byla přidána vypnutá. Připojte ji znovu a zapněte v Marketplace, Aplikace.",
  "error.import.transferValuesCleared":
    "{name}: hodnoty, které mohou obsahovat tajný údaj, byly odebrány z jeho argumentů nebo adresy. Zadejte je znovu v Nastavení.",
  "error.import.transferSharedKept": {
    one: "{count} soubor ve složce Shared už zde existuje, takže zůstal beze změny.",
    few: "{count} soubory ve složce Shared už zde existují, takže zůstaly beze změny.",
    many: "{count} souboru ve složce Shared už zde existuje, takže zůstalo beze změny.",
    other: "{count} souborů ve složce Shared už zde existuje, takže zůstalo beze změny.",
  },
  "error.import.transferPartSkipped":
    "Některé části souboru se nepodařilo importovat. Ostatní části už na tomto serveru jsou, takže soubor neimportujte znovu.",
  "error.import.transferChannelInvalid": "Kanál {number} v souboru je neplatný, proto byl přeskočen.",
  "error.import.transferChannelLimit": "V souboru je pouze prvních {limit} kanálů.",
  "error.import.transferWorkflowInvalid": "Workflow v souboru je neplatné, proto bylo přeskočeno.",
  "error.import.transferRoutineWebhook":
    "{name}: rutina „{routine}“ má novou adresu webhooku. Otevřete ji, vytvořte nový tajný klíč a obojí předejte odesílateli.",
  "error.import.transferWorkflowWebhook":
    "{name}: workflow potřebuje novou adresu webhooku. Otevřete ho, vytvořte adresu znovu a předejte ji odesílateli.",
  "error.import.transferWorkflowConnection":
    "{name}: po připojení Slacku, Discordu nebo Telegramu zde vyberte připojení pro workflow znovu.",
  "error.import.transferWorkflowNewer":
    "{name}: některé kroky vyžadují novější verzi aplikace OpenBot. Zůstaly uloženy jako uzamčené poznámky.",
  "error.import.transferWorkflowNewerSettings":
    "{name}: některá nastavení vyžadují novější verzi aplikace OpenBot. Otevřete workflow a zkontrolujte jeho kroky.",
  "error.import.transferWorkflowPaused":
    "Importovaná workflow jsou pozastavena. Zkontrolujte každé workflow a pak ho obnovte.",
  "error.import.transferHistorySkipped": "{name}: historie chatu v souboru je neplatná, proto nebyla importována.",
  "error.import.transferChatsSkipped": {
    one: "{name}: {count} chat nebyl importován.",
    few: "{name}: {count} chaty nebyly importovány.",
    many: "{name}: {count} chatu nebylo importováno.",
    other: "{name}: {count} chatů nebylo importováno.",
  },
  "error.import.transferMessagesMissing":
    "{name}: některé zprávy v souboru chybí nebo je nelze přečíst. Ostatní zprávy byly importovány. Původní data zatím nemažte.",
  "error.import.transferMessagesTooLarge":
    "{name}: některé zprávy jsou příliš velké na přesun, proto nejsou v souboru.",
  "error.import.transferLocalScripts":
    "{name}: u tohoto agenta byla zapnuta možnost „Místní skripty“. Pokud souboru důvěřujete, zapněte ji znovu v jeho nastavení.",
  "error.import.transferAgentNewChats":
    "{name}: u tohoto agenta byla zapnuta možnost „Agent zahajuje nové chaty“. Pokud souboru důvěřujete, zapněte ji znovu v jeho nastavení.",
  "error.import.transferAlwaysAllow":
    "{name}: na druhém počítači jste tohoto agenta vždy povolovali. Zde se nejprve zeptá, dokud ho znovu nepovolíte.",
  "error.import.transferFolders": {
    one: "{name}: používal {count} složku mimo svůj pracovní prostor. Přidejte ji znovu v jeho nastavení v části Složky.",
    few: "{name}: používal {count} složky mimo svůj pracovní prostor. Přidejte je znovu v jeho nastavení v části Složky.",
    many: "{name}: používal {count} složky mimo svůj pracovní prostor. Přidejte je znovu v jeho nastavení v části Složky.",
    other:
      "{name}: používal {count} složek mimo svůj pracovní prostor. Přidejte je znovu v jeho nastavení v části Složky.",
  },
  "error.import.transferPartsClosed": "Přenos se serverem se zastavil. Zkuste to znovu.",
  "error.import.transferPartInvalid": "Část souboru přenosu nedorazila správně. Zkuste to znovu.",
  "error.import.transferStalled":
    "Nahrávání se zastavilo, protože server neodpověděl. Zkontrolujte připojení a zkuste to znovu.",
  "error.import.transferStepFailed": "Tento server to neuložil.",
  "error.import.transferNoSpace": "Na serveru není pro tento soubor přenosu dostatek volného místa na disku.",
  "error.import.transferDiskFull":
    "Na serveru není pro soubor přenosu dostatek volného místa na disku. Uvolněte na serveru místo a zkuste to znovu.",
  "error.import.transferQuotaReached":
    "Server dosáhl limitu úložiště, takže nemůže soubor přenosu uložit. Uvolněte na serveru místo a zkuste to znovu.",
  "error.import.transferStillPreparing":
    "Server soubor stále připravuje. Počkejte pár minut a zkuste to znovu se stejnými volbami.",
} as const satisfies PartialTranslation<typeof source>;
