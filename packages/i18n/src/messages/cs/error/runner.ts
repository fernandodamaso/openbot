import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/error/runner";

export const messages = {
  "error.runner.off":
    "Tento počítač nyní nepatří mezi vaše přidané počítače. Přidejte jej v Nastavení serveru > Sdílení, nebo vyberte jiný počítač.",
  "error.runner.providerMissing": "Poskytovatel AI není na tomto runneru nainstalovaný nebo přihlášený.",
  "error.runner.processGone": "Runner zastavil proces agenta.",
  "error.runner.launchTooLarge": "Pokyny agenta jsou pro runner příliš dlouhé.",
  "error.runner.offline": "Počítač {name} je offline. Zapněte jej nebo pro tento chat vyberte jiný počítač.",
  "error.runner.unsupported":
    "OpenBot na počítači {name} je příliš starý na to, aby spouštěl agenty pro tento počítač. Aktualizujte jej.",
  "error.runner.removed": "Runner tohoto chatu byl odebrán. Vyberte pro tento chat jiný počítač.",
  "error.runner.providerUnsupported": "{provider} zatím nemůže běžet na jiném počítači. Použijte Claude nebo ChatGPT.",
  "error.runner.providerSignIn": "{provider} není na počítači {name} připraven. Nainstalujte jej a přihlaste se tam.",
  "error.runner.repositoriesIncomplete":
    "Git repozitáře, které nebyly zkopírovány na druhý počítač: {count}. Obsahují odkaz, soubor větší než 100 MB nebo přetrvávající zámek Git.",
  "error.runner.signInExpired":
    "{provider} není přihlášen na počítači, na kterém běží tento chat. Přihlaste se tam a odešlete zprávu znovu.",
  "error.runner.throughLink": "Cesta {path} vede přes odkaz. OpenBot ji nekopíruje.",
  "error.runner.tooManyFiles": "Složka {folder} má více než {limit} souborů, takže ji OpenBot nemůže zkopírovat.",
  "error.runner.tooManyLinks": "Složka obsahuje příliš mnoho odkazů ke zkopírování.",
  "error.runner.choicesUnsupported": "Chaty na tomto serveru nemohou běžet na jiném počítači.",
  "error.runner.chatBusy": "Agent pracuje. Počkejte, až skončí, nebo jej zastavte, a pak změňte počítač.",
  "error.runner.computerBusy":
    "Na počítači {name} právě pracuje agent. Počkejte, až skončí, nebo jej zastavte, a pak počítač odeberte.",
  "error.runner.fileMissing": "Agent nemá na cestě {path} žádný soubor ani složku.",
  "error.runner.fileNotCopied": "Soubor {path} se nedostal na druhý počítač. Zkuste to znovu.",
  "error.runner.fileTooLarge":
    "Soubor {path} je větší než 100 MB, proto zůstává na počítači {name}. OpenBot jej na tento počítač nezkopíroval.",
  "error.runner.filesUnfinished":
    "Některé soubory se nedostaly na druhý počítač: {count}. OpenBot to zkouší znovu při každém tahu.",
  "error.runner.installScript": "Instalační skript OpenBotu se nestáhl. Zkuste to znovu za několik minut.",
  "error.runner.linkLost":
    "Počítač {name} není nyní dostupný. Agent tam pokračuje v práci a OpenBot se znovu připojí automaticky.",
  "error.runner.ownerOnly": "Jako runner může tento počítač používat pouze vlastník.",
  "error.runner.sshAddress": "Zadejte SSH adresu, například root@203.0.113.7, nebo název ze svého nastavení SSH.",
  "error.runner.sshFailed": "SSH připojení k {address} se nezdařilo. {detail}",
  "error.runner.sshHostKey":
    "Tento počítač nezná SSH klíč daného počítače. Spusťte v terminálu „{command}“, zkontrolujte klíč a přijměte jej. Pak to zkuste znovu.",
  "error.runner.sshHostKeyChanged":
    "SSH klíč počítače {address} se změnil. Pokud jste to nečekali, nepokračujte. Pokud ano, odeberte starý klíč ze souboru známých hostitelů a zkuste to znovu.",
  "error.runner.sshInstall": "OpenBot nebyl na {address} nainstalován. {detail}",
  "error.runner.sshMissing": "Tento počítač nemá program SSH. Nainstalujte OpenSSH a zkuste to znovu.",
  "error.runner.sshNoAnswer": "OpenBot na {address} neodpovídá přes SSH.",
  "error.runner.sshNotOnline":
    "OpenBot je na {address}, ale nestihl se včas připojit k vašemu účtu. Zkuste to znovu za několik minut.",
  "error.runner.sshOtherAccount":
    "OpenBot na {address} není jeden z vašich online serverů nebo je příliš starý. Přihlaste jej ke svému účtu, aktualizujte jej a zkuste to znovu.",
  "error.runner.sshSignIn":
    "Počítač {address} nepřijal váš SSH klíč. OpenBot používá pouze SSH klíče, nikoli hesla. Až se „{command}“ v terminálu otevře bez hesla, zkuste to znovu.",
  "error.runner.sshSudo": "Uživatel SSH na {address} musí být root nebo mít sudo bez hesla.",
  "error.runner.sshSystem":
    "OpenBot se umí nainstalovat sám jen na Linux se systemd. Nainstalujte OpenBot na {address} ručně, přihlaste se a pak připojte SSH v nastavení serveru.",
  "error.runner.sshUnknownHost": "Žádný počítač nemá adresu {address}. Zkontrolujte ji.",
  "error.runner.sshUnreachable":
    "Počítač {address} neodpovídá přes SSH. Zkontrolujte, zda je zapnutý a zda má otevřený port SSH.",
} as const satisfies PartialTranslation<typeof source>;
