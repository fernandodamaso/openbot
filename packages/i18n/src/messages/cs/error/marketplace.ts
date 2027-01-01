import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/error/marketplace";

export const messages = {
  "error.marketplace.timezoneInvalid": "Místní časové pásmo je neplatné.",
  "error.marketplace.installedAgentMissing": "Nainstalovaný agent již neexistuje.",
  "error.marketplace.differentListing": "Tento místní agent byl nainstalován z jiného agenta v Marketplace.",
  "error.marketplace.marketplaceAvatarInvalid": "Avatar agenta z Marketplace je neplatný.",
  "error.marketplace.shareCardInvalid": "Karta sdílení je neplatná.",
  "error.marketplace.cannotPublish": "Tohoto agenta nelze publikovat.",
  "error.marketplace.templateName": {
    one: "Dejte tomuto agentovi název dlouhý 1 až {count} znak.",
    few: "Dejte tomuto agentovi název dlouhý 1 až {count} znaky.",
    many: "Dejte tomuto agentovi název dlouhý 1 až {count} znaku.",
    other: "Dejte tomuto agentovi název dlouhý 1 až {count} znaků.",
  },
  "error.marketplace.templateRole": {
    one: "Role je delší než {count} znak. Zkraťte ji.",
    few: "Role je delší než {count} znaky. Zkraťte ji.",
    many: "Role je delší než {count} znaku. Zkraťte ji.",
    other: "Role je delší než {count} znaků. Zkraťte ji.",
  },
  "error.marketplace.templateNoInstructions": "Před publikováním přidejte tomuto agentovi instrukce.",
  "error.marketplace.templateInstructions": {
    one: "Instrukce jsou delší než {count} znak. Zkraťte je.",
    few: "Instrukce jsou delší než {count} znaky. Zkraťte je.",
    many: "Instrukce jsou delší než {count} znaku. Zkraťte je.",
    other: "Instrukce jsou delší než {count} znaků. Zkraťte je.",
  },
  "error.marketplace.templateAvatar": "Avatar tohoto agenta není platný. Vyberte jej znovu v nastavení agenta.",
  "error.marketplace.templateSkills": {
    one: "Agent může publikovat nejvýše {count} dovednost. Některé odeberte.",
    few: "Agent může publikovat nejvýše {count} dovednosti. Některé odeberte.",
    many: "Agent může publikovat nejvýše {count} dovednosti. Některé odeberte.",
    other: "Agent může publikovat nejvýše {count} dovedností. Některé odeberte.",
  },
  "error.marketplace.templateLocalSkills": {
    one: "Agent může publikovat nejvýše {count} místní dovednost. Některé odeberte.",
    few: "Agent může publikovat nejvýše {count} místní dovednosti. Některé odeberte.",
    many: "Agent může publikovat nejvýše {count} místní dovednosti. Některé odeberte.",
    other: "Agent může publikovat nejvýše {count} místních dovedností. Některé odeberte.",
  },
  "error.marketplace.templateSkill": "Dovednost „{name}“ nelze publikovat. Zkontrolujte její název a soubor SKILL.md.",
  "error.marketplace.templateRoutines": {
    one: "Agent může publikovat nejvýše {count} rutinu. Některé odeberte.",
    few: "Agent může publikovat nejvýše {count} rutiny. Některé odeberte.",
    many: "Agent může publikovat nejvýše {count} rutiny. Některé odeberte.",
    other: "Agent může publikovat nejvýše {count} rutin. Některé odeberte.",
  },
  "error.marketplace.templateRoutine": {
    one: "Rutina „{name}“ potřebuje název dlouhý nejvýše {count} znak a instrukci.",
    few: "Rutina „{name}“ potřebuje název dlouhý nejvýše {count} znaky a instrukci.",
    many: "Rutina „{name}“ potřebuje název dlouhý nejvýše {count} znaku a instrukci.",
    other: "Rutina „{name}“ potřebuje název dlouhý nejvýše {count} znaků a instrukci.",
  },
  "error.marketplace.templateRoutineNoName": "bez názvu",
  "error.marketplace.templateTooLarge":
    "Tento agent je pro publikování příliš velký. Zkraťte jeho instrukce, dovednosti nebo rutiny.",
  "error.marketplace.linkInvalid": "Odkaz na agenta je neplatný.",
  "error.marketplace.changedSinceOpened":
    "Tento agent se po otevření změnil. Otevřete odkaz znovu a prohlédněte si novou verzi.",
  "error.marketplace.avatarInvalid": "Avatar agenta je neplatný.",
  "error.marketplace.secretInName": "Před publikováním odstraňte z názvu tajný údaj nebo e-mailovou adresu.",
  "error.marketplace.secretInTitle": "Před publikováním odstraňte z nadpisu tajný údaj nebo e-mailovou adresu.",
  "error.marketplace.secretInInstructions":
    "Před publikováním odstraňte z instrukcí tajný údaj nebo e-mailovou adresu.",
  "error.marketplace.secretInRoutine":
    "Před publikováním odstraňte z rutiny „{name}“ tajný údaj nebo e-mailovou adresu.",
  "error.marketplace.secretInSkill":
    "Před publikováním odstraňte z dovednosti „{name}“ tajný údaj nebo e-mailovou adresu.",
  "error.marketplace.savedSecretInName":
    "Některé slovo v názvu je nebo obsahuje heslo či jiný tajný údaj uložený v aplikaci OpenBot. Změňte toto slovo nebo tajný údaj a publikujte znovu.",
  "error.marketplace.savedSecretInTitle":
    "Některé slovo v nadpisu je nebo obsahuje heslo či jiný tajný údaj uložený v aplikaci OpenBot. Změňte toto slovo nebo tajný údaj a publikujte znovu.",
  "error.marketplace.savedSecretInInstructions":
    "Některé slovo v instrukcích je nebo obsahuje heslo či jiný tajný údaj uložený v aplikaci OpenBot. Změňte toto slovo nebo tajný údaj a publikujte znovu.",
  "error.marketplace.savedSecretInRoutine":
    "Některé slovo v rutině „{name}“ je nebo obsahuje heslo či jiný tajný údaj uložený v aplikaci OpenBot. Změňte toto slovo nebo tajný údaj a publikujte znovu.",
  "error.marketplace.savedSecretInSkill":
    "Některé slovo v dovednosti „{name}“ je nebo obsahuje heslo či jiný tajný údaj uložený v aplikaci OpenBot. Změňte toto slovo nebo tajný údaj a publikujte znovu.",
  "error.marketplace.catalogLoadFailed": "Marketplace se nepodařilo načíst. Zkuste to znovu.",
  "error.marketplace.templateUnreadable": "Tohoto sdíleného agenta se nepodařilo načíst. Možná jej vlastník odebral.",
} as const satisfies PartialTranslation<typeof source>;
