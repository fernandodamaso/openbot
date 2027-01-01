import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/error/vault";

export const messages = {
  "error.vault.closed": "OpenBot nemůže přečíst Trezor. Postup najdete v Nastavení serveru > Trezor.",
  "error.vault.unavailable": "Tento počítač nemá úložiště tajných údajů, takže Trezor nemůže ukládat položky.",
  "error.vault.unreadable": "Soubor Trezoru je nečitelný. Chcete-li jej znovu používat, resetujte Trezor.",
  "error.vault.tooLarge": "Trezor je plný. Smažte některé položky a zkuste to znovu.",
  "error.vault.itemMissing": "Tato položka už v Trezoru není.",
  "error.vault.valueTooLong": "Hodnota je příliš dlouhá.",
  "error.vault.websiteInvalid": "Zadejte adresu webu HTTP nebo HTTPS.",
  "error.vault.passwordRequired": "Zadejte heslo.",
  "error.vault.twoStepKeyInvalid":
    "Toto není klíč dvoufázového ověření. Zadejte instalační klíč nebo odkaz otpauth:// daného webu.",
  "error.vault.cardNumberInvalid": "Zadejte platné číslo karty.",
  "error.vault.securityCodeInvalid": "Zadejte bezpečnostní kód o délce 3 nebo 4 číslice.",
  "error.vault.expiryInvalid": "Zadejte platný měsíc a rok platnosti.",
  "error.vault.contactEmpty": "Zadejte jméno, adresu, telefonní číslo nebo e-mailovou adresu.",
  "error.vault.contactMissing": "Fakturační kontakt už v Trezoru není.",
  "error.vault.apiKeyRequired": "Zadejte API klíč.",
  "error.vault.apiKeyNameInvalid":
    "Zadejte název proměnné z velkých písmen A–Z, číslic a _, který začíná písmenem, například OPENAI_API_KEY.",
  "error.vault.apiKeyNameTaken": "Trezor už obsahuje API klíč s tímto názvem proměnné.",
  "error.vault.apiKeyAgentTaken": "Vybraný agent už má API klíč s tímto názvem proměnné.",
  "error.vault.agentsRequired": "Vyberte alespoň jednoho agenta.",
  "error.vault.csvInvalid": "Tento soubor není export hesel ve formátu CSV.",
  "error.vault.csvTooLarge": "Soubor CSV je příliš velký.",
  "error.vault.csvRowTooLarge":
    "Jedna položka v souboru CSV je větší než {size} KB. Smažte její poznámky nebo položku ze souboru odeberte a importujte jej znovu.",
  "error.vault.csvListTooLarge":
    "Tento soubor má pro Trezor tohoto serveru příliš mnoho přihlášení, takže se nic neimportovalo. Trezor dokáže ze serveru zobrazit {limit} položek a méně, pokud mají dlouhé poznámky. Importujte soubor s méně přihlášeními nebo kratšími poznámkami.",
  "error.vault.csvListFull": {
    one: "Trezor importoval {count} přihlášení z tohoto souboru a na další už nemá místo. Dokáže ze serveru zobrazit {limit} položek a méně, pokud mají dlouhé poznámky. Smažte některé položky a importujte soubor znovu.",
    few: "Trezor importoval {count} přihlášení z tohoto souboru a na další už nemá místo. Dokáže ze serveru zobrazit {limit} položek a méně, pokud mají dlouhé poznámky. Smažte některé položky a importujte soubor znovu.",
    many: "Trezor importoval {count} přihlášení z tohoto souboru a na další už nemá místo. Dokáže ze serveru zobrazit {limit} položek a méně, pokud mají dlouhé poznámky. Smažte některé položky a importujte soubor znovu.",
    other:
      "Trezor importoval {count} přihlášení z tohoto souboru a na další už nemá místo. Dokáže ze serveru zobrazit {limit} položek a méně, pokud mají dlouhé poznámky. Smažte některé položky a importujte soubor znovu.",
  },
  "error.vault.csvPartlyImported": {
    one: "{reason} Trezor před touto chybou importoval {count} přihlášení. Importujte soubor znovu pro přidání zbývajících přihlášení. Trezor přeskočí přihlášení, která už má.",
    few: "{reason} Trezor před touto chybou importoval {count} přihlášení. Importujte soubor znovu pro přidání zbývajících přihlášení. Trezor přeskočí přihlášení, která už má.",
    many: "{reason} Trezor před touto chybou importoval {count} přihlášení. Importujte soubor znovu pro přidání zbývajících přihlášení. Trezor přeskočí přihlášení, která už má.",
    other:
      "{reason} Trezor před touto chybou importoval {count} přihlášení. Importujte soubor znovu pro přidání zbývajících přihlášení. Trezor přeskočí přihlášení, která už má.",
  },
} as const satisfies PartialTranslation<typeof source>;
