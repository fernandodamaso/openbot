import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/error/billing";

export const messages = {
  "error.billing.lifecycleFailed":
    "Server tarifini oʻzgartirib boʻlmadi. Toʻlov boʻlimini yangilab, qayta urinib koʻring.",
  "error.billing.confirmMismatch": "Oʻchirish uchun server nomini kiriting.",
  "error.billing.restartBusy":
    "Serverni hozir qayta ishga tushirib boʻlmaydi. Bir daqiqadan soʻng qayta urinib koʻring.",
  "error.billing.restartUnavailable":
    "Bu serverni bu yerdan qayta ishga tushirib boʻlmaydi. Qoʻllab-quvvatlash xizmatiga murojaat qiling.",
  "error.billing.planRequired": "Bu serverning tarifi tugadi. Serverni ishga tushirish uchun uni yangilang.",
  "error.billing.planSoldOut": "Bu tarif tugagan. Boshqa tarif tanlang.",
  "error.billing.storageUnavailable": "Bu xotira hajmi ushbu server uchun mavjud emas.",
  "error.billing.storagePaymentFailed":
    "Xotira uchun toʻlov amalga oshmadi. Toʻlov usulini yangilab, qayta urinib koʻring.",
  "error.billing.planChangeUnavailable": "Bu tarif oʻzgarishi ushbu server uchun mavjud emas.",
  "error.billing.planPaymentFailed":
    "Yangi tarif uchun toʻlov amalga oshmadi. Toʻlov usulini yangilab, qayta urinib koʻring.",
  "error.billing.planQuoteExpired": "Narx oʻzgardi. Yangi narxni tekshirib, qayta urinib koʻring.",
  "error.billing.licenseExists":
    "Bu hisobda allaqachon litsenziya bor. Buning oʻrniga uning foydalanuvchilarini oʻzgartiring.",
  "error.billing.licenseCurrency": "Litsenziya boshqa tariflaringiz valyutasida boʻlishi kerak.",
  "error.billing.planCurrency": "Yangi tarif boshqa tariflaringiz valyutasida boʻlishi kerak.",
  "error.billing.licenseUsersInUse":
    "Litsenziyadagi foydalanuvchilar soni hozir foydalanayotgan odamlardan kam boʻlishi mumkin emas.",
  "error.billing.licenseSeatsFull": "Barcha litsenziyalar band. Litsenziya qoʻshing yoki biror kishini oʻchiring.",
  "error.billing.licenseRemovalIncomplete": "Bu kishini barcha serverlardan oʻchirib boʻlmadi. Qayta urinib koʻring.",
  "error.billing.organizationManagersOnly": "Buni faqat ushbu tashkilot administratori bajara oladi.",
  "error.billing.organizationOwnerOnly": "Buni faqat ushbu tashkilot egasi bajara oladi.",
  "error.billing.licensePaymentFailed":
    "Qoʻshilgan foydalanuvchilar uchun toʻlov amalga oshmadi. Toʻlov usulini yangilab, qayta urinib koʻring.",
  "error.billing.licenseUnavailable": "Litsenziyalar hozir mavjud emas.",
  "error.billing.creditsUnavailable": "Kreditlar hozir mavjud emas.",
  "error.billing.creditsNotEnough": "Bu oʻtkazma uchun kreditlar yetarli emas.",
  "error.billing.creditsServerOwner": "Server kreditlarini faqat uning egasi koʻchira oladi.",
  "error.billing.creditsServerMember": "Faqat oʻzingiz aʼzo boʻlgan server uchun kreditlar sotib olishingiz mumkin.",
  "error.billing.creditsCurrency": "Kreditlar boshqa tariflaringiz valyutasida boʻlishi kerak.",
  "error.billing.creditsSpendNotEnough": "Bu generatsiya uchun kreditlar yetarli emas.",
  "error.billing.creditsSpendMember": "Faqat oʻzingiz aʼzo boʻlgan server kreditlaridan foydalanishingiz mumkin.",
  "error.billing.creditsJobConflict": "Bu generatsiya allaqachon boshqa kreditlardan foydalanmoqda.",
  "error.billing.googleAppsHostRequired": "Google ilova chaqiruvlarini faqat OpenBot serveri sotib ola oladi.",
  "error.billing.googleAppsRequestInvalid": "Google ilova chaqiruvlari uchun soʻrov yaroqsiz.",
  "error.billing.googleAppsMonthInvalid":
    "Google ilova chaqiruvlarini faqat shu oy yoki oʻtgan oy uchun sotib olishingiz mumkin.",
  "error.billing.googleAppsBlockReleased":
    "Google ilova chaqiruvlarini sotib olish toʻxtatildi. Yangi soʻrov ID si bilan qayta yuboring.",
  "error.billing.creditCodeInvalid": "Bu kod yaroqsiz. Uni tekshirib, qayta urinib koʻring.",
  "error.billing.creditCodeRedeemed": "Siz bu kodni allaqachon faollashtirgansiz.",
  "error.billing.creditCodeExpired": "Bu kodning amal qilish muddati tugagan.",
  "error.billing.creditCodeUsed": "Bu kod allaqachon ishlatilgan.",
  "error.billing.creditCodeAttempts": "Urinishlar soni juda koʻp. 1 soatdan soʻng qayta urinib koʻring.",
  "error.billing.creditCodeServerMember": "Kodni faqat oʻzingiz aʼzo boʻlgan server uchun faollashtirishingiz mumkin.",
  "error.billing.mediaUnavailable":
    "Kreditlar bilan generatsiya qilish hozir mavjud emas. Keyinroq qayta urinib koʻring.",
  "error.billing.mediaModelUnavailable": "Bu model kreditlar bilan generatsiya qilish uchun mavjud emas.",
  "error.billing.mediaRequestInvalid": "Generatsiya sozlamalari ushbu modelga mos kelmaydi.",
  "error.billing.mediaRequestRefused": "Model bu generatsiyani rad etdi. Kreditlar sarflanmadi.",
  "error.billing.mediaContentRefused":
    "Modelning xavfsizlik tekshiruvi soʻrov yoki rasmlarni rad etdi. U koʻpincha haqiqiy odamlar, mashhur qahramonlar, brendlar, zoʻravonlik va kattalar uchun kontentni rad etadi. Ularni oʻzgartirib, qayta urinib koʻring. Kreditlar sarflanmadi.",
  "error.billing.mediaBusy": "Generatsiya hozir band. Birozdan soʻng qayta urinib koʻring.",
  "error.billing.mediaJobNotFound": "Bu generatsiya topilmadi.",
  "error.billing.mediaResultUnavailable": "Bu generatsiya natijasi hozir mavjud emas. Keyinroq qayta urinib koʻring.",
  "error.billing.mediaResultInvalid": "Model rasm yoki video boʻlmagan fayl qaytardi. Boshqa modelni sinab koʻring.",
  "error.billing.mediaSignInRequired":
    "Kreditlar bilan generatsiya qilish uchun tizimga kiring yoki serverdan foydalaning.",
  "error.billing.licenseOneUser":
    "Bu litsenziya 1 foydalanuvchi uchun. Foydalanuvchilar qoʻshish uchun uni Jamoa tarifiga oʻzgartiring.",
  "error.billing.licensePlanChange":
    "Bu litsenziyani ushbu tarifga oʻzgartirib boʻlmaydi. Uni bekor qilib, yangi tarif sotib oling.",
  "error.billing.noLicense": "Bu hisobda litsenziya yoʻq.",
  "error.billing.countryRequired":
    "Toʻlovdan oldin toʻlov mamlakatingizni koʻrsating. Buning uchun OpenBot ilovasini yangilab, qayta urinib koʻring.",
  "error.billing.detailsInvalid":
    "Mamlakat va VAT ID raqamini tekshiring. VAT ID tanlangan mamlakatga tegishli boʻlishi kerak.",
  "error.billing.vatIdInvalid":
    "Yevropa Ittifoqi VAT tizimi bu VAT ID raqamini tanimadi. Raqamni tekshiring yoki VAT ID siz davom eting.",
  "error.billing.vatUnavailable": "Toʻlov hozir mavjud emas. Keyinroq qayta urinib koʻring.",
  "error.billing.invalidRequest": "Toʻlov soʻrovi yaroqsiz.",
  "error.billing.invalidResponse": "Toʻlov javobi yaroqsiz.",
  "error.billing.notStripePage": "Toʻlov sahifasi Stripe sahifasi emas.",
  "error.billing.customServerOfferMissing": "Bu server uchun toʻlanadigan tarif yoʻq.",
  "error.billing.checkoutUnavailable": "Toʻlovni hozir boshlab boʻlmaydi. Bir daqiqadan soʻng qayta urinib koʻring.",
} as const satisfies PartialTranslation<typeof source>;
