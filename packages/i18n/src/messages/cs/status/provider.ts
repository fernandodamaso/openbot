import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/status/provider";

export const messages = {
  "status.provider.downloadStopped": "Stahování bylo zastaveno. Zkuste to znovu.",
  "status.provider.downloadFailed": "Stahování selhalo. Zkuste to znovu.",
  "status.provider.updateWaiting": "Aktualizace se spustí po skončení aktuálního tahu.",
  "status.provider.confirmContinue": "Pokračovat",
  "status.provider.confirmCancel": "Zrušit",
  "status.provider.retryUnreachable":
    "{provider} se nemůže připojit ke svému serveru. Pokus {attempt} z {maxAttempts}.",
  "status.provider.retryServerError":
    "Server poskytovatele {provider} je zaneprázdněný nebo hlásí chybu. Pokus {attempt} z {maxAttempts}.",
  "status.provider.retryUnreachableAgain": "{provider} se nemůže připojit ke svému serveru a zkouší to znovu.",
  "status.provider.retryServerErrorAgain":
    "Server poskytovatele {provider} je zaneprázdněný nebo hlásí chybu. {provider} to zkouší znovu.",
  "status.provider.retryNow": "Zkouším {provider} znovu…",
  "status.provider.retryEmptyAnswer":
    "Model poslal poskytovateli {provider} prázdnou odpověď. Pokus {attempt} z {maxAttempts}.",
  "status.provider.retryEmptyAnswerAgain":
    "Model poslal poskytovateli {provider} prázdnou odpověď. {provider} to zkouší znovu.",
  "status.provider.modelRetryUnreachable":
    "{provider} se nemůže připojit k poskytovateli modelu. Zkouší to znovu: pokus {attempt}.",
  "status.provider.modelRetryServerError":
    "Poskytovatel modelu je zaneprázdněný nebo hlásí chybu. {provider} to zkouší znovu: pokus {attempt}.",
  "status.provider.modelRetryOutOfMemory":
    "Serveru modelu došla pro tento chat paměť. {provider} to zkouší znovu: pokus {attempt}. Nový chat potřebuje méně paměti.",
  "status.provider.modelRetryRateLimited":
    "Poskytovatel modelu omezuje počet požadavků. {provider} to zkouší znovu: pokus {attempt}.",
  "status.provider.endpointRetryNotFound":
    "OpenBot nemůže najít {host}, adresu poskytovatele „{provider}“. Zkouší to znovu: pokus {attempt}.",
  "status.provider.endpointRetryRefused":
    "„{provider}“ na adrese {host} nepřijímá připojení. OpenBot to zkouší znovu: pokus {attempt}.",
  "status.provider.endpointRetryCertificate":
    "Bezpečnostní certifikát poskytovatele „{provider}“ na adrese {host} není důvěryhodný. OpenBot to zkouší znovu: pokus {attempt}.",
  "status.provider.endpointRetryUnreachable":
    "OpenBot se nemůže připojit k poskytovateli „{provider}“ na adrese {host}. Zkouší to znovu: pokus {attempt}.",
  "status.provider.modelRetryRecovered": "Poskytovatel modelu znovu odpovídá.",
  "status.provider.modelAttemptRetried": "Model se zastavil před dokončením. {provider} to zkusil znovu.",
  "status.provider.retryRecovered": "{provider} znovu dostává odpovědi ze svého serveru.",
  "status.provider.claudeFastModeNeedsUsageCredits":
    "Claude odpověděl standardní rychlostí. Rychlý režim s předplatným Claude využívá kredity využití. Zapněte je ve svém účtu Claude.",
  "status.provider.claudeFastModeNotOnPlan":
    "Claude odpověděl standardní rychlostí. Váš tarif Claude nezahrnuje rychlý režim.",
  "status.provider.claudeFastModeNotFirstParty":
    "Claude odpověděl standardní rychlostí. Rychlý režim funguje jen s klíčem Anthropic API nebo předplatným Claude, nikoli přes Bedrock, Vertex, Foundry nebo bránu.",
  "status.provider.claudeFastModeModelNotAllowed":
    "Claude odpověděl standardní rychlostí. Tento model nemůže na vašem účtu používat rychlý režim.",
  "status.provider.claudeFastModeTurnedOff":
    "Claude odpověděl standardní rychlostí. Rychlý režim je vypnutý v nastavení Claude Code nebo vaší organizací.",
  "status.provider.claudeFastModeUnavailable":
    "Claude odpověděl standardní rychlostí. Claude Code nemohl pro tento tah použít rychlý režim.",
  "status.provider.claudeOwnApiKey":
    "Claude Code je nastaven na používání klíče Anthropic API. Anthropic účtuje každý požadavek z API kreditu klíče, nikoli z vašeho tarifu Claude. Chcete-li používat svůj tarif, odeberte klíč z nastavení Claude Code nebo z proměnných prostředí a restartujte OpenBot.",
  "status.provider.claudeCustomApiHost":
    "Claude Code posílá požadavky tohoto účtu na adresu {host}, nikoli do Anthropic. Tuto adresu určuje nastavení Claude Code nebo proměnné prostředí.",
  "status.provider.codexAccountShared":
    "Tento účet {provider} je připojen i na jiném řádku ({account}), takže oba řádky sdílejí stejné limity tarifu. Chcete-li zde použít jiný účet, vyberte Odpojit, odhlaste se z chatgpt.com v prohlížeči a znovu vyberte Přihlásit se.",
  "status.provider.accountRemovesAfterTurn":
    "OpenBot tento účet odebere po skončení běžících tahů. Jeho agenti pak použijí jiné účty.",
  "status.provider.usageNoConnection":
    "Chybí připojení k poskytovateli {provider}. Zkontrolujte připojení k internetu a VPN v počítači, na kterém běží OpenBot.",
  "status.provider.usageRateLimited": "{provider} omezuje, jak často lze číst využití. OpenBot to zkusí znovu později.",
  "status.provider.usageRefused": "{provider} odmítl odeslat vaše využití. OpenBot to zkusí znovu později.",
} as const satisfies PartialTranslation<typeof source>;
