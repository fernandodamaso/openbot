import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/error/mcp";

export const messages = {
  "error.mcp.managementFailed":
    "OpenBot nemohl aktualizovat přístup MCP. Zkontrolujte název připojení, oprávnění a limity a zkuste to znovu.",
  "error.mcp.publicAddressUnavailable": "Veřejná adresa HTTPS není připravena. Zkuste to za minutu znovu.",
  "error.mcp.linkOwner": "Tyto servery nelze propojit. Ověřte, že jsou oba publikované pod stejným účtem vlastníka.",
  "error.mcp.linkCheckFailed": "OpenBot nemohl ověřit účty serverů. Zkuste to později znovu.",
  "error.mcp.linkUnavailable": "Tento server nelze propojit s jinými servery. Nejprve jej publikujte ke svému účtu.",
  "error.mcp.linkUnpublished":
    "Server {name} nelze propojit s jinými servery. V počítači tohoto serveru otevřete Nastavení serveru > Členové a zapněte Publikovat tento server.",
  "error.mcp.linkCallNotSent":
    "Volání neproběhlo, protože se tento server nemohl připojit k propojenému serveru. Můžete to bezpečně zkusit znovu. Pokud problém přetrvává, zkontrolujte, zda je druhý server online a zda jej „Propojení serverů“ stále uvádí jako propojený.",
  "error.mcp.linkCallUnconfirmed":
    "Odpověď propojeného serveru nedorazila. Je možné, že akce byla dokončena. Nejprve zkontrolujte její výsledek. Pokud neproběhla, opakujte volání se stejným requestId.",
  "error.mcp.linkCallUnlinked":
    "Volání neproběhlo, protože druhý server již není s tímto serverem propojen. Propojení může znovu zapnout člověk v sekci „Propojení serverů“.",
  "error.mcp.linkDataTooLarge":
    "Požadavek nebo jeho odpověď jsou pro propojení serverů příliš velké. Odešlete nebo načtěte v jednom volání méně dat. Pokud volání provádí změnu, zkontrolujte nejprve její výsledek.",
  "error.mcp.redirectByName": "Tato adresa není podle názvu dostupná.",
  "error.mcp.redirectNotSignIn": "Tato adresa není součástí přihlášení.",
  "error.mcp.redirectRefused": "Přihlášení bylo odmítnuto. Vraťte se do aplikace OpenBot a zkuste to znovu.",
  "error.mcp.redirectNoSignIn": "Toto přihlášení již není aktivní. Vraťte se do aplikace OpenBot a začněte znovu.",
  "error.mcp.redirectNotWaiting":
    "OpenBot v tomto počítači na toto přihlášení nečeká. Pokud jste jej spustili ve webové aplikaci OpenBot, v aplikaci v telefonu nebo na jiném počítači, zkopírujte celou adresu této stránky z adresního řádku a vložte ji tam do přihlašovacího okna. Pokud jste jej spustili v tomto počítači, vraťte se do aplikace OpenBot a začněte přihlášení znovu.",
  "error.mcp.redirectSignedIn": "OpenBot je přihlášen. Toto okno můžete zavřít.",
  "error.mcp.redirectNotSaved": "Přihlášení se nedokončilo. Vraťte se do aplikace OpenBot a podívejte se proč.",
  "error.mcp.signInFileUnreadable": "Přihlašovací soubor MCP není čitelný.",
  "error.mcp.signInFileTooLarge": "Přihlašovací soubor MCP je příliš velký.",
  "error.mcp.unsupported": "Tento server nepodporuje MCP servery.",
  "error.mcp.signInOnHost": "Přihlášení k MCP serveru funguje pouze v aplikaci OpenBot na hostitelském počítači.",
  "error.mcp.signInPageOnServer":
    "Tato přihlašovací stránka se otevírá pouze na serveru. Požádejte vlastníka nebo správce serveru o přihlášení.",
  "error.mcp.signInPageOnServerSwitch":
    "Tato přihlašovací stránka se otevírá pouze na serveru. Přepněte na tento server a vyberte znovu Přihlásit se.",
  "error.mcp.signInAppUnsupported":
    "Tento server nepodporuje přihlašovací aplikace. Aktualizujte OpenBot na hostiteli.",
  "error.mcp.redirectRelayed": "OpenBot odeslal přihlášení na server. Toto okno můžete zavřít.",
  "error.mcp.relayEnded": "Toto přihlášení skončilo. Spusťte jej znovu.",
  "error.mcp.signInLinkNotReady": "Přihlašovací stránka ještě není otevřená. Zkuste to za chvíli znovu.",
  "error.mcp.relayNoState":
    "Přihlašovací stránka serveru nechrání svou návratovou adresu, proto ji OpenBot v tomto počítači neotevře.",
  "error.mcp.relayAddressInvalid": "Toto není adresa na konci tohoto přihlášení. Zkopírujte z prohlížeče celou adresu.",
} as const satisfies PartialTranslation<typeof source>;
