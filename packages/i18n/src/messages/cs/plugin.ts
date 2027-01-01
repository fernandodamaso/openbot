import type { PartialTranslation } from "../../message";
import type { messages as source } from "../en/plugin";

export const messages = {
  "plugin.link.website": "Webové stránky",
  "plugin.link.privacyPolicy": "Zásady ochrany soukromí",
  "plugin.link.terms": "Podmínky služby",
  "plugin.copyLink": "Kopírovat odkaz",
  "plugin.askPrompt": "Zeptejte se {name}: {prompt}",
  "plugin.section.skills": "Dovednosti",
  "plugin.section.information": "Informace",
  "plugin.info.developer": "Vývojář",
  "plugin.info.category": "Kategorie",
  "plugin.info.version": "Verze",

  "plugin.uninstallDialog.title": "Odpojit {name}?",
  "plugin.uninstallDialog.description":
    "Tím se odebere vše, co {name} na tento počítač nainstaloval. Nic jiného na tomto hostiteli ani u tohoto agenta se nezmění.",
  "plugin.uninstallDialog.confirm": "Odpojit",
  "plugin.uninstallDialog.appsLabel": "Aplikace k odebrání, {number}",
  "plugin.uninstallDialog.appsTitle": "Aplikace odebrané z tohoto hostitele",
  "plugin.uninstallDialog.appsNote":
    "Jejich nástroje přestanou být dostupné a veškerá přihlášení, která pro ně OpenBot uchovával, se zapomenou.",
  "plugin.uninstallDialog.skillsLabel": "Dovednosti k odebrání, {number}",
  "plugin.uninstallDialog.skillsTitle": "Dovednosti odebrané agentovi {agentName}",
} as const satisfies PartialTranslation<typeof source>;
