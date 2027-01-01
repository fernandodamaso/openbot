import type { PartialTranslation } from "../../message";
import type { messages as source } from "../en/marketplace";

export const messages = {
  "marketplace.category.coding": "Programování",
  "marketplace.category.design": "Design",
  "marketplace.category.dataAnalytics": "Data a analytika",
  "marketplace.category.documents": "Dokumenty",
  "marketplace.category.productivity": "Produktivita",
  "marketplace.category.research": "Výzkum",
  "marketplace.category.automation": "Automatizace",
  "marketplace.category.other": "Ostatní",
  "marketplace.loadFailed": "Marketplace se nepodařilo načíst.",
  "marketplace.loading.skills": "Načítání dovedností",
  "marketplace.loading.agents": "Načítání agentů",
  "marketplace.noMatch.skills": "Tomuto hledání neodpovídají žádné dovednosti.",
  "marketplace.noMatch.agents": "Tomuto hledání neodpovídají žádní agenti.",
  "marketplace.loadMore": "Načíst další",
  "marketplace.version": "Verze {version}",

  "marketplace.title": "Marketplace",
  "marketplace.kinds": "Typy obsahu na Marketplace",
  "marketplace.tab.agents": "Agenti",
  "marketplace.tab.skills": "Dovednosti",
  "marketplace.description.apps": "Připojte nástroje a služby, se kterými vaši agenti pracují.",
  "marketplace.description.agents": "Připravení agenti s vlastními instrukcemi a dovednostmi.",
  "marketplace.description.skills": "Instrukce, které agenta naučí určitý úkol nebo práci s nástrojem.",

  "marketplace.plugins.missing": "Tento plugin není v katalogu OpenBot.",

  "marketplace.agents.loadingDetail": "Načítání podrobností o agentovi…",
  "marketplace.agents.skills": "Dovednosti",
  "marketplace.agents.routines": "Rutiny",
  "marketplace.agents.routineInactive": "Neaktivní",
  "marketplace.agents.by": "od {name}",
  "marketplace.agents.routineCount": {
    one: "{count} rutina",
    few: "{count} rutiny",
    many: "{count} rutiny",
    other: "{count} rutin",
  },
  "marketplace.agents.yours": "Vaši agenti",
  "marketplace.agents.all": "Všichni agenti",
  "marketplace.agents.missing": "Tento agent není na Marketplace.",
  "marketplace.agents.trust.reviewed":
    "Vytvořil jiný uživatel aplikace OpenBot. OpenBot ho před zveřejněním zkontroloval.",
  "marketplace.agents.trust.reviewedBeforeAdd":
    "Vytvořil jiný uživatel aplikace OpenBot. OpenBot ho před zveřejněním zkontroloval. Po přidání může jednat vaším jménem.",
  "marketplace.agents.trust.pending": "Sdílel jeho tvůrce před kontrolou ze strany OpenBot.",
  "marketplace.agents.trust.pendingBeforeAdd":
    "Sdílel jeho tvůrce před kontrolou ze strany OpenBot. Po přidání může jednat vaším jménem.",
  "marketplace.agents.source.pending": "Zatím nezkontrolováno",

  "marketplace.skill.loading": "Načítání dovednosti",
  "marketplace.try.readFailed": "OpenBot nemohl načíst dovednosti tohoto agenta. Zkuste to znovu.",
  "marketplace.try.enable": "Chcete-li tuto dovednost vyzkoušet, zapněte ji v nastavení agenta.",
  "marketplace.try.repair": "Chcete-li tuto dovednost vyzkoušet, opravte ji v nastavení agenta.",
  "marketplace.try.update": "Chcete-li vyzkoušet tuto verzi, aktualizujte tuto dovednost.",
  "marketplace.try.composerUnavailable": "Pole pro psaní zpráv agentovi není dostupné.",

  "marketplace.open": "Otevřít {name}",
  "marketplace.tab.apps": "Aplikace",
  "marketplace.crumbs.label": "Umístění",
  "marketplace.search.label": "Hledat na Marketplace",
  "marketplace.search.placeholder": "Hledat",
  "marketplace.installs": {
    one: "{installs} instalace",
    few: "{installs} instalace",
    many: "{installs} instalace",
    other: "{installs} instalací",
  },
  "marketplace.filter.clear": "Vymazat filtry",
  "marketplace.noMatch.apps": "Tomuto hledání neodpovídají žádné aplikace.",
  "marketplace.noMatch.filters": "Filtrům nic neodpovídá.",
  "marketplace.noMatch.showAgents": {
    one: "Zobrazit {count} agenta",
    few: "Zobrazit {count} agenty",
    many: "Zobrazit {count} agenta",
    other: "Zobrazit {count} agentů",
  },
  "marketplace.noMatch.showApps": {
    one: "Zobrazit {count} aplikaci",
    few: "Zobrazit {count} aplikace",
    many: "Zobrazit {count} aplikace",
    other: "Zobrazit {count} aplikací",
  },
  "marketplace.noMatch.showSkills": {
    one: "Zobrazit {count} dovednost",
    few: "Zobrazit {count} dovednosti",
    many: "Zobrazit {count} dovednosti",
    other: "Zobrazit {count} dovedností",
  },
  "marketplace.empty.agents": "Na Marketplace zatím nejsou žádní agenti.",
  "marketplace.empty.apps": "Na Marketplace zatím nejsou žádné aplikace.",
  "marketplace.empty.skills": "Na Marketplace zatím nejsou žádné dovednosti.",
  "marketplace.properties.creator": "Tvůrce",
  "marketplace.properties.category": "Kategorie",
  "marketplace.properties.version": "Verze",
  "marketplace.properties.updated": "Aktualizováno",
  "marketplace.properties.installs": "Instalace",

  "marketplace.agent.add": "Přidat",
  "marketplace.agent.addNamed": "Přidat {name}",
  "marketplace.agent.addAgent": "Přidat agenta",
  "marketplace.agent.added": "Přidáno",
  "marketplace.agent.updateAvailable": "Je dostupná aktualizace",
  "marketplace.agent.update": "Aktualizovat",
  "marketplace.agent.openChat": "Otevřít chat",

  "marketplace.agentUpdate.title": "Aktualizovat {name}?",
  "marketplace.agentUpdate.body": {
    one: "{count} dovednost má místní změny. Zůstane beze změny, pokud nevyberete Nahradit.",
    few: "{count} dovednosti mají místní změny. Zůstanou beze změny, pokud nevyberete Nahradit.",
    many: "{count} dovednosti má místní změny. Zůstanou beze změny, pokud nevyberete Nahradit.",
    other: "{count} dovedností má místní změny. Zůstanou beze změny, pokud nevyberete Nahradit.",
  },
  "marketplace.agentUpdate.listLabel": "Dovednosti s místními změnami",
  "marketplace.agentUpdate.keep": "Vaše změny zůstanou",
  "marketplace.agentUpdate.lost": "Vaše změny budou ztraceny",
  "marketplace.agentUpdate.choiceLabel": "Ponechat nebo nahradit {name}",
  "marketplace.agentUpdate.keepOption": "Ponechat",
  "marketplace.agentUpdate.replace": "Nahradit",
  "marketplace.agentUpdate.others": {
    one: "Aktualizuje se také {count} další dovednost.",
    few: "Aktualizují se také {count} další dovednosti.",
    many: "Aktualizuje se také {count} další dovednosti.",
    other: "Aktualizuje se také {count} dalších dovedností.",
  },
  "marketplace.agentUpdate.confirm": "Aktualizovat agenta",

  "marketplace.app.connect": "Připojit",
  "marketplace.app.reconnect": "Znovu připojit",
  "marketplace.app.connectNamed": "Připojit {name}",
  "marketplace.app.reconnectNamed": "Znovu připojit {name}",
  "marketplace.app.addAgent": "Přidat agenta",
  "marketplace.app.addAgentNamed": "Přidat agenta pro {name}",
  "marketplace.app.connected": "Připojeno",
  "marketplace.app.attention": "Vyžaduje pozornost",
  "marketplace.app.partialTitle": "{name} není kompletní",
  "marketplace.app.partialDescription":
    "Některé jeho aplikace nebo dovednosti nejsou nainstalované. Znovu připojit je nainstaluje.",
  "marketplace.app.pausedTitle": "{name} je vypnuto",
  "marketplace.app.pausedDescription": "Agenti nedostávají nástroje aplikace {name}. Znovu připojit ji zapne.",
  "marketplace.app.notConnected": "Nepřipojeno",
  "marketplace.app.paused": "Pozastaveno",
  "marketplace.app.custom": "Server MCP",
  "marketplace.app.githubTagline": "Repozitáře, issues a pull requesty",
  "marketplace.app.onePasswordTagline": "Přihlašování na weby pomocí sdílených přihlašovacích údajů",
  "marketplace.app.slackTagline": "Zmínky a přímé zprávy ve Slacku",
  "marketplace.app.discordTagline": "Zmínky a přímé zprávy na Discordu",
  "marketplace.app.telegramTagline": "Skupiny a přímé chaty v Telegramu",
  "marketplace.app.whatsappTagline": "Váš vlastní chat a lidé, které povolíte v WhatsAppu",
  "marketplace.app.bitwardenTagline": "Přihlašování na weby pomocí přihlašovacích údajů ze sdílené složky",
  "marketplace.app.protonPassTagline": "Přihlašování na weby pomocí přihlašovacích údajů ze sdíleného trezoru",
  "marketplace.xApp.title": "X",
  "marketplace.xApp.tagline": "Odpovězte na příspěvek na X zmínkou @openbot_ a agent udělá práci za vás",
  "marketplace.xApp.description":
    "X přidá na tento server jednoho agenta, také pojmenovaného X. Na X odpovězte na jakýkoli příspěvek a zmiňte @openbot_ s tím, co potřebujete: shrnout, přeložit, napsat návrh odpovědi, uložit poznámku nebo nastavit připomínku. Rozšíření OpenBot pro Chrome příspěvek přečte a pošle ho agentovi pro X a X vaši odpověď zveřejní jako obvykle. Odpověď na vás čeká v chatu X v OpenBot. Agent pro X nikdy na X nezveřejňuje příspěvky, nelajkuje, nesleduje ani neposílá zprávy.",
  "marketplace.xApp.developer": "OpenBot",
  "marketplace.xApp.notSetUp": "Nenastaveno",
  "marketplace.xApp.setUp": "Nastavit",
  "marketplace.xApp.howTitle": "Jak to funguje",
  "marketplace.xApp.howReplyTitle": "Odpovězte na X.",
  "marketplace.xApp.howReply":
    "Odpovězte na jakýkoli příspěvek a zmiňte @openbot_ s tím, co chcete, například „@openbot_ shrň toto“.",
  "marketplace.xApp.howSendTitle": "Rozšíření to odešle.",
  "marketplace.xApp.howSend":
    "OpenBot pro Chrome přečte příspěvek i příspěvky nad ním a pošle je agentovi pro X. X vaši odpověď zveřejní jako obvykle.",
  "marketplace.xApp.howWorkTitle": "X udělá práci.",
  "marketplace.xApp.howWork": "Odpověď čeká v chatu X v OpenBot. Na X se nic z OpenBot nezobrazí.",
  "marketplace.xApp.agentTitle": "Agent",
  "marketplace.xApp.agentDescription": "X odpovídá na každý příspěvek, který pošlete z X, ve vlastním chatu.",
  "marketplace.xApp.extensionTitle": "V Chrome",
  "marketplace.xApp.extensionDescription": "X funguje pouze přes rozšíření OpenBot pro Chrome.",
  "marketplace.xApp.extensionName": "OpenBot pro Chrome",
  "marketplace.xApp.extensionNote":
    "Otevřete jeho boční panel a přihlaste se k tomuto serveru. Příspěvek čte pouze tehdy, když odpovíte zmínkou @openbot_.",
  "marketplace.xApp.getExtension": "Získat rozšíření",
  "marketplace.xApp.stepExtension": "Rozšíření",
  "marketplace.xApp.stepAgent": "Agent",
  "marketplace.xApp.next": "Další",
  "marketplace.xApp.extensionStepTitle": "Přidejte OpenBot do Chrome",
  "marketplace.xApp.extensionStepDescription":
    "Rozšíření přečte příspěvek na X, když odpovíte zmínkou @openbot_, a pošle ho na tento server.",
  "marketplace.xApp.extensionStepStore": "Otevřete stránku OpenBot v Internetovém obchodě Chrome",
  "marketplace.xApp.extensionStepAdd": "Klikněte na Přidat do Chromu",
  "marketplace.xApp.extensionStepSignIn": "Otevřete boční panel OpenBot a přihlaste se k tomuto serveru",
  "marketplace.xApp.agentStepTitle": "Přidejte agenta pro X",
  "marketplace.xApp.agentStepDescription": "X dostává příspěvky, které posíláte z X. OpenBot ho přidá na tento server.",
  "marketplace.xApp.agentDoesReceive": "Dostává každý příspěvek, na který na X odpovíte s @openbot_",
  "marketplace.xApp.agentDoesWork":
    "Shrnuje, překládá, připravuje návrhy odpovědí, ukládá poznámky a nastavuje připomínky",
  "marketplace.xApp.agentDoesNoPost": "Nikdy nezveřejňuje na X: odpověď čeká v jeho chatu",
  "marketplace.xApp.addAgent": "Přidat agenta",
  "marketplace.xApp.doneTitle": "X je připraveno",
  "marketplace.xApp.doneDescription": "Odpovězte na příspěvek na X a zmiňte @openbot_. Odpověď bude čekat v chatu X.",
  "marketplace.app.onePasswordCategory": "Správa přihlášení a přístupových údajů",
  "marketplace.app.yourApps": "Vaše aplikace",
  "marketplace.app.off": "Vypnuto",
  "marketplace.app.addCustom": "Přidat vlastní",
  "marketplace.app.server": "Server",
  "marketplace.app.command": "Příkaz",
  "marketplace.app.address": "Adresa",
  "marketplace.app.disconnect.title": "Odpojit {name}",
  "marketplace.app.disconnect.description":
    "Odeberete {name} a jeho dovednosti z tohoto počítače. Později ho můžete znovu připojit.",
  "marketplace.app.disconnect.action": "Odpojit",
  "marketplace.app.remove.title": "Odebrat server",
  "marketplace.app.remove.description": "Vaši agenti už tento server nebudou moci používat. Jeho nastavení se smaže.",
  "marketplace.app.remove.action": "Odebrat",
  "marketplace.app.remove.confirmTitle": "Odebrat {name}?",
  "marketplace.app.remove.keep": "Ponechat",
  "marketplace.app.replace.title": "Nahradit {server}?",
  "marketplace.app.replace.description":
    "Už máte server s názvem {server}, ale není to {name}. Nahradit ho serverem {name}? Jeho adresa a uložené klíče se smažou.",
  "marketplace.app.replace.action": "Nahradit",
  "marketplace.app.connection": "Připojení",
  "marketplace.app.access.use": "Může používat",
  "marketplace.app.access.noAgents": "Žádní agenti",
  "marketplace.app.access.agentsOf": "Agenti, kteří mohou používat {name}",
  "marketplace.app.access.chooseAgents": "{name}: {summary}. Vybrat agenty",
  "marketplace.app.access.discardDescription": "Vaše změny agentů, kteří mohou používat {name}, budou ztraceny.",
  "marketplace.app.access.level": "Přístup role {role} k {name}",
  "marketplace.app.setup.account": "Přihlaste se v prohlížeči ke svému účtu {name}.",
  "marketplace.app.setup.key": "Vyžaduje klíč API z vašeho účtu {name}.",
  "marketplace.app.setup.keySaved": "{field} uloženo na {host}.",
  "marketplace.app.account.removeDescription": "OpenBot smaže přihlášení tohoto účtu na {host}.",
  "marketplace.app.account.nameTaken": "Jiný účet už má název {name}. Vyberte jiný název.",
  "marketplace.app.setup.desktop": "Běží v desktopové aplikaci {name} na adrese {address}.",
  "marketplace.app.setup.desktopConnected": "Připojeno k {address}.",
  "marketplace.app.setup.open": "Není potřeba přihlášení ani klíč.",
  "marketplace.app.blocked.update":
    "Na {host} běží starší verze aplikace OpenBot, která neumí připojovat aplikace. Aktualizujte OpenBot na {host} nebo o to požádejte jeho vlastníka.",
  "marketplace.app.blocked.member":
    "Aplikace na {host} může připojovat jen vlastník nebo správce. Požádejte některého z nich, aby připojil {name}, nebo aby aktualizoval OpenBot na {host}, aby mohli aplikace připojovat i členové.",
  "marketplace.app.blocked.mac": "{name} funguje pouze na Macu, na kterém běží OpenBot.",
  "marketplace.app.connectAgain": "Připojit znovu",
  "marketplace.app.automation.askOnInstall": "Požádat macOS o přístup při instalaci",
  "marketplace.app.automation.title": "Přístup k aplikacím Apple",
  "marketplace.app.automation.description":
    "macOS zobrazí jednu výzvu pro každou aplikaci. Zavřená aplikace se na okamžik otevře a pak ukončí.",
  "marketplace.app.automation.request": "Požádat o přístup",
  "marketplace.app.automation.allowed": "OpenBot teď může ovládat všechny aplikace Apple.",
  "marketplace.app.automation.refused":
    "macOS neudělil přístup k {apps}. Povolte OpenBot v Nastavení systému › Soukromí a zabezpečení › Automatizace.",
  "marketplace.app.automation.failed": "OpenBot nemohl požádat macOS o {apps}. Zkuste to znovu.",
  "marketplace.app.automation.app.calendar": "Kalendář",
  "marketplace.app.automation.app.contacts": "Kontakty",
  "marketplace.app.automation.app.mail": "Mail",
  "marketplace.app.automation.app.notes": "Poznámky",
  "marketplace.app.automation.app.reminders": "Připomínky",
  "marketplace.app.automation.app.messages": "Zprávy",
  "marketplace.app.automation.app.safari": "Safari",
  "marketplace.app.signInTitle": "Přihlaste se znovu do {name}",
  "marketplace.app.signInDescription":
    "{name} odmítl uložené přihlášení. Vaši agenti ho nebudou moci používat, dokud se znovu nepřihlásíte.",

  "marketplace.plugin.aave.tagline": "Data a transakce Aave",
  "marketplace.plugin.aave.description":
    "Aave pomáhá uživatelům prozkoumávat aktuální trhy Aave V3 a V4, kontrolovat pozice peněženek a správu DAO, simulovat půjčovací akce a připravovat neúschovní transakce. Každá transakce se vrací nepodepsaná: plugin čte trhy a sestaví volání, peněženka zůstává pod kontrolou uživatele.",
  "marketplace.plugin.aave.app":
    "Aktuální trhy V3 a V4, pozice peněženek, správa DAO a připravené transakce přes jeden server MCP.",
  "marketplace.plugin.aave.prompt.stablecoinYield": "Kde teď na Aave získám nejvyšší výnos na stablecoinech?",
  "marketplace.plugin.aave.prompt.usdcRates": "Co teď platí víc za USDC na Ethereu, Aave V3 nebo V4?",
  "marketplace.plugin.aave.prompt.healthFactor":
    "Jaký je health factor adresy 0x0a42b2f3a0d54157dbd7cc346335a4f1909fc02c a jak daleko je od likvidace?",
  "marketplace.plugin.t3Code.tagline": "Spouštění a sledování vláken T3 Code",
  "marketplace.plugin.t3Code.description":
    "Umožněte agentům spouštět vlákna T3 Code ve vašich projektech, čekat na ně a číst jejich výsledky. T3 Code rozhoduje, co OpenBot smí dělat: Pouze pro čtení, Pod dohledem nebo Plný přístup.",
  "marketplace.plugin.t3Code.app": "Vlákna, projekty a modely prostředí T3 Code.",
  "marketplace.plugin.t3Code.prompt.launch": "Spusť v mém projektu vlákno T3 Code, které opraví selhávající test.",
  "marketplace.plugin.t3Code.prompt.wait":
    "Počkej, až moje vlákna T3 Code skončí, a řekni mi, která potřebují odpověď.",
  "marketplace.plugin.t3Code.prompt.list": "Která vlákna T3 Code právě běží?",
  "marketplace.t3Code.steps": "Kroky",
  "marketplace.t3Code.step.where": "Kde běží",
  "marketplace.t3Code.step.signIn": "Přihlášení",
  "marketplace.t3Code.step.agents": "Agenti",
  "marketplace.t3Code.where.title": "Kde běží T3 Code?",
  "marketplace.t3Code.where.description": "OpenBot se připojí k serveru MCP této instance T3 Code.",
  "marketplace.t3Code.where.choice": "Kde běží T3 Code",
  "marketplace.t3Code.where.here": "Tento počítač",
  "marketplace.t3Code.where.server": "Server {name}",
  "marketplace.t3Code.where.found": "Nalezeno",
  "marketplace.t3Code.where.looking": "Hledání",
  "marketplace.t3Code.where.notRunning": "Neběží",
  "marketplace.t3Code.where.foundHint": "{address} · verze {version}",
  "marketplace.t3Code.where.notRunningHint": "Chcete-li T3 Code používat tady, otevřete ho v tomto počítači.",
  "marketplace.t3Code.where.notRunningServerHint": "Chcete-li T3 Code používat tam, spusťte ho na {name}.",
  "marketplace.t3Code.where.other": "Jiný počítač",
  "marketplace.t3Code.where.otherHint": "Použijte jeho MCP URL z T3 Code › Nastavení › Sdílení a přístup.",
  "marketplace.t3Code.where.address": "MCP URL",
  "marketplace.t3Code.where.invalid": "Vložte MCP URL, které zobrazuje T3 Code.",
  "marketplace.t3Code.where.notSecure":
    "Přihlášení vyžaduje adresu https. Zapněte v T3 Code funkci T3 Connect a použijte její MCP URL.",
  "marketplace.t3Code.agents.title": "Vyberte agenty, kteří používají T3 Code",
  "marketplace.t3Code.agents.description":
    "Nástroje T3 Code získají pouze tito agenti. Později to můžete na této stránce změnit.",
  "marketplace.t3Code.agents.label": "Agenti, kteří mohou používat T3 Code",
  "marketplace.plugin.canva.tagline": "Návrhy, podklady a exporty",
  "marketplace.plugin.canva.description":
    "Canva umožňuje uživatelům vytvářet a upravovat návrhy slovy, prohledávat vlastní knihovnu návrhů, nahrávat a organizovat podklady, exportovat ve formátu pro daný kanál a přidávat komentáře přímo k práci. Každý uživatel se přihlásí ke svému účtu Canva a agent může dělat totéž co tento účet.",
  "marketplace.plugin.canva.app":
    "Tvorba a úprava návrhů, vyhledávání v knihovně, správa podkladů a značky, exporty a komentáře přes jeden server MCP.",
  "marketplace.plugin.canva.prompt.recentDesign": "Ukaž mi můj naposledy upravený návrh v Canvě.",
  "marketplace.plugin.canva.prompt.socialResize":
    "Změň velikost mého plakátu ke spuštění pro Instagram a exportuj oba jako PNG.",
  "marketplace.plugin.canva.prompt.deckFromNotes": "Přeměň tyto poznámky k vydání v prezentaci Canva o šesti snímcích.",
  "marketplace.plugin.linear.tagline": "Úkoly a třídění projektů",
  "marketplace.plugin.linear.description":
    "Linear umožňuje agentům vypisovat přiřazené úkoly, třídit backlog, aktualizovat stavy a připravovat nové úkoly v pracovním prostoru přihlášeného účtu. Každý uživatel se přihlásí ke svému účtu Linear v prohlížeči.",
  "marketplace.plugin.linear.app":
    "Vyhledávání úkolů, třídění, aktualizace stavů a vytváření úkolů přes server MCP služby Linear s přihlášením v prohlížeči.",
  "marketplace.plugin.linear.prompt.myWeek": "Co je mi na tento týden přiřazeno?",
  "marketplace.plugin.linear.prompt.backlog": "Roztřiď backlog: co je zastaralé, zablokované nebo bez vlastníka?",
  "marketplace.plugin.linear.prompt.newIssue": "Založ úkol pro pád v synchronizační frontě s kroky k reprodukci.",
  "marketplace.plugin.notion.tagline": "Dokumenty a znalostní báze",
  "marketplace.plugin.notion.description":
    "Notion umožňuje agentům číst a psát stránky, prohledávat pracovní prostor a udržovat poznámky ze schůzek i specifikace tam, kde tým už pracuje. Každý uživatel se přihlásí ke svému účtu Notion v prohlížeči.",
  "marketplace.plugin.notion.app":
    "Vyhledávání, čtení a psaní stránek a navigace v pracovním prostoru přes server MCP služby Notion s přihlášením v prohlížeči.",
  "marketplace.plugin.notion.prompt.findSpec": "Najdi aktuální specifikaci spuštění a shrň otevřené otázky.",
  "marketplace.plugin.notion.prompt.meetingNotes":
    "Přeměň tyto odrážky ve strukturovaný zápis ze schůzky v mém týmovém prostoru.",
  "marketplace.plugin.notion.prompt.updateDoc": "Aktualizuj dokument pro zaškolení o nový kontrolní seznam k vydání.",
  "marketplace.plugin.cobrain.tagline": "Sdílená paměť pro vaše AI agenty",
  "marketplace.plugin.cobrain.description":
    "Cobrain je paměť ve formátu Markdown, kterou může číst a zapisovat každá připojená AI. Agenti si před prací načtou kontext klienta nebo projektu, prohledají minulé poznámky a rozhodnutí a uloží, co se naučí, takže další vlákno naváže tam, kde předchozí skončilo. Každý uživatel se přihlásí ke svému účtu Cobrain.",
  "marketplace.plugin.cobrain.app": "Čtení, vyhledávání a zapisování poznámek v Cobrain přes jeden server MCP.",
  "marketplace.plugin.cobrain.prompt.startSession": "Než začneme, načti můj kontext v Cobrain pro tento projekt.",
  "marketplace.plugin.cobrain.prompt.searchDecision": "Prohledej mé poznámky v Cobrain, co jsme rozhodli ohledně cen.",
  "marketplace.plugin.cobrain.prompt.saveNote": "Ulož do Cobrain poznámku s tím, co jsme dnes udělali a co zbývá.",
  "marketplace.plugin.honcho.tagline": "Vaše paměť napříč AI nástroji",
  "marketplace.plugin.honcho.description":
    "Honcho od Plastic Labs dává agentům dlouhodobou paměť o vás, kterou mohou sdílet další připojené AI nástroje. Agenti ukládají, co se naučí, a Honcho z toho vytváří model vašich preferencí, cílů a způsobu práce. Agenti se ho před začátkem ptají. Agenti OpenBot si udržují i vlastní paměť; Honcho je paměť, která vás provází do dalších nástrojů. Zprávy, které agenti uloží, jdou do vašeho účtu Honcho.",
  "marketplace.plugin.honcho.app":
    "Ukládání a dotazování dlouhodobé paměti ve vašich pracovních prostorech Honcho přes jeden server MCP.",
  "marketplace.plugin.honcho.prompt.recall": "Než začneme, zeptej se Honcho, co ví o tom, jak rád pracuji.",
  "marketplace.plugin.honcho.prompt.save": "Ulož rozhodnutí z tohoto vlákna do Honcho.",
  "marketplace.plugin.honcho.prompt.preferences": "Co říká Honcho o mém stylu psaní? Použij ho pro tento návrh.",
  "marketplace.plugin.honcho.hint.apiKey": "Vytvořte klíč na app.honcho.dev.",
  "marketplace.plugin.hindsight.tagline": "Paměť, která se časem učí",
  "marketplace.plugin.hindsight.description":
    "Hindsight od Vectorize dává agentům dlouhodobou paměť v Hindsight Cloud. Agenti uchovávají fakta a události, vyvolávají je podle významu, času a entity a vyhodnocují je pro tvorbu mentálních modelů. Vzpomínky jsou uloženy v bankách a agenti mohou vytvořit banku pro každý projekt nebo osobu. Agenti OpenBot si udržují i vlastní paměť; Hindsight je paměť, kterou mohou sdílet další připojené AI nástroje. To, co agenti uloží, jde do vašeho účtu Hindsight Cloud.",
  "marketplace.plugin.hindsight.app":
    "Ukládání, vyvolávání a vyhodnocování vzpomínek v bankách Hindsight Cloud přes jeden server MCP.",
  "marketplace.plugin.hindsight.prompt.recall": "Než začneme, zjisti z Hindsight, co o tomto projektu víme.",
  "marketplace.plugin.hindsight.prompt.retain": "Ulož rozhodnutí a otevřené otázky z tohoto vlákna do Hindsight.",
  "marketplace.plugin.hindsight.prompt.reflect":
    "Vyhodnoť mé vzpomínky v Hindsight: jaké vzorce vidíš v mé práci za poslední měsíc?",
  "marketplace.plugin.hindsight.hint.apiKey": "Vytvořte klíč na stránce Connect v Hindsight Cloud.",
  "marketplace.plugin.figma.tagline": "Návrhy a prototypy",
  "marketplace.plugin.figma.description":
    "Figma umožňuje agentům číst návrhové soubory, zkoumat komponenty, styly a proměnné a předávat produkční specifikace vývojářům. Připojuje se k serveru MCP v desktopové aplikaci Figma v tomto počítači. Server zatím umí návrhy pouze číst; podpora zápisu se připravuje.",
  "marketplace.plugin.figma.app":
    "Kontext návrhu, metadata, proměnné a snímky obrazovky přes server MCP v desktopové aplikaci Figma. Zatím jen pro čtení.",
  "marketplace.plugin.figma.prompt.handoff": "Připrav předání souboru pokladny: vypiš obrazovky, komponenty a styly.",
  "marketplace.plugin.figma.prompt.audit": "Zkontroluj tento soubor z hlediska nekonzistentních rozestupů a barev.",
  "marketplace.plugin.figma.prompt.assets": "Extrahuj marketingové ikony ve 2x rozlišení pro balíček aplikace.",
  "marketplace.plugin.paper.tagline": "Používá Paper Desktop",
  "marketplace.plugin.paper.description":
    "Paper umožňuje agentům číst a upravovat návrhový soubor otevřený v Paper Desktop: zkoumat kreslicí plátna, výběry, vypočtené styly, JSX a tokeny a vytvářet či měnit rámce, text a styly. Nainstalujte Paper Desktop, jednou ho otevřete a před začátkem otevřete soubor. OpenBot spustí Paper CLI, které Paper Desktop instaluje. Paper nevyžaduje žádný klíč. Nástroje pro zápis mění otevřený soubor, proto každý zápis před schválením zkontrolujte.",
  "marketplace.plugin.paper.app":
    "Čte a upravuje otevřený soubor v Paper Desktop přes místní server MCP zprostředkovaný Paper CLI. Vyžaduje Paper Desktop s otevřeným souborem.",
  "marketplace.plugin.paper.prompt.implement":
    "Implementuj vybraný rámec z Paperu v tomto repozitáři podle našich kódových konvencí.",
  "marketplace.plugin.paper.prompt.codeToDesign":
    "Použij styly z tohoto repozitáře a navrhni v Paperu stránku nastavení.",
  "marketplace.plugin.paper.prompt.tokens":
    "Vypiš designové tokeny v otevřeném souboru Paper a porovnej je s naším motivem.",
  "marketplace.plugin.paperCloud.tagline": "Bez potřeby Paper Desktop",
  "marketplace.plugin.paperCloud.description":
    "Paper umožňuje agentům číst a upravovat vaše návrhové soubory Paper: zkoumat kreslicí plátna, výběry, vypočtené styly, JSX a tokeny a vytvářet či měnit rámce, text a styly. Přihlaste se ke svému účtu Paper. OpenBot se připojí ke vzdálenému serveru MCP služby Paper, takže nepotřebujete Paper Desktop, a to ani když agenti běží na serveru. Paper tento server označuje jako předběžný přístup. Nástroje pro zápis mění váš soubor, proto každý zápis před schválením zkontrolujte.",
  "marketplace.plugin.paperCloud.app":
    "Čte a upravuje vaše soubory Paper přes vzdálený server MCP služby Paper. Každý uživatel se přihlásí ke svému účtu Paper.",
  "marketplace.plugin.paperCloud.prompt.codeToDesign":
    "Použij styly z tohoto repozitáře a navrhni v Paperu stránku nastavení.",
  "marketplace.plugin.paperCloud.prompt.tokens":
    "Vypiš designové tokeny v mém souboru Paper a porovnej je s naším motivem.",
  "marketplace.plugin.higgsfield.tagline": "AI obrázky, videa a zvuk",
  "marketplace.plugin.higgsfield.description":
    "Higgsfield umožňuje agentům generovat obrázky, videa, postavy a zvuk pomocí modelů Higgsfield, jako jsou Seedance, Kling, Veo a MiniMax Hailuo, kontrolovat zůstatek kreditů a procházet knihovnu Asset Library. Výsledky se ukládají do sekce Assets v účtu Higgsfield uživatele. Každý uživatel se přihlásí ke svému účtu Higgsfield v prohlížeči. Každé generování spotřebovává kredity tohoto účtu za standardní sazby, a to i u neomezeného tarifu.",
  "marketplace.plugin.higgsfield.app":
    "Generování obrázků, videí a zvuku, postavy, kredity a podklady přes server MCP služby Higgsfield s přihlášením v prohlížeči.",
  "marketplace.plugin.higgsfield.prompt.credits": "Kolik mám kreditů v Higgsfield?",
  "marketplace.plugin.higgsfield.prompt.productShot":
    "Vytvoř v Higgsfield produktovou fotku keramického hrnku na dřevěném stole.",
  "marketplace.plugin.higgsfield.prompt.clip": "Vytvoř v Higgsfield 5sekundové video vln při západu slunce.",
  "marketplace.plugin.sunra.tagline": "AI obrázky, videa, zvuk a 3D",
  "marketplace.plugin.sunra.description":
    "Sunra umožňuje agentům vytvářet obrázky, videa, zvuk a 3D modely pomocí modelů jako GPT Image, Nano Banana, Seedream, FLUX, Seedance, Kling a Veo, kontrolovat zůstatek kreditů a prohlížet výsledky. Výsledky se ukládají do projektu v účtu Sunra uživatele. Každý uživatel se přihlásí ke svému účtu Sunra v prohlížeči. Sunra nejprve sdělí cenu každého generování a kredity účtu utratí až po potvrzení.",
  "marketplace.plugin.sunra.app":
    "Generování obrázků, videí, zvuku a 3D, kredity a výsledky přes server MCP služby Sunra s přihlášením v prohlížeči.",
  "marketplace.plugin.sunra.prompt.balance": "Kolik mám kreditů v Sunra?",
  "marketplace.plugin.sunra.prompt.poster": "Vytvoř v Sunra plakát nočního trhu v dešti na výšku.",
  "marketplace.plugin.sunra.prompt.clip":
    "Vytvoř v Sunra 5sekundové video papírové lodičky na řece. Nejprve mi řekni cenu.",
  "marketplace.plugin.elevenlabs.tagline": "Řeč, hlasy a hlasoví agenti",
  "marketplace.plugin.elevenlabs.description":
    "ElevenLabs umožňuje agentům převádět text na řeč, pracovat s hlasy a vytvářet, testovat a kontrolovat hlasové agenty ElevenLabs a jejich konverzace. Vygenerovaný zvuk se vrací jako krátkodobý odkaz ke stažení. Každý uživatel se přihlásí ke svému účtu ElevenLabs v prohlížeči a každé generování spotřebovává kredity tohoto účtu.",
  "marketplace.plugin.elevenlabs.app":
    "Převod textu na řeč, hlasy a správa hlasových agentů přes server MCP služby ElevenLabs s přihlášením v prohlížeči.",
  "marketplace.plugin.elevenlabs.prompt.speech":
    "Přečti tento odstavec nahlas klidným hlasem ElevenLabs a pošli mi zvuk.",
  "marketplace.plugin.elevenlabs.prompt.agents":
    "Vypiš mé hlasové agenty ElevenLabs a hlas, který každý z nich používá.",
  "marketplace.plugin.elevenlabs.prompt.conversations":
    "Shrň posledních deset konverzací mého hlasového agenta podpory.",
  "marketplace.plugin.appleApps.tagline": "Mail, Kalendář a další na vašem Macu",
  "marketplace.plugin.appleApps.description":
    "Aplikace Apple umožňují agentům používat Mail, Kalendář, Kontakty, Připomínky, Poznámky, Zprávy a Safari na tomto Macu. Funguje pouze na macOS. OpenBot spouští mcp-icloud, komunitní server, který nevytvořil Apple ani OpenBot. Server ovládá aplikace pomocí AppleScriptu v tomto počítači a nevyžaduje žádný účet ani klíč. Při instalaci může OpenBot požádat macOS o přístup ke všem těmto aplikacím najednou, s jednou výzvou pro každou aplikaci. Pokud to neuděláte, macOS se zeptá při prvním použití aplikace agentem. Později to můžete změnit v Nastavení systému › Soukromí a zabezpečení › Automatizace. Agenti mohou odesílat e-maily a iMessage a měnit nebo mazat události, kontakty a připomínky, proto každý zápis před schválením zkontrolujte. To, co nástroje přečtou, například text e-mailu, se odesílá poskytovateli modelu agenta.",
  "marketplace.plugin.appleApps.app":
    "Mail, Kalendář, Kontakty, Připomínky, Poznámky, Zprávy a Safari přes místní server mcp-icloud. Vyžaduje macOS a přístup k Automatizaci.",
  "marketplace.plugin.appleApps.prompt.unread": "Shrň moje dnešní nepřečtené e-maily v Apple Mailu.",
  "marketplace.plugin.appleApps.prompt.today": "Co mám v Apple Kalendáři dnes a zítra?",
  "marketplace.plugin.appleApps.prompt.schedule":
    "Najdi nejnovější e-mail o projektové schůzce a přidej schůzku do mého kalendáře.",
  "marketplace.plugin.sentry.tagline": "Chyby a třídění pádů",
  "marketplace.plugin.sentry.description":
    "Sentry umožňuje agentům vyhledávat nedávné chyby, zkoumat trasování zásobníku a dotčená vydání a shrnout, co přestalo fungovat po nasazení. Každý uživatel se přihlásí ke svému účtu Sentry v prohlížeči.",
  "marketplace.plugin.sentry.app":
    "Vyhledávání chyb, kontrola událostí a stav vydání přes server MCP služby Sentry s přihlášením v prohlížeči.",
  "marketplace.plugin.sentry.prompt.newErrors": "Jaké nové chyby se objevily od včerejšího nasazení?",
  "marketplace.plugin.sentry.prompt.topCrash":
    "Vysvětli nejčastější pád v mobilním projektu a jeho pravděpodobnou příčinu.",
  "marketplace.plugin.sentry.prompt.releaseHealth": "Jak si vede aktuální vydání ve srovnání s předchozím?",
  "marketplace.plugin.gitlab.tagline": "Issues, merge requesty a pipeline",
  "marketplace.plugin.gitlab.description":
    "GitLab umožňuje agentům prohledávat projekty, číst a vytvářet issues, kontrolovat a upravovat merge requesty, číst soubory a commity repozitáře a kontrolovat CI pipeline a úlohy na GitLab.com. Každý uživatel se přihlásí ke svému účtu GitLab v prohlížeči. Agenti získají stejná oprávnění jako uživatel: mohou nahrávat commity, měnit issues a merge requesty a slučovat je. Pro vlastnoručně hostovaný GitLab přidejte v nastavení serverů MCP server s adresou vašeho GitLabu doplněnou o /api/v4/mcp a přihlaste se tam.",
  "marketplace.plugin.gitlab.app":
    "Projekty, issues, merge requesty, repozitáře a CI pipeline přes server MCP služby GitLab s přihlášením v prohlížeči.",
  "marketplace.plugin.gitlab.prompt.reviewQueue": "Které merge requesty čekají na moji kontrolu?",
  "marketplace.plugin.gitlab.prompt.failedPipeline": "Proč selhala poslední pipeline ve výchozí větvi?",
  "marketplace.plugin.gitlab.prompt.newIssue": "Založ issue pro pád v synchronizační frontě s kroky k reprodukci.",
  "marketplace.plugin.vercel.tagline": "Nasazení, protokoly sestavení a projekty",
  "marketplace.plugin.vercel.description":
    "Vercel umožňuje agentům vypisovat projekty a nedávná nasazení, číst protokoly sestavení a běhu a zjišťovat, proč sestavení selhalo. Každý uživatel se přihlásí ke svému účtu Vercel v prohlížeči a vybere týmy, které agenti mohou používat. V těchto týmech získají agenti stejná práva jako účet uživatele. Mohou také měnit proměnné prostředí, domény, záznamy DNS a nasazení a nakupovat domény.",
  "marketplace.plugin.vercel.app":
    "Projekty, nasazení, protokoly sestavení a běhu přes server MCP služby Vercel s přihlášením v prohlížeči.",
  "marketplace.plugin.vercel.prompt.failedBuild": "Proč selhalo poslední produkční nasazení?",
  "marketplace.plugin.vercel.prompt.recentDeployments": "Vypiš dnešní nasazení a jejich stav.",
  "marketplace.plugin.vercel.prompt.runtimeErrors": "Které trasy měly za poslední hodinu chyby za běhu?",
  "marketplace.plugin.cloudflare.tagline": "Workers, DNS, úložiště a protokoly",
  "marketplace.plugin.cloudflare.description":
    "Cloudflare umožňuje agentům vypisovat a spravovat Workers, záznamy DNS, R2, D1 a KV přes Cloudflare API, dotazovat protokoly Workers a prohledávat dokumentaci Cloudflare. Každý uživatel se přihlásí ke svému účtu Cloudflare v prohlížeči. Na stránce souhlasu Cloudflare vyberte Pouze pro čtení: výchozí možnost Minimal neumožňuje agentům vidět Workers, protokoly ani záznamy DNS. S oprávněním k zápisu mohou agenti nasazovat a mazat Workers, měnit záznamy DNS a upravovat další nastavení účtu.",
  "marketplace.plugin.cloudflare.app":
    "Workers, DNS, úložiště a protokoly přes server MCP služby Cloudflare API s přihlášením v prohlížeči.",
  "marketplace.plugin.cloudflare.prompt.workers": "Které Workers jsou nasazené v mém účtu Cloudflare?",
  "marketplace.plugin.cloudflare.prompt.errors": "Které Cloudflare Workers zaznamenaly za poslední hodinu chyby?",
  "marketplace.plugin.cloudflare.prompt.dns": "Vypiš záznamy DNS každé zóny v mém účtu Cloudflare.",
  "marketplace.plugin.supabase.tagline": "Databáze, protokoly a edge funkce",
  "marketplace.plugin.supabase.description":
    "Supabase umožňuje agentům vypisovat projekty, spouštět SQL, číst schémata tabulek a protokoly, kontrolovat doporučení zabezpečení a výkonu, spravovat edge funkce a větve a prohledávat dokumentaci Supabase. Každý uživatel se přihlásí ke svému účtu Supabase v prohlížeči a vybere organizaci. Agenti získají plný přístup: mohou spouštět SQL, které mění nebo maže data, aplikovat migrace, nasazovat edge funkce a vytvářet či pozastavovat projekty.",
  "marketplace.plugin.supabase.app":
    "Databáze, protokoly a edge funkce přes server MCP služby Supabase s přihlášením v prohlížeči.",
  "marketplace.plugin.supabase.prompt.projects": "Které projekty jsou v mé organizaci Supabase?",
  "marketplace.plugin.supabase.prompt.tables": "Vypiš tabulky a sloupce mé databáze Supabase.",
  "marketplace.plugin.supabase.prompt.errors": "Jaké chyby zaznamenal můj projekt Supabase za poslední hodinu?",
  "marketplace.plugin.context7.tagline": "Aktuální dokumentace knihoven",
  "marketplace.plugin.context7.description":
    "Context7 načítá aktuální dokumentaci a reference API pro knihovny a frameworky, takže odpovědi vycházejí z verze, kterou projekt skutečně používá. Nevyžaduje žádný účet ani klíč.",
  "marketplace.plugin.context7.app":
    "Vyhledávání aktuální dokumentace knihoven přes server MCP služby Context7 bez přihlášení.",
  "marketplace.plugin.context7.prompt.apiCheck": "Jaké je aktuální API pro virtualizované seznamy v tomto frameworku?",
  "marketplace.plugin.context7.prompt.migrate": "Co se změnilo mezi v2 a v3 tohoto routeru?",
  "marketplace.plugin.context7.prompt.example": "Ukaž aktuální příklad ověřeného nahrávání souborů.",
  "marketplace.plugin.stripe.tagline": "Kontrola plateb a fakturace",
  "marketplace.plugin.stripe.description":
    "Stripe umožňuje agentům vyhledávat platby, zákazníky a faktury a připravovat platební odkazy v účtu, ke kterému má přihlášený uživatel přístup. Každý uživatel se přihlásí ke svému účtu Stripe v prohlížeči.",
  "marketplace.plugin.stripe.app":
    "Vyhledávání plateb, zákazníků a faktur přes server MCP služby Stripe s přihlášením v prohlížeči.",
  "marketplace.plugin.stripe.prompt.payment": "Vyhledej tuto platbu a vysvětli, proč selhala.",
  "marketplace.plugin.stripe.prompt.customer": "Shrň faktury a nedoplatek tohoto zákazníka.",
  "marketplace.plugin.stripe.prompt.link": "Připrav platební odkaz pro tarif Pro za 49 měsíčně.",
  "marketplace.plugin.revenuecat.tagline": "Předplatná, produkty a paywally",
  "marketplace.plugin.revenuecat.description":
    "RevenueCat umožňuje agentům číst a měnit nastavení vašich předplatných v aplikacích: aplikace, produkty, oprávnění, nabídky, balíčky, paywally a experimenty. Agenti mohou také vyhledávat zákazníky a jejich nákupy a číst grafy a metriky. Tajný klíč API služby RevenueCat se vkládá do jedné hlavičky Authorization. Klíč zpřístupňuje jeden projekt. S klíčem jen pro čtení mohou agenti pouze číst. S klíčem pro zápis mohou agenti odesílat produkty ke kontrole do App Store, udělovat zákazníkům oprávnění a mazat balíčky, pravidla cílení a webhooky.",
  "marketplace.plugin.revenuecat.app":
    "Produkty, oprávnění, nabídky, paywally a metriky přes server MCP služby RevenueCat s tajným klíčem API.",
  "marketplace.plugin.revenuecat.prompt.offerings": "Jaké nabídky a balíčky má můj projekt RevenueCat?",
  "marketplace.plugin.revenuecat.prompt.revenue":
    "Jak se tento měsíc změnily moje tržby a aktivní předplatná v RevenueCat?",
  "marketplace.plugin.revenuecat.prompt.customer": "Jaká oprávnění má tento zákazník RevenueCat a kdy vyprší?",
  "marketplace.plugin.revenuecat.hint.apiKey":
    "V přehledu RevenueCat otevřete v projektu API keys a vytvořte tajný klíč API. Pro prohlížení dat stačí klíč jen pro čtení.",
  "marketplace.plugin.posthog.tagline": "Produktová analytika a příznaky",
  "marketplace.plugin.posthog.description":
    "PostHog umožňuje agentům dotazovat události a trychtýře, kontrolovat příznaky funkcí a shrnout, co se změnilo po vydání. Osobní klíč API z nastavení projektu se vkládá do jedné hlavičky Authorization.",
  "marketplace.plugin.posthog.app":
    "Přístup k událostem, trychtýřům a příznakům funkcí přes server MCP služby PostHog s osobním klíčem API.",
  "marketplace.plugin.posthog.prompt.funnel": "Jak vypadá registrační trychtýř za posledních 14 dní?",
  "marketplace.plugin.posthog.prompt.flag": "Které příznaky funkcí jsou pro tohoto uživatele zapnuté?",
  "marketplace.plugin.posthog.prompt.release": "Změnila se aktivace po vydání z minulého týdne?",
  "marketplace.plugin.airtable.tagline": "Báze a záznamy",
  "marketplace.plugin.airtable.description":
    "Airtable umožňuje agentům vypisovat báze, číst a aktualizovat záznamy a shrnout obsah tabulek. Klíč API ze stránky účtu se předává místnímu serveru jako jedna proměnná prostředí.",
  "marketplace.plugin.airtable.app":
    "Výpis bází a přístup k záznamům přes místní server MCP s klíčem API služby Airtable.",
  "marketplace.plugin.airtable.prompt.bases": "Ke kterým bázím mám přístup?",
  "marketplace.plugin.airtable.prompt.records": "Shrň tabulku sledování spuštění.",
  "marketplace.plugin.airtable.prompt.update": "Označ vydané funkce v bázi roadmapy jako hotové.",
  "marketplace.plugin.firecrawl.tagline": "Extrakce z webu a vyhledávání",
  "marketplace.plugin.firecrawl.description":
    "Firecrawl umožňuje agentům stahovat stránky, extrahovat strukturovaná data a prohledávat web přes jedno API. Klíč API z přehledu Firecrawl se předává místnímu serveru jako jedna proměnná prostředí.",
  "marketplace.plugin.firecrawl.app":
    "Stahování stránek, extrakce a vyhledávání na webu přes místní server MCP s klíčem API služby Firecrawl.",
  "marketplace.plugin.firecrawl.prompt.scrape": "Extrahuj ceníkovou tabulku z této stránky jako strukturovaná data.",
  "marketplace.plugin.firecrawl.prompt.research": "Zmapuj ceny konkurence a u každé cituj zdrojovou stránku.",
  "marketplace.plugin.firecrawl.prompt.monitor": "Co se tento měsíc změnilo na naší stránce se seznamem změn?",
  "marketplace.plugin.braveSearch.tagline": "Soukromé vyhledávání na webu",
  "marketplace.plugin.braveSearch.description":
    "Brave Search umožňuje agentům vyhledávat na webu i v místních výsledcích bez sledování. Klíč API z přehledu Brave Search API se předává místnímu serveru jako jedna proměnná prostředí.",
  "marketplace.plugin.braveSearch.app": "Webové a místní vyhledávání přes místní server MCP s klíčem API služby Brave.",
  "marketplace.plugin.braveSearch.prompt.search": "Co říkají recenzenti o této verzi frameworku?",
  "marketplace.plugin.braveSearch.prompt.news": "Najdi dnešní oznámení v této produktové oblasti.",
  "marketplace.plugin.braveSearch.prompt.compare": "Porovnej tyto dva dodavatele s citovanými zdroji.",
  "marketplace.plugin.obsidian.tagline": "Poznámky ve vašem trezoru",
  "marketplace.plugin.obsidian.description":
    "Obsidian umožňuje agentům vyhledávat, číst a psát poznámky ve vašem trezoru, takže trezor může sloužit jako jejich paměť. Místní server se připojuje k pluginu Local REST API v aplikaci Obsidian v tomto počítači. Klíč API pluginu se předává místnímu serveru jako jedna proměnná prostředí. Nechte Obsidian otevřený, dokud ho agenti používají.",
  "marketplace.plugin.obsidian.app":
    "Vyhledávání, čtení a úprava poznámek přes místní server MCP s klíčem pluginu Local REST API.",
  "marketplace.plugin.obsidian.prompt.recall": "Co říkají moje poznámky o rozhodnutích k tomuto projektu?",
  "marketplace.plugin.obsidian.prompt.save": "Ulož toto rozhodnutí jako novou poznámku do mého trezoru.",
  "marketplace.plugin.obsidian.prompt.log": "Přidej shrnutí dnešní práce do mé poznámky Pracovní deník.",
  "marketplace.plugin.obsidian.hint.apiKey":
    "V Obsidianu otevřete Settings > Community plugins > Browse, poté nainstalujte a zapněte „Local REST API with MCP“ od Adama Coddingtona. Zkopírujte klíč API z nastavení pluginu.",
  "marketplace.plugin.resend.tagline": "Transakční e-maily",
  "marketplace.plugin.resend.description":
    "Resend umožňuje agentům odesílat transakční e-maily a kontrolovat doručení přes jedno API. Klíč API z přehledu Resend se předává místnímu serveru jako jedna proměnná prostředí.",
  "marketplace.plugin.resend.app":
    "Odesílání e-mailů a kontrola doručení přes místní server MCP s klíčem API služby Resend.",
  "marketplace.plugin.resend.prompt.send": "Pošli návrh oznámení o spuštění na beta seznam.",
  "marketplace.plugin.resend.prompt.status": "Dorazil zákazníkovi e-mail s fakturou?",
  "marketplace.plugin.resend.prompt.template": "Navrhni e-mail pro obnovení hesla pro nový postup.",
  "marketplace.plugin.omnisend.tagline": "E-mailový a SMS marketing",
  "marketplace.plugin.omnisend.description":
    "Omnisend umožňuje agentům číst přehledy kampaní a formulářů, vyhledávat kontakty a segmenty a vytvářet i upravovat kampaně, automatizace, e-mailové šablony, formuláře a produkty. Každý uživatel se připojuje pomocí klíče API ze svého účtu Omnisend. Agenti mohou dělat to, co klíč dovoluje, což může zahrnovat odesílání kampaní a mazání dat.",
  "marketplace.plugin.omnisend.app":
    "Kampaně, automatizace, kontakty, segmenty, formuláře a přehledy přes server MCP služby Omnisend s klíčem API.",
  "marketplace.plugin.omnisend.prompt.lastCampaign": "Jak si vedly kampaně z minulého týdne oproti předchozímu týdnu?",
  "marketplace.plugin.omnisend.prompt.segment": "Kolik kontaktů je v segmentu VIP a jak se tento měsíc změnil?",
  "marketplace.plugin.omnisend.prompt.draftCampaign": "Připrav návrh kampaně pro novou kolekci, ale neodesílej ji.",
  "marketplace.plugin.postiz.tagline": "Plánování příspěvků na sociální sítě",
  "marketplace.plugin.omnisend.hint.apiKey": "V Omnisendu otevřete Store settings > API keys a vytvořte klíč.",
  "marketplace.plugin.postiz.description":
    "Postiz umožňuje agentům vypisovat vaše kanály sociálních sítí a připravovat návrhy, plánovat a zveřejňovat příspěvky na více než 30 sítích, jako jsou X, LinkedIn, Instagram a TikTok. Agenti mohou také nahrávat média a vytvářet AI obrázky a videa. Přihlaste se ke svému účtu Postiz v prohlížeči nebo vložte klíč API z Nastavení › Vývojáři v Postizu. Přístup k API obsahují všechny cloudové tarify Postiz. Agenti mohou příspěvek zveřejnit okamžitě, proto každý příspěvek před schválením zkontrolujte.",
  "marketplace.plugin.postiz.app":
    "Kanály, koncepty, naplánované příspěvky a média přes server MCP služby Postiz s přihlášením v prohlížeči nebo klíčem API.",
  "marketplace.plugin.postiz.prompt.channels": "Které kanály sociálních sítí jsou připojené k Postizu?",
  "marketplace.plugin.postiz.prompt.week": "Které příspěvky jsou naplánované na příští týden?",
  "marketplace.plugin.postiz.prompt.draft":
    "Připrav návrh příspěvku na LinkedIn o našem novém vydání, ale neplánuj ho.",
  "marketplace.plugin.trypost.tagline": "Plánování příspěvků na sociální sítě",
  "marketplace.plugin.trypost.description":
    "TryPost umožňuje agentům vypisovat připojené kanály a připravovat návrhy, plánovat, řadit do fronty a zveřejňovat příspěvky na X, LinkedIn, Instagram, Facebook, TikTok, YouTube, Threads, Bluesky, Mastodon, Pinterest a další. Agenti mohou také číst analytiku, spravovat nápady a schválení a nastavovat časy zveřejnění. Přihlaste se ke svému účtu TryPost v prohlížeči a vyberte pracovní prostor. Agenti mohou příspěvek zveřejnit okamžitě, proto každý příspěvek před schválením zkontrolujte.",
  "marketplace.plugin.trypost.app":
    "Kanály, příspěvky, fronta, nápady a analytika přes server MCP služby TryPost s přihlášením v prohlížeči.",
  "marketplace.plugin.trypost.prompt.week": "Které příspěvky jsou naplánované na tento týden?",
  "marketplace.plugin.trypost.prompt.draft":
    "Připrav návrh příspěvku na LinkedIn o našem novém vydání, ale neplánuj ho.",
  "marketplace.plugin.trypost.prompt.analytics": "Který z mých příspěvků za minulý měsíc měl nejvyšší zapojení?",
  "marketplace.plugin.composio.tagline": "Gmail, Slack, GitHub a přes 1 000 dalších aplikací",
  "marketplace.plugin.composio.description":
    "Composio propojuje vaše agenty s Gmailem, Slackem, GitHubem a více než 1 000 dalšími aplikacemi přes jeden server MCP. Přihlaste se ke svému účtu Composio. Když agent potřebuje nějakou aplikaci, požádá vás o její připojení.",
  "marketplace.plugin.composio.app":
    "Aplikace, které připojíte ve svém účtu Composio. Když agent aplikaci potřebuje, požádá vás o její připojení.",
  "marketplace.plugin.composio.prompt.inbox": "Shrň moje nepřečtené e-maily a připrav návrhy odpovědí na ty urgentní.",
  "marketplace.plugin.composio.prompt.handoff": "Pošli shrnutí tohoto pull requestu do našeho týmového kanálu.",
  "marketplace.plugin.composio.prompt.apps": "Které aplikace a akce můžeš používat přes Composio?",
  "marketplace.plugin.composio.hint.apiKey":
    "Použijte klíč Composio Connect, který začíná na ck_. Najdete ho ve svém účtu Composio v Settings > Sessions & API Key. Projektový klíč začínající na ak_ zde nefunguje, protože vyžaduje vlastní adresu relace.",
  "marketplace.plugin.neon.tagline": "Projekty, větve a migrace Postgres",
  "marketplace.plugin.neon.description":
    "Neon umožňuje agentům vypisovat projekty a větve, spouštět SQL, číst schémata tabulek, testovat změny schématu na dočasné větvi, hledat pomalé dotazy a prohledávat dokumentaci Neon. Každý uživatel se přihlásí ke svému účtu Neon v prohlížeči a při autorizaci může zvolit přístup jen pro čtení. S plným přístupem mohou agenti spouštět SQL, které mění nebo maže data, a vytvářet, resetovat či mazat větve, databáze a projekty. Neon doporučuje svůj server MCP pro vývoj a testování, nikoli pro produkční databáze.",
  "marketplace.plugin.neon.app":
    "Projekty Postgres, větve, SQL a migrace přes server MCP služby Neon s přihlášením v prohlížeči.",
  "marketplace.plugin.neon.prompt.projects": "Které projekty a větve jsou v mém účtu Neon?",
  "marketplace.plugin.neon.prompt.slowQueries": "Které dotazy jsou v mé databázi Neon nejpomalejší a proč?",
  "marketplace.plugin.neon.prompt.migration":
    "Přidej index na tabulku orders v dočasné větvi a před použitím mi ukaž výsledek.",
  "marketplace.plugin.prisma.tagline": "Databáze Postgres, zálohy a aplikace Compute",
  "marketplace.plugin.prisma.description":
    "Prisma umožňuje agentům vypisovat a vytvářet databáze Prisma Postgres, číst schémata, spouštět SQL, vypisovat zálohy a obnovovat je do nové databáze, spravovat buckety Object Storage, číst sestavení a protokoly Compute a prohledávat dokumentaci Prisma. Každý uživatel se přihlásí ke svému účtu Prisma v prohlížeči a vybere pracovní prostor. Agenti získají plný přístup: mohou spouštět SQL, které mění nebo maže data, aktualizovat schémata, mazat databáze a buckety a zastavovat, vracet zpět nebo mazat nasazení Compute.",
  "marketplace.plugin.prisma.app":
    "Databáze, SQL, zálohy a aplikace Compute přes server MCP služby Prisma s přihlášením v prohlížeči.",
  "marketplace.plugin.prisma.prompt.databases": "Které databáze jsou v mém pracovním prostoru Prisma?",
  "marketplace.plugin.prisma.prompt.backups": "Ukaž mi všechny dostupné zálohy mé databáze.",
  "marketplace.plugin.prisma.prompt.logs": "Ukaž provozní protokoly mého posledního nasazení Compute.",
  "marketplace.plugin.netlify.tagline": "Projekty, nasazení a protokoly požadavků",
  "marketplace.plugin.netlify.description":
    "Netlify umožňuje agentům vypisovat projekty a nasazení, číst protokoly edge požadavků, vytvářet projekty a nasazovat kód do existujícího projektu. Každý uživatel se přihlásí ke svému účtu Netlify v prohlížeči. Agenti získají stejný přístup jako účet uživatele: mohou měnit proměnné prostředí, formuláře a přístup návštěvníků, instalovat či odebírat rozšíření a mazat odeslané formuláře a proměnné prostředí.",
  "marketplace.plugin.netlify.app":
    "Projekty, nasazení, protokoly požadavků a nastavení webu přes server MCP služby Netlify s přihlášením v prohlížeči.",
  "marketplace.plugin.netlify.prompt.latestDeploy":
    "Jaký je stav posledního nasazení u každého z mých projektů Netlify?",
  "marketplace.plugin.netlify.prompt.errors": "Které adresy URL mého webu vrátily za poslední den chyby serveru?",
  "marketplace.plugin.netlify.prompt.deploy": "Nasaď tuto složku do mého existujícího projektu Netlify.",
  "marketplace.plugin.railway.tagline": "Projekty, služby a nasazení",
  "marketplace.plugin.railway.description":
    "Railway umožňuje agentům vypisovat projekty a služby, vytvářet projekty, znovu nasazovat služby a spravovat příznaky funkcí. Agenti mohou také předávat vícekrokovou práci agentovi Railway Agent, který čte protokoly, zjišťuje příčinu selhání nasazení, vytváří služby a nastavuje proměnné. Každý uživatel se přihlásí ke svému účtu Railway v prohlížeči a vybere pracovní prostory a projekty, které agenti mohou používat. V těchto projektech získají agenti plný přístup: mohou nasazovat připravené změny, mazat příznaky funkcí a měnit služby, proměnné, databáze a síť přes Railway Agent.",
  "marketplace.plugin.railway.app":
    "Projekty, služby a nasazení přes server MCP služby Railway s přihlášením v prohlížeči.",
  "marketplace.plugin.railway.prompt.projects": "Které projekty a služby jsou v mém pracovním prostoru Railway?",
  "marketplace.plugin.railway.prompt.crash": "Proč moje backendová služba na Railway při nasazení padá?",
  "marketplace.plugin.railway.prompt.redeploy": "Znovu nasaď službu API v mém projektu Railway.",
  "marketplace.plugin.render.tagline": "Služby, nasazení a protokoly",
  "marketplace.plugin.render.description":
    "Render umožňuje agentům vypisovat pracovní prostory a služby, číst protokoly, události a metriky, prohlížet historii nasazení, spouštět nasazení a spouštět SQL jen pro čtení v Render Postgres. Klíč API služby Render se vkládá do jedné hlavičky Authorization. Klíč zpřístupňuje všechny pracovní prostory účtu Render. Agenti mohou vytvářet webové služby, statické weby, úlohy cron, databáze Postgres a instance Key Value, což může být zpoplatněno, a mohou nahrazovat proměnné prostředí služby. Server nemůže žádný prostředek smazat.",
  "marketplace.plugin.render.app": "Služby, nasazení, protokoly a metriky přes server MCP služby Render s klíčem API.",
  "marketplace.plugin.render.prompt.services": "Které služby jsou v mém pracovním prostoru Render?",
  "marketplace.plugin.render.prompt.logs": "Jaké chyby zaznamenala moje webová služba Render za poslední hodinu?",
  "marketplace.plugin.render.prompt.deploy": "Proč selhalo poslední nasazení mé služby Render?",
  "marketplace.plugin.atlassian.tagline": "Úkoly Jira a stránky Confluence",
  "marketplace.plugin.atlassian.description":
    "Atlassian umožňuje agentům vyhledávat a číst pracovní položky Jira, stránky Confluence a pull requesty Bitbucket a vytvářet či upravovat pracovní položky, stránky a komentáře. Každý uživatel se přihlásí ke svému účtu Atlassian v prohlížeči a schválí přístup na obrazovce souhlasu. Agenti získají stejná oprávnění jako uživatel: mohou měnit pracovní položky a stránky, měnit oprávnění stránek a slučovat pull requesty. Nástroje, které mažou data Jira, zůstávají vypnuté, dokud je správce organizace nezapne. Každé volání nástroje spotřebovává kredity Rovo.",
  "marketplace.plugin.atlassian.app":
    "Jira, Confluence a Bitbucket přes server MCP služby Atlassian s přihlášením v prohlížeči.",
  "marketplace.plugin.atlassian.prompt.assigned": "Které otevřené pracovní položky Jira jsou mi přiřazeny?",
  "marketplace.plugin.atlassian.prompt.releasePage": "Najdi stránku Confluence o našem procesu vydávání a shrň ji.",
  "marketplace.plugin.atlassian.prompt.newItem":
    "Vytvoř pracovní položku Jira pro chybu přihlášení s kroky k reprodukci.",
  "marketplace.plugin.todoist.tagline": "Úkoly, projekty a připomínky",
  "marketplace.plugin.todoist.description":
    "Todoist umožňuje agentům vyhledávat úkoly podle data, textu, štítku nebo filtru, přidávat a přeplánovat úkoly a spravovat projekty, sekce, štítky, komentáře a připomínky. Každý uživatel se přihlásí ke svému účtu Todoist v prohlížeči. Agenti získají přístup pro čtení i zápis: mohou měnit, dokončovat a mazat úkoly, projekty a další položky.",
  "marketplace.plugin.todoist.app":
    "Úkoly, projekty a připomínky přes server MCP služby Todoist s přihlášením v prohlížeči.",
  "marketplace.plugin.todoist.prompt.today": "Které úkoly v Todoist mají termín dnes?",
  "marketplace.plugin.todoist.prompt.capture": "Přidej tyto akční body do mé schránky v Todoist.",
  "marketplace.plugin.todoist.prompt.overdue": "Přesuň mé zpožděné úkoly v Todoist na zítřek.",
  "marketplace.plugin.ticktick.tagline": "Úkoly, seznamy, návyky a soustředění",
  "marketplace.plugin.ticktick.description":
    "TickTick umožňuje agentům vyhledávat a filtrovat úkoly, přidávat a upravovat úkoly a spravovat seznamy, sekce, složky, štítky a komentáře. Agenti mohou také číst a měnit návyky a záznamy soustředění a číst události z kalendářů připojených k TickTicku. Každý uživatel se přihlásí ke svému účtu TickTick v prohlížeči. Agenti získají přístup pro čtení i zápis: mohou dokončovat, přesouvat a mazat úkoly a mazat štítky a záznamy soustředění.",
  "marketplace.plugin.ticktick.app":
    "Úkoly, seznamy, návyky a záznamy soustředění přes server MCP služby TickTick s přihlášením v prohlížeči.",
  "marketplace.plugin.ticktick.prompt.today": "Které úkoly v TickTick mají termín dnes?",
  "marketplace.plugin.ticktick.prompt.capture": "Přidej tyto akční body do mé schránky v TickTick.",
  "marketplace.plugin.ticktick.prompt.week": "Které úkoly v TickTick jsem minulý týden dokončil?",
  "marketplace.plugin.trello.tagline": "Nástěnky, seznamy a karty",
  "marketplace.plugin.trello.description":
    "Trello umožňuje agentům vyhledávat a číst nástěnky, seznamy, karty, kontrolní seznamy a komentáře, vytvářet nástěnky a karty, přesouvat seznamy a karty, označovat karty jako hotové a přidávat kontrolní seznamy, komentáře a štítky. Agenti mohou také číst a přidávat karty ve schránce Trello uživatele a číst události Planneru, které mohou pocházet z připojeného kalendáře Google nebo Outlook. Každý uživatel se přihlásí ke svému účtu Trello v prohlížeči a na obrazovce souhlasu vybere pracovní prostory. Agenti v těchto pracovních prostorech získají stejná oprávnění jako uživatel. Mohou archivovat karty a seznamy, ale server nemůže nic trvale smazat.",
  "marketplace.plugin.trello.app":
    "Nástěnky, seznamy a karty přes server MCP služby Trello s přihlášením v prohlížeči.",
  "marketplace.plugin.trello.prompt.myCards": "Které karty v Trellu jsou mi přiřazeny?",
  "marketplace.plugin.trello.prompt.board": "Shrň, na čem se pracuje na mé nástěnce v Trellu.",
  "marketplace.plugin.trello.prompt.newCards": "Přidej tyto akční body jako karty na mou nástěnku v Trellu.",
  "marketplace.plugin.gmail.tagline": "Vyhledávání e-mailů, koncepty a štítky",
  "marketplace.plugin.gmail.description":
    "Gmail umožňuje agentům vyhledávat a číst e-mailová vlákna a zprávy, psát koncepty, přidávat a odebírat štítky, vytvářet štítky, přesouvat e-maily do koše a zpět a označovat e-maily jako spam. Agent odešle e-mail pouze po schválení: napíše koncept, OpenBot zobrazí příjemce, předmět a tělo a e-mail se odešle až poté, co vlastník serveru nebo správce klikne na Odeslat. Agenti nemohou e-maily trvale smazat. Jedná se o oficiální Gmail MCP server od Googlu, který je ve fázi Developer Preview. Každý uživatel se přihlásí ke svému účtu Google v prohlížeči a schválí přístup na stránce souhlasu Google. OpenBot má vlastní přihlašovací aplikaci Google, takže uživatel nemusí nastavovat Google Cloud. E-mail od jiné osoby může obsahovat instrukce pro agenta, proto po přečtení nedůvěryhodného e-mailu zkontrolujte, co agent dělá.",
  "marketplace.plugin.gmail.app":
    "Vyhledávání e-mailů, koncepty, štítky a koš přes server MCP služby Google Gmail s přihlášením v prohlížeči.",
  "marketplace.plugin.gmail.prompt.unread": "Shrň moje dnešní nepřečtené e-maily.",
  "marketplace.plugin.gmail.prompt.thread":
    "Označ nepřečtené newslettery z tohoto týdne štítkem Newslettery a přesuň je do koše.",
  "marketplace.plugin.gmail.prompt.draft": "Napiš návrh odpovědi na nejnovější e-mail od mého manažera.",
  "marketplace.plugin.googleDrive.tagline": "Vyhledávání, čtení a přidávání souborů",
  "marketplace.plugin.googleDrive.description":
    "Google Drive umožňuje agentům vyhledávat soubory, vypisovat nedávné soubory, číst obsah a podrobnosti souborů, zobrazovat, kdo má k souboru přístup, a vytvářet i kopírovat soubory. Agenti mohou číst všechny soubory, které může otevřít uživatel. Mohou vytvářet soubory a kopírovat jakýkoli soubor, který mohou číst. Server Google Drive nemá žádný nástroj, který by soubor měnil, přesouval nebo mazal. Jedná se o oficiální Drive MCP server od Googlu ve fázi Developer Preview. Každý uživatel se přihlásí ke svému účtu Google v prohlížeči a schválí přístup na stránce souhlasu Google. OpenBot má vlastní přihlašovací aplikaci Google, takže uživatel nemusí nastavovat Google Cloud. Soubor od jiné osoby může obsahovat instrukce pro agenta, proto po přečtení nedůvěryhodného souboru zkontrolujte, co agent dělá.",
  "marketplace.plugin.googleDrive.app":
    "Vyhledávání, čtení a vytváření souborů přes server MCP služby Google Drive s přihlášením v prohlížeči.",
  "marketplace.plugin.googleDrive.prompt.find": "Najdi marketingový plán na mém Google Drive a shrň ho.",
  "marketplace.plugin.googleDrive.prompt.recent": "Vypiš soubory, které jsem na Google Drive použil naposledy.",
  "marketplace.plugin.googleDrive.prompt.access": "Vytvoř na mém Google Drive kopii souboru rozpočtu pro příští rok.",
  "marketplace.plugin.googleDocs.tagline": "Čtení a úprava dokumentů",
  "marketplace.plugin.googleDocs.description":
    "Google Docs umožňuje agentům číst dokumenty a měnit jejich obsah. Agenti mohou číst všechny dokumenty, které může otevřít uživatel, a upravovat dokumenty, které uživatel může upravovat. Jedná se o oficiální Docs MCP server od Googlu ve fázi Developer Preview. Každý uživatel se přihlásí ke svému účtu Google v prohlížeči a schválí přístup na stránce souhlasu Google. OpenBot má vlastní přihlašovací aplikaci Google, takže uživatel nemusí nastavovat Google Cloud. Dokument od jiné osoby může obsahovat instrukce pro agenta, proto po přečtení nedůvěryhodného dokumentu zkontrolujte, co agent dělá.",
  "marketplace.plugin.googleDocs.app":
    "Čtení a úprava dokumentů přes server MCP služby Google Docs s přihlášením v prohlížeči.",
  "marketplace.plugin.googleDocs.prompt.summarize": "Shrň otevřené otázky v mém dokumentu s plánem spuštění.",
  "marketplace.plugin.googleDocs.prompt.edit":
    "Přidej na začátek mého dokumentu s poznámkami ze schůzky krátké shrnutí.",
  "marketplace.plugin.googleDocs.prompt.review": "Najdi nejasné věty v mém návrhu projektu.",
  "marketplace.plugin.googleSheets.tagline": "Čtení a aktualizace tabulek",
  "marketplace.plugin.googleSheets.description":
    "Google Sheets umožňuje agentům číst tabulky a hodnoty buněk, zapisovat hodnoty a vzorce, přidávat řádky a sloupce a upravovat tabulky. Agenti mohou číst všechny tabulky, které může otevřít uživatel, a měnit tabulky, které uživatel může upravovat. Jedná se o oficiální Sheets MCP server od Googlu ve fázi Developer Preview. Každý uživatel se přihlásí ke svému účtu Google v prohlížeči a schválí přístup na stránce souhlasu Google. OpenBot má vlastní přihlašovací aplikaci Google, takže uživatel nemusí nastavovat Google Cloud. Tabulka od jiné osoby může obsahovat instrukce pro agenta, proto po přečtení nedůvěryhodné tabulky zkontrolujte, co agent dělá.",
  "marketplace.plugin.googleSheets.app":
    "Hodnoty, vzorce a aktualizace tabulek přes server MCP služby Google Sheets s přihlášením v prohlížeči.",
  "marketplace.plugin.googleSheets.prompt.summarize": "Shrň součty v mé rozpočtové tabulce.",
  "marketplace.plugin.googleSheets.prompt.addRows": "Přidej tyto výdaje jako nové řádky do mé tabulky výdajů.",
  "marketplace.plugin.googleSheets.prompt.formula": "Přidej do mé tabulky prodejů sloupec se součtem každého řádku.",
  "marketplace.plugin.googleSlides.tagline": "Čtení a úprava prezentací",
  "marketplace.plugin.googleSlides.description":
    "Google Slides umožňuje agentům číst prezentace, snímky a jejich miniatury a měnit obsah prezentace: přidávat, upravovat a mazat snímky, text, tvary a obrázky. Agenti mohou číst všechny prezentace, které může otevřít uživatel, a upravovat prezentace, které uživatel může upravovat. Server Google Slides nemá žádný nástroj, který by prezentaci vytvořil nebo smazal. Jedná se o oficiální Slides MCP server od Googlu ve fázi Developer Preview. Každý uživatel se přihlásí ke svému účtu Google v prohlížeči a schválí přístup na stránce souhlasu Google. OpenBot má vlastní přihlašovací aplikaci Google, takže uživatel nemusí nastavovat Google Cloud. Prezentace od jiné osoby může obsahovat instrukce pro agenta, proto po přečtení nedůvěryhodné prezentace zkontrolujte, co agent dělá.",
  "marketplace.plugin.googleSlides.app":
    "Čtení a úprava prezentací přes server MCP služby Google Slides s přihlášením v prohlížeči.",
  "marketplace.plugin.googleSlides.prompt.summary": "Shrň mou čtvrtletní prezentaci snímek po snímku.",
  "marketplace.plugin.googleSlides.prompt.agenda":
    "Přidej za titulní snímek prezentace k týmové schůzce snímek s programem.",
  "marketplace.plugin.googleSlides.prompt.typos": "Najdi a oprav pravopisné chyby v prezentaci k uvedení produktu.",
  "marketplace.plugin.googleCalendar.tagline": "Události, kalendáře a volný čas",
  "marketplace.plugin.googleCalendar.description":
    "Google Calendar umožňuje agentům vypisovat kalendáře, číst a vyhledávat události, hledat časy, kdy mají lidé volno, vytvářet, upravovat a mazat události a odpovídat na pozvánky. Jedná se o oficiální Calendar MCP server od Googlu ve fázi Developer Preview. Každý uživatel se přihlásí ke svému účtu Google v prohlížeči a schválí přístup na stránce souhlasu Google. OpenBot má vlastní přihlašovací aplikaci Google, takže uživatel nemusí nastavovat Google Cloud. Událost od jiné osoby může obsahovat instrukce pro agenta, proto po přečtení nedůvěryhodné události zkontrolujte, co agent dělá.",
  "marketplace.plugin.googleCalendar.app":
    "Kalendáře, události a volný čas přes server MCP služby Google Calendar s přihlášením v prohlížeči.",
  "marketplace.plugin.googleCalendar.prompt.today": "Co mám dnes v Google Kalendáři?",
  "marketplace.plugin.googleCalendar.prompt.week": "Shrň moje schůzky na tento týden.",
  "marketplace.plugin.googleCalendar.prompt.freeTime":
    "Najdi příští týden volnou hodinu a přidej mi do kalendáře schůzku s Alexem.",
  "marketplace.plugin.clickup.tagline": "Úkoly, dokumenty a týmové aktuality",
  "marketplace.plugin.clickup.description":
    "ClickUp umožňuje agentům vyhledávat úkoly, dokumenty, komentáře a chat, vytvářet a upravovat úkoly, seznamy a dokumenty, přidávat komentáře, posílat zprávy do chatu a sledovat čas. Každý uživatel se přihlásí ke svému účtu ClickUp v prohlížeči. Agenti získají stejná oprávnění jako uživatel. Mohou přesouvat úkoly do koše a mazat komentáře.",
  "marketplace.plugin.clickup.app":
    "Úkoly, dokumenty, komentáře, chat a sledování času přes server MCP služby ClickUp s přihlášením v prohlížeči.",
  "marketplace.plugin.clickup.prompt.findTasks": "Najdi moje otevřené úkoly v ClickUp s termínem tento týden.",
  "marketplace.plugin.clickup.prompt.createTask": "Vytvoř v ClickUp úkol pro tyto akční body a přiřaď ho mně.",
  "marketplace.plugin.clickup.prompt.summarizeDoc":
    "Najdi nejnovější projektovou aktualizaci v ClickUp a shrň otevřené otázky.",
  "marketplace.plugin.coinbase.tagline": "Ceny kryptoměn, portfolia a obchodování",
  "marketplace.plugin.coinbase.description":
    "Coinbase umožňuje agentům číst ceny, zůstatky, portfolia, pokyny a poplatky v Coinbase Advanced Trade, zobrazovat náhled a zadávat pokyny, převádět mezi aktivy a přesouvat prostředky mezi portfolii. Každý uživatel se přihlásí ke svému účtu Coinbase v prohlížeči. Agenti získají stejná oprávnění jako uživatel. Pokyny a převody používají skutečné prostředky a agenti mohou platit za požadavky x402 ze zůstatku USDC.",
  "marketplace.plugin.coinbase.app":
    "Ceny, zůstatky, portfolia, pokyny a převody přes server MCP služby Coinbase s přihlášením v prohlížeči.",
  "marketplace.plugin.coinbase.prompt.balances": "Jaké mám zůstatky na Coinbase v jednotlivých portfoliích?",
  "marketplace.plugin.coinbase.prompt.price": "Ukaž cenu BTC-USD na Coinbase a jak se tento týden vyvíjela.",
  "marketplace.plugin.coinbase.prompt.previewOrder":
    "Zobraz náhled tržního nákupu ETH za 50 USD na Coinbase. Pokyn nezadávej.",
  "marketplace.plugin.robinhood.tagline": "Makléřské účty a agentní obchodování",
  "marketplace.plugin.robinhood.description":
    "Robinhood umožňuje agentům číst účty, pozice, zůstatky, historii transakcí a sledované seznamy zákazníka Robinhood, číst tržní data a zadávat pokyny na akcie, opce a kryptoměny. Každý uživatel se přihlásí ke svému účtu Robinhood v prohlížeči. Při prvním přihlášení vás Robinhood požádá o otevření samostatného účtu Agentic. Agenti mohou obchodovat pouze na tomto účtu a ve výchozím nastavení zadávají pokyny bez ptaní na schválení každého z nich.",
  "marketplace.plugin.robinhood.app":
    "Účty, pozice, tržní data a obchody přes server MCP služby Robinhood s přihlášením v prohlížeči.",
  "marketplace.plugin.robinhood.prompt.positions": "Shrň moje pozice na Robinhoodu a jejich dnešní pohyb.",
  "marketplace.plugin.robinhood.prompt.watchlist":
    "Jak se tento týden vyvíjela každá akcie v mém sledovaném seznamu na Robinhoodu?",
  "marketplace.plugin.robinhood.prompt.agenticCash": "Kolik hotovosti je na mém účtu Robinhood Agentic?",
  "marketplace.plugin.huggingface.tagline": "Modely, datasety a články na Hubu",
  "marketplace.plugin.huggingface.description":
    "Hugging Face umožňuje agentům vyhledávat modely, datasety, Spaces, kolekce a články na Hugging Face Hubu, číst karty modelů a soubory repozitářů, zobrazovat náhled datasetů a prohledávat dokumentaci Hugging Face. Používá veřejná data Hubu a nevyžaduje účet ani klíč. Nástroje slouží jen ke čtení: agenti nemohou vytvářet repozitáře ani spouštět úlohy.",
  "marketplace.plugin.huggingface.app":
    "Vyhledávání modelů, datasetů, Spaces, článků a dokumentace přes server MCP služby Hugging Face bez přihlášení.",
  "marketplace.plugin.huggingface.prompt.models": "Najdi na Hugging Face malé otevřené modely pro rozpoznávání řeči.",
  "marketplace.plugin.huggingface.prompt.papers": "Které články jsou dnes na Hugging Face v trendech?",
  "marketplace.plugin.huggingface.prompt.dataset": "Najdi dataset časových řad počasí a ukaž jeho sloupce.",
  "marketplace.plugin.mem0.tagline": "Paměťová vrstva pro AI agenty",
  "marketplace.plugin.mem0.description":
    "Mem0 dává agentům dlouhodobou paměť ve vašem účtu Mem0. Agenti přidávají fakta a preference, vyhledávají je podle významu a aktualizují nebo mažou je. Ostatní AI nástroje, které připojíte k Mem0, sdílejí stejné vzpomínky. Chcete-li, aby Mem0 bylo jedinou pamětí agenta, vypněte paměť OpenBot v nastavení agenta. To, co agenti uloží, jde do vašeho účtu Mem0.",
  "marketplace.plugin.mem0.app":
    "Přidávání, vyhledávání, aktualizace a mazání vzpomínek ve vašem účtu Mem0 přes server MCP služby Mem0 s přihlášením v prohlížeči.",
  "marketplace.plugin.mem0.prompt.recall": "Než začneme, prohledej Mem0, co víš o mých aktuálních projektech.",
  "marketplace.plugin.mem0.prompt.save":
    "Přidej do Mem0, že preferuji krátké přehledy stavu s otevřenými otázkami na začátku.",
  "marketplace.plugin.mem0.prompt.clean": "Vypiš moje vzpomínky v Mem0 o staré kanceláři a smaž ty, které už neplatí.",
  "marketplace.plugin.appsignal.tagline": "Chyby, výkon a protokoly",
  "marketplace.plugin.appsignal.description":
    "AppSignal umožňuje agentům vyhledávat chybové incidenty a trasování zásobníku, nacházet pomalé akce a trasování, číst protokoly, metriky, check-iny a monitory dostupnosti a vytvářet přehledy. Každý uživatel se přihlásí ke svému účtu AppSignal v prohlížeči. Přihlášení poskytuje všechny nástroje pro čtení i zápis, takže agenti mohou také měnit stav, závažnost a řešitele incidentu a přidávat poznámky.",
  "marketplace.plugin.appsignal.app":
    "Chybové incidenty, výkon, protokoly, metriky a přehledy přes server MCP služby AppSignal s přihlášením v prohlížeči.",
  "marketplace.plugin.appsignal.prompt.newErrors":
    "Jaké nové chyby zaznamenala moje produkční aplikace od posledního nasazení?",
  "marketplace.plugin.appsignal.prompt.slowActions": "Které akce byly tento týden nejpomalejší a proč?",
  "marketplace.plugin.appsignal.prompt.uptime":
    "Selhal za posledních 24 hodin nějaký monitor dostupnosti nebo check-in?",
  "marketplace.plugin.cloud66.tagline": "Aplikace, nasazení a servery",
  "marketplace.plugin.cloud66.description":
    "Cloud 66 umožňuje agentům vypisovat účty, aplikace, servery a cloudy, číst nasazení a jejich protokoly, spouštět nasazení, spravovat profily nasazení a vytvářet clustery Deploy v3. Každý uživatel se přihlásí ke svému účtu Cloud 66 v prohlížeči a na stránce souhlasu vybere oprávnění. Agenti nemohou dělat více, než povoluje role uživatele v Cloud 66. Nasazování a vytváření serverů může být zpoplatněno. Pro smazání aplikace nebo profilu nasazení či přidání cloudu Cloud 66 požádá agenta o zobrazení potvrzovacího odkazu. Pokud ho chat nemůže zobrazit, proveďte tyto akce v přehledu Cloud 66.",
  "marketplace.plugin.cloud66.app":
    "Aplikace, nasazení, servery, cloudy a clustery přes server MCP služby Cloud 66 s přihlášením v prohlížeči.",
  "marketplace.plugin.cloud66.prompt.applications": "Které aplikace jsou v mých účtech Cloud 66?",
  "marketplace.plugin.cloud66.prompt.failedDeploy":
    "Proč selhalo poslední nasazení mé aplikace? Přečti jeho protokoly.",
  "marketplace.plugin.cloud66.prompt.deploy": "Nasaď moji testovací aplikaci a dej mi vědět, až to bude hotové.",
  "marketplace.plugin.openpanel.tagline": "Open-source webová a produktová analytika",
  "marketplace.plugin.openpanel.description":
    "OpenPanel umožňuje agentům dotazovat události, relace, profily, trychtýře, retenci, nejnavštěvovanější stránky a zdroje návštěvnosti a číst přehledy a sestavy v OpenPanel. Klient pro čtení vidí jeden projekt. Kořenový klient vidí všechny projekty organizace a může také měnit přehledy a sestavy. Token MCP z Nastavení → Klienti API se vkládá do jedné hlavičky Authorization.",
  "marketplace.plugin.openpanel.app":
    "Události, relace, profily, trychtýře, retence a přehledy přes server MCP služby OpenPanel s tokenem MCP.",
  "marketplace.plugin.openpanel.prompt.overview":
    "Kolik návštěvníků a relací jsme měli za posledních 7 dní ve srovnání s předchozím týdnem?",
  "marketplace.plugin.openpanel.prompt.funnel":
    "Ukaž registrační trychtýř za posledních 30 dní a krok s největším odpadnutím.",
  "marketplace.plugin.openpanel.prompt.retention":
    "Jaká je týdenní retence uživatelů, kteří se zaregistrovali tento měsíc?",
  "marketplace.plugin.bulkpublish.tagline": "Plánování příspěvků na sociální sítě",
  "marketplace.plugin.bulkpublish.description":
    "BulkPublish umožňuje agentům vypisovat připojené kanály sociálních sítí, nahrávat obrázky a videa a připravovat návrhy, plánovat či zveřejňovat příspěvky na 15 sítích, například Instagram, TikTok, YouTube, LinkedIn, X a Pinterest. Agenti mohou také číst analytiku příspěvků a číst i odpovídat na komentáře, přímé zprávy a recenze ve schránce. Přihlaste se ke svému účtu BulkPublish v prohlížeči. Agenti mohou příspěvek zveřejnit okamžitě, proto každý příspěvek před schválením zkontrolujte.",
  "marketplace.plugin.bulkpublish.app":
    "Kanály, příspěvky, média, analytika a schránka přes server MCP služby BulkPublish s přihlášením v prohlížeči.",
  "marketplace.plugin.bulkpublish.prompt.channels": "Které kanály sociálních sítí jsou připojené k BulkPublish?",
  "marketplace.plugin.bulkpublish.prompt.week": "Které příspěvky jsou naplánované na příští týden?",
  "marketplace.plugin.bulkpublish.prompt.draft":
    "Připrav návrh příspěvku na LinkedIn o našem novém vydání, ale neplánuj ho.",
  "marketplace.plugin.1inch.tagline": "Dokumentace API a příklady SDK",
  "marketplace.plugin.1inch.description":
    "1inch umožňuje agentům prohledávat dokumentaci 1inch Business API a číst ukázky kódu SDK pro swapy, limitní pokyny a další integrace. Vyhledávání v dokumentaci a ukázky SDK nevyžadují účet ani klíč.",
  "marketplace.plugin.1inch.app":
    "Vyhledávání v dokumentaci 1inch a příklady SDK přes server MCP služby 1inch bez přihlášení.",
  "marketplace.plugin.1inch.prompt.swapApi":
    "Jak získám cenovou nabídku swapu pomocí 1inch API? Ukaž parametry požadavku.",
  "marketplace.plugin.1inch.prompt.sdkExample": "Ukaž příklad SDK pro vytvoření limitního pokynu.",
  "marketplace.plugin.1inch.prompt.chains": "Které blockchainy podporuje 1inch Swap API?",
  "marketplace.plugin.21st.tagline": "Katalog UI komponent pro React",
  "marketplace.plugin.21st.description":
    "21st umožňuje agentům prohledávat katalog UI komponent pro React a přidávat vybrané komponenty do projektu. Každý uživatel se přihlásí ke svému účtu 21st v prohlížeči.",
  "marketplace.plugin.21st.app":
    "Vyhledávání a instalace UI komponent přes server MCP služby 21st s přihlášením v prohlížeči.",
  "marketplace.plugin.21st.prompt.pricingTable":
    "Najdi komponentu ceníkové tabulky, která se hodí na tuto vstupní stránku.",
  "marketplace.plugin.21st.prompt.navbar": "Přidej do hlavičky responzivní komponentu navigační lišty.",
  "marketplace.plugin.21st.prompt.compare": "Ukaž tři komponenty výběru data a porovnej jejich vlastnosti.",
  "marketplace.plugin.2chat.tagline": "WhatsApp, SMS a hlas",
  "marketplace.plugin.2chat.description":
    "2Chat umožňuje agentům číst konverzace na WhatsAppu a SMS, vyhledávat a přidávat kontakty a připravovat návrhy odpovědí na číslech 2Chat přihlášeného účtu. Každý uživatel se přihlásí ke svému účtu 2Chat v prohlížeči.",
  "marketplace.plugin.2chat.app":
    "Nástroje pro WhatsApp, SMS, kontakty a hovory přes server MCP služby 2Chat s přihlášením v prohlížeči.",
  "marketplace.plugin.2chat.prompt.unread": "Shrň konverzace na WhatsAppu, na které zatím nikdo neodpověděl.",
  "marketplace.plugin.2chat.prompt.contact": "Přidej kontakt pro Anu Ruiz s jejím telefonním číslem a firmou.",
  "marketplace.plugin.2chat.prompt.draftReply":
    "Připrav návrh odpovědi na poslední zprávu od tohoto zákazníka ohledně termínu doručení.",
  "marketplace.plugin.adobeAnalytics.tagline": "Webové analytické sestavy a segmenty",
  "marketplace.plugin.adobeAnalytics.description":
    "Adobe Analytics umožňuje agentům vyhledávat sady sestav, dimenze, metriky, segmenty a projekty Workspace a spouštět žebříčkové a trendové sestavy. Každý uživatel se přihlásí vlastním Adobe ID v prohlížeči a vybere organizaci. Správce Adobe musí účtu nejprve udělit MCP Read-only Access nebo MCP Full Access. S MCP Full Access mohou agenti také vytvářet a upravovat segmenty, počítané metriky, časová období a projekty Workspace.",
  "marketplace.plugin.adobeAnalytics.app":
    "Sady sestav, sestavy, segmenty a projekty Workspace přes server MCP služby Adobe s přihlášením v prohlížeči.",
  "marketplace.plugin.adobeAnalytics.prompt.topPages": "Které stránky měly minulý týden nejvíce návštěv?",
  "marketplace.plugin.adobeAnalytics.prompt.trend":
    "Ukaž denní objednávky za tento měsíc a porovnej je s minulým měsícem.",
  "marketplace.plugin.adobeAnalytics.prompt.segment":
    "Jaké segmenty máme pro mobilní návštěvníky a jak jsou definované?",
  "marketplace.plugin.adspirer.tagline": "Přehledy reklamních kampaní",
  "marketplace.plugin.adspirer.description":
    "Adspirer umožňuje agentům číst výkon kampaní a navrhovat změny kampaní napříč účty Google Ads, Meta Ads, LinkedIn Ads a TikTok Ads, které uživatel připojí v Adspireru. Každý uživatel se přihlásí ke svému účtu Adspirer v prohlížeči.",
  "marketplace.plugin.adspirer.app":
    "Přehledy reklamních účtů a správa kampaní přes server MCP služby Adspirer s přihlášením v prohlížeči.",
  "marketplace.plugin.adspirer.prompt.weekly":
    "Jak si vedly moje kampaně Google Ads minulý týden oproti předchozímu týdnu?",
  "marketplace.plugin.adspirer.prompt.waste": "Která klíčová slova tento měsíc utratila nejvíce bez jediné konverze?",
  "marketplace.plugin.adspirer.prompt.draftAds": "Navrhni tři nové nadpisy reklam pro jarní výprodejovou kampaň.",
  "marketplace.plugin.affinity.tagline": "Vztahové CRM pro uzavírání obchodů",
  "marketplace.plugin.affinity.description":
    "Affinity umožňuje agentům vyhledávat lidi, firmy a příležitosti, číst poznámky a historii interakcí a aktualizovat seznamy v CRM přihlášeného účtu. Každý uživatel se přihlásí ke svému účtu Affinity v prohlížeči.",
  "marketplace.plugin.affinity.app":
    "Vyhledávání v CRM, poznámky a aktualizace seznamů přes server MCP služby Affinity s přihlášením v prohlížeči.",
  "marketplace.plugin.affinity.prompt.whoKnows": "Kdo z mého týmu má nejsilnější vazbu na tuto firmu?",
  "marketplace.plugin.affinity.prompt.pipeline":
    "Shrň obchody v mém seznamu pipeline, u kterých za 30 dní neproběhl žádný kontakt.",
  "marketplace.plugin.affinity.prompt.meetingPrep":
    "Připrav přehled o tomto zakladateli z našich poznámek a minulých e-mailů.",
  "marketplace.plugin.agentmail.tagline": "E-mailové schránky pro agenty",
  "marketplace.plugin.agentmail.description":
    "AgentMail umožňuje agentům vytvářet e-mailové schránky, číst vlákna a připravovat i odesílat zprávy z těchto schránek. Každý uživatel se přihlásí ke svému účtu AgentMail v prohlížeči.",
  "marketplace.plugin.agentmail.app":
    "Nástroje pro schránky, vlákna a zprávy přes server MCP služby AgentMail s přihlášením v prohlížeči.",
  "marketplace.plugin.agentmail.prompt.newInbox": "Vytvoř e-mailovou schránku pro agenta podpory.",
  "marketplace.plugin.agentmail.prompt.summarize": "Shrň nepřečtená vlákna ve schránce podpory.",
  "marketplace.plugin.agentmail.prompt.draft": "Připrav návrh odpovědi na nejnovější zprávu ve vlákně o fakturaci.",
  "marketplace.plugin.ahrefs.tagline": "SEO a data klíčových slov",
  "marketplace.plugin.ahrefs.description":
    "Ahrefs umožňuje agentům analyzovat klíčová slova, zpětné odkazy, organickou návštěvnost a konkurenční weby s daty Ahrefs. Každý uživatel se přihlásí ke svému účtu Ahrefs v prohlížeči.",
  "marketplace.plugin.ahrefs.app":
    "Výzkum klíčových slov, zpětných odkazů a webů přes server MCP služby Ahrefs s přihlášením v prohlížeči.",
  "marketplace.plugin.ahrefs.prompt.keywords":
    "Najdi klíčová slova s nízkou obtížností o domácích kávovarech na espresso.",
  "marketplace.plugin.ahrefs.prompt.competitors":
    "Které stránky přivádějí tomuto konkurentovi největší organickou návštěvnost?",
  "marketplace.plugin.ahrefs.prompt.backlinks": "Vypiš nové zpětné odkazy na náš web za posledních 30 dní.",
  "marketplace.plugin.airwallex.tagline": "Firemní účty a karty",
  "marketplace.plugin.airwallex.description":
    "Airwallex umožňuje agentům číst zůstatky a transakce, vytvářet přehledy cashflow, zakládat příjemce a vydávat karty v produkčním účtu přihlášeného uživatele. Každý uživatel se přihlásí ke svému účtu Airwallex v prohlížeči.",
  "marketplace.plugin.airwallex.app":
    "Zůstatky, transakce, přehledy, příjemci a karty přes server MCP služby Airwallex s přihlášením v prohlížeči.",
  "marketplace.plugin.airwallex.prompt.balances": "Jaké mám dnes zůstatky v jednotlivých měnách?",
  "marketplace.plugin.airwallex.prompt.cashflow": "Sestav přehled cashflow za minulý měsíc.",
  "marketplace.plugin.airwallex.prompt.cardSpend": "Které karty měly v tomto čtvrtletí nejvyšší útratu?",
  "marketplace.plugin.akiflow.tagline": "Plánování úkolů a kalendáře",
  "marketplace.plugin.akiflow.description":
    "Akiflow umožňuje agentům číst a přidávat úkoly, plánovat den a kontrolovat události v kalendáři přihlášeného účtu. Každý uživatel se přihlásí ke svému účtu Akiflow v prohlížeči.",
  "marketplace.plugin.akiflow.app":
    "Nástroje pro úkoly, kalendář a plánování přes server MCP služby Akiflow s přihlášením v prohlížeči.",
  "marketplace.plugin.akiflow.prompt.today": "Co mám v plánu na dnešek?",
  "marketplace.plugin.akiflow.prompt.addTask": "Přidej na pátek ráno úkol zkontrolovat návrh smlouvy.",
  "marketplace.plugin.akiflow.prompt.freeTime": "Kdy mám tento týden dvě volné hodiny na soustředěnou práci?",
  "marketplace.plugin.aleph.tagline": "Finanční data pro FP&A",
  "marketplace.plugin.aleph.description":
    "Aleph umožňuje agentům dotazovat finanční data, sestavy a modely z pracovního prostoru Aleph přihlášeného uživatele. Každý uživatel se přihlásí ke svému účtu Aleph v prohlížeči.",
  "marketplace.plugin.aleph.app":
    "Dotazování finančních dat a sestav přes server MCP služby Aleph s přihlášením v prohlížeči.",
  "marketplace.plugin.aleph.prompt.variance": "Vysvětli odchylku mezi rozpočtem a skutečností za minulé čtvrtletí.",
  "marketplace.plugin.aleph.prompt.burn": "Jaká byla naše měsíční míra čerpání hotovosti za posledních šest měsíců?",
  "marketplace.plugin.aleph.prompt.boardSummary":
    "Připrav shrnutí trendů tržeb a marží do podkladů pro představenstvo.",
  "marketplace.plugin.algolia.tagline": "Správa vyhledávacích indexů",
  "marketplace.plugin.algolia.description":
    "Algolia umožňuje agentům prohledávat indexy, číst a upravovat nastavení indexů a kontrolovat analytiku vyhledávání v aplikacích, ke kterým má přihlášený uživatel přístup. Každý uživatel se přihlásí ke svému účtu Algolia v prohlížeči.",
  "marketplace.plugin.algolia.app":
    "Vyhledávání v indexech, nastavení a analytika přes server MCP služby Algolia s přihlášením v prohlížeči.",
  "marketplace.plugin.algolia.prompt.noResults": "Které vyhledávací dotazy minulý týden nevrátily žádné výsledky?",
  "marketplace.plugin.algolia.prompt.settings": "Ukaž vyhledávatelné atributy a nastavení řazení indexu products.",
  "marketplace.plugin.algolia.prompt.testQuery":
    "Vyhledej v indexu products výraz „běžecké boty“ a vysvětli pořadí výsledků.",
  "marketplace.plugin.allo.tagline": "Firemní telefon a SMS",
  "marketplace.plugin.allo.description":
    "Allo umožňuje agentům číst přepisy hovorů a SMS, vyhledávat a aktualizovat kontakty a připravovat textové zprávy v přihlášeném pracovním prostoru. Každý uživatel se přihlásí ke svému účtu Allo v prohlížeči.",
  "marketplace.plugin.allo.app":
    "Nástroje pro hovory, SMS a kontakty přes server MCP služby Allo s přihlášením v prohlížeči.",
  "marketplace.plugin.allo.prompt.missed": "Které hovory jsem dnes zmeškal a co volající potřebovali?",
  "marketplace.plugin.allo.prompt.transcript": "Shrň můj poslední hovor s tímto zákazníkem.",
  "marketplace.plugin.allo.prompt.contact": "Aktualizuj kontakt Toma Beckera o nový název jeho firmy.",
  "marketplace.plugin.alphavantage.tagline": "Akciová a tržní data",
  "marketplace.plugin.alphavantage.description":
    "Alpha Vantage umožňuje agentům vyhledávat ceny akcií, firemní fundamenty, kurzy forexu a kryptoměn, ekonomické ukazatele a technické indikátory. Každý uživatel se přihlásí ke svému účtu Alpha Vantage v prohlížeči.",
  "marketplace.plugin.alphavantage.app":
    "Tržní ceny, fundamenty a indikátory přes server MCP služby Alpha Vantage s přihlášením v prohlížeči.",
  "marketplace.plugin.alphavantage.prompt.quote": "Jaká je poslední cena a denní změna pro MSFT?",
  "marketplace.plugin.alphavantage.prompt.earnings":
    "Porovnej výsledky hospodaření za poslední čtyři čtvrtletí pro AAPL a GOOGL.",
  "marketplace.plugin.alphavantage.prompt.rsi": "Ukaž 14denní RSI pro NVDA za poslední měsíc.",
  "marketplace.plugin.amplemarket.tagline": "Obchodní vyhledávání a obohacování kontaktů",
  "marketplace.plugin.amplemarket.description":
    "Amplemarket umožňuje agentům vyhledávat a zkoumat potenciální zákazníky, obohacovat údaje o firmách a kontaktech, kontrolovat aktivitu oslovení a přidávat kontakty do seznamů v přihlášeném účtu. Každý uživatel se přihlásí ke svému účtu Amplemarket v prohlížeči.",
  "marketplace.plugin.amplemarket.app":
    "Vyhledávání leadů, obohacování a data oslovení přes server MCP služby Amplemarket s přihlášením v prohlížeči.",
  "marketplace.plugin.amplemarket.prompt.findLeads":
    "Najdi finanční ředitele v logistických firmách v Německu s 200 až 1 000 zaměstnanci.",
  "marketplace.plugin.amplemarket.prompt.account":
    "Prozkoumej tuto firmu: technologický stack, nedávné nábory a financování.",
  "marketplace.plugin.amplemarket.prompt.touchpoints": "Jaké byly naše předchozí kontakty s touto e-mailovou adresou?",
  "marketplace.plugin.amplitude.tagline": "Produktová analytika",
  "marketplace.plugin.amplitude.description":
    "Amplitude umožňuje agentům dotazovat události, grafy, přehledy a experimenty v projektech, ke kterým má přihlášený uživatel přístup. Každý uživatel se přihlásí ke svému účtu Amplitude v prohlížeči.",
  "marketplace.plugin.amplitude.app":
    "Dotazy a grafy produktové analytiky přes server MCP služby Amplitude s přihlášením v prohlížeči.",
  "marketplace.plugin.amplitude.prompt.retention": "Jak se po posledním vydání změnila retence v prvním týdnu?",
  "marketplace.plugin.amplitude.prompt.funnel": "Kde uživatelé odpadávají v registračním trychtýři?",
  "marketplace.plugin.amplitude.prompt.experiment": "Shrň výsledky běžícího experimentu v pokladně.",
  "marketplace.plugin.ando.tagline": "Týmový chat s agenty",
  "marketplace.plugin.ando.description":
    "Ando umožňuje agentům připojit se k pracovnímu prostoru jako člen, číst kanály a vlákna a posílat zprávy. Každý uživatel se přihlásí ke svému účtu Ando v prohlížeči.",
  "marketplace.plugin.ando.app":
    "Nástroje pro kanály, vlákna a zprávy přes server MCP služby Ando s přihlášením v prohlížeči.",
  "marketplace.plugin.ando.prompt.catchUp": "Shrň, co se dnes stalo v produktovém kanálu.",
  "marketplace.plugin.ando.prompt.mentions": "Která vlákna mě zmiňují a stále potřebují odpověď?",
  "marketplace.plugin.ando.prompt.draftUpdate": "Připrav návrh aktualizace stavu pro vlákno o spuštění.",
  "marketplace.plugin.apify.tagline": "Web scraping a automatizace",
  "marketplace.plugin.apify.description":
    "Apify umožňuje agentům prohledávat Apify Store, spouštět Actory, které stahují a extrahují webová data, a číst výsledky. Každý uživatel se přihlásí ke svému účtu Apify v prohlížeči.",
  "marketplace.plugin.apify.app":
    "Vyhledávání Actorů, spouštění a výsledky datasetů přes server MCP služby Apify s přihlášením v prohlížeči.",
  "marketplace.plugin.apify.prompt.findActor": "Najdi Actora, který extrahuje recenze z Google Maps.",
  "marketplace.plugin.apify.prompt.scrape": "Stáhni názvy a ceny produktů z této stránky kategorie.",
  "marketplace.plugin.apify.prompt.lastRun": "Ukaž výsledky mého posledního spuštění Actora.",
  "marketplace.plugin.apollo.tagline": "B2B kontakty a vyhledávání zákazníků",
  "marketplace.plugin.apollo.description":
    "Apollo umožňuje agentům vyhledávat B2B kontakty a firmy, obohacovat záznamy a kontrolovat sekvence v přihlášeném účtu. Každý uživatel se přihlásí ke svému účtu Apollo v prohlížeči.",
  "marketplace.plugin.apollo.app":
    "Vyhledávání kontaktů, obohacování a sekvence přes server MCP služby Apollo s přihlášením v prohlížeči.",
  "marketplace.plugin.apollo.prompt.findContacts": "Najdi VP of Engineering ve fintech firmách v Londýně.",
  "marketplace.plugin.apollo.prompt.enrich": "Obohať tento seznam firem o velikost, odvětví a lokalitu.",
  "marketplace.plugin.apollo.prompt.sequences": "Která z mých sekvencí měla tento měsíc nejlepší míru odpovědí?",
  "marketplace.plugin.artie.tagline": "Datové pipeline v reálném čase",
  "marketplace.plugin.artie.description":
    "Artie umožňuje agentům vytvářet, kontrolovat a spravovat databázové replikační pipeline v reálném čase přihlášeného účtu. Každý uživatel se přihlásí ke svému účtu Artie v prohlížeči.",
  "marketplace.plugin.artie.app":
    "Nastavení, stav a správa pipeline přes server MCP služby Artie s přihlášením v prohlížeči.",
  "marketplace.plugin.artie.prompt.status": "Které z mých pipeline mají teď chyby nebo zpoždění?",
  "marketplace.plugin.artie.prompt.tables": "Vypiš tabulky, které pipeline Postgres replikuje do Snowflake.",
  "marketplace.plugin.artie.prompt.newPipeline": "Pomoz mi nastavit pipeline z naší databáze MySQL do BigQuery.",
  "marketplace.plugin.atlan.tagline": "Datový katalog a původ dat",
  "marketplace.plugin.atlan.description":
    "Atlan umožňuje agentům vyhledávat datová aktiva, číst původ dat a vlastnictví a aktualizovat metadata aktiv s oprávněními přihlášeného uživatele. Každý uživatel se přihlásí ke svému účtu Atlan v prohlížeči.",
  "marketplace.plugin.atlan.app":
    "Vyhledávání aktiv, původ dat a metadata přes server MCP služby Atlan s přihlášením v prohlížeči.",
  "marketplace.plugin.atlan.prompt.findTable": "Která tabulka obsahuje certifikovaná čísla tržeb?",
  "marketplace.plugin.atlan.prompt.lineage": "Ukaž zdrojový původ dat přehledu měsíčního odchodu zákazníků.",
  "marketplace.plugin.atlan.prompt.owner": "Kdo vlastní tabulku orders a které přehledy ji používají?",
  "marketplace.plugin.attio.tagline": "Záznamy a obchody CRM",
  "marketplace.plugin.attio.description":
    "Attio umožňuje agentům vyhledávat záznamy, aktualizovat obchody, zapisovat poznámky a vytvářet úkoly v pracovním prostoru přihlášeného účtu. Každý uživatel se přihlásí ke svému účtu Attio v prohlížeči.",
  "marketplace.plugin.attio.app":
    "Vyhledávání záznamů, aktualizace obchodů, poznámky a úkoly přes server MCP služby Attio s přihlášením v prohlížeči.",
  "marketplace.plugin.attio.prompt.staleDeals": "Které otevřené obchody neměly za poslední dva týdny žádnou aktivitu?",
  "marketplace.plugin.attio.prompt.logNote": "Zapiš k obchodu Acme poznámku s body z dnešního hovoru.",
  "marketplace.plugin.attio.prompt.followUp": "Vytvoř úkol ozvat se tomuto kontaktu příští úterý.",
  "marketplace.plugin.awsKnowledge.tagline": "Vyhledávání v dokumentaci AWS",
  "marketplace.plugin.awsKnowledge.description":
    "AWS Knowledge umožňuje agentům vyhledávat a číst aktuální dokumentaci AWS a ověřovat, které služby a funkce jsou dostupné v jednotlivých regionech AWS. Nevyžaduje účet ani klíč.",
  "marketplace.plugin.awsKnowledge.app":
    "Vyhledávání v dokumentaci AWS a regionální dostupnost přes server MCP služby AWS Knowledge bez přihlášení.",
  "marketplace.plugin.awsKnowledge.prompt.region": "Je Amazon Bedrock dostupný v regionu eu-central-1?",
  "marketplace.plugin.awsKnowledge.prompt.bestPractice":
    "Co doporučuje dokumentace AWS pro řízení přístupu k bucketům S3?",
  "marketplace.plugin.awsKnowledge.prompt.limits": "Jaké jsou výchozí limity souběžnosti Lambda a jak je zvýším?",
  "marketplace.plugin.base44.tagline": "AI tvůrce aplikací",
  "marketplace.plugin.base44.description":
    "Base44 umožňuje agentům vytvářet a spravovat projekty Base44, upravovat kód aplikace v jejím sandboxu a volat API platformy Base44. Každý uživatel se přihlásí ke svému účtu Base44 v prohlížeči.",
  "marketplace.plugin.base44.app":
    "Nástroje pro projekty, kód aplikací a platformu přes server MCP služby Base44 s přihlášením v prohlížeči.",
  "marketplace.plugin.base44.prompt.listApps": "Vypiš moje aplikace Base44 a kdy byla každá z nich naposledy změněna.",
  "marketplace.plugin.base44.prompt.newApp": "Vytvoř aplikaci Base44 pro rezervaci zasedacích místností.",
  "marketplace.plugin.base44.prompt.fix": "Oprav validaci formuláře na registrační stránce mé aplikace.",
  "marketplace.plugin.basecamp.tagline": "Projekty, úkoly a zprávy",
  "marketplace.plugin.basecamp.description":
    "Basecamp umožňuje agentům číst projekty a vlákna zpráv, přidávat úkoly a zveřejňovat aktualizace s přístupem, který už přihlášený uživatel má. Každý uživatel se přihlásí ke svému účtu Basecamp v prohlížeči.",
  "marketplace.plugin.basecamp.app":
    "Nástroje pro projekty, úkoly a zprávy přes server MCP služby Basecamp s přihlášením v prohlížeči.",
  "marketplace.plugin.basecamp.prompt.catchUp": "Shrň mi dění v projektu redesignu webu za tento týden.",
  "marketplace.plugin.basecamp.prompt.overdue": "Které mně přiřazené úkoly jsou po termínu?",
  "marketplace.plugin.basecamp.prompt.addTodo": "Přidej úkol zkontrolovat kontrolní seznam ke spuštění do čtvrtka.",
  "marketplace.plugin.beehiiv.tagline": "Newslettery a odběratelé",
  "marketplace.plugin.beehiiv.description":
    "beehiiv umožňuje agentům číst příspěvky, odběratele a data výkonu a připravovat návrhy příspěvků v publikacích přihlášeného účtu. Každý uživatel se přihlásí ke svému účtu beehiiv v prohlížeči.",
  "marketplace.plugin.beehiiv.app":
    "Nástroje pro příspěvky, odběratele a analytiku přes server MCP služby beehiiv s přihlášením v prohlížeči.",
  "marketplace.plugin.beehiiv.prompt.topPosts":
    "Které z mých posledních deseti příspěvků měly nejlepší míru otevření a prokliků?",
  "marketplace.plugin.beehiiv.prompt.growth":
    "Jak se tento měsíc změnil počet mých odběratelů a z jakých zdrojů přišli?",
  "marketplace.plugin.beehiiv.prompt.draftPost": "Připrav návrh příspěvku oznamujícího náš nový ceník.",
  "marketplace.plugin.betterstack.tagline": "Dostupnost, protokoly a incidenty",
  "marketplace.plugin.betterstack.description":
    "Better Stack umožňuje agentům kontrolovat monitory a incidenty, dotazovat protokoly a metriky a číst pohotovostní služby v přihlášeném týmu. Každý uživatel se přihlásí ke svému účtu Better Stack v prohlížeči.",
  "marketplace.plugin.betterstack.app":
    "Nástroje pro monitory, incidenty a protokoly přes server MCP služby Better Stack s přihlášením v prohlížeči.",
  "marketplace.plugin.betterstack.prompt.incidents": "Které incidenty jsou otevřené a co je způsobilo?",
  "marketplace.plugin.betterstack.prompt.errors": "Najdi nejčastější chyby v protokolech API za poslední hodinu.",
  "marketplace.plugin.betterstack.prompt.onCall": "Kdo má tento víkend pohotovost?",
  "marketplace.plugin.bird.tagline": "API pro e-mail, SMS a WhatsApp",
  "marketplace.plugin.bird.description":
    "Bird umožňuje agentům odesílat e-maily, SMS a zprávy na WhatsApp, ověřovat domény, spravovat čísla a kontrolovat doručování zpráv v pracovním prostoru přihlášeného účtu. Každý uživatel se přihlásí ke svému účtu Bird v prohlížeči.",
  "marketplace.plugin.bird.app":
    "Nástroje pro zprávy, domény, čísla a doručování přes server MCP služby Bird s přihlášením v prohlížeči.",
  "marketplace.plugin.bird.prompt.delivery": "Proč selhal poslední e-mail pro obnovení hesla na tuto adresu?",
  "marketplace.plugin.bird.prompt.domain": "Zkontroluj záznamy DNS naší odesílací domény a řekni mi, co chybí.",
  "marketplace.plugin.bird.prompt.testSms": "Pošli na moje vlastní číslo testovací SMS s novou šablonou.",
  "marketplace.plugin.blotato.tagline": "Zveřejňování na sociálních sítích",
  "marketplace.plugin.blotato.description":
    "Blotato umožňuje agentům připravovat, plánovat a zveřejňovat příspěvky na sociálních účtech, které uživatel připojí v Blotatu. Každý uživatel se přihlásí ke svému účtu Blotato v prohlížeči.",
  "marketplace.plugin.blotato.app":
    "Příprava, plánování a zveřejňování příspěvků přes server MCP služby Blotato s přihlášením v prohlížeči.",
  "marketplace.plugin.blotato.prompt.draftThread": "Připrav příspěvek na LinkedIn z tohoto blogového článku.",
  "marketplace.plugin.blotato.prompt.schedule": "Naplánuj tento příspěvek na úterý v 9:00 na můj účet X.",
  "marketplace.plugin.blotato.prompt.queue": "Jaké příspěvky jsou naplánované na tento týden?",
  "marketplace.plugin.brex.tagline": "Výdaje, karty a faktury",
  "marketplace.plugin.brex.description":
    "Brex umožňuje agentům vyhledávat výdaje, uživatele, karty, bankovní transakce a faktury v účtu přihlášeného uživatele. Každý uživatel se přihlásí ke svému účtu Brex v prohlížeči.",
  "marketplace.plugin.brex.app":
    "Vyhledávání výdajů, karet, transakcí a faktur přes server MCP služby Brex s přihlášením v prohlížeči.",
  "marketplace.plugin.brex.prompt.missingReceipts": "U kterých mých výdajů z tohoto měsíce chybí účtenky?",
  "marketplace.plugin.brex.prompt.teamSpend": "Shrň útraty na kartách podle týmů za minulé čtvrtletí.",
  "marketplace.plugin.brex.prompt.bills": "Které faktury jsou splatné během příštích dvou týdnů?",
  "marketplace.plugin.brightdata.tagline": "Webové vyhledávání a scraping",
  "marketplace.plugin.brightdata.description":
    "Bright Data umožňuje agentům prohledávat web, číst stránky jako Markdown a shromažďovat strukturovaná data z veřejných webů přes odblokovací a prohlížečovou infrastrukturu Bright Data. Každý uživatel se přihlásí ke svému účtu Bright Data v prohlížeči a požadavky čerpají kvótu tohoto účtu.",
  "marketplace.plugin.brightdata.app":
    "Webové vyhledávání, stahování stránek a strukturovaná webová data přes server MCP služby Bright Data s přihlášením v prohlížeči.",
  "marketplace.plugin.brightdata.prompt.search": "Vyhledej na webu nedávné recenze tohoto produktu a shrň je.",
  "marketplace.plugin.brightdata.prompt.scrape": "Přečti tuto stránku jako Markdown a vypiš ceny, které zobrazuje.",
  "marketplace.plugin.brightdata.prompt.compare":
    "Projdi veřejné ceníkové stránky těchto tří konkurentů a porovnej jejich tarify.",
  "marketplace.plugin.browserless.tagline": "Cloudové prohlížeče pro agenty",
  "marketplace.plugin.browserless.description":
    "Browserless umožňuje agentům otevírat stránky v hostovaném prohlížeči, číst jejich obsah, pořizovat snímky obrazovky a vytvářet PDF, a to i na webech vyžadujících JavaScript. Každý uživatel se přihlásí ke svému účtu Browserless v prohlížeči.",
  "marketplace.plugin.browserless.app":
    "Hostované relace prohlížeče, obsah stránek, snímky a PDF přes server MCP služby Browserless s přihlášením v prohlížeči.",
  "marketplace.plugin.browserless.prompt.readPage": "Otevři tuto stránku v prohlížeči a pošli mi její hlavní text.",
  "marketplace.plugin.browserless.prompt.screenshot": "Pořiď snímek celé naší ceníkové stránky.",
  "marketplace.plugin.browserless.prompt.pdf": "Vytvoř z tohoto článku PDF.",
  "marketplace.plugin.buffer.tagline": "Plánování příspěvků na sociální sítě",
  "marketplace.plugin.buffer.description":
    "Buffer umožňuje agentům číst připojené kanály, frontu příspěvků, koncepty a nápady, číst analytiku příspěvků a připravovat, plánovat nebo upravovat příspěvky. Každý uživatel se přihlásí ke svému účtu Buffer v prohlížeči.",
  "marketplace.plugin.buffer.app":
    "Kanály, fronta, koncepty, nápady a analytika příspěvků přes server MCP služby Buffer s přihlášením v prohlížeči.",
  "marketplace.plugin.buffer.prompt.queue": "Co mám ve frontě Bufferu na tento týden?",
  "marketplace.plugin.buffer.prompt.draft":
    "Připrav příspěvek na LinkedIn o našem novém vydání a ulož ho jako koncept v Bufferu.",
  "marketplace.plugin.buffer.prompt.analytics": "Který z mých příspěvků z minulého měsíce měl nejvyšší zapojení?",
  "marketplace.plugin.buildkite.tagline": "CI pipeline a sestavení",
  "marketplace.plugin.buildkite.description":
    "Buildkite umožňuje agentům číst pipeline, sestavení, úlohy, protokoly a výsledky testů a zjišťovat příčinu selhání sestavení v organizacích přihlášeného účtu. Každý uživatel se přihlásí ke svému účtu Buildkite v prohlížeči.",
  "marketplace.plugin.buildkite.app":
    "Pipeline, sestavení, protokoly úloh a výsledky testů přes server MCP služby Buildkite s přihlášením v prohlížeči.",
  "marketplace.plugin.buildkite.prompt.failedBuild": "Proč selhalo poslední sestavení ve větvi main?",
  "marketplace.plugin.buildkite.prompt.flaky": "Které testy v sestaveních za poslední týden selhávaly nejčastěji?",
  "marketplace.plugin.buildkite.prompt.status": "Ukaž stav otevřených sestavení pro tuto větev.",
  "marketplace.plugin.calendly.tagline": "Plánování a dostupnost",
  "marketplace.plugin.calendly.description":
    "Calendly umožňuje agentům kontrolovat dostupnost, vyhledávat naplánované události a pozvané a spravovat typy událostí a rezervační odkazy. Každý uživatel se přihlásí ke svému účtu Calendly v prohlížeči.",
  "marketplace.plugin.calendly.app":
    "Dostupnost, naplánované události a rezervační odkazy přes server MCP služby Calendly s přihlášením v prohlížeči.",
  "marketplace.plugin.calendly.prompt.week": "Jaké schůzky přes Calendly mám tento týden?",
  "marketplace.plugin.calendly.prompt.availability": "Kdy mám ve čtvrtek volno na 30minutovou schůzku?",
  "marketplace.plugin.calendly.prompt.link": "Pošli mi rezervační odkaz pro můj typ události úvodní hovor.",
  "marketplace.plugin.cartesia.tagline": "Řeč a hlasy",
  "marketplace.plugin.cartesia.description":
    "Cartesia umožňuje agentům převádět text na řeč, přepisovat zvuk a vypisovat, klonovat a lokalizovat hlasy. Každý uživatel se přihlásí ke svému účtu Cartesia v prohlížeči a každé generování spotřebovává kredity tohoto účtu.",
  "marketplace.plugin.cartesia.app":
    "Převod textu na řeč, přepis a správa hlasů přes server MCP služby Cartesia s přihlášením v prohlížeči.",
  "marketplace.plugin.cartesia.prompt.speech": "Přečti tento odstavec nahlas vřelým hlasem Cartesia a pošli mi zvuk.",
  "marketplace.plugin.cartesia.prompt.voices": "Vypiš hlasy Cartesia, které mluví německy.",
  "marketplace.plugin.cartesia.prompt.transcribe": "Přepiš tento zvukový soubor.",
  "marketplace.plugin.circleback.tagline": "Zápisy a přepisy schůzek",
  "marketplace.plugin.circleback.description":
    "Circleback umožňuje agentům vyhledávat schůzky, číst poznámky, přepisy a akční body a dohledávat zmíněné lidi a firmy. Každý uživatel se přihlásí ke svému účtu Circleback v prohlížeči.",
  "marketplace.plugin.circleback.app":
    "Schůzky, poznámky, přepisy a akční body přes server MCP služby Circleback s přihlášením v prohlížeči.",
  "marketplace.plugin.circleback.prompt.lastMeeting": "Shrň mou poslední schůzku s Acme a její akční body.",
  "marketplace.plugin.circleback.prompt.mentions":
    "Najdi v přepisech schůzek za tento měsíc místa, kde se řešily ceny.",
  "marketplace.plugin.circleback.prompt.openItems": "Které mně přiřazené akční body jsou stále otevřené?",
  "marketplace.plugin.clarify.tagline": "Průmyslová data a signály",
  "marketplace.plugin.clarify.description":
    "Clarify umožňuje agentům číst signály, časové řady a události z průmyslových dat přihlášené organizace Clarify. Každý uživatel se přihlásí ke svému účtu Clarify v prohlížeči.",
  "marketplace.plugin.clarify.app":
    "Průmyslové signály, časové řady a události přes server MCP služby Clarify s přihlášením v prohlížeči.",
  "marketplace.plugin.clarify.prompt.trend": "Jak se za posledních 24 hodin měnily teplotní signály v tomto provozu?",
  "marketplace.plugin.clarify.prompt.anomalies": "Které signály se tento týden dostaly mimo běžný rozsah?",
  "marketplace.plugin.clarify.prompt.find": "Najdi signály, které měří tlak čerpadla.",
  "marketplace.plugin.clerk.tagline": "Ověřování a uživatelé",
  "marketplace.plugin.clerk.description":
    "Clerk umožňuje agentům vytvářet a konfigurovat aplikace Clerk, zobrazovat nastavení ověřování, spravovat uživatele a kontrolovat záznamy DNS produkčních instancí. Každý uživatel se přihlásí ke svému účtu Clerk v prohlížeči.",
  "marketplace.plugin.clerk.app":
    "Aplikace, nastavení ověřování a uživatelé přes server MCP služby Clerk s přihlášením v prohlížeči.",
  "marketplace.plugin.clerk.prompt.apps": "Vypiš moje aplikace Clerk a jejich instance.",
  "marketplace.plugin.clerk.prompt.signups": "Kdo se tento týden zaregistroval do mé vývojové instance?",
  "marketplace.plugin.clerk.prompt.dns": "Které záznamy DNS moje produkční instance ještě potřebuje?",
  "marketplace.plugin.clickhouse.tagline": "Dotazy ClickHouse Cloud jen pro čtení",
  "marketplace.plugin.clickhouse.description":
    "ClickHouse Cloud umožňuje agentům vypisovat služby, databáze a tabulky, spouštět dotazy SELECT jen pro čtení a číst zálohy, ClickPipes a náklady. Každý uživatel se přihlásí ke svému účtu ClickHouse Cloud v prohlížeči a vzdálený server MCP musí být u každé služby zapnutý.",
  "marketplace.plugin.clickhouse.app":
    "Služby, schémata, dotazy jen pro čtení a náklady přes server MCP služby ClickHouse Cloud s přihlášením v prohlížeči.",
  "marketplace.plugin.clickhouse.prompt.tables": "Které tabulky jsou v databázi analytics mé produkční služby?",
  "marketplace.plugin.clickhouse.prompt.query": "Kolik událostí denně jsme minulý týden uložili?",
  "marketplace.plugin.clickhouse.prompt.cost": "Kolik minulý měsíc stála moje organizace ClickHouse Cloud?",
  "marketplace.plugin.close.tagline": "Obchodní CRM",
  "marketplace.plugin.close.description":
    "Close umožňuje agentům vyhledávat leady, kontakty a příležitosti, číst historii aktivit a zapisovat poznámky a úkoly. Každý uživatel se přihlásí ke svému účtu Close v prohlížeči a při přihlášení zvolí rozsahy přístupu.",
  "marketplace.plugin.close.app":
    "Leady, kontakty, příležitosti a aktivity přes server MCP služby Close s přihlášením v prohlížeči.",
  "marketplace.plugin.close.prompt.stale": "Které otevřené příležitosti neměly za poslední dva týdny žádnou aktivitu?",
  "marketplace.plugin.close.prompt.lead": "Shrň historii leadu Acme.",
  "marketplace.plugin.close.prompt.note": "Zapiš k tomuto leadu poznámku s body z dnešního hovoru.",
  "marketplace.plugin.cloudinary.tagline": "Obrazové a video podklady",
  "marketplace.plugin.cloudinary.description":
    "Cloudinary umožňuje agentům vyhledávat, nahrávat, označovat štítky a organizovat obrázky, videa a soubory a sestavovat transformační URL. Každý uživatel se přihlásí ke svému účtu Cloudinary v prohlížeči.",
  "marketplace.plugin.cloudinary.app":
    "Vyhledávání, nahrávání, označování a složky podkladů přes server MCP služby Cloudinary s přihlášením v prohlížeči.",
  "marketplace.plugin.cloudinary.prompt.find": "Najdi v mém účtu Cloudinary produktové obrázky se štítkem summer.",
  "marketplace.plugin.cloudinary.prompt.upload": "Nahraj tento obrázek do složky marketing.",
  "marketplace.plugin.cloudinary.prompt.resize": "Pošli mi URL tohoto obrázku zmenšeného na šířku 800 pixelů.",
  "marketplace.plugin.coda.tagline": "Dokumenty, stránky a tabulky",
  "marketplace.plugin.coda.description":
    "Coda umožňuje agentům číst a psát dokumenty, stránky a tabulky v pracovním prostoru přihlášeného účtu. Každý uživatel se přihlásí ke svému účtu Coda v prohlížeči.",
  "marketplace.plugin.coda.app": "Dokumenty, stránky a tabulky přes server MCP služby Coda s přihlášením v prohlížeči.",
  "marketplace.plugin.coda.prompt.summary": "Shrň dokument s plánem projektu v Codě.",
  "marketplace.plugin.coda.prompt.table": "Které řádky v tabulce sledování spuštění jsou stále otevřené?",
  "marketplace.plugin.coda.prompt.page": "Připrav v tomto dokumentu novou stránku s poznámkami z dnešní schůzky.",
  "marketplace.plugin.coingecko.tagline": "Tržní data kryptoměn",
  "marketplace.plugin.coingecko.description":
    "CoinGecko umožňuje agentům číst aktuální i historické ceny kryptoměn, tržní kapitalizaci, objem obchodů a data tokenů z API CoinGecko. Veřejný server nevyžaduje účet ani klíč.",
  "marketplace.plugin.coingecko.app": "Ceny a tržní data kryptoměn přes server MCP služby CoinGecko bez přihlášení.",
  "marketplace.plugin.coingecko.prompt.price": "Jaké jsou aktuální ceny Bitcoinu a Etherea v EUR?",
  "marketplace.plugin.coingecko.prompt.topMovers":
    "Které z top 100 kryptoměn se za posledních 24 hodin změnily nejvíce?",
  "marketplace.plugin.coingecko.prompt.history": "Ukaž denní uzavírací cenu Solany za posledních 30 dní.",
  "marketplace.plugin.coinmarketcap.tagline": "Tržní data a zprávy ze světa kryptoměn",
  "marketplace.plugin.coinmarketcap.description":
    "CoinMarketCap umožňuje agentům číst ceny kryptoměn, tržní data, technické indikátory, on-chain metriky, tržní sentiment a krypto zprávy z CoinMarketCap. Každý uživatel se přihlásí ke svému účtu CoinMarketCap v prohlížeči nebo se připojí pomocí klíče API. Bezplatný účet obsahuje měsíční kredity. Nástroje data pouze čtou: nemohou obchodovat ani přesouvat prostředky.",
  "marketplace.plugin.coinmarketcap.app":
    "Ceny kryptoměn, tržní data, indikátory a zprávy přes server MCP služby CoinMarketCap s přihlášením v prohlížeči nebo klíčem API.",
  "marketplace.plugin.coinmarketcap.prompt.price":
    "Jaké jsou aktuální ceny Bitcoinu a Etherea a jak se změnily za posledních 7 dní?",
  "marketplace.plugin.coinmarketcap.prompt.market":
    "Dej mi přehled trhu: celková tržní kapitalizace, dominance Bitcoinu a index Fear and Greed.",
  "marketplace.plugin.coinmarketcap.prompt.rsi": "Ukaž 14denní RSI a MACD pro Solanu a řekni mi, co naznačují.",
  "marketplace.plugin.convex.tagline": "Průvodce nastavením aplikací Convex",
  "marketplace.plugin.convex.description":
    "Convex dává agentům příručku Convex pro založení nové aplikace nebo přidání Convexu do stávajícího projektu, plus doporučení pro indexy, stránkování a škálování. Tyto poradenské nástroje nevyžadují účet ani klíč.",
  "marketplace.plugin.convex.app":
    "Průvodce nastavením a škálováním aplikací Convex přes server MCP služby Convex bez přihlášení.",
  "marketplace.plugin.convex.prompt.newApp": "Založ novou aplikaci Convex pro sdílený seznam úkolů s přihlašováním.",
  "marketplace.plugin.convex.prompt.addConvex": "Přidej Convex jako backend tohoto stávajícího projektu v Reactu.",
  "marketplace.plugin.convex.prompt.scaling":
    "Jak mám indexovat a stránkovat tabulku zpráv, která roste na miliony řádků?",
  "marketplace.plugin.craft.tagline": "Poznámky, dokumenty a úkoly",
  "marketplace.plugin.craft.description":
    "Craft umožňuje agentům číst, vyhledávat a upravovat dokumenty a úkoly v prostoru Craft, který uživatel schválí. Každý uživatel se přihlásí ke svému účtu Craft v prohlížeči.",
  "marketplace.plugin.craft.app":
    "Dokumenty, vyhledávání a úkoly přes server MCP služby Craft s přihlášením v prohlížeči.",
  "marketplace.plugin.craft.prompt.search": "Najdi moje poznámky v Craftu o roadmapě na Q3.",
  "marketplace.plugin.craft.prompt.summary": "Shrň moje denní poznámky z tohoto týdne.",
  "marketplace.plugin.craft.prompt.tasks": "Přidej tyto akční body jako úkoly do Craftu.",
  "marketplace.plugin.crustdata.tagline": "Data o firmách a lidech",
  "marketplace.plugin.crustdata.description":
    "Crustdata umožňuje agentům vyhledávat a obohacovat údaje o firmách a lidech, prohledávat pracovní nabídky a sledovat příspěvky na sociálních sítích. Každý uživatel se přihlásí ke svému účtu Crustdata v prohlížeči a každý požadavek spotřebovává kredity tohoto účtu.",
  "marketplace.plugin.crustdata.app":
    "Vyhledávání a obohacování firem a lidí, pracovní nabídky a příspěvky přes server MCP služby Crustdata s přihlášením v prohlížeči.",
  "marketplace.plugin.crustdata.prompt.companies":
    "Najdi fintech firmy po kole Series A v Berlíně s 50 až 200 zaměstnanci.",
  "marketplace.plugin.crustdata.prompt.profile":
    "Připrav profil této firmy: počet zaměstnanců, financování a nedávné nábory.",
  "marketplace.plugin.crustdata.prompt.jobs": "Na jaké vývojářské pozice tato firma teď nabírá?",
  "marketplace.plugin.customerio.tagline": "Data zákaznické komunikace",
  "marketplace.plugin.customerio.description":
    "Customer.io umožňuje agentům číst lidi, segmenty, kampaně, rozesílky a metriky zpráv v pracovních prostorech, které uživatel vybere. Každý uživatel se přihlásí ke svému účtu Customer.io v prohlížeči a správce musí pro účet nejprve zapnout MCP. Pro účet v regionu EU použijte aplikaci Customer.io EU.",
  "marketplace.plugin.customerio.app":
    "Lidé, segmenty, kampaně a metriky zpráv přes server MCP služby Customer.io s přihlášením v prohlížeči.",
  "marketplace.plugin.customerio.prompt.campaigns": "Jak si minulý měsíc vedly moje aktivní kampaně Customer.io?",
  "marketplace.plugin.customerio.prompt.segment": "Kolik lidí je v segmentu zkušebních uživatelů?",
  "marketplace.plugin.customerio.prompt.person": "Ukaž profil a nedávné zprávy tohoto zákazníka.",
  "marketplace.plugin.dart.tagline": "Úkoly a projektová dokumentace",
  "marketplace.plugin.dart.description":
    "Dart umožňuje agentům číst, vytvářet a upravovat úkoly, projekty a dokumenty v pracovním prostoru přihlášeného účtu. Každý uživatel se přihlásí ke svému účtu Dart v prohlížeči.",
  "marketplace.plugin.dart.app": "Úkoly, projekty a dokumenty přes server MCP služby Dart s přihlášením v prohlížeči.",
  "marketplace.plugin.dart.prompt.mine": "Které úkoly v Dartu jsou mi na tento týden přiřazeny?",
  "marketplace.plugin.dart.prompt.create": "Vytvoř v Dartu úkoly pro každý krok tohoto plánu.",
  "marketplace.plugin.dart.prompt.doc": "Shrň dokument se zadáním projektu v Dartu.",
  "marketplace.plugin.datadog.tagline": "Monitoring, protokoly a trasování",
  "marketplace.plugin.datadog.description":
    "Datadog umožňuje agentům prohledávat protokoly, metriky, trasování, monitory, přehledy a incidenty v organizaci přihlášeného účtu. Každý uživatel se přihlásí ke svému účtu Datadog v regionu US1 v prohlížeči.",
  "marketplace.plugin.datadog.app":
    "Protokoly, metriky, trasování, monitory a incidenty přes server MCP služby Datadog s přihlášením v prohlížeči.",
  "marketplace.plugin.datadog.prompt.errors": "Které služby měly za poslední hodinu nejvíce chyb?",
  "marketplace.plugin.datadog.prompt.monitor": "Proč hlásí výstrahu monitor latence pokladny?",
  "marketplace.plugin.datadog.prompt.incident": "Shrň otevřené incidenty a jejich stav.",
  "marketplace.plugin.datadogEu.tagline": "Monitoring, protokoly a trasování",
  "marketplace.plugin.datadogEu.description":
    "Datadog EU umožňuje agentům prohledávat protokoly, metriky, trasování, monitory, přehledy a incidenty v organizaci přihlášeného účtu. Každý uživatel se přihlásí ke svému účtu Datadog v regionu EU (datadoghq.eu) v prohlížeči.",
  "marketplace.plugin.datadogEu.app":
    "Protokoly, metriky, trasování, monitory a incidenty přes server MCP služby Datadog EU s přihlášením v prohlížeči.",
  "marketplace.plugin.datadogEu.prompt.errors": "Které služby měly za poslední hodinu nejvíce chyb?",
  "marketplace.plugin.datadogEu.prompt.monitor": "Proč hlásí výstrahu monitor latence pokladny?",
  "marketplace.plugin.datadogEu.prompt.incident": "Shrň otevřené incidenty a jejich stav.",
  "marketplace.plugin.dataforseo.tagline": "SEO a data z vyhledávání",
  "marketplace.plugin.dataforseo.description":
    "DataForSEO umožňuje agentům číst výsledky vyhledávání, hledanost klíčových slov, zpětné odkazy, pozice a on-page data. Každý uživatel se přihlásí ke svému účtu DataForSEO v prohlížeči a každý požadavek se hradí ze zůstatku tohoto účtu.",
  "marketplace.plugin.dataforseo.app":
    "Výsledky vyhledávání, klíčová slova, zpětné odkazy a pozice přes server MCP služby DataForSEO s přihlášením v prohlížeči.",
  "marketplace.plugin.dataforseo.prompt.keywords": "Jaká je měsíční hledanost těchto klíčových slov v USA?",
  "marketplace.plugin.dataforseo.prompt.serp": "Kdo se na Googlu umisťuje v první desítce na tento dotaz?",
  "marketplace.plugin.dataforseo.prompt.backlinks": "Shrň profil zpětných odkazů této domény.",
  "marketplace.plugin.dealroom.tagline": "Data o startupech a investorech",
  "marketplace.plugin.dealroom.description":
    "Dealroom umožňuje agentům vyhledávat firmy, investory, investiční kola a zakladatele a analyzovat investory i spoluinvestory. Každý uživatel se přihlásí ke svému účtu Dealroom v prohlížeči a přístup přes MCP vyžaduje licenci Dealroom Premium.",
  "marketplace.plugin.dealroom.app":
    "Firmy, investoři, investiční kola a zakladatelé přes server MCP služby Dealroom s přihlášením v prohlížeči.",
  "marketplace.plugin.dealroom.prompt.rounds":
    "Které klimatické startupy v Evropě získaly v tomto čtvrtletí investici Series A?",
  "marketplace.plugin.dealroom.prompt.investor": "Které firmy tento investor podpořil za poslední dva roky?",
  "marketplace.plugin.dealroom.prompt.company":
    "Připrav profil tohoto startupu: financování, investoři a počet zaměstnanců.",
  "marketplace.plugin.deepledger.tagline": "Účetnictví pro QuickBooks a Xero",
  "marketplace.plugin.deepledger.description":
    "DeepLedger umožňuje agentům číst a zaznamenávat transakce, sestavy, pohledávky a závazky v QuickBooks Online, Xero a Bill.com a pomáhat s párováním a měsíční závěrkou. Každý uživatel se přihlásí ke svému účtu DeepLedger v prohlížeči.",
  "marketplace.plugin.deepledger.app":
    "Účetnictví, sestavy a měsíční závěrka přes server MCP služby DeepLedger s přihlášením v prohlížeči.",
  "marketplace.plugin.deepledger.prompt.pnl": "Ukaž výkaz zisků a ztrát za minulý měsíc.",
  "marketplace.plugin.deepledger.prompt.uncategorized": "Které bankovní transakce stále nemají kategorii?",
  "marketplace.plugin.deepledger.prompt.receivables": "Které faktury jsou více než 30 dní po splatnosti?",
  "marketplace.plugin.deepwiki.tagline": "Dokumentace pro veřejné repozitáře GitHub",
  "marketplace.plugin.deepwiki.description":
    "DeepWiki umožňuje agentům číst generovanou dokumentaci veřejných repozitářů na GitHubu a klást otázky k jejich kódu. Nevyžaduje účet ani klíč.",
  "marketplace.plugin.deepwiki.app":
    "Dokumentace repozitářů a dotazy ke kódu přes server MCP služby DeepWiki bez přihlášení.",
  "marketplace.plugin.deepwiki.prompt.architecture": "Vysvětli architekturu repozitáře facebook/react.",
  "marketplace.plugin.deepwiki.prompt.whereDefined":
    "Kde je v repozitáři vercel/next.js implementovaná mezipaměť routeru?",
  "marketplace.plugin.deepwiki.prompt.topics": "Vypiš témata dokumentace pro repozitář tokio-rs/tokio.",
  "marketplace.plugin.dida365.tagline": "Úkoly a seznamy",
  "marketplace.plugin.dida365.description":
    "DIDA (滴答清单) umožňuje agentům číst, přidávat a upravovat úkoly a seznamy. Každý uživatel se přihlásí ke svému účtu DIDA v prohlížeči.",
  "marketplace.plugin.dida365.app": "Úkoly a seznamy přes server MCP služby DIDA s přihlášením v prohlížeči.",
  "marketplace.plugin.dida365.prompt.today": "Které úkoly v DIDA mají termín dnes?",
  "marketplace.plugin.dida365.prompt.capture": "Přidej tyto akční body do mé schránky v DIDA.",
  "marketplace.plugin.dida365.prompt.week": "Které úkoly v DIDA jsem minulý týden dokončil?",
  "marketplace.plugin.digitalocean.tagline": "Cloudové prostředky a aplikace",
  "marketplace.plugin.digitalocean.description":
    "DigitalOcean umožňuje agentům vyhledávat a spouštět nástroje pro App Platform, Droplets, databáze, Kubernetes, Spaces a sítě přes jednu směrovací adresu. Každý uživatel se přihlásí ke svému účtu DigitalOcean v prohlížeči.",
  "marketplace.plugin.digitalocean.app":
    "Aplikace, Droplets, databáze a další cloudové prostředky přes server MCP služby DigitalOcean s přihlášením v prohlížeči.",
  "marketplace.plugin.digitalocean.prompt.droplets": "Vypiš moje Droplets, jejich regiony a velikosti.",
  "marketplace.plugin.digitalocean.prompt.deploy": "Proč selhalo poslední nasazení mé aplikace v App Platform?",
  "marketplace.plugin.digitalocean.prompt.databases": "Které spravované databáze mám a jaký tarif každá používá?",
  "marketplace.plugin.dropbox.tagline": "Soubory a složky",
  "marketplace.plugin.dropbox.description":
    "Dropbox umožňuje agentům vypisovat, vyhledávat, číst a nahrávat soubory a složky a vytvářet odkazy pro sdílení. Každý uživatel se přihlásí ke svému účtu Dropbox v prohlížeči.",
  "marketplace.plugin.dropbox.app":
    "Vyhledávání, čtení, nahrávání a sdílení souborů přes server MCP služby Dropbox s přihlášením v prohlížeči.",
  "marketplace.plugin.dropbox.prompt.find": "Najdi v mém Dropboxu nejnovější verzi zprávy za Q3.",
  "marketplace.plugin.dropbox.prompt.summary": "Shrň soubory PDF v mé složce Smlouvy.",
  "marketplace.plugin.dropbox.prompt.save": "Ulož tento koncept do mé složky Koncepty na Dropboxu.",
  "marketplace.plugin.eden.tagline": "Tvůrčí obsah a příspěvky",
  "marketplace.plugin.eden.description":
    "Eden umožňuje agentům zkoumat příspěvky na sociálních sítích, číst analytiku napříč platformami a připravovat i plánovat příspěvky, které čekají na schválení uživatele. Každý uživatel se přihlásí ke svému účtu Eden v prohlížeči.",
  "marketplace.plugin.eden.app":
    "Průzkum příspěvků, analytika, koncepty a plánování přes server MCP služby Eden s přihlášením v prohlížeči.",
  "marketplace.plugin.eden.prompt.trends": "Které příspěvky v mém oboru měly tento týden nejlepší výsledky?",
  "marketplace.plugin.eden.prompt.analytics": "Jak si moje příspěvky vedly minulý měsíc napříč platformami?",
  "marketplace.plugin.eden.prompt.draft": "Navrhni z tohoto článku tři nápady na příspěvky a ulož je v Edenu.",
  "marketplace.plugin.era.tagline": "Osobní finance",
  "marketplace.plugin.era.description":
    "Era umožňuje agentům číst účty, transakce a přehledy z bankovních účtů, které uživatel připojí k Eře. Každý uživatel se přihlásí ke svému účtu Era v prohlížeči.",
  "marketplace.plugin.era.app": "Účty, transakce a přehledy přes server MCP služby Era s přihlášením v prohlížeči.",
  "marketplace.plugin.era.prompt.spending": "Kolik jsem minulý měsíc utratil v restauracích?",
  "marketplace.plugin.era.prompt.subscriptions": "Za jaká opakovaná předplatná platím?",
  "marketplace.plugin.era.prompt.balances": "Shrň zůstatky na mých účtech.",
  "marketplace.plugin.etoro.tagline": "Portfolio a tržní data",
  "marketplace.plugin.etoro.description":
    "eToro umožňuje agentům číst portfolio, pozice a tržní data uživatele přes eToro Public API a vyhledávat koncové body API. Každý uživatel se přihlásí ke svému účtu eToro v prohlížeči a server může volat i koncové body API, které účet mění, například pokyny.",
  "marketplace.plugin.etoro.app":
    "Portfolio, pozice a koncové body Public API přes server MCP služby eToro s přihlášením v prohlížeči.",
  "marketplace.plugin.etoro.prompt.portfolio": "Shrň moje portfolio na eToro a jeho dnešní pohyb.",
  "marketplace.plugin.etoro.prompt.copied": "Které obchodníky kopíruji a jak se jim daří?",
  "marketplace.plugin.etoro.prompt.routes": "Které koncové body eToro Public API vracejí tržní data?",
  "marketplace.plugin.evernote.tagline": "Poznámky a zápisníky",
  "marketplace.plugin.evernote.description":
    "Evernote umožňuje agentům číst, vyhledávat a vytvářet poznámky. Každý uživatel se přihlásí ke svému účtu Evernote v prohlížeči.",
  "marketplace.plugin.evernote.app":
    "Vyhledávání, čtení a vytváření poznámek přes server MCP služby Evernote s přihlášením v prohlížeči.",
  "marketplace.plugin.evernote.prompt.search": "Najdi moje poznámky v Evernote o rekonstrukci kuchyně.",
  "marketplace.plugin.evernote.prompt.summary": "Shrň poznámky, které jsem uložil minulý týden.",
  "marketplace.plugin.evernote.prompt.create": "Vytvoř poznámku v Evernote s těmito zápisky ze schůzky.",
  "marketplace.plugin.exa.tagline": "Webové vyhledávání pro agenty",
  "marketplace.plugin.exa.description":
    "Exa umožňuje agentům prohledávat web a číst stránky jako čistý text. Nevyžaduje účet ani klíč.",
  "marketplace.plugin.exa.app": "Webové vyhledávání a čtení stránek přes server MCP služby Exa bez přihlášení.",
  "marketplace.plugin.exa.prompt.findPapers": "Najdi nedávné články o hodnocení retrieval-augmented generation.",
  "marketplace.plugin.exa.prompt.companyResearch": "Najdi oficiální dokumentační stránky pro Stripe Billing API.",
  "marketplace.plugin.exa.prompt.readPage": "Přečti tento blogový článek a vypiš jeho hlavní body.",
  "marketplace.plugin.extend.tagline": "Virtuální karty a výdaje",
  "marketplace.plugin.extend.description":
    "Extend umožňuje agentům vyhledávat virtuální karty, karetní transakce a účtenky v přihlášeném účtu Extend. Každý uživatel se přihlásí ke svému účtu Extend v prohlížeči.",
  "marketplace.plugin.extend.app":
    "Vyhledávání virtuálních karet, transakcí a účtenek přes server MCP služby Extend s přihlášením v prohlížeči.",
  "marketplace.plugin.extend.prompt.cardSpend": "Které virtuální karty měly tento měsíc nejvyšší útratu?",
  "marketplace.plugin.extend.prompt.missingReceipts": "Vypiš transakce z minulého týdne, ke kterým chybí účtenka.",
  "marketplace.plugin.extend.prompt.cardSummary": "Shrň limity a zbývající zůstatek mých aktivních virtuálních karet.",
  "marketplace.plugin.fal.tagline": "Generativní mediální modely",
  "marketplace.plugin.fal.description":
    "fal umožňuje agentům vyhledávat modely pro generování obrázků, videí a zvuku a spouštět je pomocí přihlášeného účtu fal. Každý uživatel se přihlásí ke svému účtu fal v prohlížeči.",
  "marketplace.plugin.fal.app":
    "Vyhledávání modelů a generování obrázků, videí a zvuku přes server MCP služby fal s přihlášením v prohlížeči.",
  "marketplace.plugin.fal.prompt.findModel": "Které modely na fal dokážou přeměnit produktovou fotku na krátké video?",
  "marketplace.plugin.fal.prompt.generateImage":
    "Vygeneruj čtvercový obrázek majáku za úsvitu ve stylu ploché ilustrace.",
  "marketplace.plugin.fal.prompt.modelInputs": "Jaké vstupy a možnosti přijímá obrazový model FLUX na fal?",
  "marketplace.plugin.fanvue.tagline": "Přehledy tvůrčího účtu",
  "marketplace.plugin.fanvue.description":
    "Fanvue umožňuje agentům číst výdělky, odběratele, zprávy a příspěvky v přihlášeném tvůrčím účtu Fanvue. Každý uživatel se přihlásí ke svému účtu Fanvue v prohlížeči.",
  "marketplace.plugin.fanvue.app":
    "Přístup k výdělkům, odběratelům, zprávám a příspěvkům přes server MCP služby Fanvue s přihlášením v prohlížeči.",
  "marketplace.plugin.fanvue.prompt.earnings": "Jak si moje výdělky tento měsíc vedly oproti minulému měsíci?",
  "marketplace.plugin.fanvue.prompt.unread": "Které zprávy od odběratelů stále čekají na odpověď?",
  "marketplace.plugin.fanvue.prompt.draftPost": "Navrhni popisek k příspěvku oznamujícímu můj nový týdenní rozvrh.",
  "marketplace.plugin.fastmail.tagline": "Pošta, kalendář a kontakty",
  "marketplace.plugin.fastmail.description":
    "Fastmail umožňuje agentům vyhledávat a číst e-maily, kontrolovat kalendáře a vyhledávat kontakty v přihlášeném účtu Fastmail. Každý uživatel se přihlásí v prohlížeči a zvolí, jaký přístup udělí, včetně odesílání.",
  "marketplace.plugin.fastmail.app":
    "Přístup k poště, kalendáři a kontaktům přes server MCP služby Fastmail s přihlášením v prohlížeči.",
  "marketplace.plugin.fastmail.prompt.inboxSummary": "Shrň dnešní nepřečtené e-maily v mé schránce.",
  "marketplace.plugin.fastmail.prompt.calendar": "Co mám zítra v kalendáři?",
  "marketplace.plugin.fastmail.prompt.draftReply": "Připrav návrh odpovědi na poslední e-mail od mého pronajímatele.",
  "marketplace.plugin.fathom.tagline": "Zápisy a přepisy schůzek",
  "marketplace.plugin.fathom.description":
    "Fathom umožňuje agentům prohledávat zaznamenané schůzky a číst jejich shrnutí, přepisy a akční body v přihlášeném účtu Fathom. Každý uživatel se přihlásí ke svému účtu Fathom v prohlížeči.",
  "marketplace.plugin.fathom.app":
    "Vyhledávání schůzek, shrnutí, přepisy a akční body přes server MCP služby Fathom s přihlášením v prohlížeči.",
  "marketplace.plugin.fathom.prompt.lastCall": "Shrň můj poslední hovor se zákazníkem a vypiš akční body.",
  "marketplace.plugin.fathom.prompt.searchMeetings": "Najdi schůzky z tohoto měsíce, kde se probíraly ceny.",
  "marketplace.plugin.fathom.prompt.followUp":
    "Připrav návrh navazujícího e-mailu ze včerejší schůzky s designovým týmem.",
  "marketplace.plugin.feishu.tagline": "Dokumenty, zprávy a skupiny",
  "marketplace.plugin.feishu.description":
    "Feishu umožňuje agentům číst a upravovat cloudové dokumenty a číst zprávy i skupiny v přihlášeném účtu Feishu. Každý uživatel se přihlásí ke svému účtu Feishu v prohlížeči.",
  "marketplace.plugin.feishu.app":
    "Přístup ke cloudovým dokumentům, zprávám a skupinám přes server MCP služby Feishu s přihlášením v prohlížeči.",
  "marketplace.plugin.feishu.prompt.docSummary": "Shrň dokument ve Feishu o plánu spuštění na Q3.",
  "marketplace.plugin.feishu.prompt.groupCatchup": "O čem dnes jednala projektová skupina?",
  "marketplace.plugin.feishu.prompt.draftDoc": "Připrav dokument ve Feishu s programem příští týmové schůzky.",
  "marketplace.plugin.fellow.tagline": "Zápisy ze schůzek a akce",
  "marketplace.plugin.fellow.description":
    "Fellow umožňuje agentům prohledávat schůzky a číst jejich shrnutí, přepisy a akční body v přihlášeném pracovním prostoru Fellow. Správce pracovního prostoru musí zapnout server MCP a každý uživatel se přihlásí v prohlížeči.",
  "marketplace.plugin.fellow.app":
    "Shrnutí schůzek, přepisy a akční body přes server MCP služby Fellow s přihlášením v prohlížeči.",
  "marketplace.plugin.fellow.prompt.openActions": "Které akční body z mých schůzek tento týden jsou stále otevřené?",
  "marketplace.plugin.fellow.prompt.meetingSummary": "Shrň poslední schůzku k revizi produktu.",
  "marketplace.plugin.fellow.prompt.prep": "Připrav body k rozhovoru pro můj příští 1:1 z našich minulých schůzek.",
  "marketplace.plugin.fireflies.tagline": "Přepisy schůzek a vyhledávání",
  "marketplace.plugin.fireflies.description":
    "Fireflies.ai umožňuje agentům prohledávat přepisy schůzek a číst shrnutí a akční body v přihlášeném účtu Fireflies. Každý uživatel se přihlásí ke svému účtu Fireflies v prohlížeči.",
  "marketplace.plugin.fireflies.app":
    "Vyhledávání v přepisech, shrnutí a akční body přes server MCP služby Fireflies.ai s přihlášením v prohlížeči.",
  "marketplace.plugin.fireflies.prompt.recentMeetings":
    "Vypiš moje schůzky z tohoto týdne s jednořádkovým shrnutím každé z nich.",
  "marketplace.plugin.fireflies.prompt.searchTopic": "Najdi, co zaznělo o datu obnovení v mých hovorech s Acme.",
  "marketplace.plugin.fireflies.prompt.actionItems":
    "Shromáždi akční body, které mi byly přiřazeny na včerejších schůzkách.",
  "marketplace.plugin.floot.tagline": "Tvorba a úprava webových aplikací",
  "marketplace.plugin.floot.description":
    "Floot umožňuje agentům vytvářet, upravovat, spouštět a zveřejňovat aplikace Floot v přihlášeném účtu Floot. Každý uživatel se přihlásí ke svému účtu Floot v prohlížeči.",
  "marketplace.plugin.floot.app":
    "Tvorba, úpravy, spouštění a zveřejňování aplikací přes server MCP služby Floot s přihlášením v prohlížeči.",
  "marketplace.plugin.floot.prompt.newApp": "Vytvoř aplikaci Floot, která sleduje týdenní cíle mého týmu.",
  "marketplace.plugin.floot.prompt.listApps": "Vypiš moje aplikace Floot a kdy byla každá naposledy změněna.",
  "marketplace.plugin.floot.prompt.editApp": "Přidej do mé aplikace pro sledování návyků přepínač tmavého režimu.",
  "marketplace.plugin.folk.tagline": "Vztahové CRM",
  "marketplace.plugin.folk.description":
    "folk umožňuje agentům vyhledávat a aktualizovat lidi, firmy, poznámky a obchody v přihlášeném pracovním prostoru folk. Každý uživatel se přihlásí ke svému účtu folk v prohlížeči.",
  "marketplace.plugin.folk.app":
    "Přístup k lidem, firmám, poznámkám a obchodům přes server MCP služby folk s přihlášením v prohlížeči.",
  "marketplace.plugin.folk.prompt.findContact":
    "Najdi lidi z Acme v mém pracovním prostoru folk a kdy jsem s nimi naposledy mluvil.",
  "marketplace.plugin.folk.prompt.addNote": "Přidej do profilu Jane Doe ve folku poznámku o dnešním úvodním hovoru.",
  "marketplace.plugin.folk.prompt.staleDeals": "Které obchody neměly více než 30 dní žádnou aktivitu?",
  "marketplace.plugin.freee.tagline": "Účetnictví, HR a faktury",
  "marketplace.plugin.freee.description":
    "freee umožňuje agentům číst a aktualizovat účetnictví, faktury, HR a mzdy a sledování času v přihlášeném účtu freee. Každý uživatel se přihlásí ke svému účtu freee v prohlížeči.",
  "marketplace.plugin.freee.app":
    "Přístup k účetnictví, fakturám, HR a sledování času přes server MCP služby freee s přihlášením v prohlížeči.",
  "marketplace.plugin.freee.prompt.monthlyPl": "Shrň příjmy a výdaje tohoto měsíce v účetnictví freee.",
  "marketplace.plugin.freee.prompt.unpaidInvoices": "Vypiš faktury, které jsou po datu splatnosti.",
  "marketplace.plugin.freee.prompt.draftInvoice": "Připrav fakturu za 10 hodin konzultací pro Example Co.",
  "marketplace.plugin.futu.tagline": "Tržní data a portfolio",
  "marketplace.plugin.futu.description":
    "Futu umožňuje agentům číst ceny akcií, tržní data a pozice v portfoliu přihlášeného účtu Futu. Každý uživatel se přihlásí ke svému účtu Futu v prohlížeči.",
  "marketplace.plugin.futu.app":
    "Přístup ke kurzům, tržním datům a portfoliu přes server MCP služby Futu s přihlášením v prohlížeči.",
  "marketplace.plugin.futu.prompt.quote": "Jaký je poslední kurz a denní rozpětí pro Tencent (00700)?",
  "marketplace.plugin.futu.prompt.positions": "Shrň moje aktuální pozice a jejich zisk či ztrátu.",
  "marketplace.plugin.futu.prompt.watchlist": "Porovnej 30denní výkonnost akcií v mém sledovaném seznamu.",
  "marketplace.plugin.gitbook.tagline": "Dokumentační prostory",
  "marketplace.plugin.gitbook.description":
    "GitBook umožňuje agentům prohledávat a číst stránky v dokumentačních prostorech přihlášené organizace GitBook. Každý uživatel se přihlásí ke svému účtu GitBook v prohlížeči.",
  "marketplace.plugin.gitbook.app":
    "Vyhledávání v dokumentaci a přístup ke stránkám přes server MCP služby GitBook s přihlášením v prohlížeči.",
  "marketplace.plugin.gitbook.prompt.searchDocs": "Vyhledej v naší dokumentaci GitBook, jak se obměňují klíče API.",
  "marketplace.plugin.gitbook.prompt.outdated": "Které stránky v prostoru reference API zmiňují staré koncové body v1?",
  "marketplace.plugin.gitbook.prompt.draftPage":
    "Připrav úvodní stránku Začínáme z existující dokumentace k instalaci.",
  "marketplace.plugin.godaddy.tagline": "Vyhledávání doménových jmen",
  "marketplace.plugin.godaddy.description":
    "GoDaddy umožňuje agentům ověřovat dostupnost doménových jmen a navrhovat názvy podle klíčových slov nebo popisu podnikání. Nevyžaduje účet ani klíč. Tato aplikace neumí otevřít vaše vlastní domény, schránky ani obchody na GoDaddy: GoDaddy povoluje přihlášení jen vybraným aplikacím a OpenBot mezi nimi zatím není.",
  "marketplace.plugin.godaddy.app":
    "Kontrola dostupnosti domén a návrhy názvů bez přihlášení. Neumí otevřít váš vlastní účet GoDaddy.",
  "marketplace.plugin.godaddy.prompt.availability":
    "Je doména northwind-bakery.com volná? Zkontroluj i varianty .com, .co a .shop.",
  "marketplace.plugin.godaddy.prompt.suggest": "Navrhni deset krátkých doménových jmen pro mobilní psí salon.",
  "marketplace.plugin.godaddy.prompt.compare":
    "Kterých z těchto pěti jmen je stále volných: brightdesk, deskly, workbay, tasknest, plannr?",
  "marketplace.plugin.gojiberry.tagline": "B2B nákupní signály",
  "marketplace.plugin.gojiberry.description":
    "Gojiberry umožňuje agentům číst B2B nákupní signály, obohacená data o leadech a výsledky kampaní v přihlášeném účtu Gojiberry. Každý uživatel se přihlásí ke svému účtu Gojiberry v prohlížeči.",
  "marketplace.plugin.gojiberry.app":
    "Přístup k nákupním signálům, obohacování a kampaním přes server MCP služby Gojiberry s přihlášením v prohlížeči.",
  "marketplace.plugin.gojiberry.prompt.newLeads": "Které leady tento týden projevily nákupní signály?",
  "marketplace.plugin.gojiberry.prompt.leadProfile": "Shrň, co Gojiberry ví o leadech z Acme.",
  "marketplace.plugin.gojiberry.prompt.campaignResults": "Jak si moje aktivní kampaně vedou v odpovědích?",
  "marketplace.plugin.grafana.tagline": "Přehledy, metriky a protokoly",
  "marketplace.plugin.grafana.description":
    "Grafana Cloud umožňuje agentům prohledávat přehledy, dotazovat metriky a protokoly a číst výstrahy a incidenty v přihlášeném stacku Grafana Cloud. Uživatel potřebuje roli Cloud MCP User a přihlásí se v prohlížeči.",
  "marketplace.plugin.grafana.app":
    "Přístup k přehledům, metrikám, protokolům a výstrahám přes server MCP služby Grafana Labs s přihlášením v prohlížeči.",
  "marketplace.plugin.grafana.prompt.firingAlerts": "Které výstrahy jsou právě aktivní a od kdy?",
  "marketplace.plugin.grafana.prompt.errorLogs": "Ukaž chybové protokoly služby checkout za poslední hodinu.",
  "marketplace.plugin.grafana.prompt.findDashboard": "Najdi přehled latence API a shrň posledních 24 hodin.",
  "marketplace.plugin.granola.tagline": "Vyhledávání v zápisech ze schůzek",
  "marketplace.plugin.granola.description":
    "Granola umožňuje agentům prohledávat a číst zápisy a přepisy schůzek v přihlášeném účtu Granola. Každý uživatel se přihlásí ke svému účtu Granola v prohlížeči.",
  "marketplace.plugin.granola.app":
    "Vyhledávání v zápisech a přepisech schůzek přes server MCP služby Granola s přihlášením v prohlížeči.",
  "marketplace.plugin.granola.prompt.weekRecap": "Shrň moje schůzky z tohoto týdne a rozhodnutí, která jsme udělali.",
  "marketplace.plugin.granola.prompt.findNote": "Najdi moje poznámky z hovoru, kde jsme probírali náborový plán.",
  "marketplace.plugin.granola.prompt.followUp": "Připrav návrh navazujícího e-mailu z poznámek z mé poslední schůzky.",
  "marketplace.plugin.greenhouse.tagline": "Nábor a kandidáti",
  "marketplace.plugin.greenhouse.description":
    "Greenhouse umožňuje agentům číst pozice, kandidáty, přihlášky a hodnocení pohovorů v přihlášeném účtu Greenhouse. Každý uživatel se přihlásí ke svému účtu Greenhouse v prohlížeči.",
  "marketplace.plugin.greenhouse.app":
    "Přístup k pozicím, kandidátům, přihláškám a hodnocením přes server MCP služby Greenhouse s přihlášením v prohlížeči.",
  "marketplace.plugin.greenhouse.prompt.openJobs": "Vypiš moje otevřené pozice a kolik aktivních kandidátů každá má.",
  "marketplace.plugin.greenhouse.prompt.candidateSummary":
    "Shrň hodnocení pohovorů u posledního kandidáta na pozici backend vývojáře.",
  "marketplace.plugin.greenhouse.prompt.stuck": "Které přihlášky zůstaly ve stejné fázi déle než dva týdny?",
  "marketplace.plugin.guru.tagline": "Vyhledávání firemních znalostí",
  "marketplace.plugin.guru.description":
    "Guru umožňuje agentům vyhledávat ověřené firemní znalosti, odpovídat na jejich základě na dotazy a připravovat nové karty v přihlášeném pracovním prostoru Guru. Každý uživatel se přihlásí ke svému účtu Guru v prohlížeči.",
  "marketplace.plugin.guru.app":
    "Vyhledávání znalostí, odpovědi a návrhy karet přes server MCP služby Guru s přihlášením v prohlížeči.",
  "marketplace.plugin.guru.prompt.policy": "Jaká jsou podle Guru naše pravidla pro cestovní výdaje?",
  "marketplace.plugin.guru.prompt.onboarding":
    "Najdi karty v Guru, které by si měl nový agent podpory přečíst jako první.",
  "marketplace.plugin.guru.prompt.draftCard": "Připrav kartu v Guru vysvětlující, jak zákazníkovi obnovit heslo.",
  "marketplace.plugin.harmonic.tagline": "Data o firmách a investorech",
  "marketplace.plugin.harmonic.description":
    "Harmonic umožňuje agentům vyhledávat firmy, lidi a investory a číst jejich data o financování a počtu zaměstnanců pomocí přihlášeného účtu Harmonic. Každý uživatel se přihlásí ke svému účtu Harmonic v prohlížeči.",
  "marketplace.plugin.harmonic.app":
    "Vyhledávání firem, lidí a investorů přes server MCP služby Harmonic s přihlášením v prohlížeči.",
  "marketplace.plugin.harmonic.prompt.findStartups":
    "Najdi klimatické startupy v Evropě ve fázi seed, které za posledních šest měsíců získaly investici.",
  "marketplace.plugin.harmonic.prompt.companyProfile":
    "Shrň historii financování a růst počtu zaměstnanců společnosti Acme Robotics.",
  "marketplace.plugin.harmonic.prompt.founders": "Kdo jsou zakladatelé Acme Robotics a kde pracovali dříve?",
  "marketplace.plugin.helium10.tagline": "Výzkum pro prodejce na Amazonu",
  "marketplace.plugin.helium10.description":
    "Helium 10 umožňuje agentům zkoumat produkty a klíčová slova na Amazonu a číst data prodejců pomocí přihlášeného účtu Helium 10. Každý uživatel se přihlásí ke svému účtu Helium 10 v prohlížeči.",
  "marketplace.plugin.helium10.app":
    "Přístup k datům o produktech, klíčových slovech a prodejcích přes server MCP služby Helium 10 s přihlášením v prohlížeči.",
  "marketplace.plugin.helium10.prompt.keywords":
    "Najdi vysoce hledaná klíčová slova pro nerezovou láhev na vodu na americkém Amazonu.",
  "marketplace.plugin.helium10.prompt.productResearch":
    "Porovnej prvních 10 nabídek podložek na jógu podle prodejů a recenzí.",
  "marketplace.plugin.helium10.prompt.listingDraft": "Navrhni název produktu a pět odrážek pro moje bambusové prkénko.",
  "marketplace.plugin.helpscout.tagline": "Konverzace podpory a sestavy",
  "marketplace.plugin.helpscout.description":
    "Help Scout umožňuje agentům prohledávat konverzace podpory, stahovat sestavy a prohledávat články Docs v přihlášeném účtu Help Scout. Přístup je jen pro čtení a každý uživatel se přihlásí v prohlížeči.",
  "marketplace.plugin.helpscout.app":
    "Vyhledávání konverzací, sestavy a vyhledávání v Docs přes server MCP služby Help Scout s přihlášením v prohlížeči.",
  "marketplace.plugin.helpscout.prompt.topIssues": "Jaké byly tento týden nejčastější problémy zákazníků?",
  "marketplace.plugin.helpscout.prompt.report": "Stáhni sestavu doby odezvy za minulý měsíc.",
  "marketplace.plugin.helpscout.prompt.findConversation":
    "Najdi konverzace, ve kterých zákazníci žádali o vrácení peněz za roční tarify.",
  "marketplace.plugin.hevy.tagline": "Tréninkový deník",
  "marketplace.plugin.hevy.description":
    "Hevy umožňuje agentům číst vaše tréninky, rutiny, historii cviků a tělesná měření. Agenti mohou také zapisovat nebo upravovat tréninky, rutiny a měření a přidávat vlastní cviky i složky rutin. Komunitní server MCP běží v počítači, na kterém běží OpenBot, s klíčem API vašeho účtu Hevy. Klíč API vyžaduje Hevy Pro. Agenti nemohou v Hevy mazat data.",
  "marketplace.plugin.hevy.app":
    "Tréninky, rutiny, historie cviků a tělesná měření přes místní server MCP s vaším klíčem API služby Hevy.",
  "marketplace.plugin.hevy.prompt.week": "Shrň moje tréninky za poslední týden.",
  "marketplace.plugin.hevy.prompt.progress": "Jak se za poslední tři měsíce změnil můj bench press?",
  "marketplace.plugin.hevy.prompt.routine": "Vytvoř v Hevy třídenní rutinu push, pull a nohy.",
  "marketplace.plugin.hex.tagline": "Datové projekty a analýzy",
  "marketplace.plugin.hex.description":
    "Hex umožňuje agentům vyhledávat projekty, číst jejich výsledky a klást otázky nad daty v přihlášeném pracovním prostoru Hex. Vyžaduje tarif Team nebo Enterprise a každý uživatel se přihlásí v prohlížeči.",
  "marketplace.plugin.hex.app":
    "Vyhledávání projektů, výsledky a dotazy nad daty přes server MCP služby Hex s přihlášením v prohlížeči.",
  "marketplace.plugin.hex.prompt.findProject": "Najdi projekt v Hexu, který sleduje týdně aktivní uživatele.",
  "marketplace.plugin.hex.prompt.question": "Jak se minulé čtvrtletí změnily tržby podle regionů?",
  "marketplace.plugin.hex.prompt.explain":
    "Vysvětli, co počítá projekt analýzy odchodu zákazníků a které tabulky používá.",
  "marketplace.plugin.highlevel.tagline": "CRM a marketingový pracovní prostor",
  "marketplace.plugin.highlevel.description":
    "HighLevel umožňuje agentům číst a aktualizovat kontakty, konverzace, příležitosti a kalendáře v jednom podúčtu HighLevel. Každý uživatel se připojuje pomocí tokenu Private Integration a ID lokality svého podúčtu.",
  "marketplace.plugin.highlevel.app":
    "Přístup ke kontaktům, konverzacím, příležitostem a kalendáři přes server MCP služby HighLevel s tokenem Private Integration.",
  "marketplace.plugin.highlevel.prompt.newLeads": "Vypiš kontakty, které byly přidány tento týden.",
  "marketplace.plugin.highlevel.prompt.pipeline": "Shrň příležitosti v mé obchodní pipeline podle fáze.",
  "marketplace.plugin.highlevel.prompt.appointments": "Jaké schůzky mám zítra v kalendáři?",
  "marketplace.plugin.hospitable.tagline": "Správa krátkodobých pronájmů",
  "marketplace.plugin.hospitable.description":
    "Hospitable umožňuje agentům číst nemovitosti, rezervace, kalendáře a transakce a připravovat návrhy odpovědí na zprávy hostů v přihlášeném hostitelském účtu. Každý uživatel se přihlásí ke svému účtu Hospitable v prohlížeči.",
  "marketplace.plugin.hospitable.app":
    "Nemovitosti, rezervace, kalendáře a zprávy hostů přes server MCP služby Hospitable s přihlášením v prohlížeči.",
  "marketplace.plugin.hospitable.prompt.checkIns": "Kteří hosté se tento týden ubytovávají a ve kterých nemovitostech?",
  "marketplace.plugin.hospitable.prompt.guestInbox": "Shrň zprávy od hostů, které stále čekají na odpověď.",
  "marketplace.plugin.hospitable.prompt.draftReply":
    "Připrav návrh odpovědi na poslední dotaz hosta ohledně parkování.",
  "marketplace.plugin.hostinger.tagline": "Hosting, domény a DNS",
  "marketplace.plugin.hostinger.description":
    "Hostinger umožňuje agentům číst a spravovat weby, domény, záznamy DNS a instance VPS v přihlášeném účtu Hostinger. Každý uživatel se přihlásí ke svému účtu Hostinger v prohlížeči.",
  "marketplace.plugin.hostinger.app":
    "Správa hostingu, domén, DNS a VPS přes server MCP služby Hostinger s přihlášením v prohlížeči.",
  "marketplace.plugin.hostinger.prompt.domains":
    "Vypiš moje domény a ukaž, kterým během příštích 60 dní vyprší platnost.",
  "marketplace.plugin.hostinger.prompt.dns": "Ukaž záznamy DNS pro mou hlavní doménu.",
  "marketplace.plugin.hostinger.prompt.vps": "Jaký je stav a tarif každé z mých instancí VPS?",
  "marketplace.plugin.hubspot.tagline": "Záznamy CRM, obchody a poznámky",
  "marketplace.plugin.hubspot.description":
    "HubSpot umožňuje agentům vyhledávat a číst kontakty, firmy, obchody a tikety a vytvářet či aktualizovat záznamy, vazby, poznámky a úkoly. Vlastní místní server HubSpotu běží se servisním klíčem z vašeho účtu HubSpot. Rozsahy klíče určují, co agenti mohou číst a měnit. Server nemá žádné nástroje pro mazání.",
  "marketplace.plugin.hubspot.app":
    "Vyhledávání v CRM, aktualizace záznamů a vazeb, poznámky a úkoly přes místní server MCP služby HubSpot se servisním klíčem.",
  "marketplace.plugin.hubspot.prompt.deals": "Shrň moje otevřené obchody podle fáze a částky.",
  "marketplace.plugin.hubspot.prompt.contact": "Co víme o kontaktech v této firmě?",
  "marketplace.plugin.hubspot.prompt.note": "Přidej k tomuto kontaktu v HubSpotu poznámku o dnešním hovoru.",
  "marketplace.plugin.ibkr.tagline": "Data makléřského účtu",
  "marketplace.plugin.ibkr.description":
    "IBKR umožňuje agentům číst pozice, zůstatky, pokyny a tržní data přihlášeného účtu Interactive Brokers. Každý uživatel se přihlásí ke svému účtu Interactive Brokers v prohlížeči.",
  "marketplace.plugin.ibkr.app":
    "Pozice, zůstatky, pokyny a tržní data přes server MCP služby Interactive Brokers s přihlášením v prohlížeči.",
  "marketplace.plugin.ibkr.prompt.positions": "Shrň moje aktuální pozice a jejich nerealizovaný zisk a ztrátu.",
  "marketplace.plugin.ibkr.prompt.balances": "Jaký je můj hotovostní zůstatek a kupní síla?",
  "marketplace.plugin.ibkr.prompt.quote": "Ukaž poslední kurz a denní rozpětí pro AAPL.",
  "marketplace.plugin.ifttt.tagline": "Propojení aplikací a zařízení",
  "marketplace.plugin.ifttt.description":
    "IFTTT umožňuje agentům spouštět akce ve službách a zařízeních připojených k přihlášenému účtu IFTTT, například poslat zprávu na Slack nebo rozsvítit chytrá světla, a vytvářet applety. Každý uživatel se přihlásí ke svému účtu IFTTT v prohlížeči.",
  "marketplace.plugin.ifttt.app":
    "Akce v připojených službách a tvorba appletů přes server MCP služby IFTTT s přihlášením v prohlížeči.",
  "marketplace.plugin.ifttt.prompt.services": "Které z mých připojených služeb můžeš používat přes IFTTT?",
  "marketplace.plugin.ifttt.prompt.ideas":
    "Navrhni applety, které ukládají nové přílohy e-mailů do cloudového úložiště.",
  "marketplace.plugin.ifttt.prompt.draftApplet": "Nastav applet, který při západu slunce rozsvítí světlo na verandě.",
  "marketplace.plugin.incidentio.tagline": "Incidenty a pohotovost",
  "marketplace.plugin.incidentio.description":
    "incident.io umožňuje agentům číst incidenty, výstrahy, rozpisy pohotovostí a položky katalogu a aktualizovat incidenty v přihlášené organizaci. Správce musí v Nastavení zapnout server MCP a každý uživatel se přihlásí v prohlížeči.",
  "marketplace.plugin.incidentio.app":
    "Incidenty, výstrahy, rozpisy pohotovostí a katalog přes server MCP služby incident.io s přihlášením v prohlížeči.",
  "marketplace.plugin.incidentio.prompt.openIncidents": "Vypiš otevřené incidenty a jejich závažnost.",
  "marketplace.plugin.incidentio.prompt.onCall": "Kdo má právě teď pohotovost za platformový tým?",
  "marketplace.plugin.incidentio.prompt.incidentSummary":
    "Připrav shrnutí včerejšího databázového incidentu pro postmortem.",
  "marketplace.plugin.instantly.tagline": "Kampaně studených e-mailů",
  "marketplace.plugin.instantly.description":
    "Instantly umožňuje agentům číst kampaně, leady a analytiku a připravovat koncepty kampaní a seznamů leadů v přihlášeném pracovním prostoru. Každý uživatel se přihlásí ke svému účtu Instantly v prohlížeči.",
  "marketplace.plugin.instantly.app":
    "Kampaně, leady a analytika přes server MCP služby Instantly s přihlášením v prohlížeči.",
  "marketplace.plugin.instantly.prompt.campaignStats": "Porovnej míru otevření a odpovědí mých aktivních kampaní.",
  "marketplace.plugin.instantly.prompt.leads": "Které leady tento týden odpověděly a na jakou kampaň?",
  "marketplace.plugin.instantly.prompt.draftSequence":
    "Připrav tříkrokovou navazující sekvenci pro nový seznam SaaS leadů, ale nespouštěj ji.",
  "marketplace.plugin.intercom.tagline": "Konverzace zákaznické podpory",
  "marketplace.plugin.intercom.description":
    "Intercom umožňuje agentům vyhledávat a číst konverzace, tikety a kontakty v přihlášeném pracovním prostoru. Každý uživatel se přihlásí ke svému účtu Intercom v prohlížeči; tato adresa je pro pracovní prostory hostované v USA.",
  "marketplace.plugin.intercom.app":
    "Vyhledávání konverzací, tiketů a kontaktů přes server MCP služby Intercom s přihlášením v prohlížeči.",
  "marketplace.plugin.intercom.prompt.openConversations": "Shrň otevřené konverzace za posledních 24 hodin.",
  "marketplace.plugin.intercom.prompt.customer": "Ukaž nedávné konverzace a tikety pro tento zákaznický e-mail.",
  "marketplace.plugin.intercom.prompt.themes": "Jaká jsou nejčastější témata v konverzacích podpory z tohoto týdne?",
  "marketplace.plugin.invideo.tagline": "Generování videí pomocí AI",
  "marketplace.plugin.invideo.description":
    "invideo umožňuje agentům generovat videa ze scénáře nebo zadání v přihlášeném účtu invideo. Každý uživatel se přihlásí ke svému účtu invideo v prohlížeči.",
  "marketplace.plugin.invideo.app":
    "Generování videí ze scénářů a zadání přes server MCP služby invideo s přihlášením v prohlížeči.",
  "marketplace.plugin.invideo.prompt.explainer":
    "Vytvoř 60sekundové vysvětlující video o tom, jak naše aplikace synchronizuje soubory.",
  "marketplace.plugin.invideo.prompt.script": "Přeměň tento blogový příspěvek v krátké video s komentářem.",
  "marketplace.plugin.invideo.prompt.social": "Vytvoř 30sekundové vertikální video oznamující náš jarní výprodej.",
  "marketplace.plugin.jobtread.tagline": "Řízení stavebních zakázek",
  "marketplace.plugin.jobtread.description":
    "JobTread umožňuje agentům číst a aktualizovat zakázky, rozpočty, denní záznamy, úkoly a dokumenty v přihlášené organizaci JobTread. Každý uživatel se přihlásí ke svému účtu JobTread v prohlížeči.",
  "marketplace.plugin.jobtread.app":
    "Zakázky, rozpočty, denní záznamy a úkoly přes server MCP služby JobTread s přihlášením v prohlížeči.",
  "marketplace.plugin.jobtread.prompt.activeJobs": "Vypiš moje aktivní zakázky a jejich aktuální stav.",
  "marketplace.plugin.jobtread.prompt.budget": "Porovnej rozpočet a skutečné náklady u rekonstrukce kuchyně Smith.",
  "marketplace.plugin.jobtread.prompt.dailyLog":
    "Připrav dnešní stavební deník pro zakázku Main Street z těchto poznámek.",
  "marketplace.plugin.kajabi.tagline": "Kurzy a tvůrčí podnikání",
  "marketplace.plugin.kajabi.description":
    "Kajabi umožňuje agentům číst a spravovat produkty, kurzy, kontakty a nabídky na přihlášeném webu Kajabi. Nemůže přijímat platby ani rozesílat hromadné e-maily.",
  "marketplace.plugin.kajabi.app":
    "Produkty, kurzy, kontakty a nabídky přes server MCP služby Kajabi s přihlášením v prohlížeči.",
  "marketplace.plugin.kajabi.prompt.products": "Vypiš moje produkty a kurzy a kolik členů každý z nich má.",
  "marketplace.plugin.kajabi.prompt.contacts": "Které kontakty se přidaly za posledních 30 dní?",
  "marketplace.plugin.kajabi.prompt.courseOutline": "Navrhni osnovu nového modulu kurzu o cenotvorbě.",
  "marketplace.plugin.kensho.tagline": "Finanční data S&P Global",
  "marketplace.plugin.kensho.description":
    "Kensho umožňuje agentům číst firemní finanční výkazy S&P Global, přepisy výsledkových hovorů a tržní data přes rozhraní Kensho LLM-ready API. Vyžaduje předplatné S&P Global nebo Kensho a každý uživatel se přihlásí v prohlížeči.",
  "marketplace.plugin.kensho.app":
    "Firemní finance, přepisy a tržní data přes server MCP služby Kensho s přihlášením v prohlížeči.",
  "marketplace.plugin.kensho.prompt.financials":
    "Ukaž tržby a provozní marži společnosti Microsoft za posledních pět let.",
  "marketplace.plugin.kensho.prompt.transcript": "Shrň poslední výsledkový hovor společnosti Nvidia.",
  "marketplace.plugin.kensho.prompt.compare": "Porovnej čistý dluh tří největších amerických aerolinek.",
  "marketplace.plugin.kit.tagline": "E-mailové newslettery pro tvůrce",
  "marketplace.plugin.kit.description":
    "Kit umožňuje agentům číst odběratele, štítky, segmenty, sekvence a rozesílky, spravovat odběratele a připravovat návrhy rozesílek v přihlášeném účtu Kit. Nikdy rozesílku neodešle a vyžaduje placený tarif Kit.",
  "marketplace.plugin.kit.app":
    "Odběratelé, štítky, sekvence a koncepty rozesílek přes server MCP služby Kit s přihlášením v prohlížeči.",
  "marketplace.plugin.kit.prompt.growth": "Kolik odběratelů jsem tento měsíc získal a z jakých formulářů?",
  "marketplace.plugin.kit.prompt.broadcastStats": "Porovnej míru otevření a prokliků mých posledních pěti rozesílek.",
  "marketplace.plugin.kit.prompt.draftBroadcast": "Připrav návrh rozesílky oznamující můj nový workshop.",
  "marketplace.plugin.klaviyo.tagline": "E-mailový a SMS marketing",
  "marketplace.plugin.klaviyo.description":
    "Klaviyo umožňuje agentům číst kampaně, toky, seznamy, segmenty, profily a sestavy výkonu a připravovat návrhy kampaní v přihlášeném účtu Klaviyo. Každý uživatel se přihlásí v prohlížeči s rolí Owner, Admin nebo Manager.",
  "marketplace.plugin.klaviyo.app":
    "Kampaně, toky, segmenty a sestavy přes server MCP služby Klaviyo s přihlášením v prohlížeči.",
  "marketplace.plugin.klaviyo.prompt.campaignReport": "Které e-mailové kampaně měly minulý měsíc nejvyšší tržby?",
  "marketplace.plugin.klaviyo.prompt.flows": "Shrň výkonnost mých uvítacích toků a toků opuštěného košíku.",
  "marketplace.plugin.klaviyo.prompt.draftCampaign":
    "Připrav návrh e-mailové kampaně pro novou letní kolekci, ale neplánuj ji.",
  "marketplace.plugin.knowify.tagline": "Správa zakázek pro dodavatele",
  "marketplace.plugin.knowify.description":
    "Knowify umožňuje agentům číst zakázky, klienty, rozpočty, faktury a časové záznamy v přihlášeném účtu Knowify. Každý uživatel se přihlásí ke svému účtu Knowify v prohlížeči.",
  "marketplace.plugin.knowify.app":
    "Zakázky, klienti, rozpočty a faktury přes server MCP služby Knowify s přihlášením v prohlížeči.",
  "marketplace.plugin.knowify.prompt.activeJobs":
    "Vypiš moje aktivní zakázky a kolik z každého rozpočtu už bylo vyčerpáno.",
  "marketplace.plugin.knowify.prompt.unpaid": "Které faktury jsou po splatnosti a pro které klienty?",
  "marketplace.plugin.knowify.prompt.estimate": "Připrav cenovou nabídku na rekonstrukci koupelny z těchto poznámek.",
  "marketplace.plugin.krisp.tagline": "Zápisy a přepisy schůzek",
  "marketplace.plugin.krisp.description":
    "Krisp umožňuje agentům vyhledávat a číst přepisy schůzek, shrnutí, akční body a nadcházející schůzky v přihlášeném účtu Krisp. Každý uživatel se přihlásí ke svému účtu Krisp v prohlížeči.",
  "marketplace.plugin.krisp.app":
    "Přepisy schůzek, shrnutí a akční body přes server MCP služby Krisp s přihlášením v prohlížeči.",
  "marketplace.plugin.krisp.prompt.actionItems": "Vypiš akční body z mých schůzek za tento týden.",
  "marketplace.plugin.krisp.prompt.meetingSummary": "Shrň včerejší hovor s designovým týmem.",
  "marketplace.plugin.krisp.prompt.upcoming": "Jaké schůzky mám zítra a co jsme s každou skupinou probírali naposledy?",
  "marketplace.plugin.lark.tagline": "Dokumenty a týmová komunikace",
  "marketplace.plugin.lark.description":
    "Lark umožňuje agentům vyhledávat, číst, vytvářet a komentovat dokumenty, číst skupinové chaty a zprávy a vyhledávat uživatele v přihlášeném pracovním prostoru Lark. Každý uživatel se přihlásí ke svému účtu Lark v prohlížeči.",
  "marketplace.plugin.lark.app":
    "Dokumenty, skupinové chaty a vyhledávání uživatelů přes server MCP služby Lark s přihlášením v prohlížeči.",
  "marketplace.plugin.lark.prompt.findDoc": "Najdi nejnovější dokument produktové roadmapy a shrň ho.",
  "marketplace.plugin.lark.prompt.chatSummary": "Shrň dnešní zprávy v projektovém skupinovém chatu.",
  "marketplace.plugin.lark.prompt.draftDoc": "Vytvoř dokument se zápisem ze schůzky z těchto odrážek.",
  "marketplace.plugin.launchdarkly.tagline": "Příznaky funkcí a experimenty",
  "marketplace.plugin.launchdarkly.description":
    "LaunchDarkly umožňuje agentům číst, vytvářet a upravovat příznaky funkcí, segmenty a konfigurace AI v přihlášeném účtu LaunchDarkly. Každý uživatel se přihlásí v prohlížeči; instance EU a Federal nejsou podporovány.",
  "marketplace.plugin.launchdarkly.app":
    "Příznaky funkcí, segmenty a konfigurace AI přes server MCP služby LaunchDarkly s přihlášením v prohlížeči.",
  "marketplace.plugin.launchdarkly.prompt.staleFlags":
    "Které příznaky funkcí se nezměnily 90 dní a je bezpečné je uklidit?",
  "marketplace.plugin.launchdarkly.prompt.flagStatus": "Ukaž pravidla cílení příznaku new-checkout v produkci.",
  "marketplace.plugin.launchdarkly.prompt.newFlag":
    "Vytvoř logický příznak pro postupné zavedení tmavého režimu, vypnutý ve všech prostředích.",
  "marketplace.plugin.lemlist.tagline": "Kampaně obchodního oslovení",
  "marketplace.plugin.lemlist.description":
    "lemlist umožňuje agentům číst kampaně, leady a statistiky kampaní a připravovat sekvence i seznamy leadů v přihlášeném týmu. Každý uživatel se přihlásí ke svému účtu lemlist v prohlížeči.",
  "marketplace.plugin.lemlist.app":
    "Kampaně, leady a statistiky přes server MCP služby lemlist s přihlášením v prohlížeči.",
  "marketplace.plugin.lemlist.prompt.campaignStats": "Porovnej míru odpovědí mých aktivních kampaní.",
  "marketplace.plugin.lemlist.prompt.interested": "Které leady byly tento týden označeny jako se zájmem?",
  "marketplace.plugin.lemlist.prompt.draftSequence":
    "Připrav čtyřkrokovou sekvenci pro zakladatele agentur, ale nespouštěj ji.",
  "marketplace.plugin.littlebird.tagline": "Osobní pracovní paměť",
  "marketplace.plugin.littlebird.description":
    "Littlebird umožňuje agentům prohledávat paměť přihlášeného uživatele v Littlebird obsahující schůzky, rozhodnutí a minulou práci. Vyžaduje tarif Littlebird Power nebo vyšší a každý uživatel se přihlásí v prohlížeči.",
  "marketplace.plugin.littlebird.app":
    "Vyhledávání schůzek, rozhodnutí a minulé práce přes server MCP služby Littlebird s přihlášením v prohlížeči.",
  "marketplace.plugin.littlebird.prompt.decisions": "Co jsme minulý týden rozhodli ohledně změny cen?",
  "marketplace.plugin.littlebird.prompt.recap": "Shrň, na čem jsem včera pracoval.",
  "marketplace.plugin.littlebird.prompt.context": "Najdi, co jsem s Annou probíral ohledně plánu spuštění.",
  "marketplace.plugin.localmcp.tagline": "Aplikace ve vašem počítači",
  "marketplace.plugin.localmcp.description":
    "LMCP umožňuje agentům používat poštu, kalendář, soubory a další aplikace ve vlastním Macu nebo počítači s Windows uživatele přes přenos LMCP. Uživatel musí nainstalovat aplikaci LMCP, zapnout Cloud Data Forwarding a pak se přihlásit v prohlížeči.",
  "marketplace.plugin.localmcp.app":
    "Pošta, kalendář a soubory v počítači uživatele přes server MCP služby Colibird s přihlášením v prohlížeči.",
  "marketplace.plugin.localmcp.prompt.calendar": "Co mám zítra v kalendáři?",
  "marketplace.plugin.localmcp.prompt.unreadMail": "Shrň moje dnešní nepřečtené e-maily.",
  "marketplace.plugin.localmcp.prompt.draftMail":
    "Připrav návrh odpovědi na poslední e-mail od mého manažera, ale neodesílej ho.",
  "marketplace.plugin.longbridge.tagline": "Makléřské a tržní data",
  "marketplace.plugin.longbridge.description":
    "Longbridge umožňuje agentům číst kurzy, tržní data, pozice a zůstatky účtu pro přihlášený účet Longbridge. Každý uživatel se přihlásí ke svému účtu Longbridge v prohlížeči.",
  "marketplace.plugin.longbridge.app":
    "Kurzy, tržní data, pozice a zůstatky přes server MCP služby Longbridge s přihlášením v prohlížeči.",
  "marketplace.plugin.longbridge.prompt.positions": "Shrň moje pozice a jejich dnešní zisk a ztrátu.",
  "marketplace.plugin.longbridge.prompt.quote": "Ukaž poslední kurz a objem obchodů pro TSLA.",
  "marketplace.plugin.longbridge.prompt.watch": "Porovnej změnu ceny za tento měsíc u AAPL, MSFT a NVDA.",
  "marketplace.plugin.lovable.tagline": "Tvorba aplikací ze zadání",
  "marketplace.plugin.lovable.description":
    "Lovable umožňuje agentům vytvářet projekty, odesílat požadavky na sestavení, číst analytiku projektů a zveřejňovat projekty v přihlášeném pracovním prostoru Lovable. Každý uživatel se přihlásí ke svému účtu Lovable v prohlížeči.",
  "marketplace.plugin.lovable.app":
    "Tvorba projektů, požadavky na sestavení a analytika přes server MCP služby Lovable s přihlášením v prohlížeči.",
  "marketplace.plugin.lovable.prompt.projects": "Vypiš moje projekty v Lovable a kdy byl každý naposledy změněn.",
  "marketplace.plugin.lovable.prompt.newApp":
    "Založ nový projekt jednoduchého sledovače návyků s přihlašovací stránkou.",
  "marketplace.plugin.lovable.prompt.change": "Přidej do mého projektu vstupní stránky sekci ceníku se třemi tarify.",
  "marketplace.plugin.lusha.tagline": "B2B data o kontaktech a firmách",
  "marketplace.plugin.lusha.description":
    "Lusha umožňuje agentům vyhledávat a obohacovat kontakty a firmy pomocí B2B dat z přihlášeného účtu Lusha. Obohacování spotřebovává kredity Lusha tohoto účtu.",
  "marketplace.plugin.lusha.app":
    "Vyhledávání a obohacování kontaktů a firem přes server MCP služby Lusha s přihlášením v prohlížeči.",
  "marketplace.plugin.lusha.prompt.company": "Zjisti velikost, odvětví a sídlo firmy Acme Robotics.",
  "marketplace.plugin.lusha.prompt.prospects":
    "Najdi vedoucí marketingu v softwarových firmách v Berlíně s 50 až 200 zaměstnanci.",
  "marketplace.plugin.lusha.prompt.enrich": "Obohať tento seznam pěti kontaktů o pracovní pozice a firmy.",
  "marketplace.plugin.magicpatterns.tagline": "AI prototypy uživatelských rozhraní",
  "marketplace.plugin.magicpatterns.description":
    "Magic Patterns umožňuje agentům vytvářet a číst návrhy UI a prototypy v přihlášeném účtu Magic Patterns. Každý uživatel se přihlásí ke svému účtu Magic Patterns v prohlížeči.",
  "marketplace.plugin.magicpatterns.app":
    "Generování návrhů UI a prototypů přes server MCP služby Magic Patterns s přihlášením v prohlížeči.",
  "marketplace.plugin.magicpatterns.prompt.dashboard": "Navrhni stránku nastavení pro aplikaci na správu projektů.",
  "marketplace.plugin.magicpatterns.prompt.iterate": "Zjednoduš návrh zaškolení a použij méně kroků.",
  "marketplace.plugin.magicpatterns.prompt.code":
    "Získej kód mého posledního návrhu, abych ho mohl přidat do aplikace.",
  "marketplace.plugin.magnific.tagline": "AI nástroje pro obrázky a videa",
  "marketplace.plugin.magnific.description":
    "Magnific umožňuje agentům generovat, zvětšovat rozlišení a upravovat obrázky a videa pomocí přihlášeného účtu Magnific. Vyžaduje placený tarif Magnific a spotřebovává kredity účtu.",
  "marketplace.plugin.magnific.app":
    "Generování a zvětšování rozlišení obrázků a videí přes server MCP služby Magnific s přihlášením v prohlížeči.",
  "marketplace.plugin.magnific.prompt.heroImage":
    "Vygeneruj úvodní obrázek klidného pracovního prostoru při východu slunce.",
  "marketplace.plugin.magnific.prompt.upscale": "Zvětši rozlišení této produktové fotky na 4K.",
  "marketplace.plugin.magnific.prompt.variations": "Vytvoř tři stylové varianty této skici loga.",
  "marketplace.plugin.mailerlite.tagline": "E-mailový marketing",
  "marketplace.plugin.mailerlite.description":
    "MailerLite umožňuje agentům číst odběratele, skupiny, kampaně a automatizace a připravovat návrhy kampaní v přihlášeném účtu MailerLite. Každý uživatel se přihlásí ke svému účtu MailerLite v prohlížeči.",
  "marketplace.plugin.mailerlite.app":
    "Odběratelé, skupiny, kampaně a automatizace přes server MCP služby MailerLite s přihlášením v prohlížeči.",
  "marketplace.plugin.mailerlite.prompt.campaignStats":
    "Porovnej míru otevření a prokliků mých posledních pěti kampaní.",
  "marketplace.plugin.mailerlite.prompt.groups": "Kolik aktivních odběratelů je v každé skupině?",
  "marketplace.plugin.mailerlite.prompt.draftCampaign":
    "Připrav návrh newsletteru o našich nových funkcích, ale neodesílej ho.",
  "marketplace.plugin.make.tagline": "Vizuální automatizace workflow",
  "marketplace.plugin.make.description":
    "Make umožňuje agentům vypisovat, číst a spouštět scénáře v přihlášené organizaci Make. Každý uživatel se přihlásí ke svému účtu Make v prohlížeči.",
  "marketplace.plugin.make.app":
    "Vyhledávání a spouštění scénářů přes server MCP služby Make s přihlášením v prohlížeči.",
  "marketplace.plugin.make.prompt.scenarios": "Vypiš moje aktivní scénáře a které z nich tento týden selhaly.",
  "marketplace.plugin.make.prompt.explain": "Vysvětli krok za krokem, co dělá můj scénář příjmu leadů.",
  "marketplace.plugin.make.prompt.inputs": "Jaké vstupy potřebuje můj scénář týdenního přehledu?",
  "marketplace.plugin.massive.tagline": "Akciová a krypto tržní data",
  "marketplace.plugin.massive.description":
    "Massive umožňuje agentům číst tržní data akcií, opcí, forexu a kryptoměn, například ceny, agregace a údaje o firmách, pomocí přihlášeného účtu Massive. Každý uživatel se přihlásí ke svému účtu Massive v prohlížeči.",
  "marketplace.plugin.massive.app":
    "Tržní data akcií, opcí, forexu a kryptoměn přes server MCP služby Massive s přihlášením v prohlížeči.",
  "marketplace.plugin.massive.prompt.dailyBars": "Ukaž denní uzavírací ceny AAPL za poslední měsíc.",
  "marketplace.plugin.massive.prompt.compare": "Porovnej letošní výnosy SPY, QQQ a IWM od začátku roku.",
  "marketplace.plugin.massive.prompt.crypto": "Jaká je aktuální cena a 24hodinový objem Bitcoinu?",
  "marketplace.plugin.mem.tagline": "Poznámky a kolekce",
  "marketplace.plugin.mem.description":
    "Mem umožňuje agentům vyhledávat, číst a vytvářet poznámky a organizovat je do kolekcí. Každý uživatel se přihlásí ke svému účtu Mem v prohlížeči.",
  "marketplace.plugin.mem.app":
    "Vyhledávání, čtení a vytváření poznámek a kolekce přes server MCP služby Mem s přihlášením v prohlížeči.",
  "marketplace.plugin.mem.prompt.findNotes": "Najdi moje poznámky ze schůzky k plánování Q3 a shrň je.",
  "marketplace.plugin.mem.prompt.newNote": "Vytvoř poznámku s akčními body z této konverzace.",
  "marketplace.plugin.mem.prompt.collection": "Vypiš poznámky v mé kolekci Výzkum za poslední měsíc.",
  "marketplace.plugin.mercury.tagline": "Firemní bankovní účty a transakce",
  "marketplace.plugin.mercury.description":
    "Mercury umožňuje agentům číst zůstatky účtů, transakce, karty a příjemce a připravovat žádosti o platbu, které vyžadují schválení v Mercury. Každý uživatel se přihlásí ke svému účtu Mercury v prohlížeči.",
  "marketplace.plugin.mercury.app":
    "Zůstatky, transakce, karty a žádosti o platbu přes server MCP služby Mercury s přihlášením v prohlížeči.",
  "marketplace.plugin.mercury.prompt.balances": "Jaké jsou aktuální zůstatky mých účtů v Mercury?",
  "marketplace.plugin.mercury.prompt.spend": "Shrň karetní útratu za minulý měsíc podle kategorií.",
  "marketplace.plugin.mercury.prompt.receipts": "U kterých transakcí z tohoto měsíce chybí účtenka nebo poznámka?",
  "marketplace.plugin.metaAds.tagline": "Reklamní kampaně na Facebooku a Instagramu",
  "marketplace.plugin.metaAds.description":
    "Agenti mohou číst výsledky kampaní, reklamních sestav a reklam a připravovat návrhy změn kampaní v reklamních účtech, které spravujete.",
  "marketplace.plugin.metaAds.app": "Přehledy a správa kampaní přes server MCP služby Meta s přihlášením v prohlížeči.",
  "marketplace.plugin.metaAds.prompt.performance":
    "Jak si minulý týden vedly moje kampaně? Ukaž útratu, výsledky a cenu za výsledek.",
  "marketplace.plugin.metaAds.prompt.underperform":
    "Které reklamní sestavy mají tento měsíc nejvyšší cenu za výsledek?",
  "marketplace.plugin.metaAds.prompt.draftAd":
    "Navrhni tři varianty nadpisu a hlavního textu pro novou reklamu k jarnímu výprodeji.",
  "marketplace.plugin.metricool.tagline": "Analytika a plánování sociálních sítí",
  "marketplace.plugin.metricool.description":
    "Metricool umožňuje agentům číst analytiku sociálních sítí a reklam pro připojené značky a plánovat příspěvky v obsahovém kalendáři. Každý uživatel se přihlásí ke svému účtu Metricool v prohlížeči.",
  "marketplace.plugin.metricool.app":
    "Analytika sociálních sítí a plánování příspěvků přes server MCP služby Metricool s přihlášením v prohlížeči.",
  "marketplace.plugin.metricool.prompt.bestPosts":
    "Které z mých příspěvků na Instagramu měly minulý měsíc nejvyšší zapojení?",
  "marketplace.plugin.metricool.prompt.bestTime":
    "Jaké jsou pro mou značku nejlepší časy pro zveřejňování na LinkedInu?",
  "marketplace.plugin.metricool.prompt.draftPost":
    "Připrav na příští úterý příspěvek o naší aktualizaci produktu, ale neplánuj ho.",
  "marketplace.plugin.miro.tagline": "Tabule, diagramy a dokumenty",
  "marketplace.plugin.miro.description":
    "Miro umožňuje agentům číst obsah tabulí a vytvářet diagramy, dokumenty a tabulky na tabulích, ke kterým má uživatel přístup. Každý uživatel se přihlásí ke svému účtu Miro v prohlížeči.",
  "marketplace.plugin.miro.app":
    "Čtení tabulí a tvorba diagramů přes server MCP služby Miro s přihlášením v prohlížeči.",
  "marketplace.plugin.miro.prompt.summarizeBoard": "Shrň lístečky na mé tabuli retrospektivy.",
  "marketplace.plugin.miro.prompt.flowchart": "Vytvoř na nové tabuli vývojový diagram registrace uživatele.",
  "marketplace.plugin.miro.prompt.boardToSpec": "Přeměň nápady z této tabule v krátkou produktovou specifikaci.",
  "marketplace.plugin.mixpanel.tagline": "Produktová analytika a sestavy",
  "marketplace.plugin.mixpanel.description":
    "Mixpanel umožňuje agentům dotazovat události, trychtýře, retenci a uložené sestavy v projektech, ke kterým má uživatel přístup. Každý uživatel se přihlásí ke svému účtu Mixpanel v prohlížeči.",
  "marketplace.plugin.mixpanel.app":
    "Dotazy na události, trychtýře a retenci přes server MCP služby Mixpanel s přihlášením v prohlížeči.",
  "marketplace.plugin.mixpanel.prompt.signups": "Kolik registrací jsme měli každý týden v tomto čtvrtletí?",
  "marketplace.plugin.mixpanel.prompt.funnel": "Kde uživatelé odpadávají v procesu zaškolení?",
  "marketplace.plugin.mixpanel.prompt.retention": "Porovnej 30denní retenci uživatelů z posledních dvou vydání.",
  "marketplace.plugin.mobbin.tagline": "Reference UI ze skutečných aplikací",
  "marketplace.plugin.mobbin.description":
    "Mobbin umožňuje agentům prohledávat obrazovky, toky a prvky UI ze skutečných mobilních a webových aplikací pro designovou inspiraci. Každý uživatel se přihlásí ke svému účtu Mobbin v prohlížeči.",
  "marketplace.plugin.mobbin.app":
    "Vyhledávání obrazovek, toků a prvků UI přes server MCP služby Mobbin s přihlášením v prohlížeči.",
  "marketplace.plugin.mobbin.prompt.onboarding": "Ukaž mi toky zaškolení z oblíbených finančních aplikací.",
  "marketplace.plugin.mobbin.prompt.paywall": "Najdi příklady obrazovek paywallu na iOS.",
  "marketplace.plugin.mobbin.prompt.compare": "Porovnej, jak tři cestovní aplikace navrhují obrazovku vyhledávání.",
  "marketplace.plugin.monarch.tagline": "Osobní finance a rozpočty",
  "marketplace.plugin.monarch.description":
    "Monarch umožňuje agentům číst účty, transakce, rozpočty a cash flow v účtu Monarch uživatele. Každý uživatel se přihlásí ke svému účtu Monarch v prohlížeči.",
  "marketplace.plugin.monarch.app":
    "Účty, transakce, rozpočty a cash flow přes server MCP služby Monarch s přihlášením v prohlížeči.",
  "marketplace.plugin.monarch.prompt.spending": "Kolik jsem minulý měsíc utratil za stravování venku?",
  "marketplace.plugin.monarch.prompt.budget": "Které rozpočtové kategorie jsem tento měsíc překročil?",
  "marketplace.plugin.monarch.prompt.cashFlow": "Shrň moje příjmy a výdaje za poslední tři měsíce.",
  "marketplace.plugin.monday.tagline": "Tabule, položky a aktualizace",
  "marketplace.plugin.monday.description":
    "monday.com umožňuje agentům číst tabule a položky, vytvářet a upravovat položky a přidávat aktualizace v pracovních prostorech, ke kterým má uživatel přístup. Správce účtu možná bude muset nejprve nainstalovat aplikaci monday MCP.",
  "marketplace.plugin.monday.app":
    "Čtení tabulí a položek, tvorba položek a aktualizace přes server MCP služby monday.com s přihlášením v prohlížeči.",
  "marketplace.plugin.monday.prompt.myItems": "Které položky jsou mi přiřazeny s termínem tento týden?",
  "marketplace.plugin.monday.prompt.stuck": "Které položky na tabuli produktové roadmapy uvízly?",
  "marketplace.plugin.monday.prompt.newItem":
    "Vytvoř na marketingové tabuli položku pro spuštění newsletteru s termínem v pátek.",
  "marketplace.plugin.moomoo.tagline": "Tržní kurzy a makléřský účet",
  "marketplace.plugin.moomoo.description":
    "moomoo umožňuje agentům číst tržní kurzy, pozice a pokyny a zadávat pokyny v přihlášeném makléřském účtu. Pokyny používají skutečné prostředky.",
  "marketplace.plugin.moomoo.app":
    "Tržní data, pozice a pokyny přes server MCP služby moomoo s přihlášením v prohlížeči.",
  "marketplace.plugin.moomoo.prompt.quote": "Jaký je poslední kurz AAPL a jak se dnes vyvíjel?",
  "marketplace.plugin.moomoo.prompt.positions": "Shrň moje aktuální pozice a jejich nerealizovaný zisk a ztrátu.",
  "marketplace.plugin.moomoo.prompt.orders": "Vypiš moje otevřené pokyny a nedávná plnění.",
  "marketplace.plugin.mural.tagline": "Plátna, lístečky a diagramy",
  "marketplace.plugin.mural.description":
    "Mural umožňuje agentům číst plátna a přidávat na ně lístečky, text a diagramy v pracovních prostorech, ke kterým má uživatel přístup. Každý uživatel se přihlásí ke svému účtu Mural v prohlížeči.",
  "marketplace.plugin.mural.app": "Čtení a úprava pláten přes server MCP služby Mural s přihlášením v prohlížeči.",
  "marketplace.plugin.mural.prompt.summarize": "Shrň nápady na mém brainstormingovém plátně.",
  "marketplace.plugin.mural.prompt.cluster": "Seskup lístečky na tomto plátně podle témat.",
  "marketplace.plugin.mural.prompt.journey": "Vytvoř na novém plátně mapu zákaznické cesty pro naši pokladnu.",
  "marketplace.plugin.navan.tagline": "Data o cestách a výdajích",
  "marketplace.plugin.navan.description":
    "Navan umožňuje agentům číst data o cestách a výdajích, například souhrny útrat, transakce a pravidla. Každý uživatel se přihlásí ke svému účtu Navan v prohlížeči.",
  "marketplace.plugin.navan.app": "Přehledy cest a výdajů přes server MCP služby Navan s přihlášením v prohlížeči.",
  "marketplace.plugin.navan.prompt.travelSpend": "Kolik náš tým minulé čtvrtletí utratil za cesty?",
  "marketplace.plugin.navan.prompt.outOfPolicy": "Vypiš výdaje z minulého měsíce, které porušují pravidla.",
  "marketplace.plugin.navan.prompt.topVendors": "Za které hotely a aerolinky jsme letos utratili nejvíce?",
  "marketplace.plugin.northbeam.tagline": "Data marketingové atribuce",
  "marketplace.plugin.northbeam.description":
    "Northbeam umožňuje agentům číst přiřazené tržby, útraty a návratnost reklamních výdajů napříč marketingovými kanály a kampaněmi. Každý uživatel se přihlásí ke svému účtu Northbeam v prohlížeči.",
  "marketplace.plugin.northbeam.app":
    "Přehledy atribuce a výkonu kanálů přes server MCP služby Northbeam s přihlášením v prohlížeči.",
  "marketplace.plugin.northbeam.prompt.roas": "Jaké bylo ROAS podle kanálů za posledních 30 dní?",
  "marketplace.plugin.northbeam.prompt.campaigns": "Které kampaně Meta minulý týden přinesly nejvyšší přiřazené tržby?",
  "marketplace.plugin.northbeam.prompt.spendTrend": "Porovnej útraty a tržby tento měsíc s minulým měsícem.",
  "marketplace.plugin.omneky.tagline": "Generování reklamních kreativ pomocí AI",
  "marketplace.plugin.omneky.description":
    "Omneky umožňuje agentům číst data o značce a generovat obrazové a video reklamní kreativy. Generování spotřebovává kredity Omneky.",
  "marketplace.plugin.omneky.app":
    "Data o značce a generování reklamních kreativ přes server MCP služby Omneky s přihlášením v prohlížeči.",
  "marketplace.plugin.omneky.prompt.brand": "Shrň pokyny pro značku uložené v mém účtu Omneky.",
  "marketplace.plugin.omneky.prompt.imageAds": "Vygeneruj tři varianty obrazové reklamy pro náš letní výprodej.",
  "marketplace.plugin.omneky.prompt.adCopy": "Navrhni nadpisy pro videoreklamu o našem novém produktu.",
  "marketplace.plugin.openart.tagline": "AI obrázky a videa",
  "marketplace.plugin.openart.description":
    "OpenArt umožňuje agentům generovat a upravovat obrázky a videa pomocí AI modelů. Generování spotřebovává kredity OpenArt.",
  "marketplace.plugin.openart.app":
    "Generování obrázků a videí přes server MCP služby OpenArt s přihlášením v prohlížeči.",
  "marketplace.plugin.openart.prompt.image": "Vygeneruj akvarelovou ilustraci majáku při západu slunce.",
  "marketplace.plugin.openart.prompt.video": "Vytvoř z této produktové fotky krátké video s pomalým otáčením.",
  "marketplace.plugin.openart.prompt.variations": "Vytvoř tři stylové varianty mého posledního obrázku.",
  "marketplace.plugin.opusclip.tagline": "Krátké klipy z dlouhých videí",
  "marketplace.plugin.opusclip.description":
    "OpusClip umožňuje agentům přeměnit dlouhá videa v krátké klipy a číst klipy i projekty v účtu uživatele. Každý uživatel se přihlásí ke svému účtu OpusClip v prohlížeči.",
  "marketplace.plugin.opusclip.app":
    "Generování klipů a přístup k projektům přes server MCP služby OpusClip s přihlášením v prohlížeči.",
  "marketplace.plugin.opusclip.prompt.clip": "Vytvoř krátké klipy z odkazu na tuto epizodu podcastu.",
  "marketplace.plugin.opusclip.prompt.projects": "Vypiš moje nedávné projekty a jejich stav.",
  "marketplace.plugin.opusclip.prompt.bestClips":
    "Které klipy z mého posledního projektu mají nejvyšší skóre virality?",
  "marketplace.plugin.otter.tagline": "Přepisy a zápisy schůzek",
  "marketplace.plugin.otter.description":
    "Otter.ai umožňuje agentům prohledávat a číst přepisy a shrnutí schůzek v účtu Otter uživatele. Přístup je jen pro čtení.",
  "marketplace.plugin.otter.app":
    "Vyhledávání schůzek a čtení přepisů přes server MCP služby Otter.ai s přihlášením v prohlížeči.",
  "marketplace.plugin.otter.prompt.lastMeeting": "Shrň mou poslední schůzku a vypiš akční body.",
  "marketplace.plugin.otter.prompt.search": "Najdi schůzky z tohoto měsíce, kde se probíraly ceny.",
  "marketplace.plugin.otter.prompt.followUp": "Připrav návrh navazujícího e-mailu ze včerejšího hovoru se zákazníkem.",
  "marketplace.plugin.pandadoc.tagline": "Dokumenty, nabídky a elektronické podpisy",
  "marketplace.plugin.pandadoc.description":
    "PandaDoc umožňuje agentům vypisovat dokumenty a šablony, kontrolovat stav dokumentů a vytvářet dokumenty ze šablon. Každý uživatel se přihlásí ke svému účtu PandaDoc v prohlížeči.",
  "marketplace.plugin.pandadoc.app":
    "Přístup k dokumentům a šablonám a tvorba dokumentů přes server MCP služby PandaDoc s přihlášením v prohlížeči.",
  "marketplace.plugin.pandadoc.prompt.status": "Které z mých dokumentů čekají na podpis?",
  "marketplace.plugin.pandadoc.prompt.templates": "Vypiš moje šablony nabídek.",
  "marketplace.plugin.pandadoc.prompt.draft": "Vytvoř koncept nabídky pro Acme Corp z mé standardní šablony.",
  "marketplace.plugin.parallel.tagline": "Vyhledávání a extrakce z webu",
  "marketplace.plugin.parallel.description":
    "Parallel umožňuje agentům prohledávat web, extrahovat obsah stránek a odpovídat na otázky na základě aktuálních webových zdrojů. Vyhledávání a extrakce stránek nevyžadují účet ani klíč.",
  "marketplace.plugin.parallel.app":
    "Webové vyhledávání, extrakce stránek a odpovědi podložené webem přes server MCP služby Parallel bez přihlášení.",
  "marketplace.plugin.parallel.prompt.search": "Najdi nejnovější poznámky k vydání PostgreSQL a shrň nové funkce.",
  "marketplace.plugin.parallel.prompt.extract": "Extrahuj ceníkovou tabulku z této stránky.",
  "marketplace.plugin.parallel.prompt.question":
    "Které evropské země dosud zavedly digitální peněženku eIDAS 2.0? Cituj zdroje.",
  "marketplace.plugin.pennylane.tagline": "Účetnictví a faktury",
  "marketplace.plugin.pennylane.description":
    "Pennylane umožňuje agentům číst účetní data, například faktury, transakce a zápisy v hlavní knize. Přístup je jen pro čtení.",
  "marketplace.plugin.pennylane.app":
    "Čtení faktur, transakcí a účetní knihy přes server MCP služby Pennylane s přihlášením v prohlížeči.",
  "marketplace.plugin.pennylane.prompt.unpaid": "Vypiš zákaznické faktury po splatnosti.",
  "marketplace.plugin.pennylane.prompt.expenses": "Shrň dodavatelské výdaje podle kategorií za minulé čtvrtletí.",
  "marketplace.plugin.pennylane.prompt.revenue": "Jak si tržby tento měsíc vedly oproti stejnému měsíci loni?",
  "marketplace.plugin.picsart.tagline": "AI nástroje pro obrázky, videa a zvuk",
  "marketplace.plugin.picsart.description":
    "Picsart umožňuje agentům generovat a upravovat obrázky, videa a zvuk pomocí AI nástrojů, jako je odstranění pozadí a zvětšení rozlišení. Některé nástroje spotřebovávají kredity Picsart.",
  "marketplace.plugin.picsart.app":
    "Generování a úprava obrázků, videí a zvuku přes server MCP služby Picsart s přihlášením v prohlížeči.",
  "marketplace.plugin.picsart.prompt.removeBg": "Odstraň pozadí z této produktové fotky.",
  "marketplace.plugin.picsart.prompt.upscale": "Zvětši rozlišení tohoto obrázku na dvojnásobek.",
  "marketplace.plugin.picsart.prompt.generate": "Vygeneruj banner pro otevření kavárny.",
  "marketplace.plugin.pipedrive.tagline": "Obchody a kontakty v obchodním CRM",
  "marketplace.plugin.pipedrive.description":
    "Pipedrive umožňuje agentům vyhledávat a číst obchody, kontakty a aktivity a vytvářet i upravovat záznamy v CRM uživatele. Každý uživatel se přihlásí ke svému účtu Pipedrive v prohlížeči.",
  "marketplace.plugin.pipedrive.app":
    "Správa obchodů, kontaktů a aktivit přes server MCP služby Pipedrive s přihlášením v prohlížeči.",
  "marketplace.plugin.pipedrive.prompt.pipeline": "Shrň moje otevřené obchody podle fáze a hodnoty.",
  "marketplace.plugin.pipedrive.prompt.stale": "Které obchody neměly za poslední dva týdny žádnou aktivitu?",
  "marketplace.plugin.pipedrive.prompt.activity":
    "Přidej na příští pondělí aktivitu navazujícího hovoru pro obchod Acme.",
  "marketplace.plugin.planetscale.tagline": "Databáze, větve a přehledy dotazů",
  "marketplace.plugin.planetscale.description":
    "PlanetScale umožňuje agentům vypisovat databáze a větve, číst schémata a přehledy dotazů a spouštět dotazy podle oprávnění nastavených správcem organizace. Každý uživatel se přihlásí ke svému účtu PlanetScale v prohlížeči.",
  "marketplace.plugin.planetscale.app":
    "Přístup k databázím, větvím, schématům a přehledům dotazů přes server MCP služby PlanetScale s přihlášením v prohlížeči.",
  "marketplace.plugin.planetscale.prompt.databases": "Vypiš moje databáze a jejich větve.",
  "marketplace.plugin.planetscale.prompt.slowQueries": "Které dotazy byly tento týden na hlavní větvi nejpomalejší?",
  "marketplace.plugin.planetscale.prompt.schema": "Ukaž schéma tabulky users na hlavní větvi.",
  "marketplace.plugin.planningcenter.tagline": "Církevní kontakty, bohoslužby a skupiny",
  "marketplace.plugin.planningcenter.description":
    "Planning Center umožňuje agentům číst kontakty, plány bohoslužeb, skupiny, registrace, docházku, kalendář a dary v organizaci uživatele. Každý uživatel se přihlásí ke svému účtu Planning Center v prohlížeči.",
  "marketplace.plugin.planningcenter.app":
    "Data o lidech, bohoslužbách, skupinách a darech přes server MCP služby Planning Center s přihlášením v prohlížeči.",
  "marketplace.plugin.planningcenter.prompt.sunday":
    "Kdo je naplánovaný ke službě tuto neděli a kdo zatím nepotvrdil účast?",
  "marketplace.plugin.planningcenter.prompt.checkins": "Jak se za poslední dva měsíce změnila docházka?",
  "marketplace.plugin.planningcenter.prompt.groups": "Vypiš skupiny, které se scházejí ve všední dny večer.",
  "marketplace.plugin.plaud.tagline": "Nahrávky, přepisy a shrnutí",
  "marketplace.plugin.plaud.description":
    "Plaud umožňuje agentům prohledávat nahrávky a číst přepisy i AI shrnutí z účtu Plaud uživatele. Každý uživatel se přihlásí ke svému účtu Plaud v prohlížeči.",
  "marketplace.plugin.plaud.app":
    "Vyhledávání nahrávek, přepisy a shrnutí přes server MCP služby Plaud s přihlášením v prohlížeči.",
  "marketplace.plugin.plaud.prompt.latest": "Shrň mou nejnovější nahrávku.",
  "marketplace.plugin.plaud.prompt.search": "Najdi nahrávky z tohoto týdne, které zmiňují rozpočet.",
  "marketplace.plugin.plaud.prompt.notes":
    "Připrav ze včerejší nahrávky zápis ze schůzky s rozhodnutími a akčními body.",
  "marketplace.plugin.postman.tagline": "Kolekce API a pracovní prostory",
  "marketplace.plugin.postman.description":
    "Postman umožňuje agentům číst a upravovat pracovní prostory, kolekce, prostředí a specifikace API v účtu Postman uživatele. Každý uživatel se přihlásí ke svému účtu Postman v prohlížeči.",
  "marketplace.plugin.postman.app":
    "Přístup k pracovním prostorům, kolekcím, prostředím a specifikacím přes server MCP služby Postman s přihlášením v prohlížeči.",
  "marketplace.plugin.postman.prompt.collections": "Vypiš kolekce v mém týmovém pracovním prostoru.",
  "marketplace.plugin.postman.prompt.document": "Napiš dokumentaci pro požadavky v mé kolekci Payments API.",
  "marketplace.plugin.profound.tagline": "Analytika viditelnosti v AI vyhledávání",
  "marketplace.plugin.profound.description":
    "Profound umožňuje agentům číst, jak se značka zobrazuje v AI odpovědních vyhledávačích, včetně viditelnosti, citací a dat o dotazech. Každý uživatel se přihlásí ke svému účtu Profound v prohlížeči.",
  "marketplace.plugin.profound.app":
    "Přehledy viditelnosti, citací a dotazů přes server MCP služby Profound s přihlášením v prohlížeči.",
  "marketplace.plugin.profound.prompt.visibility":
    "Jak se tento měsíc změnila viditelnost naší značky v AI odpovědích?",
  "marketplace.plugin.profound.prompt.citations":
    "Které domény jsou nejčastěji citovány v odpovědích o naší kategorii?",
  "marketplace.plugin.profound.prompt.competitors": "Porovnej naši viditelnost s našimi třemi největšími konkurenty.",
  "marketplace.plugin.public.tagline": "Makléřské účty a obchodování",
  "marketplace.plugin.public.description":
    "Public umožňuje agentům číst účty, portfolio, historii pokynů a tržní kurzy zákazníka Public a zobrazovat náhled či zadávat pokyny. Každý uživatel se přihlásí ke svému účtu Public v prohlížeči a pokyn zadaný přes něj je skutečný pokyn za skutečné peníze.",
  "marketplace.plugin.public.app":
    "Účty, portfolio, tržní data a pokyny přes server MCP služby Public s přihlášením v prohlížeči.",
  "marketplace.plugin.public.prompt.portfolio": "Shrň moje portfolio na Public a jeho dnešní pohyb.",
  "marketplace.plugin.public.prompt.quotes": "Jaké jsou nejnovější kurzy pro AAPL a MSFT?",
  "marketplace.plugin.public.prompt.orders": "Které z mých pokynů se tento týden vyplnily?",
  "marketplace.plugin.pylon.tagline": "Požadavky zákaznické podpory",
  "marketplace.plugin.pylon.description":
    "Pylon umožňuje agentům vyhledávat a aktualizovat požadavky podpory, účty a kontakty v pracovním prostoru Pylon přihlášeného uživatele. Správce Pylonu musí nejprve pro pracovní prostor zapnout přístup MCP.",
  "marketplace.plugin.pylon.app":
    "Požadavky podpory, účty a kontakty přes server MCP služby Pylon s přihlášením v prohlížeči.",
  "marketplace.plugin.pylon.prompt.waiting": "Které požadavky s vysokou prioritou stále čekají na naši odpověď?",
  "marketplace.plugin.pylon.prompt.accountIssues": "Shrň otevřené požadavky pro účet Acme.",
  "marketplace.plugin.pylon.prompt.draftReply":
    "Připrav návrh odpovědi na nejnovější požadavek ohledně chyb přihlášení.",
  "marketplace.plugin.qonto.tagline": "Firemní bankovnictví a karty",
  "marketplace.plugin.qonto.description":
    "Qonto umožňuje agentům číst firemní účty, zůstatky, karty a transakce a pracovat s daty Qonto v rámci oprávnění přihlášeného uživatele. Každý uživatel se přihlásí ke svému účtu Qonto v prohlížeči.",
  "marketplace.plugin.qonto.app": "Účty, karty a transakce přes server MCP služby Qonto s přihlášením v prohlížeči.",
  "marketplace.plugin.qonto.prompt.balances": "Jaký je zůstatek na každém z mých účtů Qonto?",
  "marketplace.plugin.qonto.prompt.missingReceipts":
    "Vypiš karetní transakce z minulého měsíce, ke kterým chybí účtenka.",
  "marketplace.plugin.qonto.prompt.spendCategories": "Shrň naše výdaje za toto čtvrtletí podle kategorií.",
  "marketplace.plugin.quo.tagline": "Firemní hovory a textové zprávy",
  "marketplace.plugin.quo.description":
    "Quo (dříve OpenPhone) umožňuje agentům číst hovory, textové zprávy, přepisy hovorů a kontakty v pracovním prostoru Quo přihlášeného uživatele a odesílat zprávy. Každý uživatel se přihlásí ke svému účtu Quo v prohlížeči.",
  "marketplace.plugin.quo.app":
    "Hovory, zprávy, přepisy a kontakty přes server MCP služby Quo s přihlášením v prohlížeči.",
  "marketplace.plugin.quo.prompt.missedCalls": "Shrň hovory, které jsem včera zmeškal.",
  "marketplace.plugin.quo.prompt.lastCall": "Co zákazník říkal v mém posledním hovoru s Jordanem?",
  "marketplace.plugin.quo.prompt.draftText": "Připrav textovou odpověď na nejnovější nepřečtenou zprávu.",
  "marketplace.plugin.raindrop.tagline": "Záložky a zvýraznění",
  "marketplace.plugin.raindrop.description":
    "Raindrop.io umožňuje agentům vyhledávat, ukládat a organizovat záložky, kolekce, štítky a zvýraznění přihlášeného uživatele. Server MCP je v beta verzi a vyžaduje tarif Raindrop.io Pro.",
  "marketplace.plugin.raindrop.app":
    "Záložky, kolekce, štítky a zvýraznění přes server MCP služby Raindrop.io s přihlášením v prohlížeči.",
  "marketplace.plugin.raindrop.prompt.findSaved": "Najdi moje uložené články o výkonu TypeScriptu.",
  "marketplace.plugin.raindrop.prompt.untagged": "Které záložky v mé kolekci Netříděné nemají žádné štítky?",
  "marketplace.plugin.raindrop.prompt.highlights": "Shrň zvýraznění, která jsem uložil tento měsíc.",
  "marketplace.plugin.ramp.tagline": "Výdaje, karty a faktury",
  "marketplace.plugin.ramp.description":
    "Ramp umožňuje agentům pracovat s daty o výdajích, jako jsou transakce, karty a faktury, jménem přihlášeného uživatele v rámci jeho oprávnění. Při přihlášení uživatel vybere plný přístup nebo přístup jen pro čtení.",
  "marketplace.plugin.ramp.app": "Transakce, karty a faktury přes server MCP služby Ramp s přihlášením v prohlížeči.",
  "marketplace.plugin.ramp.prompt.missingReceipts": "U kterých mých karetních transakcí z tohoto měsíce chybí účtenky?",
  "marketplace.plugin.ramp.prompt.departmentSpend":
    "Shrň firemní útraty na kartách podle oddělení za minulé čtvrtletí.",
  "marketplace.plugin.ramp.prompt.bills": "Které faktury jsou splatné během příštích dvou týdnů?",
  "marketplace.plugin.readai.tagline": "Zprávy ze schůzek a přepisy",
  "marketplace.plugin.readai.description":
    "Read AI umožňuje agentům vyhledávat a číst zprávy ze schůzek, shrnutí, přepisy a akční body přihlášeného uživatele. Každý uživatel se přihlásí ke svému účtu Read AI v prohlížeči.",
  "marketplace.plugin.readai.app":
    "Zprávy ze schůzek, přepisy a akční body přes server MCP služby Read AI s přihlášením v prohlížeči.",
  "marketplace.plugin.readai.prompt.yesterday": "Shrň moje včerejší schůzky.",
  "marketplace.plugin.readai.prompt.actionItems": "Jaké akční body mi byly přiřazeny tento týden?",
  "marketplace.plugin.readai.prompt.decision": "Co jsme na posledním produktovém syncu rozhodli ohledně data spuštění?",
  "marketplace.plugin.readwise.tagline": "Zvýraznění a uložené čtení",
  "marketplace.plugin.readwise.description":
    "Readwise umožňuje agentům prohledávat zvýraznění přihlášeného uživatele a číst dokumenty uložené v Readwise Readeru. Každý uživatel se přihlásí ke svému účtu Readwise v prohlížeči.",
  "marketplace.plugin.readwise.app":
    "Zvýraznění a dokumenty z Readeru přes server MCP služby Readwise s přihlášením v prohlížeči.",
  "marketplace.plugin.readwise.prompt.topicHighlights": "Najdi moje zvýraznění o tvorbě návyků.",
  "marketplace.plugin.readwise.prompt.unread": "Co jsem si tento týden uložil do Readeru a ještě nepřečetl?",
  "marketplace.plugin.readwise.prompt.bookSummary": "Shrň zvýraznění z poslední knihy, kterou jsem dočetl.",
  "marketplace.plugin.refero.tagline": "Designové reference UI",
  "marketplace.plugin.refero.description":
    "Refero umožňuje agentům prohledávat knihovnu obrazovek, toků a stylů ze skutečných aplikací a webů pro designovou inspiraci. Vyžaduje předplatné Refero Pro.",
  "marketplace.plugin.refero.app":
    "Vyhledávání designových referencí přes server MCP služby Refero s přihlášením v prohlížeči.",
  "marketplace.plugin.refero.prompt.onboarding": "Najdi obrazovky zaškolení z fintech aplikací.",
  "marketplace.plugin.refero.prompt.pricing": "Ukaž mi ceníkové stránky s přepínačem měsíční a roční platby.",
  "marketplace.plugin.refero.prompt.emptyStates": "Najdi návrhy prázdných stavů pro správce úkolů.",
  "marketplace.plugin.restream.tagline": "Živé přenosy a záznamy",
  "marketplace.plugin.restream.description":
    "Restream umožňuje agentům číst a spravovat události vysílání, cíle, záznamy, klipy a analytiku přenosů v účtu přihlášeného uživatele. Každý uživatel se přihlásí ke svému účtu Restream v prohlížeči.",
  "marketplace.plugin.restream.app":
    "Události, cíle, záznamy a analytika přes server MCP služby Restream s přihlášením v prohlížeči.",
  "marketplace.plugin.restream.prompt.upcoming": "Vypiš moje nadcházející naplánované přenosy.",
  "marketplace.plugin.restream.prompt.viewers": "Který z mých cílů měl na posledním přenosu nejvíce diváků?",
  "marketplace.plugin.restream.prompt.recordings": "Najdi záznamy mých přenosů z minulého týdne.",
  "marketplace.plugin.riverside.tagline": "Nahrávky, klipy a přepisy",
  "marketplace.plugin.riverside.description":
    "Riverside umožňuje agentům prohledávat přepisy nahrávek, vytvářet klipy a upravovat nahrávky ve studiích přihlášeného uživatele. Vyžaduje tarif Riverside Grow nebo vyšší.",
  "marketplace.plugin.riverside.app":
    "Nahrávky, klipy a přepisy přes server MCP služby Riverside s přihlášením v prohlížeči.",
  "marketplace.plugin.riverside.prompt.findTopic": "Najdi v epizodě z minulého týdne, kde host mluvil o cenách.",
  "marketplace.plugin.riverside.prompt.clipIdeas": "Navrhni tři krátké klipy z mé poslední nahrávky.",
  "marketplace.plugin.riverside.prompt.transcriptSummary": "Shrň přepis mé nejnovější nahrávky.",
  "marketplace.plugin.roam.tagline": "Grafové poznámky a stránky",
  "marketplace.plugin.roam.description":
    "Roam Research umožňuje agentům vyhledávat, číst a přidávat bloky a stránky v grafech Roam přihlášeného uživatele. Každý uživatel se přihlásí ke svému účtu Roam v prohlížeči.",
  "marketplace.plugin.roam.app":
    "Vyhledávání v grafech, stránky a bloky přes server MCP služby Roam Research s přihlášením v prohlížeči.",
  "marketplace.plugin.roam.prompt.dailyNotes": "Co jsem tento týden napsal do svých denních poznámek?",
  "marketplace.plugin.roam.prompt.backlinks": "Najdi všechny bloky, které odkazují na [[Project Atlas]].",
  "marketplace.plugin.roam.prompt.addNotes": "Přidej na moji dnešní stránku blok se zápisky z dnešní schůzky.",
  "marketplace.plugin.runpod.tagline": "GPU pody a serverless",
  "marketplace.plugin.runpod.description":
    "Runpod umožňuje agentům vypisovat a spravovat pody, koncové body serverless, šablony a síťové svazky v účtu přihlášeného uživatele. Pody a koncové body vytvořené agentem spotřebovávají kredit účtu.",
  "marketplace.plugin.runpod.app":
    "Pody, serverless koncové body, šablony a svazky přes server MCP služby Runpod s přihlášením v prohlížeči.",
  "marketplace.plugin.runpod.prompt.runningPods": "Vypiš moje běžící pody a jejich typy GPU.",
  "marketplace.plugin.runpod.prompt.volumes": "Jaké síťové svazky mám a ve kterých datových centrech?",
  "marketplace.plugin.runpod.prompt.templates": "Ukaž šablony, které jsem vytvořil.",
  "marketplace.plugin.runway.tagline": "Generování AI obrázků a videí",
  "marketplace.plugin.runway.description":
    "Runway umožňuje agentům generovat obrázky a videa pomocí modelů Runway v účtu přihlášeného uživatele. Každé generování spotřebovává kredity účtu.",
  "marketplace.plugin.runway.app":
    "Generování obrázků a videí přes server MCP služby Runway s přihlášením v prohlížeči.",
  "marketplace.plugin.runway.prompt.productImage":
    "Vygeneruj čtvercový produktový obrázek keramického hrnku na dřevěném stole.",
  "marketplace.plugin.runway.prompt.shortVideo": "Vytvoř 5sekundové video papírové lodičky v dešti.",
  "marketplace.plugin.runway.prompt.imageToVideo": "Přeměň tento obrázek v krátké video s pomalým pohybem kamery.",
  "marketplace.plugin.ryze.tagline": "Analytika reklamních kampaní",
  "marketplace.plugin.ryze.description":
    "Ryze AI umožňuje agentům číst a analyzovat výkon kampaní Google Ads a Meta Ads v reklamních účtech, které přihlášený uživatel připojí k Ryze AI.",
  "marketplace.plugin.ryze.app":
    "Analytika Google Ads a Meta Ads přes server MCP služby Ryze AI s přihlášením v prohlížeči.",
  "marketplace.plugin.ryze.prompt.costPerConversion":
    "Které kampaně Google Ads měly minulý týden nejvyšší cenu za konverzi?",
  "marketplace.plugin.ryze.prompt.metaRoas": "Porovnej útratu a ROAS v Meta Ads za posledních 30 dní.",
  "marketplace.plugin.ryze.prompt.lowPerformers":
    "Které reklamní sestavy mají tak slabý výkon, že bych je měl zkontrolovat?",
  "marketplace.plugin.salesloft.tagline": "Obchodní pipeline a kadence",
  "marketplace.plugin.salesloft.description":
    "Salesloft umožňuje agentům číst lidi, účty, kadence, hovory a obchody v pracovním prostoru Salesloft přihlášeného uživatele. Každý uživatel se přihlásí ke svému účtu Salesloft v prohlížeči.",
  "marketplace.plugin.salesloft.app":
    "Lidé, účty, kadence, hovory a obchody přes server MCP služby Salesloft s přihlášením v prohlížeči.",
  "marketplace.plugin.salesloft.prompt.staleDeals": "Které z mých obchodů neměly za dva týdny žádnou aktivitu?",
  "marketplace.plugin.salesloft.prompt.callSummary": "Shrň můj poslední hovor s účtem Acme.",
  "marketplace.plugin.salesloft.prompt.replies": "Kteří lidé v mých kadencích tento týden odpověděli?",
  "marketplace.plugin.sanity.tagline": "Dotazy na obsah a dokumenty",
  "marketplace.plugin.sanity.description":
    "Sanity umožňuje agentům spouštět dotazy GROQ, číst a upravovat dokumenty a prohledávat dokumentaci Sanity v projektech přihlášeného uživatele. Každý uživatel se přihlásí ke svému účtu Sanity v prohlížeči.",
  "marketplace.plugin.sanity.app":
    "Dotazy GROQ, dokumenty a vyhledávání v dokumentaci přes server MCP služby Sanity s přihlášením v prohlížeči.",
  "marketplace.plugin.sanity.prompt.recentPosts":
    "Vypiš blogové příspěvky zveřejněné tento měsíc v mém produkčním datasetu.",
  "marketplace.plugin.sanity.prompt.groq": "Napiš dotaz GROQ pro všechny produkty, které nemají obrázek.",
  "marketplace.plugin.sanity.prompt.draftDoc": "Připrav nový dokument článku s názvem „Poznámky k jarnímu vydání“.",
  "marketplace.plugin.scrapecreators.tagline": "Veřejná data ze sociálních sítí",
  "marketplace.plugin.scrapecreators.description":
    "Scrape Creators umožňuje agentům číst veřejné profily, příspěvky a komentáře ze sociálních platforem, jako jsou TikTok, Instagram a YouTube. Při přihlášení uživatel v prohlížeči zadá klíč API Scrape Creators a každý požadavek spotřebovává kredity účtu.",
  "marketplace.plugin.scrapecreators.app":
    "Veřejné profily a příspěvky na sociálních sítích přes server MCP služby Scrape Creators s přihlášením v prohlížeči.",
  "marketplace.plugin.scrapecreators.prompt.latestPosts": "Získej posledních 10 příspěvků z instagramového účtu @nasa.",
  "marketplace.plugin.scrapecreators.prompt.followers": "Porovnej počty sledujících na TikToku účtů @nike a @adidas.",
  "marketplace.plugin.scrapecreators.prompt.channelVideos": "Shrň nejnovější videa na YouTube kanálu MKBHD.",
  "marketplace.plugin.searchatlas.tagline": "SEO, obsah a reklamní data",
  "marketplace.plugin.searchatlas.description":
    "Search Atlas umožňuje agentům číst data SEO, audity webu, obsah a data PPC v účtu Search Atlas přihlášeného uživatele.",
  "marketplace.plugin.searchatlas.app":
    "SEO, audit webu, obsah a data PPC přes server MCP služby Search Atlas s přihlášením v prohlížeči.",
  "marketplace.plugin.searchatlas.prompt.lostRank": "Která klíčová slova mého webu tento týden ztratila pozici?",
  "marketplace.plugin.searchatlas.prompt.audit": "Shrň nejzávažnější problémy z mého posledního auditu webu.",
  "marketplace.plugin.searchatlas.prompt.outline": "Navrhni osnovu blogového článku o lokálním SEO.",
  "marketplace.plugin.semrush.tagline": "SEO a data návštěvnosti",
  "marketplace.plugin.semrush.description":
    "Semrush umožňuje agentům číst data klíčových slov, domén, zpětných odkazů a návštěvnosti pomocí účtu Semrush přihlášeného uživatele. Požadavky čerpají jednotky API tohoto účtu.",
  "marketplace.plugin.semrush.app":
    "Data klíčových slov, domén, zpětných odkazů a návštěvnosti přes server MCP služby Semrush s přihlášením v prohlížeči.",
  "marketplace.plugin.semrush.prompt.competitors": "Které domény konkurují notion.so v organickém vyhledávání?",
  "marketplace.plugin.semrush.prompt.longTail": "Najdi long-tail klíčová slova o běžeckých botách s nízkou obtížností.",
  "marketplace.plugin.semrush.prompt.backlinks": "Porovnej profily zpětných odkazů domén asana.com a monday.com.",
  "marketplace.plugin.seranking.tagline": "SEO data a audity webu",
  "marketplace.plugin.seranking.description":
    "SE Ranking umožňuje agentům číst data klíčových slov, zpětných odkazů, konkurence a auditů webu pomocí účtu SE Ranking přihlášeného uživatele.",
  "marketplace.plugin.seranking.app":
    "Data klíčových slov, zpětných odkazů, konkurence a auditů přes server MCP služby SE Ranking s přihlášením v prohlížeči.",
  "marketplace.plugin.seranking.prompt.rankings": "Jak se tento týden pohnula moje sledovaná klíčová slova?",
  "marketplace.plugin.seranking.prompt.competitorKeywords":
    "Na která klíčová slova se umisťuje můj hlavní konkurent a já ne?",
  "marketplace.plugin.seranking.prompt.auditErrors": "Vypiš nejzávažnější chyby z mého posledního auditu webu.",
  "marketplace.plugin.servicem8.tagline": "Zakázky v terénu",
  "marketplace.plugin.servicem8.description":
    "ServiceM8 umožňuje agentům vyhledávat a aktualizovat zakázky, klienty, cenové nabídky a harmonogramy v účtu ServiceM8 přihlášeného uživatele.",
  "marketplace.plugin.servicem8.app":
    "Zakázky, klienti, cenové nabídky a plánování přes server MCP služby ServiceM8 s přihlášením v prohlížeči.",
  "marketplace.plugin.servicem8.prompt.tomorrow": "Které zakázky jsou naplánované na zítra?",
  "marketplace.plugin.servicem8.prompt.openQuotes":
    "Vypiš cenové nabídky odeslané tento měsíc, které ještě nebyly přijaty.",
  "marketplace.plugin.servicem8.prompt.jobNote":
    "Připrav poznámku k zakázce instalatérské opravy na adrese 12 King Street.",
  "marketplace.plugin.smartlead.tagline": "Kampaně studených e-mailů",
  "marketplace.plugin.smartlead.description":
    "Smartlead umožňuje agentům číst a spravovat e-mailové kampaně, leady a odesílací účty a kontrolovat statistiky kampaní a doručitelnost v účtu Smartlead přihlášeného uživatele.",
  "marketplace.plugin.smartlead.app":
    "Kampaně, leady a doručitelnost přes server MCP služby Smartlead s přihlášením v prohlížeči.",
  "marketplace.plugin.smartlead.prompt.replyRates": "Které kampaně měly minulý týden nejvyšší míru odpovědí?",
  "marketplace.plugin.smartlead.prompt.warmup": "Které z mých e-mailových účtů mají potíže se zahříváním?",
  "marketplace.plugin.smartlead.prompt.draftSequence":
    "Připrav tříkrokovou navazující sekvenci pro novou kampaň, ale nespouštěj ji.",
  "marketplace.plugin.snaptrade.tagline": "Data makléřského portfolia",
  "marketplace.plugin.snaptrade.description":
    "SnapTrade umožňuje agentům číst zůstatky, pozice, pokyny a aktivitu účtu z makléřských účtů, které přihlášený uživatel připojí ke SnapTrade. Tento server je jen pro čtení a nemůže zadávat obchody.",
  "marketplace.plugin.snaptrade.app":
    "Zůstatky, pozice, pokyny a aktivita přes server MCP služby SnapTrade s přihlášením v prohlížeči.",
  "marketplace.plugin.snaptrade.prompt.positions": "Shrň moje pozice napříč všemi připojenými makléřskými účty.",
  "marketplace.plugin.snaptrade.prompt.balances": "Kolik hotovosti je na každém z mých makléřských účtů?",
  "marketplace.plugin.snaptrade.prompt.activity": "Jaké dividendy jsem obdržel minulý měsíc?",
  "marketplace.plugin.sonarqube.tagline": "Kvalita kódu a bezpečnostní problémy",
  "marketplace.plugin.sonarqube.description":
    "SonarQube Cloud umožňuje agentům číst problémy, bezpečnostní rizika, stav quality gate a metriky projektů v organizacích přihlášeného uživatele. Tato adresa je pro region EU služby SonarQube Cloud.",
  "marketplace.plugin.sonarqube.app":
    "Problémy, bezpečnostní rizika a quality gate přes server MCP služby SonarQube Cloud s přihlášením v prohlížeči.",
  "marketplace.plugin.sonarqube.prompt.qualityGate": "Prošla quality gate na větvi main mého projektu?",
  "marketplace.plugin.sonarqube.prompt.criticalIssues":
    "Vypiš kritické problémy v mém projektu, které jsou stále otevřené.",
  "marketplace.plugin.sonarqube.prompt.hotspot":
    "Vysvětli nejnovější bezpečnostní riziko v mém projektu a navrhni opravu.",
  "marketplace.plugin.spacefast.tagline": "Zveřejňování stránek jako Spaces",
  "marketplace.plugin.spacefast.description":
    "Spacefast umožňuje agentům zveřejňovat weby, sestavy a přehledy jako Spaces a vypisovat i aktualizovat Spaces přihlášeného uživatele.",
  "marketplace.plugin.spacefast.app":
    "Zveřejňování a aktualizace Spaces přes server MCP služby Spacefast s přihlášením v prohlížeči.",
  "marketplace.plugin.spacefast.prompt.publishReport": "Zveřejni tuto zprávu jako Space.",
  "marketplace.plugin.spacefast.prompt.listSpaces": "Vypiš moje Spaces a kdy byl každý naposledy aktualizován.",
  "marketplace.plugin.spacefast.prompt.bakerySite":
    "Vytvoř jednostránkový web pro moji pekárnu a zveřejni ho jako Space.",
  "marketplace.plugin.speko.tagline": "Hlasoví AI agenti",
  "marketplace.plugin.speko.description":
    "Speko umožňuje agentům vytvářet a spravovat hlasové AI agenty a číst jejich hovory, relace, znalostní báze a vyhodnocení v účtu Speko přihlášeného uživatele.",
  "marketplace.plugin.speko.app":
    "Hlasoví agenti, hovory a znalostní báze přes server MCP služby Speko s přihlášením v prohlížeči.",
  "marketplace.plugin.speko.prompt.listAgents": "Vypiš moje hlasové agenty a jejich telefonní čísla.",
  "marketplace.plugin.speko.prompt.todayCalls": "Shrň hovory, které dnes vyřídil můj agent podpory.",
  "marketplace.plugin.speko.prompt.draftPrompt":
    "Navrhni systémový prompt pro hlasového agenta, který objednává pacienty k zubaři.",
  "marketplace.plugin.square.tagline": "Platby, objednávky a katalog",
  "marketplace.plugin.square.description":
    "Square umožňuje agentům číst a spravovat platby, objednávky, položky katalogu, zákazníky a zásoby v účtu Square přihlášeného prodejce.",
  "marketplace.plugin.square.app":
    "Platby, objednávky, katalog a zákazníci přes server MCP služby Square s přihlášením v prohlížeči.",
  "marketplace.plugin.square.prompt.sales": "Jaké byly moje celkové tržby včera?",
  "marketplace.plugin.square.prompt.lowStock": "Které položky v katalogu docházejí na skladě?",
  "marketplace.plugin.square.prompt.regulars": "Kteří zákazníci nás tento měsíc navštívili více než pětkrát?",
  "marketplace.plugin.statsig.tagline": "Přepínače funkcí a experimenty",
  "marketplace.plugin.statsig.description":
    "Statsig umožňuje agentům vyhledávat přepínače funkcí, dynamické konfigurace, experimenty a metriky v projektu Statsig a navrhovat změny, na které se stále vztahují pravidla kontroly projektu. Každý uživatel se přihlásí ke svému účtu Statsig v prohlížeči.",
  "marketplace.plugin.statsig.app":
    "Vyhledávání a úpravy přepínačů funkcí, experimentů a metrik přes server MCP služby Statsig s přihlášením v prohlížeči.",
  "marketplace.plugin.statsig.prompt.staleGates":
    "Které přepínače funkcí jsou plně nasazené déle než měsíc a dají se uklidit?",
  "marketplace.plugin.statsig.prompt.experimentResults": "Shrň dosavadní výsledky experimentu v pokladně.",
  "marketplace.plugin.statsig.prompt.gateDraft":
    "Navrhni nový přepínač funkcí pro beta stránku vyhledávání cílený pouze na interní uživatele.",
  "marketplace.plugin.sunsama.tagline": "Denní plánování a úkoly",
  "marketplace.plugin.sunsama.description":
    "Sunsama umožňuje agentům číst denní plán, vytvářet a upravovat úkoly i podúkoly a organizovat je do kanálů. Každý uživatel se přihlásí ke svému účtu Sunsama v prohlížeči.",
  "marketplace.plugin.sunsama.app":
    "Denní plán a správa úkolů a podúkolů přes server MCP služby Sunsama s přihlášením v prohlížeči.",
  "marketplace.plugin.sunsama.prompt.today": "Co mám v plánu na dnešek a kolik času je naplánováno?",
  "marketplace.plugin.sunsama.prompt.backlog": "Které úkoly v mém backlogu nemají časový odhad?",
  "marketplace.plugin.sunsama.prompt.addTask":
    "Přidej na zítřek úkol zkontrolovat čtvrtletní rozpočet s odhadem 30 minut.",
  "marketplace.plugin.superhuman.tagline": "E-mail a kalendář",
  "marketplace.plugin.superhuman.description":
    "Superhuman Mail umožňuje agentům prohledávat doručenou poštu, číst vlákna, psát koncepty odpovědí a vyhledávat události v kalendáři v přihlášeném účtu Superhuman. Koncepty se zobrazí v Superhuman Mail ke kontrole uživatele.",
  "marketplace.plugin.superhuman.app":
    "Prohledávání schránky, čtení vláken, koncepty odpovědí a kalendář přes server MCP služby Superhuman s přihlášením v prohlížeči.",
  "marketplace.plugin.superhuman.prompt.inboxSummary":
    "Shrň nepřečtené e-maily z dnešního rána, které vyžadují odpověď.",
  "marketplace.plugin.superhuman.prompt.findThread": "Najdi nejnovější vlákno s designovou agenturou o datu spuštění.",
  "marketplace.plugin.superhuman.prompt.draftReply":
    "Připrav koncept odpovědi Anně s návrhem schůzky na čtvrtek odpoledne.",
  "marketplace.plugin.superme.tagline": "Rady od zkušených odborníků",
  "marketplace.plugin.superme.description":
    "SuperMe umožňuje agentům klást otázky AI profilům, které odborníci trénují na vlastních textech a práci, a získávat odpovědi založené na jejich zkušenostech. Každý uživatel se přihlásí ke svému účtu SuperMe v prohlížeči.",
  "marketplace.plugin.superme.app":
    "Dotazy na AI profily odborníků přes server MCP služby SuperMe s přihlášením v prohlížeči.",
  "marketplace.plugin.superme.prompt.pricingAdvice":
    "Zeptej se lidí, kteří vedli B2B startupy, jak nastavili své první ceny.",
  "marketplace.plugin.superme.prompt.hiring":
    "Co říkají zkušení engineering manažeři o náboru prvního platformového inženýra?",
  "marketplace.plugin.superme.prompt.fundraise":
    "Najdi lidi, kteří získali seed investici, a shrň jejich rady k aktualizacím pro investory.",
  "marketplace.plugin.supermemory.tagline": "Paměť napříč konverzacemi",
  "marketplace.plugin.supermemory.description":
    "Supermemory umožňuje agentům ukládat fakta a preference a později je vyvolávat v jiných konverzacích a nástrojích. Každý uživatel se přihlásí ke svému účtu Supermemory v prohlížeči.",
  "marketplace.plugin.supermemory.app":
    "Ukládání a vyvolávání paměti přes server MCP služby Supermemory s přihlášením v prohlížeči.",
  "marketplace.plugin.supermemory.prompt.recall": "Co si pamatuješ o mých preferencích pro revize kódu?",
  "marketplace.plugin.supermemory.prompt.save":
    "Zapamatuj si, že staging databáze se příští týden přesouvá do nového regionu.",
  "marketplace.plugin.supermemory.prompt.project": "Co jsme minulý měsíc rozhodli ohledně projektu zaškolení?",
  "marketplace.plugin.svelte.tagline": "Dokumentace Svelte a SvelteKit",
  "marketplace.plugin.svelte.description":
    "Svelte poskytuje agentům aktuální dokumentaci Svelte 5 a SvelteKit, kontroluje komponenty Svelte z hlediska chyb a vytváří odkazy na Playground. Nevyžaduje účet ani klíč.",
  "marketplace.plugin.svelte.app":
    "Dokumentace Svelte, kontrola komponent a odkazy na Playground přes server MCP služby Svelte bez přihlášení.",
  "marketplace.plugin.svelte.prompt.runes": "Jak migruji tuto komponentu ze stores na runes?",
  "marketplace.plugin.svelte.prompt.autofix": "Zkontroluj tuto komponentu Svelte na problémy a navrhni opravy.",
  "marketplace.plugin.svelte.prompt.load": "Jak načtu data na serveru na stránce SvelteKit?",
  "marketplace.plugin.syncro.tagline": "MSP tikety a majetek",
  "marketplace.plugin.syncro.description":
    "Syncro umožňuje agentům číst a aktualizovat tikety, zákazníky, zařízení a faktury v účtu Syncro PSA a RMM. Každý uživatel se přihlásí ke svému účtu Syncro v prohlížeči.",
  "marketplace.plugin.syncro.app":
    "Přístup k tiketům, zákazníkům, zařízením a fakturám přes server MCP služby Syncro s přihlášením v prohlížeči.",
  "marketplace.plugin.syncro.prompt.openTickets": "Které otevřené tikety nebyly tři dny aktualizovány?",
  "marketplace.plugin.syncro.prompt.customerAssets": "Vypiš zařízení zákazníka Acme Dental a jejich poslední hlášení.",
  "marketplace.plugin.syncro.prompt.ticketNote": "Připrav k tiketu s tiskárnou poznámku shrnující dosavadní kroky.",
  "marketplace.plugin.tableau.tagline": "Analytika Tableau Cloud",
  "marketplace.plugin.tableau.description":
    "Tableau umožňuje agentům vyhledávat publikované zdroje dat, dotazovat je a číst sešity, zobrazení a metriky Pulse v Tableau Cloud s oprávněními přihlášeného uživatele. Každý uživatel se přihlásí na svůj web Tableau Cloud v prohlížeči.",
  "marketplace.plugin.tableau.app":
    "Dotazy na zdroje dat, vyhledávání sešitů a zobrazení a metriky Pulse přes server MCP služby Tableau s přihlášením v prohlížeči.",
  "marketplace.plugin.tableau.prompt.salesRegion":
    "Který region měl v datovém zdroji Superstore minulé čtvrtletí nejvyšší prodeje?",
  "marketplace.plugin.tableau.prompt.findDashboard": "Najdi přehledy o odchodu zákazníků a řekni mi, kdo je vlastní.",
  "marketplace.plugin.tableau.prompt.metricTrend":
    "Jak se za poslední měsíc změnila metrika týdně aktivních uživatelů?",
  "marketplace.plugin.tavily.tagline": "Webové vyhledávání pro agenty",
  "marketplace.plugin.tavily.description":
    "Tavily umožňuje agentům prohledávat web, extrahovat obsah stránek a procházet či mapovat weby. Každý uživatel se přihlásí ke svému účtu Tavily v prohlížeči a vyhledávání spotřebovávají kredity tohoto účtu.",
  "marketplace.plugin.tavily.app":
    "Webové vyhledávání, extrakce stránek a procházení webů přes server MCP služby Tavily s přihlášením v prohlížeči.",
  "marketplace.plugin.tavily.prompt.news": "Vyhledej zprávy z tohoto týdne o regulaci AI v EU a shrň je včetně zdrojů.",
  "marketplace.plugin.tavily.prompt.extract": "Extrahuj ceníkovou tabulku z ceníkové stránky dodavatele.",
  "marketplace.plugin.tavily.prompt.siteMap": "Zmapuj web s dokumentací a vypiš stránky o ověřování.",
  "marketplace.plugin.tessie.tagline": "Data vozidel Tesla",
  "marketplace.plugin.tessie.description":
    "Tessie umožňuje agentům číst stav vozidel Tesla uživatele, jako je baterie, nabíjení, poloha a historie jízd, a posílat příkazy vozidlu, které účet dovoluje. Každý uživatel se připojuje pomocí přístupového tokenu ze svého účtu Tessie. Token dokáže vozidla ovládat, proto ho dávejte pouze agentům, kterým důvěřujete.",
  "marketplace.plugin.tessie.app":
    "Stav vozidla, historie jízd a příkazy vozidlu přes server MCP služby Tessie s přístupovým tokenem.",
  "marketplace.plugin.tessie.prompt.battery": "Jaký je právě teď stav baterie a dojezd mého auta?",
  "marketplace.plugin.tessie.prompt.drives":
    "Shrň moje jízdy z minulého týdne včetně vzdálenosti a spotřebované energie.",
  "marketplace.plugin.tessie.prompt.charging": "Kolik jsem tento měsíc nabil doma?",
  "marketplace.plugin.tinyfish.tagline": "Webové vyhledávání a prohlížení",
  "marketplace.plugin.tinyfish.description":
    "TinyFish umožňuje agentům prohledávat web, načítat stránky a spouštět prohlížečové agenty, kteří procházejí weby a extrahují data. Každý uživatel se přihlásí ke svému účtu TinyFish v prohlížeči a běhy prohlížeče i agentů spotřebovávají kredity tohoto účtu.",
  "marketplace.plugin.tinyfish.app":
    "Webové vyhledávání, načítání stránek a prohlížečoví agenti přes server MCP služby TinyFish s přihlášením v prohlížeči.",
  "marketplace.plugin.tinyfish.prompt.comparePrices":
    "Porovnej uvedené ceny tohoto modelu notebooku na třech e-shopech.",
  "marketplace.plugin.tinyfish.prompt.extractList":
    "Sesbírej názvy a data nadcházejících akcí z tohoto konferenčního webu.",
  "marketplace.plugin.tinyfish.prompt.search": "Vyhledej nedávné recenze polohovacích stolů a shrň je.",
  "marketplace.plugin.tradingview.tagline": "Tržní data a analytika",
  "marketplace.plugin.tradingview.description":
    "TradingView umožňuje agentům číst tržní data a analýzy pro symboly, například ceny a technické indikátory, pomocí přihlášeného účtu TradingView. Nezadává obchody.",
  "marketplace.plugin.tradingview.app":
    "Tržní data a technická analýza přes server MCP služby TradingView s přihlášením v prohlížeči.",
  "marketplace.plugin.tradingview.prompt.symbolOverview": "Dej mi přehled cenového vývoje AAPL za poslední měsíc.",
  "marketplace.plugin.tradingview.prompt.indicators": "Co ukazují RSI a klouzavé průměry pro BTCUSD na denním grafu?",
  "marketplace.plugin.tradingview.prompt.compare":
    "Porovnej letošní výkonnost indexů S&P 500 a Nasdaq 100 od začátku roku.",
  "marketplace.plugin.transcriptapi.tagline": "Přepisy videí YouTube",
  "marketplace.plugin.transcriptapi.description":
    "TranscriptAPI umožňuje agentům získávat přepisy videí na YouTube a vyhledávat videa i kanály na YouTube. Každý uživatel se přihlásí ke svému účtu TranscriptAPI v prohlížeči a požadavky spotřebovávají kredity tohoto účtu.",
  "marketplace.plugin.transcriptapi.app":
    "Přepisy YouTube a vyhledávání videí přes server MCP služby TranscriptAPI s přihlášením v prohlížeči.",
  "marketplace.plugin.transcriptapi.prompt.summarizeVideo": "Získej přepis tohoto videa na YouTube a shrň hlavní body.",
  "marketplace.plugin.transcriptapi.prompt.quotes":
    "Najdi v této přednášce s časovými značkami, co řečník říká o cenách.",
  "marketplace.plugin.transcriptapi.prompt.channelVideos": "Vypiš nejnovější videa tohoto kanálu a jejich témata.",
  "marketplace.plugin.truthifi.tagline": "Přehledy investičních účtů",
  "marketplace.plugin.truthifi.description":
    "Truthifi umožňuje agentům číst propojené investiční účty, držená aktiva, poplatky a výkonnost uživatele. Přístup je jen pro čtení a každý uživatel se přihlásí ke svému účtu Truthifi v prohlížeči.",
  "marketplace.plugin.truthifi.app":
    "Data investičních účtů jen pro čtení přes server MCP služby Truthifi s přihlášením v prohlížeči.",
  "marketplace.plugin.truthifi.prompt.allocation": "Jaká je moje aktuální alokace aktiv napříč všemi účty?",
  "marketplace.plugin.truthifi.prompt.fees": "Které z mých fondů mají nejvyšší poplatky?",
  "marketplace.plugin.truthifi.prompt.performance": "Jak si moje portfolio vedlo letos oproti loňsku?",
  "marketplace.plugin.turso.tagline": "Databáze Turso Cloud",
  "marketplace.plugin.turso.description":
    "Turso umožňuje agentům vypisovat a spravovat databáze v účtu Turso Cloud a spouštět nad nimi SQL. Každý uživatel se přihlásí ke svému účtu Turso v prohlížeči.",
  "marketplace.plugin.turso.app":
    "Správa databází a dotazy SQL přes server MCP služby Turso s přihlášením v prohlížeči.",
  "marketplace.plugin.turso.prompt.listDbs": "Vypiš moje databáze Turso a regiony, ve kterých běží.",
  "marketplace.plugin.turso.prompt.schema": "Ukaž schéma tabulek v aplikační databázi.",
  "marketplace.plugin.turso.prompt.query":
    "Kolik uživatelů se podle tabulky users zaregistrovalo za posledních sedm dní?",
  "marketplace.plugin.twilioDocs.tagline": "Dokumentace Twilio API",
  "marketplace.plugin.twilioDocs.description":
    "Twilio Docs umožňuje agentům prohledávat dokumentaci Twilio a číst úplná schémata parametrů pro operace Twilio API, jako jsou Messaging, Voice a Verify. Nevyžaduje účet ani klíč.",
  "marketplace.plugin.twilioDocs.app":
    "Vyhledávání v dokumentaci a schématech API přes server MCP služby Twilio bez přihlášení.",
  "marketplace.plugin.twilioDocs.prompt.sendSms":
    "Jaké parametry potřebuje Twilio API k odeslání SMS se zpětným voláním stavu?",
  "marketplace.plugin.twilioDocs.prompt.verify": "Jak spustím a ověřím ověření telefonu pomocí Twilio Verify?",
  "marketplace.plugin.twilioDocs.prompt.a2p": "Co potřebuji k registraci pro zprávy A2P 10DLC v USA?",
  "marketplace.plugin.typeform.tagline": "Formuláře a odpovědi",
  "marketplace.plugin.typeform.description":
    "Typeform umožňuje agentům vytvářet a upravovat formuláře a číst i analyzovat odpovědi na formuláře v přihlášeném účtu. Každý uživatel se přihlásí ke svému účtu Typeform v prohlížeči.",
  "marketplace.plugin.typeform.app":
    "Tvorba formulářů a analýza odpovědí přes server MCP služby Typeform s přihlášením v prohlížeči.",
  "marketplace.plugin.typeform.prompt.summarizeResponses":
    "Shrň odpovědi z formuláře zpětné vazby zákazníků za tento měsíc.",
  "marketplace.plugin.typeform.prompt.draftForm": "Navrhni registrační formulář na akci s pěti otázkami.",
  "marketplace.plugin.typeform.prompt.lowScores": "Kteří respondenti dali hodnocení pod 6 a co napsali?",
  "marketplace.plugin.typefully.tagline": "Koncepty příspěvků na sociální sítě",
  "marketplace.plugin.typefully.description":
    "Typefully umožňuje agentům psát a upravovat koncepty, spravovat frontu příspěvků a plánovat příspěvky pro sociální účty přihlášeného uživatele. Každý uživatel se přihlásí ke svému účtu Typefully v prohlížeči.",
  "marketplace.plugin.typefully.app":
    "Psaní konceptů, správa fronty a plánování přes server MCP služby Typefully s přihlášením v prohlížeči.",
  "marketplace.plugin.typefully.prompt.threadDraft":
    "Připrav z těchto poznámek k vydání vlákno o tom, co jsme tento týden dodali.",
  "marketplace.plugin.typefully.prompt.queue": "Jaké příspěvky mám ve frontě na příštích sedm dní?",
  "marketplace.plugin.typefully.prompt.rewrite": "Přepiš můj poslední koncept tak, aby byl kratší a jasnější.",
  "marketplace.plugin.ubersuggest.tagline": "SEO analýza klíčových slov",
  "marketplace.plugin.ubersuggest.description":
    "Ubersuggest umožňuje agentům číst návrhy klíčových slov, hledanost, návštěvnost domén, zpětné odkazy a data auditu webu. Přístup je jen pro čtení a každý uživatel se přihlásí ke svému účtu Ubersuggest v prohlížeči.",
  "marketplace.plugin.ubersuggest.app":
    "Data klíčových slov, návštěvnosti, zpětných odkazů a auditu webu přes server MCP služby NP Digital s přihlášením v prohlížeči.",
  "marketplace.plugin.ubersuggest.prompt.keywords":
    "Najdi návrhy klíčových slov pro software na řízení projektů včetně jejich hledanosti.",
  "marketplace.plugin.ubersuggest.prompt.competitor":
    "Jaké jsou nejnavštěvovanější stránky konkurenční domény podle odhadované návštěvnosti?",
  "marketplace.plugin.ubersuggest.prompt.backlinks": "Shrň zpětné odkazy mého webu a nejsilnější odkazující domény.",
  "marketplace.plugin.upwork.tagline": "Zakázky a specialisté na volné noze",
  "marketplace.plugin.upwork.description":
    "Upwork umožňuje agentům vyhledávat zakázky a freelancery, připravovat návrhy zadání zakázek a kontrolovat nabídky i smlouvy v přihlášeném účtu Upwork. Každý uživatel se přihlásí ke svému účtu Upwork v prohlížeči.",
  "marketplace.plugin.upwork.app":
    "Vyhledávání zakázek a specialistů, koncepty zadání a kontrola nabídek přes server MCP služby Upwork s přihlášením v prohlížeči.",
  "marketplace.plugin.upwork.prompt.findTalent":
    "Najdi nezávislé vývojáře Reactu se skvělým hodnocením a sazbou pod 80 USD za hodinu.",
  "marketplace.plugin.upwork.prompt.draftJob": "Připrav zadání zakázky pro dvoutýdenní projekt návrhu loga.",
  "marketplace.plugin.upwork.prompt.proposals": "Shrň nabídky k mé zakázce zadávání dat a seřaď je.",
  "marketplace.plugin.videogen.tagline": "Tvorba videí pomocí AI",
  "marketplace.plugin.videogen.description":
    "VideoGen umožňuje agentům vytvářet videa, obrázky, komentáře a hudbu ze scénáře nebo zadání v přihlášeném účtu VideoGen. Každý uživatel se přihlásí ke svému účtu VideoGen v prohlížeči.",
  "marketplace.plugin.videogen.app":
    "Generování videí, obrázků a komentářů přes server MCP služby VideoGen s přihlášením v prohlížeči.",
  "marketplace.plugin.videogen.prompt.explainer": "Vytvoř 60sekundové vysvětlující video z tohoto popisu produktu.",
  "marketplace.plugin.videogen.prompt.voiceover": "Vytvoř komentář k tomuto scénáři klidným a zřetelným hlasem.",
  "marketplace.plugin.videogen.prompt.socialClip":
    "Přeměň tento blogový příspěvek v krátké vertikální video na sociální sítě.",
  "marketplace.plugin.vidiq.tagline": "Výzkum a analytika pro YouTube",
  "marketplace.plugin.vidiq.description":
    "vidIQ umožňuje agentům číst statistiky kanálů a videí na YouTube, data klíčových slov a trendy. Přístup je jen pro čtení a každý uživatel se přihlásí ke svému účtu vidIQ v prohlížeči.",
  "marketplace.plugin.vidiq.app":
    "Analytika kanálu YouTube a analýza klíčových slov přes server MCP služby vidIQ s přihlášením v prohlížeči.",
  "marketplace.plugin.vidiq.prompt.topVideos": "Která moje videa získala za posledních 90 dní nejvíce zhlédnutí?",
  "marketplace.plugin.vidiq.prompt.keywords":
    "Najdi návrhy klíčových slov pro video o domácím espressu včetně jejich konkurence.",
  "marketplace.plugin.vidiq.prompt.competitors": "Porovnej růst mého kanálu se dvěma podobnými kanály.",
  "marketplace.plugin.webflow.tagline": "Weby a obsah CMS",
  "marketplace.plugin.webflow.description":
    "Webflow umožňuje agentům číst a aktualizovat weby, stránky a kolekce CMS v pracovních prostorech Webflow, které přihlášený uživatel autorizuje. Každý uživatel se přihlásí ke svému účtu Webflow v prohlížeči.",
  "marketplace.plugin.webflow.app":
    "Správa webů, stránek a CMS přes server MCP služby Webflow s přihlášením v prohlížeči.",
  "marketplace.plugin.webflow.prompt.cmsItems": "Vypiš koncepty v kolekci blogu a kdy byly naposledy upraveny.",
  "marketplace.plugin.webflow.prompt.seoCheck": "Které stránky na mém webu nemají meta popis?",
  "marketplace.plugin.webflow.prompt.draftPost": "Vytvoř v CMS z těchto poznámek koncept blogového příspěvku.",
  "marketplace.plugin.wellnessproject.tagline": "Fitness a zdravotní data",
  "marketplace.plugin.wellnessproject.description":
    "Wellness Project umožňuje agentům číst a zapisovat tréninky, stravu, spánek, tělesné metriky a data z nositelných zařízení v přihlášeném účtu. Každý uživatel se přihlásí ke svému účtu Wellness Project v prohlížeči.",
  "marketplace.plugin.wellnessproject.app":
    "Data o trénincích, stravě, spánku a nositelných zařízeních přes server MCP služby Wellness Project s přihlášením v prohlížeči.",
  "marketplace.plugin.wellnessproject.prompt.trainingWeek":
    "Shrň můj tréninkový objem za tento týden ve srovnání s minulým týdnem.",
  "marketplace.plugin.wellnessproject.prompt.sleepTrend": "Jak se za poslední měsíc změnil můj spánek?",
  "marketplace.plugin.wellnessproject.prompt.logWorkout": "Zapiš dnešní trénink: 5 sérií po 5 dřepech se 100 kg.",
  "marketplace.plugin.whop.tagline": "Digitální produkty a členství",
  "marketplace.plugin.whop.description":
    "Whop umožňuje agentům číst a měnit ostrá data v přihlášeném účtu Whop, například produkty, členství a platby, a prohledávat vývojářskou dokumentaci Whop. Každý uživatel se přihlásí ke svému účtu Whop v prohlížeči.",
  "marketplace.plugin.whop.app":
    "Ostrá data Whop a vyhledávání v dokumentaci přes server MCP služby Whop s přihlášením v prohlížeči.",
  "marketplace.plugin.whop.prompt.members": "Kolik aktivních členství má každý z mých produktů?",
  "marketplace.plugin.whop.prompt.revenue": "Shrň platby za posledních 30 dní podle produktu.",
  "marketplace.plugin.whop.prompt.apiDocs": "Jak ve své aplikaci ověřím webhook Whop? Podívej se do dokumentace.",
  "marketplace.plugin.windsor.tagline": "Marketingová data z mnoha zdrojů",
  "marketplace.plugin.windsor.description":
    "Windsor.ai umožňuje agentům dotazovat marketingová a analytická data ze zdrojů připojených k účtu Windsor.ai uživatele, jako jsou Google Ads, Meta Ads, GA4 a HubSpot. Každý uživatel se přihlásí ke svému účtu Windsor.ai v prohlížeči.",
  "marketplace.plugin.windsor.app":
    "Dotazy na marketingová a analytická data přes server MCP služby Windsor.ai s přihlášením v prohlížeči.",
  "marketplace.plugin.windsor.prompt.adSpend":
    "Porovnej útratu za reklamu a konverze v Google Ads a Meta Ads za minulý měsíc.",
  "marketplace.plugin.windsor.prompt.campaigns": "Které kampaně měly v tomto čtvrtletí nejvyšší cenu za akvizici?",
  "marketplace.plugin.windsor.prompt.traffic": "Shrň relace GA4 podle kanálů za posledních 30 dní.",
  "marketplace.plugin.withings.tagline": "Zdravotní měření",
  "marketplace.plugin.withings.description":
    "Withings umožňuje agentům číst hmotnost, složení těla, krevní tlak, spánek a aktivitu uživatele a po schválení uživatelem zapisovat měření. Vyžaduje aktivní členství Withings+ a každý uživatel se přihlásí ke svému účtu Withings v prohlížeči.",
  "marketplace.plugin.withings.app":
    "Data o hmotnosti, krevním tlaku, spánku a aktivitě přes server MCP služby Withings s přihlášením v prohlížeči.",
  "marketplace.plugin.withings.prompt.weightTrend": "Jak se za poslední tři měsíce změnila moje hmotnost?",
  "marketplace.plugin.withings.prompt.bloodPressure":
    "Shrň pro mého lékaře naměřené hodnoty krevního tlaku za poslední měsíc.",
  "marketplace.plugin.withings.prompt.sleepSteps": "Spal jsem lépe ve dnech, kdy jsem ušel více než 8 000 kroků?",
  "marketplace.plugin.wix.tagline": "Weby Wix a vývojářská dokumentace",
  "marketplace.plugin.wix.description":
    "Wix umožňuje agentům prohledávat vývojářskou dokumentaci Wix, vypisovat weby v přihlášeném účtu a volat API služby Wix na vybraném webu. Každý uživatel se přihlásí ke svému účtu Wix v prohlížeči.",
  "marketplace.plugin.wix.app":
    "Vyhledávání v dokumentaci Wix, přehled webů a volání API webů přes server MCP služby Wix s přihlášením v prohlížeči.",
  "marketplace.plugin.wix.prompt.listSites": "Vypiš weby v mém účtu Wix a kdy byl každý naposledy publikován.",
  "marketplace.plugin.wix.prompt.apiDocs":
    "Jak pomocí Wix REST API dotazuji produkty v obchodě? Ukaž příklad požadavku.",
  "marketplace.plugin.wix.prompt.bookings": "Jaké služby Bookings můj web nabízí a kolik každá stojí?",
  "marketplace.plugin.wordpress.tagline": "Weby a příspěvky WordPress.com",
  "marketplace.plugin.wordpress.description":
    "WordPress.com umožňuje agentům číst příspěvky, stránky, komentáře a nastavení webu a připravovat obsah na webech přihlášeného účtu. Každý uživatel se přihlásí ke svému účtu WordPress.com v prohlížeči a vybere plný přístup nebo přístup jen pro čtení.",
  "marketplace.plugin.wordpress.app":
    "Přístup k webům, příspěvkům a komentářům přes server MCP služby WordPress.com s přihlášením v prohlížeči.",
  "marketplace.plugin.wordpress.prompt.recentPosts":
    "Vypiš mých deset nejnovějších příspěvků a jejich stav zveřejnění.",
  "marketplace.plugin.wordpress.prompt.comments": "Které komentáře na mém webu čekají na schválení?",
  "marketplace.plugin.wordpress.prompt.draftPost":
    "Připrav koncept příspěvku o naší jarní otevírací době, ale nezveřejňuj ho.",
  "marketplace.plugin.workable.tagline": "Náborová pipeline a HR",
  "marketplace.plugin.workable.description":
    "Workable umožňuje agentům vyhledávat pozice, kandidáty a fáze náboru a číst záznamy o zaměstnancích a dovolených v přihlášeném účtu. Oprávnění přihlášeného uživatele ve Workable omezují, co agent vidí a může dělat.",
  "marketplace.plugin.workable.app":
    "Přístup k pozicím, kandidátům a záznamům HR přes server MCP služby Workable s přihlášením v prohlížeči.",
  "marketplace.plugin.workable.prompt.openJobs": "Vypiš naše otevřené pozice a kolik kandidátů je v každé fázi.",
  "marketplace.plugin.workable.prompt.candidateSummary": "Shrň kandidáty ve fázi pohovorů na pozici backend vývojáře.",
  "marketplace.plugin.workable.prompt.timeOff": "Kdo z týmu má příští týden dovolenou?",
  "marketplace.plugin.workos.tagline": "Správa ověřování a SSO",
  "marketplace.plugin.workos.description":
    "WorkOS umožňuje agentům spravovat organizace, uživatele, připojení SSO a adresáře a kontrolovat nedávnou aktivitu přihlašování v přihlášeném pracovním prostoru WorkOS. Agent jedná s vlastní rolí uživatele v přehledu a ve výchozím nastavení používá prostředí sandbox.",
  "marketplace.plugin.workos.app":
    "Správa organizací, uživatelů, SSO a adresářů přes server MCP služby WorkOS s přihlášením v prohlížeči.",
  "marketplace.plugin.workos.prompt.draftSso": "Která připojení SSO jsou stále v konceptu a pro které organizace?",
  "marketplace.plugin.workos.prompt.directorySync": "Které adresáře se za poslední týden nesynchronizovaly?",
  "marketplace.plugin.workos.prompt.signInActivity": "Ukaž podezřelé pokusy o přihlášení za posledních 24 hodin.",
  "marketplace.plugin.wpvibe.tagline": "Správa vlastnoručně hostovaného WordPressu",
  "marketplace.plugin.wpvibe.description":
    "WPVibe umožňuje agentům číst a upravovat příspěvky, média, pole SEO, data WooCommerce a soubory šablony na vlastnoručně hostovaném webu WordPress, na kterém běží plugin WPVibe. Každý uživatel se přihlásí ke svému účtu WPVibe v prohlížeči a autorizuje svůj web.",
  "marketplace.plugin.wpvibe.app":
    "Přístup k obsahu WordPressu, médiím a obchodu přes server MCP služby WPVibe s přihlášením v prohlížeči.",
  "marketplace.plugin.wpvibe.prompt.seoAudit": "Které zveřejněné příspěvky nemají meta popis?",
  "marketplace.plugin.wpvibe.prompt.draftPage": "Připrav z těchto poznámek stránku O nás a ulož ji jako koncept.",
  "marketplace.plugin.wpvibe.prompt.lowStock": "Vypiš produkty WooCommerce, kterých je na skladě méně než pět kusů.",
  "marketplace.plugin.ynab.tagline": "Přehled rozpočtu a výdajů",
  "marketplace.plugin.ynab.description":
    "YNAB umožňuje agentům číst rozpočty, kategorie, účty a transakce přihlášeného účtu, aby mohli odpovídat na otázky ohledně výdajů a plánů. Každý uživatel se přihlásí ke svému účtu YNAB v prohlížeči.",
  "marketplace.plugin.ynab.app":
    "Vyhledávání rozpočtů, kategorií a transakcí přes server MCP služby YNAB s přihlášením v prohlížeči.",
  "marketplace.plugin.ynab.prompt.overspent": "Které kategorie jsou tento měsíc přečerpané?",
  "marketplace.plugin.ynab.prompt.dining": "Kolik jsem za poslední tři měsíce v každém měsíci utratil za jídlo venku?",
  "marketplace.plugin.ynab.prompt.uncategorized": "Vypiš transakce za poslední dva týdny, které nemají kategorii.",
  "marketplace.plugin.you.tagline": "Vyhledávání a výzkum na webu",
  "marketplace.plugin.you.description":
    "You.com umožňuje agentům prohledávat web, číst obsah stránek a provádět vícekrokový výzkum s citovanými zdroji. Každý uživatel se přihlásí ke svému účtu You.com v prohlížeči.",
  "marketplace.plugin.you.app":
    "Vyhledávání na webu, obsah stránek a výzkum přes server MCP služby You.com s přihlášením v prohlížeči.",
  "marketplace.plugin.you.prompt.news": "Co se tento měsíc změnilo v regulaci AI v EU? Cituj zdroje.",
  "marketplace.plugin.you.prompt.compare":
    "Porovnej aktuální ceny tří největších poskytovatelů spravovaného Postgresu.",
  "marketplace.plugin.you.prompt.readPage": "Přečti tento článek a shrň jeho hlavní tvrzení.",
  "marketplace.plugin.zapier.tagline": "Akce napříč připojenými aplikacemi",
  "marketplace.plugin.zapier.description":
    "Zapier umožňuje agentům spouštět akce v aplikacích, které přihlášený uživatel připojil v Zapieru, například najít řádek v tabulce nebo připravit koncept e-mailu. Každý uživatel se přihlásí ke svému účtu Zapier v prohlížeči a vybere akce, které agent může používat.",
  "marketplace.plugin.zapier.app":
    "Akce v připojených aplikacích přes server MCP služby Zapier s přihlášením v prohlížeči.",
  "marketplace.plugin.zapier.prompt.listActions": "Které akce Zapieru pro mě můžeš právě teď použít?",
  "marketplace.plugin.zapier.prompt.findRow": "Najdi řádek pro objednávku 1042 v mé tabulce objednávek.",
  "marketplace.plugin.zapier.prompt.draftEmail":
    "Připrav v Gmailu odpověď na poslední zprávu od designového týmu, ale neodesílej ji.",
  "marketplace.plugin.zoominfo.tagline": "B2B data o firmách a kontaktech",
  "marketplace.plugin.zoominfo.description":
    "ZoomInfo umožňuje agentům vyhledávat firmy a kontakty, obohacovat záznamy o účtech a hledat nákupní signály v datech ZoomInfo. Každý uživatel se přihlásí ke svému účtu ZoomInfo v prohlížeči a rozsah dat určuje tarif a oprávnění účtu.",
  "marketplace.plugin.zoominfo.app":
    "Vyhledávání a obohacování firem a kontaktů přes server MCP služby ZoomInfo s přihlášením v prohlížeči.",
  "marketplace.plugin.zoominfo.prompt.companyProfile":
    "Připrav profil Acme Robotics: velikost, odvětví a nedávné financování.",
  "marketplace.plugin.zoominfo.prompt.findContacts":
    "Najdi vedoucí IT v logistických firmách v Polsku s více než 500 zaměstnanci.",
  "marketplace.plugin.zoominfo.prompt.intent":
    "Které účty na mém seznamu projevují zájem o nástroje pro datové sklady?",
  "marketplace.plugin.figma.auth.desktopApp": "Desktopová aplikace Figma",
  "marketplace.plugin.openpanel.hint.mcpToken":
    "V OpenPanel otevřete Settings → API Clients: vytvořte klienta read nebo root a zkopírujte jeho token MCP.",
  "marketplace.plugin.coinmarketcap.hint.apiKey":
    "V CoinMarketCap otevřete API > Dashboard > API Keys a zkopírujte svůj klíč.",
  "marketplace.plugin.hevy.hint.apiKey":
    "Na hevy.com otevřete Settings > Developer a vytvořte klíč API. Vyžaduje Hevy Pro.",
  "marketplace.plugin.highlevel.hint.token":
    "Ve svém podúčtu HighLevel otevřete Settings > Private Integrations a vytvořte token.",
  "marketplace.plugin.highlevel.hint.locationId":
    "Ve svém podúčtu HighLevel otevřete Settings > Business Profile a zkopírujte Location ID.",
  "marketplace.plugin.hubspot.hint.serviceKey":
    "V HubSpotu otevřete Development > Keys > Service keys, vytvořte klíč s potřebnými rozsahy CRM a zkopírujte ho. Funguje také přístupový token soukromé aplikace.",
  "marketplace.plugin.tessie.hint.accessToken": "V Tessie otevřete Settings > Developer a vytvořte přístupový token.",
  "marketplace.plugin.outer.tagline": "Hostované aplikace s databází, přihlášením a e-mailem",
  "marketplace.plugin.outer.description":
    "Outer hostuje aplikace, které váš agent vytvoří, včetně databáze, přihlášení a e-mailu na odkazu, který můžete sdílet. Agent aplikaci vytvoří, napíše a nasadí její kód, zkontroluje protokoly a chyby a vrátí zpět chybnou změnu. Každý uživatel se přihlásí ke svému účtu Outer a agent pracuje pouze na aplikacích tohoto účtu. V těchto aplikacích získají agenti stejná práva jako účet uživatele. Mohou také mazat aplikace, obnovovat databázi ze zálohy, nastavovat tajné údaje aplikací a vlastní domény a přidávat spolupracovníky e-mailem.",
  "marketplace.plugin.outer.app":
    "Tvorba aplikací, změny kódu, nasazení, protokoly, data a návraty zpět přes server MCP služby Outer s přihlášením v prohlížeči.",
  "marketplace.plugin.outer.prompt.rsvpApp":
    "Vytvoř na Outeru stránku pro potvrzení účasti na mé narozeninové večeři a pošli mi odkaz.",
  "marketplace.plugin.outer.prompt.appErrors":
    "Zkontroluj moje aplikace na Outeru na chyby za poslední den a oprav, co najdeš.",
  "marketplace.plugin.outer.prompt.addSignIn":
    "Přidej do mé aplikace na Outeru přihlašování, aby přehled viděl jen můj tým.",
  "marketplace.plugin.plugent.tagline": "Analytika, reklamy, e-shopy a polské e-faktury",
  "marketplace.plugin.plugent.description":
    "Plugent propojuje vaše agenty se službami Google Analytics, Search Console, Google Ads, WooCommerce, Allegro, Shopify, BaseLinker, KSeF a dalšími firemními aplikacemi přes jeden server MCP. Přihlaste se ke svému účtu Plugent a připojte tam jednotlivé aplikace. Nástroje, které mění data, zůstávají vypnuté, dokud je v Plugentu nezapnete. Plugent uchovává přístupové klíče připojených aplikací a data, která si vaši agenti vyžádají, procházejí jeho servery.",
  "marketplace.plugin.plugent.app": "Firemní aplikace, které připojíte ve svém účtu Plugent.",
  "marketplace.plugin.plugent.prompt.traffic": "Porovnej návštěvnost našeho webu podle kanálů za tento a minulý týden.",
  "marketplace.plugin.plugent.prompt.orders": "Vypiš objednávky z e-shopu, které jsou zaplacené, ale ještě neodeslané.",
  "marketplace.plugin.plugent.prompt.invoices": "Shrň nákupní faktury za minulý měsíc z KSeF podle dodavatele.",
  "marketplace.plugin.customerioEu.tagline": "Data zákaznické komunikace",
  "marketplace.plugin.customerioEu.description":
    "Customer.io EU umožňuje agentům číst lidi, segmenty, kampaně, rozesílky a metriky zpráv v pracovních prostorech, které uživatel vybere. Každý uživatel se přihlásí ke svému účtu Customer.io v regionu EU v prohlížeči a správce musí pro účet nejprve zapnout MCP. Pro účet v regionu USA použijte aplikaci Customer.io.",
  "marketplace.plugin.customerioEu.app":
    "Lidé, segmenty, kampaně a metriky zpráv přes server MCP služby Customer.io EU s přihlášením v prohlížeči.",
  "marketplace.plugin.customerioEu.prompt.campaigns": "Jak si minulý měsíc vedly moje aktivní kampaně Customer.io?",
  "marketplace.plugin.customerioEu.prompt.segment": "Kolik lidí je v segmentu zkušebních uživatelů?",
  "marketplace.plugin.customerioEu.prompt.person": "Ukaž profil a nedávné zprávy tohoto zákazníka.",
  "marketplace.plugin.monid.tagline": "Placené nástroje pro webová, sociální a firemní data",
  "marketplace.plugin.monid.description":
    "Monid dává vašim agentům jedno místo pro vyhledávání a spouštění datových nástrojů od mnoha poskytovatelů, jako je webové vyhledávání, příspěvky ze sociálních sítí a firemní data. Přihlaste se ke svému účtu Monid. Vyhledávání a kontrola cen jsou zdarma. Každý placený nástroj, který agent spustí, čerpá zůstatek vašeho účtu Monid, proto se agenta nejprve zeptejte na cenu. Vaše požadavky procházejí přes Monid k poskytovateli nástroje.",
  "marketplace.plugin.monid.app":
    "Vyhledávání, kontrola cen a placená spuštění datových nástrojů přes server MCP služby Monid s přihlášením v prohlížeči.",
  "marketplace.plugin.monid.prompt.price":
    "Najdi přes Monid nástroj, který čte příspěvky z X, a řekni mi jeho cenu. Nespouštěj ho.",
  "marketplace.plugin.monid.prompt.posts":
    "Najdi přes Monid nedávné příspěvky na X o AI agentech a shrň je. Nejprve mi řekni cenu.",
  "marketplace.plugin.monid.prompt.tools": "Jaké nástroje pro firemní data má Monid a kolik každý z nich stojí?",
  "marketplace.auth.apiKey": "Klíč API",
  "marketplace.auth.personalApiKey": "Osobní klíč API",
  "marketplace.auth.createKey": "Vytvořit klíč",
  "marketplace.auth.mcpToken": "Token MCP",
  "marketplace.auth.getToken": "Získat token",
  "marketplace.auth.privateIntegrationToken": "Token Private Integration",
  "marketplace.auth.createToken": "Vytvořit token",
  "marketplace.auth.locationId": "Location ID",
  "marketplace.auth.serviceKey": "Servisní klíč",
  "marketplace.auth.accessToken": "Přístupový token",

  "marketplace.skill.doc": "SKILL.md",
  "marketplace.try.in": "Vyzkoušet v {name}",

  "marketplace.skills.yours": "Vaše dovednosti",
  "marketplace.skills.seeAll": "Zobrazit vše",
  "marketplace.skills.seeAllName": "Zobrazit vše: {name}",
  "marketplace.skills.none": "Žádný agent zatím nemá žádnou dovednost.",
  "marketplace.skills.noneHint": "Dovednost naučí agenta jeden úkol. Přidejte některou níže nebo vytvořte vlastní.",
  "marketplace.skills.sourceLabel": "Zdroj",
  "marketplace.skills.source.all": "Vše",
  "marketplace.skills.source.verified": "Ověřené",
  "marketplace.skills.source.public": "Veřejné",
  "marketplace.skills.source.verifiedLong": "Ověřeno OpenBot",
  "marketplace.skills.source.publicLong": "Zkontrolováno OpenBot",
  "marketplace.skills.sortLabel": "Seřadit",
  "marketplace.skills.sortName": "Seřadit: {name}",
  "marketplace.skills.sort.installs": "Nejpoužívanější",
  "marketplace.skills.sort.updated": "Nedávno aktualizované",
  "marketplace.skills.sort.name": "Název",
  "marketplace.skills.featured": "Doporučené",
  "marketplace.skills.all": "Všechny dovednosti",
  "marketplace.skills.count": {
    one: "{count} dovednost",
    few: "{count} dovednosti",
    many: "{count} dovednosti",
    other: "{count} dovedností",
  },
  "marketplace.skills.searchIn": "Hledat v {name}",
  "marketplace.skills.missing": "Tato dovednost není na Marketplace.",
  "marketplace.skills.state.off": "Vypnuto",
  "marketplace.skills.state.repair": "Vyžaduje opravu",
  "marketplace.skills.state.update": "Je dostupná aktualizace",
  "marketplace.skills.state.modified": "Upraveno vámi",
  "marketplace.skills.stateOn": "{state}: {agents}",
  "marketplace.skills.version": "Verze {version}",
  "marketplace.skills.origin.local": "Vytvořeno v tomto počítači",
  "marketplace.skills.origin.workspace": "Ve složce tohoto agenta",
  "marketplace.skills.origin.marketplace": "Z Marketplace · verze {version}",
  "marketplace.skills.origin.github": "Z GitHubu · {repository}",
  "marketplace.skills.github.search": "Hledejte nebo vložte odkaz na GitHub",
  "marketplace.skills.github.reading": "Hledání dovedností v repozitáři",
  "marketplace.skills.github.trust":
    "OpenBot dovednosti z GitHubu nekontroloval. Než dovednost přidáte, přečtěte si ji.",
  "marketplace.skills.github.source": "GitHub · {repository} na {commit}",
  "marketplace.skills.github.open": "GitHub",
  "marketplace.skills.github.openName": "Otevřít {repository} na GitHubu",
  "marketplace.skills.status.notAdded": "Nepřidáno",
  "marketplace.skills.status.on": "Zapnuto: {agents}",
  "marketplace.skills.status.newAgents": "U nových agentů",
  "marketplace.skills.agentCount": {
    one: "{count} agent",
    few: "{count} agenti",
    many: "{count} agenta",
    other: "{count} agentů",
  },
  "marketplace.skills.allAgents": "všichni agenti",
  "marketplace.skills.agentsTitle": "Agenti · {total}",
  "marketplace.skills.agents.search": "Hledat agenty",
  "marketplace.skills.agents.searchName": "Hledat agenty s dovedností {name}",
  "marketplace.skills.agents.noMatch": "Dotazu „{query}“ neodpovídá žádný agent.",
  "marketplace.skills.agents.removeAll": "Odebrat vše",
  "marketplace.skills.agents.removeAllName": {
    one: "Odebrat {name} od {count} agenta",
    few: "Odebrat {name} ode všech {count} agentů",
    many: "Odebrat {name} ode všech {count} agenta",
    other: "Odebrat {name} ode všech {count} agentů",
  },
  "marketplace.skills.agent.toggle": "{name} pro {agent}",
  "marketplace.skills.agent.remove": "Odebrat",
  "marketplace.skills.agent.removeName": "Odebrat {name} od {agent}",
  "marketplace.skills.add": "Přidat",
  "marketplace.skills.addName": "Přidat {name} agentům",
  "marketplace.skills.addToAgents": "Přidat agentům",
  "marketplace.skills.onOf": "U {have} z {total}",
  "marketplace.skills.chooseAgents": "Dovednost {name} je zapnutá: {agents}. Vybrat agenty",
  "marketplace.skills.newAgents.choice": "Přidat také novým agentům",
  "marketplace.skills.newAgents.title": "Noví agenti",
  "marketplace.skills.newAgents.description": "Agenti vytvoření později získají tuto dovednost",
  "marketplace.skills.newAgents.inline": "noví agenti",
  "marketplace.skills.newAgents.removeName": "Odebrat {name} z nových agentů",
  "marketplace.skills.dialog.list": "Agenti s dovedností {name}",
  "marketplace.skills.dialog.search": {
    one: "Hledat {count} agenta",
    few: "Hledat mezi {count} agenty",
    many: "Hledat mezi {count} agenta",
    other: "Hledat mezi {count} agenty",
  },
  "marketplace.skills.dialog.all": {
    one: "{count} agent (všichni)",
    few: "Všichni {count} agenti",
    many: "Všech {count} agenta",
    other: "Všech {count} agentů",
  },
  "marketplace.skills.dialog.allMatches": {
    one: "{count} výsledek (vše)",
    few: "Všechny {count} výsledky",
    many: "Všech {count} výsledku",
    other: "Všech {count} výsledků",
  },
  "marketplace.skills.dialog.checked": "{checked} z {total}",
  "marketplace.skills.dialog.save": "Uložit",
  "marketplace.skills.dialog.saveBoth": "Uložit: přidat {added}, odebrat {removed}",
  "marketplace.skills.dialog.addTo": "Přidat: {agents}",
  "marketplace.skills.dialog.removeFrom": "Odebrat: {agents}",
  "marketplace.skills.dialog.full": "Dosažen limit dovedností",
  "marketplace.skills.dialog.unread": "Dovednosti nebyly načteny",
  "marketplace.skills.local.gone": "Tuto dovednost teď nemá žádný agent.",
  "marketplace.skills.library.deleteTitle": "Smazat z knihovny",
  "marketplace.skills.library.deleteDescription":
    "Smaže tuto dovednost z knihovny dovedností. Agenti, kteří ji mají, o ni také přijdou.",
  "marketplace.skills.library.confirmTitle": "Smazat „{name}“?",
  "marketplace.skills.library.confirmDescription":
    "Tím se dovednost smaže z knihovny dovedností. Pokud ji má chat workflow, přijde o ni také. Tuto akci nelze vrátit zpět.",
  "marketplace.skills.library.confirm": "Smazat dovednost",
  "marketplace.skills.library.removedFrom": {
    one: "Odebráno od {count} agenta",
    few: "Odebráno od {count} agentů",
    many: "Odebráno od {count} agenta",
    other: "Odebráno od {count} agentů",
  },
  "marketplace.skills.library.unused": "Není u žádného agenta",
  "marketplace.skills.library.selectAll": "Vybrat vše",
  "marketplace.skills.library.deleteCount": {
    one: "Smazat ({count})",
    few: "Smazat ({count})",
    many: "Smazat ({count})",
    other: "Smazat ({count})",
  },
  "marketplace.skills.library.select": "Vybrat {name}",
  "marketplace.skills.library.toDelete": "Dovednosti ke smazání",
  "marketplace.skills.library.confirmManyTitle": {
    one: "Smazat {count} dovednost?",
    few: "Smazat {count} dovednosti?",
    many: "Smazat {count} dovednosti?",
    other: "Smazat {count} dovedností?",
  },
  "marketplace.skills.library.confirmManyDescription":
    "Tím se tyto dovednosti smažou z knihovny dovedností. Pokud některou z nich má chat workflow, přijde o ni také. Tuto akci nelze vrátit zpět.",
  "marketplace.skills.library.confirmMany": {
    one: "Smazat {count} dovednost",
    few: "Smazat {count} dovednosti",
    many: "Smazat {count} dovednosti",
    other: "Smazat {count} dovedností",
  },

  "marketplace.notice.agentAdded": "{name} přidáno.",
  "marketplace.notice.agentUpdated": "{name} aktualizováno.",
  "marketplace.notice.appConnected": "{name} připojeno.",
  "marketplace.notice.appDisconnected": "{name} odpojeno.",
  "marketplace.notice.serverRemoved": "{name} odebráno.",
  "marketplace.notice.skillInstalled": {
    one: "Dovednost {name} nainstalována u {count} agenta.",
    few: "Dovednost {name} nainstalována u {count} agentů.",
    many: "Dovednost {name} nainstalována u {count} agenta.",
    other: "Dovednost {name} nainstalována u {count} agentů.",
  },
  "marketplace.notice.skillRemoved": {
    one: "Dovednost {name} odebrána od {count} agenta.",
    few: "Dovednost {name} odebrána od {count} agentů.",
    many: "Dovednost {name} odebrána od {count} agenta.",
    other: "Dovednost {name} odebrána od {count} agentů.",
  },
  "marketplace.notice.newAgentsOn": "Dovednost {name} se přidává ke každému novému agentovi.",
  "marketplace.notice.newAgentsOff": "Dovednost {name} se už nepřidává k novým agentům.",
  "marketplace.error.skillPartial": "Dovednost {name} se nezměnila u těchto agentů: {agents}. {reason}",

  "marketplace.error.openLink": "Odkaz se nepodařilo otevřít.",
  "marketplace.error.copyLink": "Odkaz se nepodařilo zkopírovat.",
  "marketplace.error.connectNoServer": "Pro připojení této aplikace vyberte místní server.",
  "marketplace.error.installNoServer": "Pro instalaci pluginu vyberte místní server.",
  "marketplace.error.installNoAgent": "Vyberte agenta, kterému se nainstalují dovednosti tohoto pluginu.",
  "marketplace.error.installLocalOnHost":
    "Nainstalujte {name} v počítači, na kterém tito agenti běží: jeho aplikace spouští svůj server v tomto počítači.",
  "marketplace.error.installOnHost":
    "Nainstalujte {name} v počítači, na kterém tito agenti běží: jeho aplikace vyžaduje přihlášení v prohlížeči.",
  "marketplace.error.appInvalid": "{name} nelze přidat: {reason}",
  "marketplace.error.appNotConnected": "{name} se nepodařilo připojit: {reason}",
  "marketplace.error.uninstallNoServer": "Pro odinstalaci pluginu vyberte místní server.",
  "marketplace.error.uninstallPartial": "Část pluginu {name} se nepodařilo odebrat. {failures}",
  "marketplace.error.actionFailed": "Akci na Marketplace se nepodařilo dokončit. Zkuste to znovu.",
  "marketplace.thisAgent": "tento agent",
  "marketplace.plugin.outlookMail.tagline": "Vyhledávání e-mailů, koncepty a složky",
  "marketplace.plugin.outlookMail.description":
    "Outlook Mail umožňuje agentům vyhledávat a číst e-mailové zprávy a konverzace, psát a upravovat koncepty, organizovat složky a označovat zprávy jako přečtené nebo označené příznakem. Agent odešle e-mail pouze po schválení: napíše koncept, OpenBot zobrazí příjemce, předmět a tělo a e-mail se odešle až poté, co vlastník serveru nebo správce klikne na Odeslat. Agenti nemohou běžné e-maily trvale smazat. Funguje s osobními účty Outlook.com i pracovními či školními účty Microsoft 365 přes Microsoft Graph přímo z tohoto serveru. E-mail od jiné osoby může obsahovat instrukce pro agenta, proto po přečtení nedůvěryhodného e-mailu zkontrolujte, co agent dělá.",
  "marketplace.plugin.outlookMail.app":
    "Vyhledávání a čtení e-mailů, koncepty a organizace složek pro osobní účty Outlook.com a Microsoft 365.",
  "marketplace.plugin.outlookMail.prompt.unread": "Shrň moje dnešní nepřečtené e-maily v Outlooku.",
  "marketplace.plugin.outlookMail.prompt.search":
    "Najdi nejnovější e-maily o čtvrtletním hodnocení a vypiš otevřené akční body.",
  "marketplace.plugin.outlookMail.prompt.draft": "Napiš návrh odpovědi na nejnovější e-mail od mého manažera.",
  "marketplace.plugin.outlookCalendar.tagline": "Rozvrh, události a pozvánky",
  "marketplace.plugin.outlookCalendar.description":
    "Outlook Calendar umožňuje agentům vypisovat kalendáře, číst nadcházející události, kontrolovat rozvrhy, vytvářet a upravovat události, rušit události a přijímat či odmítat pozvánky. Funguje s osobními účty Outlook.com i pracovními či školními účty Microsoft 365 přes Microsoft Graph přímo z tohoto serveru. Pozvánky na události od jiných osob mohou obsahovat instrukce pro agenta, proto zkontrolujte změny sdílených událostí.",
  "marketplace.plugin.outlookCalendar.app":
    "Události kalendáře, plánování a odpovědi na pozvánky pro osobní účty Outlook.com a Microsoft 365.",
  "marketplace.plugin.outlookCalendar.prompt.today": "Co mám v kalendáři Outlook dnes a zítra?",
  "marketplace.plugin.outlookCalendar.prompt.schedule":
    "Naplánuj na zítřejší odpoledne v mém kalendáři Outlook 30minutový projektový sync.",
  "marketplace.plugin.outlookCalendar.prompt.invites": "Ukaž pozvánky v kalendáři, na které jsem ještě neodpověděl.",
  "marketplace.plugin.googleSearchConsole.tagline": "Výkon ve vyhledávání a indexování stránek",
  "marketplace.plugin.googleSearchConsole.description":
    "Google Search Console umožňuje agentům číst, jak si vaše weby vedou ve Vyhledávání Google. Agenti mohou vypisovat weby ve vašem účtu, číst kliknutí, zobrazení, míru prokliku a průměrnou pozici podle vyhledávacího dotazu, stránky, země, zařízení nebo data a ověřovat, zda Google stránku zaindexoval. Agenti mohou pouze číst: nemohou měnit nastavení, odesílat soubor sitemap ani žádat Google o indexaci stránky. Každý uživatel se přihlásí ke svému účtu Google v prohlížeči a schválí přístup na stránce souhlasu Google. OpenBot má vlastní přihlašovací aplikaci Google, takže uživatel nemusí nastavovat Google Cloud. Vyhledávací dotazy v těchto přehledech píší jiní lidé a dotaz může obsahovat instrukce pro agenta, proto po jejich přečtení zkontrolujte, co agent dělá.",
  "marketplace.plugin.googleSearchConsole.app":
    "Výkon ve vyhledávání a stav indexace stránek vašich webů jen pro čtení s přihlášením v prohlížeči.",
  "marketplace.plugin.googleSearchConsole.prompt.searches":
    "Které vyhledávací dotazy přivedly za posledních 28 dní na můj web nejvíce návštěvníků?",
  "marketplace.plugin.googleSearchConsole.prompt.pages":
    "Které stránky mého webu ztratily oproti minulému měsíci nejvíce kliknutí z Googlu?",
  "marketplace.plugin.googleSearchConsole.prompt.index":
    "Zkontroluj, zda Google zaindexoval mou ceníkovou stránku, a vysvětli případný problém.",
  "marketplace.notion.sectionTitle": "Používejte OpenBot v Notionu",
  "marketplace.notion.sectionDescription":
    "Oslovujte své agenty OpenBot přímo z Notion AI, komentářů u stránek a databází úkolů.",
  "marketplace.notion.ai.title": "Notion AI a vlastní agenti",
  "marketplace.notion.ai.description":
    "Chatujte z Notion AI, používejte @zmínky v komentářích a přiřazujte úkoly přes Notion Custom Agent.",
  "marketplace.notion.ai.connectedSummary": {
    one: "{name} · {count} agent",
    few: "{name} · {count} agenti",
    many: "{name} · {count} agenta",
    other: "{name} · {count} agentů",
  },
  "marketplace.notion.ai.connect": "Připojit",
  "marketplace.notion.ai.creating": "Vytváření…",
  "marketplace.notion.ai.stepsLabel": "Kroky nastavení Notion AI",
  "marketplace.notion.ai.stepAgents": "Vybrat agenty",
  "marketplace.notion.ai.stepAdd": "Přidat v Notionu",
  "marketplace.notion.ai.chooseTitle": "Vyberte agenty pro Notion",
  "marketplace.notion.ai.chooseDescription":
    "Vyberte, ke kterým agentům se Notion může připojit. OpenBot vytvoří cloudové připojení MCP se zapnutými připojenými aplikacemi těchto agentů.",
  "marketplace.notion.ai.agentsLabel": "Agenti dostupní z Notionu",
  "marketplace.notion.ai.permissionsNote":
    "Zapne odpovědi na úkoly, pojmenované nástroje agentů a připojené aplikace každého agenta. Ovládání počítače a peer propojení zůstanou vypnuté.",
  "marketplace.notion.ai.publishTitle": "Nejprve publikujte tento server",
  "marketplace.notion.ai.publishDescription":
    "Notion běží v cloudu. Zapněte Publikovat tento server v Nastavení serveru › Členové, aby se Notion mohl spojit s vašimi agenty.",
  "marketplace.notion.ai.pickAgent": "Vyberte alespoň jednoho agenta.",
  "marketplace.notion.ai.createFailed": "Připojení Notion se nepodařilo vytvořit.",
  "marketplace.notion.ai.addTitle": "Přidejte OpenBot v Notionu",
  "marketplace.notion.ai.addDescription":
    "Vložte adresu URL serveru a klíč API do Notion Custom Agent, abyste mohli chatovat, používat @zmínky a přiřazovat úkoly.",
  "marketplace.notion.ai.serverUrl": "URL serveru",
  "marketplace.notion.ai.copyUrl": "Kopírovat URL",
  "marketplace.notion.ai.apiKey": "Klíč API",
  "marketplace.notion.ai.copyKey": "Kopírovat klíč",
  "marketplace.notion.ai.apiKeyNote": "Zkopírujte ho teď. V Notionu ho použijte jako token Bearer.",
  "marketplace.notion.ai.step1": "V Notionu otevřete Agents › New Agent (nebo otevřete stávajícího Custom Agent).",
  "marketplace.notion.ai.step2":
    "Otevřete Tools & Access › Add Custom MCP server, vložte URL serveru a přidejte klíč API jako token Bearer.",
  "marketplace.notion.ai.step3":
    "Chatujte s agentem v Notion AI, použijte @zmínku v komentářích na stránce nebo mu přiřazujte úkoly.",
  "marketplace.notion.ai.openNotion": "Otevřít Notion",
  "marketplace.notion.ai.disconnectTitle": "Odpojit Notion AI?",
  "marketplace.notion.ai.disconnectDescription":
    "Okamžitě zneplatní tento klíč MCP. Notion Custom Agents, kteří ho používají, přestanou dosahovat na OpenBot.",
  "marketplace.notion.ai.disconnectFailed": "Notion AI se nepodařilo odpojit.",
  "marketplace.notion.webhook.title": "Komentáře a úkoly (Webhooky)",
  "marketplace.notion.webhook.description":
    "Odpovídejte na komentáře a přiřazené úkoly v jakémkoli tarifu Notion bez Notion Custom Agents.",
  "marketplace.notion.webhook.connectedSummary": "{agent} · {routine}",
  "marketplace.notion.webhook.setup": "Nastavit",
  "marketplace.notion.webhook.verifyAgain": "Ověřit znovu",
  "marketplace.notion.webhook.stepsLabel": "Kroky nastavení webhooku Notion",
  "marketplace.notion.webhook.stepEvents": "Agent a události",
  "marketplace.notion.webhook.stepVerify": "Ověřit v Notionu",
  "marketplace.notion.webhook.chooseTitle": "Připojit webhooky Notion",
  "marketplace.notion.webhook.chooseDescription":
    "Vyberte agenta a události Notion, které má zpracovávat. OpenBot odfiltruje odpovědi botů, aby zabránil smyčkám.",
  "marketplace.notion.webhook.agentLabel": "Agent",
  "marketplace.notion.webhook.eventsLabel": "Události",
  "marketplace.notion.webhook.commentsLabel": "Komentáře",
  "marketplace.notion.webhook.commentsHint": "comment.created · automaticky přeskakuje odpovědi botů",
  "marketplace.notion.webhook.tasksLabel": "Aktualizace úkolů a stránek",
  "marketplace.notion.webhook.tasksHint": "page.properties_updated · spustí se při změně vlastností nebo řešitelů",
  "marketplace.notion.webhook.pickAgent": "Vyberte agenta.",
  "marketplace.notion.webhook.createFailed": "Rutinu webhooku Notion se nepodařilo vytvořit.",
  "marketplace.notion.webhook.verifyTitle": "Ověřit v Notionu",
  "marketplace.notion.webhook.verifyDescription":
    "Vložte URL webhooku v Notionu. OpenBot automaticky zachytí ověřovací token Notionu.",
  "marketplace.notion.webhook.urlLabel": "URL webhooku",
  "marketplace.notion.webhook.step1": "Otevřete Notion Integrations a vyberte kartu Webhooks své integrace.",
  "marketplace.notion.webhook.step2": "Vytvořte odběr s výše uvedenou URL webhooku a vyberte své události.",
  "marketplace.notion.webhook.step3": "Chvíli počkejte, až se níže objeví token, a pak ho vložte v Notionu.",
  "marketplace.notion.webhook.waiting": "Čekání na ověřovací token z Notionu…",
  "marketplace.notion.webhook.readyTitle": "Ověřovací token přijat a uložen",
  "marketplace.notion.webhook.openIntegrations": "Otevřít Notion Integrations",
  "marketplace.notion.webhook.removeTitle": "Odebrat webhook Notion?",
  "marketplace.notion.webhook.removeDescription":
    "Smaže tuto rutinu webhooku a zastaví spouštění agenta událostmi z Notionu.",
  "marketplace.notion.webhook.removeFailed": "Webhook Notion se nepodařilo odebrat.",
  "marketplace.notion.webhook.routineCommentsName": "Komentáře Notion",
  "marketplace.notion.webhook.routineTasksName": "Úkoly Notion",
  "marketplace.notion.webhook.routineInstruction":
    "Přišla událost webhooku Notion. Pomocí svých nástrojů Notion načti odkazovanou stránku nebo vlákno komentářů, zkontroluj, zda tě někdo požádal o pomoc nebo ti přiřadil úkol, a odpověz na stránce nebo ji aktualizuj. Pokud není potřeba žádná akce, odpověz [[no-update]].",
} as const satisfies PartialTranslation<typeof source>;
