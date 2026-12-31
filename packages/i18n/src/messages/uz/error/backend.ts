import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/error/backend";

export const messages = {
  "error.backend.eventsUnavailable": "Ushbu xostda hodisalar mavjud emas.",
  "error.backend.databaseIntegrity": "OpenBot maʼlumotlar bazasi yaxlitlik tekshiruvidan oʻtmadi.",
  "error.backend.creditsHoldAdminOnly":
    "Agentlarga kreditlardan foydalanishga faqat ushbu server egasi yoki admini ruxsat bera oladi.",
  "error.backend.creditsHoldShort": "Hali yetarli kreditlar yoʻq.",
  "error.backend.creditsHoldAgentsOff":
    "Ushbu serverdagi agentlar kreditlardan foydalana olmaydi. Uni yoqish uchun server egasi yoki admindan soʻrang.",
  "error.backend.webhookRouteLimit": "Bitta xostda koʻpi bilan {limit} vebhuk muntazam vazifasi boʻlishi mumkin.",
  "error.backend.webhookSettingsInvalid": "Vebhuk sozlamalarini tekshiring va qayta urinib koʻring.",
  "error.backend.webhookSenderSecretInvalid":
    "Yuboruvchidan olingan toʻliq imzolash sirini joylashtiring. U 16 dan 1024 belgigacha boʻladi va boʻsh joylarni oʻz ichiga olmaydi.",
  "error.backend.webhookRouteUnavailable":
    "Ommaviy vebhuk yoʻli tayyor emas. Xost ulanishini tekshiring va qayta urinib koʻring.",
  "error.backend.webhookTestUnavailable":
    "Xost hozir sinov hodisasini qabul qila olmaydi. Unga kirilganligini tekshiring, soʻng qayta urinib koʻring.",
  "error.backend.webhookTestFailed": "Sinov hodisasi muntazam vazifaga yetib bormadi. Qayta urinib koʻring.",
  "error.backend.browserViewRemoteOnly": "Jonli brauzer koʻrinishi faqat masofaviy xost uchun mavjud.",
  "error.backend.browserViewUnsupported": "Ushbu masofaviy xost jonli brauzer koʻrinishini qoʻllab-quvvatlamaydi.",
  "error.backend.browserViewLimit": "Ushbu xostda juda koʻp brauzer koʻrinishlari ochiq.",
  "error.backend.browserViewEnded": "Ushbu sahifaning jonli koʻrinishi yakunlandi.",
  "error.backend.browserViewFailed": "Ushbu sahifaning jonli koʻrinishi ishlamadi.",
  "error.backend.windowTemporarilyUnavailable": "OpenBot oynasi vaqtincha mavjud emas.",
  "error.backend.windowUnavailable": "OpenBot oynasi mavjud emas.",
  "error.backend.sunshineApiHttp": "Sunshine API HTTP {status} xatosi bilan yakunlandi.",
  "error.backend.sunshinePortsUnavailable":
    "Masofaviy ish stoli uchun boʻsh Sunshine portlar guruhini band qilib boʻlmadi.",
  "error.backend.moonlightPortsUnavailable":
    "Masofaviy ish stoli uchun boʻsh Moonlight WebRTC portlar diapazonini band qilib boʻlmadi.",
  "error.backend.iceServerNoPort": "Masofaviy ish stoli ICE serveriga port ajratilmadi.",
  "error.backend.remoteDesktopStoppedWhileStarting": "Masofaviy ish stoli muhiti ishga tushayotganda toʻxtatildi.",
  "error.backend.sunshineNotStarted": "Sunshine band qilingan portlar guruhida ishga tushmadi.",
  "error.backend.moonlightNoHost": "Moonlightʼda ulangan mahalliy xost yoʻq.",
  "error.backend.sunshineNoDesktop": "Sunshine Desktop ilovasini eʼlon qilmadi.",
  "error.backend.sunshineAmbiguousPairing": "Sunshine noaniq mahalliy juftlash soʻrovlarini qaytardi.",
  "error.backend.sunshineNoPairingRequest": "Sunshine kutilgan mahalliy juftlash soʻrovini qabul qilmadi.",
  "error.backend.moonlightPairingHttp": "Moonlight juftlash HTTP {status} xatosi bilan yakunlandi.",
  "error.backend.moonlightRejectedPairing": "Moonlight Sunshine juftlashini rad etdi.",
  "error.backend.moonlightNoPin": "Moonlight juftlash PIN kodini qaytarmadi.",
  "error.backend.moonlightPairingIncomplete": "Moonlight juftlash yakunlanmadi.",
  "error.backend.moonlightWebNotEmbedded": "Moonlight Web OpenBotʼga oʻrnatilgan yigʻma emas.",
  "error.backend.moonlightEmptyResponse": "Moonlight boʻsh javob qaytardi.",
  "error.backend.remoteDesktopTimeout": "Masofaviy ish stoli soʻrovi vaqti tugadi.",
  "error.backend.moonlightApiHttp": "Moonlight API HTTP {status} xatosi bilan yakunlandi.",
  "error.backend.sunshineExited": "Sunshine {port} portidagi HTTPS API tayyor boʻlishidan oldin toʻxtadi.",
  "error.backend.sunshineNoAnswer": "Sunshine javob bermadi.",
  "error.backend.sunshineTlsUnexpected": "Sunshine kutilmagan TLS sertifikatini qaytardi.",
  "error.backend.moonlightWebExited": "Moonlight Web {url} tayyor boʻlishidan oldin toʻxtadi.",
  "error.backend.moonlightWebNotReady": "Moonlight Web tayyor boʻlmadi.",
  "error.backend.channelDeleteUnsupported": "Ushbu server kanalni oʻchirishni qoʻllab-quvvatlamaydi.",
  "error.backend.browserNavigateUnsupported":
    "Ushbu masofaviy xost mavjud varaqda manzil satri orqali oʻtishni qoʻllab-quvvatlamaydi.",
  "error.backend.browserUserControlBusy":
    "Ushbu brauzer varagʻi maxfiy maʼlumotni kutmoqda. Avval maxfiy maʼlumot soʻroviga javob bering.",
  "error.backend.browserTeachBusy":
    "Ushbu brauzer varagʻini boshqa kishi boshqarmoqda. U tugatgach qayta urinib koʻring.",
  "error.backend.browserTeachUnavailable": "Ushbu brauzer varagʻida vazifani oʻrgana oladigan agent yoʻq.",
  "error.backend.browserTeachUnsupported": "Ushbu masofaviy xost vazifani yozib olishni qoʻllab-quvvatlamaydi.",
  "error.backend.browserUserControlUnsupported":
    "Ushbu masofaviy xost brauzer varagʻi boshqaruvini olishni qoʻllab-quvvatlamaydi.",
  "error.backend.browserSignInUnsupported": "Ushbu masofaviy xost ushbu kompyuterdan kirishni qabul qila olmaydi.",
  "error.backend.browserSignInOpenFailed": "OpenBot kirish oynasini ocha olmadi.",
  "error.backend.browserSignInLoadFailed":
    "OpenBot kirish oynasida sahifani yuklay olmadi. Internet ulanishini tekshiring, soʻng kirish oynasini qayta oching.",
  "error.backend.browserSignInReadFailed": "OpenBot oynadan kirish maʼlumotini oʻqiy olmadi.",
  "error.backend.browserSignInSitePrompt":
    "Ushbu sayt oʻz foydalanuvchi nomi va parolini soʻraydi. OpenBot bunday turdagi kirishni ushbu kompyuterdan yubora olmaydi.",
  "error.backend.browserStopUnsupported": "Ushbu masofaviy xost sahifa yuklanishini toʻxtata olmaydi.",
  "error.backend.browserSiteDataUnsupported": "Ushbu masofaviy xost sayt maʼlumotlarini tozalay olmaydi.",
  "error.backend.browserSiteDataUnavailable":
    "Ushbu varaqda veb-sayt ochilmagan, shuning uchun tozalash uchun sayt maʼlumotlari yoʻq.",
  "error.backend.browserSiteDataMoved":
    "Ushbu varaqda endi boshqa sayt ochiq, shuning uchun hech narsa tozalanmadi. Varaq menyusini qayta oching.",
  "error.backend.browserLocationFailed": "Sahifa uchun joylashuvni belgilab boʻlmadi.",
  "error.backend.browserPermissionsUnsupported": "Ushbu masofaviy xost joylashuv soʻrovlariga javob bera olmaydi.",
  "error.backend.browserLocationRequired": "Soʻrovga ruxsat berish uchun qurilma joylashuvini yuboring.",
  "error.backend.browserHttpSignInInactive":
    "Ushbu sayt endi kirishni soʻramayapti. Qayta urinish uchun sahifani yangilang.",
  "error.backend.browserHttpSignInUnsupported": "Ushbu masofaviy xost saytga kirishni qabul qila olmaydi.",
  "error.backend.browserElementNotesUnavailable": "Sahifa elementlaridagi izohlar ushbu varaq yoki xostda mavjud emas.",
  "error.backend.browserElementNotesLimit":
    "Ushbu varaqda koʻpi bilan {limit} izoh boʻlishi mumkin. Koʻproq qoʻshish uchun izohlarni yuboring yoki oʻchiring.",
  "error.backend.sharedDataLocalOnly": "Ulashilgan maʼlumotlar ushbu agentlar ishlayotgan kompyuterda boshqariladi.",
  "error.backend.browserUrlProtocol": "Faqat HTTP(S) brauzer URLʼlariga ruxsat beriladi.",
  "error.backend.sunshineNotReady": "Sunshine tayyor boʻlmadi.",
  "error.backend.sunshineNotReadyReason": "Sunshine tayyor boʻlmadi. {reason}",
  "error.backend.channelLeadModelUnavailable": "Kanal yetakchisi modeli mavjud emas.",
  "error.backend.contextCompactionIneffective":
    "Ixchamlash ushbu chatni kichraytirmayapti: ikki marta ixchamlashdan keyin ham u model kontekst oynasining {percent}% qismini egallab turibdi, shuning uchun OpenBot uni ixchamlashni toʻxtatdi. Oynaning katta qismini vositalar va koʻrsatmalar egallamoqda. Ushbu agentga kerak boʻlmagan MCP serverlari yoki kompyuter boshqaruvini oʻchiring, yoxud kattaroq oynaga ega modelni tanlang. Soʻng yangi chat boshlang.",
  "error.backend.contextCompactionStopped":
    "Ushbu chatni ixchamlash ketma-ket ikki marta bajarilmadi, shuning uchun OpenBot uni avtomatik ixchamlashni toʻxtatdi. Har bir urinish butun chatni modelga yuboradi va tarif chegarangizdan foydalanadi. Qayta urinish uchun “Hozir ixchamlashtirish” bandini tanlang yoki yangi chat boshlang.",
  "error.backend.contextCompactionStoppedLocal":
    "Ushbu chatni ixchamlash ketma-ket ikki marta bajarilmadi, shuning uchun OpenBot uni avtomatik ixchamlashni toʻxtatdi. Qayta urinish uchun “Hozir ixchamlashtirish” bandini tanlang yoki yangi chat boshlang.",
  "error.backend.contextCompactionRetrying":
    "Provayder ushbu chatni ixchamlay olmadi va qayta urinmoqda. Ushbu chatdagi yangi xabarlar ixchamlash tugaguncha kutadi. Agar u tez orada tugamasa, OpenBot uni toʻxtatadi va xabarlaringizni yuboradi.",
  "error.backend.contextCompactionFailed":
    "Ushbu chatni ixchamlash bajarilmadi. Chat oʻzgarmadi. Kutayotgan xabarlar hozir agentga yuboriladi.",
  "error.backend.contextCompactionRefused":
    "{provider} ushbu chatni ixchamlashni rad etdi. Chat oʻzgarmadi. Kutayotgan xabarlar hozir agentga yuboriladi. Qayta urinish uchun “Hozir ixchamlashtirish” bandini tanlang yoki yangi chat boshlang.",
  "error.backend.contextCompactionRefusedStopped":
    "{provider} ushbu chatni ixchamlashni rad etdi. Ushbu chatni ixchamlash ketma-ket ikki marta bajarilmadi, shuning uchun OpenBot uni avtomatik ixchamlashni toʻxtatdi. Qayta urinish uchun “Hozir ixchamlashtirish” bandini tanlang yoki yangi chat boshlang.",
  "error.backend.contextCompactionCancelled":
    "Pi kengaytmasi ushbu ixchamlashni bekor qildi, shuning uchun chat oʻzgarmadi. Kengaytma chatni oʻzi kichraytirishi mumkin. OpenBot uni ixchamlashi uchun kengaytma sozlamalarini oʻzgartiring yoki uni oʻchiring.",
  "error.backend.contextCompactionTimedOut":
    "Ushbu chatni ixchamlash vaqti tugadi, shuning uchun OpenBot uni toʻxtatdi. Chat oʻzgarmadi. Kutayotgan xabarlar hozir agentga yuboriladi.",
  "error.backend.providerModelAtCapacity":
    "Model toʻliq band. Provayder bir necha daqiqadan soʻng qayta urinadi. Hozir davom etish uchun bosqichni toʻxtating va boshqa modelni tanlang.",
  "error.backend.providerModelRerouted":
    "OpenAI {fromModel} emas, {toModel} bilan javob berdi. Agent sozlamalaringiz oʻzgarmadi.",
  "error.backend.providerModelReroutedCyber":
    "OpenAI ushbu hisobni yuqori xavfli kiberfaoliyat ehtimoli boʻyicha belgilagani sababli {fromModel} emas, {toModel} bilan javob berdi. Tanlangan modeldan qayta foydalanish uchun hisobni OpenAI bilan tasdiqlang.",
  "error.backend.providerRetrying":
    "Provayder ushbu soʻrovni {attempts} marta bajara olmadi va qayta urinmoqda. Agar agent davom etmasa, bosqichni toʻxtating.",
  "error.backend.providerRetryingNetwork":
    "Provayder ushbu soʻrovni {attempts} marta bajara olmadi va qayta urinmoqda. Oxirgi safar provayderga ulanish uzildi. Agar agent davom etmasa, bosqichni toʻxtating.",
  "error.backend.providerRetryingTimeout":
    "Provayder ushbu soʻrovni {attempts} marta bajara olmadi va qayta urinmoqda. Oxirgi safar provayder oʻz vaqtida javob bermadi. Agar agent davom etmasa, bosqichni toʻxtating.",
  "error.backend.providerRetryingRateLimited":
    "Provayder ushbu soʻrovni {attempts} marta bajara olmadi va qayta urinmoqda. Provayder hozir soʻrovlarni cheklamoqda, shuning uchun bu bir necha daqiqa davom etishi mumkin. Hozir davom etish uchun bosqichni toʻxtating va boshqa modelni tanlang.",
  "error.backend.providerRetryingServerError":
    "Provayder ushbu soʻrovni {attempts} marta bajara olmadi va qayta urinmoqda. Oxirgi safar provayder serveri band edi yoki xatoga uchradi. Agar agent davom etmasa, bosqichni toʻxtating.",
  "error.backend.providerRetryingSignIn":
    "Provayder ushbu soʻrovni {attempts} marta bajara olmadi va qayta urinmoqda. Oxirgi safar provayder kirishni qabul qilmadi. Agar agent davom etmasa, bosqichni toʻxtating.",
  "error.backend.providerRetryingLargeContext":
    "Provayder ushbu soʻrovni {attempts} marta bajara olmadi va qayta urinmoqda. Ushbu chat model kontekst oynasining {percent}% qismidan foydalanmoqda. Agar agent davom etmasa, bosqichni toʻxtating: shunda OpenBot keyingi xabardan oldin chatni ixchamlaydi.",
  "error.backend.sharedDataUnavailable": "Ulashilgan maʼlumotlar mavjud emas.",
  "error.backend.sharedTableMissing": "Ushbu jadval endi mavjud emas.",
  "error.backend.shuttingDown": "OpenBot yopilmoqda.",
  "error.backend.channelUnconfirmedStart":
    "Kanalda tasdiqlanmagan topshiriq boshlanishi bor. Uni oʻchirishdan oldin natijasini tekshiring.",
  "error.backend.channelNotFound": "Kanal topilmadi.",
  "error.backend.channelIdNear":
    "{id} IDʼga ega kanal yoʻq. {name} kanalining IDʼsi {nearId} boʻlib, deyarli bir xil. Agar oʻsha kanalni nazarda tutgan boʻlsangiz, uning IDʼsi bilan qayta urinib koʻring.",
  "error.backend.channelMemberUnavailable": "Kanal aʼzosi mavjud emas.",
  "error.backend.channelInstructionsTooLong":
    "Koʻrsatmalarni 2000 belgigacha qisqartiring. Uzunroq koʻrsatmalar saqlanmaydi.",
  "error.backend.channelWaitBeforeNewConversation":
    "Yangi suhbat boshlashdan oldin ushbu kanaldagi ish toʻxtashini kuting.",
  "error.backend.channelWaitBeforeCompact": "Ixchamlashdan oldin ushbu kanaldagi ish toʻxtashini kuting.",
  "error.backend.channelWaitBeforeDeleteHistory": "Tarixini oʻchirishdan oldin ushbu kanaldagi ish toʻxtashini kuting.",
  "error.backend.channelCompactUnavailable":
    "Ushbu kanalning hech bir aʼzosi hozir kontekstini ixchamlay olmaydi. Avval aʼzo kanalda javob berishi va uning provayderi ixchamlashni qoʻllab-quvvatlashi kerak.",
  "error.backend.channelCompactNoSession":
    "Ushbu kanal aʼzolarida hali ixchamlash uchun suhbat yoʻq. Biror aʼzo kanalda javob bergandan soʻng uni ixchamlang.",
  "error.backend.channelCompactNotSupported":
    "Ushbu kanalning hech bir aʼzosi soʻrov boʻyicha ixchamlay olmaydi. Buni qoʻllab-quvvatlaydigan aʼzolar kontekst deyarli toʻlganda uni avtomatik ixchamlaydi.",
  "error.backend.channelCompactProviderUnavailable":
    "Kanal aʼzolarining provayderi hozir ishlamayapti. Provayderlarni yangilang, soʻng kanalni qayta ixchamlang.",
  "error.backend.channelCompactSessionUnavailable":
    "Aʼzolar ixchamlash uchun oʻz kanal suhbatini ocha olmadi. Kanalda xabar yuboring, soʻng uni qayta ixchamlang.",
  "error.backend.channelCompactStartFailed":
    "Kanal aʼzolarining provayderi ixchamlashni boshlamadi. Kanalni keyinroq qayta ixchamlang yoki yangi suhbat boshlang.",
  "error.backend.channelMemberCompactNotStarted":
    "Ushbu agent oʻz kanal suhbatini ixchamlay olmadi. Kanalning boshqa aʼzolari oʻzinikini ixchamladi. Kanalni keyinroq qayta ixchamlang.",
  "error.backend.channelArchived": "Xabar yuborish yoki vazifalarni oʻzgartirishdan oldin ushbu kanalni tiklang.",
  "error.backend.channelArchiveRunning": "Ushbu kanaldagi ishlayotgan vazifani toʻxtating, soʻng uni oʻchiring.",
  "error.backend.channelReferenceUnavailable": "Havola qilingan kanal xabari mavjud emas.",
  "error.backend.channelTaskNotFound": "Kanal vazifasi topilmadi.",
  "error.backend.channelTaskComplete": "Ushbu vazifa allaqachon yakunlangan.",
  "error.backend.channelTaskNotStopped": "Faqat toʻxtatilgan yoki bajarilmagan vazifani bekor qilish mumkin.",
  "error.backend.channelSelectAgent": "Agentni tanlang.",
  "error.backend.channelLeadRequired": "Mavjud kanal yetakchisini tanlang yoki ushbu vazifani biror aʼzoga tayinlang.",
  "error.backend.channelRoutingTooLong":
    "Ushbu soʻrov yoʻnaltirish kontekst chegarasidan oshdi. Aʼzoni tanlang yoki qisqaroq soʻrov yuboring.",
  "error.backend.channelTaskMemberRequired": "Ushbu vazifa uchun aʼzo tanlang.",
  "error.backend.channelPromptBlocked":
    "Vazifa boshlanishidan oldin Codex soʻrovni blokladi. Soʻrovni oʻzgartiring yoki vazifani qayta tayinlang.",
  "error.backend.channelTaskStopped": "Toʻxtatildi. Ushbu vazifani davom ettiring yoki qayta tayinlang.",
  "error.backend.channelSteerUnconfirmed":
    "Agent yangi xabaringizni olganini tasdiqlamadi. Uning oxirgi javobini tekshiring, soʻng vazifani davom ettiring yoki qayta tayinlang.",
  "error.backend.channelTaskUnconfirmed":
    "Oldingi bosqichda tasdiqlangan natija yoʻq. Davom ettirishdan oldin uning ishini tekshiring.",
  "error.backend.channelRoutingUnreadable":
    "Yetakchi ushbu xabarni yoʻnaltira olmadi. Uni biror aʼzoga qayta tayinlang.",
  "error.backend.channelRoutingFailed": "Yoʻnaltirish bajarilmadi. Aʼzoni tanlang yoki qayta urinib koʻring.",
  "error.backend.channelLeadTimedOut":
    "Kanal yetakchisi oʻz vaqtida javob bermadi. Aʼzoni tanlang yoki qayta urinib koʻring.",
  "error.backend.channelLeadFailed":
    "Kanal yetakchisi ushbu xabarni yoʻnaltira olmadi. Aʼzoni tanlang yoki qayta urinib koʻring.",
  "error.backend.channelLeadBusy":
    "Yetakchi modeli hozir band. Bir necha daqiqadan soʻng qayta urinib koʻring yoki aʼzoni tanlang.",
  "error.backend.channelLeadOffline": "Yetakchi modeli ulanishni yoʻqotdi. Qayta urinib koʻring yoki aʼzoni tanlang.",
  "error.backend.channelLeadSignIn": "Yetakchi provayderiga kirish muddati tugadi. Qayta kiring yoki aʼzoni tanlang.",
  "error.backend.channelLeadModelGone":
    "Yetakchi modeli mavjud emas. Yetakchi uchun boshqa model tanlang yoki aʼzoni tanlang.",
  "error.backend.channelLeadRefused":
    "Yetakchi modeli ushbu soʻrovni rad etdi. Aʼzoni tanlang yoki yetakchi uchun boshqa model tanlang.",
  "error.backend.channelLeadNotPermitted":
    "Yetakchi provayderi ushbu hisob uchun ruxsatni rad etdi. Hisobni tekshiring yoki aʼzoni tanlang.",
  "error.backend.channelLeadBilling":
    "Yetakchi hisobida kredit yoʻq yoki uning tarifi ushbu modelni oʻz ichiga olmaydi. Tarifni tekshiring yoki aʼzoni tanlang.",
  "error.backend.channelLeadUsageLimit":
    "Yetakchi modeli foydalanish chegarasiga yetdi. Aʼzoni tanlang yoki yetakchi uchun boshqa model tanlang.",
  "error.backend.channelLeadBlocked":
    "Yetakchi provayderi ushbu soʻrovni blokladi. Soʻrovni oʻzgartiring yoki aʼzoni tanlang.",
  "error.backend.channelLeadSafetyBlocked":
    "Yetakchi modeli xavfsizlik qoidalari tufayli ushbu soʻrovni blokladi. Ushbu kanaldagi oldingi xabarlar ham bunga sabab boʻlishi mumkin. Davom etish uchun ushbu vazifani aʼzoga qayta tayinlang. Yoki “Vazifani bekor qilish” bandini tanlang, Kanal sozlamalarida yangi suhbat boshlang va soʻrovni boshqa soʻzlar bilan qayta yuboring.",
  "error.backend.channelLeadNoAnswer": "Yetakchi modeli javob bermadi. Qayta urinib koʻring yoki aʼzoni tanlang.",
  "error.backend.channelLeadProviderError":
    "Yetakchi provayderida xatolik yuz berdi. Bir necha daqiqadan soʻng qayta urinib koʻring yoki aʼzoni tanlang.",
  "error.backend.channelLeadStopped":
    "Yetakchi modeli javob berishdan oldin toʻxtadi. Qayta urinib koʻring yoki aʼzoni tanlang.",
  "error.backend.channelRequestMemberRequired": "Ushbu soʻrov uchun aʼzo tanlang.",
  "error.backend.channelDeliveryNotCreated": "Kanal yetkazib berishi yaratilmadi.",
  "error.backend.channelAssignmentStopped": "Ushbu kanal topshirigʻi toʻxtatilgan yoki almashtirilgan.",
  "error.backend.channelAssigneeUnavailable": "Tayinlangan agent mavjud emas.",
  "error.backend.channelAssigneeRemoved": "Tayinlangan aʼzo olib tashlangan.",
  "error.backend.channelAssigneeReassign": "Tayinlangan aʼzo mavjud emas. Ushbu vazifani qayta tayinlang.",
  "error.backend.channelAssignmentChanged": "Ushbu kanal topshirigʻi oʻzgardi.",
  "error.backend.channelMemberRequired": "Ushbu kanalning mavjud aʼzosini tanlang.",
  "error.backend.memoryEssentialBudget":
    "Muhim xotiralar soʻrov chegarasidan oshdi. Biror yozuvni zarur boʻlganda qidirishga oʻtkazing, soʻng qayta urinib koʻring.",
  "error.backend.memorySelectionConflict": "Xotira oʻzgardi. Uni qayta yuklang va qayta urinib koʻring.",
  "error.backend.memorySelectionUserControlled":
    "Ushbu xotira tanlovini foydalanuvchi boshqaradi. Foydalanuvchi tanlovini saqlang.",
  "error.backend.memorySearchQuery": "256 belgigacha boʻlgan bir yoki bir nechta qidiruv soʻzini kiriting.",
  "error.backend.memoryOperationFailed": "Xotira amali bajarilmadi. Qayta urinib koʻring.",
  "error.backend.memoryGone": "Ushbu xotira endi mavjud emas.",
  "error.backend.routineGone": "Ushbu muntazam vazifa endi mavjud emas.",
  "error.backend.routineCheckScriptInvalid": "Tekshiruv skripti agentning scripts jildidagi fayl nomi boʻlishi kerak.",
  "error.backend.routineEndTimeInvalid": "Tugash vaqti toʻgʻri sana va vaqt boʻlishi kerak.",
  "error.backend.routineEndTimePassed": "Tugash vaqti kelajakda boʻlishi kerak.",
  "error.backend.routineRunGone": "Ushbu muntazam vazifa ishga tushirishi endi mavjud emas.",
  "error.backend.routineProviderFailures":
    "“{name}” ning oxirgi uchta rejalashtirilgan ishga tushirishida provayder soʻrovlari bajarilmadi. Jadval hali ham faol. Ishga tushirish tarixini va agent modelini tekshiring.",
  "error.backend.routineProviderFailuresSlowed":
    "“{name}” ning oxirgi uchta rejalashtirilgan ishga tushirishida provayder soʻrovlari bajarilmadi. Biror ishga tushirish muvaffaqiyatli boʻlguncha OpenBot uni kamroq ishga tushiradi. Ishga tushirish tarixini va agent modelini tekshiring.",
  "error.backend.routineRunFailedNoReason":
    "Ishga tushirish xato bilan toʻxtadi, lekin sababi kelmadi. Agent nima qilganini koʻrish uchun ishga tushirishni oching.",
  "error.backend.routineRunNotStarted":
    "OpenBot agent jildini ocha olmadi, shuning uchun ushbu ishga tushirish boshlanmadi.",
  "error.backend.scheduledRunFolderUnavailable":
    "OpenBot agent jildini ocha olmadi, shuning uchun ushbu ishga tushirish boshlanmadi. Jild qayta mavjud boʻlgach, muntazam vazifani oching va “Sinov ishga tushirish” bandini tanlang.",
  "error.backend.turnNotStarted": "Provayder ushbu bosqichni boshlamadi.",
  "error.backend.turnStartUnconfirmed":
    "{provider} ushbu xabarni boshlaganini oʻz vaqtida tasdiqlamadi. Ish ikki marta bajarilmasligi uchun OpenBot uni qayta yubormaydi. OpenBot agent boshlanishini 5 daqiqagacha kutadi.",
  "error.backend.turnStartAbandoned": "Agent ushbu xabarni 5 daqiqa ichida boshlamadi. Xabarni qayta yuboring.",
  "error.backend.routineResultConnectionOff":
    "Ushbu xabar ulanishi oʻchirilgan yoki oʻchirib tashlangan. Boshqa joyni tanlang.",
  "error.backend.routineResultNoDelivery": "Ushbu ishga tushirishda qayta yuborish uchun javob yoʻq.",
  "error.backend.channelMemoryLimit": "Bitta kanalda koʻpi bilan {limit} xotira boʻlishi mumkin.",
  "error.backend.channelRoutineLimit": "Bitta kanalda koʻpi bilan {limit} muntazam vazifa boʻlishi mumkin.",
  "error.backend.agentRoutineLimit": "Bitta agentda koʻpi bilan {limit} muntazam vazifa boʻlishi mumkin.",
  "error.backend.agentMemoryLimit": "Bitta agentda koʻpi bilan {limit} xotira boʻlishi mumkin.",
  "error.backend.agentMemoryLimitReached":
    "Sizda {limit} xotiradan {saved} tasi bor. Joy boʻshatish uchun memoryId orqali bitta xotirani ikki tegishli xotiraning birlashtirilgan matni bilan yangilang va boshqasini unuting, yoki endi toʻgʻri boʻlmagan xotirani unuting. Soʻng qayta urinib koʻring.",
  "error.backend.agentMemoryArchivesLeastUsed":
    "Sizda {limit} xotiradan {saved} tasi bor. Ushbu xotira saqlanganda eng kam ishlatilgan xotirangiz arxivga oʻtadi. search_memories arxivlangan xotiralarni ham topadi va ularni tiklaydi.",
  "error.backend.agentMemoryArchiveFull":
    "Ushbu agentda {limit} xotira bor va ularning hech biri arxivga oʻta olmaydi. Avval biror xotirani oʻchiring yoki arxivlang.",
  "error.backend.agentMemoryLimitExceeded":
    "Sizda {saved} xotira bor, chegara esa {limit}. Foydalanuvchi chegarani saqlangan xotiralar sonidan past qilib belgilagan. Joy boʻshatish uchun xotiralarni unutmang. Foydalanuvchiga ushbu xotira saqlanmaganini ayting.",
  "error.backend.channelHistoryArriving": "Ulashilgan xabar hali ham kelmoqda. U tugagach davom ettiring.",
  "error.backend.channelHistoryLeadRequired": "Ulashilgan tarixni tayyorlash uchun kanal yetakchisini tanlang.",
  "error.backend.channelHistoryInvalid": "Tarix xulosasi notoʻgʻri. Qayta urinish uchun davom ettiring.",
  "error.backend.channelContextTooLong":
    "Ushbu topshiriq ulashilgan kontekst chegarasidan oshdi. Qisqaroq soʻrov yuboring yoki uni qayta tayinlang.",
  "error.backend.draftAttachmentLimit": "Koʻpi bilan {limit} qoralama biriktirma saqlang.",
  "error.backend.recipientRequired": "Kamida bitta qabul qiluvchi talab qilinadi.",
  "error.backend.recipientLimit": "Bitta xabarda koʻpi bilan {limit} qabul qiluvchi boʻlishi mumkin.",
  "error.backend.attachmentDraftGone": "Biriktirilgan fayl endi mavjud emas. Uni olib tashlang va qayta biriktiring.",
  "error.backend.attachmentInQueueEdit": "Biriktirma navbat tahririga tegishli.",
  "error.backend.messageEmpty": "Xabar boʻsh boʻlishi mumkin emas.",
  "error.backend.attachLimit": "Koʻpi bilan {limit} fayl biriktiring.",
  "error.backend.queuedMessageNotFound": "Navbatdagi xabar topilmadi.",
  "error.backend.cancelQueuedOnly": "Faqat navbatdagi xabarlarni bekor qilish mumkin.",
  "error.backend.messageBeingEdited": "Ushbu xabar tahrirlanmoqda. Avval tahrirni saqlang yoki bekor qiling.",
  "error.backend.queuedMessageUnavailable": "Ushbu navbatdagi xabar endi mavjud emas.",
  "error.backend.editedOnOtherDevice": "Ushbu xabar boshqa qurilmada tahrirlanmoqda.",
  "error.backend.editUnavailable": "Ushbu tahrir endi mavjud emas.",
  "error.backend.attachmentInOtherEdit": "Biriktirma boshqa tahrirga tegishli.",
  "error.backend.messageBeingSaved": "Ushbu xabar saqlanmoqda. Tugagach qayta urinib koʻring.",
  "error.backend.editQueuedOnly": "Faqat navbatdagi xabarlarni tahrirlash mumkin.",
  "error.backend.attachmentNotInMessage": "Biriktirma navbatdagi xabarga tegishli emas.",
  "error.backend.queueOrderStale": "Navbat tartibi eskirgan. Navbatni yangilang va qayta urinib koʻring.",
  "error.backend.fileGone": "Fayl mavjud emas yoki allaqachon oʻchirilgan.",
  "error.backend.managedAttachmentChanged": "Boshqariladigan biriktirma yoʻqolgan yoki oʻzgargan: {name}",
  "error.backend.mailboxStateCorrupt":
    "Pochta qutisi holati shikastlangan yoki OpenBotʼning yangiroq versiyasidan olingan; ustiga yozish rad etildi.",
  "error.backend.recipientDeleting": "Qabul qiluvchi oʻchirilmoqda. Oʻchirish tugagach qayta urinib koʻring.",
  "error.backend.recipientHidden": "Ushbu agent yashirilgan. Xabar yuborish uchun uni tiklang.",
  "error.backend.agentIdUnknown":
    "{id} IDʼga ega agent yoʻq. IDʼlarni openbot.list_agents orqali oling, soʻng qayta urinib koʻring.",
  "error.backend.agentIdNear":
    "{id} IDʼga ega agent yoʻq. {name} agentining IDʼsi {nearId} boʻlib, deyarli bir xil. Agar oʻsha agentni nazarda tutgan boʻlsangiz, uning IDʼsi bilan qayta urinib koʻring.",
  "error.backend.replyReferenceUnknown":
    "replyToMessageId {id} hech qaysi xabarga mos kelmaydi. Javob berayotgan xabaringizning Message ID qiymatidan foydalaning yoki replyToMessageIdʼni qoldirib keting.",
  "error.backend.replyReferenceRequests": "Ushbu bosqichda ushbu qabul qiluvchilardan kelgan xabarlar: {ids}.",
  "error.backend.attachBetween": "1 dan {limit} gacha fayl biriktiring.",
  "error.backend.attachmentNotFile": "Biriktirma fayl emas: {path}",
  "error.backend.generatedImageTooLarge": "Yaratilgan rasm 100 MB chegarasidan oshdi.",
  "error.backend.generatedVideoTooLarge": "Yaratilgan video 100 MB chegarasidan oshdi.",
  "error.backend.videoGenerationFailed": "Video yaratish bajarilmadi.",
  "error.backend.videoGenerationNoVideo": "Video yaratish video qaytarmadi.",
  "error.backend.videoGenerationInterrupted": "Video yaratish uzildi.",
  "error.backend.imageGenerationNoReason": "Provayder rasm yaratmadi va sababini koʻrsatmadi. Qayta urinib koʻring.",
  "error.backend.imageGenerationNoImage": "Rasm yaratish rasm qaytarmadi.",
  "error.backend.imageGenerationInterrupted": "Rasm yaratish uzildi.",
  "error.backend.grokVideoNoQuota":
    "Grok hisobingiz video yarata olmaydi. Buning oʻrniga videoni kreditlar bilan yarating.",
  "error.backend.attachmentNotRegularFile": "Faqat oddiy fayllarni biriktirish mumkin: {name}",
  "error.backend.attachmentCopyFailed": "OpenBot {name} faylini nusxalay olmadi.",
  "error.backend.routineNameRequired": "Muntazam vazifa nomi talab qilinadi.",
  "error.backend.routineNameTooLong": "Muntazam vazifa nomi juda uzun.",
  "error.backend.routineInstructionRequired": "Muntazam vazifa koʻrsatmasi talab qilinadi.",
  "error.backend.routineInstructionTooLong": "Muntazam vazifa koʻrsatmasi juda uzun.",
  "error.backend.routineScheduleInvalid": "Muntazam vazifa jadvali notoʻgʻri.",
  "error.backend.routineIntervalTooShort":
    "Muntazam vazifa oraliqlari kamida {minutes} daqiqa boʻlishi kerak. {minutes} daqiqa yoki koʻproq, yoxud kunlik, haftalik yoki cron jadvalidan foydalaning.",
  "error.backend.routineIntervalTooShortFixed":
    "Muntazam vazifa oraliqlari kamida {minutes} daqiqa boʻlishi kerak. {minutes} daqiqa yoki koʻproq, yoxud aniq vaqtdan foydalaning.",
  "error.backend.routineCronTooOften": "Maxsus jadvallar har {minutes} daqiqadan tezroq ishga tushmasligi kerak.",
  "error.backend.routineAnchorInvalid": "Muntazam vazifa oraligʻi tayanch nuqtasi notoʻgʻri.",
  "error.backend.routineNoOccurrence": "Jadvalda keyingi besh yil ichida birorta ishga tushirish yoʻq.",
  "error.backend.routineOncePassed":
    "Ushbu bir martalik muntazam vazifa vaqti oʻtib ketgan. Keyinroq sana yoki vaqtni tanlang.",
  "error.backend.routineTimezoneInvalid": "Muntazam vazifa vaqt mintaqasi notoʻgʻri.",
  "error.backend.routineCronFields": "Maxsus jadvallarda beshta cron maydoni boʻlishi kerak.",
  "error.backend.routineCronValueInvalid": "Cron {field} qiymati notoʻgʻri.",
  "error.backend.routineCronFieldEmpty": "Cron {field} maydoni boʻsh.",
  "error.backend.routineDeletionBusy": "Ushbu agent uchun boshqa muntazam vazifani oʻchirish allaqachon jarayonda.",
  "error.backend.routineWaitForAgent": "Muntazam vazifani ishga tushirishdan oldin agent amali tugashini kuting.",
  "error.backend.routineRunStarting":
    "Ushbu muntazam vazifa ishga tushirishi hali boshlanmoqda. Uning bosqichi boshlangach qayta urinib koʻring.",
  "error.backend.routineRunNoSession":
    "Provayder seansi mavjud emasligi sababli OpenBot faol muntazam vazifa ishga tushirishini toʻxtata olmadi.",
  "error.backend.interruptSelf": "Agent oʻzini oʻzi toʻxtata olmaydi.",
  "error.backend.interruptOtherWork":
    "Ushbu agent sizning xabaringiz boshlamagan vazifa ustida ishlamoqda. Uni faqat foydalanuvchi yoki oʻsha vazifa yuboruvchisi toʻxtata oladi.",
  "error.backend.interruptSharedWork":
    "Ushbu agent bosqichi sizning xabaringiz bilan birga foydalanuvchi yoki boshqa agent xabari ustida ham ishlamoqda. Uni faqat foydalanuvchi oʻsha agent chatidagi “Agentni toʻxtatish” orqali toʻxtata oladi.",
  "error.backend.interruptStarting":
    "Ushbu agent hali bosqichni boshlamoqda. Bosqich boshlangach qayta urinib koʻring.",
  "error.backend.interruptStartingCancelled":
    "Navbatdagi soʻrovlaringiz bekor qilindi. Bosqich hali boshlanmoqda. Uni toʻxtatish uchun boshlangach qayta urinib koʻring.",
  "error.backend.interruptNoSession": "Provayder seansi mavjud emasligi sababli OpenBot ushbu agentni toʻxtata olmadi.",
  "error.backend.memoryTextRequired": "Xotira matni talab qilinadi.",
  "error.backend.memoryTextTooLong": "Xotira matni juda uzun.",
  "error.backend.mcpServerGone": "Ushbu MCP serveri endi mavjud emas.",
  "error.backend.routineFlowLinkGone": "Ushbu ulanish endi mavjud emas.",
  "error.backend.routineFlowSameAgent": "Agent ishni oʻziga topshira olmaydi.",
  "error.backend.routineFlowIntoOwner":
    "Muntazam vazifa oʻz agenti bilan boshlanadi, shuning uchun u boshqa agentdan ish qabul qila olmaydi.",
  "error.backend.routineFlowNotOnPath":
    "Ushbu agent hali muntazam vazifa tarkibida emas. Avval uni muntazam vazifaga ulang.",
  "error.backend.routineFlowDuplicate": "Ushbu agentlar ushbu muntazam vazifada allaqachon ulangan.",
  "error.backend.routineFlowCycle": "Ushbu ulanish halqa hosil qiladi.",
  "error.backend.routineFlowLinkLimit": "Bitta muntazam vazifada koʻpi bilan {limit} ulanish boʻlishi mumkin.",
  "error.backend.agentWaitLimit":
    "Ushbu agentda allaqachon {count} ochiq kutish bor. Yangisini ochishdan oldin openbot.close_wait bilan kutishni yoping.",
  "error.backend.agentWaitGone": "Ushbu kutish ochiq emas. Agent uni yopgan yoki kimdir bekor qilgan.",
  "error.backend.agentWaitOtherAgent":
    "Ushbu kutish ochiq, lekin boshqa agentga tegishli. Uni yopish uchun openbot.close_waitʼni agentId {agentId} bilan qayta chaqiring.",
  "error.backend.agentWaitUnknown":
    "Ushbu IDʼga ega ochiq kutish yoʻq. Kutish allaqachon yopilgan yoki ID notoʻgʻri. Natijada ochiq kutishlar roʻyxati keltirilgan.",
  "error.backend.agentWaitNoRequest": "Kutishni davom ettirish uchun xabar kerak. Ushbu bosqichda xabar yoʻq.",
  "error.backend.agentWaitOwnChatOnly":
    "Kutishni oʻz chatingizda yoki yon tarmoqda oching. Kanal yoki xabarlashuv suhbati kuta olmaydi.",
  "error.backend.agentWaitNoteRequired": "Kutish nima uchun ekanligini aytadigan qisqa izoh bering.",
  "error.backend.agentWaitUnknownFields":
    "{fields}: openbot.await_event maydoni emas. Faqat note va zarur boʻlsa routineId bering. OpenBot waitId yaratadi va natijada qaytaradi.",
  "error.backend.agentWaitRoutineGone": "Ushbu agentda ushbu IDʼga ega muntazam vazifa yoʻq.",
  "error.backend.agentWaitNoRoutine":
    "Kutishni faqat muntazam vazifalaringizdan birining ishga tushirishi uygʻotadi, sizda esa muntazam vazifa yoʻq. openbot.create_routine bilan yarating, soʻng kutishni oching.",
  "error.backend.markUnreadRemoteUnsupported":
    "Xabarni oʻqilmagan deb belgilash faqat ushbu kompyuterdagi agentlar uchun mavjud.",
  "error.backend.messageDeleteUnsupported": "Ushbu server xabarlarni oʻchirishni qoʻllab-quvvatlamaydi.",
  "error.backend.messageDeleteNotFound": "Ushbu xabar chatda yoʻq.",
  "error.backend.messageDeleteBusy": "Ushbu xabar ishlayotgan bosqichning bir qismi. Bosqich tugagach uni oʻchiring.",
  "error.backend.messageDeleteForbidden": "Siz faqat oʻzingiz yuborgan xabarlarni oʻchirishingiz mumkin.",
  "error.backend.messagePinNotFound": "Mahkamlanadigan xabar ushbu chatda yoʻq.",
  "error.backend.messagePinLimit":
    "Ushbu chatda 50 mahkamlangan xabar bor. Yangisini mahkamlashdan oldin bittasini chiqarib tashlang.",
  "error.backend.routineFlowHandoffFailed": "Muntazam vazifa ishni ushbu agentga topshira olmadi.",
  "error.backend.routineFlowNoReport":
    "Bundan oldingi agent hisobotsiz tugadi, shuning uchun ushbu agent ishga tushmadi.",
  "error.backend.routineFlowEarlierAgentEnded":
    "Bundan oldingi agent ishini tugatmadi, shuning uchun ushbu agent ishga tushmadi.",
  "error.backend.mcpServerLimit": "OpenBot koʻpi bilan {limit} MCP serverini saqlaydi.",
  "error.backend.mcpServerNameTaken": "{name} nomli MCP serveri allaqachon mavjud.",
  "error.backend.mcpServerInvalid": "OpenBot ushbu MCP serveri konfiguratsiyasini saqlay olmadi.",
  "error.backend.mcpHeaderNameInvalid":
    "Sarlavha nomlarida boʻsh joy yoki : ( ) / kabi belgilar boʻlmasligi kerak. Authorization kabi nomdan foydalaning va kalit yoki tokenni Qiymat maydoniga kiriting.",
  "error.backend.mcpServerNoAnswer": "Server {seconds} soniya ichida javob bermadi.",
  "error.backend.mcpServerNoAnswerWithOutput": "Server {seconds} soniya ichida javob bermadi. U yozdi: {detail}",
  "error.backend.mcpSignInNotAccepted": "Server ushbu kirishni qabul qilmadi.",
  "error.backend.mcpSignInGrantRefused":
    "Server kirishni qabul qilmadi. Qayta kiring. Agar muammo davom etsa, hisobingiz ushbu ilova bilan bir xil sayt yoki mintaqada ekanligiga ishonch hosil qiling.",
  "error.backend.mcpSignInAccountRefused":
    "Server siz kirgan hisobni rad etdi. Ushbu hisob xizmatdan foydalana olishini tekshiring. Boshqa hisobdan foydalanish uchun chiqing, soʻng qayta kiring.",
  "error.backend.mcpSignInUnsavedAccountRefused":
    "Server ushbu hisobni rad etdi. Hisobda ruxsat borligini tekshiring yoki brauzeringizda hisobni almashtirib qayta urinib koʻring.",
  "error.backend.mcpSignInClientRefused":
    "Kirish serveri kirishni yakunlashda OpenBotʼni qabul qilmadi. Qayta kiring: OpenBot serverda qayta roʻyxatdan oʻtadi.",
  "error.backend.googleSignInNeedsAccount":
    "Avval OpenBot hisobingizga kiring. Google kirishini yakunlash uchun OpenBotʼga u kerak.",
  "error.backend.googleSignInUnavailable": "OpenBot Google kirishini yakunlay olmadi. Keyinroq qayta urinib koʻring.",
  "error.backend.googleSignInHostRemoved":
    "Ushbu OpenBot hisobingizdan oʻchirilgan, shuning uchun Google kirishini yakunlay olmaydi. Davom etish uchun uni qayta ulang.",
  "error.backend.googleSignInOtherAccount":
    "Ushbu OpenBot boshqa OpenBot hisobiga tegishli. Google ilovalarini ulash uchun oʻsha hisob bilan kiring.",
  "error.backend.googleSignInServerDeleted":
    "Ushbu kompyuterdagi mahalliy server oʻchirilgan, shuning uchun Google kirishini yakunlay olmaydi. Davom etish uchun serverni tiklang.",
  "error.backend.googleMcpDailyLimit":
    "{service} ushbu Google hisobi uchun bugungi OpenBot chegarasiga yetdi. U ertaga qayta ishlaydi.",
  "error.backend.googleMcpLimited": "Google hozircha {service} foydalanishini chekladi. Keyinroq qayta urinib koʻring.",
  "error.backend.googleAppsLimitReached":
    "{service} toʻxtadi: ushbu server Google ilovalari uchun oylik kredit chegarasini ishlatib boʻldi. Ega yoki admin chegarani Server sozlamalari > Google ilovalari boʻlimida oʻzgartirishi mumkin.",
  "error.backend.googleAppsNoCredits":
    "{service} toʻxtadi: ushbu serverda qoʻshimcha Google ilovalari chaqiruvlari uchun yetarli kreditlar yoʻq. Ega yoki admin Server sozlamalari > Google ilovalari boʻlimida kreditlar sotib olishi mumkin.",
  "error.backend.googleAppsBuyOnComputer":
    "{service} toʻxtadi: ushbu server shu oydagi bepul Google ilovalari chaqiruvlarini ishlatib boʻldi va qoʻshimchalari uchun yetarli kreditlarga ega emas. Yangi bepul chaqiruvlar keyingi oyda boshlanadi. Kompyuterda ega yoki admin Server sozlamalari > Google ilovalari boʻlimida kreditlar sotib olishi mumkin.",
  "error.backend.googleAppsCreditsUnavailable":
    "OpenBot hozir {service} chaqiruvlari uchun kreditlar ololmaydi. Keyinroq qayta urinib koʻring.",
  "error.backend.googleAppsMonthlyLimit":
    "Ushbu serverda shu oyda pulli Google ilovalari chaqiruvlari qolmadi. Kreditlar qoʻshing va qayta urinib koʻring.",
  "error.backend.googleCalendarWithheld":
    "Google ushbu soʻrovni rad etdi: Google maʼlumotlarni himoyalash qoidasi undagi bir yoki bir nechta taqvim yoxud tadbirlarni himoyalaydi. OpenBot bu qoidani oʻzgartira olmaydi. Tadbirlarni oʻqish uchun faqat asosiy taqvim yoki qisqaroq vaqt oraligʻi bilan qayta urinib koʻring.",
  "error.backend.mcpSignInAppRefused":
    "Kirish serveri ushbu serverning kirish ilovasini qabul qilmadi. Kirish ilovasining mijoz IDʼsi va mijoz sirini tekshiring, soʻng qayta kiring.",
  "error.backend.mcpSignInAppSecretMissing":
    "Kirish serveriga mijoz siri kerak. Ushbu serverning kirish ilovasida mijoz sirini kiriting, soʻng qayta kiring.",
  "error.backend.mcpCommandNotFound": "Buyruq topilmadi: {command}",
  "error.backend.mcpPaperDesktopMissing":
    "OpenBot Paperʼni topa olmadi. OpenBot ishlayotgan kompyuterda Paper Desktopʼni oʻrnating. Paper Desktopʼni ishga tushiring, fayl oching va qayta ulang. Yoki Paper Desktopʼsiz ishlaydigan Paper Cloud ilovasini ulang.",
  "error.backend.mcpProviderLimit":
    "Ushbu agent faqat cheklangan sondagi MCP serverlaridan foydalana oladi. Ushbu serverdan foydalanish uchun agentga kerak boʻlmagan MCP serverini oʻchiring.",
  "error.backend.mcpWorkingDirectoryConfined":
    "“Faqat ish maydoni” agenti ishchi jildda MCP serverini ishga tushira olmaydi. Serverning ishchi jildini tozalang yoki agent sozlamalarida “Toʻliq kirish” ni tanlang.",
  "error.backend.mcpRegistrationRefused":
    "Kirish serveri hali OpenBotʼni ilova sifatida qabul qilmaydi. Sabab hisobingizda emas. Boshqa ulanish usulidan, masalan mahalliy MCP serveridan foydalaning.",
  "error.backend.mcpRegistrationUnavailable":
    "Kirish serveri OpenBotʼni ilova sifatida roʻyxatdan oʻtkaza olmaydi. Sabab hisobingizda emas. Ulash uchun ushbu serverni Marketplace, Ilovalar boʻlimida saqlang, soʻng unga kirish ilovasini qoʻshing.",
  "error.backend.mcpSignInAppNeeded":
    "Kirish serveri OpenBotʼni ilova sifatida roʻyxatdan oʻtkaza olmaydi. Sabab hisobingizda emas. Ulash uchun ushbu serverni Marketplace, Ilovalar boʻlimida oching, “Ulanishni tekshirish” tugmasini bosing, soʻng kirish ilovasini qoʻshing.",
  "error.backend.mcpSignInAbandonedGeneric": "Kirish toʻxtatildi.",
  "error.backend.mcpSignInForgotten": "MCP kirishi ishlayotgan paytda bekor boʻldi.",
  "error.backend.mcpSignInAbandoned": "MCP kirishi toʻxtatildi.",
  "error.backend.mcpSignInNoBrowser": "Ushbu MCP kirishi brauzerni ocha olmaydi.",
  "error.backend.mcpSignInNotWebPage": "Kirish manzili veb-sahifa emas.",
  "error.backend.mcpSignInRequired":
    "Ushbu server sizdan kirishingizni soʻraydi. Brauzeringizda davom etish uchun Kirish bandini tanlang.",
  "error.backend.mcpSignInOnHost": "Ushbu server kirishni soʻraydi. Xost kompyuteridagi OpenBotʼda unga kiring.",
  "error.backend.mcpSignInRenewalUnreached":
    "Kirish xizmati javob bermagani sababli OpenBot ushbu serverga kirishni hozir yangilay olmadi. Siz hali ham kirgansiz. Bir necha daqiqadan soʻng qayta urinib koʻring.",
  "error.backend.mcpSignInNeedsHttps":
    "Ushbu server kirishni soʻraydi, OpenBot esa faqat https orqali kiradi. URL manzilini {url} ga oʻzgartiring.",
  "error.backend.mcpSignInOtherAddress":
    "Ushbu server faqat {url} manzilida kirishni qabul qiladi. URL manzilini shu manzilga oʻzgartiring va qayta kiring.",
  "error.backend.mcpSignInCancelled": "Kirish bekor qilindi.",
  "error.backend.mcpSignInTimedOut": "Brauzerda kirish yakunlanmadi.",
  "error.backend.mcpSignInReturnTaken":
    "Ushbu kompyuterdagi boshqa dastur kirish sahifasidan qaytish yoʻlini toʻsmoqda. OpenBotʼning boshqa nusxalarini yoping, OpenBotʼni qayta ishga tushiring va qayta kiring. Shuningdek, OpenBot telefon ilovasi yoki openbot.run/app orqali ham kirishingiz mumkin.",
  "error.backend.mcpSignInRefused": "Kirish sahifasi ruxsatni rad etdi. Qayta kiring.",
  "error.backend.mcpSignInResponseTimedOut": "Kirish javobi oʻz vaqtida kelmadi.",
  "error.backend.mcpSignInMetadataUnreadable":
    "OpenBot ushbu serverning kirish maʼlumotlarini oʻqiy olmadi. Server manzilini tekshiring va qayta urinib koʻring.",
  "error.backend.mcpSignInAnswerUnreadable":
    "Kirish serveri OpenBot oʻqiy olmaydigan javob yubordi. Agar xizmat sizga API kaliti yoki token bersa, uni ushbu server sozlamalariga qoʻshing va ulanishni qayta tekshiring.",
  "error.backend.mcpSignInMetadataInvalid":
    "Ushbu server OpenBot foydalana olmaydigan kirish maʼlumotlarini yubordi. Server oʻz manzilini bilmasligi mumkin: serverni ishga tushiradigan ilovada uning URL manzilini belgilang, soʻng qayta kiring. Yoki xizmat sizga API kaliti yoxud token bersa, uni Sarlavhalar ostiga qoʻshing va ulanishni qayta tekshiring.",
  "error.backend.mcpServerExited":
    "Server javob berishdan oldin toʻxtadi. Xatosini koʻrish uchun buyruqni terminalda ishga tushiring.",
  "error.backend.mcpServerExitedWithOutput": "Server javob berishdan oldin toʻxtadi. U yozdi: {detail}",
  "error.backend.mcpServerExitedWithCode":
    "Server javob berishdan oldin {code} chiqish kodi bilan toʻxtadi. U yozdi: {detail}",
  "error.backend.mcpServerExitedSilentlyWithCode":
    "Server javob berishdan oldin {code} chiqish kodi bilan toʻxtadi va xato matnini yozmadi. OpenBot uni terminalga qaraganda kamroq muhit oʻzgaruvchilari bilan va terminal jildidan tashqarida ishga tushiradi. Agar unga API kaliti kabi oʻzgaruvchi kerak boʻlsa, oʻzgaruvchi nomini Muhit oʻzgaruvchilarini uzatish ostiga qoʻshing: shunda server qiymatni OpenBot ishlayotgan kompyuterdan oladi. Agar u jilddan fayllarni oʻqisa, Ishchi jild sifatida oʻsha jildni belgilang: shunda bu serverni faqat Claude va Codex agentlari oladi.",
  "error.backend.mcpServerDownloadFailed":
    "Yuklab olish bajarilmagani sababli server ishga tushmadi. Internet ulanishini tekshiring, soʻng qayta urinib koʻring.",
  "error.backend.mcpServerDownloadUnfinished":
    "Yuklab olish {seconds} soniya ichida tugamagani sababli server ishga tushmadi. Hali hech qanday kalit tekshirilmadi. Qayta urinib koʻring: allaqachon yuklab olingan qismlar saqlab qolinadi.",
  "error.backend.mcpServerCaFileUnusable":
    "{path} sertifikat fayli yoʻqligi yoki yaroqsizligi sababli server ishga tushmadi. OpenBot ishlayotgan kompyuterning uy jildidagi .npmrc yoki .bunfig.toml faylida cafile qatorini tuzating yoki olib tashlang, soʻng qayta urinib koʻring.",
  "error.backend.mcpServerFailedToStart": "Server ishga tushmadi: {reason}",
  "error.backend.mcpServerProgramMissing":
    "OpenBot ishlayotgan kompyuterda uning dasturi oʻrnatilmagani sababli OpenBot {name} MCP serverini ishga tushira olmadi. Oʻsha kompyuterga {name}ʼni taʼminlaydigan ilovani oʻrnating yoki Marketplace, Ilovalar boʻlimida {name}ʼni oʻchiring.",
  "error.backend.mcpServerToolNameUnsupported":
    "{provider} {tool} vosita nomini qabul qilmagani sababli {name} MCP serveridan foydalana olmaydi. Boshqa provayderlar hali ham {name}ʼdan foydalana oladi.",
  "error.backend.mcpServerToolSchemaUnsupported":
    "{provider} {name} MCP serveridan foydalana olmaydi, chunki uning {tool} vositasi {provider} qoʻllab-quvvatlamaydigan kirish formatiga ega. {provider} agentlari {name}ʼsiz ishlaydi. Boshqa provayderlardagi agentlar undan foydalanishda davom etishi mumkin.",
  "error.backend.mcpServerToolsLeftOut":
    "{provider} {name} MCP serverining quyidagi vositalarini qabul qilmaydi: {tools}. Uning boshqa vositalari ishlaydi. Boshqa provayderlardagi agentlar ularning barchasidan foydalana oladi.",
  "error.backend.mcpServerToolCheckPending":
    "{name} oʻz vositalar roʻyxatini vaqtida yubormagani sababli {provider} agentlari ushbu chatda {name} MCP serveridan foydalanmaydi. OpenBot uning vositalarini tekshirgach, keyingi chat {name}ʼdan foydalana oladi.",
  "error.backend.mcpServerStartAbandoned":
    "Server ishga tushishidan oldin {provider} kutishni toʻxtatdi, shuning uchun uning agentlari ushbu server vositalarini olmaydi.",
  "error.backend.mcpServerStoppedDuringCall": "MCP serveri ushbu chaqiruvga javob berishdan oldin toʻxtadi.",
  "error.backend.mcpToolSchemaRefused":
    "Uning {tool} vositasi ushbu provayder oʻqiy olmaydigan kirish formatiga ega. Boshqa provayderlardagi agentlar serverni olishda davom etadi.",
  "error.backend.mcpServerToolFormatRefusedByModel":
    "OpenCode agentining modeli {name} serveridagi {tool} vositasining kirish formatini oʻqiy olmaydi, shuning uchun agent ushbu chatda {name}ʼsiz ishlaydi. {name}ʼdan foydalanish uchun boshqa model tanlang va yangi chat boshlang.",
  "error.backend.mcpServerSignInForProvider":
    "Server kirishni soʻragani sababli {provider} {name} MCP serveridan foydalana olmadi. Marketplace, Ilovalar boʻlimida {name}ʼni oching va Kirish bandini tanlang.",
  "error.backend.mcpServerKeyForProvider":
    "Server kalit soʻragani sababli {provider} {name} MCP serveridan foydalana olmadi. Marketplace, Ilovalar boʻlimida {name}ʼni oching, Tahrirlash bandini tanlang va Sarlavhalar ostiga toʻgʻri kalitni kiriting.",
  "error.backend.mcpServerFailedForProvider":
    "{provider} {name} MCP serverini ishga tushira olmadi. Sababini koʻrish uchun Marketplace, Ilovalar boʻlimida {name}ʼni oching va “Ulanishni tekshirish” bandini tanlang.",
  "error.backend.mcpServerFailedInProvider":
    "{provider} {name} MCP serverini ishga tushira olmadi. Uning vositalari {provider} uchun mavjud emas. {provider} serverni oʻzi ishga tushiradi, shuning uchun OpenBotʼdagi ulanish testi oʻtishi mumkin. Qayta urinish uchun yangi chat boshlang.",
  "error.backend.mcpServerRateLimitedInProvider":
    "Server juda koʻp soʻrov olgani sababli {provider} {name} MCP serverini ishga tushira olmadi. Bir necha daqiqa kuting, soʻng qayta urinish uchun yangi chat boshlang.",
  "error.backend.mcpServerTimedOutInProvider":
    "Server oʻz vaqtida javob bermagani sababli {provider} {name} MCP serverini ishga tushira olmadi. Qayta urinish uchun yangi chat boshlang.",
  "error.backend.mcpServerUnavailableInProvider":
    "Server hozir mavjud emasligi sababli {provider} {name} MCP serverini ishga tushira olmadi. Bir necha daqiqa kuting, soʻng qayta urinish uchun yangi chat boshlang.",
  "error.backend.mcpServerUnreachableInProvider":
    "{provider} {name} MCP serveriga ulana olmadi. Marketplace, Ilovalar boʻlimida {name}ʼni oching va uning manzili toʻgʻriligini hamda server ishlayotganini tekshiring. Soʻng qayta urinish uchun yangi chat boshlang.",
  "error.backend.mcpServerNoToolListInProvider":
    "{provider} {name} MCP serveriga ulandi, lekin foydalanishi mumkin boʻlgan vositalar roʻyxatini olmadi. Serverni ishga tushiradigan ilova ochiq, tayyor va yangilanganligini tekshiring. Bir daqiqa kuting, soʻng yangi xabar yuboring.",
  "error.backend.mcpServerAccessRefusedInProvider":
    "Server ruxsat bermagani sababli {provider} {name} MCP serverini ishga tushira olmadi. Uni Marketplace, Ilovalar boʻlimida oching va qayta kiring yoki kalitini tekshiring. Hisobingiz bu serverdan foydalana olmasligi mumkin.",
  "error.backend.mcpServerSignInNotRenewedInProvider":
    "OpenBot kirishni yangilay olmagani sababli {provider} {name} MCP serverini ishga tushira olmadi. Bu ogohlantirish yana chiqsa, serverni Marketplace, Ilovalar boʻlimida oching, Chiqish bandini tanlang va qayta kiring.",
  "error.backend.mcpServerAddressUnusableInProvider":
    "Manzil yaroqli javob bermagani sababli {provider} {name} MCP serverini ishga tushira olmadi. Serverni Marketplace, Ilovalar boʻlimida oching va manzilini tekshiring.",
  "error.backend.mcpServerNotStartedInProvider":
    "{provider} {name} MCP serverini ishga tushira olmadi, shuning uchun uning vositalari mavjud emas. {provider} keyingi xabarlardan birida qayta urinadi. Bu ogohlantirish yana chiqsa, undan boshqa provayderdagi agent foydalana olar.",
  "error.backend.mcpServerLastStartFailed":
    "Sinov muvaffaqiyatli oʻtdi, lekin {provider} tomonidan oxirgi ishga tushirish amalga oshmadi. Qayta urinish uchun yangi xabar yuboring. Sababi: {reason}",
  "error.backend.mcpServerAnswerRefusedByProvider":
    "{provider} server javobini qabul qilmagani sababli {name} MCP serveridan foydalana olmaydi. Yangi chat yordam bermaydi. Boshqa provayderlardagi agentlar undan foydalana olishi mumkin.",
  "error.backend.mcpServerAnswerRefusedAtLastStart":
    "{provider} oxirgi marta {name} MCP serverini ishga tushirganda server javobini qabul qilmadi. Boshqa provayderlardagi agentlar undan foydalana olishi mumkin.",
  "error.backend.mcpServerToolRefusedByProvider":
    "{provider} {tool} vositasi formatini qabul qilmagani sababli {name} MCP serveridan foydalana olmaydi. Yangi chat yordam bermaydi. Boshqa provayderlardagi agentlar undan foydalana olishi mumkin.",
  "error.backend.mcpServerProgramNotFoundForProvider":
    "OpenBot uning dasturini topa olmagani sababli {provider} {name} MCP serverini ishga tushira olmadi. Qayta urinish uchun yangi chat boshlang. Agar hali ham ishga tushmasa, Marketplace, Ilovalar boʻlimida {name}ʼni oching, Tahrirlash bandini tanlang va uning buyrugʻini tekshiring.",
  "error.backend.mcpServerNameConflictForProvider":
    "{provider} {name} MCP serveridan foydalana olmaydi, chunki {provider} uchun boshqa MCP serveri xuddi shu nomga ega. Marketplace, Ilovalar boʻlimida {name}ʼni oching, Tahrirlash bandini tanlang va unga boshqa nom bering.",
  "error.backend.mcpServerWorkingDirectoryForProvider":
    "{provider} {name} MCP serverini ishga tushira olmaydi, chunki {provider} ishchi jildda serverni ishga tushira olmaydi. Boshqa provayderlardagi agentlar hali ham {name}ʼdan foydalana oladi.",
  "error.backend.mcpServerWorkingDirectoryConfinedForProvider":
    "“Faqat ish maydoni” agenti ishchi jildda MCP serverini ishga tushira olmagani sababli {provider} {name} MCP serverini ishga tushira olmadi. {name} ning ishchi jildini tozalang yoki agent sozlamalarida “Toʻliq kirish” ni tanlang.",
  "error.backend.mcpServerOverLimitForProvider":
    "{provider} agentlari faqat cheklangan sondagi MCP serverlaridan foydalana olgani sababli {name} MCP serverini olmaydi. {name}ʼdan foydalanish uchun agentlarga kerak boʻlmagan MCP serverini oʻchiring.",
  "error.backend.mcpServerConnectionForProvider":
    "OpenBot uning ulanishini tayyorlay olmagani sababli {provider} {name} MCP serveridan foydalana olmadi. OpenBotʼni qayta ishga tushiring va qayta urinib koʻring.",
  "error.backend.githubToolsNotStarted":
    "GitHub javob bermagani sababli {provider} GitHub vositalarini ololmadi. Marketplace, Ilovalar boʻlimida GitHubʼni oching va agar soʻrasa uni qayta ulang. Soʻng qayta urinish uchun yangi chat boshlang.",
  "error.backend.computerUseNotStarted":
    "{provider} Kompyuter boshqaruvini ishga tushira olmadi, shuning uchun agentlar hozir boshqa ilovalardan foydalana olmaydi. Qayta urinish uchun yangi chat boshlang. Agar yana xato bersa, OpenBotʼni qayta ishga tushiring va Sozlamalar, Kompyuter boshqaruvi boʻlimida sozlashni tekshiring.",
  "error.backend.computerUseNotStartedInMainChat":
    "Asosiy chatda {agent} uchun Kompyuter boshqaruvi ishga tushmadi, shuning uchun bu agent u yerda boshqa ilovalardan foydalana olmaydi. Qayta urinish uchun ushbu agent bilan yangi chat boshlang. Agar yana xato bersa, OpenBotʼni qayta ishga tushiring va Sozlamalar, Kompyuter boshqaruvi boʻlimini tekshiring.",
  "error.backend.computerUseNotStartedInThread":
    "“{thread}” ichida {agent} uchun Kompyuter boshqaruvi ishga tushmadi, shuning uchun bu agent u yerda boshqa ilovalardan foydalana olmaydi. Qayta urinish uchun yangi chat yoki tarmoq boshlang. Agar yana xato bersa, OpenBotʼni qayta ishga tushiring va Sozlamalar, Kompyuter boshqaruvi boʻlimini tekshiring.",
  "error.backend.mcpAppReconnect":
    "ChatGPTʼdagi {name} qayta kirishingizni soʻraydi. ChatGPTʼda {name}ʼni qayta ulang, soʻng agentdan qayta soʻrang.",
  "error.backend.mcpAppNeedsAccess":
    "Agentda ChatGPTʼdagi {name} uchun zarur kirish huquqi yoʻq. ChatGPTʼda {name}ʼni ulang, soʻng agentdan qayta soʻrang.",
  "error.backend.mcpAppAutoReview":
    "Ushbu ChatGPT ilovasi agentda “Avval soʻrash” yoki “Toʻliq kirish” yoqilganida ishlamaydi. Ilova Codexʼning avtomatik tasdiqlash tekshiruvini talab qiladi, OpenBot esa uni hali qoʻllab-quvvatlamaydi. Agent sozlamalarida Kirish huquqi uchun “Faqat ish maydoni” ni sinab koʻrishingiz, soʻng agentdan qayta soʻrashingiz mumkin.",
  "error.backend.codexAutoReviewRequired":
    "Tashkilotingizning Codex siyosati avtomatik tekshiruvni talab qiladi. Codex ushbu agent harakatlarini tasdiqlaydi yoki rad etadi, shuning uchun OpenBot avval sizdan soʻramaydi.",
  "error.backend.mcpServerSignInPage":
    "{name} MCP serveri sizdan veb-sahifada kirishingizni soʻradi. OpenBot server uchun bunday sahifani ochmaydi, shuning uchun uni rad etdi. Marketplace, Ilovalar boʻlimida {name}ʼni oching va kiring, soʻng agentdan qayta soʻrang.",
  "error.backend.mcpServerRequestDeclined":
    "{name} MCP serveri OpenBot koʻrsata olmaydigan narsani soʻradi, shuning uchun OpenBot uni rad etdi.",
  "error.backend.mcpRequestDeclined":
    "MCP serveri OpenBot koʻrsata olmaydigan narsani soʻradi, shuning uchun OpenBot uni rad etdi.",
  "error.backend.mcpOAuthProxyUnavailable":
    "OpenBot ushbu server uchun mahalliy kirish ulanishini boshlay olmadi. OpenBotʼni qayta ishga tushiring va qayta urinib koʻring.",
  "error.backend.mcpOAuthProxyBusy":
    "OpenBot hozir MCP serverlariga boshqa katta soʻrovlarni yubormoqda. Ular yakunlanishini kuting, soʻng ushbu soʻrovni qayta yuboring.",
  "error.backend.mcpOAuthSignInNeeded":
    "Ushbu MCP serveriga kirish muddati tugadi. Foydalanuvchi OpenBotʼda unga qayta kirishi kerak.",
  "error.backend.mcpOAuthRenewalFailed":
    "OpenBot ushbu MCP serveriga kirishni hozir yangilay olmadi. Kirish saqlanib qoladi va keyingi soʻrov qayta urinadi. Agar ushbu xato davom etsa, foydalanuvchi OpenBotʼda serverdan chiqib qayta kirishi mumkin.",
  "error.backend.mcpOAuthRequestRefused":
    "MCP serveri ushbu soʻrovni rad etdi, lekin unga kirish hali faol. Hisob ushbu vositadan foydalana olmasligi yoki kirish barcha zarur ruxsatlarni bermagan boʻlishi mumkin. Foydalanuvchi xizmatdagi hisob tarifi va ruxsatlarini tekshirishi yoki OpenBotʼda serverga qayta kirib, u soʻragan barcha ruxsatlarni berishi mumkin.",
  "error.backend.mcpOAuthRequestTooLarge":
    "Ushbu soʻrov OpenBot uni MCP serveriga yuborishi uchun juda katta. OpenBot bitta soʻrovda koʻpi bilan {limit} MB yuboradi va soʻrovdagi fayl diskdagi fayldan taxminan uchdan bir qismga kattaroq boʻladi. Foydalanuvchiga kichikroq fayldan foydalanishni yoki faylni xizmat veb-saytiga yuklashni ayting.",
  "error.backend.mcpOAuthScopeNeeded":
    "MCP serveriga ushbu soʻrov uchun kirish beradiganidan koʻproq ruxsat kerak. Kirish boshqa vositalar uchun saqlanib qoladi. Foydalanuvchi OpenBotʼda serverga qayta kirishi va u soʻragan ruxsatni berishi kerak.",
  "error.backend.mcpApprovalDeclined":
    "Foydalanuvchi OpenBotʼda ushbu amalni tasdiqlamadi, shuning uchun ilova uni bajarmadi. Foydalanuvchi soʻramaguncha uni qayta sinamang.",
  "error.backend.mcpApprovalClosed":
    "Ushbu amal uchun tasdiqlash foydalanuvchi javob berishidan oldin yopildi, shuning uchun ilova uni bajarmadi. Qayta urinishdan oldin foydalanuvchidan soʻrang.",
  "error.backend.mcpApprovalNobodyAnswers":
    "Ushbu ilova ushbu amal uchun foydalanuvchi tasdiqlashini soʻraydi, lekin ushbu suhbatda hech kim tasdiqlashga javob bera olmaydi, masalan chat-ilova suhbatida yoki OpenBot chaqiruvni qaysi chat qilganini aniqlay olmaganida. Ilova uni bajarmadi. Foydalanuvchidan buni OpenBot chatida yoki ilovaning oʻzida bajarishni soʻrang.",
  "error.backend.googleItemsWithheld":
    "Google maʼlumotlarni himoyalash qoidasi tufayli ushbu natijadan bir yoki bir nechta elementni ushlab qoldi va hech qanday tasdiqlash ularni ochmadi. Bu hech narsa mos kelmaganini anglatmaydi. Foydalanuvchiga ayrim elementlar yetishmayotganini ayting. Foydalanuvchi soʻramaguncha qayta urinmang. OpenBot chatida Google foydalanuvchidan tasdiqlash soʻrashi mumkin, lekin tashkilot qoidasi tufayli elementlarni baribir ushlab qolishi mumkin. Foydalanuvchi elementlarni Google ilovasida ochishi mumkin.",
  "error.backend.mcpOAuthScopeUnavailable":
    "MCP serveriga ushbu soʻrov uchun OpenBot kirishi bera oladiganidan koʻproq ruxsat kerak. Kirish boshqa vositalar uchun saqlanib qoladi va yangi kirish bu ruxsatni bera olmaydi. Foydalanuvchi ushbu amalni ilovaning oʻzida, masalan uning veb-sahifasida bajarishi yoki OpenBotʼda ushbu server uchun oʻz kirish ilovasini saqlashi mumkin.",
  "error.backend.mcpCallNoAnswer":
    "Server {seconds} soniya ichida javob bermadi. Amal allaqachon bajarilgan boʻlishi mumkin. Vositani qayta chaqirishdan oldin natijani tekshiring.",
  "error.backend.mcpApprovalUnavailable":
    "Ushbu ilova ushbu amal uchun foydalanuvchi tasdiqlashini soʻraydi, lekin ushbu agent hali tasdiqlashni koʻrsata olmaydi. Hech narsa oʻzgarmadi. Foydalanuvchi ushbu amalni ilovaning oʻzida, masalan uning veb-sahifasida bajarishi mumkin.",
  "error.backend.mcpServerUnreachable": "OpenBot serverga ulana olmadi. URL va tarmogʻingizni tekshiring.",
  "error.backend.mcpServerUnreachableAt":
    "OpenBot ishlayotgan kompyuter {host}ʼga ulana olmadi. Oʻsha kompyuterdagi fayrvol, VPN, proksi yoki DNS filtri ushbu manzilni bloklamayotganiga ishonch hosil qiling.",
  "error.backend.mcpServerCertificateUntrusted":
    "OpenBot ushbu serverning xavfsizlik sertifikatiga ishonmaydi. OpenBot ishlayotgan kompyuter unga ishonishiga ishonch hosil qiling. Agar unga OpenBot ishga tushgandan soʻng ishonch bergan boʻlsangiz, oʻsha kompyuterda OpenBotʼdan chiqing va uni qayta oching.",
  "error.backend.mcpLocalServerOff":
    "Ushbu kompyuterda {address} manzilida hech qaysi server javob bermayapti. Serverni ishga tushiring yoki uni boshqaradigan ilovada yoqing, soʻng qayta urinib koʻring.",
  "error.backend.mcpServerBlocked":
    "Ushbu kompyuter serverga ulanishni blokladi. Fayrvol yoki xavfsizlik dasturingizni tekshiring, soʻng qayta urinib koʻring.",
  "error.backend.mcpServerCookieCheck":
    "Ushbu server cookie oʻrnatadigan brauzer tekshiruvini soʻraydi. OpenBot ushbu cookieʼni saqlay olmaydi, shuning uchun ulana olmaydi. Server egasidan ushbu manzil uchun bu tekshiruvni olib tashlashni soʻrang yoki boshqa manzildan foydalaning.",
  "error.backend.mcpServerIncompatible":
    "Ushbu manzilda nimadir javob berdi, lekin Streamable HTTP orqali MCP serveri sifatida emas. URL manzilini tekshiring va serverni ishga tushiradigan ilovani yangilang.",
  "error.backend.mcpServerNoToolList":
    "Server javob berdi, lekin OpenBot foydalanishi mumkin boʻlgan vositalar roʻyxatini bermadi. Serverni ishga tushiradigan ilova ochiq, tayyor va yangilanganligini tekshiring, soʻng qayta sinang.",
  "error.backend.mcpServerKeyNotAccepted":
    "Server API kalitini qabul qilmadi. Kalitni tekshiring, soʻng qayta urinib koʻring.",
  "error.backend.mcpRemoteBridge":
    "{reason} Ushbu buyruq mcp-remote koʻprigini ishga tushiradi. Buning oʻrniga {url} URL manzili bilan Streamable HTTPʼni tanlang va OpenBot sizni tizimga kiritadi.",
  "error.backend.oauthNotHttps": "{origin} OAuth nuqtasi https emas, shuning uchun hisob maʼlumotlari yuborilmadi.",
  "error.backend.oauthTooManyRedirects": "OAuth nuqtasi juda koʻp marta yoʻnaltirdi.",
  "error.backend.oauthRedirectOrigin":
    "OAuth nuqtasi {origin} manziliga yoʻnaltirdi, shuning uchun hisob maʼlumotlari uzatilmadi.",
  "error.backend.oauthTimedOut": "{origin} OAuth nuqtasidan oʻz vaqtida javob kelmadi.",
  "error.backend.oauthResponseTooLarge": "{origin} OAuth nuqtasi juda katta javob yubordi.",
  "error.backend.oauthResponseUnreadable": "{origin} OAuth nuqtasining javobini oʻqib boʻlmadi.",
  "error.backend.mcpOAuthPrivateEndpoint":
    "{origin} OAuth nuqtasi shaxsiy tarmoqda, lekin MCP serveri ommaviy, shuning uchun hisob maʼlumotlari yuborilmadi.",
  "error.backend.sidebarSectionLimit": "Bitta serverda koʻpi bilan {limit} yon panel boʻlimi boʻlishi mumkin.",
  "error.backend.sectionNameRequired": "Boʻlim nomi talab qilinadi.",
  "error.backend.sectionNameTooLong": "Boʻlim nomi juda uzun.",
  "error.backend.sidebarFolderTooDeep": "Jildlar faqat uch daraja chuqurlikkacha boʻlishi mumkin.",
  "error.backend.sidebarFolderMoveInvalid": "Ushbu jildni u yerga koʻchirib boʻlmaydi.",
  "error.backend.libraryFolderName": "Jild nomi 1 dan {limit} belgigacha boʻlishi kerak.",
  "error.backend.libraryFolderLimit": "Bitta serverda koʻpi bilan {limit} Kutubxona jildi boʻlishi mumkin.",
  "error.backend.libraryFolderFileLimit": "Kutubxona jildlarida juda koʻp fayllar bor.",
  "error.backend.libraryFolderTooDeep": "Kutubxona jildlari faqat {limit} daraja chuqurlikkacha boʻlishi mumkin.",
  "error.backend.libraryFolderGone": "Jild mavjud emas yoki allaqachon oʻchirilgan.",
  "error.backend.libraryFolderOtherAgent": "Fayl faqat oʻz agentining jildiga joylashtirilishi mumkin.",
  "error.backend.libraryFolderMoveInvalid": "Ushbu jild u yerga koʻchirila olmaydi.",
  "error.backend.dashboardCardLimit": "Boshqaruv panelida koʻpi bilan {limit} karta saqlanishi mumkin.",
  "error.backend.dashboardCardGone": "Karta mavjud emas yoki allaqachon oʻchirilgan.",
  "error.backend.customWidgetLimit": "Ushbu serverda koʻpi bilan {limit} bosh ekran vidjeti saqlanishi mumkin.",
  "error.backend.customWidgetGone": "Vidjet mavjud emas yoki allaqachon oʻchirilgan.",
  "error.backend.customWidgetPictureGone": "Vidjet rasmi mavjud emas yoki allaqachon almashtirilgan.",
  "error.backend.dashboardCardSize": "Karta bunday oʻlchamda boʻlishi mumkin emas.",
  "error.backend.dashboardChart": "Kartadagi grafik yaroqsiz.",
  "error.backend.dashboardContent": "Karta sarlavhasi yoki mazmuni boʻsh yoxud juda uzun.",
  "error.backend.dashboardRefresh": "Avtomatik yangilash uchun buyruq va 10 soniyadan 1 kungacha oraliq kerak.",
  "error.backend.dashboardTabLimit": "Boshqaruv panelida koʻpi bilan {limit} yorliq saqlanishi mumkin.",
  "error.backend.dashboardTabGone": "Yorliq mavjud emas yoki allaqachon oʻchirilgan.",
  "error.backend.dashboardTabAccess":
    "Ushbu yorliqda siz foydalana olmaydigan agentlarning kartalari bor. Uni oʻzgartirish uchun admindan soʻrang.",
  "error.backend.dashboardPageLimit": "Boshqaruv panelida koʻpi bilan {limit} sahifa saqlanishi mumkin.",
  "error.backend.dashboardPageGone": "Sahifa mavjud emas yoki allaqachon oʻchirilgan.",
  "error.backend.dashboardPagePublishUnavailable": "Sahifani nashr qilish uchun OpenBotʼga kiring.",
  "error.backend.dashboardPageContent":
    "Sahifa sarlavhasi yoki matni boʻsh yoxud juda uzun, yoki uning manbalari yoxud muntazam vazifasi yaroqsiz.",
  "error.backend.dashboardPageMasked":
    "OpenBot sahifani koʻrsatganda maxfiy maʼlumotlarni yashiradi va u {line}-qator, {column}-belgidagi {field} matnining bir qismini yashirib qoʻygan boʻlardi. U yerda saqlangan parol, PIN yoki kalit soʻz yoxud rangning bir qismi boʻlishi mumkin, yoki biror maydon key kabi maxfiy nomga ega boʻlishi mumkin. Oʻsha qismni oʻzgartiring, soʻng sahifani qayta yozing.",
  "error.backend.workflowFolderLimit": "Bitta serverda koʻpi bilan {limit} ish jarayoni jildi boʻlishi mumkin.",
  "error.backend.workflowFolderPlacementLimit": "Jildlarda juda koʻp ish jarayonlari bor.",
  "error.backend.sectionNameDuplicate": "Boʻlim nomlari takrorlanmasligi kerak.",
  "error.backend.directMessageRequired": "Avval xabar yozing.",
  "error.backend.directMessageTooLong": "Shaxsiy xabar koʻpi bilan {limit} belgidan iborat boʻlishi mumkin.",
  "error.backend.directMessageSelf": "Oʻzingizga shaxsiy xabar yubora olmaysiz.",
  "error.backend.readBoundaryUnavailable": "Oʻqish chegarasi endi mavjud emas.",
  "error.backend.sharedFileOutside": "Ulashilgan fayl ulashilgan jild ichida boʻlishi kerak.",
  "error.backend.sharedPathIsFolder": "Ulashilgan yoʻl fayl emas, jild.",
  "error.backend.pathIsFolder":
    "Ushbu havola faylga emas, jildga ishora qiladi. Agentdan jild ichidagi fayl havolasini soʻrang.",
  "error.backend.spreadsheetTooLarge":
    "Ushbu ish kitobi bu yerda tahrirlash uchun juda katta. Uni boshqa ilovada oching.",
  "error.backend.spreadsheetSheetMissing": "Ushbu varaq endi ish kitobida yoʻq. Faylni qayta oching.",
  "error.backend.spreadsheetEditFailed": "OpenBot ushbu ish kitobini oʻzgartira olmadi.",
  "error.backend.sharedPathNotFile": "Ulashilgan yoʻl fayl emas.",
  "error.backend.workspaceFileOutside": "Ish maydoni fayli agent ish maydoni ichida boʻlishi kerak.",
  "error.backend.workspacePathNotFile": "Ish maydoni yoʻli fayl emas.",
  "error.backend.workspacePathNotDirectory": "Ish maydoni yoʻli jild emas.",
  "error.backend.workspacePathMissing": "{root} agent ish maydonidagi {path} yoʻlida hech narsa mavjud emas.",
  "error.backend.workspacePathMissingForMember": "Agent ish maydonidagi {path} yoʻlida hech narsa mavjud emas.",
  "error.backend.useChannelTaskControls": "Ushbu topshiriq uchun kanal vazifasi boshqaruvlaridan foydalaning.",
  "error.backend.editFinished": "Ushbu tahrir allaqachon yakunlangan.",
  "error.backend.editCancelled": "Ushbu tahrir bekor qilindi, shuning uchun xabar asl matnini saqlab qoldi.",
  "error.backend.editSaved": "Ushbu tahrir allaqachon saqlangan.",
  "error.backend.editSavedDifferent":
    "Ushbu tahrir boshqa mazmun bilan allaqachon saqlangan. Oʻzgarishlaringiz saqlanmadi.",
  "error.backend.useChannelTaskControlsWork": "Kanal ishi uchun kanal vazifasi boshqaruvlaridan foydalaning.",
  "error.backend.steerTurnChanged": "Ushbu xabar yoʻnaltirilishidan oldin faol bosqich oʻzgardi.",
  "error.backend.steerUnsupported":
    "Ushbu provayder ishlayotgan bosqichni yoʻnaltira olmaydi. Xabaringiz navbatda qoladi.",
  "error.backend.steerRoutineRun":
    "Hozir muntazam vazifa ishlamoqda. Xabaringiz navbatda qoladi va muntazam vazifadan soʻng boshlanadi.",
  "error.backend.steerQueuedOnly": "Faqat navbatdagi xabarlarni yoʻnaltirish mumkin.",
  "error.backend.promptInactive": "Ushbu soʻrov endi faol emas.",
  "error.backend.promptAnswerMismatch": "Soʻrov javobi faol savolga mos kelmaydi.",
  "error.backend.promptChoiceOnly":
    "Ushbu savol faqat roʻyxatdagi variantlarni qabul qiladi. Ulardan biri bilan javob bering.",
  "error.backend.promptTooManyChoices": {
    one: "Ushbu savol faqat {count} variantni qabul qiladi. Boshqalarini olib tashlang, soʻng javobingizni qayta yuboring.",
    other:
      "Ushbu savol koʻpi bilan {count} variantni qabul qiladi. Baʼzilarini olib tashlang, soʻng javobingizni qayta yuboring.",
  },
  "error.backend.uiBlockAnswerInvalid": "Ushbu javob agent blokiga mos kelmaydi.",
  "error.backend.uiBlockActionNotAllowed": "Ushbu amalni faqat server egasi yoki admin tanlay oladi.",
  "error.backend.approvalInactive": "Ushbu tasdiqlash endi faol emas.",
  "error.backend.approvalOwnerOnly": "Ushbu amalni faqat server egasi tasdiqlay oladi.",
  "error.backend.feedbackNeedsPhone":
    "Ushbu hisobotni faqat OpenBot telefon ilovasi yubora oladi, chunki u telefon versiyasi va qoʻllab-quvvatlash jurnalini qoʻshadi. Ushbu chatni telefonda oching. Agar bu xabarni u yerda koʻrsangiz, telefon ilovasini yangilang.",
  "error.backend.takeoverInactive": "Ushbu brauzer boshqaruvi endi faol emas.",
  "error.backend.authSubmitting": "Autentifikatsiyani yuborish allaqachon jarayonda.",
  "error.backend.apiKeyListFailed": "OpenBot saqlangan API kalitlarini oʻqiy olmadi.",
  "error.backend.apiKeySaveFailed": "OpenBot API kalitini saqlay olmadi. Qayta urinib koʻring.",
  "error.backend.apiKeySaving": "API kaliti allaqachon saqlanmoqda.",
  "error.backend.apiKeyAnswerUnreadable":
    "OpenBot API kalitini oʻqiy olmadi. 8000 belgi yoki undan qisqa kalit kiriting va undan kim foydalanishi mumkinligini tanlang.",
  "error.backend.vaultItemSaving": "Ombor elementi allaqachon saqlanmoqda.",
  "error.backend.authRequestInactive": "Ushbu xavfsiz autentifikatsiya soʻrovi endi faol emas.",
  "error.backend.secureAuthUnavailable": "Xavfsiz autentifikatsiya mavjud emas.",
  "error.backend.browserUrlRequired": "Brauzer URL manzili talab qilinadi.",
  "error.backend.browserUrlTooLong": "Brauzer URL manzili juda uzun.",
  "error.backend.browserTabLimit": "Brauzerda koʻpi bilan {limit} ochiq varaq boʻlishi mumkin.",
  "error.backend.browserProfileMissing":
    "Ushbu agentning brauzer profili endi mavjud emas. Agent sozlamalarida boshqa profilni tanlang.",
  "error.backend.browserProfileNotFound": "Ushbu brauzer profili endi mavjud emas.",
  "error.backend.browserProfileNameTaken": "Bunday nomli brauzer profili allaqachon mavjud.",
  "error.backend.browserSessionInUse":
    "Biror varaq hali ham ushbu brauzer seansidan foydalanmoqda. Qayta urinib koʻring.",
  "error.backend.browserProfileLimit": "Sizda koʻpi bilan {limit} brauzer profili boʻlishi mumkin.",
  "error.backend.browserProxyNotFound": "Ushbu proksi endi mavjud emas.",
  "error.backend.browserProxyAddressInvalid":
    "socks5://host:1080 yoki http://user:password@host:3128 kabi proksi manzilini kiriting.",
  "error.backend.browserProxyLimit": "Sizda koʻpi bilan {limit} proksi boʻlishi mumkin.",
  "error.backend.browserProxyTaken": "Ushbu manzilli proksi allaqachon mavjud.",
  "error.backend.browserProxyChanged":
    "Siz ochganingizdan soʻng ushbu proksi oʻzgardi. Uni qayta koʻring va qayta urinib koʻring.",
  "error.backend.browserProxyUnreachable": "{name} proksisi javob bermayapti, shuning uchun sahifa ochilmadi.",
  "error.backend.browserProxySignInRefused": "{name} proksisi kirishni rad etdi, shuning uchun sahifa ochilmadi.",
  "error.backend.browserSystemProxyFailed":
    "OpenBot ishlayotgan kompyuter sozlamalaridagi proksi javob bermayapti yoki ulanishni rad etdi, shuning uchun sahifa ochilmadi. Oʻsha kompyuterning proksi sozlamalarini tekshiring.",
  "error.backend.browserSystemProxyOrSiteClosed":
    "Sayt yoki OpenBot ishlayotgan kompyuter sozlamalaridagi proksi javobsiz ulanishni yopdi, shuning uchun sahifa ochilmadi. Agar hech bir sayt ochilmasa, oʻsha kompyuterning proksi sozlamalarini tekshiring.",
  "error.backend.browserProfileProxyOrSiteClosed":
    "Sayt yoki ushbu brauzer profilining proksisi javobsiz ulanishni yopdi, shuning uchun sahifa ochilmadi. Agar hech bir sayt ochilmasa, profil proksisini tekshiring.",
  "error.backend.browserProxyComputerUnreachable":
    "Ushbu profil foydalanadigan kompyuter javob bermayapti, shuning uchun sahifa ochilmadi.",
  "error.backend.browserProxyMemberComputerOffline":
    "{name} kompyuteri oflayn, shuning uchun sahifa ochilmadi. Oʻsha kompyuterda OpenBotʼni oching. Ega yoki admin ushbu brauzer profilining proksisini Avtomatik holatiga ham oʻzgartirishi mumkin.",
  "error.backend.browserProxyComputerOffline":
    "Ushbu profil foydalanadigan kompyuter oflayn, shuning uchun sahifa ochilmadi. Oʻsha kompyuterda OpenBotʼni oching. Ega yoki admin ushbu brauzer profilining proksisini Avtomatik holatiga ham oʻzgartirishi mumkin.",
  "error.backend.browserProxyComputerSiteNotFound":
    "Ushbu profil foydalanadigan kompyuter ushbu saytni topa olmadi, shuning uchun sahifa ochilmadi. Manzilni tekshiring. Agar hech bir sayt ochilmasa, oʻsha kompyuterning internet ulanishini tekshiring.",
  "error.backend.browserProxyComputerSiteNoAnswer":
    "Ushbu sayt ushbu profil foydalanadigan kompyuterga javob bermayapti, shuning uchun sahifa ochilmadi. Keyinroq qayta urinib koʻring. Agar hech bir sayt ochilmasa, oʻsha kompyuterning internet ulanishini tekshiring.",
  "error.backend.browserProxyComputerLocalAddress":
    "Ushbu profil foydalanadigan kompyuter faqat ommaviy saytlarni ochadi. U mahalliy tarmoqdagi manzillarni ochmaydi, shuning uchun sahifa ochilmadi.",
  "error.backend.browserCertificateUntrusted":
    "Ushbu saytning xavfsizlik sertifikatiga ishonch yoʻq, shuning uchun sahifa ochilmadi.",
  "error.backend.browserPageKeptOpen":
    "Ushbu sahifa ochiq qoldi: unda saqlanmagan oʻzgarishlar bor. Ularni saqlang yoki voz kechish uchun varaqni yoping.",
  "error.backend.browserLowMemory":
    "Ushbu serverda xotira kam, shuning uchun brauzer boshqa varaq ocha olmaydi. Biror varaqni yoping yoki boshqa agentlar tugashini kuting.",
  "error.backend.browserLowMemoryComputer":
    "Ushbu kompyuterda xotira kam, shuning uchun brauzer boshqa varaq ocha olmaydi. Biror varaqni yoping yoki boshqa agentlar tugashini kuting.",
  "error.backend.browserNoMemory":
    "Ushbu serverda xotira deyarli tugadi, shuning uchun brauzer hozir varaq ocha olmaydi. Boshqa agentlar tugashini kuting, soʻng qayta urinib koʻring.",
  "error.backend.browserNoMemoryComputer":
    "Ushbu kompyuterda xotira deyarli tugadi, shuning uchun brauzer hozir varaq ocha olmaydi. Boshqa agentlar tugashini kuting, soʻng qayta urinib koʻring.",
  "error.backend.browserProcessLimit":
    "Brauzer ushbu sahifani ishga tushira olmadi, ehtimol ushbu server {limit} jarayon va oqim chegarasiga yetgan. Server egasidan ushbu chegarani, masalan konteyner jarayonlari chegarasini oshirishni va soʻng OpenBotʼni qayta ishga tushirishni soʻrang. {detail}",
  "error.backend.browserOpenFailed": "{url} manzilini ochib boʻlmadi: {reason}",
  "error.backend.popupSecureInput":
    "Xavfsiz kiritish paytida qalqib chiquvchi oynalar bloklanadi. Xavfsiz kiritishni yakunlang yoki bekor qiling, soʻng sahifadan qayta urinib koʻring.",
  "error.backend.popupUnsupportedType":
    "Ushbu qalqib chiquvchi oyna turi qoʻllab-quvvatlanmaydi. Sahifadagi oddiy havola yoki kirish tugmasidan foydalaning.",
  "error.backend.popupUnsupportedAddress":
    "Ushbu qalqib chiquvchi oyna qoʻllab-quvvatlanmaydigan manzildan foydalanadi. Sahifadagi HTTP yoki HTTPS kirish variantidan foydalaning.",
  "error.backend.popupTabLimit":
    "Brauzer varaqlari chegarasiga yetildi. Biror varaqni yoping, soʻng sahifadan qayta urinib koʻring.",
  "error.backend.popupLoadFailed": "Qalqib chiquvchi oyna yuklanmadi. Asl sahifadan kirishni qayta urinib koʻring.",
  "error.backend.browserTabNotFound": "Brauzer varagʻi topilmadi.",
  "error.backend.authActive": "Autentifikatsiya allaqachon faol.",
  "error.backend.authWebPageRequired": "Xavfsiz autentifikatsiya HTTP yoki HTTPS talab qiladi.",
  "error.backend.authDigitsRange": "Autentifikatsiya kodlari 4–12 raqamdan iborat boʻlishi kerak.",
  "error.backend.authExpired": "Autentifikatsiya soʻrovi muddati tugadi.",
  "error.backend.authDigitsRequired": "Soʻralgan sondagi raqamlarni kiriting.",
  "error.backend.authCodeRequired": "Toʻliq kodni kiriting.",
  "error.backend.browserViewProtected": "Autentifikatsiya paytida brauzer koʻrinishi himoyalangan.",
  "error.backend.browserPreviewPageChanged":
    "Oldindan koʻrish paytida brauzer sahifasi oʻzgardi. Qayta urinib koʻring.",
  "error.backend.browserInputProtected": "Autentifikatsiya paytida brauzer kiritishi himoyalangan.",
  "error.backend.browserClickMoved":
    "Hech narsa bosilmadi. Kursor yaqinlashganda sahifa maqsadni surib yubordi va bosish {element} elementiga tegdi. Yangi surat oling.",
  "error.backend.browserTypingFocusMoved":
    "Yozishdan oldin sahifa fokusni maqsaddan olib qochdi. Hech narsa yozilmadi. Yangi surat oling.",
  "error.backend.browserTypingFocusMovedWhileTyping":
    "Barcha matn yozilishidan oldin sahifa fokusni olib qochdi. Maydonda faqat matnning birinchi qismi bor. Qayta yozishdan oldin yangi surat oling va maydonni tekshiring.",
  "error.backend.browserScreenshotViewportCut":
    "Suratga olish paytida brauzer koʻrinishi oʻlchami oʻzgargani sababli skrinshot butun emulyatsiya qilingan koʻrish maydonini koʻrsata olmadi. Skrinshotni qayta oling.",
  "error.backend.browserAppNotDrawing":
    "OpenBot oynalarini chizishni toʻxtatdi, shuning uchun brauzer skrinshot ololmaydi. Kompyuter qulfi ochiq va foydalanilayotgan boʻlganda OpenBot buni tuzatishga urinadi. Bir daqiqadan soʻng qayta urinib koʻring. Agar OpenBot oynasi hali ham qotib turgan boʻlsa, OpenBotʼdan chiqing va uni qayta oching.",
  "error.backend.browserTypingSubmitSkipped":
    "Matn maydonda, lekin sahifa fokusni olib qochdi, shuning uchun Enter yuborilmadi. Matnni qayta yozmang. Yangi surat oling.",
  "error.backend.browserTypingTargetHidden":
    "Maydon yashirin, shuning uchun hech narsa yozilmadi. Uni koʻrsatadigan boshqaruv elementini, masalan atrofidagi qator yoki tugmani bosing, yangi surat oling, soʻng qayta yozing.",
  "error.backend.browserTypingTargetNotFocusable":
    "Maydon hozir fokusni ololmaydi, shuning uchun hech narsa yozilmadi. U oʻchirilgan yoki ochiq muloqot oynasi ortida boʻlishi mumkin. Yangi surat oling.",
  "error.backend.browserTypingValueRefused":
    "Maydon matnni qabul qilmadi va avvalgi qiymatini saqlab qoldi. {format} formatidan foydalaning.",
  "error.backend.browserTypingReadOnly": "Maydon faqat oʻqish uchun va avvalgi qiymatini saqlab qoldi.",
  "error.backend.browserTypingValueChanged":
    "Qiymat kiritilgandan soʻng sahifa uni oʻzgartirdi. Davom etishdan oldin maydon qiymatini oʻqing.",
  "error.backend.browserTargetNoMatch":
    "{target} ga hech bir element mos kelmaydi. Agar element yashirin boʻlsa, avval uni koʻrsatadigan boshqaruv elementini bosing.",
  "error.backend.mcpServerHttpCredentials":
    "Server {status} bilan javob berdi. API kaliti yoki boshqa hisob maʼlumotlarini tekshiring.",
  "error.backend.mcpServerHttpUrl":
    "Server {status} bilan javob berdi. URL manzilini tekshiring. Havola notoʻgʻri, muddati tugagan yoki oʻchirilgan boʻlishi mumkin.",
  "error.backend.mcpServerTemporaryFailure":
    "{host} hozir muammoga duch kelmoqda. Bir necha daqiqadan soʻng qayta urinib koʻring.",
  "error.backend.mcpServerBlocksNetwork":
    "{host} OpenBot ishlayotgan kompyuter tarmogʻidan ulanishlarni bloklaydi. Qayta kirish yordam bermaydi. Keyinroq qayta urinib koʻring yoki boshqa tarmoqdan foydalaning.",
  "error.backend.mcpServerBearerKey":
    "Ushbu server kirishni emas, API kalitini qabul qiladi. Sarlavhalar ostida kalitni Authorization, qiymatni esa Bearer, boʻsh joy va API kalitingiz qilib belgilang.",
  "error.backend.mcpSignInAppUrl": "Kirish ilovasiga yaroqli server URL manzili kerak.",
  "error.backend.mcpSignInAppClientId": "Kirish ilovasining mijoz IDʼsini kiriting.",
  "error.backend.mcpSignInAppIssuerChanged":
    "Ushbu MCP serverining kirish serveri oʻzgardi, shuning uchun OpenBot unga kirish ilovasini yubormadi. Agar oʻzgarish toʻgʻri boʻlsa, kirish ilovasini oʻchiring va uni qayta qoʻshing.",
  "error.backend.mcpSignInAppNoServer":
    "Kirish ilovasini qoʻshishdan oldin ushbu MCP serverini URL serveri sifatida saqlang.",
  "error.backend.mcpSignInAppUnavailable": "Ushbu kompyuter kirish ilovasini saqlay olmaydi.",
  "error.backend.taskMoveRefused": "Faqat ushbu agentning oʻziga yuborgan xabaringiz vazifa sifatida ishlashi mumkin.",
  "error.backend.archiveThreadsInUse": "Ushbu tarmoqlar yana foydalanilmoqda, shuning uchun ular ochiq qoladi.",
  "error.backend.taskNotFound": "Ushbu vazifa mavjud emas.",
  "error.backend.taskClosed": "Ushbu vazifa yopilgan. Xabar yuborish uchun uni qayta oching.",
  "error.backend.taskStillRunning": "Ushbu vazifa hali ham ishlamoqda. Uni yopishdan oldin toʻxtashini kuting.",
  "error.backend.threadNotFound": "Ushbu tarmoq mavjud emas.",
  "error.backend.threadStillRunning": "Ushbu tarmoq hali ham ishlamoqda. Uni toʻxtating, soʻng qayta urinib koʻring.",
  "error.backend.threadArchived": "Ushbu tarmoq arxivlangan. Xabar yuborish uchun uni tiklang.",
  "error.backend.threadTitleRequired": "Tarmoqqa qisqa sarlavha bering.",
  "error.backend.threadOpenLimitReached":
    "Ushbu agentda {count} ochiq tarmoq bor. Boshqasini boshlash yoki tiklashdan oldin biror tarmoqni arxivlang.",
  "error.backend.threadRemoteUnsupported": "Tarmoqlar faqat ushbu kompyuterdagi agentlar uchun mavjud.",
  "error.backend.branchSourceBusy": "Ushbu chatni ajratishdan oldin joriy bosqichni toʻxtating.",
  "error.backend.branchMessageNotFound": "Faqat agentning tugallangan javobidan ajratishingiz mumkin.",
  "error.backend.branchRemoteUnsupported": "Ajratishlar faqat ushbu kompyuterdagi agentlar uchun mavjud.",
  "error.backend.feedbackWithdrawRemoteUnsupported":
    "Ushbu hisobotni oʻchirish uchun agentdan uni oʻchirishni soʻrang.",
  "error.backend.threadMoveRefused": "Faqat ushbu agentning oʻziga yuborgan xabaringiz yangi tarmoqda ishlashi mumkin.",
  "error.backend.taskTitleRequired": "Vazifaga qisqa sarlavha bering.",
  "error.backend.taskToolInvalid":
    "Vazifaga koʻpi bilan 120 belgidan iborat sarlavha va nima qilish kerakligini aytadigan qisqa topshiriq bering.",
  "error.backend.taskControlInvalid":
    "Oʻzingiz boshlagan vazifaning taskId qiymatini bering. Xabarda matn ham boʻlishi kerak.",
  "error.backend.taskOwnChatOnly":
    "Vazifani faqat oʻz chatingizdan boshlang. Kanal, xabarlashuv suhbati yoki boshqa vazifa uni boshlay olmaydi.",
  "error.backend.taskUnfinishedLimit":
    "Ushbu agentda allaqachon {count} tugallanmagan vazifa bor. Ulardan biri tugagach boshqa vazifa boshlang.",
  "error.backend.taskOpenLimitReached":
    "Ushbu agentda {count} ochiq vazifa bor. Boshqasini boshlash yoki ochishdan oldin biror vazifani yoping.",
  "error.backend.taskRemoteUnsupported": "Vazifalar faqat ushbu kompyuterdagi agentlar uchun mavjud.",
  "error.backend.taskFollowUpFailed": "“{title}” ichidagi {time} UTC kuzatuvi bajarilmadi. {reason}",
  "error.backend.taskMessageFailed": "OpenBot vazifaga xabar yubora olmadi. Keyinroq qayta urinib koʻring.",
  "error.backend.taskStartFailed": "OpenBot vazifani boshlay olmadi. Buning oʻrniga ishni ushbu bosqichda bajaring.",
  "error.backend.uiBlockActionRunning": "OpenBot buni hali ham bajarmoqda. Tugashini kuting.",
  "error.backend.gmailDraftChanged":
    "OpenBot uni koʻrsatganidan soʻng qoralama oʻzgardi, shuning uchun u yuborilmadi. Agentdan uni qayta koʻrsatishni soʻrang.",
  "error.backend.gmailSendFailed": "Gmail qoralamani yubormadi: {reason}",
  "error.backend.outlookSendFailed": "Outlook qoralamani yubormadi: {reason}",
  "error.backend.memorySourceSignedOut":
    "Ushbu agent uchun {name} hisobiga kirilmagan. Foydalanuvchidan sozlamalaringizda qayta kirishni soʻrang.",
  "error.backend.memorySourceUnavailable":
    "Ushbu agent uchun {name} mavjud emas. Foydalanuvchidan sozlamalaringizda uni qayta ulashni soʻrang.",
  "error.backend.webhookDomainInvalid": "Domen nomini kiriting, masalan hooks.example.com.",
  "error.backend.webhookDomainUnreachable":
    "OpenBot https://{domain} manziliga ulana olmadi. DNS yozuvi va TLS sertifikatini tekshiring, soʻng qayta urinib koʻring.",
  "error.backend.webhookDomainNotForwarded":
    "{domain} vebhuk soʻrovlarini oʻzgartirmasdan hooks.openbot.run manziliga yubormayapti. Proksini tekshiring, soʻng qayta urinib koʻring.",
  "error.backend.dashboardPageChanged":
    "Boshqaruv paneli sahifasi oʻzgardi. Uni koʻrib chiqing va qayta urinib koʻring.",
} as const satisfies PartialTranslation<typeof source>;
