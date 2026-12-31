import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/error/site";

export const messages = {
  "error.site.absolutePath": "Sayt jildi uchun mutlaq yoʻlni tanlang.",
  "error.site.rootSymlink": "Joylashtirilgan saytlarda ramziy havolalarga ruxsat berilmaydi.",
  "error.site.notDirectory": "Sayt manbasi jild boʻlishi kerak.",
  "error.site.outsideWorkspace": "Sayt ushbu agentning ish maydoni yoki OpenBot Shared ichida boʻlishi kerak.",
  "error.site.packageJsonInvalid": "Saytning package.json fayli yaroqsiz.",
  "error.site.astroServerOutput": "Astro statik chiqishdan foydalanishi kerak.",
  "error.site.astroAdapter": "Astro server adapterlari va React integratsiyasiga ruxsat berilmaydi.",
  "error.site.astroApiRoutes": "Astro API marshrutlari va server amallariga ruxsat berilmaydi.",
  "error.site.astroMiddleware": "Astro middleware va server manba kodiga ruxsat berilmaydi.",
  "error.site.astroNotBuilt": "Avval Astro loyihasini yigʻing. Uning mavjud dist/ jildi talab qilinadi.",
  "error.site.astroDistNotDirectory": "Astro dist/ haqiqiy jild boʻlishi kerak.",
  "error.site.astroDistOutside": "Astro dist/ loyiha jildi ichida qolishi kerak.",
  "error.site.directoryOutsideRoot": "Sayt jildlari manba ildizi ichida qolishi kerak.",
  "error.site.siteTooLarge": "Sayt 25 MB chegarasidan oshib ketdi.",
  "error.site.missingIndex": "Sayt ildizida index.html boʻlishi kerak.",
  "error.site.symlink": "Ramziy havolalarga ruxsat berilmaydi: {name}",
  "error.site.unsupportedEntry": "Qoʻllab-quvvatlanmaydigan sayt elementi: {name}",
  "error.site.tooManyFiles": "Saytda koʻpi bilan {limit} ta fayl boʻlishi mumkin.",
  "error.site.hiddenFile": "Yashirin fayllarga ruxsat berilmaydi: {path}",
  "error.site.unsafePath": "Bu fayl yoʻliga ruxsat berilmaydi: {path}",
  "error.site.secretFile": "Kirish maʼlumotlari, maxfiy kalitlar va server manba kodiga ruxsat berilmaydi: {path}",
  "error.site.fileType": "Bu fayl turiga ruxsat berilmaydi: {path}",
  "error.site.fileOutsideRoot": "Sayt fayllari manba ildizi ichida qolishi kerak: {path}",
  "error.site.fileTooLarge": "Fayl 25 MB chegarasidan oshib ketdi: {path}",
  "error.site.uploadReleased":
    "OpenBot sayt oʻrnini boʻshatdi. Qayta nashr qilganingizda yuklash boshidan boshlanadi. {reason}",
  "error.site.uploadUnconfirmed":
    "Saytlar roʻyxatini tekshiring. Agar sayt yoʻq boʻlsa, OpenBot ilovasini ochiq qoldiring va oʻsha kompyuter yoki serverda oʻsha fayllar va sozlamalar bilan qayta urinib koʻring. Tugallanmagan yuklash roʻyxatda koʻrinmasdan {minutes} daqiqagacha oʻrinni band qilib turishi mumkin. {reason}",
  "error.site.hiddenUploadLimit":
    "Tugallanmagan yuklash {minutes} daqiqagacha oʻrinni band qilib turadi va saytlar roʻyxatida koʻrinmaydi. Uni tugallash uchun oʻsha fayllarni qayta nashr qiling. {reason}",
  "error.site.notListedHere":
    "Bu server ushbu saytni topa olmadi. U boshqa serverga yoki boshqa OpenBot hisobiga tegishli boʻlishi, muddati tugagan yoki oʻchirilgan boʻlishi mumkin. Uni nashr qilgan serverdagi agentdan soʻrang yoki yangi manzilda yangi sayt nashr qiling.",
  "error.site.serverLimit": {
    one: "Bu server {count} ta faol sayt chegarasiga yetdi. Boshqa sayt nashr qilish uchun biror saytni oʻchiring yoki koʻproq saytli tarifga ega bulutli serverdan foydalaning.",
    other:
      "Bu server {count} ta faol sayt chegarasiga yetdi. Boshqa sayt nashr qilish uchun biror saytni oʻchiring yoki koʻproq saytli tarifga ega bulutli serverdan foydalaning.",
  },
  "error.site.sharedLimitLicensed":
    "Hisobingizning tarifsiz serverlari faol saytlar oʻrnini birgalikda ishlatadi va ularning barchasi band. Bu yerda sayt nashr qilish uchun oʻsha serverlardan biridagi saytni oʻchiring yoki koʻproq saytli tarifga ega bulutli serverdan foydalaning.",
  "error.site.accountLimit":
    "Hisobingiz barcha serverlardagi maksimal faol saytlar soniga yetdi: {count}. Boshqa sayt nashr qilish uchun biror saytni oʻchiring.",
  "error.site.unlinkedLimit": {
    one: "Bu kompyuter server emas va uning hisobi {count} ta faol sayt chegarasiga yetdi. Boshqa sayt nashr qilish uchun biror saytni oʻchiring yoki koʻproq saytli tarifga ega bulutli serverdan foydalaning.",
    other:
      "Bu kompyuter server emas va uning hisobi {count} ta faol sayt chegarasiga yetdi. Boshqa sayt nashr qilish uchun biror saytni oʻchiring yoki koʻproq saytli tarifga ega bulutli serverdan foydalaning.",
  },
} as const satisfies PartialTranslation<typeof source>;
