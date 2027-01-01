import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/error/computerUse";

export const messages = {
  "error.computerUse.noAppToDrag": "Toto sestavení OpenBot nemá žádnou aplikaci k přetažení.",
  "error.computerUse.helpWindowChanged": "Okno nápovědy k oprávněním se změnilo ještě před začátkem přetažení.",
  "error.computerUse.noAppToShow": "Toto sestavení OpenBot nemá žádnou aplikaci k zobrazení.",
  "error.computerUse.screenModel": "Glide potřebuje dostupný model Codex, Claude nebo Gemini, který umí číst obrázky.",
  "error.computerUse.assistantFailed": "Asistent nemohl tento krok dokončit. Zkuste to znovu.",
  "error.computerUse.noAnswer": "Model nevrátil žádnou odpověď. Řekněte to prosím znovu.",
  "error.computerUse.signedOut": "Účet AI je odhlášený. Přihlaste se znovu v OpenBot.",
  "error.computerUse.busy": "OpenBot je zaneprázdněný jinými požadavky. Zkuste to znovu za chvíli.",
  "error.computerUse.overloaded": "Model je právě zaneprázdněný. Zkuste to znovu za chvíli.",
  "error.computerUse.offline": "Nelze se spojit s modelem. Zkontrolujte připojení k internetu.",
  "error.computerUse.permissionRequest":
    "Zkontrolujte systémovou žádost o oprávnění. OpenBot se zastavil a vymazal frontu.",
  "error.computerUse.queueFull": "Fronta je plná. Počkejte, až některý požadavek skončí.",
  "error.computerUse.enable":
    "Povolte v OpenBot Ovládání počítače a přístup k obrazovce, abyste mohli ovládat aplikace.",
  "error.computerUse.changed": "Cílové okno se změnilo. Řekněte, co dělat dál.",
  "error.computerUse.promptInTheWay": "Toto místo zakrývá zpráva macOS. Odpovězte na ni a požádejte mě znovu.",
  "error.computerUse.backgroundDrag": "V tomto okně nelze táhnout bez přesunu ukazatele myši. Zastavil jsem se.",
  "error.computerUse.protectedApp":
    "Nemohu ovládat OpenBot, správce hesel, terminály ani systémová nastavení a nástroje. Proveďte prosím tento krok sami.",
  "error.computerUse.limit": "Tuto úlohu jsem pozastavil. Požádejte mě o pokračování.",
  "error.computerUse.noDriver": "Tento počítač nemá ovladač pro Ovládání počítače.",
  "error.computerUse.socketPathTooLong":
    "Cesta k soketu pro Ovládání počítače má {length} znaků, ale tento systém povoluje nejvýše {limit}.",
  "error.computerUse.socketDirectoryNotDirectory": "Složka soketu pro Ovládání počítače {path} není adresář.",
  "error.computerUse.socketDirectoryOtherOwner": "Složka soketu pro Ovládání počítače {path} patří jinému uživateli.",
  "error.computerUse.socketDirectoryShared":
    "Složka soketu pro Ovládání počítače {path} je přístupná jiným uživatelům.",
  "error.computerUse.socketNotReady": "Nepřijal připojení do {seconds} sekund. {reason}",
  "error.computerUse.stoppedByUser":
    "Uživatel zastavil Ovládání počítače pro tohoto agenta. V tomto tahu už Ovládání počítače nepoužívejte.",
  "error.computerUse.pressUnconfirmed":
    "{detail}. Aplikace toto stisknutí nepotvrdila, takže už mohlo proběhnout. Než stisknete znovu, přečtěte okno a zkontrolujte výsledek, například tiskovou frontu.",
} as const satisfies PartialTranslation<typeof source>;
