import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/error/skill";

export const messages = {
  "error.skill.symlinks": "Koʻnikma paketlarida ramziy havolalar boʻlishi mumkin emas.",
  "error.skill.expandedTooLarge": "Ochilgan koʻnikma hajmi {limit} MB dan kichik boʻlishi kerak.",
  "error.skill.irregularEntry": "Koʻnikma paketlarida faqat oddiy fayllar va jildlar boʻlishi mumkin.",
  "error.skill.packageTooLarge": "Koʻnikma paketi hajmi {limit} MB dan kichik boʻlishi kerak.",
  "error.skill.missingSkillFile": "Koʻnikma paketining ildizida SKILL.md fayli boʻlishi kerak.",
  "error.skill.frontmatterMissing": "SKILL.md fayli YAML frontmatter bilan boshlanishi kerak.",
  "error.skill.metadataInvalid": "SKILL.md metamaʼlumotlari yaroqsiz.",
  "error.skill.nameAndDescriptionRequired": "SKILL.md faylida yaroqli nom va tavsif boʻlishi kerak.",
  "error.skill.zipInvalid": "Tanlangan ZIP fayli yaroqsiz.",
  "error.skill.fileCountInvalid": "Koʻnikma paketidagi fayllar soni yaroqsiz.",
  "error.skill.slugInvalid": "Koʻnikma nomidan yaroqli slug yasab boʻlmaydi.",
  "error.skill.tooManyFiles": "Koʻnikmada koʻpi bilan {limit} ta fayl boʻlishi mumkin.",
  "error.skill.unsafeFile": "Koʻnikma paketida xavfli fayl mavjud: {name}",
  "error.skill.markdownTooLarge": "SKILL.md hajmi 256 KB dan katta.",
  "error.skill.markdownUnreadable": "SKILL.md faylini oʻqib boʻlmadi.",
  "error.skill.frontmatterInvalid": "SKILL.md frontmatter qismi yaroqli YAML emas.",
  "error.skill.descriptionLength": "SKILL.md tavsifi 1 tadan {limit} tagacha belgidan iborat boʻlishi kerak.",
  "error.skill.nameMismatch": "SKILL.md faylida uning jild nomi bilan bir xil “name: {slug}” boʻlishi kerak.",
  "error.skill.localHasNoVersion": "Mahalliy koʻnikmaning nashr qilingan versiyasi yoʻq.",
  "error.skill.publishLocalFirst": "Ushbu agentni nashr qilishdan oldin mahalliy koʻnikmalarni alohida nashr qiling.",
  "error.skill.bundleMismatch": "Yuklab olingan koʻnikma imzolangan katalog yozuviga mos kelmadi.",
  "error.skill.metadataMismatch": "Yuklab olingan koʻnikma metamaʼlumotlari katalogga mos kelmaydi.",
  "error.skill.folderTaken": "Bu jild nomidan boshqa oʻrnatilgan koʻnikma foydalanmoqda.",
  "error.skill.replaceModified":
    "Ushbu koʻnikmada mahalliy oʻzgarishlar bor. Davom etish uchun almashtirishni tasdiqlang.",
  "error.skill.removeModified":
    "Ushbu koʻnikmada mahalliy oʻzgarishlar bor. Ularni oʻchirish uchun olib tashlashni tasdiqlang.",
  "error.skill.notFound": "Koʻnikma topilmadi.",
  "error.skill.folderSkillToggle":
    "OpenBot bu koʻnikmani oʻrnatmagan, shuning uchun uni yoqib yoki oʻchirib qoʻya olmaydi. Uni {location} ichida tahrirlang yoki oʻchiring.",
  "error.skill.disableModified":
    "Ushbu koʻnikmada mahalliy oʻzgarishlar bor. Uni oʻchirib qoʻyishdan oldin ikkala provayder nusxasini saqlang yoki muvofiqlashtiring.",
  "error.skill.disableDifferentChanges":
    "Bu koʻnikma ikki xil usulda oʻzgartirilgan. Agentdan faqat bitta versiyani saqlab qolishni soʻrang, soʻngra koʻnikmani qayta oʻchirib qoʻying.",
  "error.skill.disableNeedsRepair": "Oʻchirib qoʻyishdan oldin ushbu koʻnikmani tiklash kerak.",
  "error.skill.enableNeedsRepair": "Yoqishdan oldin ushbu koʻnikmani tiklash kerak.",
  "error.skill.providerFolderOccupied":
    "Ushbu koʻnikmaning provayder jildi band. Yoqishdan oldin uning fayllarini koʻchiring yoki muvofiqlashtiring.",
  "error.skill.chooseLocalAgent": "Avval mahalliy agentni tanlang.",
  "error.skill.localLibraryUnavailable": "Mahalliy koʻnikmalar kutubxonasi mavjud emas.",
  "error.skill.lockInvalid": "Oʻrnatilgan koʻnikma yozuvi yaroqsiz. U oʻzgarishsiz qoldirildi.",
  "error.skill.recordDamaged": "Ushbu koʻnikmaning oʻrnatish yozuvi shikastlangan. Koʻnikmani tiklang yoki oʻchiring.",
  "error.skill.installPathSymlink": "Koʻnikma oʻrnatish yoʻllarida ramziy havolalar boʻlishi mumkin emas.",
  "error.skill.installPathLinked":
    "OpenBot bu koʻnikmani oʻzgartira olmaydi, chunki agent jildidagi {path} havola hisoblanadi. Agar havola kerak boʻlmasa, uni u koʻrsatgan fayllar nusxasi bilan almashtiring va qayta urinib koʻring.",
  "error.skill.agentFolderLinkBroken":
    "OpenBot bu koʻnikmani oʻzgartira olmaydi, chunki agent jildi biror jildni ochmaydigan havola hisoblanadi. U koʻrsatgan jildni tiklang va qayta urinib koʻring.",
  "error.skill.duplicateSlug":
    "Ikkita koʻnikma “{slug}” deb nomlangan. Nashr qilishdan oldin birining nomini oʻzgartiring.",
  "error.skill.publishNeedsRepair":
    "Nashr qilishdan oldin {name} koʻnikmasida mahalliy oʻzgarishlar bor yoki uni tiklash kerak.",
  "error.skill.publishUntracked":
    "{name} aniq versiya kuzatuvi joriy etilishidan oldin oʻrnatilgan. Nashr qilishdan oldin uni yangilang yoki tiklang.",
  "error.skill.tooManySkills": "Agentda koʻpi bilan {limit} ta koʻnikma boʻlishi mumkin.",
  "error.skill.ownSkillExists":
    "Bu agentda allaqachon {slug} nomli oʻz koʻnikmasi bor. Agentdan oʻsha koʻnikmaning nomini oʻzgartirishni yoki oʻchirishni soʻrang, soʻngra bu koʻnikmani qayta qoʻshing.",
  "error.skill.ownCopyOlder":
    "Bu agentning oʻz {slug} koʻnikmasida ushbu koʻnikmaning eski tahriri bor. Uning fayllarini ushbu tahrir bilan almashtiring, soʻngra koʻnikmani qayta qoʻshing.",
  "error.skill.managedSlug":
    "OpenBot har bir agentga oʻzining {slug} koʻnikmasini beradi. Bu koʻnikmaga boshqa nom bering.",
  "error.skill.managedReadOnly":
    "Ichki {slug} koʻnikmasi faqat oʻqish uchun. Shaxsiy qoidalar qoʻshish uchun agent sozlamalarida Koʻrsatmalarni oching.",
  "error.skill.templateMarkdownTooLarge":
    "{name}: SKILL.md hajmi 64 KB dan katta. Nashr qilishdan oldin uni qisqartiring.",
  "error.skill.localNoRevisions": "Mahalliy koʻnikmaning nashr qilingan tahrirlari yoʻq.",
  "error.skill.localNotFound":
    "Bu mahalliy koʻnikma mavjud emas. Mahalliy koʻnikmalar roʻyxatida uning ID raqamini tekshiring.",
  "error.skill.localIdNear":
    "{id} ID li mahalliy koʻnikma yoʻq. {name} koʻnikmasining ID raqami {nearId} boʻlib, deyarli bir xil. Agar shu koʻnikmani nazarda tutgan boʻlsangiz, uning ID raqami bilan qayta urinib koʻring.",
  "error.skill.localRevisionNotFound":
    "Bu mahalliy koʻnikmada {revision}-tahrir yoʻq. Uning eng oxirgi tahriri: {latest}.",
  "error.skill.localRevisionDamaged":
    "Ushbu koʻnikmaning {revision}-tahriri shikastlangan. Koʻnikmani uning jildidan qayta saqlang. Bu yordam bermasa, jildidan nusxa oling, koʻnikmani oʻchiring va nusxadan qayta yarating.",
  "error.skill.localRevisionAhead":
    "Ushbu koʻnikmaning {revision}-tahriri hali mavjud emas. Uning eng oxirgi tahriri: {latest}. expectedRevision qiymatini {latest} qilib belgilang.",
  "error.skill.localRevisionChanged":
    "Bu koʻnikma {revision}-tahrirdan keyin oʻzgargan. Uning eng oxirgi tahriri: {latest}. Tahrirlashdan oldin uni oʻqib chiqing.",
  "error.skill.localNameTaken": "Bu nomli mahalliy koʻnikma allaqachon mavjud. Buning oʻrniga uni tahrirlang.",
  "error.skill.localNameClash":
    "Bu nom ham, “{name}” mahalliy koʻnikmasi ham “{slug}” koʻrinishiga keladi. Oʻsha koʻnikmani oʻzgartirish uchun uni tahrirlang. Yangi koʻnikma qoʻshish uchun bu nomdagi lotin harflari yoki raqamlarini oʻzgartiring.",
  "error.skill.localKeepName": "Koʻnikmani tahrirlashda uning nomini oʻzgartirmang.",
  "error.skill.localRelativeFolder": "Joriy agent ish maydoni ichidagi nisbiy koʻnikma jildidan foydalaning.",
  "error.skill.localSourceOutside": "Koʻnikma manbasi agent ish maydoni ichida boʻlishi kerak.",
  "error.skill.localSourceNotFolder": "Koʻnikma manbasi jild boʻlishi kerak.",
  "error.skill.localMissingSkillFile": "Koʻnikma jildining ildizida SKILL.md fayli boʻlishi kerak.",
  "error.skill.pathSymlink": "Koʻnikma yoʻllarida ramziy havolalar boʻlishi mumkin emas.",
  "error.skill.folderNotRead": "{provider} {folder} jildini oʻqimaydi. Ushbu jildni {target} ga nusxalang.",
  "error.skill.githubLinkInvalid": "GitHub repozitoriyi yoki jildiga havola joylashtiring.",
  "error.skill.githubNotFound":
    "OpenBot {repository} repozitoriyini ocha olmayapti. Repozitoriy maxfiy yoki mavjud emas.",
  "error.skill.githubNoSkills": "{folder} ichida SKILL.md topilmadi.",
  "error.skill.githubUnavailable":
    "OpenBot hozir GitHub maʼlumotlarini oʻqiy olmayapti. Keyinroq qayta urinib koʻring.",
  "error.skill.githubRateLimited":
    "GitHub hisobsiz holatda OpenBot uni qanchalik tez-tez oʻqishini cheklaydi. Bir soatdan keyin qayta urinib koʻring.",
  "error.skill.githubTooLarge": "OpenBot {repository} fayllarining barchasini oʻqiy olmaydi. Repozitoriy juda katta.",
  "error.skill.githubHostTooOld": "GitHub orqali koʻnikmalar qoʻshish uchun ushbu serverni yangilang.",
  "error.skill.publishGithub":
    "{name} GitHub orqali olingan. Faqat oʻzingiz yaratgan koʻnikmalarni nashr qilishingiz mumkin.",
} as const satisfies PartialTranslation<typeof source>;
