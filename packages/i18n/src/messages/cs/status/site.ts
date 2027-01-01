import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/status/site";

export const messages = {
  "status.site.protectedTitle": "Chráněná stránka",
  "status.site.passwordPrompt": "Tato stránka vyžaduje heslo.",
  "status.site.passwordLabel": "Heslo stránky",
  "status.site.open": "Otevřít",
  "status.site.wrongPassword": "Heslo není správné.",
  "status.site.unsupported": "Tento prohlížeč nemůže tuto stránku otevřít.",
  "status.site.showPassword": "Zobrazit heslo",
  "status.site.hidePassword": "Skrýt heslo",
  "status.site.encryptedNote": "Tato stránka je šifrovaná. Otevřít ji lze pouze pomocí hesla.",
  "status.site.publishDashboard": "Publikovat nejnovější verzi „{title}“ pro kohokoli s odkazem?",
  "status.site.publishLockedDashboard": "Publikovat nejnovější verzi „{title}“ s heslem?",
  "status.site.stopDashboard": "Ukončit publikování „{title}“?",
  "status.site.deleteDashboard": "Smazat „{title}“ pro všechny členy? Tuto akci nelze vrátit zpět.",
} as const satisfies PartialTranslation<typeof source>;
