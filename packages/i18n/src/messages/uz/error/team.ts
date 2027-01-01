import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/error/team";

export const messages = {
  "error.team.ownerNotLinked": "Ushbu xost OpenBot egasi hisobiga bogʻlanmagan.",
  "error.team.ownerEmailRequired": "Ushbu xostni yaratgan OpenBot elektron pochtasi bilan kiring.",
  "error.team.hostNotConfigured": "Jamoa xosti sozlanmagan.",
  "error.team.alreadyConfigured": "Jamoa serveri allaqachon sozlangan.",
  "error.team.accountChangedDuringCreate": "Ushbu server yaratilayotganda kirilgan hisob oʻzgardi.",
  "error.team.keyRotationMissing": "Kutilayotgan server kaliti oʻzgarishi yoʻq.",
  "error.team.serverNotActive": "Ushbu server kirilgan hisob uchun endi faol emas.",
  "error.team.newServerHasWallet":
    "Bu yerda ulangan kripto hamyondan faqat eski server foydalana oladi. Kerakli mablagʻlarni oʻtkazing, Omborda “Hamyonni uzish” tugmasini tanlang, soʻng qayta urinib koʻring.",
  "error.team.logoInvalid": "512 KB gacha boʻlgan yaroqli PNG, JPEG yoki WebP rasmini tanlang.",
  "error.team.ownerMembershipConflict": "Boshqaruv tekisligidagi ega aʼzoligi ushbu xost bilan ziddiyatda.",
  "error.team.ownerIdentityMismatch": "Boshqaruv tekisligidagi ega shaxsi ushbu xostga mos kelmaydi.",
  "error.team.permanentInviteEmail": "Doimiy taklifnoma havolasida elektron pochta manzili boʻlishi mumkin emas.",
  "error.team.permanentInviteLimit": "Xostda koʻpi bilan {limit} ta doimiy taklifnoma havolasi boʻlishi mumkin.",
  "error.team.activeInviteLimit": "Xostda koʻpi bilan {limit} ta faol taklifnoma boʻlishi mumkin.",
  "error.team.inviteInvalid": "Taklifnoma yaroqsiz yoki muddati tugagan.",
  "error.team.inviteEmailMismatch": "Ushbu taklifnoma boshqa elektron pochta manziliga tegishli.",
  "error.team.inviteEmailRateLimited": {
    one: "OpenBot hozir koʻproq elektron xat yubora olmaydi. {count} daqiqa kuting, soʻng taklifnomani qayta yuboring.",
    other:
      "OpenBot hozir koʻproq elektron xat yubora olmaydi. {count} daqiqa kuting, soʻng taklifnomani qayta yuboring.",
  },
  "error.team.memberDisabled": "Ushbu jamoa aʼzosi oʻchirilgan.",
  "error.team.memberLimit": "Xostda koʻpi bilan {limit} ta aʼzo boʻlishi mumkin.",
  "error.team.accountNotMember": "Ushbu OpenBot hisobi jamoa aʼzosi emas.",
  "error.team.usernameTaken": "Ushbu foydalanuvchi nomi allaqachon band.",
  "error.team.inviteRequiresAccount": "Ushbu taklifnoma uchun tasdiqlangan OpenBot hisobi talab qilinadi.",
  "error.team.loginIncorrect": "Foydalanuvchi nomi yoki parol notoʻgʻri.",
  "error.team.currentPasswordIncorrect": "Joriy parol notoʻgʻri.",
  "error.team.memberNotFound": "Jamoa aʼzosi topilmadi.",
  "error.team.directMessageSelf": "Oʻzingiz bilan shaxsiy xabar ocha olmaysiz.",
  "error.team.directRecipientUnavailable": "Ushbu jamoa aʼzosi mavjud emas.",
  "error.team.ownerCannotChange": "Ega hisobini oʻzgartirib boʻlmaydi.",
  "error.team.ownerCannotRemove": "Ega hisobini oʻchirib boʻlmaydi.",
  "error.team.serverNotConfigured": "Jamoa serveri sozlanmagan.",
  "error.team.accountChangedDuringRequest": "Soʻrov bajarilayotganda kirilgan hisob oʻzgardi.",
  "error.team.serverFileUnreadable":
    "Ushbu kompyuterning jamoa serveri faylini oʻqib boʻlmadi. Uning ustidan yozib yuborilmasligi uchun serverni sozlashdan oldin uni chetga koʻchiring.",
  "error.team.emailInvalid": "Yaroqli elektron pochta manzilini kiriting.",
  "error.team.accountNameTooLong": "Hisob nomi juda uzun.",
  "error.team.avatarUrlTooLong": "Hisob avatari URL manzili juda uzun.",
  "error.team.avatarUrlInvalid": "Hisob avatari URL manzili yaroqsiz.",
  "error.team.serverNameLength": "Server nomi {min} dan {max} tagacha belgidan iborat boʻlishi kerak.",
  "error.team.serverNameHostname": "Server nomi yaroqli ommaviy xost nomini hosil qilishi kerak.",
  "error.team.serverNameControlCharacters": "Server nomidan satr uzilishlari va boshqaruv belgilarini oʻchiring.",
  "error.team.usernameInvalid":
    "Foydalanuvchi nomi 3 dan 32 tagacha harf, raqam, nuqta, chiziqcha yoki pastki chiziqdan iborat boʻlishi kerak.",
  "error.team.passwordLength": "Parol 12 dan 256 tagacha belgidan iborat boʻlishi kerak.",
  "error.team.bindFailed": "Jamoa API xizmatini bogʻlab boʻlmadi.",
  "error.team.signInRequired": "OpenBot hisobiga kirish talab qilinadi.",
  "error.team.authenticationRequired": "Autentifikatsiya talab qilinadi.",
  "error.team.agentNotFound": "Agent topilmadi.",
  "error.team.avatarStateLocalOnly": "Holatga mos avatar rasmlari faqat shu kompyuterda qoʻllab-quvvatlanadi.",
  "error.team.routeNotFound": "Yoʻnalish topilmadi.",
  "error.team.requestFailed": "Soʻrov bajarilmadi.",
  "error.team.browserPageNotOpened":
    "Serverdagi brauzer ushbu sahifani ocha olmadi. Manzil serverda ishlashini tekshiring.",
  "error.team.browserProfileProxyFailed":
    "Sahifa ochilmadi, chunki ushbu brauzer profilining proksisi javob bermayapti yoki kirishni rad etdi. Ega yoki maʼmur proksini tekshirishi mumkin.",
  "error.team.tooManySignInAttempts": "Kirish urinishlari juda koʻp. Keyinroq qayta urinib koʻring.",
  "error.team.newAddressSignInLimit":
    "Ushbu elektron pochta manzilida hali OpenBot hisobi yoʻq, shuning uchun u faqat bir nechta kirish kodini olishi mumkin. Keyinroq qayta urinib koʻring.",
  "error.team.clientUpdateRequired": "Ushbu xostga ulanishdan oldin ushbu OpenBot mijozini yangilang.",
  "error.team.hostUpdateRequired": "Ulanishdan oldin xostda OpenBot dasturini yangilang.",
  "error.team.serverSafeMode": "Ushbu server xavfsiz rejimda, chunki undagi OpenBot ishga tushmayapti.",
  "error.team.serverSafeModeNewerDatabase":
    "Ushbu serverdagi OpenBot {version} oʻz maʼlumotlarini ocha olmaydi, chunki ularni yangiroq OpenBot versiyasi saqlagan. Serverga yangiroq OpenBot relizini oʻrnatish bu muammoni hal qiladi.",
  "error.team.serverSafeModeStartFailed":
    "Ushbu serverdagi OpenBot {version} koʻp marta ishga tushmay qolganidan keyin toʻxtadi. Serverga yangiroq OpenBot relizini oʻrnatish bu muammoni hal qiladi.",
  "error.team.sidebarLayoutUnavailable": "Yon panel joylashuvi mavjud emas.",
  "error.team.providersUnsupported": "Provayder sozlamalari ushbu ulanish tomonidan qoʻllab-quvvatlanmaydi.",
  "error.team.providerNotManaged": "OpenBot ushbu provayder CLI vositasini boshqarmaydi.",
  "error.team.channelsUnsupported": "Kanal chatlari ushbu ulanish tomonidan qoʻllab-quvvatlanmaydi.",
  "error.team.channelContextUnsupported":
    "Ushbu ulanish kanalda yangi suhbat boshlash yoki kontekstni ixchamlashtirishni qoʻllab-quvvatlamaydi.",
  "error.team.channelPictureUnsupported": "Kanal rasmlari ushbu ulanish tomonidan qoʻllab-quvvatlanmaydi.",
  "error.team.channelDeleteUnsupported": "Kanallarni oʻchirish ushbu ulanish tomonidan qoʻllab-quvvatlanmaydi.",
  "error.team.routineCheckScriptsUnsupported":
    "Muntazam vazifa tekshiruv skriptlari ushbu ulanish tomonidan qoʻllab-quvvatlanmaydi.",
  "error.team.routineEndTimesUnsupported":
    "Muntazam vazifa tugash vaqtlari ushbu ulanish tomonidan qoʻllab-quvvatlanmaydi.",
  "error.team.routineModelsUnsupported": "Muntazam vazifa modellari ushbu ulanish tomonidan qoʻllab-quvvatlanmaydi.",
  "error.team.threadModelsUnsupported": "Tarmoq modellari ushbu ulanish tomonidan qoʻllab-quvvatlanmaydi.",
  "error.team.historyDeleteUnsupported": "Tarixni oʻchirish ushbu ulanish tomonidan qoʻllab-quvvatlanmaydi.",
  "error.team.channelTaskCancelUnsupported":
    "Kanal vazifalarini bekor qilish ushbu ulanish tomonidan qoʻllab-quvvatlanmaydi.",
  "error.team.membersCannotDeleteChannels": "Aʼzolar kanallarni oʻchira olmaydi.",
  "error.team.membersCannotDeleteChannelHistory": "Aʼzolar kanal tarixini oʻchira olmaydi.",
  "error.team.membersCannotArchiveChannels": "Aʼzolar kanallarni arxivlay olmaydi.",
  "error.team.membersCannotRestoreChannels": "Aʼzolar kanallarni tiklay olmaydi.",
  "error.team.sharedDataUnsupported": "Umumiy maʼlumotlar ushbu ulanish tomonidan qoʻllab-quvvatlanmaydi.",
  "error.team.agentInstallUnsupported": "Agentlarni qoʻshish ushbu ulanish tomonidan qoʻllab-quvvatlanmaydi.",
  "error.team.agentHideUnsupported": "Agentlarni yashirish ushbu ulanish tomonidan qoʻllab-quvvatlanmaydi.",
  "error.team.agentColorsUnsupported": "Agent ranglari ushbu ulanish tomonidan qoʻllab-quvvatlanmaydi.",
  "error.team.agentVoicesUnsupported": "Agent ovozlari ushbu ulanish tomonidan qoʻllab-quvvatlanmaydi.",
  "error.team.voiceAudioUnsupported": "Ushbu ulanish ovozli yozuvlarni modellarga yubora olmaydi.",
  "error.team.spokenMessagesUnsupported": "Ushbu ulanish ovozli qoʻngʻiroqdan xabarlar yubora olmaydi.",
  "error.team.chatColorsUnsupported": "Chat ranglari ushbu ulanish tomonidan qoʻllab-quvvatlanmaydi.",
  "error.team.routineRunPlaceUnsupported": "Ushbu ulanish muntazam vazifa qayerda bajarilishini oʻzgartira olmaydi.",
  "error.team.routinePauseReasonsUnsupported":
    "Ushbu ulanish muntazam vazifa nima uchun toʻxtatilganini koʻrsata olmaydi.",
  "error.team.routineFailureHoldsUnsupported":
    "Ushbu ulanish OpenBot qaysi muntazam vazifalarni sekinlashtirgani yoki toʻxtatganini koʻrsata olmaydi.",
  "error.team.activeQueuesUnsupported": "Ushbu ulanish barcha agentlarning navbatlarini koʻrsata olmaydi.",
  "error.team.routinesOnceUnsupported": "Ushbu ulanish bir marta bajariladigan muntazam vazifalarni saqlay olmaydi.",
  "error.team.routineRunCommandUnsupported": "Ushbu ulanish muntazam vazifani ishga tushirish buyrugʻini bera olmaydi.",
  "error.team.routineCalendarUnsupported": "Ushbu ulanish muntazam vazifalar jadvalini yuklay olmaydi.",
  "error.team.routineCalendarInvalid": "Muntazam vazifalar jadvali soʻrovi yaroqsiz.",
  "error.team.threadQueueUnsupported": "Ushbu ulanish yon tarmoq navbatini koʻrsata olmaydi.",
  "error.team.threadRequestsUnsupported":
    "Ushbu ulanish yon tarmoqning boshqa agentlarga yuborgan soʻrovlarini koʻrsata olmaydi.",
  "error.team.hostTurnLimitsUnsupported":
    "Ushbu ulanish serverning tarmoq cheklovlarini koʻrsata olmaydi yoki oʻzgartira olmaydi.",
  "error.team.hostAgentLimitUnsupported":
    "Ushbu ulanish serverning agent cheklovini koʻrsata olmaydi yoki oʻzgartira olmaydi.",
  "error.team.usageLimitUnsupported":
    "Ushbu ulanish agentlarning foydalanish cheklovlarini koʻrsata olmaydi yoki oʻzgartira olmaydi.",
  "error.team.hermesImportUnsupported": "Ushbu ulanish serverdan Hermes profillarini import qila olmaydi.",
  "error.team.providerDetectionUnsupported": "Ushbu ulanish serverdagi model serverlari va agentlarni topa olmaydi.",
  "error.team.providerModelSourceUnsupported":
    "Ushbu ulanish provayder modellari qayerdan olinganini koʻrsata olmaydi.",
  "error.team.routineFlowStopUnsupported": "Ushbu ulanish muntazam vazifa ishga tushirishini toʻxtata olmaydi.",
  "error.team.sidebarFoldersUnsupported": "Jild ichidagi jildlar ushbu ulanish tomonidan qoʻllab-quvvatlanmaydi.",
  "error.team.libraryFoldersUnsupported": "Kutubxona jildlari ushbu ulanish tomonidan qoʻllab-quvvatlanmaydi.",
  "error.team.dashboardUnsupported": "Boshqaruv paneli ushbu ulanish tomonidan qoʻllab-quvvatlanmaydi.",
  "error.team.customWidgetsUnsupported": "Asosiy ekran vidjetlari ushbu ulanish tomonidan qoʻllab-quvvatlanmaydi.",
  "error.team.dashboardPagesUnsupported": "Boshqaruv paneli sahifalari ushbu ulanish tomonidan qoʻllab-quvvatlanmaydi.",
  "error.team.workflowFoldersUnsupported": "Ish jarayoni jildlari ushbu ulanish tomonidan qoʻllab-quvvatlanmaydi.",
  "error.team.agentNotificationLevelsUnsupported":
    "Ushbu server har bir agent uchun shaxsiy bildirishnoma darajangizni saqlay olmaydi. Uni ishlatayotgan kompyuterda OpenBot dasturini yangilang.",
  "error.team.notificationRulesUnsupported":
    "Ushbu server bildirishnoma qoidalaringizni saqlay olmaydi. Uni ishlatayotgan kompyuterda OpenBot dasturini yangilang.",
  "error.team.sidebarPinsUnsupported":
    "Ushbu server qadalgan chatlaringizni barcha qurilmalaringiz uchun saqlay olmaydi. Uni ishlatayotgan kompyuterda OpenBot dasturini yangilang.",
  "error.team.agentInstructionsUnsupported":
    "Agent koʻrsatmalarini tahrirlash ushbu ulanish tomonidan qoʻllab-quvvatlanmaydi.",
  "error.team.agentPublishUnsupported": "Agentlarni nashr etish ushbu ulanish tomonidan qoʻllab-quvvatlanmaydi.",
  "error.team.agentUpdateUnsupported": "Agentlarni yangilash ushbu ulanish tomonidan qoʻllab-quvvatlanmaydi.",
  "error.team.contextResetUnsupported": "Yangi chat boshlash ushbu ulanish tomonidan qoʻllab-quvvatlanmaydi.",
  "error.team.contextCompactUnsupported": "Kontekstni ixchamlashtirish ushbu ulanish tomonidan qoʻllab-quvvatlanmaydi.",
  "error.team.messageDeleteUnsupported": "Xabarlarni oʻchirish ushbu ulanish tomonidan qoʻllab-quvvatlanmaydi.",
  "error.team.workspaceDirectoryUnsupported": "Jildlarni koʻrsatish ushbu ulanish tomonidan qoʻllab-quvvatlanmaydi.",
  "error.team.spreadsheetCellsUnsupported":
    "Elektron jadvallarni tahrirlash ushbu ulanish tomonidan qoʻllab-quvvatlanmaydi.",
  "error.team.conversationFileSearchUnsupported": "Fayllarni qidirish ushbu ulanish tomonidan qoʻllab-quvvatlanmaydi.",
  "error.team.threadMessageSearchUnsupported":
    "Yon tarmoqlarni qidirish ushbu ulanish tomonidan qoʻllab-quvvatlanmaydi.",
  "error.team.sideQuestionUnsupported": "Yon savollar ushbu ulanish tomonidan qoʻllab-quvvatlanmaydi.",
  "error.team.liveVoiceUnsupported":
    "Ushbu server Codex jonli ovozini qoʻllab-quvvatlamaydi. Uni ishlatayotgan kompyuterda OpenBot dasturini yangilang.",
  "error.team.geminiLiveVoiceUnsupported":
    "Ushbu server Gemini jonli ovozini qoʻllab-quvvatlamaydi. Uni ishlatayotgan kompyuterda OpenBot dasturini yangilang.",
  "error.team.layeredVoiceUnsupported":
    "Bu server tezkor ovozni qoʻllab-quvvatlamaydi. Uni ishga tushirgan kompyuterda OpenBotni yangilang.",
  "error.team.voiceTranscriptionUnsupported":
    "Ushbu server ovozli kiritishni qoʻllab-quvvatlamaydi. Uni ishlatayotgan kompyuterda OpenBot dasturini yangilang.",
  "error.team.clientBrowserUnsupported":
    "Ushbu server ulashilgan Chrome varaqlarini qoʻllab-quvvatlamaydi. Uni ishlatayotgan kompyuterda OpenBot dasturini yangilang.",
  "error.team.clientBrowserCommandUnknown": "Agent endi ushbu Chrome amalini kutmayapti.",
  "error.team.clientComputerUnsupported":
    "Ushbu server ulashilgan kompyuterlarni qoʻllab-quvvatlamaydi. Uni ishlatayotgan kompyuterda OpenBot dasturini yangilang.",
  "error.team.clientComputerCommandUnknown": "Agent endi kompyuteringizdagi ushbu amalni kutmayapti.",
  "error.team.routineFlowsUnsupported":
    "Ushbu server muntazam vazifa oqimlarini qoʻllab-quvvatlamaydi. Uni ishlatayotgan kompyuterda OpenBot dasturini yangilang.",
  "error.team.routineCanvasTooLarge":
    "Ushbu muntazam vazifa chizmasi bu qurilmaga yuborish uchun juda katta. Server ishlayotgan kompyuterda muntazam vazifa koʻrsatmalarini qisqartiring.",
  "error.team.conversationPageTooLarge":
    "Ushbu suhbatdagi xabar bu qurilmaga yuborish uchun juda katta. Suhbatni server ishlayotgan kompyuterda oching.",
  "error.team.agentImportUnsupported": "Agentlarni import qilish ushbu ulanish tomonidan qoʻllab-quvvatlanmaydi.",
  "error.team.instanceTransferUnsupported": "Agentlarni koʻchirish ushbu ulanish tomonidan qoʻllab-quvvatlanmaydi.",
  "error.team.liveActivityUnsupported": "Ushbu xost telefondagi Live Activity holatini yangilay olmaydi.",
  "error.team.pushNotificationsUnsupported": "Ushbu xost telefonga bildirishnomalar yubora olmaydi.",
  "error.team.agentUpdateTargetRequired": "Yangilanadigan agentni koʻrsatish kerak.",
  "error.team.queueEditUnsupported": "Ushbu mijoz navbatni tahrirlashni qoʻllab-quvvatlamaydi.",
  "error.team.skillsUnsupported": "Koʻnikmalar ushbu ulanish tomonidan qoʻllab-quvvatlanmaydi.",
  "error.team.hostIdentityUnsupported":
    "Server identifikatsiyasini oʻzgartirish ushbu ulanish tomonidan qoʻllab-quvvatlanmaydi.",
  "error.team.hostUpdateUnsupported": "Xost yangilanishlari ushbu ulanish tomonidan qoʻllab-quvvatlanmaydi.",
  "error.team.hostTimezoneUnsupported": "Server vaqt mintaqasi ushbu ulanish tomonidan qoʻllab-quvvatlanmaydi.",
  "error.team.hostSignalHomeUnsupported": "Signal serverini tanlash ushbu ulanish tomonidan qoʻllab-quvvatlanmaydi.",
  "error.team.hostVoiceModelUnsupported":
    "Serverning nutqni tanish modeli ushbu ulanish tomonidan qoʻllab-quvvatlanmaydi.",
  "error.team.hostRestartUnsupported": "Serverni qayta ishga tushirish ushbu ulanish tomonidan qoʻllab-quvvatlanmaydi.",
  "error.team.ownerTransferUnsupported": "Egalikni topshirish ushbu server tomonidan qoʻllab-quvvatlanmaydi.",
  "error.team.hostKeyRotationUnsupported":
    "Server kalitlarini oʻzgartirish ushbu ulanish tomonidan qoʻllab-quvvatlanmaydi.",
  "error.team.localServersUnsupported": "Ushbu kompyuterdagi serverlar bu ulanish tomonidan qoʻllab-quvvatlanmaydi.",
  "error.team.routineResultsUnsupported": "Muntazam vazifa manzillari ushbu ulanish tomonidan qoʻllab-quvvatlanmaydi.",
  "error.team.agentSkillLimitUnsupported":
    "Agent koʻnikmalari cheklovi ushbu ulanish tomonidan qoʻllab-quvvatlanmaydi.",
  "error.team.newAgentSkillsUnsupported":
    "Yangi agentlar uchun koʻnikmalar ushbu ulanish tomonidan qoʻllab-quvvatlanmaydi.",
  "error.team.agentMemoryLimitUnsupported": "Agent xotirasi cheklovi ushbu ulanish tomonidan qoʻllab-quvvatlanmaydi.",
  "error.team.retentionUnsupported":
    "Maʼlumotlarni saqlash muddati sozlamalari ushbu ulanish tomonidan qoʻllab-quvvatlanmaydi.",
  "error.team.agentMemoryArchiveUnsupported": "Ushbu server xotiralarni arxivlay olmaydi. Serverni yangilang.",
  "error.team.agentFoldersUnsupported": "Agent jildlari ushbu ulanish tomonidan qoʻllab-quvvatlanmaydi.",
  "error.team.channelFoldersUnsupported": "Kanal jildlari ushbu ulanish tomonidan qoʻllab-quvvatlanmaydi.",
  "error.team.folderUnavailable": "Ushbu jild xost kompyuterida mavjud emas.",
  "error.team.memoryReviewUnsupported": "Xotirani koʻrib chiqish ushbu ulanish tomonidan qoʻllab-quvvatlanmaydi.",
  "error.team.skillLearningUnsupported": "Koʻnikmalarni oʻrganish ushbu ulanish tomonidan qoʻllab-quvvatlanmaydi.",
  "error.team.browsingMemoryUnsupported":
    "Brauzer faoliyatidan oʻrganish ushbu ulanish tomonidan qoʻllab-quvvatlanmaydi.",
  "error.team.promptCacheTtlUnsupported": "Soʻrov keshi vaqti ushbu ulanish tomonidan qoʻllab-quvvatlanmaydi.",
  "error.team.claudeUserSetupUnsupported": "Ushbu ulanish Claude Code sozlash tugmachasini qoʻllab-quvvatlamaydi.",
  "error.team.claudeCompactWindowUnsupported": "Ushbu ulanish Claude ixchamlashtirish hajmini qoʻllab-quvvatlamaydi.",
  "error.team.contextCompactionSizesUnsupported":
    "Ushbu ulanish ushbu provayder uchun ixchamlashtirish hajmini qoʻllab-quvvatlamaydi.",
  "error.team.cacheExpiryCompactionUnsupported":
    "Ushbu ulanish kesh muddati tugashidan oldin ixchamlashtirishni qoʻllab-quvvatlamaydi.",
  "error.team.appStudioUnsupported": "Ushbu ulanish App Studio sozlamasini qoʻllab-quvvatlamaydi.",
  "error.team.backgroundCompactionUnsupported": "Ushbu ulanish fon ixchamlashtirishini qoʻllab-quvvatlamaydi.",
  "error.team.promptSuggestionsUnsupported": "Ushbu ulanish keyingi xabar takliflarini qoʻllab-quvvatlamaydi.",
  "error.team.mediaApprovalCreditsUnsupported": "Ushbu ulanish kredit tasdiqlash cheklovini qoʻllab-quvvatlamaydi.",
  "error.team.mediaApprovalCreditsInvalid": "0 dan 100,000 gacha boʻlgan butun kreditlar sonini kiriting.",
  "error.team.googleAppsUsageUnsupported": "Ushbu ulanish Google ilovalaridan foydalanishni qoʻllab-quvvatlamaydi.",
  "error.team.googleAppsLimitInvalid":
    "0 dan 100,000 gacha boʻlgan butun kreditlar sonini kiriting yoki cheklovni oʻchiring.",
  "error.team.providerEnvironmentUnsupported": "Ushbu ulanish provayder oʻzgaruvchilarini qoʻllab-quvvatlamaydi.",
  "error.team.modelVisibilityUnsupported": "Modellar roʻyxati ushbu ulanish tomonidan qoʻllab-quvvatlanmaydi.",
  "error.team.providerDefaultUnsupported": "Standart provayder ushbu ulanish tomonidan qoʻllab-quvvatlanmaydi.",
  "error.team.agentAccessUnsupported": "Rollar ushbu ulanish tomonidan qoʻllab-quvvatlanmaydi.",
  "error.team.agentAccessStale": "Kimdir rollarni oʻzgartirdi. Ularni qayta ochib, oʻzgartirishingizni kiriting.",
  "error.team.serverAuditUnsupported": "Audit jurnali ushbu ulanish tomonidan qoʻllab-quvvatlanmaydi.",
  "error.team.agentViewOnly": "Siz ushbu agentni faqat koʻrishingiz mumkin.",
  "error.team.agentManageDenied": "Siz ushbu agentni oʻzgartira olmaysiz.",
  "error.team.attachmentNameRequired": "Xavfsiz biriktirma nomi talab qilinadi.",
  "error.team.attachmentNotFound": "Biriktirma topilmadi.",
  "error.team.sharedFileTooLarge": "Umumiy fayl 100 MB chegarasidan oshib ketdi.",
  "error.team.workspaceFileTooLarge": "Ish maydoni fayli 100 MB chegarasidan oshib ketdi.",
  "error.team.browserViewUnavailable": "Jonli brauzer koʻrinishi mavjud emas.",
  "error.team.browserSessionNotFound": "Brauzer koʻrinishi seansi topilmadi.",
  "error.team.mcpUnsupported": "MCP serverlari ushbu ulanish tomonidan qoʻllab-quvvatlanmaydi.",
  "error.team.mcpServerListNeedsUpdate":
    "Ushbu serverda {limit} tadan ortiq MCP serveridan foydalanish uchun ushbu qurilmada OpenBot dasturini yangilang.",
  "error.team.providerAccountListNeedsUpdate":
    "Ushbu serverda bitta provayderning {limit} tadan ortiq hisobidan foydalanish uchun ushbu qurilmada OpenBot dasturini yangilang.",
  "error.team.storageUnsupported": "Xotira maydoni ushbu ulanish tomonidan qoʻllab-quvvatlanmaydi.",
  "error.team.machineResourcesUnsupported":
    "Kompyuter resurslaridan foydalanish ushbu ulanish tomonidan qoʻllab-quvvatlanmaydi.",
  "error.team.machineAlertMemberInvalid":
    "Faqat ushbu serverning egasi yoki maʼmuri tizim ogohlantirishlarini olishi mumkin.",
  "error.team.hostedSitesUnsupported": "Saytlar ushbu ulanish tomonidan qoʻllab-quvvatlanmaydi.",
  "error.team.hostedSitesUnregistered":
    "Ushbu server OpenBot tizimida roʻyxatdan oʻtmagan, shuning uchun uning saytlari yoʻq.",
  "error.team.hostedSiteNotFound": "Sayt topilmadi.",
  "error.team.markUnreadUnsupported": "Ushbu mijoz suhbatlarni oʻqilmagan deb belgilashni qoʻllab-quvvatlamaydi.",
  "error.team.inviteServiceUnavailable": "Taklifnoma xizmati mavjud emas.",
  "error.team.logoNotFound": "Server logotipi topilmadi.",
  "error.team.updateRequired": "Yangilash talab qilinadi.",
  "error.team.defaultProviderRequiresV4": "Xostning standart provayderi uchun Team API v4 talab qilinadi.",
  "error.team.newAgentProviderLocalOnly":
    "Yangi agent faqat xost ishlata oladigan provayderda boshlanadi. Xostning standart provayderini oʻzgartiring.",
  "error.team.hostAnalyticsUnsupported": "Xost tahlili ushbu mijoz tomonidan qoʻllab-quvvatlanmaydi.",
  "error.team.profileGenerationUnsupported": "Profil yaratish ushbu mijoz tomonidan qoʻllab-quvvatlanmaydi.",
  "error.team.searchQueryRequired": "Yaroqli qidiruv soʻrovi talab qilinadi.",
  "error.team.agentAnalyticsUnsupported": "Agent tahlili ushbu mijoz tomonidan qoʻllab-quvvatlanmaydi.",
  "error.team.serverRecapUnsupported": "OpenBot bilan yilingiz ushbu mijoz tomonidan qoʻllab-quvvatlanmaydi.",
  "error.team.serverRecapUnavailable": "OpenBot bilan yilingiz ushbu yil uchun mavjud emas.",
  "error.team.membersCannotDeleteAgents": "Aʼzolar agentlarni oʻchira olmaydi.",
  "error.team.membersCannotHideAgents": "Aʼzolar agentlarni yashira olmaydi yoki tiklay olmaydi.",
  "error.team.avatarType": "PNG, JPEG yoki WebP rasmini tanlang.",
  "error.team.avatarNotFound": "Agent avatari topilmadi.",
  "error.team.secureAuthUnsupported": "Xavfsiz autentifikatsiya ushbu mijoz tomonidan qoʻllab-quvvatlanmaydi.",
  "error.team.agentSettingsUnsupported": "Agent sozlamalari ushbu ulanish tomonidan qoʻllab-quvvatlanmaydi.",
  "error.team.adminRequired": "Maʼmur ruxsati talab qilinadi.",
  "error.team.mcpAccessStale":
    "Kimdir ushbu MCP serveriga kirish huquqini oʻzgartirdi. Oʻzgartirishingizni qayta kiriting.",
  "error.team.mcpServerNotYours": "Ushbu MCP serverini faqat uni qoʻshgan shaxs yoki maʼmur oʻzgartira oladi.",
  "error.team.ownerRequired": "Buni faqat ushbu server egasi bajara oladi.",
  "error.team.requestTooLarge": "Soʻrov matni juda katta.",
  "error.team.signInRelayUnsupported":
    "Ushbu server kirishlarni yoʻnaltira olmaydi. Xostda OpenBot dasturini yangilang.",
  "error.team.connectorsUnsupported":
    "Ushbu server oʻz ulanishlarini bu yerdan boshqara olmaydi. Xostda OpenBot dasturini yangilang.",
  "error.team.vaultUnsupported":
    "Ushbu server oʻz Omborini bu yerdan ocha olmaydi. Xostda OpenBot dasturini yangilang.",
  "error.team.vaultResetReadable": "Ushbu serverdagi Omborni oʻqish mumkin, shuning uchun u tiklanmadi.",
  "error.team.discordAccessUnsupported":
    "Ushbu server Discord rollarini oʻrnata olmaydi. Undagi OpenBot dasturini yangilang.",
  "error.team.connectorPageRefused": "Server OpenBot ochmaydigan sahifani yubordi.",
  "error.team.signInRelayUnknown": "Bu kirish tugagan yoki mavjud emas.",
  "error.team.signInRelayUsed": "Bu kirish allaqachon yuborilgan.",
  "error.team.signInRelayMismatch": "Bu manzil ushbu kirishga tegishli emas.",
  "error.team.signInRelayLinkUnknown": "Ushbu serverdagi hech bir agent bu kirish havolasini koʻrsatmagan.",
  "error.team.hostSharedInstructionsUnsupported":
    "Men haqimda va qoidalar ushbu ulanish tomonidan qoʻllab-quvvatlanmaydi.",
  "error.team.hostPersonalityUnsupported": "Server xarakteri ushbu ulanish tomonidan qoʻllab-quvvatlanmaydi.",
  "error.team.agentWaitsUnsupported": "Ochiq kutishlar ushbu ulanish tomonidan qoʻllab-quvvatlanmaydi.",
  "error.team.pendingApprovalUnsupported": "Toʻliq tasdiqlashni oʻqish ushbu ulanish tomonidan qoʻllab-quvvatlanmaydi.",
  "error.team.pendingPromptsUnsupported": "Ochiq savollarni oʻqish ushbu ulanish tomonidan qoʻllab-quvvatlanmaydi.",
  "error.team.attentionQueueUnsupported":
    "Sizning eʼtiboringizni kutayotgan narsalar roʻyxatini oʻqish ushbu ulanish tomonidan qoʻllab-quvvatlanmaydi.",
  "error.team.phoneFeedbackUnsupported":
    "Telefon ilovasidan hisobot yuborish ushbu ulanish tomonidan qoʻllab-quvvatlanmaydi.",
  "error.team.messagePinsUnsupported": "Qadalgan xabarlar ushbu ulanish tomonidan qoʻllab-quvvatlanmaydi.",
  "error.team.queuedMessageThreadUnsupported":
    "Navbatdagi xabarni yangi tarmoq sifatida ishga tushirish ushbu ulanish tomonidan qoʻllab-quvvatlanmaydi.",
  "error.team.backgroundProcessesUnsupported": "Fon jarayonlari ushbu ulanish tomonidan qoʻllab-quvvatlanmaydi.",
  "error.team.providerUseUnsupported":
    "Provayderlarni yoqish va oʻchirish ushbu ulanish tomonidan qoʻllab-quvvatlanmaydi.",
  "error.team.providerUseInvalid": "Ushbu provayderda yoqish/oʻchirish tugmachasi yoʻq.",
  "error.team.mediaApprovalChoiceUnsupported":
    "Ushbu server media tasdiqlashlarida model tanlashni qoʻllab-quvvatlamaydi. Serverda OpenBot dasturini yangilang.",
  "error.team.mediaApprovalChoiceInvalid": "Media tasdiqlash tanlovi yaroqsiz.",
  "error.team.remoteChatContentUnsupported":
    "Masofaviy tarkib sozlamasi ushbu ulanish tomonidan qoʻllab-quvvatlanmaydi. Serverda OpenBot dasturini yangilang.",
  "error.team.remoteChatContentRequired": "Masofaviy tarkib sozlamasi yoqilgan yoki oʻchirilgan boʻlishi kerak.",
  "error.team.turnRetryUnsupported":
    "Ushbu server bosqichni qayta urina olmaydi. Serverda OpenBot dasturini yangilang.",
  "error.team.retryModelInvalid": "Qayta urinish modeli yaroqsiz.",
} as const satisfies PartialTranslation<typeof source>;
