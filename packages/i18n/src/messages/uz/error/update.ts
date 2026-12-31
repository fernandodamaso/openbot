import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/error/update";

export const messages = {
  "error.update.unsupported": "Yangilanishlar oʻrnatilgan kompyuter versiyalarida mavjud.",
  "error.update.notReady": "Yangilanish oʻrnatishga tayyor emas.",
  "error.update.restartFailed": "OpenBot yangilanishni oʻrnatish uchun qayta ishga tusha olmadi.",
  "error.update.downloadStalled": "Yangilanishni yuklab olish javob bermay qoʻydi. Qayta urinib koʻring.",
  "error.update.downloadStopped":
    "Yangilanishni yuklab olish toʻxtadi. Internet aloqasini tekshirib, qayta urinib koʻring.",
  "error.update.downloadNotChecked":
    "OpenBot yangilanishni yuklab oldi, lekin tekshiruvni yakunlay olmadi. Qayta urinib koʻring.",
  "error.update.installFailed":
    "Yangilanishni oʻrnatib boʻlmadi. OpenBot ilovasidan chiqib, qayta oching, soʻngra yana urinib koʻring.",
  "error.update.notInstalled":
    "Oxirgi qayta ishga tushirishda yangilanish oʻrnatilmadi. Qayta urinish uchun qayta ishga tushiring.",
  "error.update.notInstalledAgain":
    "Yangilanish yana oʻrnatilmadi. OpenBot ilovasini openbot.run/download sahifasidan yuklab olib, qoʻlda oʻrnating.",
  "error.update.needsAdministrator":
    "OpenBot yangilanishni mustaqil oʻrnata olmadi, chunki macOS OpenBot ilovasini almashtirish uchun administrator parolini soʻraydi. Ushbu kompyuterda Qayta ishga tushirish tugmasini bosing, soʻngra parolni kiriting.",
  "error.update.downloadFailed": "Yangilanishni yuklab olib boʻlmadi. Qayta urinib koʻring.",
  "error.update.signatureNotConfirmed":
    "OpenBot yangilanishni tasdiqlay olmadi. Qayta urinib koʻring. Agar bu xato davom etsa, OpenBot ilovasini openbot.run/download sahifasidan yuklab oling.",
  "error.update.macSignatureRejected":
    "macOS yangilanish imzosini tasdiqlay olmadi. OpenBot ilovasini openbot.run/download sahifasidan yuklab olib, qoʻlda oʻrnating.",
  "error.update.checkFailed": "Yangilanishlarni tekshirib boʻlmadi. Qayta urinib koʻring.",
  "error.update.checkStalled": "Yangilanishlarni tekshirish javob bermay qoʻydi. Qayta urinib koʻring.",
  "error.update.checkOffline":
    "Yangilanish xizmatiga ulanib boʻlmadi. Internet aloqangizni tekshirib, qayta urinib koʻring.",
  "error.update.checkUnavailable":
    "Yangilanish xizmati javob bermadi. OpenBot bir necha daqiqadan keyin oʻzi qayta urinib koʻradi.",
  "error.update.checkUnavailableLater":
    "Yangilanish xizmati javob bermadi. OpenBot taxminan bir soatdan keyin oʻzi qayta urinib koʻradi.",
  "error.update.checkNoRelease":
    "Ushbu platforma uchun nashr qilingan yangilanish topilmadi. OpenBot bir necha daqiqadan keyin oʻzi qayta urinib koʻradi.",
  "error.update.checkNoReleaseLater":
    "Ushbu platforma uchun nashr qilingan yangilanish topilmadi. OpenBot taxminan bir soatdan keyin oʻzi qayta urinib koʻradi.",
  "error.update.managedByNix": "Ushbu OpenBot nusxasi uchun yangilanishlarni Nix oʻrnatadi. Uni Nix orqali yangilang.",
  "error.update.managedByHost":
    "Ushbu Mac qurilmasida yangilanishlarni xost oʻrnatadi. Xost texnik xizmati ishga tushgunicha yangilanish tayyor holda turadi.",
  "error.update.siblingSession":
    "Ushbu ilovadan boshqa bir OpenBot seansi hali ham ishlamoqda. Avval boshqa barcha macOS foydalanuvchi hisoblarida OpenBot ilovasini toʻxtating, soʻngra yangilanishni qayta oʻrnating.",
  "error.update.siblingSessionSameAccount":
    "Ushbu foydalanuvchi hisobida boshqa bir OpenBot jarayoni hali ham ishlamoqda. Undan chiqing, soʻngra yangilanishni qayta oʻrnating.",
  "error.update.siblingCheckFailed":
    "Boshqa OpenBot seanslarini tekshirib boʻlmadi. Oʻrnatishdan oldin qayta urinib koʻring.",
  "error.update.readOnlyLocation":
    "OpenBot ushbu joylashuvdan yangilanishlarni oʻrnata olmaydi. OpenBot ilovasidan chiqing. Finder oynasida OpenBot ilovasini Applications jildiga tortib oʻtkazing (agar u allaqachon oʻsha yerda boʻlsa, tashqariga olib qayta ichkariga qoʻying). Soʻngra OpenBot ilovasini ochib, yangilanishni qayta oʻrnating.",
  "error.update.appImageMissing":
    "OpenBot yangilanishni oʻrnata olmayapti, chunki uning AppImage fayli koʻchirilgan, nomi oʻzgartirilgan yoki almashtirilgan. OpenBot ilovasidan chiqing, soʻngra AppImage faylini qayta oching.",
  "error.update.appImageReadOnly":
    "OpenBot oʻzining AppImage fayli joylashgan jildda yangilanishlarni oʻrnata olmaydi. OpenBot ilovasidan chiqing, AppImage faylini uy jildingizdagi biror jildga koʻchiring, soʻngra uni ochib yangilanishni qayta oʻrnating.",
  "error.update.remoteDisabled": "Ushbu kompyuterda server adminlari tomonidan yangilash oʻchirilgan.",
  "error.update.restartStarted": "OpenBot yangilanishni oʻrnatish uchun allaqachon qayta ishga tushmoqda.",
  "error.update.alreadyRestarting": "OpenBot allaqachon qayta ishga tushmoqda.",
} as const satisfies PartialTranslation<typeof source>;
