import type { PartialTranslation } from "../../message";
import type { messages as source } from "../en/attachment";

export const messages = {
  "attachment.openFile": "Otevřít soubor",
  "attachment.preview": "Náhled {name}",
  "attachment.download": "Stáhnout {name}",
  "attachment.downloadProgress": "{received} z {total}",
  "attachment.stopDownload": "Zastavit stahování {name}, {percent} %",
  "attachment.downloadFailed": "Stahování se nezdařilo",
  "attachment.retryDownload": "Znovu stáhnout {name}",
  "attachment.open": "Otevřít {name}",
  "attachment.loadMedia": "Přehrát {name}",
  "attachment.showPicture": "Zobrazit {name}",
  "attachment.previewUnavailable": "Náhled není k dispozici.",
  "attachment.error.preview": "Náhled souboru {name} se nepodařilo zobrazit. Zkuste to znovu.",
  "attachment.error.download": "Přílohy se nepodařilo stáhnout. Zkuste to znovu.",
  "attachment.error.open": "Tuto přílohu se nepodařilo otevřít ani uložit. Zkuste to znovu.",
  "attachment.error.openFile": "Tento soubor se nepodařilo otevřít. Zkuste to znovu.",
  "attachment.error.fileFallback": "Soubor",
  "attachment.error.fileNotFound": "Soubor „{name}“ nebyl na této cestě nalezen. Možná byl přesunut nebo smazán.",
  "attachment.error.linkBesideOriginal":
    "Tento odkaz je relativní k původnímu souboru a příloha si svou složku nezachovává. Požádejte agenta, aby poslal i odkazovaný soubor, nebo otevřete původní soubor ze složky agenta.",
  "attachment.error.previewFile": "Náhled souboru „{name}“ se nepodařilo zobrazit. Zkuste to znovu.",
} as const satisfies PartialTranslation<typeof source>;
