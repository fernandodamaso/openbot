import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/error/skill";

export const messages = {
  "error.skill.symlinks": "Balíčky dovedností nesmějí obsahovat symbolické odkazy.",
  "error.skill.expandedTooLarge": "Rozbalená dovednost musí mít méně než {limit} MB.",
  "error.skill.irregularEntry": "Balíčky dovedností mohou obsahovat pouze běžné soubory a složky.",
  "error.skill.packageTooLarge": "Balíček dovednosti musí mít méně než {limit} MB.",
  "error.skill.missingSkillFile": "Balíček dovednosti musí mít ve svém kořenu soubor SKILL.md.",
  "error.skill.frontmatterMissing": "Soubor SKILL.md musí začínat hlavičkou YAML frontmatter.",
  "error.skill.metadataInvalid": "Metadata souboru SKILL.md jsou neplatná.",
  "error.skill.nameAndDescriptionRequired": "Soubor SKILL.md potřebuje platný název a popis.",
  "error.skill.zipInvalid": "Vybraný ZIP archiv je neplatný.",
  "error.skill.fileCountInvalid": "Balíček dovednosti má neplatný počet souborů.",
  "error.skill.slugInvalid": "Z názvu dovednosti nelze vytvořit platný slug.",
  "error.skill.tooManyFiles": "Dovednost může obsahovat nejvýše {limit} souborů.",
  "error.skill.unsafeFile": "Balíček dovednosti obsahuje nebezpečný soubor: {name}",
  "error.skill.markdownTooLarge": "Soubor SKILL.md je větší než 256 KB.",
  "error.skill.markdownUnreadable": "Soubor SKILL.md se nepodařilo přečíst.",
  "error.skill.frontmatterInvalid": "YAML frontmatter souboru SKILL.md není platný.",
  "error.skill.descriptionLength": "Soubor SKILL.md potřebuje popis dlouhý 1 až {limit} znaků.",
  "error.skill.nameMismatch": "Soubor SKILL.md potřebuje „name: {slug}“, stejné jako název jeho složky.",
  "error.skill.localHasNoVersion": "Místní dovednost nemá žádnou publikovanou verzi.",
  "error.skill.publishLocalFirst": "Než publikujete tohoto agenta, publikujte nejprve místní dovednosti zvlášť.",
  "error.skill.bundleMismatch": "Stažená dovednost neodpovídala svému podepsanému záznamu v katalogu.",
  "error.skill.metadataMismatch": "Metadata stažené dovednosti neodpovídají katalogu.",
  "error.skill.folderTaken": "Tento název složky už používá jiná nainstalovaná dovednost.",
  "error.skill.replaceModified": "Tato dovednost má místní změny. Pokračujte potvrzením nahrazení.",
  "error.skill.removeModified": "Tato dovednost má místní změny. Smazání potvrďte odebráním.",
  "error.skill.notFound": "Dovednost nebyla nalezena.",
  "error.skill.folderSkillToggle":
    "Tuto dovednost nenainstaloval OpenBot, takže ji nemůže zapnout ani vypnout. Upravte ji nebo ji odeberte v {location}.",
  "error.skill.disableModified":
    "Tato dovednost má místní změny. Než ji vypnete, uložte nebo slaďte obě kopie poskytovatelů.",
  "error.skill.disableDifferentChanges":
    "Tato dovednost byla upravena dvěma různými způsoby. Požádejte agenta, aby ponechal jen jednu verzi, a pak dovednost znovu vypněte.",
  "error.skill.disableNeedsRepair": "Tuto dovednost je třeba před vypnutím opravit.",
  "error.skill.enableNeedsRepair": "Tuto dovednost je třeba před zapnutím opravit.",
  "error.skill.providerFolderOccupied":
    "Složka poskytovatele pro tuto dovednost je obsazená. Než ji zapnete, přesuňte nebo slaďte její soubory.",
  "error.skill.chooseLocalAgent": "Nejprve vyberte místního agenta.",
  "error.skill.localLibraryUnavailable": "Místní knihovna dovedností není dostupná.",
  "error.skill.lockInvalid": "Záznam nainstalované dovednosti je neplatný. Byl ponechán beze změny.",
  "error.skill.recordDamaged": "Instalační záznam této dovednosti je poškozený. Dovednost opravte nebo odeberte.",
  "error.skill.installPathSymlink": "Instalační cesty dovedností nesmějí obsahovat symbolické odkazy.",
  "error.skill.installPathLinked":
    "OpenBot nemůže tuto dovednost změnit, protože {path} ve složce agenta je odkaz. Pokud odkaz nepotřebujete, nahraďte jej kopií souborů, na které odkazuje, a zkuste to znovu.",
  "error.skill.agentFolderLinkBroken":
    "OpenBot nemůže tuto dovednost změnit, protože složka agenta je odkaz, který neotevře žádnou složku. Obnovte cílovou složku a zkuste to znovu.",
  "error.skill.duplicateSlug": "Dvě dovednosti se jmenují „{slug}“. Před publikováním jednu z nich přejmenujte.",
  "error.skill.publishNeedsRepair": "Dovednost {name} má místní změny nebo vyžaduje opravu před publikováním.",
  "error.skill.publishUntracked":
    "Dovednost {name} byla nainstalována před zavedením sledování přesných verzí. Před publikováním ji aktualizujte nebo opravte.",
  "error.skill.tooManySkills": "Agent může mít nejvýše {limit} dovedností.",
  "error.skill.ownSkillExists":
    "Tento agent už má vlastní dovednost s názvem {slug}. Požádejte agenta, aby ji přejmenoval nebo smazal, a pak tuto dovednost přidejte znovu.",
  "error.skill.ownCopyOlder":
    "Vlastní dovednost {slug} tohoto agenta obsahuje starší revizi. Nahraďte její soubory touto revizí a pak dovednost přidejte znovu.",
  "error.skill.managedSlug":
    "OpenBot dává každému agentovi vlastní dovednost {slug}. Dejte této dovednosti jiný název.",
  "error.skill.managedReadOnly":
    "Vestavěná dovednost {slug} je jen pro čtení. Osobní pravidla můžete přidat v Instrukcích v nastavení agenta.",
  "error.skill.templateMarkdownTooLarge": "{name}: Soubor SKILL.md je větší než 64 KB. Před publikováním jej zkraťte.",
  "error.skill.localNoRevisions": "Místní dovednost nemá žádné publikované revize.",
  "error.skill.localNotFound": "Tato místní dovednost neexistuje. Zkontrolujte její ID v seznamu místních dovedností.",
  "error.skill.localIdNear":
    "Žádná místní dovednost nemá ID {id}. Dovednost {name} má ID {nearId}, které je téměř stejné. Pokud jste měli na mysli ji, zkuste to znovu s jejím ID.",
  "error.skill.localRevisionNotFound":
    "Tato místní dovednost nemá revizi {revision}. Její nejnovější revize je {latest}.",
  "error.skill.localRevisionDamaged":
    "Revize {revision} této dovednosti je poškozená. Uložte dovednost znovu z její složky. Pokud se to nezdaří, zkopírujte složku, dovednost odinstalujte a vytvořte ji znovu z kopie.",
  "error.skill.localRevisionAhead":
    "Revize {revision} této dovednosti ještě neexistuje. Její nejnovější revize je {latest}. Nastavte expectedRevision na {latest}.",
  "error.skill.localRevisionChanged":
    "Tato dovednost se po revizi {revision} změnila. Její nejnovější revize je {latest}. Než ji upravíte, přečtěte si ji.",
  "error.skill.localNameTaken": "Místní dovednost s tímto názvem už existuje. Místo toho vytvořte její novou revizi.",
  "error.skill.localNameClash":
    "Tento název i místní dovednost „{name}“ vedou ke stejnému slugu „{slug}“. Pokud chcete tu dovednost změnit, vytvořte její novou revizi. Pro novou dovednost změňte latinská písmena nebo číslice v tomto názvu.",
  "error.skill.localKeepName": "Při vytváření nové revize ponechte název dovednosti beze změny.",
  "error.skill.localRelativeFolder":
    "Použijte relativní složku dovednosti uvnitř aktuálního pracovního prostoru agenta.",
  "error.skill.localSourceOutside": "Zdroj dovednosti musí být uvnitř pracovního prostoru agenta.",
  "error.skill.localSourceNotFolder": "Zdroj dovednosti musí být složka.",
  "error.skill.localMissingSkillFile": "Složka dovednosti potřebuje ve svém kořenu soubor SKILL.md.",
  "error.skill.pathSymlink": "Cesty dovedností nesmějí obsahovat symbolické odkazy.",
  "error.skill.folderNotRead": "{provider} nečte složku {folder}. Zkopírujte tuto složku do {target}.",
  "error.skill.githubLinkInvalid": "Vložte odkaz na repozitář nebo složku na GitHubu.",
  "error.skill.githubNotFound": "OpenBot nemůže otevřít {repository}. Repozitář je soukromý nebo neexistuje.",
  "error.skill.githubNoSkills": "Ve složce {folder} není žádný soubor SKILL.md.",
  "error.skill.githubUnavailable": "OpenBot nyní nemůže číst z GitHubu. Zkuste to znovu později.",
  "error.skill.githubRateLimited":
    "GitHub omezuje, jak často z něj OpenBot může číst bez účtu. Zkuste to znovu za hodinu.",
  "error.skill.githubTooLarge": "OpenBot nemůže přečíst všechny soubory v {repository}. Repozitář je příliš velký.",
  "error.skill.githubHostTooOld": "Pro přidávání dovedností z GitHubu aktualizujte tento server.",
  "error.skill.publishGithub":
    "Dovednost {name} pochází z GitHubu. Publikovat můžete jen dovednosti, které jste vytvořili.",
} as const satisfies PartialTranslation<typeof source>;
