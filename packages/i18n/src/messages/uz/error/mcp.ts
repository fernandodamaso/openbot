import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/error/mcp";

export const messages = {
  "error.mcp.managementFailed":
    "OpenBot MCP ruxsatini yangilay olmadi. Ulanish nomi, ruxsatlar va cheklovlarni tekshiring, soʻng qayta urinib koʻring.",
  "error.mcp.publicAddressUnavailable": "Ommaviy HTTPS manzili tayyor emas. Bir daqiqadan soʻng qayta urinib koʻring.",
  "error.mcp.linkOwner":
    "Bu serverlarni bogʻlab boʻlmadi. Ikkalasi ham bir xil egasining hisobida nashr etilganini tekshiring.",
  "error.mcp.linkCheckFailed": "OpenBot server hisoblarini tekshira olmadi. Keyinroq qayta urinib koʻring.",
  "error.mcp.linkUnavailable": "Bu server boshqa serverlar bilan bogʻlana olmaydi. Avval uni hisobingizda nashr eting.",
  "error.mcp.linkUnpublished":
    "{name} boshqa serverlar bilan bogʻlana olmaydi. Shu server kompyuterida Server sozlamalari > Aʼzolar boʻlimini oching va “Bu serverni nashr qilish” parametrini yoqing.",
  "error.mcp.linkCallNotSent":
    "Chaqiruv bajarilmadi, chunki ushbu server bogʻlangan serverga ulana olmadi. Qayta urinish xavfsiz. Agar bu davom etsa, boshqa server onlayn ekanligini va “Server bogʻlanishlari” boʻlimida hali ham bogʻlangan holda koʻrinayotganini tekshiring.",
  "error.mcp.linkCallUnconfirmed":
    "Bogʻlangan serverdan javob kelmadi. Amal bajarilgan boʻlishi mumkin. Avval uning natijasini tekshiring. Agar u bajarilmagan boʻlsa, chaqiruvni xuddi shu requestId bilan takrorlang.",
  "error.mcp.linkCallUnlinked":
    "Chaqiruv bajarilmadi, chunki boshqa server endi ushbu server bilan bogʻlanmagan. Foydalanuvchi bogʻlanishni “Server bogʻlanishlari” boʻlimida qayta yoqishi mumkin.",
  "error.mcp.linkDataTooLarge":
    "Soʻrov yoki uning javobi server bogʻlanishi uchun juda katta. Bir chaqiruvda kamroq maʼlumot yuboring yoki oʻqing. Agar chaqiruv oʻzgarish kiritsa, avval uning natijasini tekshiring.",
  "error.mcp.redirectByName": "Ushbu manzilga nom orqali ulanib boʻlmaydi.",
  "error.mcp.redirectNotSignIn": "Ushbu manzil kirish jarayonining bir qismi emas.",
  "error.mcp.redirectRefused": "Kirish rad etildi. OpenBotʼga qayting va qayta urinib koʻring.",
  "error.mcp.redirectNoSignIn": "Ushbu kirish endi faol emas. OpenBotʼga qayting va kirishni qaytadan boshlang.",
  "error.mcp.redirectNotWaiting":
    "Ushbu kompyuterdagi OpenBot bu kirishni kutmayapti. Agar uni OpenBot veb-ilovasida, telefon ilovasida yoki boshqa kompyuterda boshlagan boʻlsangiz, manzil satridan ushbu sahifaning toʻliq manzilini nusxalang va oʻsha yerdagi kirish oynasiga joylashtiring. Agar uni shu kompyuterda boshlagan boʻlsangiz, OpenBotʼga qayting va kirishni qaytadan boshlang.",
  "error.mcp.redirectSignedIn": "OpenBot tizimga kirdi. Bu oynani yopishingiz mumkin.",
  "error.mcp.redirectNotSaved": "Kirish yakunlanmadi. Sababini koʻrish uchun OpenBotʼga qayting.",
  "error.mcp.signInFileUnreadable": "MCP kirish faylini oʻqib boʻlmaydi.",
  "error.mcp.signInFileTooLarge": "MCP kirish fayli juda katta.",
  "error.mcp.unsupported": "Ushbu server MCP serverlarini qoʻllab-quvvatlamaydi.",
  "error.mcp.signInOnHost": "MCP serveriga kirish faqat xost kompyuterdagi OpenBotʼda ishlaydi.",
  "error.mcp.signInPageOnServer":
    "Ushbu kirish sahifasi faqat serverda ochiladi. Server egasidan yoki maʼmuridan kirishni soʻrang.",
  "error.mcp.signInPageOnServerSwitch":
    "Ushbu kirish sahifasi faqat serverda ochiladi. Ushbu serverga oʻting, soʻng Kirish tugmasini qayta tanlang.",
  "error.mcp.signInAppUnsupported":
    "Ushbu server kirish ilovalarini qoʻllab-quvvatlamaydi. Xostda OpenBotʼni yangilang.",
  "error.mcp.redirectRelayed": "OpenBot kirish maʼlumotini serverga yubordi. Bu oynani yopishingiz mumkin.",
  "error.mcp.relayEnded": "Ushbu kirish yakunlandi. Uni qaytadan boshlang.",
  "error.mcp.signInLinkNotReady": "Kirish sahifasi hali ochilmadi. Bir lahzadan keyin qayta urinib koʻring.",
  "error.mcp.relayNoState":
    "Serverning kirish sahifasi qaytish manzilini himoyalamaydi, shuning uchun OpenBot uni ushbu kompyuterda ochmaydi.",
  "error.mcp.relayAddressInvalid": "Bu ushbu kirish oxiridagi manzil emas. Brauzerdan toʻliq manzilni nusxalang.",
} as const satisfies PartialTranslation<typeof source>;
