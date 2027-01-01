import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/error/runner";

export const messages = {
  "error.runner.off":
    "Bu kompyuter hozir qoʻshilgan kompyuterlaringiz orasida yoʻq. Uni Server sozlamalari > Ulashish boʻlimida qoʻshing yoki boshqa kompyuterni tanlang.",
  "error.runner.providerMissing": "Bu kompyuterda AI provayderi oʻrnatilmagan yoki unga kirilmagan.",
  "error.runner.processGone": "Boshqa kompyuter agent jarayonini toʻxtatdi.",
  "error.runner.launchTooLarge": "Agent koʻrsatmalari bu kompyuter uchun juda uzun.",
  "error.runner.offline": "{name} oflayn. Uni yoqing yoki bu chat uchun boshqa kompyuterni tanlang.",
  "error.runner.unsupported":
    "{name} kompyuteridagi OpenBot bu kompyuter uchun agentlarni ishga tushirishga juda eski. Uni yangilang.",
  "error.runner.removed": "Bu chat ishlagan kompyuter olib tashlandi. Bu chat uchun boshqa kompyuterni tanlang.",
  "error.runner.providerUnsupported":
    "{provider} hali boshqa kompyuterda ishlay olmaydi. Claude yoki ChatGPT dan foydalaning.",
  "error.runner.providerSignIn": "{provider} {name} kompyuterida tayyor emas. Uni oʻsha yerda oʻrnating va kiring.",
  "error.runner.repositoriesIncomplete":
    "Boshqa kompyuterga nusxalanmagan Git repozitoriylari: {count}. Ularda havola, 100 MB dan katta fayl yoki yoʻqolmaydigan Git qulfi bor.",
  "error.runner.signInExpired":
    "Bu chat ishlayotgan kompyuterda {provider} hisobiga kirilmagan. Oʻsha yerda kiring, soʻng xabarni qayta yuboring.",
  "error.runner.throughLink": "{path} havola orqali oʻtadi. OpenBot uni nusxalamaydi.",
  "error.runner.tooManyFiles":
    "{folder} jildida {limit} tadan koʻp fayl bor, shuning uchun OpenBot uni nusxalay olmaydi.",
  "error.runner.tooManyLinks": "Jildda nusxalash uchun havolalar juda koʻp.",
  "error.runner.choicesUnsupported": "Bu serverdagi chatlar boshqa kompyuterda ishlay olmaydi.",
  "error.runner.chatBusy":
    "Agent ishlamoqda. U tugatguncha kuting yoki uni toʻxtating, soʻng kompyuterni oʻzgartiring.",
  "error.runner.computerBusy":
    "Hozir {name} kompyuterida agent ishlamoqda. U tugatguncha kuting yoki uni toʻxtating, soʻng kompyuterni olib tashlang.",
  "error.runner.fileMissing": "Agentda {path} manzilida fayl yoki jild yoʻq.",
  "error.runner.fileNotCopied": "{path} boshqa kompyuterga yetib bormadi. Qayta urinib koʻring.",
  "error.runner.fileTooLarge":
    "{path} hajmi 100 MB dan katta, shuning uchun u {name} kompyuterida qoladi. OpenBot uni bu kompyuterga nusxalamadi.",
  "error.runner.filesUnfinished":
    "Boshqa kompyuterga yetib bormagan fayllar: {count}. OpenBot har bir navbatda qayta urinadi.",
  "error.runner.installScript":
    "OpenBot oʻrnatish skripti yuklab olinmadi. Bir necha daqiqadan soʻng qayta urinib koʻring.",
  "error.runner.linkLost":
    "Hozir {name} bilan aloqa yoʻq. Agent u yerda ishlashda davom etadi va OpenBot avtomatik ravishda qayta ulanadi.",
  "error.runner.ownerOnly": "Bu kompyuterda agentlarni faqat egasi ishga tushira oladi.",
  "error.runner.sshAddress": "root@203.0.113.7 kabi SSH manzilini yoki SSH sozlamalaringizdagi nomni yozing.",
  "error.runner.sshFailed": "{address} bilan SSH ulanishi amalga oshmadi. {detail}",
  "error.runner.sshHostKey":
    "Bu kompyuter oʻsha kompyuterning SSH kalitini bilmaydi. Terminalda “{command}” buyrugʻini bajaring, kalitni tekshiring va qabul qiling. Soʻng qayta urinib koʻring.",
  "error.runner.sshHostKeyChanged":
    "{address} ning SSH kaliti oʻzgardi. Agar buni kutmagan boʻlsangiz, davom etmang. Agar kutgan boʻlsangiz, eski kalitni known hosts faylidan olib tashlang, soʻng qayta urinib koʻring.",
  "error.runner.sshInstall": "OpenBot {address} manziliga oʻrnatilmadi. {detail}",
  "error.runner.sshMissing": "Bu kompyuterda SSH dasturi yoʻq. OpenSSH ni oʻrnating, soʻng qayta urinib koʻring.",
  "error.runner.sshNoAnswer": "{address} manzilidagi OpenBot SSH orqali javob bermayapti.",
  "error.runner.sshNotOnline":
    "OpenBot {address} manzilida bor, lekin u hisobingizga oʻz vaqtida ulanmadi. Bir necha daqiqadan soʻng qayta urinib koʻring.",
  "error.runner.sshOtherAccount":
    "{address} manzilidagi OpenBot onlayn serverlaringizdan biri emas yoki juda eski. Unda hisobingizga kiring va uni yangilang, soʻng qayta urinib koʻring.",
  "error.runner.sshSignIn":
    "{address} SSH kalitingizni qabul qilmadi. OpenBot parollardan emas, faqat SSH kalitlaridan foydalanadi. Terminalda “{command}” parolsiz ochilganda, qayta urinib koʻring.",
  "error.runner.sshSudo":
    "{address} manzilidagi SSH foydalanuvchisi root boʻlishi yoki parolsiz sudo huquqiga ega boʻlishi kerak.",
  "error.runner.sshSystem":
    "OpenBot oʻzini faqat systemd bor Linux tizimiga oʻrnata oladi. OpenBot ni {address} manziliga oʻzingiz oʻrnating, hisobga kiring, soʻng uning server sozlamalarida SSH ni ulang.",
  "error.runner.sshUnknownHost": "Hech bir kompyuterda {address} manzili yoʻq. Uni tekshiring.",
  "error.runner.sshUnreachable":
    "{address} SSH orqali javob bermayapti. Kompyuter yoqilganini va uning SSH porti ochiqligini tekshiring.",
} as const satisfies PartialTranslation<typeof source>;
