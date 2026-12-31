import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/status/site";

export const messages = {
  "status.site.protectedTitle": "Himoyalangan sahifa",
  "status.site.passwordPrompt": "Bu sahifa uchun parol kerak.",
  "status.site.passwordLabel": "Sahifa paroli",
  "status.site.open": "Ochish",
  "status.site.wrongPassword": "Parol notoʻgʻri.",
  "status.site.unsupported": "Bu brauzer ushbu sahifani ocha olmaydi.",
  "status.site.showPassword": "Parolni koʻrsatish",
  "status.site.hidePassword": "Parolni yashirish",
  "status.site.encryptedNote": "Bu sahifa shifrlangan. Uni faqat parol bilan ochish mumkin.",
  "status.site.publishDashboard": "“{title}” ning soʻnggi versiyasi havolaga ega har kim uchun nashr qilinsinmi?",
  "status.site.publishLockedDashboard": "“{title}” ning soʻnggi versiyasi parol bilan nashr qilinsinmi?",
  "status.site.stopDashboard": "“{title}” ni nashr qilish toʻxtatilsinmi?",
  "status.site.deleteDashboard": "“{title}” barcha aʼzolar uchun oʻchirilsinmi? Buni bekor qilib boʻlmaydi.",
} as const satisfies PartialTranslation<typeof source>;
