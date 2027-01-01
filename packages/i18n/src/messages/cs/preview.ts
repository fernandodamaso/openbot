import type { PartialTranslation } from "../../message";
import type { messages as source } from "../en/preview";

export const messages = {
  "preview.panel.label": "Náhled souboru",
  "preview.panel.resize": "Změnit velikost náhledu souboru",
  "preview.panel.copy": "Kopírovat text souboru",
  "preview.panel.openExternally": "Otevřít soubor externě",
  "preview.panel.download": "Stáhnout soubor",
  "preview.panel.reveal": "Zobrazit soubor ve složce",
  "preview.panel.transfer.title": "Stahování ze serveru",
  "preview.panel.transfer.speed": "{size}/s",
  "preview.panel.transfer.timeLeft": "Zbývá {time}",
  "preview.panel.close": "Zavřít náhled souboru",
  "preview.panel.back": "Zpět",
  "preview.panel.rawMarkdown": "Zobrazit zdrojový Markdown",
  "preview.panel.rawHtml": "Zobrazit zdrojové HTML",
  "preview.panel.wrapLines": "Zalamovat dlouhé řádky",
  "preview.folder.empty": "Tato složka je prázdná.",
  "preview.folder.truncated": "Zobrazeno je pouze prvních {limit} položek.",
  "preview.truncated": "Náhled byl zkrácen po {limit} znacích.",
  "preview.withoutColors": "Zobrazeno bez barev, protože soubor nebo některý z jeho řádků je velmi dlouhý.",
  "preview.unavailable": "Náhled není k dispozici.",
  "preview.unsupported.title": "Náhled není k dispozici",
  "preview.unsupported.description": "Tento typ souboru lze otevřít ve výchozí aplikaci.",
  "preview.unsupported.openExternally": "Otevřít externě",
  "preview.blankPage.description":
    "Tato stránka potřebuje soubory nebo funkce prohlížeče, které náhled nemá. Požádejte agenta o verzi, která zde bude fungovat.",
  "preview.tooLarge.title": "Soubor je pro náhled příliš velký",
  "preview.tooLarge.description": "Náhledy končí na 100 MB. Tento soubor můžete otevřít ve výchozí aplikaci.",
  "preview.tooLarge.pageDescription":
    "HTML stránky se zde zobrazují do velikosti {megabytes} MB. Chcete-li soubor vidět, otevřete ho mimo OpenBot.",
  "preview.opening": "Otevírání {name}…",
  "preview.spreadsheet.readFailed": "Tuto tabulku se nepodařilo přečíst.",
  "preview.spreadsheet.tooLarge":
    "Tato tabulka je pro náhled příliš velká. Chcete-li ji vidět celou, soubor otevřete nebo stáhněte.",
  "preview.spreadsheet.truncated": "Náhled je omezen na prvních {rows} řádků a {columns} sloupců.",
  "preview.spreadsheet.editCell": "Upravit buňku {cell}",
  "preview.spreadsheet.readCellFailed": "Tuto buňku se nepodařilo přečíst.",
  "preview.spreadsheet.saveCellFailed": "Tuto buňku se nepodařilo uložit.",
  "preview.document.readFailed": "Tento dokument se nepodařilo přečíst.",
  "preview.document.empty": "Tento dokument nemá žádný text k zobrazení.",
  "preview.document.truncated": "Náhled je omezen na první část dokumentu.",
} as const satisfies PartialTranslation<typeof source>;
