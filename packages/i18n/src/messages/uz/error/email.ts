import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/error/email";

export const messages = {
  "error.email.serverTooOld":
    "Bu server Email funksiyasini qoʻllab-quvvatlamaydi. Uni ishga tushirgan kompyuterdagi OpenBot ilovasini yangilang.",
  "error.email.tooLargeToSend": "Bu xat ushbu mijozga yuborish uchun juda katta.",
  "error.email.auth": "Pochta serveri ushbu foydalanuvchi nomi va parolni qabul qilmadi.",
  "error.email.imapOff":
    "Bu pochta qutisi uchun IMAP oʻchirilgan, shuning uchun OpenBot uni oʻqiy olmaydi. Pochta provayderingiz sozlamalarida IMAP funksiyasini yoqing yoki tarifingizda u mavjudligini tekshiring.",
  "error.email.appPassword":
    "Bu provayder oddiy parolingizni emas, ilova parolini talab qiladi. Hisob sozlamalaringizda ilova parolini yarating va bu yerda foydalaning.",
  "error.email.appPasswordRefused":
    "Provayder foydalanuvchi nomini yoki ilova parolini qabul qilmadi. Ikkalasini ham tekshiring: oddiy parol ishlamaydi, Server sozlamalari ostidagi foydalanuvchi nomi esa elektron pochta manzilingizdan farq qilishi mumkin.",
  "error.email.oauthOnly":
    "Bu provayder parolni emas, faqat oʻzining kirish usulini qabul qiladi. OpenBot hali unga ulana olmaydi.",
  "error.email.signInAgain": "Microsoft ushbu pochta qutisidagi seansni tugatdi. Pochta sahifasida qayta kiring.",
  "error.email.microsoftRefused":
    "Microsoft ushbu pochta qutisini ochmadi. Shu manzilga tegishli Microsoft hisobini tanlang va Outlook sozlamalarida IMAP yoqilganini tekshiring. Ish yoki oʻqish hisobi boʻlsa, adminingizdan IMAP funksiyasini yoqishni soʻrang.",
  "error.email.microsoftDeclined":
    "Microsoft orqali kirish yakunlanmadi. Ish yoki oʻqish hisobi boʻlsa, avval admin OpenBot ilovasini tasdiqlashi kerak boʻlishi mumkin.",
  "error.email.network":
    "OpenBot pochta serveriga ulana olmayapti. Server nomini, portni va internet aloqasini tekshiring.",
  "error.email.tls":
    "Pochta serveri yaroqli xavfsiz ulanishni taqdim etmadi. Server nomini va xavfsizlik sozlamasini tekshiring.",
  "error.email.timeout": "Pochta serveri oʻz vaqtida javob bermadi. Qayta urinib koʻring.",
  "error.email.server": "Pochta serveri soʻrovni rad etdi. Keyinroq qayta urinib koʻring.",
  "error.email.senderRefused":
    "Pochta serveri bu pochta qutisiga ushbu manzildan xat yuborishga ruxsat bermaydi. Boshqa Kimdan manzilini tanlang.",
  "error.email.recipientRefused":
    "Pochta serveri qabul qiluvchini rad etdi. Kimga, Nusxa va Yashirin nusxa manzillarini tekshiring.",
  "error.email.messageRefused":
    "Pochta serveri bu xatni rad etdi va yubormadi. Xatni oʻzgartiring yoki sababini pochta provayderingizdan soʻrang.",
  "error.email.busy":
    "Pochta serveri hozir bu xatni qabul qila olmaydi, shuning uchun u yuborilmadi. Keyinroq qayta urinib koʻring.",
  "error.email.maybeSent":
    "Pochta serveri bu xatni tasdiqlamadi, shuning uchun u allaqachon yuborilgan boʻlishi mumkin. Qayta yuborishdan oldin qabul qiluvchidan soʻrab koʻring.",
  "error.email.keywords": "Bu pochta serveri xabarlardagi teglarni saqlay olmaydi.",
  "error.email.duplicate": "Bu allaqachon mavjud.",
  "error.email.limit":
    "Bu serverda pochta qutilari soni maksimal chegaraga yetgan. Yangisini qoʻshishdan oldin bittasini oʻchiring.",
  "error.email.missing": "Bu endi mavjud emas. Pochtani qayta yuklang.",
  "error.email.tooLarge": "Fayllar juda katta. Kamroq yoki kichikroq fayllar yuboring.",
  "error.email.filesGone": "Biriktirilgan fayllar serverda endi mavjud emas. Ularni olib tashlab, qayta biriktiring.",
  "error.email.secretStorage": "OpenBot pochta parolini ushbu kompyuterda saqlay olmayapti.",
  "error.email.saveFailed": "OpenBot email sozlamalarini ushbu kompyuterda saqlay olmayapti.",
  "error.email.noReply": "Model javob yozmadi. Qayta urinib koʻring.",
} as const satisfies PartialTranslation<typeof source>;
