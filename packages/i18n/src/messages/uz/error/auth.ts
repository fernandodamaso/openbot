import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/error/auth";

export const messages = {
  "error.auth.serviceUnavailable":
    "OpenBot hisob xizmatiga ulana olmadi. API ishlayotganini tekshiring, soʻng qayta urinib koʻring.",
  "error.auth.sessionTimeout":
    "OpenBot oʻz vaqtida javob bermadi. Internet aloqangizni tekshiring, soʻng qayta urinib koʻring.",
  "error.auth.networkBlocked":
    "Ushbu tarmoqdagi xavfsizlik devori yoki proksi OpenBot dasturining {host} manziliga ulanishini blokladi. Tarmoq maʼmuridan {host} uchun ruxsat berishni soʻrang, soʻng qayta urinib koʻring.",
  "error.auth.signInFirst": "Avval OpenBot hisobingizga kiring.",
  "error.auth.signInRequired": "Kirish talab qilinadi.",
  "error.auth.accountNotSaved": "OpenBot ushbu hisobni saqlay olmadi. Qayta kirishga urinib koʻring.",
  "error.auth.chatColorUnavailable":
    "Hisob xizmati hali chat ranglarini qoʻllab-quvvatlamaydi. Keyinroq qayta urinib koʻring.",
  "error.auth.accountChangedDuringRegister": "Ushbu server roʻyxatdan oʻtkazilayotganda kirilgan hisob oʻzgardi.",
  "error.auth.hostCredentialUnavailable":
    "Masofaviy xost hisob maʼlumotlari mavjud emas. Xostni qayta roʻyxatdan oʻtkazing.",
  "error.auth.codeNotVerified": "Kirish kodini tasdiqlab boʻlmadi.",
  "error.auth.earlierCodeExpired":
    "Bu kodning amal qilish muddati tugadi. Eng yangi elektron xatdagi koddan foydalaning.",
  "error.auth.serviceError": "Hisob xizmati xato qaytardi.",
  "error.auth.serviceUnreachable":
    "OpenBot hisob xizmatiga ulana olmadi. Aloqangizni tekshiring, soʻng qayta urinib koʻring.",
  "error.auth.serviceTimeout": "Hisob xizmati oʻz vaqtida javob bermadi. Qayta urinib koʻring.",
  "error.auth.serviceStatus": "Hisob xizmati xato qaytardi ({status}). Keyinroq qayta urinib koʻring.",
  "error.auth.invalidHostedServer": "Hisob xizmati notoʻgʻri joylashtirilgan serverni qaytardi.",
  "error.auth.invalidServerClaim": "Hisob xizmati notoʻgʻri server tasdigʻini qaytardi.",
  "error.auth.invalidAccountDeletion": "Hisob xizmati hisobni oʻchirishning notoʻgʻri holatini qaytardi.",
  "error.auth.codeNotSent": "OpenBot kirish kodini yubora olmadi.",
  "error.auth.computerLinkLimit": "Bu elektron xatni juda koʻp marta soʻradingiz. Keyinroq qayta urinib koʻring.",
  "error.auth.computerLinkUnavailable": "Ushbu hisob xizmati elektron xat yubora olmaydi.",
  "error.auth.computerLinkFailed": "OpenBot elektron xatni yubora olmadi. Keyinroq qayta urinib koʻring.",
  "error.auth.emailUndeliverable":
    "Bu manzilga yuborilgan xat qaytarildi. Manzilni tekshiring yoki boshqa elektron pochtadan foydalaning.",
  "error.auth.hostedServerSessionProtected":
    "Ushbu server seansini uzib boʻlmaydi. Serverni oʻchirish uchun Toʻlov boʻlimini oching.",
  "error.auth.deliveryTimeout":
    "OpenBot yetkazib berishni oʻz vaqtida tasdiqlay olmadi. Kod hali ham kelishi mumkin; qayta yuborishdan oldin yetkazib berishni tekshiring.",
  "error.auth.deliveryInterrupted":
    "OpenBot yetkazib berishni tasdiqlashidan oldin aloqa uzildi. Boshqa kod yubormaslik uchun yetkazib berishni tekshiring.",
  "error.auth.deliveryUnknown":
    "OpenBot kirish kodi yuborilganini tasdiqlay olmadi. Qayta yuborishdan oldin yetkazib berishni tekshiring.",
  "error.auth.companySignInFailed": "Kompaniya orqali kirish yakunlanmadi. Qayta urinib koʻring.",
  "error.auth.companySignInCancelled": "Kompaniya orqali kirish bekor qilindi.",
  "error.auth.companySignInTimeout": "Kompaniya orqali kirish juda uzoq davom etdi. Kirish sahifasini qayta oching.",
  "error.auth.companySignInRefused": "Kompaniyangiz orqali kirish bekor qilindi yoki rad etildi.",
  "error.auth.companySignInDomainMismatch": "Kompaniya hisobining elektron pochta domeni sozlamalarda koʻrsatilmagan.",
  "error.auth.companySignInAccountDisabled":
    "Kompaniyangiz ushbu hisobni oʻchirib qoʻygan. Maʼmuringizga murojaat qiling.",
  "error.auth.companySignInOff": "Ushbu elektron pochta uchun kompaniya orqali kirish oʻchirilgan.",
  "error.auth.companySignInEmailMissing": "Kompaniya hisobingiz tasdiqlangan elektron pochta manzilini taqdim etmadi.",
  "error.auth.companySignInUnavailable": "Ushbu OpenBot kompaniya orqali kirish uchun brauzerni ocha olmaydi.",
  "error.auth.companySignInProviderRejected": "Provayder mijoz ID raqamini yoki maxfiy kalitni qabul qilmadi.",
  "error.auth.companySignInTokenInvalid": "Provayder OpenBot tekshira olmaydigan kirish maʼlumotini berdi.",
  "error.auth.companySignInProviderUnreachable": "Kompaniya orqali kirish provayderi javob bermadi.",
  "error.auth.companySignInDomainTaken":
    "Ushbu domenlardan biri allaqachon boshqa server orqali kirish uchun ishlatilmoqda.",
  "error.auth.companySignInNoServer": "Kompaniya orqali kirishni sozlashdan oldin ushbu serverni ishga tushiring.",
  "error.auth.browserExtensionNotListed":
    "OpenBot ushbu kengaytmani tanimaydi. Bekor qilish tugmasini bosing va OpenBot kengaytmasini Chrome Web Store doʻkonidan oʻrnating. Elektron pochta kodidan faqat ushbu kengaytmani OpenBot GitHub omboridan olgan boʻlsangiz foydalaning.",
} as const satisfies PartialTranslation<typeof source>;
