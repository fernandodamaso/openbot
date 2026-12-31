import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/error/crm";

export const messages = {
  "error.crm.serverTooOld":
    "Ushbu server CRM tizimini qoʻllab-quvvatlamaydi. Uni ishlatayotgan kompyuterda OpenBot dasturini yangilang.",
  "error.crm.tooLargeToSend": "Ushbu CRM sahifasi ushbu mijozga yuborish uchun juda katta.",
  "error.crm.customerMissing": "Bu mijoz endi mavjud emas.",
  "error.crm.planMissing": "Bu tarif endi mavjud emas.",
  "error.crm.paymentMissing": "Bu toʻlov endi mavjud emas.",
  "error.crm.tagMissing": "Bu teg endi mavjud emas.",
  "error.crm.statusMissing": "Bu holat endi mavjud emas.",
  "error.crm.proposalMissing": "Bu taklif endi mavjud emas yoki uning boʻyicha qaror qabul qilingan.",
  "error.crm.tagExists": "Bunday nomli teg allaqachon mavjud.",
  "error.crm.statusExists": "Bunday nomli holat allaqachon mavjud.",
  "error.crm.builtinStatus": "Tizim holatini qayta nomlab yoki oʻchirib boʻlmaydi.",
  "error.crm.tooManyStatuses": "CRM tizimida holatlar soni maksimal chegaraga yetgan. Avval biror holatni oʻchiring.",
  "error.crm.tooManyTags": "CRM tizimida teglar soni maksimal chegaraga yetgan. Avval biror tegni oʻchiring.",
  "error.crm.tooManyPlans": "Ushbu mijozda tariflar soni maksimal chegaraga yetgan. Avval biror tarifni oʻchiring.",
  "error.crm.paymentPaid": "Bu toʻlov toʻlangan. Avval uni toʻlanmagan deb belgilang.",
  "error.crm.splitTotal": "Qismlar yigʻindisi toʻlov summasiga teng boʻlishi kerak.",
  "error.crm.planEndsBeforeStart": "Tarif boshlanishidan oldin tugay olmaydi.",
  "error.crm.currencyInUse": "Tariflari yoki toʻlovlari mavjud mijozning valyutasini oʻzgartirib boʻlmaydi.",
  "error.crm.badCursor": "Bu sahifa endi yaroqli emas. Roʻyxatni qayta yuklang.",
  "error.crm.invalidChange": "Bu oʻzgarish yaroqli emas.",
  "error.crm.agentNotAllowed":
    "Bu agent CRM tizimidan foydalana olmaydi. Ega yoki maʼmur unga ruxsat berishi mumkin: CRM sahifasini oching, Takliflar tugmasini bosing, agentlar soni koʻrsatilgan tugmani bosing va bu agent uchun “Oʻzgarishlarni taklif qilish” bandini tanlang.",
  "error.crm.tooManyProposals":
    "Qaror kutilayotgan takliflar juda koʻp. Biror kishi ular boʻyicha qaror qabul qilgunicha kuting.",
  "error.crm.amountInvalid": "Summani raqam koʻrinishida kiriting, masalan 129.00.",
  "error.crm.amountDecimals": "Summada {currency} uchun kasr raqamlari juda koʻp.",
  "error.crm.fieldPrivate": "Bu maydon shaxsiy. Agentlar uni oʻqiy olmaydi yoki unga koʻra filtrlay olmaydi.",
  "error.crm.sourceOwned":
    "Bu qatorni Stripe boshqaradi. Uni Stripe tizimida oʻzgartiring; CRM oʻzgarishni keyingi sinxronlashda oladi.",
  "error.crm.sourceConnected": "Stripe ushbu CRM tizimiga allaqachon ulangan.",
  "error.crm.sourceMissing": "Ushbu Stripe ulanishi endi mavjud emas.",
  "error.crm.sourceSecretKey":
    "Bu maxfiy kalit boʻlib, u Stripe hisobingizni oʻzgartira oladi. Faqat oʻqish ruxsatiga ega cheklangan kalit yarating.",
  "error.crm.sourceInvalidKey": "Stripe ushbu kalitni qabul qilmaydi. Cheklangan kalitni qayta nusxalang.",
  "error.crm.sourcePermission":
    "Bu kalit mijozlar, hisob-fakturalar, obunalar, hodisalar va mahsulotlarni oʻqiy olmaydi. Unga ular uchun oʻqish ruxsatini bering.",
  "error.crm.sourceRateLimited": "Stripe juda koʻp soʻrov oldi. Bir daqiqadan soʻng qayta urinib koʻring.",
  "error.crm.sourceNetwork": "OpenBot Stripe xizmatiga ulana olmayapti. Internet aloqasini tekshiring.",
  "error.crm.sourceFailed": "Stripe OpenBot oʻqiy olmaydigan javob yubordi. Keyinroq qayta urinib koʻring.",
  "error.crm.sourceKeySaveFailed": "OpenBot Stripe kalitini ushbu kompyuterga saqlay olmayapti.",
  "error.crm.off": "CRM oʻchirilgan. Ega yoki maʼmur uni Server sozlamalari > Tajribaviy boʻlimida yoqishi mumkin.",
  "error.crm.settingsSaveFailed": "OpenBot ushbu serverda CRM sozlamasini saqlay olmayapti.",
} as const satisfies PartialTranslation<typeof source>;
