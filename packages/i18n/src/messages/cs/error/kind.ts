import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/error/kind";

export const messages = {
  "error.kind.network": "Nepodařilo se připojit. Zkontrolujte připojení a zkuste to znovu.",
  "error.kind.timeout": "Požadavek trval příliš dlouho. Než to zkusíte znovu, ověřte, zda se akce dokončila.",
  "error.kind.storage":
    "Není dostatek místa v úložišti. Uvolněte místo na počítači, kde běží OpenBot, a zkuste to znovu.",
  "error.kind.databaseBusy":
    "OpenBot nemohl uložit změny, protože jeho databáze je zaneprázdněná. Chvíli počkejte a zkuste to znovu. Může to způsobovat jiný program na počítači s OpenBotem.",
  "error.kind.filePermission":
    "OpenBot nemá oprávnění dokončit tuto akci. Zkontrolujte oprávnění souboru nebo složky a zkuste to znovu.",
  "error.kind.notFound":
    "Požadovaný soubor nebo složku se nepodařilo najít. Obnovte jej nebo vyberte jiný a zkuste to znovu.",
  "error.kind.readOnly": "Tato složka je jen pro čtení. Vyberte složku, do které lze zapisovat, a zkuste to znovu.",
  "error.kind.conflict": "Položka s tímto názvem už existuje. Vyberte jiný název a zkuste to znovu.",
  "error.kind.auth": "Ověření se nezdařilo. Zkontrolujte svůj účet nebo připojení k serveru a zkuste to znovu.",
  "error.kind.permission": "K dokončení této akce nemáte oprávnění. Požádejte vlastníka o přístup.",
  "error.kind.rateLimit": "Příliš mnoho požadavků. Chvíli počkejte a zkuste to znovu.",
  "error.kind.service": "Služba není dostupná. Chvíli počkejte a zkuste to znovu.",
  "error.kind.clock":
    "Zabezpečené připojení se nezdařilo, protože datum nebo čas na počítači s OpenBotem je pravděpodobně nesprávný. Opravte datum a čas a zkuste to znovu.",
  "error.kind.interrupted": "Připojení bylo ukončeno před dokončením odpovědi. Odešlete zprávu znovu.",
} as const satisfies PartialTranslation<typeof source>;
