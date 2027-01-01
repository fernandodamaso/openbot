import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/status/messaging";

export const messages = {
  "status.messaging.working": "Pracuji na tom…",
  "status.messaging.queued": "Čeká se na dokončení dřívějšího požadavku. Odpověď přijde sem.",
  "status.messaging.busy": "Čeká příliš mnoho požadavků. Zkuste to později.",
  "status.messaging.requestRefused":
    "Zpráva od {name} se k agentovi nedostala, protože čekalo příliš mnoho požadavků. Pošlete ji znovu, až bude agent volný.",
  "status.messaging.failed": "OpenBot nemohl tento požadavek dokončit. Podrobnosti jsou na hostiteli OpenBot.",
  "status.messaging.stalled":
    "Agent dlouho nehlásil žádný postup, proto OpenBot tento požadavek ukončil. Pošlete zprávu znovu.",
  "status.messaging.noAnswer": "OpenBot skončil bez písemné odpovědi.",
  "status.messaging.answerNotPosted":
    "Agent dokončil práci, ale OpenBot nemohl potvrdit, že byla odpověď zde zveřejněna. Pokud ji nevidíte, pošlete zprávu znovu.",
  "status.messaging.answerNotConfirmed":
    "OpenBot nemohl potvrdit, že byla tato odpověď zveřejněna, takže ji druhá osoba nemusí mít.",
  "status.messaging.noAgent": "Zde zatím nemůže odpovídat žádný agent. Přidejte Slack Orchestrator v OpenBot.",
  "status.messaging.delegated": "Pracuje na tom kolega. Odpověď přijde sem.",
  "status.messaging.delegatedBehindOtherWork":
    "Kolega se do toho pustí po dokončení své aktuální práce. Odpověď přijde sem.",
  "status.messaging.delegatedTo": "Kolega {agent} na tom pracuje. Odpověď přijde sem.",
  "status.messaging.delegatedToBusy":
    "Kolega {agent} se do toho pustí po dokončení své aktuální práce. Odpověď přijde sem.",
  "status.messaging.stopped": "Zastaveno.",
  "status.messaging.stop": "Zastavit",
  "status.messaging.approvalTitle": "OpenBot žádá o schválení k pokračování.",
  "status.messaging.approvalTitleTeammate": "Kolega {agent} žádá o schválení k pokračování.",
  "status.messaging.approvalCommand": "Spustit příkaz",
  "status.messaging.approvalFileChange": "Změnit soubory",
  "status.messaging.approvalPermissions": "Získat více oprávnění",
  "status.messaging.approve": "Schválit",
  "status.messaging.deny": "Zamítnout",
  "status.messaging.approvedBy": "Schválil(a) {user}.",
  "status.messaging.deniedBy": "Zamítl(a) {user}.",
  "status.messaging.answeredOnHost": "Zodpovězeno na hostiteli OpenBot.",
  "status.messaging.requestInactive": "Tento požadavek už není aktivní.",
  "status.messaging.onlyRequester": "Toto může udělat pouze {user}. Odpovědět může také hostitel OpenBot.",
  "status.messaging.hostOnly": "Na tento požadavek může odpovědět pouze hostitel OpenBot.",
  "status.messaging.approvalTooLong":
    "Tento požadavek je příliš dlouhý, než aby se zobrazil zde. Přečtěte si jej celý v OpenBot na hostiteli OpenBot a povolte jej tam.",
  "status.messaging.filesSkipped": "Některé soubory nebyly odeslány: {names}.",
  "status.messaging.orchestratorName": "Slack Orchestrator",
  "status.messaging.orchestratorTitle": "Odpovídá ve službě Slack a ptá se týmu",
  "status.messaging.discordNoAgent": "Zde zatím nemůže odpovídat žádný agent. Přidejte Discord Orchestrator v OpenBot.",
  "status.messaging.discordOrchestratorName": "Discord Orchestrator",
  "status.messaging.discordOrchestratorTitle": "Odpovídá ve službě Discord a ptá se týmu",
  "status.messaging.integrationsSection": "Integrace",
  "status.messaging.signInReceived": "OpenBot obdržel instalaci služby Slack. Tuto kartu můžete zavřít.",
  "status.messaging.signInUnknown": "Tuto instalaci služby Slack nespustil OpenBot. Spusťte ji znovu v OpenBot.",
  "status.messaging.telegramNoAgent":
    "Zde zatím nemůže odpovídat žádný agent. V OpenBot otevřete Marketplace > Aplikace > Telegram a klikněte na Přidat agenta.",
  "status.messaging.telegramLinked":
    "OpenBot je připojen k tomuto chatu. Zmiňte {bot} nebo odpovězte na zprávu OpenBot, chcete-li se zeptat agentů.",
  "status.messaging.telegramNotLinked":
    "OpenBot není připojen k tomuto chatu. Chcete-li jej připojit, otevřete aplikaci OpenBot a přejděte na Marketplace → Aplikace → Telegram. Na počítači nejprve vyberte Připojit Telegram, nebo Propojit chat, pokud už máte propojené chaty. Poté vyberte Přidat do skupiny nebo Otevřít přímý chat.",
  "status.messaging.telegramLinkTaken":
    "K tomuto chatu je připojen jiný účet OpenBot. Chcete-li jej připojit ke svému OpenBot, nejprve jej odpojte v druhém účtu: Marketplace → Aplikace → Telegram → Odpojit.",
  "status.messaging.telegramLinkLimit":
    "Tento server OpenBot dosáhl maximálního počtu chatů Telegram. Chcete-li připojit tento chat, odpojte jiný chat v OpenBot: Marketplace → Aplikace → Telegram.",
  "status.messaging.telegramLinkExpired":
    "Platnost tohoto odkazu vypršela nebo už byl použit. V OpenBot přejděte na Marketplace → Aplikace → Telegram. Na počítači nejprve vyberte Připojit Telegram, nebo Propojit chat, pokud už máte propojené chaty. Poté znovu vyberte Otevřít přímý chat nebo Přidat do skupiny.",
  "status.messaging.telegramLinkFailed":
    "OpenBot nemohl tento chat připojit. Počkejte několik minut. Poté v OpenBot přejděte na Marketplace → Aplikace → Telegram. Na počítači nejprve vyberte Připojit Telegram, nebo Propojit chat, pokud už máte propojené chaty. Dále znovu vyberte Přidat do skupiny nebo Otevřít přímý chat.",
  "status.messaging.telegramLinkRefusedGroup":
    "OpenBot nemohl tuto skupinu připojit. Možné příčiny: platnost odkazu vypršela, server OpenBot dosáhl maximálního počtu chatů nebo je k této skupině připojen jiný účet OpenBot. V OpenBot přejděte na Marketplace → Aplikace → Telegram. Na počítači nejprve vyberte Připojit Telegram, nebo Propojit chat, pokud už máte propojené chaty. Poté znovu vyberte Přidat do skupiny.",
  "status.messaging.telegramOrchestratorName": "Telegram Orchestrator",
  "status.messaging.telegramOrchestratorTitle": "Odpovídá v aplikaci Telegram a ptá se týmu",
  "status.messaging.whatsappGroupFailed": "Nepodařilo se dokončit váš požadavek.",
  "status.messaging.whatsappNoAgent":
    "Zde zatím nemůže odpovídat žádný agent. V OpenBot otevřete Marketplace > Aplikace > WhatsApp a přidejte WhatsApp Orchestrator.",
  "status.messaging.whatsappApprovalMenu": "Odpovězte 1 pro schválení nebo 2 pro zamítnutí.",
  "status.messaging.whatsappDenyMenu": "Odpovězte 2 pro zamítnutí.",
  "status.messaging.whatsappStopMenu": "Odpovězte stop pro zastavení.",
  "status.messaging.whatsappQuotedMedia": "Příloha",
  "status.messaging.whatsappPairingCode":
    "Toto číslo odpovídá pouze lidem, které jeho vlastník povolil. Dejte vlastníkovi tento kód: {code}",
  "status.messaging.whatsappPairingApproved": "Nyní můžete posílat požadavky na toto číslo.",
  "status.messaging.whatsappOwnChat": "Napište sami sobě",
  "status.messaging.whatsappWelcomeOwn":
    "👋 *OpenBot je připojen*\n\nNapište sem, když se chcete zeptat svých agentů. WhatsApp Orchestrator odpoví nebo předá práci správnému agentovi.\n\nPošlete *stop* pro zastavení požadavku.",
  "status.messaging.whatsappWelcomeDedicated":
    "👋 *OpenBot je připojen*\n\nLidé, které povolíte v OpenBot, teď mohou psát na toto číslo. Nový člověk dostane kód: schvalte jej v OpenBot v části Požadavky.\n\nPošlete *stop* pro zastavení požadavku.",
  "status.messaging.whatsappOtherOpenBot":
    "K tomuto číslu WhatsApp je připojen ještě jiný OpenBot, takže můžete dostávat dvě odpovědi. Chcete-li to opravit, otevřete Propojená zařízení v aplikaci WhatsApp v telefonu a odhlaste OpenBot, který nepoužíváte.",
  "status.messaging.whatsappPaused":
    "OpenBot zde na 10 minut přestal odpovídat: během krátké doby přišlo příliš mnoho zpráv. Pokud je k tomuto číslu připojen jiný OpenBot, otevřete Propojená zařízení v aplikaci WhatsApp v telefonu a odhlaste OpenBot, který nepoužíváte.",
  "status.messaging.whatsappNotDelivered": "WhatsApp tuto odpověď nepřijal, takže ji příjemce nedostal.",
  "status.messaging.whatsappPartlyDelivered":
    "WhatsApp nepřijal celou tuto odpověď, takže příjemce dostal jen její část.",
  "status.messaging.whatsappOrchestratorName": "WhatsApp Orchestrator",
  "status.messaging.whatsappOrchestratorTitle": "Odpovídá v aplikaci WhatsApp a ptá se týmu",
} as const satisfies PartialTranslation<typeof source>;
