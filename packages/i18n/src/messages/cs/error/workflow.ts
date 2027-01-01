import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/error/workflow";

export const messages = {
  "error.workflow.missing": "Toto workflow již neexistuje.",
  "error.workflow.versionMissing": "Tato verze workflow již neexistuje.",
  "error.workflow.annotation": "Text, poznámky a tvary nemohou mít propojení.",
  "error.workflow.port": "Krok nemůže přijmout tento typ vstupu.",
  "error.workflow.unknownValue":
    "Tato verze OpenBot nezná nastavení některého kroku. Aktualizujte OpenBot a zkuste to znovu.",
  "error.workflow.branch": "Propojení ano a ne může mít pouze podmínka.",
  "error.workflow.conditionBranch": "Každé propojení z podmínky musí být ano nebo ne.",
  "error.workflow.duplicateEdge": "Tyto dva kroky již toto propojení mají.",
  "error.workflow.serverTooOld": "Tento server nepodporuje workflow. Aktualizujte OpenBot na počítači, na kterém běží.",
  "error.workflow.newerSteps": "Toto workflow obsahuje kroky z novějšího OpenBot. Pro úpravy aktualizujte OpenBot.",
  "error.workflow.nodeUnsupported": "Tato verze OpenBot zatím neumí spouštět kroky pro obrázky, soubory a zprávy.",
  "error.workflow.approvalAlone":
    "Krok schválení nelze spustit samostatně. Spusťte celé workflow nebo od tohoto kroku.",
  "error.workflow.interrupted": "OpenBot se během běhu tohoto kroku zastavil. Spusťte jej znovu.",
  "error.workflow.agentMissing": "Vyberte pro tento krok agenta.",
  "error.workflow.handoffFailed": "OpenBot nemohl tento krok předat jeho agentovi.",
  "error.workflow.agentStepEnded": "Zpráva agenta pro tento krok byla odebrána dříve, než odpověděl.",
  "error.workflow.agentStepStopped": "Agent se zastavil dříve, než na tento krok odpověděl. Spusťte krok znovu.",
  "error.workflow.questionClosed":
    "Otázka tohoto kroku se uzavřela dříve, než na ni někdo odpověděl. Spusťte krok znovu.",
  "error.workflow.conditionUnclear": "Model neodpověděl ano ani ne.",
  "error.workflow.answerInvalid": "Odpověď neobsahovala pole, která tento krok vyžaduje: {fields}. Spusťte krok znovu.",
  "error.workflow.answerSetup":
    "Pole odpovědi tohoto workflow mají zde problém: {fields}. Opravte workflow a spusťte krok znovu.",
  "error.workflow.answerSourceEnded":
    "Tato pole nemají hodnotu, protože krok, který je poskytuje, nebyl dokončen: {fields}. Nejprve spusťte ten krok znovu.",
  "error.workflow.runInputInvalid":
    "Vstup běhu neodpovídá polím odpovědi spouštěče: {fields}. Odešlete jeden objekt JSON s těmito poli.",
  "error.workflow.sourceNotDone": "Krok před tímto naposledy selhal nebo se zastavil. Nejprve spusťte ten krok znovu.",
  "error.workflow.checkInvalid": "Kontrola tohoto kroku není platná. Opravte ji a spusťte krok znovu.",
  "error.workflow.modelFailed": "Model nemohl odpovědět. Spusťte krok znovu.",
  "error.workflow.modelNoAnswer": "Model neposkytl použitelnou odpověď. Vyberte jiný model nebo spusťte krok znovu.",
  "error.workflow.modelStopped": "Model se zastavil dříve, než odpověděl. Spusťte krok znovu nebo vyberte jiný model.",
  "error.workflow.modelTimedOut":
    "Model neodpověděl včas. Zvolte pro tento krok nižší úsilí nebo rychlejší model a spusťte jej znovu.",
  "error.workflow.modelToolUse":
    "Model se pokusil použít nástroj, ale tento krok může odpovídat pouze textem. Spusťte krok znovu nebo pro něj vyberte jiný model.",
  "error.workflow.modelImageUnsupported":
    "Model tohoto kroku neumí číst obrázky. Vyberte model, který to umí, nebo odeberte propojení obrázku.",
  "error.workflow.modelImageType":
    "Krok modelu umí číst pouze obrázky PNG, JPEG, GIF a WebP. Připojte obrázek jednoho z těchto typů.",
  "error.workflow.modelUnavailable": "Model tohoto kroku není dostupný. Vyberte pro tento krok jiný model.",
  "error.workflow.providerNoSteps":
    "Poskytovatel {provider} neumí spouštět kroky workflow. Vyberte pro tento krok model od jiného poskytovatele.",
  "error.workflow.providerBusy": "Poskytovatel je zaneprázdněný. Počkejte několik minut a spusťte krok znovu.",
  "error.workflow.providerOffline":
    "OpenBot se nemohl spojit s poskytovatelem. Zkontrolujte připojení k internetu a spusťte krok znovu.",
  "error.workflow.providerBilling":
    "Účet nemá kredity nebo jeho tarif tento model nezahrnuje. Zkontrolujte tarif nebo vyberte jiný model.",
  "error.workflow.modelRefused": "Poskytovatel tento model pro tento účet nepovoluje. Vyberte jiný model.",
  "error.workflow.modelRefusedReason":
    "Vyberte jiný model. Poskytovatel tento model pro tento účet nepovoluje: „{reason}“",
  "error.workflow.contentBlocked": "Poskytovatel zablokoval vstup. Změňte vstup nebo prompt a spusťte krok znovu.",
  "error.workflow.inputTooLong": "Vstup je pro tento model příliš dlouhý. Zkraťte jej nebo vyberte jiný model.",
  "error.workflow.requestRefused": "Poskytovatel tento krok nepřijal. Vyberte jiný model.",
  "error.workflow.requestRefusedReason": "Vyberte jiný model. Poskytovatel tento krok nepřijal: „{reason}“",
  "error.workflow.providerRefused": "Vyberte jiný model nebo spusťte krok znovu. Poskytovatel uvedl: „{reason}“",
  "error.workflow.modelBusy": "Běží jiný požadavek na model. Spusťte krok znovu za chvíli.",
  "error.workflow.mediaFailed": "Model nemohl vytvořit obrázek ani video. Spusťte krok znovu.",
  "error.workflow.mediaNotMade": "Model nevytvořil obrázek ani video. Uvedl: {answer}",
  "error.workflow.pictureMissing": "Obrázek již na serveru není. Odešlete jej znovu.",
  "error.workflow.pictureType": "Použijte obrázek PNG, JPEG nebo WebP.",
  "error.workflow.assetType":
    "Použijte obrázek PNG, JPEG nebo WebP, video MP4 nebo MOV, nebo zvukový soubor MP3, M4A, WAV, AAC, OGG nebo FLAC.",
  "error.workflow.mediaInputMissing": "Obrázek z předchozího kroku není dostupný. Spusťte ten krok znovu.",
  "error.workflow.mediaEmptyRequest":
    "Napište popis, nebo spusťte předchozí kroky, aby na vstup dorazil text nebo obrázek.",
  "error.workflow.mediaInputNotImage": "Tento krok přijímá pouze obrázky, nikoli videa. Odeberte propojení z videa.",
  "error.workflow.mediaInputTooLarge":
    "Obrázek pro tento krok je příliš velký. Použijte obrázky do 7 MB jednotlivě a nejvýše 14 MB dohromady.",
  "error.workflow.mediaInputType":
    "Tento model přijímá pouze obrázky PNG, JPEG a WebP. Připojte obrázek jednoho z těchto typů.",
  "error.workflow.creditMediaPictureRequired":
    "Tento model potřebuje obrázek. Připojte k tomuto kroku krok obrázku a spusťte jej znovu.",
  "error.workflow.creditMediaPromptRequired":
    "Tento model potřebuje popis. Napište jej do tohoto kroku nebo k němu připojte textový krok.",
  "error.workflow.mediaInputNotClip":
    "Tento vstup přijímá pouze videa a zvukové soubory. Odeberte propojení ze souboru.",
  "error.workflow.stepMissing": "Tento krok již neexistuje.",
  "error.workflow.nodeMissing": "Tento krok není ve workflow.",
  "error.workflow.runMissing": "Tento běh již neexistuje.",
  "error.workflow.queuedMissing": "Tato událost ve frontě již neexistuje.",
  "error.workflow.githubItemBusy":
    "Běh pro toto issue nebo pull request je stále otevřený. Tato událost se spustí, až ten běh skončí.",
  "error.workflow.notRetryable": "Znovu lze spustit pouze krok, který selhal nebo byl zastaven.",
  "error.workflow.noDecision": "Tento krok nečeká na rozhodnutí.",
  "error.workflow.outputPlaceMissing": "Vyberte pro tento výstup místo pro zprávy.",
  "error.workflow.outputChannelMissing": "Vyberte pro tento výstup kanál.",
  "error.workflow.outputChannelFailed": "OpenBot nemohl výsledek do kanálu odeslat. Spusťte krok znovu.",
  "error.workflow.discordNoMessage":
    "Tento výstup reaguje na zprávu z Discordu, která běh spustila. Spusťte běh ze zmínky na Discordu, nebo vyberte Odeslat do kanálu.",
  "error.workflow.slackNoMessage":
    "Tento výstup reaguje na zprávu ze Slacku, která běh spustila. Spusťte běh ze zmínky ve Slacku, nebo vyberte Odeslat do kanálu.",
  "error.workflow.telegramNoMessage":
    "Tento výstup reaguje na zprávu z Telegramu, která běh spustila. Spusťte běh ze zmínky v Telegramu, nebo vyberte Odeslat do chatu.",
  "error.workflow.emailNoMessage":
    "Tento výstup odpovídá na e-mail, který běh spustil. Spusťte běh z nového e-mailu v této schránce, nebo vyberte Nový e-mail.",
  "error.workflow.emailNoRecipient": "Přidejte adresu do pole Komu.",
  "error.workflow.emailNoSubject": "Přidejte předmět e-mailu.",
  "error.workflow.emailMailboxGone": "Schránka tohoto výstupu byla odebrána. Vyberte schránku znovu.",
  "error.workflow.emailOff":
    "OpenBot se nyní nemůže připojit ke schránce. Zkontrolujte schránku v E-mailu a zkuste to znovu.",
  "error.workflow.emailRefused": "Poštovní server e-mail odmítl. Zkontrolujte adresy a velikost e-mailu.",
  "error.workflow.emailUncertain":
    "Odesílání e-mailu se přerušilo. Může být již odeslán. Než to zkusíte znovu, podívejte se do složky Odeslaná.",
  "error.workflow.emailSecretDraft":
    "OpenBot e-mail neodeslal, protože obsahuje uložené heslo nebo klíč. E-mail je v Konceptech a na daném místě má [redacted]. Zkontrolujte koncept a odešlete jej odtud.",
  "error.workflow.emailSecretNoDraft":
    "OpenBot e-mail neodeslal, protože obsahuje uložené heslo nebo klíč. OpenBot také nemohl uložit koncept. Odeberte heslo nebo klíč z workflow a zkuste to znovu.",
  "error.workflow.emailDisabled":
    "E-mail je na tomto serveru vypnutý. Vlastník nebo správce jej může zapnout v nastavení serveru.",
  "error.workflow.outputConnectionOff":
    "Připojení pro zprávy tohoto výstupu je vypnuté nebo odebrané. Vyberte místo znovu.",
  "error.workflow.outputNotRunning": "Připojení pro zprávy nyní neběží. Zkuste to znovu, až poběží.",
  "error.workflow.outputRefused": "Místo příspěvek odmítlo. Ověřte, že tam OpenBot může přispívat.",
  "error.workflow.outputUncertain":
    "Odesílání příspěvku se přerušilo. Jeho část již může být na místě. Než to zkusíte znovu, podívejte se tam.",
  "error.workflow.tooLarge":
    "Toto workflow je příliš velké na uložení. Odeberte některé kresby nebo dlouhé texty a zkuste to znovu.",
  "error.workflow.tooLargeToSend":
    "Toto workflow je příliš velké pro odeslání na jiný počítač. Otevřete jej na počítači, na kterém běží server.",
  "error.workflow.webhookMissing": "Tento krok není webhookový spouštěč. Uložte workflow a zkuste to znovu.",
  "error.workflow.githubActionMissing": "Vyberte, co má tento výstup udělat na GitHubu.",
  "error.workflow.githubRepositoryMissing": "Vyberte pro tento výstup repozitář.",
  "error.workflow.githubItemMissing":
    "Tento výstup nemá žádné issue ani pull request. Spusťte běh z události GitHubu nebo vložte číslo do jeho vstupu.",
  "error.workflow.githubItemOtherRepository":
    "Událost GitHubu pochází z {eventRepository}, ale tento výstup je nastaven na {repository}. Nastavte jeho repozitář na „Stejný jako spouštěč“ nebo vložte číslo do jeho vstupu.",
  "error.workflow.githubPullRequestOnly": "Tato akce funguje pouze pro pull requesty.",
  "error.workflow.githubTextMissing": "Tento výstup nemá žádný text k odeslání. Připojte krok, který jej napíše.",
  "error.workflow.githubEventText":
    "Tento výstup nemůže odeslat nezpracovanou událost spouštěče. Vložte mezi spouštěč a tento výstup agenta.",
  "error.workflow.githubChoiceMissing": "Vyberte pro tento výstup štítky nebo osobu.",
  "error.workflow.githubChoseNothing": "Model nevybral žádný štítek ani osobu z tohoto repozitáře.",
  "error.workflow.githubNotConnected": "Připojte GitHub na počítači, který toto workflow spouští.",
  "error.workflow.githubNoAccess":
    "OpenBot GitHub App tento repozitář nebo položku nevidí. Otevřete GitHub a udělte jí přístup.",
  "error.workflow.githubNoWrite":
    "OpenBot GitHub App nemůže tento repozitář měnit. Otevřete GitHub a udělte jí přístup.",
  "error.workflow.githubLocked": "Tato konverzace je na GitHubu uzamčena.",
  "error.workflow.githubRefused": "GitHub změnu odmítl: {detail}",
  "error.workflow.githubUnreachable": "OpenBot se nemohl spojit s GitHubem. Spusťte krok znovu.",
  "error.workflow.githubUncertain":
    "Odesílání změny se přerušilo. Může již být na GitHubu. Než krok spustíte znovu, podívejte se tam.",
  "error.workflow.githubNoEvent": "GitHub nemá žádné issue ani pull request, na kterém by tento spouštěč začal.",
  "error.workflow.sunraSignIn": "Chcete-li používat modely Sunra, přihlaste se k Sunra v Aplikacích.",
  "error.workflow.sunraNoCredits":
    "Váš účet Sunra nemá dostatek kreditů. Přidejte kredity na sunra.ai/pricing a spusťte krok znovu.",
  "error.workflow.sunraNeedsPlan":
    "Tento model Sunra vyžaduje tarif Sunra. Pořiďte si tarif na sunra.ai/pricing nebo vyberte jiný model.",
  "error.workflow.sunraTeamInputs":
    "Sunra používá vstupní obrázky pouze s účtem Personal. Vyberte v Sunra svůj účet Personal nebo odeberte propojení obrázků.",
  "error.workflow.sunraFailed": "Sunra nemohla soubor vytvořit: {reason}",
  "error.workflow.sunraTimeout":
    "Sunra nedokončila soubor včas. Než krok spustíte znovu, podívejte se do projektu OpenBot na sunra.ai.",
  "error.workflow.higgsfieldSignIn": "Chcete-li používat modely Higgsfield, přihlaste se k Higgsfield v Aplikacích.",
  "error.workflow.higgsfieldNoCredits":
    "Váš účet Higgsfield nemá dostatek kreditů. Přidejte kredity na higgsfield.ai/pricing a spusťte krok znovu.",
  "error.workflow.higgsfieldNeedsPlan":
    "Tento model Higgsfield vyžaduje tarif Higgsfield. Pořiďte si tarif na higgsfield.ai/pricing nebo vyberte jiný model.",
  "error.workflow.higgsfieldBlocked":
    "Higgsfield soubor nevytvořil, protože jej zastavila kontrola obsahu. Změňte prompt nebo vstupní obrázky a spusťte krok znovu.",
  "error.workflow.higgsfieldFramesWithReferences":
    "Tento model Higgsfield nemůže používat počáteční nebo koncové snímky společně s referenčními médii. Odeberte snímky nebo reference a spusťte krok znovu.",
  "error.workflow.higgsfieldFailed": "Higgsfield nemohl soubor vytvořit: {reason}",
  "error.workflow.higgsfieldTimeout":
    "Higgsfield nedokončil soubor včas. Než krok spustíte znovu, podívejte se do své historie na higgsfield.ai.",
} as const satisfies PartialTranslation<typeof source>;
