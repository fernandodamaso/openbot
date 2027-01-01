import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/error/attachment";

export const messages = {
  "error.attachment.notFound": "Příloha nebyla nalezena.",
  "error.attachment.fileTooLarge": "Soubor překračuje limit 100 MB.",
  "error.attachment.namedFileTooLarge": "Soubor {name} je větší než limit 100 MB.",
  "error.attachment.emptyFile":
    "Soubor {name} je prázdný nebo jej OpenBot nemůže přečíst. Znovu soubor uložte a přiložte jej znovu.",
  "error.attachment.totalTooLarge": "Přílohy překračují celkový limit 250 MB.",
  "error.attachment.unavailable": "Tento soubor už není dostupný.",
  "error.attachment.noApp":
    "Žádná aplikace v tomto počítači tento soubor neotevřela. Stáhněte si jej a otevřete ze správce souborů.",
  "error.attachment.downloadsUnavailable":
    "OpenBot nemůže najít ani vytvořit složku Stažené soubory. Zkontrolujte složku a zkuste to znovu.",
  "error.attachment.tooMany": "Vyberte nejvýše {limit} souborů.",
  "error.attachment.hiddenFiles":
    "Další soubory v této zprávě ({total}): {names}. Chcete-li je zobrazit, aktualizujte OpenBot.",
  "error.attachment.mediaUnsupported":
    "Tento server nepodporuje přílohy MP3 ani MOV. Aktualizujte OpenBot na hostiteli a zkuste to znovu.",
  "error.attachment.emlUnsupported":
    "Tento server nepodporuje přílohy EML. Aktualizujte OpenBot na hostiteli a zkuste to znovu.",
  "error.attachment.zipUnsupported":
    "Tento server nepodporuje přílohy ZIP. Aktualizujte OpenBot na hostiteli a zkuste to znovu.",
  "error.attachment.mp4Unsupported":
    "Tento server nepodporuje přílohy MP4. Aktualizujte OpenBot na hostiteli a zkuste to znovu.",
  "error.attachment.svgUnsupported":
    "Tento server nepodporuje přílohy SVG. Aktualizujte OpenBot na hostiteli a zkuste to znovu.",
  "error.attachment.previewTooLarge": "Soubor překračuje limit 100 MB.",
} as const satisfies PartialTranslation<typeof source>;
