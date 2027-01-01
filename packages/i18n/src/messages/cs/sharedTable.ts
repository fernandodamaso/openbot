import type { PartialTranslation } from "../../message";
import type { messages as source } from "../en/sharedTable";

export const messages = {
  "sharedTable.title": "Tabulky",
  "sharedTable.description": "Co si agenti uchovávají mezi úlohami, včetně agenta, který každou sadu záznamů založil",
  "sharedTable.close": "Zavřít tabulky",
  "sharedTable.loading": "Načítání tabulek…",
  "sharedTable.empty":
    "Zatím žádné tabulky. Agent si ji vytvoří sám, když úloha potřebuje uchovávat záznamy mezi kroky, a používat ji může každý agent.",
  "sharedTable.loadFailed": "Tabulky se nepodařilo načíst.",
  "sharedTable.deleteFailed": "Tuto položku se nepodařilo smazat.",
  "sharedTable.madeOutside": "Vytvořeno mimo OpenBot · smazat ji může jakýkoli agent",
  "sharedTable.keptBy": "Spravuje {name}",
  "sharedTable.keptByDeleted": "Spravuje agent, který již neexistuje",
  "sharedTable.deleteName": "Smazat {name}",
  "sharedTable.confirmDelete": "Smazat toto pro všechny agenty? Záznamy nelze obnovit.",
  "sharedTable.notCounted": "nepočítáno",
  "sharedTable.records": {
    one: "{count} záznam",
    few: "{count} záznamy",
    many: "{count} záznamu",
    other: "{count} záznamů",
  },
  "sharedTable.openName": "Otevřít {name}",
  "sharedTable.search": "Hledat záznamy",
  "sharedTable.loadingRecords": "Načítání záznamů…",
  "sharedTable.readFailed": "Záznamy se nepodařilo načíst.",
  "sharedTable.noRecords": "Tato tabulka zatím nemá žádné záznamy.",
  "sharedTable.noMatch": "Žádné odpovídající záznamy.",
  "sharedTable.record": "Záznam",
  "sharedTable.previousRecord": "Předchozí záznam",
  "sharedTable.nextRecord": "Další záznam",
  "sharedTable.closeRecord": "Zavřít záznam",
  "sharedTable.emptyValue": "Prázdné",
} as const satisfies PartialTranslation<typeof source>;
