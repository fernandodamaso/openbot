import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/error/auth";

export const messages = {
  "error.auth.serviceUnavailable":
    "OpenBot se nemohl spojit se službou účtů. Zkontrolujte, zda běží API, a zkuste to znovu.",
  "error.auth.sessionTimeout": "OpenBot neodpověděl včas. Zkontrolujte připojení k internetu a zkuste to znovu.",
  "error.auth.networkBlocked":
    "Firewall nebo proxy v této síti zablokovaly aplikaci OpenBot přístup k {host}. Požádejte správce sítě o povolení {host} a zkuste to znovu.",
  "error.auth.signInFirst": "Nejprve se přihlaste do aplikace OpenBot.",
  "error.auth.signInRequired": "Vyžaduje se přihlášení.",
  "error.auth.accountNotSaved": "OpenBot nemohl tento účet uložit. Zkuste se přihlásit znovu.",
  "error.auth.chatColorUnavailable": "Služba účtů zatím nepodporuje barvy chatu. Zkuste to později.",
  "error.auth.accountChangedDuringRegister": "Během registrace tohoto serveru se změnil přihlášený účet.",
  "error.auth.hostCredentialUnavailable":
    "Přihlašovací údaj vzdáleného hostitele není dostupný. Zaregistrujte hostitele znovu.",
  "error.auth.codeNotVerified": "Přihlašovací kód se nepodařilo ověřit.",
  "error.auth.earlierCodeExpired": "Platnost tohoto kódu vypršela. Použijte kód z nejnovějšího e-mailu.",
  "error.auth.serviceError": "Služba účtů vrátila chybu.",
  "error.auth.serviceUnreachable":
    "OpenBot se nemohl spojit se službou účtů. Zkontrolujte připojení a zkuste to znovu.",
  "error.auth.serviceTimeout": "Služba účtů neodpověděla včas. Zkuste to znovu.",
  "error.auth.serviceStatus": "Služba účtů vrátila chybu ({status}). Zkuste to později.",
  "error.auth.invalidHostedServer": "Služba účtů vrátila neplatný hostovaný server.",
  "error.auth.invalidServerClaim": "Služba účtů vrátila neplatný nárok serveru.",
  "error.auth.invalidAccountDeletion": "Služba účtů vrátila neplatný stav smazání účtu.",
  "error.auth.codeNotSent": "OpenBot nemohl odeslat přihlašovací kód.",
  "error.auth.computerLinkLimit": "O tento e-mail jste požádali příliš mnohokrát. Zkuste to později.",
  "error.auth.computerLinkUnavailable": "Tato služba účtů nemůže odesílat e-maily.",
  "error.auth.computerLinkFailed": "OpenBot nemohl odeslat e-mail. Zkuste to později.",
  "error.auth.emailUndeliverable":
    "E-mail na tuto adresu se vrátil jako nedoručitelný. Zkontrolujte adresu nebo použijte jiný e-mail.",
  "error.auth.hostedServerSessionProtected":
    "Relaci tohoto serveru nelze odpojit. Chcete-li server smazat, otevřete Fakturaci.",
  "error.auth.deliveryTimeout":
    "OpenBot nemohl včas potvrdit doručení. Kód může stále dorazit; před dalším odesláním zkontrolujte doručení.",
  "error.auth.deliveryInterrupted":
    "Připojení skončilo dříve, než OpenBot potvrdil doručení. Zkontrolujte doručení, abyste neposílali další kód.",
  "error.auth.deliveryUnknown":
    "OpenBot nemohl potvrdit, zda byl přihlašovací kód odeslán. Před dalším odesláním zkontrolujte doručení.",
  "error.auth.companySignInFailed": "Firemní přihlášení se nedokončilo. Zkuste to znovu.",
  "error.auth.companySignInCancelled": "Firemní přihlášení bylo zrušeno.",
  "error.auth.companySignInTimeout": "Firemní přihlášení trvalo příliš dlouho. Otevřete přihlašovací stránku znovu.",
  "error.auth.companySignInRefused": "Přihlášení u vaší společnosti bylo zrušeno nebo odmítnuto.",
  "error.auth.companySignInDomainMismatch": "Firemní účet má e-mail na doméně, která není v nastavení.",
  "error.auth.companySignInAccountDisabled": "Vaše společnost tento účet vypnula. Obraťte se na svého správce.",
  "error.auth.companySignInOff": "Firemní přihlášení je pro tento e-mail vypnuto.",
  "error.auth.companySignInEmailMissing": "Váš firemní účet neposkytl ověřenou e-mailovou adresu.",
  "error.auth.companySignInUnavailable": "Tato aplikace OpenBot nemůže otevřít prohlížeč pro firemní přihlášení.",
  "error.auth.companySignInProviderRejected": "Poskytovatel nepřijal ID klienta nebo tajný klíč.",
  "error.auth.companySignInTokenInvalid": "Poskytovatel vrátil přihlášení, které OpenBot nemůže ověřit.",
  "error.auth.companySignInProviderUnreachable": "Poskytovatel firemního přihlášení neodpověděl.",
  "error.auth.companySignInDomainTaken": "Jedna z těchto domén se už přihlašuje přes jiný server.",
  "error.auth.companySignInNoServer": "Před nastavením firemního přihlášení spusťte tento server.",
  "error.auth.browserExtensionNotListed":
    "OpenBot toto rozšíření nerozpoznává. Klikněte na Zrušit a nainstalujte OpenBot z Internetového obchodu Chrome. E-mailový kód použijte pouze tehdy, pokud jste toto rozšíření získali z repozitáře OpenBot na GitHubu.",
} as const satisfies PartialTranslation<typeof source>;
