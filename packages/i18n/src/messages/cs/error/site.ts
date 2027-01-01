import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/error/site";

export const messages = {
  "error.site.absolutePath": "Vyberte absolutní cestu ke složce webu.",
  "error.site.rootSymlink": "Symbolické odkazy nejsou na hostovaných webech povoleny.",
  "error.site.notDirectory": "Zdroj webu musí být složka.",
  "error.site.outsideWorkspace": "Web musí být uvnitř pracovního prostoru tohoto agenta nebo ve složce OpenBot Shared.",
  "error.site.packageJsonInvalid": "Soubor package.json webu není platný.",
  "error.site.astroServerOutput": "Astro musí používat statický výstup.",
  "error.site.astroAdapter": "Serverové adaptéry Astro a integrace React nejsou povoleny.",
  "error.site.astroApiRoutes": "API trasy a serverové akce Astro nejsou povoleny.",
  "error.site.astroMiddleware": "Middleware a serverový zdrojový kód Astro nejsou povoleny.",
  "error.site.astroNotBuilt": "Nejprve projekt Astro sestavte. Vyžaduje se jeho existující složka dist/.",
  "error.site.astroDistNotDirectory": "Složka Astro dist/ musí být skutečná složka.",
  "error.site.astroDistOutside": "Složka Astro dist/ musí zůstat uvnitř složky projektu.",
  "error.site.directoryOutsideRoot": "Složky webu musí zůstat uvnitř kořenové složky zdroje.",
  "error.site.siteTooLarge": "Web překračuje limit 25 MB.",
  "error.site.missingIndex": "Kořenová složka webu musí obsahovat soubor index.html.",
  "error.site.symlink": "Symbolické odkazy nejsou povoleny: {name}",
  "error.site.unsupportedEntry": "Nepodporovaná položka webu: {name}",
  "error.site.tooManyFiles": "Web může obsahovat nejvýše {limit} souborů.",
  "error.site.hiddenFile": "Skryté soubory nejsou povoleny: {path}",
  "error.site.unsafePath": "Tato cesta k souboru není povolena: {path}",
  "error.site.secretFile": "Přihlašovací údaje, soukromé klíče a serverový zdrojový kód nejsou povoleny: {path}",
  "error.site.fileType": "Tento typ souboru není povolen: {path}",
  "error.site.fileOutsideRoot": "Soubory webu musí zůstat uvnitř kořenové složky zdroje: {path}",
  "error.site.fileTooLarge": "Soubor překračuje limit 25 MB: {path}",
  "error.site.uploadReleased": "OpenBot uvolnil pozici pro web. Při dalším publikování začne nahrávání znovu. {reason}",
  "error.site.uploadUnconfirmed":
    "Zkontrolujte seznam webů. Pokud web chybí, ponechte OpenBot spuštěný a zkuste to znovu na stejném počítači nebo serveru se stejnými soubory a nastavením. Nedokončené nahrávání může držet pozici až {minutes} min, aniž by se zobrazilo v seznamu. {reason}",
  "error.site.hiddenUploadLimit":
    "Nedokončené nahrávání drží pozici až {minutes} min a není v seznamu webů. Chcete-li ho dokončit, publikujte stejné soubory znovu. {reason}",
  "error.site.notListedHere":
    "Tento server nemůže tento web najít. Může patřit jinému serveru nebo jinému účtu OpenBot, případně vypršel nebo byl smazán. Požádejte agenta na serveru, který ho publikoval, nebo publikujte nový web na nové adrese.",
  "error.site.serverLimit": {
    one: "Tento server dosáhl limitu {count} aktivního webu. Chcete-li publikovat další web, smažte některý web nebo použijte cloudový server s tarifem, který nabízí více webů.",
    few: "Tento server dosáhl limitu {count} aktivních webů. Chcete-li publikovat další web, smažte některý web nebo použijte cloudový server s tarifem, který nabízí více webů.",
    many: "Tento server dosáhl limitu {count} aktivního webu. Chcete-li publikovat další web, smažte některý web nebo použijte cloudový server s tarifem, který nabízí více webů.",
    other:
      "Tento server dosáhl limitu {count} aktivních webů. Chcete-li publikovat další web, smažte některý web nebo použijte cloudový server s tarifem, který nabízí více webů.",
  },
  "error.site.sharedLimitLicensed":
    "Servery vašeho účtu bez tarifu sdílejí své aktivní weby a všechny jsou obsazené. Chcete-li zde publikovat web, smažte některý web na jednom z těchto serverů, nebo použijte cloudový server s tarifem, který nabízí více webů.",
  "error.site.accountLimit":
    "Váš účet má maximální počet aktivních webů napříč všemi svými servery: {count}. Chcete-li publikovat další web, některý smažte.",
  "error.site.unlinkedLimit": {
    one: "Tento počítač není server a jeho účet dosáhl limitu {count} aktivního webu. Chcete-li publikovat další web, smažte některý web nebo použijte cloudový server s tarifem, který nabízí více webů.",
    few: "Tento počítač není server a jeho účet dosáhl limitu {count} aktivních webů. Chcete-li publikovat další web, smažte některý web nebo použijte cloudový server s tarifem, který nabízí více webů.",
    many: "Tento počítač není server a jeho účet dosáhl limitu {count} aktivního webu. Chcete-li publikovat další web, smažte některý web nebo použijte cloudový server s tarifem, který nabízí více webů.",
    other:
      "Tento počítač není server a jeho účet dosáhl limitu {count} aktivních webů. Chcete-li publikovat další web, smažte některý web nebo použijte cloudový server s tarifem, který nabízí více webů.",
  },
} as const satisfies PartialTranslation<typeof source>;
