import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/error/connector";

export const messages = {
  "error.connector.githubUnavailable": "Toto sestavení OpenBot neobsahuje GitHub App.",
  "error.connector.githubDenied": "Přihlášení přes GitHub bylo odmítnuto.",
  "error.connector.githubCodeExpired": "Platnost kódu GitHub vypršela. Připojte GitHub znovu.",
  "error.connector.githubDeviceFlowDisabled": "GitHub App nepovoluje přihlášení zařízení.",
  "error.connector.githubClientUnknown": "GitHub nezná Client ID této GitHub App.",
  "error.connector.githubUnexpected": "GitHub poslal neočekávanou odpověď: {detail}",
  "error.connector.githubUnreachable": "OpenBot se nemůže spojit se službou GitHub: {detail}",
  "error.connector.githubOffline":
    "OpenBot se nemůže spojit se službou GitHub. Zkontrolujte připojení k internetu a nastavení DNS počítače nebo serveru, na kterém OpenBot běží, a zkuste to znovu.",
  "error.connector.githubExpired": "Platnost připojení ke službě GitHub vypršela. Připojte GitHub znovu.",
  "error.connector.githubTooManyAccounts":
    "OpenBot může připojit nejvýše {limit} účtů GitHub. Nejprve jeden účet odeberte.",
  "error.connector.githubFileUnreadable": "Soubor připojení ke službě GitHub nelze přečíst.",
  "error.connector.githubFileTooLarge": "Soubor připojení ke službě GitHub je příliš velký.",
  "error.connector.linkDenied": "Přihlášení ke službě Link bylo odmítnuto.",
  "error.connector.linkCodeExpired": "Platnost přihlášení ke službě Link vypršela. Připojte Link znovu.",
  "error.connector.linkUnexpected": "Služba Link poslala neočekávanou odpověď: {detail}",
  "error.connector.linkUnreachable": "OpenBot se nemůže spojit se službou Link: {detail}",
  "error.connector.linkExpired": "Platnost připojení ke službě Link vypršela. Připojte Link znovu.",
  "error.connector.linkNotConnected": "Link není připojen. Připojte jej v Nastavení serveru > Trezor > Karty.",
  "error.connector.linkNoCard": "Účet Link nemá žádnou kartu. Přidejte kartu ve službě Link.",
  "error.connector.linkFileUnreadable": "Soubor připojení ke službě Link nelze přečíst.",
  "error.connector.linkFileTooLarge": "Soubor připojení ke službě Link je příliš velký.",
  "error.connector.nearSignIn": "Chcete-li používat kryptopeněženku, přihlaste se do OpenBot.",
  "error.connector.nearServiceUnavailable": "Služba kryptopeněženky není dostupná. Zkuste to později.",
  "error.connector.nearWalletNotFound": "Tato peněženka nepatří k tomuto účtu ani serveru OpenBot.",
  "error.connector.nearWalletLimit": "Dnes bylo vytvořeno příliš mnoho nových peněženek. Zkuste to zítra.",
  "error.connector.nearProviderBusy": "Služba NEAR Intents momentálně neodpovídá. Zkuste to za několik minut.",
  "error.connector.nearNoWallet":
    "Žádná kryptopeněženka není nastavena. Nastavte ji v Nastavení serveru > Trezor > Krypto.",
  "error.connector.nearWalletExists": "Kryptopeněženka je už nastavena.",
  "error.connector.nearFrozen":
    "Platby z kryptopeněženky jsou pozastavené. Obnovte je v Nastavení serveru > Trezor > Krypto.",
  "error.connector.nearAgentNotAllowed":
    "Tento agent nemůže platit z kryptopeněženky. Zapněte mu to v Nastavení serveru > Trezor > Krypto.",
  "error.connector.nearGrantExpired":
    "OpenBot nemá oprávnění k platbám z kryptopeněženky. Obnovte jej v Nastavení serveru > Trezor > Krypto.",
  "error.connector.nearUnknownAsset": "Kryptopeněženka nemá aktivum {asset}.",
  "error.connector.nearAmountInvalid": "{amount} není platná částka aktiva {asset}.",
  "error.connector.nearRecipientInvalid": "{recipient} není účet NEAR ani adresa ve formátu chain:address.",
  "error.connector.nearRefused": "NEAR Intents Agent API odmítlo požadavek: {detail}",
  "error.connector.nearUnexpected": "NEAR Intents Agent API poslalo neočekávanou odpověď: {detail}",
  "error.connector.nearUnreachable": "OpenBot se nemůže spojit s NEAR Intents Agent API: {detail}",
  "error.connector.nearFileUnreadable": "Soubor kryptopeněženky nelze přečíst.",
  "error.connector.nearFileTooLarge": "Soubor kryptopeněženky je příliš velký.",
  "error.connector.nearSigningCanceled": "Podpis byl zrušen.",
  "error.connector.nearSigningExpired": "Podpis nedorazil včas. Zkuste to znovu.",
  "error.connector.nearSigningInvalid": "Podpis z prohlížeče není platný.",
  "error.connector.nearSigningBusy": "V prohlížeči čeká jiný podpis. Nejprve jej dokončete nebo zrušte.",
  "error.connector.nearPolicyCooldown": "Pravidla peněženky můžete znovu změnit v {time}.",
  "error.connector.nearPolicyPending": "Změna pravidel se nedokončila. Zkuste to za několik minut.",
  "error.connector.nearDeclined": "Vlastník platbu odmítl.",
  "error.connector.nearUncertain":
    "OpenBot neví, zda byla platba odeslána. Neplaťte znovu. Vlastník může zkontrolovat historii peněženky.",
  "error.connector.nearPaymentFailed": "Platba selhala: {detail}",
  "error.connector.nearPaymentUnknown": "Tato platba už nečeká na odpověď.",
  "error.connector.nearRuleFull": "Platební pravidlo může mít nejvýše {limit} příjemců.",
  "error.connector.nearRulesFull": "Peněženka může mít nejvýše {limit} platebních pravidel.",
  "error.connector.onePasswordCliMissing":
    "OpenBot nemůže najít 1Password CLI. Nainstalujte jej a zapněte integraci v aplikaci 1Password, nebo použijte token servisního účtu.",
  "error.connector.onePasswordCliInstallFailed":
    "OpenBot nemohl nainstalovat 1Password CLI. Zkontrolujte připojení k internetu a zkuste to znovu.",
  "error.connector.onePasswordCliSignedOut":
    "1Password CLI není přihlášeno. Zapněte jeho integraci v aplikaci 1Password a připojte jej znovu.",
  "error.connector.onePasswordAppUnreachable":
    "OpenBot se nemůže spojit s aplikací 1Password. Otevřete 1Password a odemkněte jej. V Nastavení > Vývojář zkontrolujte, zda je zapnutá volba „Integrate with 1Password CLI“. Poté to zkuste znovu.",
  "error.connector.onePasswordCliFailed": "1Password CLI selhalo: {detail}",
  "error.connector.onePasswordCliForbidden":
    "Váš účet 1Password vám neumožňuje vytvořit sdílený trezor ani servisní účet. Požádejte vlastníka nebo správce účtu o toto oprávnění, nebo jej požádejte o token servisního účtu a klikněte na „Použít token“.",
  "error.connector.onePasswordUnexpected": "1Password poslal neočekávanou odpověď: {detail}",
  "error.connector.onePasswordTokenRejected": "1Password nepřijal token servisního účtu.",
  "error.connector.onePasswordUnreachable":
    "OpenBot se nemůže spojit se službou 1Password. Zkontrolujte připojení k internetu a zkuste to znovu.",
  "error.connector.onePasswordRateLimited":
    "Služba 1Password obdržela příliš mnoho požadavků. Počkejte několik minut a zkuste to znovu.",
  "error.connector.onePasswordRequestLimit":
    "Služba 1Password obdržela příliš mnoho požadavků ze servisních účtů. Zkuste to za 1 hodinu. Pokud to bude dál selhávat, váš účet 1Password dosáhl denního limitu: zkuste to za 24 hodin. Do tohoto limitu se počítají všechny servisní účty vašeho účtu.",
  "error.connector.onePasswordNoVault":
    "Servisní účet nemůže číst žádný trezor. Udělte mu přístup k trezoru a zkuste to znovu.",
  "error.connector.onePasswordReadFailed":
    "OpenBot nemůže přečíst vaše přihlašovací údaje v 1Password. Odpojte 1Password a znovu jej připojte.",
  "error.connector.onePasswordFileUnreadable": "Soubor připojení k 1Password nelze přečíst.",
  "error.connector.onePasswordFileTooLarge": "Soubor připojení k 1Password je příliš velký.",
  "error.connector.bitwardenFailed":
    "Nepodařilo se přečíst Bitwarden. Nainstalujte bw CLI, přihlaste se, odemkněte jej a vytvořte jednu složku s názvem Shared with OpenBot. Připojte se pomocí nového klíče relace.",
  "error.connector.bitwardenCliMissing":
    "OpenBot nemůže najít Bitwarden CLI. Nainstalujte bw, ověřte, že funguje v novém terminálu, a připojte se znovu.",
  "error.connector.bitwardenFolderMissing":
    "Bitwarden musí mít přesně jednu složku s názvem Shared with OpenBot. Vytvořte ji nebo odeberte duplicitní a připojte se znovu.",
  "error.connector.bitwardenHostInput":
    "Zadejte adresu HTTPS serveru, API klíč client_id a client_secret a hlavní heslo.",
  "error.connector.bitwardenHostFailed":
    "Nepodařilo se otevřít Bitwarden na tomto serveru. Zkontrolujte adresu serveru, API klíč a hlavní heslo a ověřte, že existuje jedna složka s názvem Shared with OpenBot. Poté se připojte znovu.",
  "error.connector.bitwardenHostSignInFailed":
    "Nepodařilo se přihlásit k Bitwarden na tomto serveru. Zkontrolujte adresu serveru a API klíč a připojte se znovu.",
  "error.connector.bitwardenHostUnlockFailed":
    "Nepodařilo se odemknout Bitwarden na tomto serveru. Zkontrolujte hlavní heslo a připojte se znovu.",
  "error.connector.bitwardenCliInstallFailed":
    "Nepodařilo se nainstalovat Bitwarden CLI na tomto serveru. Zkontrolujte jeho síťové připojení a připojte se znovu.",
  "error.connector.bitwardenCliCannotStart":
    "Bitwarden CLI se na tomto serveru nespustilo. Připojte se znovu. Pokud se stále nespouští, zvolte Nápověda > Nahlásit problém.",
  "error.connector.bitwardenCliOutdated":
    "Bitwarden odmítl Bitwarden CLI na tomto serveru, protože je příliš staré. Aktualizujte OpenBot na tomto serveru a připojte se znovu. Pokud jste si bw na tento server nainstalovali sami, aktualizujte i jej.",
  "error.connector.bitwardenFileUnreadable": "Soubor připojení k Bitwarden nelze přečíst.",
  "error.connector.passwordManagerUnknown": "OpenBot tohoto správce hesel nezná.",
  "error.connector.passwordManagerMethod": "Tohoto správce hesel nelze připojit tímto způsobem.",
  "error.connector.passwordManagerNoSignIn": "Není otevřena žádná přihlašovací stránka. Připojte se znovu.",
  "error.connector.protonPassFailed": "Nepodařilo se připojit Proton Pass. Připojte jej znovu.",
  "error.connector.protonPassCliInstallFailed":
    "Nepodařilo se nainstalovat Proton Pass CLI. Zkontrolujte síťové připojení a připojte se znovu.",
  "error.connector.protonPassPlan": "Váš tarif Proton nepovoluje Proton Pass CLI. Změňte tarif a připojte se znovu.",
  "error.connector.protonPassPlanMissing":
    "Váš tarif Proton nezahrnuje Proton Pass CLI. Vyžaduje tarif Proton, který obsahuje Pass Plus. Změňte tarif a připojte se znovu.",
  "error.connector.protonPassExpired": "Přístup k Proton Pass vypršel. Připojte se znovu.",
  "error.connector.protonPassKeyInvalid": "Zadejte přístupový klíč Proton Pass začínající na pst_.",
  "error.connector.protonPassExtraPassword": "Doplňkové heslo není správné. Zadejte jej znovu.",
  "error.connector.protonPassExtraPasswordNotAsked": "Proton Pass si nevyžádal doplňkové heslo.",
  "error.connector.protonPassFileUnreadable": "Soubor připojení k Proton Pass nelze přečíst.",
  "error.connector.protonPassSignInTimeout": "Přihlášení k Proton trvalo příliš dlouho. Připojte se znovu.",
  "error.connector.protonPassSetupFailed":
    "Nepodařilo se vytvořit trezor Shared with OpenBot nebo jeho přístupový klíč v Proton Pass. Připojte se znovu.",
} as const satisfies PartialTranslation<typeof source>;
