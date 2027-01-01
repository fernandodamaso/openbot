import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/error/voice";

export const messages = {
  "error.voice.downloadFailed": "Hlasový model se nepodařilo stáhnout. Zkuste to znovu.",
  "error.voice.downloadUnreachable":
    "Ke stažení hlasového modelu se nepodařilo připojit k huggingface.co. Zkontrolujte připojení k internetu a nastavení proxy a zkuste to znovu.",
  "error.voice.downloadDiskSpace":
    "Pro hlasový model není na disku dostatek volného místa. Uvolněte místo a zkuste to znovu.",
  "error.voice.downloadDamaged": "Stažený hlasový model je poškozený. Zkuste to znovu.",
  "error.voice.downloadUnavailable": "Server huggingface.co nyní nemůže hlasový model odeslat. Zkuste to později.",
  "error.voice.downloadStopped": "Stahování hlasového modelu bylo zastaveno.",
  "error.voice.removeBusy": "Počkejte na dokončení hlasového přepisu a potom model odeberte.",
  "error.voice.removeFailed": "Hlasový model se nepodařilo odebrat. Zkuste to znovu.",
  "error.voice.runtimeUnavailable": "Lokální hlasový přepis není na této platformě k dispozici.",
  "error.voice.modelUnavailable": "Hlasový model není k dispozici.",
  "error.voice.transcriptionTimedOut": "Časový limit hlasového přepisu vypršel.",
  "error.voice.prepareRequired":
    "Lokální hlasový přepis není k dispozici. Spusťte `bun run voice:prepare` a restartujte OpenBot.",
  "error.voice.runtimeLoadFailed":
    "Lokální hlasový přepis se nepodařilo spustit. Aktualizujte OpenBot, nebo vyberte cloudový model diktování či hlasový server v Nastavení → Hlas.",
  "error.voice.transcriptionFailed": "OpenBot nemohl tuto nahrávku přepsat.",
  "error.voice.notUnderstood":
    "OpenBot této nahrávce nerozuměl. Řekněte to znovu, nebo zkontrolujte jazyk a model rozpoznávání řeči v Nastavení → Hlas.",
  "error.voice.videoModelMissing": "V Nastavení → Hlas není nastaven žádný model rozpoznávání řeči pro nahrávky.",
  "error.voice.videoModelMissingServer":
    "Na tomto serveru není nastaven žádný model rozpoznávání řeči. Vlastník nebo správce může model nastavit v nastavení serveru v části Rozpoznávání řeči.",
  "error.voice.cloud.keyRequired": "Přidejte svůj API klíč pro {provider} v Nastavení → Hlas.",
  "error.voice.cloud.keyRejected": "Poskytovatel {provider} nepřijal API klíč. Zkontrolujte klíč v Nastavení → Hlas.",
  "error.voice.cloud.quotaExceeded": "Vaše kvóta u poskytovatele {provider} je vyčerpána.",
  "error.voice.cloud.rateLimited": "Poskytovatel {provider} je zaneprázdněný. Zkuste to za chvíli znovu.",
  "error.voice.cloud.termsRequired": "Přijměte podmínky ElevenLabs ve svém účtu ElevenLabs a zkuste to znovu.",
  "error.voice.cloud.streamEnded": "Stream diktování skončil. Nahrajte to znovu.",
  "error.voice.cloud.tooLong": "Nahrávka je příliš dlouhá.",
  "error.voice.cloud.keySaveFailed": "API klíč pro {provider} se nepodařilo uložit.",
  "error.voice.speech.runtimeUnavailable": "Lokální předčítání není na této platformě k dispozici.",
  "error.voice.speech.modelRequired": "Stáhněte model předčítání v Nastavení → Hlas.",
  "error.voice.speech.timedOut": "Časový limit pro přečtení odpovědi nahlas vypršel.",
  "error.voice.speech.failed": "OpenBot nemohl odpověď přečíst nahlas.",
  "error.voice.speech.providerFailed": "Poskytovatel {provider} neposlal zvuk. Zkuste to znovu.",
  "error.voice.speech.providerRefused": "Poskytovatel {provider} odmítl vytvořit zvuk: {reason}",
  "error.voice.speech.providerUnreachable":
    "Nepodařilo se připojit k poskytovateli {provider}. Zkontrolujte připojení.",
  "error.voice.recordingNotKept": "OpenBot nemohl hlasovou nahrávku uchovat.",
  "error.voice.live.timedOut":
    "Živý hlas Codex se včas nespustil. Zkontrolujte připojení k internetu a zkuste to znovu, nebo vypněte živý hlas v Nastavení, abyste mohli mluvit hlasem bez něj.",
  "error.voice.live.failed": "Živý hlas se zastavil: {reason}",
  "error.voice.live.disconnected": "Živý hlas byl odpojen.",
  "error.voice.live.connectionLost": "Živý hlas ztratil připojení. Znovu ho spustíte zapnutím mikrofonu.",
  "error.voice.live.startFailed":
    "Živý hlas se nepodařilo spustit. Zkuste to později, nebo vypněte živý hlas v Nastavení, abyste mohli mluvit hlasem bez něj. Důvod: {reason}",
  "error.voice.live.startFailedNoReason":
    "Živý hlas se nepodařilo spustit. Zkuste to později, nebo vypněte živý hlas v Nastavení, abyste mohli mluvit hlasem bez něj.",
  "error.voice.live.hostFailed":
    "Server nemohl spustit živý hlas. Pokud používá starší verzi OpenBot, požádejte jeho vlastníka o aktualizaci OpenBot na daném počítači a zkuste to znovu. Nebo vypněte živý hlas v Nastavení, abyste mohli mluvit hlasem bez něj.",
  "error.voice.live.signIn": "Pro používání živého hlasu se přihlaste do Codex pomocí účtu ChatGPT.",
  "error.voice.live.chooseAccount": "OpenAI tento účet ChatGPT odmítlo. Vyberte jiný nebo se přihlaste znovu.",
  "error.voice.live.unavailable":
    "OpenAI nemohlo spustit živý hlas. Příčinou může být účet ChatGPT nebo problém na straně OpenAI. Zkuste to později, nebo vypněte živý hlas v Nastavení, abyste mohli mluvit hlasem bez něj.",
  "error.voice.live.refused":
    "OpenAI odmítlo spustit živý hlas. Zkuste to později, nebo vypněte živý hlas v Nastavení, abyste mohli mluvit hlasem bez něj.",
  "error.voice.live.signInRefused":
    "Živý hlas nepřijal přihlášení do Codex. Přihlaste se do Codex znovu a zkontrolujte, zda tarif ChatGPT zahrnuje hlas, nebo vypněte živý hlas v Nastavení, abyste mohli mluvit hlasem bez něj.",
  "error.voice.live.limited":
    "Živý hlas dosáhl limitu. Zkuste to později, nebo vypněte živý hlas v Nastavení, abyste mohli mluvit hlasem bez něj.",
  "error.voice.live.off": "Živý hlas Codex je vypnutý. Zapněte ho v Nastavení → Hlas.",
  "error.voice.layered.off": "Rychlý hlas je vypnutý. Zapněte ho v Nastavení → Hlas.",
  "error.voice.layered.noModel":
    "Rychlý hlas funguje jen s agenty Claude, GPT a Gemini. Zkontrolujte, zda je poskytovatel tohoto agenta připojený.",
  "error.voice.geminiLive.off": "Živý hlas Gemini je vypnutý. Zapněte ho v Nastavení → Hlas.",
  "error.voice.geminiLive.serverKeyRequired":
    "Tento server nemá Gemini API klíč. Vlastník nebo správce ho přidá v Nastavení serveru → Výchozí nastavení agentů.",
  "error.voice.geminiLive.serverKeyRejected":
    "Google nepřijal Gemini API klíč tohoto serveru. Vlastník nebo správce ho změní v Nastavení serveru → Výchozí nastavení agentů.",
  "error.voice.geminiLive.unavailable": "Tento Gemini API klíč nemůže používat Gemini 4 Live.",
  "error.voice.geminiLive.failed": "Živý hlas Gemini se nepodařilo spustit: {reason}",
  "error.voice.geminiLive.badAnswer": "Google poslal odpověď, kterou OpenBot nemůže přečíst. Zkuste to znovu.",
  "error.voice.geminiLive.connectionLost": "Živý hlas Gemini ztratil připojení. Znovu ho spustíte zapnutím mikrofonu.",
  "error.voice.server.routeOff": "Hlasový server není pro tuto funkci nastavený. Zkontrolujte Nastavení → Hlas.",
  "error.voice.server.keyRefused": "Hostitel {host} odmítl API klíč.",
  "error.voice.server.invalidAnswer": "Hostitel {host} neposlal odpověď kompatibilní s OpenAI.",
  "error.voice.server.invalidAudio":
    "Hostitel {host} poslal zvuk, který OpenBot neumí přehrát. Použijte server, který posílá WAV.",
  "error.voice.server.tooLarge": "Odpověď z {host} je příliš velká.",
  "error.voice.server.modelUnsupported":
    "Hostitel {host} neumí přepisovat pomocí modelu {model}. V Nastavení → Hlas vyberte pro hlasový server jiný model diktování.",
  "error.voice.server.speechModelUnsupported":
    "Hostitel {host} neumí číst odpovědi nahlas pomocí modelu {model}. V Nastavení → Hlas vyberte pro hlasový server jiný model mluvených odpovědí.",
  "error.voice.server.noModels":
    "Hostitel {host} neuvádí žádné modely pro diktování ani mluvené odpovědi. Zkontrolujte adresu.",
  "error.voice.server.httpsRequired": "iOS nepovoluje připojení http:// k {host}. Použijte adresu https://.",
  "error.voice.host.preparing": "Server stahuje svůj model rozpoznávání řeči. Zkuste to znovu za několik minut.",
  "error.voice.host.notSetUp":
    "Rozpoznávání řeči není na tomto serveru nastaveno. Požádejte jeho vlastníka o nastavení v Nastavení → Hlas.",
  "error.voice.host.invalidRecording": "Nahrávka není platná. Nahrajte ji znovu.",
  "error.voice.host.tooLong": "Nahrávka je příliš dlouhá. Mluvte nejvýše 2 minuty.",
} as const satisfies PartialTranslation<typeof source>;
