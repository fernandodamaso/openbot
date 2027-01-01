import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/status/agent";

export const messages = {
  "status.agent.followUpsFailedTitle": "{pull} boʻyicha tekshiruvlarni tuzating",
  "status.agent.followUpsFailedReason": "Soʻnggi kommitda GitHub tekshiruvi muvaffaqiyatsiz tugadi.",
  "status.agent.followUpsMeetingReason": "{people} bilan",
  "status.agent.mcpAppSignInPage":
    "ChatGPTdagi {name} qayta kirishingizni soʻrayapti. [ChatGPTda qayta ulang]({url}), soʻng Davom etish tugmasini bosing.",
  "status.agent.mcpAppPermissionsPage":
    "ChatGPTdagi {name} ushbu soʻrov uchun qoʻshimcha ruxsatlarni talab qiladi. [ChatGPTda qayta ulang]({url}), soʻng Davom etish tugmasini bosing.",
  "status.agent.mcpAppConnectPage":
    "{name} ChatGPTga ulanmagan. [ChatGPTda ulang]({url}), soʻng Davom etish tugmasini bosing.",
  "status.agent.mcpAppStillRefused":
    "ChatGPT oxirgi urinishdan keyin ham {name} ni rad etmoqda. {detail} Agar buni allaqachon qilgan boʻlsangiz, Kirmaslik tugmasini tanlang.",
  "status.agent.mcpSignInPage":
    "{name} `{address}` manzilida kirishingizni soʻrayapti. [Kirish]({url}), soʻng Davom etish tugmasini bosing.",
  "status.agent.mcpSignInPageDoneDetail": "Agent soʻrovni qayta urinib koʻradi.",
  "status.agent.mcpSignInPageDecline": "Kirmaslik",
  "status.agent.mcpSignInPageDeclineDetail": "Soʻrov toʻxtaydi.",
  "status.agent.mcpToolApproval": "{app} ilovasidan foydalanish: {tool}",
  "status.agent.elicitationMoreOptions": "Boshqa variantlar: {options}. Tanlash uchun uni javobingiz sifatida yozing.",
  "status.agent.choiceLimit": { one: "Faqat {count} tasini tanlang.", other: "Koʻpi bilan {count} tasini tanlang." },
  "status.agent.mcpConsentAllowOnce": "Bir marta ruxsat berish",
  "status.agent.mcpConsentAllowOnceDetail": "Ushbu {name} soʻroviga ruxsat berish.",
  "status.agent.mcpConsentAllowAlways": "Doim ruxsat berish",
  "status.agent.mcpConsentAllowAlwaysDetail": "Kelgusi {name} soʻrovlari uchun ushbu ruxsatni eslab qolish.",
  "status.agent.mcpConsentAllowAlwaysToolDetail":
    "Bu vosita uchun qayta soʻramaslik. Boshqa {name} vositalari baribir soʻrashi mumkin.",
  "status.agent.mcpConsentDecline": "Ruxsat bermaslik",
  "status.agent.mcpConsentDeclineDetail": "Kirishni bloklangan holda qoldirish.",
  "status.agent.appConsentQuestion": "{name} uchun {app} ilovasidan foydalanishga ruxsat berilsinmi?",
  "status.agent.appConsentAllowOnceDetail": "Faqat shu safar.",
  "status.agent.appConsentDeclineDetail": "Bu bajarilmaydi.",
  "status.agent.planApprovalHeader": "Rejani tasdiqlash",
  "status.agent.planApprovalEmpty": "Agent reja yozmadi.",
  "status.agent.planApprovalDetail":
    "Agent amalga oshirishi uchun rejani tasdiqlang. Uni oʻzgartirish uchun nimani oʻzgartirish kerakligini yozing.",
  "status.agent.planApproveDetail": "Agent rejani amalga oshirishni boshlaydi.",
  "status.agent.planStop": "Rejalashtirishni toʻxtatish",
  "status.agent.planStopDetail": "Reja rejimi oʻchadi va agent keyingi xabaringizni kutadi.",
  "status.agent.claudeWriteOutside":
    "Agent ish maydoni, umumiy jild va vaqtinchalik jildlardan tashqaridagi {path} manziliga yozish.",
  "status.agent.contextCleared": "Kontekst tozalandi. Yangi chat shu yerdan boshlanadi.",
  "status.agent.instructionsChanged": "Oʻz koʻrsatmalarini yangiladi",
  "status.agent.modelSwitchedForLimit": "Foydalanish limitiga yetildi. {model} modeliga oʻtildi.",
  "status.agent.modelSwitchedForLimitStartedWork":
    "Ish boshlanganidan keyin foydalanish limitiga yetildi, shuning uchun zaxira tartibidagi birinchi mavjud model — {model} da davom etdi.",
  "status.agent.modelSwitchedForLowUsage":
    "{previous} da {percent}% yoki undan kam foydalanish qoldi. {model} modeliga oʻtildi.",
  "status.agent.modelReturnedWithoutBackup": "Tayyor zaxira modeli yoʻq. {model} modeliga qaytildi.",
  "status.agent.modelReturnedAfterLimit": "Foydalanish limiti tugadi. {model} modeliga qaytildi.",
  "status.agent.modelTriedAfterLimit":
    "Qayta sinab koʻrish uchun {model} modeliga qaytildi. Provayder foydalanish limiti tugagan-tugamaganini koʻrsatmadi.",
  "status.agent.routineSkippedRunOpen": "Oʻtkazib yuborildi: oldingi ishga tushirish hali tugamagan edi",
  "status.agent.routineSkippedRunQueued": "Oʻtkazib yuborildi: oldingi ishga tushirish hali navbatda kutmoqda",
  "status.agent.routineSkippedRunWaitsOtherWork":
    "Oʻtkazib yuborildi: oldingi ishga tushirish agentning boshqa ishi tugashini kutmoqda",
  "status.agent.routineSkippedRunWaitsUsageLimit":
    "Oʻtkazib yuborildi: oldingi ishga tushirish foydalanish limiti tugashini kutmoqda",
  "status.agent.routineSkippedRunWaitsSignIn":
    "Oʻtkazib yuborildi: oldingi ishga tushirish provayderga kirishni kutmoqda",
  "status.agent.routineSkippedRunWaitsComputer":
    "Oʻtkazib yuborildi: oldingi ishga tushirish OpenBot ishlayotgan kompyuterda boʻsh quvvatni kutmoqda",
  "status.agent.routineSkippedRunWaitsProvider":
    "Oʻtkazib yuborildi: oldingi ishga tushirish provayder ishga tushishini kutmoqda",
  "status.agent.routineSkippedUsageLimit": "Oʻtkazib yuborildi: foydalanish limitiga yetildi",
  "status.agent.routineSkippedTooLate":
    "Oʻtkazib yuborildi: bu ishga tushirish boshlanishidan oldin keyingi vaqt oraligʻi keldi",
  "status.agent.routineSkippedNotRunning": "Oʻtkazib yuborildi: OpenBot ishlamayotgan edi",
  "status.agent.routineSkippedFailures":
    "Oʻtkazib yuborildi: oxirgi ishga tushirishlar xatoga uchragani uchun OpenBot bu muntazam vazifani kamroq ishga tushiradi",
  "status.agent.routinePausedNotice":
    "Ishga tushirishlari ketma-ket xatoga uchragani uchun OpenBot “{name}” muntazam vazifasini toʻxtatib turdi.",
  "status.agent.routinePausedAlert":
    "Ishga tushirishlari ketma-ket xatoga uchragani uchun OpenBot bitta muntazam vazifani toʻxtatib turdi.",
  "status.agent.routinePausedHold":
    "Ishga tushirishlari ketma-ket xatoga uchragani uchun OpenBot ushbu muntazam vazifani toʻxtatib turdi.",
  "status.agent.routineSlowedHold":
    "Oxirgi ishga tushirishlari xatoga uchragani uchun OpenBot ushbu muntazam vazifani kamroq ishga tushiradi.",
  "status.agent.routineSlowedNext": "Keyingi ishga tushirish: {time}.",
  "status.agent.routineCauseSignIn": "AI provayderi qayta kirishingizni talab qilmoqda.",
  "status.agent.routineCauseBilling": "AI provayderi hisobida kreditlar yoki faol tarif yoʻq.",
  "status.agent.routineCauseModel": "AI modeli mavjud emas.",
  "status.agent.routineCauseTemporary": "AI provayderi javob bermadi yoki foydalanish limitiga yetildi.",
  "status.agent.routineCauseReported": "Agent vazifani bajara olmaganini bildirdi.",
  "status.agent.routineCauseOther": "Oxirgi xato ishga tushirish tarixida koʻrsatilgan.",
  "status.agent.routineFixSignIn": "Kiring va OpenBot muntazam vazifani qayta ishga tushiradi.",
  "status.agent.routineFixModel":
    "Boshqa provayder yoki modelni tanlang va OpenBot muntazam vazifani qayta ishga tushiradi.",
  "status.agent.routineFixOpen": "Muntazam vazifani oching, muammoni tuzating va uni qayta yoqing.",
  "status.agent.routineFixResume": "Provayder ishlagach, muntazam vazifani qayta yoqing.",
  "status.agent.routineActionSignIn": "Kirish",
  "status.agent.routineActionModel": "Modelni almashtirish",
  "status.agent.routineActionOpen": "Muntazam vazifani ochish",
  "status.agent.routineActionResume": "Qayta yoqish",
  "status.agent.modelSwitchedForError": "Provayder xatosi. {model} modeliga oʻtildi.",
  "status.agent.modelSwitchedForErrorReason": "Provayder xatosidan keyin {model} modeliga oʻtildi: {reason}",
  "status.agent.modelSwitchCauseOutputLimit": "Modelning javobi uch marta chiqish limitidan uzun boʻldi.",
  "status.agent.modelSwitchCauseContextFull":
    "Ushbu chat modelning kontekst oynasini toʻldirdi, shuning uchun modelda javob berish uchun joy qolmadi.",
  "status.agent.modelSwitchCauseStalled": "{provider} javob berishni toʻxtatdi.",
  "status.agent.modelSwitchCauseConnectionLost": "{provider} ulanishini yoʻqotdi.",
  "status.agent.modelSwitchCauseGeminiLimit":
    "Tezlik limiti yoki tarif kvotasiga yetilgani uchun Gemini soʻrovni rad etdi.",
  "status.agent.modelSwitchCauseGeminiKeyLimit":
    "Saqlangan Gemini API kalitingiz tezlik limiti yoki kvotasiga yetgani uchun Gemini soʻrovni rad etdi.",
  "status.agent.modelSwitchCauseGeminiCapacity": "Googleda oldingi model uchun boʻsh quvvat qolmadi.",
  "status.agent.modelSwitchCauseGeminiModelUnavailable": "Gemini oldingi modeldan foydalana olmadi.",
  "status.agent.modelSwitchCauseGeminiServiceFailure": "Googlening Gemini xizmati soʻrovni bajara olmadi.",
  "status.agent.modelSwitchCauseGeminiSignInRefused": "Google ushbu soʻrov uchun Gemini kirishini qabul qilmadi.",
  "status.agent.modelSwitchCauseGeminiKeyRefused": "Gemini saqlangan API kalitini rad etdi.",
  "status.agent.modelSwitchCauseGeminiVerification":
    "Gemini javob berishi uchun Google hisobingizni tasdiqlashi kerak.",
  "status.agent.modelSwitchCauseGeminiLocation":
    "Google ushbu agent ishlayotgan kompyuterning tarmoq joylashuvidan Gemini ishlashiga ruxsat bermaydi.",
  "status.agent.modelSwitchedForNoAnswer": "{previous} qadamni javobsiz yakunladi. {model} modeliga oʻtildi.",
  "status.agent.modelSwitchedForSpentBalance":
    "{previous} da kreditlar qolmadi. {model} modeliga oʻtildi. Undan qayta foydalanish uchun kredit qoʻshing va uni tanlang.",
  "status.agent.modelSwitchedForSpentKey":
    "Saqlangan Gemini API kalitingizda kreditlar qolmadi. {model} modeliga oʻtildi. Google tarifingiz oʻrniga ushbu kalit ishlatilmoqda. Kalitga kredit qoʻshing yoki Google tarifingizdan foydalanish uchun Sozlamalarda kalitni oʻchiring. Soʻng {previous} ni qayta tanlang.",
  "status.agent.modelSwitchedForDisabledAccount":
    "Google ushbu Google hisobini Gemini uchun oʻchirib qoʻydi. {model} modeliga oʻtildi. Googledan hisobni qayta yoqishni soʻrash uchun: {link}",
  "status.agent.modelSwitchedForNoLicense":
    "Google hisobingiz {previous} dan foydalana olmasligini bildirdi. {model} modeliga oʻtildi. Qayta sinab koʻrish uchun uni tanlang.",
  "status.agent.modelReturnedAfterError": "Provayder xatosidan keyin {model} modeliga qaytildi.",
  "status.agent.modelReturnedWhenListed": "{model} yana mavjud. Unga qaytildi.",
  "status.agent.modelSwitchedForRemovedModel": "{previous} endi mavjud emas. {model} modeliga oʻtildi.",
  "status.agent.marketplaceSuggested": "Marketplace ilovasi taklif qilindi: {app}.",
  "status.agent.settingShown": "Sozlama koʻrsatildi: {setting}.",
  "status.agent.channelMemberAdded": "{agent} {member} ni kanalga qoʻshdi. Buni {person} soʻradi.",
  "status.agent.channelMemberRemoved": "{agent} {member} ni kanaldan oʻchirdi. Buni {person} soʻradi.",
  "status.agent.channelInstructionsChanged": "{agent} kanal koʻrsatmalarini oʻzgartirdi. Buni {person} soʻradi.",
  "status.agent.channelRoutineCreated": "{agent} {routine} muntazam vazifasini yaratdi. Buni {person} soʻradi.",
  "status.agent.channelRoutineUpdated": "{agent} {routine} muntazam vazifasini oʻzgartirdi. Buni {person} soʻradi.",
  "status.agent.channelRoutineDeleted": "{agent} {routine} muntazam vazifasini oʻchirdi. Buni {person} soʻradi.",
  "status.agent.channelTaskCancelled":
    "{agent} “{task}” vazifasini va uning quyi vazifalarini bekor qildi. Buni {person} soʻradi.",
  "status.agent.screenCaptureScreen": "Asosiy ekranni suratga olish va rasmni agent modeliga yuborish.",
  "status.agent.screenCaptureChannel":
    "Rasm {channel} kanalida koʻrsatiladi va kanalni oʻqiydigan ushbu serverning har bir aʼzosi uni koʻra oladi.",
  "status.agent.creditImageApproval": "{model} yordamida rasm yaratish. Bunga {credits} kredit sarflanadi.",
  "status.agent.creditVideoApproval": "{model} yordamida video yaratish. Bunga {credits} kredit sarflanadi.",
  "status.agent.creditMediaChannel":
    "Natija {channel} kanalida koʻrsatiladi va kanalni oʻqiydigan ushbu serverning har bir aʼzosi uni koʻra oladi.",
  "status.agent.creditVideoLateShown": "Siz boshlagan video tayyor va chatda koʻrsatildi.",
  "status.agent.creditImageLateShown": "Siz boshlagan rasm tayyor va chatda koʻrsatildi.",
  "status.agent.creditMediaLateFile": "Uning fayli: {file}",
  "status.agent.creditMediaLateFailed": "Siz boshlagan video yoki rasm yaratilmadi. {reason}",
  "status.agent.creditsHoldBalance": "Bunga {credits} kredit sarflanadi, balans esa {balance} kredit.",
  "status.agent.creditsHoldPaidOnly":
    "Bunga {credits} kredit sarflanadi, balans esa {balance} kredit. {model} bepul kreditlarni ({free}) qabul qilmaydi.",
  "status.agent.creditsHoldAgentsOff": "Ushbu serverdagi agentlar kreditlardan foydalana olmaydi.",
  "status.agent.screenCapturePermissionNext": "Keyin macOS OpenBot uchun Ekranni yozib olishga ruxsat soʻrashi mumkin.",
  "status.agent.screenCaptureDisplay": "{name} ekranini suratga olish va rasmni agent modeliga yuborish.",
  "status.agent.screenCaptureWindow": "{name} oynasini suratga olish va rasmni agent modeliga yuborish.",
  "status.agent.screenCaptureRegion":
    "{x}, {y}, {width} × {height} nuqtadagi ekran maydonini suratga olish va rasmni agent modeliga yuborish.",
  "status.agent.vaultCardPayment":
    "Saqlangan {card} kartasi bilan {site} saytiga {amount} toʻlash: {item}. Tasdiqlaganingizdan soʻng agentlar karta limitlari doirasida ushbu saytda bu kartadan foydalana oladi. Saytni Server sozlamalari > Ombor boʻlimidan oʻchirishingiz mumkin.",
  "status.agent.vaultCardFillNoAmount":
    "{site} saytida saqlangan {card} kartasini kiritish. Sahifada summa koʻrsatilmagan. Tasdiqlaganingizdan soʻng agentlar karta limitlari doirasida ushbu saytda bu kartadan foydalana oladi. Saytni Server sozlamalari > Ombor boʻlimidan oʻchirishingiz mumkin.",
  "status.agent.vaultCardUsed": "{site} saytida {amount} uchun {card} kartasi kiritildi: {item}",
  "status.agent.solveSecurityCheck":
    "Ushbu agentga {site} saytining xavfsizlik tekshiruvlarini (CAPTCHA) yechishga ruxsat bering. Ruxsat berganingizdan soʻng u buni keyingi vazifalar va muntazam vazifalarda ham bajaradi. Toʻxtatish uchun agent sozlamalarida {site} xotirasini oʻchiring. Tekshiruvni oʻzingiz yechish uchun rad eting.",
  "status.agent.reportProblem":
    "Bu ilova versiyasi va tizimingiz bilan birga ommaviy GitHub muammosiga aylanadi. Ismingiz koʻrsatilmaydi.",
  "status.agent.reportPhoneProblem":
    "Bu ilova versiyasi, tizimingiz hamda telefoningiz versiyasi, tizimi va yordam jurnali bilan birga ommaviy GitHub muammosiga aylanadi. Ismingiz koʻrsatilmaydi.",
  "status.agent.sendIdea": "Bu ommaviy GitHub muammosiga aylanadi. Ismingiz koʻrsatilmaydi.",
  "status.agent.feedbackRecentErrors": "Chatdagi soʻnggi xatolar:",
  "status.agent.feedbackSameAs": "#{issue} muammosiga qoʻshiladi",
  "status.agent.feedbackError":
    "OpenBot yordam xizmati #{issue} muammosi boʻyicha soʻrayapti. Qanday xato koʻrdingiz? Tafsilot qoʻshish uchun shu yerda javob bering.",
  "status.agent.feedbackFrequency":
    "OpenBot yordam xizmati #{issue} muammosi boʻyicha soʻrayapti. Bu qanchalik tez-tez sodir boʻladi? Tafsilot qoʻshish uchun shu yerda javob bering.",
  "status.agent.feedbackRecovery":
    "OpenBot yordam xizmati #{issue} muammosi boʻyicha soʻrayapti. Davom etishga uringaningizda nima boʻldi? Tafsilot qoʻshish uchun shu yerda javob bering.",
  "status.agent.feedbackRegression":
    "OpenBot yordam xizmati #{issue} muammosi boʻyicha soʻrayapti. Bu oxirgi marta qaysi versiyada ishlagan edi? Tafsilot qoʻshish uchun shu yerda javob bering.",
  "status.agent.feedbackSteps":
    "OpenBot yordam xizmati #{issue} muammosi boʻyicha soʻrayapti. Muammodan oldin nima qilgan edingiz? Tafsilot qoʻshish uchun shu yerda javob bering.",
  "status.agent.feedbackSurface":
    "OpenBot yordam xizmati #{issue} muammosi boʻyicha soʻrayapti. Bu kompyuter ilovasida, vebda yoki telefonda sodir boʻldimi? Tafsilot qoʻshish uchun shu yerda javob bering.",
  "status.agent.feedbackKnown": "OpenBot jamoasiga yuborildi: {title}\nAllaqachon xabar berilgan",
  "status.agent.feedbackKnownIssue": "OpenBot jamoasiga yuborildi: {title}\n#{issue} muammosida kuzatilmoqda",
  "status.agent.feedbackDone": "OpenBot jamoasiga yuborildi: {title}\nTayyor",
  "status.agent.feedbackDoneVersion": "OpenBot jamoasiga yuborildi: {title}\nOpenBot {version} versiyasida tayyor",
  "status.agent.feedbackSent": "OpenBot jamoasiga yuborildi: {title}",
  "status.agent.feedbackWithdrawn": "GitHubdan oʻchirildi: {title}",
  "status.agent.feedbackWithdrawCommand": "#{issue} hisobotini GitHubdan oʻchirish",
  "status.agent.feedbackWithdrawReason":
    "Hamma GitHubda ushbu hisobotga kirish huquqini yoʻqotadi. Buni bekor qilib boʻlmaydi. Tuzatish uchun agent yangilangan hisobot yuborishi mumkin.",
  "status.agent.feedbackWithdrawing": "Hisobotingiz GitHubdan oʻchirilmoqda…",
  "status.agent.serverInstallCommand":
    "Boshqa kompyuterda OpenBotni {name} serveri sifatida oʻrnatadigan va hisobingizga kiritadigan bir martalik buyruq yarating. Agent uni oʻsha yerda ishga tushiradi.",
  "status.agent.serverInstallCard": "{name} serveri uchun oʻrnatish buyrugʻi",
  "status.agent.browserProfileNamed":
    "{agents} agentlarini {profile} brauzer profiliga koʻchirish. Ular uning kirish maʼlumotlari va kukilarini oladi. Ochiq varaqlari yopiladi.",
  "status.agent.commitCoAuthorOff":
    "Barcha agentlarning kommitlariga OpenBotni hammuallif sifatida qoʻshishni toʻxtatish.",
  "status.agent.commitCoAuthorOn": "Barcha agentlarning kommitlariga OpenBotni yana hammuallif sifatida qoʻshish.",
  "status.agent.whatsappReadOnly":
    "{number} WhatsApp raqamida {place} ni faqat oʻqish rejimiga oʻtkazish. OpenBot uni oʻqishda davom etadi, ammo u yerda yozmaydi va javob bermaydi.",
  "status.agent.browserProfileNew":
    "Yangi {profile} brauzer profilini yaratish va {agents} agentlarini unga koʻchirish. Unda kirish maʼlumotlari yoʻq. Ochiq varaqlari yopiladi.",
  "status.agent.browserProfileShared":
    "{agents} agentlarini umumiy brauzer profiliga koʻchirish. Ular uning kirish maʼlumotlari va kukilarini oladi. Ochiq varaqlari yopiladi.",
  "status.agent.browserProfileOwn":
    "{agents} agentlarining har biriga alohida brauzer profili berish. Ochiq varaqlari yopiladi.",
  "status.agent.addFolders": "{agent} agentiga {folders} ichidagi fayllarni oʻzgartirishga ruxsat berish.",
  "status.agent.newAgentFolders":
    "{agent} agentini yaratish va unga {folders} ichidagi fayllarni oʻzgartirishga ruxsat berish.",
  "status.agent.feedbackPreparing": "Fikr-mulohazangiz tayyorlanmoqda…",
  "status.agent.feedbackSending": "Fikr-mulohazangiz OpenBot jamoasiga yuborilmoqda…",
  "status.agent.workflowCreate": "{title} ish jarayonini koʻrsatilgan bosqichlar bilan yaratish.",
  "status.agent.workflowChange": "{title} ish jarayonini roʻyxatdagidek oʻzgartirish.",
  "status.agent.workflowDelete":
    "{title} ish jarayonini barcha ishga tushirishlari va versiyalari bilan oʻchirish. Ochiq bosqichlari toʻxtaydi.",
  "status.agent.deleteAgents":
    "{agents} agentlarini chatlari va fayllari bilan birga oʻchirish. Buni bekor qilib boʻlmaydi.",
  "status.agent.deleteAgentsWithProviderHistory":
    "{agents} agentlarini chatlari, fayllari va provayder tarixi bilan birga oʻchirish. Codex oʻz chatlarini faqat arxivlaydi va baʼzi provayder tarixi qolishi mumkin. Buni bekor qilib boʻlmaydi.",
  "status.agent.skillReplaceEdits":
    "{skill} koʻnikmasi v{version} bilan almashtirilsinmi? {files} dagi tahrirlaringiz yoʻqoladi.",
  "status.agent.skillRemoveEdits": "{skill} koʻnikmasi oʻchirilsinmi? {files} dagi tahrirlaringiz yoʻqoladi.",
  "status.agent.vaultCardFillFrames": "Karta maydonlari {origins} manbalaridagi freymlarda joylashgan.",
  "status.agent.linkCardFill":
    "{site} saytida bir martalik Link {card} kartasini kiritish. Siz ushbu toʻlovni Linkda {merchant} uchun tasdiqlagansiz.",
  "status.agent.nearSignatureReceived": "OpenBot imzoni qabul qildi. Bu varaqni yopishingiz mumkin.",
  "status.agent.nearSignatureUnknown": "OpenBot bu imzoni kutmayapti. Uni OpenBotda qayta boshlang.",
  "status.agent.nearPayment": "{domain} uchun kriptohamyondan {recipient} ga {amount} {symbol} toʻlash: {reason}",
  "status.agent.nearPaymentSending": "{domain} uchun {amount} toʻlanmoqda: {reason}",
  "status.agent.nearPaymentPaid": "{domain} uchun {amount} toʻlandi: {reason}",
  "status.agent.nearPaymentNotPaid": "Toʻlanmadi: {domain} uchun {amount}: {reason}",
  "status.agent.nearPaymentUncertain": "Tasdiqlanmadi: {domain} uchun {amount}: {reason}",
  "status.agent.nearSummaryCreate":
    "Barcha agentlar kuniga {amount} USD gacha toʻlashi mumkin. Buni keyinroq OpenBotda oʻzgartirishingiz mumkin.",
  "status.agent.nearSummaryGrant":
    "Ushbu OpenBot ilovasiga qoidalaringiz doirasida {days} kun davomida hamyondan toʻlashga ruxsat bering.",
  "status.agent.nearSummaryBudget": "Hamyonning kunlik budjetini {amount} USD ga oʻzgartirish.",
  "status.agent.nearSummaryAutoPay":
    "Toʻlov qoidasi ruxsat berganda OpenBotga imzoingizsiz toʻlashga ruxsat bering. Boshqa toʻlovlar chatda sizdan soʻraladi.",
  "status.agent.nearSummaryManualPay":
    "Toʻlov qoidalari qolmadi. OpenBot har bir toʻlov uchun yana imzoingizni soʻraydi.",
  "status.agent.nearSummaryPayment": "{recipient} ga {amount} toʻlovini tasdiqlang.",
  "status.agent.nearSummaryFreeze": "Toʻlovlarni davom ettirmaguningizcha agentlar ushbu hamyondan toʻlay olmaydi.",
  "status.agent.nearSummaryUnfreeze": "Agentlar qoidalaringiz doirasida yana ushbu hamyondan toʻlashi mumkin.",
  "status.agent.screenCaptureProgress": "Ekranni suratga olish soʻralmoqda…",
  "status.agent.screenCaptureReviewing": "Ekran surati koʻrib chiqilmoqda…",
  "status.agent.meetDisabled":
    "Ushbu xostda Google Meet mavjud emas. Bu buyruqdan foydalanish uchun Meetni yoqing yoki xostni yangilang.",
  "status.agent.meetThreadLive":
    "Varaqni yopishingiz mumkin. Tarmoqni arxivlash yoki oʻchirish uchun uchrashuv tugashini kuting.",
  "status.agent.meetWorkInterrupted": "Google Meet {id} soʻrovi uzildi — {text}",
  "status.agent.meetWorkRetried": "Google Meet {id} soʻrovi davom ettirildi.",
  "status.agent.meetRetryUnavailable": "Bu soʻrov endi mavjud emas. Faol uchrashuvni tekshiring.",
  "status.agent.meetRetryNote":
    "Ulanish ushbu soʻrovni toʻxtatdi. Qayta urinish uchun jonli stenogrammada Qayta urinish tugmasini tanlang.",
  "status.agent.meetChatRequest": "Google Meetda {speaker} dan xabar — {text}",
  "status.agent.meetSummary": "**Uchrashuv xulosasi**",
  "status.agent.meetDecisions": "**Qarorlar**",
  "status.agent.meetActions": "**Vazifalar**",
  "status.agent.meetAssignment": "{task} — {owner} · {deadline}",
  "status.agent.meetUnassigned": "Masʼul tayinlanmagan",
  "status.agent.meetNoDeadline": "Muddat belgilanmagan",
  "status.agent.meetOpenQuestions": "**Ochiq savollar**",
  "status.agent.meetNoSummary": "Xulosa tuza olmadim. Quyida stenogrammadan parchalar keltirilgan.",
  "status.agent.meetSummaryUnavailable": "Ushbu uchrashuv xulosasini tuza olmadim.",
  "status.agent.meetPartialSummary": "Bu qaydlar qoʻngʻiroqning faqat bir qismini qamrab oladi.",
  "status.agent.meetWorkStopped": "Uchrashuv vazifasi toʻxtadi. Stenogramma davom etmoqda.",
  "status.agent.meetThread": "Google Meet ish tarmogʻi {id}",
  "status.agent.meetThreadTitle": "Google Meet · {time} UTC",
  "status.agent.meetRequest": "Google Meetda {speaker} dan eshitildi — {text}",
  "status.agent.meetSpeaker": "Ishtirokchi",
  "status.agent.meetResearching": "Ochiq manbalarni qidiryapman…",
  "status.agent.meetReadingSources": "Qidiruv natijalarini tekshiryapman…",
  "status.agent.meetMakingSheet": "Jadval tayyorlayapman…",
  "status.agent.meetWritingDocument": "Hujjat yozayapman…",
  "status.agent.meetSearchClarify": "Soʻrovingizda ochiq qidiruv soʻzlarini ayting.",
  "status.agent.meetSearchNotConnected":
    "Internetda qidira olmadim. Qoʻngʻiroqlarda veb-qidiruv uchun ChatGPT kerak. Uni Server sozlamalari → Provayderlar boʻlimida ulang yoki yoqing.",
  "status.agent.meetSearchUsageLimit":
    "Internetda qidira olmadim. ChatGPT hisobi foydalanish limitiga yetdi. Limit tiklangach qayta soʻrang.",
  "status.agent.meetSearchBusy":
    "Internetda qidira olmadim. Juda koʻp qidiruvlar ishlamoqda. Bir daqiqadan soʻng qayta soʻrang.",
  "status.agent.meetSearchFailed":
    "Veb-qidiruv yakunlanmadi. Qayta soʻrang. Agar yana xatoga uchrasa, Server sozlamalari → Provayderlar boʻlimida ChatGPTni tekshiring.",
  "status.agent.meetSources": "“{query}” boʻyicha ochiq qidiruv\n{text}",
  "status.agent.meetFile": "Google Meet fayli {id} ({mode}) — {name}",
  "status.agent.meetFileSaved": "{name} faylini OpenBot uchrashuv tarmogʻiga saqladim.",
  "status.agent.meetFileLimit": "Bu qoʻngʻiroq uchun 12 ta fayl limitiga yetdim.",
  "status.agent.meetFileKept": "Google Meet {id} fayli maxfiy qoldirildi.",
  "status.agent.meetFilePublished": "Google Meet {id} fayli nashr qilindi.",
  "status.agent.meetFileShared": "Google Meet {id} fayli ulashildi.",
  "status.agent.meetJoining": "Google Meetga {guest} sifatida qoʻshilmoqda. Bekor qilish uchun /meet leave yuboring.",
  "status.agent.meetStepCamera": "Avatar kamerasi tayyorlanmoqda.",
  "status.agent.meetStepOpen": "Uchrashuv ochilmoqda.",
  "status.agent.meetStepName": "Mehmon nomi {guest} kiritilmoqda.",
  "status.agent.meetStepRequest": "Google Meetga {guest} sifatida kirish soʻralmoqda.",
  "status.agent.meetStepAdmit": "Qoʻshilish soʻraldi. Google Meetda {guest} ni qabul qiling.",
  "status.agent.meetFormTimeout":
    "Google Meet 45 soniya ichida mehmon shaklini koʻrsatmadi. Uchrashuv mehmonlarga ruxsat berishini tekshiring.",
  "status.agent.meetRequestTimeout": "Google Meet {guest} ning qoʻshilish soʻrovini tasdiqlamadi.",
  "status.agent.meetGap": "Baʼzi nutq qismlarini matnga oʻgirib boʻlmadi.",
  "status.agent.meetGuestBlocked":
    "Google Meet {guest} ga qoʻshilish soʻrovini yuborishga ruxsat bermadi. Google avtomatlashtirilgan deb hisoblagan mehmonlarni bloklashi mumkin.",
  "status.agent.meetRefused":
    "Google Meet mehmonni sababsiz rad etdi. Qayta urinish uchun Qayta ulash tugmasini tanlang.",
  "status.agent.meetRecorded":
    "Google Meet bu qoʻngʻiroqni yozib olmoqda yoki matnga aylantirmoqda, shuning uchun agent qoʻshila olmaydi. Tashkilotchidan yozib olishni yoki matnga aylantirishni toʻxtatishni soʻrang, keyin Qayta ulanish tugmasini tanlang.",
  "status.agent.meetAdmitTimeout": "3 daqiqa ichida hech kim {guest} ni qabul qilmadi.",
  "status.agent.meetModel": "Google Meet stenogramma modeli — {modelId}",
  "status.agent.meetModelFallback":
    "Tanlangan nutq modeli mavjud emas. Ushbu qoʻngʻiroqda mahalliy Parakeet ishlatilmoqda.",
  "status.agent.meetModelUnavailable":
    "Bu nutq modeli mavjud emas. Ovoz sozlamalarida modellar va provayder kalitlarini tekshiring.",
  "status.agent.meetJoined":
    "Google Meetga ulandi. Meet chatida javob olish uchun savoldan oldin “OpenBot” yoki agent nomini ayting. Toʻxtatish uchun /meet leave yuboring.",
  "status.agent.meetLeaving": "Google Meetdan chiqilmoqda…",
  "status.agent.meetEnded": "Google Meet stenogrammasi yakunlandi.",
  "status.agent.meetDeclined":
    "Google Meet mehmon kirishini rad etdi. Qayta urinishdan oldin tashkilotchidan mehmonlarga ruxsat berishini soʻrang.",
  "status.agent.meetFailed": "Google Meet toʻxtadi. Havola, mehmon kirishi va mahalliy nutq modelini tekshiring.",
  "status.agent.meetNotStarted":
    "Google Meet qoʻngʻirogʻi boshlanmadi. Bir necha daqiqadan soʻng qayta urinib koʻring.",
  "status.agent.meetStoppedAt": "Google Meet ushbu bosqichda toʻxtadi: {detail}",
  "status.agent.meetStoppedWaiting": "{guest} qoʻshilishni kutayotganda Google Meet toʻxtadi.",
  "status.agent.meetInterrupted":
    "Ushbu qoʻngʻiroq vaqtida OpenBot qayta ishga tushdi. Qayta qoʻshilish uchun Qayta ulang.",
  "status.agent.meetMissing": "Bu qoʻngʻiroq mavjud emas. Google Meet havolasini qayta yuboring.",
  "status.agent.meetUsage":
    "Google Meet havolasini alohida yoki /meet dan keyin yuboring. Toʻxtatish uchun /meet leave, qayta qoʻshilish uchun /meet reconnect yuboring.",
  "status.agent.meetBusy": "Agentda allaqachon faol qoʻngʻiroq bor. Avval oʻsha chatda /meet leave yuboring.",
  "status.agent.meetSwitching": "{target} ga oʻtilmoqda…",
  "status.agent.meetUpdating": "Tuzatishingizni qoʻllayapman…",
  "status.agent.meetCancelled": "Ushbu soʻrovni bekor qildim.",
  "status.agent.meetMentionNeeded":
    "Ketma-ket bir nechta xabarga javob berdim. Yana javob olish uchun xabaringizni @{name} bilan boshlang.",
  "status.agent.meetReviewing": "Uchrashuv qaydlari oʻqilmoqda…",
  "status.agent.meetThinking": "Savolingiz ustida ishlayapman…",
  "status.agent.meetSending": "Javob Meetga yuborilmoqda…",
  "status.agent.meetListening": "Uchrashuv tinglanmoqda",
  "status.agent.meetPosted": "Google Meet chatiga yuborildi — {text}",
  "status.agent.meetReplyFailed": "Google Meet chatida javob bera olmadim. Chat ruxsati va agent modelini tekshiring.",
  "status.agent.meetUnavailable": "Ushbu chatdan qoʻngʻiroq boshlab boʻlmaydi.",
  "status.agent.browserOpening": "Veb-sahifa ochilmoqda…",
  "status.agent.browserReading": "Veb-sahifa oʻqilmoqda…",
  "status.agent.browserClicking": "Veb-sahifada bosilmoqda…",
  "status.agent.browserTyping": "Veb-sahifaga yozilmoqda…",
  "status.agent.browserActing": "Veb-sahifadan foydalanilmoqda…",
  "status.agent.browserPaying": "Toʻlov yuborilmoqda…",
  "status.agent.browserReviewing": "Veb-sahifa koʻrib chiqilmoqda…",
  "status.agent.sharedComputerWaiting": "{computer} kutilmoqda. Agar soʻrasa, oʻsha yerda amalni tasdiqlang.",
  "status.agent.nextStepWaiting": "Keyingi qadamdan oldin kutilmoqda…",
  "status.agent.thinkingAgain": "Yaxshilab oʻylab koʻrilmoqda…",
  "status.agent.memoriesSearching": "Xotiralar qidirilmoqda…",
  "status.agent.chatsSearching": "Oldingi chatlar qidirilmoqda…",
  "status.agent.memoriesSearched": {
    one: "Xotiralar qidirildi: {count} ta topildi",
    other: "Xotiralar qidirildi: {count} ta topildi",
  },
  "status.agent.memoriesUpdating": "Xotiralar yangilanmoqda…",
  "status.agent.skillUsing": "{name} koʻnikmasidan foydalanilmoqda…",
  "status.agent.backdropSetting": "Fon oʻzgartirilmoqda…",
  "status.agent.dashboardUpdating": "Boshqaruv paneli yangilanmoqda…",
  "status.agent.followUpsUpdating": "Proaktivlik tekshirilmoqda…",
  "status.agent.widgetUpdating": "Bosh ekran vidjeti yangilanmoqda…",
  "status.agent.skillReading": "Koʻnikma oʻqilmoqda…",
  "status.agent.toolStepFailed": "Vosita qadami xatoga uchradi; natija koʻrib chiqilib, keyingi urinish tanlanmoqda…",
  "status.agent.toolResultReviewing": "Oxirgi vosita natijasi koʻrib chiqilmoqda…",
  "status.agent.sourcesSearching": "Dolzarb maʼlumotlar qidirilmoqda…",
  "status.agent.sourcesReviewing": "Topilgan manbalar va maʼlumotlar koʻrib chiqilmoqda…",
  "status.agent.informationGathering": "Tegishli maʼlumotlar yigʻilmoqda…",
  "status.agent.informationReviewing": "Yigʻilgan maʼlumotlar koʻrib chiqilmoqda…",
  "status.agent.workChecking": "Ish tekshirilmoqda…",
  "status.agent.workReviewing": "Tekshiruv natijalari koʻrib chiqilmoqda…",
  "status.agent.changesMaking": "Soʻralgan oʻzgarishlar kiritilmoqda…",
  "status.agent.changesReviewing": "Kiritilgan oʻzgarishlar koʻrib chiqilmoqda…",
  "status.agent.agentCoordinating": "Boshqa agent bilan muvofiqlashtirilmoqda…",
  "status.agent.agentResponseReviewing": "Boshqa agentning javobi koʻrib chiqilmoqda…",
  "status.agent.commandRunningUnnamed": "Buyruq bajarilmoqda…",
  "status.agent.stepsRunning": { one: "{count} ta qadam bajarilmoqda…", other: "{count} ta qadam bajarilmoqda…" },
  "status.agent.toolStepWorking": "Vosita yordamidagi keyingi qadam bajarilmoqda…",
  "status.agent.toolsFinding": "Mos vosita qidirilmoqda…",
  "status.agent.toolsReading": "Vositalardan foydalanish yoʻriqnomasi oʻqilmoqda…",
  "status.agent.toolUsing": "“{tool}” vositasidan foydalanilmoqda…",
  "status.agent.appToolUsing": "{app} ichida “{tool}” dan foydalanilmoqda…",
  "status.agent.webSearching": "Internetda “{query}” qidirilmoqda…",
  "status.agent.urlFetching": "{host} sahifasi ochilmoqda…",
  "status.agent.fileReading": "{name} fayli oʻqilmoqda…",
  "status.agent.filesReading": "Fayllar oʻqilmoqda…",
  "status.agent.filesListing": "{path} jildi koʻrib chiqilmoqda…",
  "status.agent.filesLooking": "Fayllar koʻrib chiqilmoqda…",
  "status.agent.textSearching": "“{query}” qidirilmoqda…",
  "status.agent.filesSearchingText": "Fayllardan qidirilmoqda…",
  "status.agent.folderSizesMeasuring": "Jild oʻlchamlari hisoblanmoqda…",
  "status.agent.diskSpaceChecking": "Boʻsh disk maydoni tekshirilmoqda…",
  "status.agent.processesChecking": "Ishlayotgan jarayonlar tekshirilmoqda…",
  "status.agent.gitChecking": "Git ombori tekshirilmoqda…",
  "status.agent.commandRunning": "{program} buyrugʻi bajarilmoqda…",
  "status.agent.memoryChanges": "Xotira: {saved} ta saqlandi, {updated} ta yangilandi, {forgotten} ta unutildi.",
  "status.agent.memoryChangesWithConflicts":
    "Xotira: {saved} ta saqlandi, {updated} ta yangilandi, {forgotten} ta unutildi, {notChanged} tasi boshqa tarmoq avvalroq oʻzgartirgani uchun oʻzgarmadi.",
  "status.agent.mcpServerAdd":
    "{name} MCP serverini qoʻshish: {target}. Ushbu serverdagi har bir agent uning vositalarini oladi. OpenBot tekshirish uchun unga ulanadi.",
  "status.agent.mcpServerChange":
    "{name} MCP serverini {target} ga oʻzgartirish. Ushbu serverdagi har bir agent uning vositalarini oladi. OpenBot tekshirish uchun unga ulanadi.",
  "status.agent.mcpServerHeaders": "Shuningdek, ushbu sarlavhalarni oʻzgartiradi: {names}.",
  "status.agent.mcpServerEnable": "Ushbu serverdagi har bir agent uchun {name} MCP serverini yoqish.",
  "status.agent.mcpServerDisable": "Ushbu serverdagi har bir agent uchun {name} MCP serverini oʻchirish.",
  "status.agent.mcpServerRemove":
    "Ushbu serverdagi har bir agentdan {name} MCP serveri va uning kirish maʼlumotlarini oʻchirish.",
  "status.agent.mcpToolCall": "{name} MCP serverining {tool} vositasini ishga tushirish.",
  "status.agent.mcpSignInRequested": "{name} MCP serveriga kirish kerak. Marketplace, Ilovalar, {name} orqali kiring.",
  "status.agent.teammateAnswered": "Bu savolga {name} javob berdi.",
  "status.agent.uiBlockClosedByMessage": "Yangi xabar sababli yopildi",
  "status.agent.emailClosedByMessage": "Xat yuborilmadi. Yangi xabar sababli yopildi.",
  "status.agent.emailNotSent": "OpenBot bu xatni yubormadi. {reason}",
  "status.agent.vaultAdded": "Omborga saqlandi: {name}",
  "status.agent.vaultUpdated": "Omborda oʻzgartirildi: {name}",
  "status.agent.vaultDeleted": "Ombordan oʻchirildi: {name}",
  "status.agent.vaultPasswordNotSaved": "Parol Omborga saqlanmadi: {name}",
  "status.agent.vaultSave": "Omborga saqlash",
  "status.agent.apiKeyScope.label": "Kim uchun saqlash",
  "status.agent.apiKeyScope.vault": "Barcha agentlar (Ombor)",
  "status.agent.apiKeyScope.agent": "Faqat shu agent",
  "status.agent.location.field": "Joylashuvingiz",
  "status.agent.location.placeholder": "Shahar, manzil yoki joy",
  "status.agent.location.submit": "Ulashish",
  "status.agent.location.shared": "Joylashuv ulashildi",
  "status.agent.health.field": "Apple Health",
  "status.agent.health.readPlaceholder": "Ulashish uchun ushbu chatni iPhoneʼingizda oching",
  "status.agent.health.writePlaceholder": "Saqlash uchun ushbu chatni iPhoneʼingizda oching",
  "status.agent.health.submit": "Yuborish",
  "status.agent.health.shared": "Salomatlik maʼlumotlari ulashildi",
  "status.agent.health.saved": "Apple Healthga saqlandi",
  "status.agent.health.lateDenied": "Apple Healthda ruxsat berilmadi: {entries}",
  "status.agent.health.lateFailed": "Apple Healthga saqlanmadi: {entries}",
  "status.agent.health.lateTyped": "Kartaga javob yozdim. Uni mendan ushbu chatda soʻrang.",
  "status.agent.vaultExpiryHint": "OO/YY",
  "status.agent.vaultField.website": "Veb-sayt",
  "status.agent.vaultField.username": "Foydalanuvchi nomi yoki pochta",
  "status.agent.vaultField.password": "Parol",
  "status.agent.vaultField.label": "Yorliq",
  "status.agent.vaultField.nameOnCard": "Kartadagi ism",
  "status.agent.vaultField.number": "Karta raqami",
  "status.agent.vaultField.expiry": "Amal qilish muddati",
  "status.agent.vaultField.securityCode": "Xavfsizlik kodi",
  "status.agent.vaultField.fullName": "Toʻliq ism",
  "status.agent.vaultField.address": "Manzil",
  "status.agent.vaultField.address2": "Manzil 2-qator",
  "status.agent.vaultField.city": "Shahar",
  "status.agent.vaultField.region": "Viloyat yoki hudud",
  "status.agent.vaultField.postalCode": "Pochta indeksi",
  "status.agent.vaultField.country": "Mamlakat kodi",
  "status.agent.vaultField.phone": "Telefon",
  "status.agent.vaultField.email": "Elektron pochta manzili",
  "status.agent.nextStepContinues": "Agent keyingi qadamidan oldin toʻxtadi. U davom etmoqda ({limit} dan {current}).",
  "status.agent.planContinues": "Rejada ochiq bosqichlar bor. Agent davom etmoqda ({limit} dan {current}).",
  "status.agent.planStopped": "Agent rejasida ochiq bosqichlar bilan toʻxtadi. Davom etish uchun xabar yuboring.",
  "status.agent.turnStopped": "Agent toʻxtadi.",
  "status.agent.turnStoppedVideo":
    "Agent toʻxtadi, ammo u boshlagan video toʻxtamaydi. U {credits} kredit sarflaydi va tayyor boʻlganda ushbu chatda koʻrinadi.",
  "status.agent.turnStoppedImage":
    "Agent toʻxtadi, ammo u boshlagan rasm toʻxtamaydi. U {credits} kredit sarflaydi va tayyor boʻlganda ushbu chatda koʻrinadi.",
  "status.agent.turnStoppedMedia":
    "Agent toʻxtadi, ammo u boshlagan {files} ta video va rasm toʻxtamaydi. Ular {credits} kredit sarflaydi va tayyor boʻlganda ushbu chatda koʻrinadi.",
  "status.agent.turnStoppedMediaNotMade":
    "Agent toʻxtadi. U boshlagan video yoki rasm yaratilmadi va kredit sarflanmadi.",
  "status.agent.turnStoppedMediaMissing": "Agent toʻxtadi. OpenBot u boshlagan video yoki rasmni ololmadi. {reason}",
  "status.agent.turnStoppedMediaPart": "{detail} OpenBot u boshlagan yana bir video yoki rasmni ololmadi.",
  "status.agent.restartStopped":
    "Agent tugatmasidan oldin OpenBot qayta ishga tushdi. Davom etish uchun xabar yuboring.",
  "status.agent.restartContinues": "Agent tugatmasidan oldin OpenBot qayta ishga tushdi. Agent davom etmoqda.",
  "status.agent.continuationLimitReached":
    "Soʻrov tugamasidan oldin agent toʻxtadi. U oʻzi yana davom eta olmaydi. Davom etish uchun xabar yuboring.",
  "status.agent.compactionContinues": "Agent kontekstini ixchamlashtirayotganda ulanish uzildi. Agent davom etmoqda.",
  "status.agent.providerExitContinues": "Agent javobini tugatmasidan oldin toʻxtadi. Agent davom etmoqda.",
  "status.agent.branchTitle": "Ajratilgan chat",
  "status.agent.archiveThreads.title": {
    one: "{count} ta tugagan tarmoq arxivlansinmi?",
    other: "{count} ta tugagan tarmoq arxivlansinmi?",
  },
  "status.agent.archiveThreads.archive": "Arxivlash",
  "status.agent.archiveThreads.stillOpen": "Yana foydalanilayotgani uchun hali ochiq: {threads}",
  "status.agent.gmailSend.title": "Ushbu xat yuborilsinmi?",
  "status.agent.gmailSend.from": "Kimdan",
  "status.agent.gmailSend.to": "Kimga",
  "status.agent.gmailSend.cc": "Nusxa",
  "status.agent.gmailSend.bcc": "Yashirin nusxa",
  "status.agent.gmailSend.subject": "Mavzu",
  "status.agent.gmailSend.attachments": "Biriktirmalar",
  "status.agent.gmailSend.noSubject": "(mavzusiz)",
  "status.agent.gmailSend.bodyCut": "Xat uzunroq. Hammasini oʻqish uchun qoralamani Gmailda oching.",
  "status.agent.outlookSend.bodyCut": "Xat uzunroq. Hammasini oʻqish uchun qoralamani Outlookda oching.",
  "status.agent.gmailSend.redirectedLinks":
    "Gmail quyidagi havolalarni Google yoʻnaltirish havolalariga oʻzgartirdi. Qabul qiluvchi yoʻnaltirish havolalarini oladi. Asl havolalarni yuborish uchun bu xatni yubormang va qoralamani Gmailda tuzating.",
  "status.agent.gmailSend.textVersion": "Faqat oddiy matnni koʻrsatadigan pochta ilovalari ushbu versiyani koʻrsatadi:",
  "status.agent.gmailSend.send": "Xatni yuborish",
  "status.agent.gmailSend.cancel": "Yubormaslik",
  "status.agent.gmailSend.sendAlways": "Yuborish, qayta soʻramaslik",
  "status.agent.gmailSend.automaticTitle": "Ushbu xat yuborilmoqda",
  "status.agent.emailSend.signature": "Imzo",
  "status.agent.emailSend.noSignature": "Yoʻq. Ushbu pochta qutisida standart imzo yoʻq.",
  "status.agent.emailSend.signatureUnread": "Yoʻq. OpenBot imzolarni oʻqiy olmadi.",
  "status.agent.emailSend.original": "Asl xabar",
  "status.agent.emailSend.originalNewPeople": "Qoʻshilmadi. Qabul qiluvchi asl xatda yoʻq.",
  "status.agent.emailSend.originalTooLong": "Qoʻshilmadi. Uning uchun joy yetarli emas.",
  "status.agent.importedChatTitle": "Import qilingan chat",
  "status.agent.takeoverLateCompleted":
    "{tabId} varagʻida brauzerni qoʻlda boshqarishni yakunladim. Yangi surat oling va davom eting.",
  "status.agent.takeoverLateCancelled":
    "{tabId} varagʻida brauzerni qoʻlda boshqarishni bekor qildim. Men soʻramagunimcha qayta urinmang.",
  "status.agent.questionLateSkipped": "Bu savolni oʻtkazib yubordim.",
  "status.agent.channelAssignedTo": "{name} ga tayinlandi.",
  "status.agent.channelContinuedWith": "Mavjud ish {name} bilan davom ettirilmoqda.",
} as const satisfies PartialTranslation<typeof source>;
