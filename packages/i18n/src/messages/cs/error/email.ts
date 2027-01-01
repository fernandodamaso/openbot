import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/error/email";

export const messages = {
  "error.email.serverTooOld": "Tento server nepodporuje E-mail. Aktualizujte OpenBot na počítači, na kterém běží.",
  "error.email.tooLargeToSend": "Tento e-mail je příliš velký na odeslání do tohoto klienta.",
  "error.email.auth": "Poštovní server nepřijímá toto uživatelské jméno a heslo.",
  "error.email.imapOff":
    "Pro tuto schránku je vypnutý IMAP, takže ji OpenBot nemůže číst. Zapněte IMAP v nastavení svého poskytovatele e-mailu nebo ověřte, zda jej váš tarif zahrnuje.",
  "error.email.appPassword":
    "Tento poskytovatel vyžaduje heslo pro aplikaci, nikoli běžné heslo. Vytvořte heslo pro aplikaci v nastavení svého účtu a použijte jej zde.",
  "error.email.appPasswordRefused":
    "Poskytovatel nepřijal uživatelské jméno ani heslo pro aplikaci. Zkontrolujte obojí: běžné heslo nefunguje a uživatelské jméno v Nastavení serveru se může lišit od vaší e-mailové adresy.",
  "error.email.oauthOnly":
    "Tento poskytovatel přijímá pouze vlastní přihlášení, nikoli heslo. OpenBot se k němu zatím neumí připojit.",
  "error.email.signInAgain": "Microsoft ukončil přihlášení k této schránce. Přihlaste se znovu na stránce E-mail.",
  "error.email.microsoftRefused":
    "Microsoft tuto schránku neotevřel. Vyberte účet Microsoft této adresy a zkontrolujte, zda je v nastavení Outlooku zapnutý IMAP. U pracovního nebo školního účtu požádejte správce o zapnutí IMAP.",
  "error.email.microsoftDeclined":
    "Přihlášení přes Microsoft nebylo dokončeno. U pracovního nebo školního účtu může být nutné, aby správce OpenBot nejprve schválil.",
  "error.email.network":
    "OpenBot se nemůže připojit k poštovnímu serveru. Zkontrolujte název serveru, port a připojení k internetu.",
  "error.email.tls":
    "Poštovní server neposkytl platné zabezpečené připojení. Zkontrolujte název serveru a nastavení zabezpečení.",
  "error.email.timeout": "Poštovní server neodpověděl včas. Zkuste to znovu.",
  "error.email.server": "Poštovní server požadavek odmítl. Zkuste to znovu později.",
  "error.email.senderRefused":
    "Poštovní server neumožňuje této schránce odesílat z této adresy. Vyberte jinou adresu v poli Od.",
  "error.email.recipientRefused":
    "Poštovní server odmítl příjemce. Zkontrolujte adresy v polích Komu, Kopie a Skrytá kopie.",
  "error.email.messageRefused":
    "Poštovní server tento e-mail odmítl a neodeslal jej. Upravte e-mail nebo se zeptejte svého poskytovatele e-mailu na důvod.",
  "error.email.busy":
    "Poštovní server nyní nemůže tento e-mail přijmout, takže nebyl odeslán. Zkuste to znovu později.",
  "error.email.maybeSent":
    "Poštovní server tento e-mail nepotvrdil, takže již může být odeslán. Než jej odešlete znovu, zeptejte se příjemce.",
  "error.email.keywords": "Tento poštovní server neumí u zpráv ukládat štítky.",
  "error.email.duplicate": "Toto již existuje.",
  "error.email.limit": "Tento server dosáhl maximálního počtu schránek. Před přidáním další některou odeberte.",
  "error.email.missing": "Toto již neexistuje. Načtěte poštu znovu.",
  "error.email.tooLarge": "Soubory jsou příliš velké. Odešlete méně souborů nebo menší soubory.",
  "error.email.filesGone": "Přiložené soubory již na serveru nejsou. Odeberte je a přiložte znovu.",
  "error.email.secretStorage": "OpenBot nemůže na tomto počítači uložit heslo k poště.",
  "error.email.saveFailed": "OpenBot nemůže na tomto počítači uložit nastavení e-mailu.",
  "error.email.noReply": "Model nenapsal žádnou odpověď. Zkuste to znovu.",
} as const satisfies PartialTranslation<typeof source>;
