import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/error/provider";

export const messages = {
  "error.provider.mcpConfig":
    "OpenBot Codex sozlamalarida MCP serverlarini roʻyxatdan oʻtkaza olmadi. Codex config.toml fayli yaroqli va yozish uchun ochiq ekanini tekshiring, soʻng OpenBotni qayta ishga tushiring.",
  "error.provider.computerUseConfig":
    "OpenBot Codex sozlamalarida Kompyuter boshqaruvini roʻyxatdan oʻtkaza olmadi. Codex config.toml fayli yaroqli va yozish uchun ochiq ekanini tekshiring, soʻng OpenBotni qayta ishga tushiring. Busiz davom etish uchun jamoadosh sozlamalarida Kompyuter boshqaruvini oʻchirishingiz mumkin.",
  "error.provider.codexSettingsRefused":
    "Codex oʻz sozlamalarini qabul qilmadi. Quyidagi muammoni tuzating, soʻng xabarni qayta yuboring.\n{detail}",
  "error.provider.codexComputerUseSettingsRefused":
    "Codex oʻz sozlamalarini qabul qilmadi. Ushbu muammoni tuzating, soʻng xabarni qayta yuboring.\n{detail}\nBusiz davom etish uchun jamoadosh sozlamalarida Kompyuter boshqaruvini oʻchirishingiz mumkin.",
  "error.provider.codexUnresponsive":
    "Codex javob berishni toʻxtatdi, shuning uchun OpenBot uning jarayonini yakunladi.",
  "error.provider.acpUnresponsive":
    "{provider} oʻz vaqtida javob bermadi, shuning uchun OpenBot uning jarayonini yakunladi.",
  "error.provider.acpSignInLost":
    "{provider} kirish seansini yoʻqotdi, shuning uchun OpenBot uning jarayonini yakunladi. Xabaringizni qayta yuboring.",
  "error.provider.acpRefusedUntilRestart":
    "{provider} xabarni rad etdi, shuning uchun OpenBot uning jarayonini yakunladi. Xabaringizni qayta yuboring.",
  "error.provider.acpServerLost": "{provider} ulanishini yoʻqotdi. Xabaringizni qayta yuboring.",
  "error.provider.accountCheckFailed": "{provider} ni tekshirib boʻlmadi. Mavjud ulanish saqlanmoqda.",
  "error.provider.acpServerLostEnded":
    "{provider} ulanishini yoʻqotdi, shuning uchun OpenBot uning jarayonini yakunladi.",
  "error.provider.acpModelLimited":
    "{provider} hozir ushbu modelni ishga tushira olmaydi. Bir ozdan keyin qayta urinib koʻring yoki boshqa model tanlang.",
  "error.provider.acpProviderFailed":
    "{provider} tomonida xato yuz berdi, shuning uchun javob toʻxtadi. Xabaringizni qayta yuboring yoki boshqa model tanlang.",
  "error.provider.acpStopUnfinished":
    "{provider} toʻxtatilgan qadamni yakunlamadi, shuning uchun OpenBot uning jarayonini yakunladi.",
  "error.provider.acpSettingsTimedOut": "{provider} oʻz vaqtida javob bermadi. Bir ozdan keyin qayta urinib koʻring.",
  "error.provider.acpPlanUsedUp":
    "{provider} tarifingiz tugaganini bildirdi. Boshqa model tanlang yoki {provider} tarifingizni oshiring.",
  "error.provider.acpPaymentNeeded":
    "{provider} davom etish uchun toʻlov usulini soʻramoqda. {provider} hisobingizning foydalanish va toʻlov sozlamalarini tekshiring yoki boshqa model tanlang.",
  "error.provider.acpMcpNotLoaded":
    "{provider} OpenBot vositalarini yuklamadi, shuning uchun bu agent ulardan foydalana olmaydi va jamoadoshlariga ulana olmaydi. {provider} jamoa siyosati mahalliy MCP serverlarini bloklashi mumkin. Jamoa maʼmuridan ularga ruxsat berishini soʻrang, soʻng qayta urinib koʻring.",
  "error.provider.acpToolsNotLoaded":
    "{provider} ushbu xabarni OpenBot vositalarisiz bajardi, shuning uchun agent jamoadoshlariga ulana olmadi, brauzerdan foydalana olmadi va fayl biriktira olmadi. Qayta urinib koʻring.",
  "error.provider.acpToolsNotLoadedBeforeStart":
    "{provider} OpenBot vositalarini yuklay olmadi, shuning uchun bu xabar boshlanmadi va hech qanday ish bajarilmadi. Bir oz kuting, soʻng qayta urinib koʻring.",
  "error.provider.acpToolsMissingInChat":
    "{provider} ushbu chatda OpenBot vositalarini yuklamadi, shuning uchun agent bu yerda jamoadoshlariga ulana olmaydi, brauzerdan foydalana olmaydi va fayl biriktira olmaydi. Ularni qayta yuklash uchun yangi chat boshlang.",
  "error.provider.acpRefusesOpenBotTools":
    "{provider} OpenBot vositalarini qabul qilmaydi, shuning uchun bu agent ularsiz ishlaydi. U jamoadoshlariga ulana olmaydi, brauzerdan foydalana olmaydi, fayl biriktira olmaydi va MCP serverlaringizdan foydalana olmaydi.",
  "error.provider.acpToolsUnreached":
    "{provider} OpenBot vositalariga ulanmadi, shuning uchun bu agent jamoadoshlariga ulana olmaydi, brauzerdan foydalana olmaydi va fayl biriktira olmaydi. Agent HTTP orqali MCP serverlaridan foydalana olishiga ishonch hosil qiling, soʻng yangi chat boshlang.",
  "error.provider.acpToolsUnreachedWsl":
    "{provider} WSL ichida ishlayapti va OpenBot vositalariga ulana olmaydi, shuning uchun bu agent jamoadoshlariga ulana olmaydi, brauzerdan foydalana olmaydi va fayl biriktira olmaydi. WSL sozlamalarini oching, Networking mode ni Mirrored qiling, kompyuterni qayta ishga tushiring, soʻng yangi chat boshlang.",
  "error.provider.acpOwnMcpServerFailed":
    "{provider} {name} MCP serverini ishga tushira olmadi, shuning uchun javob toʻxtadi. Bu server OpenBotda emas, sizning {provider} sozlamalaringizda joylashgan. U yerda serverni oʻchiring yoki tuzating, soʻng yangi chat boshlang.",
  "error.provider.endpointsReadOnly":
    "Saqlangan yakuniy nuqtalar OpenBotning yangiroq versiyasi tomonidan yozilgan yoki faylni oʻqib boʻlmaydi. Ularni oʻzgartirish uchun OpenBotni yangilang.",
  "error.provider.endpointsNewer":
    "Saqlangan yakuniy nuqtalarni OpenBotning yangiroq versiyasi yozgan. Ularni oʻzgartirish uchun OpenBotni yangilang.",
  "error.provider.endpointsUnreadable":
    "OpenBot saqlangan yakuniy nuqtalarni oʻqiy olmadi, shuning uchun oʻzgarishni saqlamadi. Server sozlamalari → Provayderlar → Maxsus provayder boʻlimida yangi roʻyxat boshlang. Soʻng qayta urinib koʻring.",
  "error.provider.endpointNoSecureStorage":
    "Ushbu kompyuterda xavfsiz xotira yoʻq, shuning uchun API kaliti yoki sarlavhani saqlab boʻlmaydi. Ularni olib tashlang yoki hisob maʼlumotlarini talab qilmaydigan yakuniy nuqtadan foydalaning.",
  "error.provider.endpointDuplicate":
    "Ushbu provayder ID siga ega yakuniy nuqta allaqachon saqlangan. Avval uni oʻchiring yoki boshqa ID dan foydalaning.",
  "error.provider.endpointNotSaved": "Bu yakuniy nuqta saqlanmagan. Roʻyxatni yangilang va qayta urinib koʻring.",
  "error.provider.endpointKeyForNewAddress":
    "Manzilda yangi xost yoki port bor. Saqlanganlari unga yuborilmasligi uchun API kaliti va sarlavhalarni qayta kiriting.",
  "error.provider.endpointSecretUnreadable":
    "Ushbu kompyuter saqlangan API kaliti va sarlavhalarni oʻqiy olmaydi. Hech biri yoʻqolmasligi uchun API kaliti va sarlavhalarni qayta kiriting.",
  "error.provider.discoveryTimeout": "{host} oʻz vaqtida javob bermadi.",
  "error.provider.discoveryUnreachable": "OpenBot {host} ga ulana olmadi.",
  "error.provider.discoveryRedirect": "{host} yoʻnaltirish yubordi. Serverning yakuniy manzilini kiriting.",
  "error.provider.discoveryRefused": "{host} soʻrovni rad etdi. API kaliti va sarlavhalarni tekshiring.",
  "error.provider.discoveryHttp": "{host} HTTP {status} bilan javob berdi.",
  "error.provider.discoveryTooLarge": "{host} dan olingan modellar roʻyxati juda katta.",
  "error.provider.discoveryInvalid": "{host} OpenAIga mos modellar roʻyxatini yubormadi.",
  "error.provider.detectionSettingsReadOnly":
    "Aniqlash sozlamalari OpenBotning yangiroq versiyasi tomonidan yozilgan yoki faylni oʻqib boʻlmaydi. Ularni oʻzgartirish uchun OpenBotni yangilang.",
  "error.provider.detectionEntryInvalid":
    "Manzil parolsiz http:// yoki https:// URL boʻlishi, jild esa mutlaq yoʻl boʻlishi kerak.",
  "error.provider.detectionEntriesTooMany": "Manzillar yoki jildlar juda koʻp.",
  "error.provider.credentialFileUnreadable": "Provayder hisob maʼlumotlari faylini oʻqib boʻlmadi.",
  "error.provider.credentialFileTooLarge": "Provayder hisob maʼlumotlari fayli juda katta.",
  "error.provider.environmentNameInvalid":
    "{name} yaroqli oʻzgaruvchi nomi emas. Harflar, raqamlar va _ dan foydalaning hamda raqam bilan boshlamang.",
  "error.provider.environmentNameReserved":
    "OpenBot ushbu provayder uchun {name} ni oʻzi belgilaydi. Bu oʻzgaruvchini oʻchiring.",
  "error.provider.environmentNameDuplicate": "{name} roʻyxatda bir martadan koʻp uchraydi.",
  "error.provider.environmentValueTooLong": "{name} qiymati juda uzun.",
  "error.provider.environmentTooMany": "Provayderda koʻpi bilan {limit} ta oʻzgaruvchi boʻlishi mumkin.",
  "error.provider.environmentSecretsTooLarge":
    "Maxfiy qiymatlar birgalikda juda uzun. Qisqaroq yoki kamroq qiymat saqlang.",
  "error.provider.archiveSpecialFile": "Ishga tushirish muhiti arxivida havola yoki maxsus fayl bor.",
  "error.provider.archiveUnsafePath": "Ishga tushirish muhiti arxivida xavfli yoʻl bor.",
  "error.provider.runtimeSpecialFile": "Ishga tushirish muhitida havola yoki maxsus fayl bor.",
  "error.provider.codexArchivePath": "Codex arxivida kutilmagan yoʻl bor.",
  "error.provider.codexVersionUnexpected": "Kutilmagan Codex ishga tushirish muhiti versiyasi.",
  "error.provider.claudeArchivePath": "Claude arxivida kutilmagan yoʻl bor.",
  "error.provider.claudePackageMismatch": "Claude paketi ishga tushirish muhiti katalogiga mos kelmaydi.",
  "error.provider.claudeChecksum": "Claude ishga tushirish muhiti nazorat summasi mos kelmadi.",
  "error.provider.claudeLicenseChecksum": "Claude litsenziyasi nazorat summasi mos kelmadi.",
  "error.provider.opencodeArchivePath": "OpenCode arxivida kutilmagan yoʻl bor.",
  "error.provider.opencodePackageMismatch": "OpenCode paketi ishga tushirish muhiti katalogiga mos kelmaydi.",
  "error.provider.opencodeChecksum": "OpenCode ishga tushirish muhiti nazorat summasi mos kelmadi.",
  "error.provider.opencodeLicenseChecksum": "OpenCode litsenziyasi nazorat summasi mos kelmadi.",
  "error.provider.grokChecksum": "Grok ishga tushirish muhiti nazorat summasi mos kelmadi.",
  "error.provider.grokLicenseChecksum": "Grok litsenziyasi nazorat summasi mos kelmadi.",
  "error.provider.grokNoticesChecksum": "Grok bildirishnomalari nazorat summasi mos kelmadi.",
  "error.provider.bunArchivePath": "Bun arxivida kutilmagan yoʻl bor.",
  "error.provider.bunPackageMismatch": "Bun paketi ishga tushirish muhiti katalogiga mos kelmaydi.",
  "error.provider.bunChecksum": "Bun ishga tushirish muhiti nazorat summasi mos kelmadi.",
  "error.provider.bunLicenseChecksum": "Bun litsenziyasi nazorat summasi mos kelmadi.",
  "error.provider.bunxDamaged": "Bun paket menejeri ishga tushiruvchisi yoʻq yoki shikastlangan.",
  "error.provider.releaseSourcesUnreachable":
    "OpenBot provayder reliz manbalariga ulana olmadi. Aloqani tekshiring va qayta urinib koʻring.",
  "error.provider.runtimesUnsupported": "Provayder ishga tushirish muhitlari ushbu platformada mavjud emas.",
  "error.provider.closing": "OpenBot yopilmoqda.",
  "error.provider.removeWhileOn": "Yuklab olingan fayllarni oʻchirishdan oldin provayderni oʻchiring.",
  "error.provider.removeWhileDownloading": "Yuklab olish tugashini kuting, soʻng oʻchiring.",
  "error.provider.removeIncomplete":
    "Boshqa dastur ushbu CLI ning baʼzi fayllaridan foydalanmoqda. Uni yoping va qayta urinib koʻring.",
  "error.provider.removeDownloadsFailed": "{providers} ning CLI yuklab olingan fayllarini oʻchirib boʻlmadi.",
  "error.provider.cliOverride": "OpenBotda yangilashdan oldin qoʻlda koʻrsatilgan CLI yoʻlini olib tashlang.",
  "error.provider.runtimeUpdateIncomplete": "Ishga tushirish muhitini yangilash yakunlanmadi.",
  "error.provider.downloadHttp": "Ishga tushirish muhitini yuklab olish HTTP {status} xatosi bilan tugadi.",
  "error.provider.downloadNoData": "Ishga tushirish muhitini yuklab olish hech qanday maʼlumot qaytarmadi.",
  "error.provider.downloadStalled":
    "Bir daqiqa davomida maʼlumot kelmagani uchun yuklab olish toʻxtadi. Internet aloqasini tekshiring, soʻng qayta urinib koʻring.",
  "error.provider.downloadUnreachable":
    "Ishga tushirish muhiti fayli yuklab olinmadi. Internet aloqasini tekshiring, soʻng qayta urinib koʻring.",
  "error.provider.downloadSize": "Yuklab olingan ishga tushirish muhiti kutilmagan oʻlchamga ega.",
  "error.provider.downloadIntegrity": "Yuklab olingan ishga tushirish muhiti yaxlitlik tekshiruvidan oʻtmadi.",
  "error.provider.runtimeReplacing":
    "Boshqa nusxa uni almashtirayotgani uchun ishga tushirish muhitini oʻrnatib boʻlmadi.",
  "error.provider.runtimeFilesInUse":
    "Boshqa dastur uning fayllarini ochib turgani uchun ishga tushirish muhitini oʻrnatib boʻlmadi. Uni yoping va qayta urinib koʻring.",
  "error.provider.runtimeInstallFailed":
    "Yuklab olish tugadi, ammo OpenBot fayllarni oʻrnata olmadi. Antivirus yoki boshqa dastur ularni bloklayotgan boʻlishi mumkin. Qayta urinib koʻring.",
  "error.provider.runtimeStartTimedOut":
    "Yuklab olish tugadi, ammo dastur oʻz vaqtida ishga tushmadi. Kompyuter band boʻlishi mumkin. Qayta urinib koʻring. Agar bu takrorlansa, OpenBot ishlayotgan kompyuterni qayta ishga tushiring.",
  "error.provider.runtimeFilesNotInstalled":
    "Yuklab olish tugadi, ammo OpenBot fayllarni ushbu kompyuterga oʻrnata olmadi. Qayta urinib koʻring. Agar xato davom etsa, OpenBotga muammo haqida xabar bering.",
  "error.provider.runtimeSetupFailed": "OpenBot sozlashni yakunlay olmadi. Qayta urinib koʻring.",
  "error.provider.metadataHttp": "Ishga tushirish muhiti metamaʼlumotlarini yuklab olish HTTP {status} bilan tugadi.",
  "error.provider.metadataIntegrity": "Ishga tushirish muhiti metamaʼlumotlari yaxlitlik tekshiruvidan oʻtmadi.",
  "error.provider.diskSpace": "Ushbu provayder uchun diskda yetarli boʻsh joy yoʻq.",
  "error.provider.storageLimit":
    "OpenBot ushbu kompyuterdagi xotira limitiga yetdi. Bir oz joy boʻshating, soʻng qayta urinib koʻring.",
  "error.provider.unexpectedVersion": "Provayder ishga tushirish muhiti kutilmagan versiyani qaytardi.",
  "error.provider.metadataNoData":
    "Ishga tushirish muhiti metamaʼlumotlarini yuklab olish hech qanday maʼlumot qaytarmadi.",
  "error.provider.metadataTooLarge": "Ishga tushirish muhiti metamaʼlumotlari juda katta.",
  "error.provider.requestFailed": "OpenBot {url} ni yuklab ololmadi. {reason}",
  "error.provider.installRecordMismatch": "Ishga tushirish muhitini oʻrnatish yozuvi mos kelmadi.",
  "error.provider.runtimeChecksum": "Provayder ishga tushirish muhiti nazorat summasi mos kelmadi.",
  "error.provider.codexReleaseShape": "Codex relizi kutilmagan tuzilishga ega.",
  "error.provider.codexReleaseNoDownload":
    "Codex relizida ushbu kompyuter uchun tekshiriladigan yuklab olish fayli yoʻq.",
  "error.provider.claudeReleaseShape": "Claude relizi kutilmagan tuzilishga ega.",
  "error.provider.grokReleaseVersion": "Grok relizi kutilmagan versiyaga ega.",
  "error.provider.blockedListShape": "Bloklangan versiyalar roʻyxati kutilmagan tuzilishga ega.",
  "error.provider.releaseNoDownload": "{name} relizida tekshiriladigan yuklab olish fayli yoʻq.",
  "error.provider.releaseSizeUnknown": "Yuklab olinadigan relizning oʻlchami nomaʼlum.",
  "error.provider.releaseMetadataNotObject": "Reliz metamaʼlumotlari JSON obyekti emas.",
  "error.provider.releaseCheckHttp": "Relizni tekshirish HTTP {status} xatosi bilan tugadi.",
  "error.provider.releaseMetadataTooLarge": "Reliz metamaʼlumotlari juda katta.",
  "error.provider.idInvalid": "Provayder ID si kichik harflar, raqamlar, `-` yoki `_` dan iborat boʻlishi kerak.",
  "error.provider.baseUrlInvalid": "Asosiy URL haqiqiy URL emas.",
  "error.provider.baseUrlProtocol": "Asosiy URL http:// yoki https:// bilan boshlanishi kerak.",
  "error.provider.baseUrlCredentials":
    "Asosiy URL da foydalanuvchi nomi yoki parol boʻlmasligi kerak. Hisob maʼlumotlarini sarlavhaga kiriting.",
  "error.provider.modelsRequired": "Kamida bitta model talab qilinadi.",
  "error.provider.modelsTooMany": "Modellar juda koʻp.",
  "error.provider.modelIdCharacter": "Model ID sida ruxsat etilmagan belgi bor.",
  "error.provider.modelIdDuplicate": "Ikki modelda bir xil ID bor.",
  "error.provider.contextWindowInvalid":
    "Modelning kontekst oynasi {min} dan {max} gacha boʻlgan butun tokenlar soni boʻlishi kerak.",
  "error.provider.maxOutputInvalid":
    "Modelning maksimal chiqishi {min} dan {max} gacha boʻlgan butun tokenlar soni boʻlishi kerak.",
  "error.provider.maxOutputAboveWindow": "Modelning maksimal chiqishi uning kontekst oynasidan kichik boʻlishi kerak.",
  "error.provider.reasoningEffortsInvalid": "Modelning fikrlash darajalari yaroqsiz.",
  "error.provider.inputsInvalid": "Modelning kiritish turlari yaroqsiz.",
  "error.provider.headersTooMany": "Sarlavhalar juda koʻp.",
  "error.provider.headerNameCharacter": "Sarlavha nomida HTTP ruxsat bermaydigan belgi bor.",
  "error.provider.headerNameTooLong": "Sarlavha nomi juda uzun.",
  "error.provider.headerNameDuplicate": "Ikki sarlavhada bir xil nom bor.",
  "error.provider.headerValueInvalid": "Sarlavha qiymati yoʻq yoki juda uzun.",
  "error.provider.headerValueCharacter": "Sarlavha qiymatida HTTP ruxsat bermaydigan belgi bor.",
  "error.provider.headerValueMissing": "{name} sarlavhasi uchun qiymat kerak.",
  "error.provider.apiKeyTooLong": "API kaliti juda uzun.",
  "error.provider.localOnly": "Provayderlarni faqat agentlar ishlayotgan kompyuterda oʻzgartirish mumkin.",
  "error.provider.keyRequired": "Provayder kaliti talab qilinadi.",
  "error.provider.keyTooLong": "Provayder kaliti juda uzun.",
  "error.provider.keyInvalidCharacters":
    "Provayder kalitida boʻsh joy yoki kalitda boʻlishi mumkin boʻlmagan belgi bor.",
  "error.provider.noModel": "Tanlangan provayderda mavjud model yoʻq.",
  "error.provider.noModelNamed": "{provider} da mavjud model yoʻq.",
  "error.provider.acpModelsNotLoaded": "{provider} oʻz modellarini yuklay olmadi. Xabaringizni qayta yuboring.",
  "error.provider.acpNoModels": "ACP CLI hech qanday ACP modelini koʻrsatmadi. OpenBot zaxira modelni taxmin qilmaydi.",
  "error.provider.endpointRemoveBusy":
    "Ushbu yakuniy nuqtani oʻchirishdan oldin faol qadam va navbat tugashini kuting.",
  "error.provider.codexOutdated":
    "Codex CLI {version} juda eski. OpenBot 0.156.0 yoki yangiroq versiyani talab qiladi.",
  "error.provider.codexNotStarted": "Codex CLI topildi, ammo uni ishga tushirib boʻlmadi.",
  "error.provider.codexNotStartedHint":
    "Codex CLI topildi, ammo uni ishga tushirib boʻlmadi. Yangi terminalda `codex --version` buyrugʻini ishga tushiring.",
  "error.provider.codexManagedNotStarted":
    "ChatGPT yuklab olindi, ammo uni ishga tushirib boʻlmadi. Uni OpenBotda qayta yuklab oling.",
  "error.provider.codexMissing": "ChatGPT yuklab olinmagan. Davom etish uchun uni OpenBotda yuklab oling.",
  "error.provider.codexToolHostMissing":
    "Codexda buyruqlarni bajarish uchun kerakli qism yoʻq. Server sozlamalari > Provayderlar > ChatGPT boʻlimida OpenBot versiyasidan foydalaning yoki Codexni qayta oʻrnating. Keyin xabarni yana yuboring. Serverda buni egasi yoki administrator bajaradi.",
  "error.provider.claudeOutdated":
    "Claude Code {version} juda eski. OpenBot 2.1.232 yoki yangiroq versiyani talab qiladi.",
  "error.provider.claudeNotStarted": "Claude CLI topildi, ammo uni ishga tushirib boʻlmadi.",
  "error.provider.claudeNotStartedHint":
    "Claude CLI topildi, ammo uni ishga tushirib boʻlmadi. Yangi terminalda `claude --version` buyrugʻini ishga tushiring.",
  "error.provider.claudeManagedNotStarted":
    "Claude yuklab olindi, ammo uni ishga tushirib boʻlmadi. Uni OpenBotda qayta yuklab oling.",
  "error.provider.claudeMissing": "Claude yuklab olinmagan. Davom etish uchun uni OpenBotda yuklab oling.",
  "error.provider.claudeCannotReadOpenBotFiles":
    "Ushbu Claude Code OpenBot unga bergan fayllarni ocha olmaydi. Bu u WSL ichida ishlaganda yuz berishi mumkin. Agar Provayderlar boʻlimida Claude uchun “OpenBot versiyasidan foydalanish” koʻrinsa, uni tanlang. Aks holda, OpenBot ishlayotgan kompyuterdagi PATH dan ushbu Claude Code ni olib tashlang va OpenBotni qayta ishga tushiring.",
  "error.provider.grokOutdated": "Grok CLI {version} juda eski. OpenBot 1.0.5 yoki yangiroq versiyani talab qiladi.",
  "error.provider.grokNotStarted": "Grok CLI topildi, ammo uni ishga tushirib boʻlmadi.",
  "error.provider.grokNotStartedHint":
    "Grok CLI topildi, ammo uni ishga tushirib boʻlmadi. Yangi terminalda `grok --version` buyrugʻini ishga tushiring.",
  "error.provider.grokMissing": "Grok yuklab olinmagan. Davom etish uchun uni OpenBotda yuklab oling.",
  "error.provider.opencodeNotStarted":
    "OpenCode ishga tushmadi. Terminalda `opencode --version` buyrugʻini ishga tushiring.",
  "error.provider.opencodeMissing": "OpenCode yuklab olinmagan. Davom etish uchun uni OpenBotda yuklab oling.",
  "error.provider.codexVersionUnreadable": "Codex CLI versiyasini oʻqib boʻlmadi.",
  "error.provider.claudeVersionUnreadable": "Claude CLI versiyasini oʻqib boʻlmadi.",
  "error.provider.grokVersionUnreadable": "Grok CLI versiyasini oʻqib boʻlmadi.",
  "error.provider.opencodeVersionUnreadable": "OpenCode CLI versiyasini oʻqib boʻlmadi.",
  "error.provider.bunVersionUnreadable": "Bun ishga tushirish muhiti versiyasini oʻqib boʻlmadi.",
  "error.provider.connectBeforeProfile": "Profil yaratishdan oldin tanlangan provayderni ulang.",
  "error.provider.cliNotReady": "{provider} CLI tayyor emas yoki hisobga kirmagan.",
  "error.provider.cliTimedOut":
    "{provider} oʻz vaqtida javob bermadi. Kompyuter band boʻlishi mumkin. OpenBot qayta urinadi.",
  "error.provider.cliTimedOutRefresh":
    "{provider} oʻz vaqtida javob bermadi. Kompyuter band boʻlishi mumkin. Qayta urinish uchun provayderlarni yangilang.",
  "error.provider.stoppedBeforeStart": "{provider} ushbu xabar boshlanishidan oldin toʻxtadi. Xabarni qayta yuboring.",
  "error.provider.acpNotReadyBeforeStart":
    "{provider} tayyor emas edi, shuning uchun bu xabar boshlanmadi. Bir oz kuting, soʻng xabarni qayta yuboring.",
  "error.provider.taskStartFailed":
    "{provider} ushbu vazifani boshlay olmadi. Qayta urinib koʻring yoki Provayderlar boʻlimida {provider} ni qayta ishga tushiring.",
  "error.provider.taskTurnEnded": "{provider} ushbu vazifani tugatmasidan oldin toʻxtadi. Qayta urinib koʻring.",
  "error.provider.sessionStartTimedOut":
    "{provider} yangi chatni oʻz vaqtida ochmadi, shuning uchun bu xabar boshlanmadi. OpenBot ishlayotgan kompyuterda Provayderlarni oching, {provider} ni tanlang va Qayta ishga tushirish tugmasini bosing. Soʻng qayta urinib koʻring.",
  "error.provider.sessionResumeTimedOut":
    "{provider} ushbu chatni oʻz vaqtida ochmadi, shuning uchun bu xabar boshlanmadi. OpenBot ishlayotgan kompyuterda Provayderlarni oching, {provider} ni tanlang va Qayta ishga tushirish tugmasini bosing. Soʻng qayta urinib koʻring.",
  "error.provider.acpSessionOpenTimedOut":
    "{provider} ushbu chatni oʻz vaqtida ochmadi, shuning uchun bu xabar boshlanmadi. Xabarni qayta yuboring.",
  "error.provider.serviceUnreachable":
    "{provider} oʻz xizmatiga ulana olmayapti. Internet aloqangizni tekshiring. OpenBot qayta urinadi.",
  "error.provider.serviceUnreachableRefresh":
    "{provider} oʻz xizmatiga ulana olmayapti. Internet aloqangizni tekshiring, soʻng provayderlarni yangilang.",
  "error.provider.serviceUnreachableTryAgain":
    "{provider} oʻz xizmatiga ulana olmayapti. Internet aloqangizni tekshiring, soʻng qayta urinib koʻring.",
  "error.provider.serviceUnreachableCheckComputer":
    "{provider} oʻz xizmatiga ulana olmayapti. Bu agent ishlayotgan kompyuterning internet aloqasini hamda undagi VPN, proksi yoki brandmauerni tekshiring. Soʻng qayta urinib koʻring.\n{detail}",
  "error.provider.acpStartTimedOut":
    "{provider} {seconds} soniya ichida ishga tushmadi. Kompyuter band boʻlishi mumkin.",
  "error.provider.acpModelsTimedOut":
    "{provider} {seconds} soniya ichida modellarini roʻyxatlamadi. Kompyuter band boʻlishi mumkin.",
  "error.provider.acpChatUnsupported":
    "{provider} chat boshlay olmaydi. {provider} ning bu versiyasi OpenBotda chatlarni qoʻllab-quvvatlamaydi. Provayderlarni oching, {provider} ni tanlang va oʻchiring. Ishlab chiqaruvchisi yangi versiya chiqarganda uni qayta oʻrnatishingiz mumkin.",
  "error.provider.startStopped":
    "{provider} ketma-ket bir necha marta ishga tushmadi, shuning uchun OpenBot urinishni toʻxtatdi. Qayta urinish uchun provayderlarni yangilang.",
  "error.provider.startPaused":
    "{provider} ketma-ket bir necha marta ishga tushmadi. OpenBot keyingi xabar yoki muntazam vazifada qayta urinadi. Hozir sinab koʻrish uchun provayderlarni yangilang.",
  "error.provider.tempDiskSpace":
    "{provider} ishga tushishi uchun kamida 1 GB boʻsh disk maydoni kerak. Joy boʻshating, soʻng provayderlarni yangilang.",
  "error.provider.noCodeSignIn": "{provider} ga kod bilan kirib boʻlmaydi.",
  "error.provider.codeLoginNoLink": "Provayder kirish havolasini koʻrsatmadi. Qayta urinib koʻring.",
  "error.provider.hostSignInEnded": "{provider} kirishni yakunlamadi. Qayta urinib koʻring.",
  "error.provider.codeLoginNotWaiting": "Hech bir kirish kod kutmayapti. Kirishni qayta boshlang.",
  "error.provider.codeLoginBadCode": "Kirish sahifasida koʻrsatilgan kodni joylashtiring.",
  "error.provider.codeLoginRefused": "Provayder kodni qabul qilmadi. Kirishni qayta boshlang.",
  "error.provider.codeLoginNotFinished": "Kirish yakunlanmadi. Kirishni qayta boshlang.",
  "error.provider.codeLoginUnsupported":
    "Ushbu server joylashtirilgan kod bilan kira olmaydi. Server kompyuterida, uning brauzerida kiring.",
  "error.provider.claudeLoginNotSaved":
    "Claude Macda kirish maʼlumotlarini saqlay olmadi. OpenBot ishlayotgan Macni qayta ishga tushiring, soʻng Claudeni qayta ulang.",
  "error.provider.cliBusyRetry":
    "{provider} CLI qadam ustida ishlamoqda. U tugashini kuting, soʻng qayta urinib koʻring.",
  "error.provider.cliSigningIn": "{provider} CLI kirmoqda. Kirishni yakunlang yoki bekor qiling, soʻng yangilang.",
  "error.provider.cliSelectFailed": "OpenBot oʻrnatilgan boshqariladigan CLI ni tanlay olmadi.",
  "error.provider.noAuthenticatedAccount": "{provider} tasdiqlangan hisob qaytarmadi.",
  "error.provider.codexModelProvider":
    "Ushbu kompyuterdagi Codex boshqa model provayderidan foydalanadi va u provayder ChatGPT kirishini yoki OpenAI API kalitini ishlatmaydi. ChatGPT agentlari hozir oʻsha provayderdan foydalanishi mumkin. ChatGPT hisobingizdan foydalanish uchun Codex model provayderini yana OpenAI ga oʻzgartiring.",
  "error.provider.signInExpired": "{provider} kirish muddatingiz tugadi. Davom etish uchun qayta kiring.",
  "error.provider.claudeFolderUnavailable":
    "Claude oʻzining {path} jildi mavjud emasligi sababli kirishni yangilay olmaydi. Ushbu jild joylashgan diskni ulang yoki Claude yangi jild yarata olishi uchun havola nomini oʻzgartiring. Soʻng qayta urinib koʻring.",
  "error.provider.claudeFolderReadOnly":
    "Claude oʻzining {path} jildiga yoza olmagani sababli kirishni yangilay olmaydi. Foydalanuvchi hisobingizga ushbu jildga yozish ruxsatini bering, soʻng xabaringizni qayta yuboring.",
  "error.provider.cliActivateFailed": "OpenBot boshqariladigan CLI ni faollashtira olmadi.",
  "error.provider.noMainlandChinaSignIn": "{provider} da Materik Xitoy uchun kirish mavjud emas.",
  "error.provider.cliNewVersionNotStarted": "Yangi versiya ishga tushmadi.",
  "error.provider.cliVersionNotStarted":
    "{version} versiyasi ushbu kompyuterda ishga tushmadi. OpenBot ishlaydigan versiyani saqlab qoldi.",
  "error.provider.cliBusyReconnect": "{provider} CLI qadam ustida ishlamoqda. U tugashini kuting, soʻng qayta ulang.",
  "error.provider.signOutBusyAgents":
    "Quyidagi agentlar hali ham {provider} dan foydalanmoqda: {agents}. Ularning ishini toʻxtating yoki tugashini kuting, soʻng uzing. Agent oʻzi foydalanayotgan provayderni uza olmaydi.",
  "error.provider.signOutBusyBackground":
    "OpenBot hali ham fon ishlari uchun {provider} dan foydalanmoqda. Bir oz kuting, soʻng uzing.",
  "error.provider.opencodeCredentialsRejected":
    "Model provayderi API kalitini rad etdi. Sozlamalarda OpenCode kalitini yoki `opencode auth login` orqali provayder kalitini tuzating. Soʻng qayta urinib koʻring yoki boshqa model tanlang.\n{detail}",
  "error.provider.opencodeAuthRequired":
    "OpenCode da “{provider}” model provayderi uchun kirish yoʻq. Bepul yorliqli modelni tanlang yoki provayderni ulang: OpenCode sozlamalariga OpenCode Go kalitini joylashtiring yoki terminalda `opencode auth login` buyrugʻini bajaring. Soʻng qayta urinib koʻring.",
  "error.provider.opencodeAuthRequiredUnknown":
    "OpenCode da ushbu model provayderi uchun kirish yoʻq. Bepul yorliqli modelni tanlang yoki provayderni ulang: OpenCode sozlamalariga OpenCode Go kalitini joylashtiring yoki terminalda `opencode auth login` buyrugʻini bajaring. Soʻng qayta urinib koʻring.",
  "error.provider.opencodeProviderRefused":
    "“{provider}” model provayderi soʻrovni rad etdi. OpenCode da ushbu provayder uchun kalit bor, shuning uchun sabab tarmogʻingiz boʻlishi mumkin: baʼzi provayderlar VPN, proksi yoki ayrim mamlakatlarni bloklaydi. VPNni oʻchiring yoki boshqa tarmoqdan foydalaning, soʻng qayta urinib koʻring. Agar xato davom etsa, kalit notoʻgʻri boʻlishi mumkin: terminalda `opencode auth login` buyrugʻini bajarib kalitni qayta kiriting.",
  "error.provider.opencodeProviderKeyRefused":
    "“{provider}” model provayderi OpenCode saqlagan API kalitini rad etdi. Terminalda `opencode auth login` buyrugʻini bajarib, ushbu provayder uchun toʻgʻri kalitni kiriting. Soʻng qayta urinib koʻring.",
  "error.provider.opencodeProviderRefusedReason":
    "“{provider}” model provayderi soʻrovni rad etdi. U yerda tarifingiz, balansingiz va API kalitingizni tekshiring yoki boshqa model tanlang. Sabab:\n{detail}",
  "error.provider.opencodeFreeModelRefused":
    "OpenCode ushbu bepul modelni rad etdi. Baʼzi bepul modellar hamma mamlakatlarda mavjud emas. Bepul yorliqli boshqa model tanlang yoki OpenCode sozlamalariga OpenCode Go kalitini joylashtirib, OpenCode Go modelini tanlang.",
  "error.provider.customEndpointKeyRefused":
    "“{provider}” yakuniy nuqtasi API kaliti yoki sarlavhalarni rad etdi. Ularni Server sozlamalari → Provayderlar boʻlimida qayta kiriting, soʻng qayta urinib koʻring.",
  "error.provider.customEndpointAccessRefused":
    "“{provider}” yakuniy nuqtasi soʻrovni rad etdi. API kaliti yoki sarlavhalar notoʻgʻri boʻlishi yoki hisob ushbu modeldan foydalana olmasligi mumkin. Ularni Server sozlamalari → Provayderlar boʻlimida tekshiring yoki boshqa model tanlang. Soʻng qayta urinib koʻring.",
  "error.provider.customEndpointRefusalReason":
    "“{provider}” yakuniy nuqtasi soʻrovni rad etdi. Keyinroq qayta urinib koʻring, uni Server sozlamalari → Provayderlar boʻlimida tekshiring yoki boshqa model tanlang. Sabab:\n{detail}",
  "error.provider.customEndpointKeyMissing":
    "“{provider}” yakuniy nuqtasiga API kaliti kerak. Kalitni Server sozlamalari → Provayderlar boʻlimida qoʻshing, soʻng qayta urinib koʻring.",
  "error.provider.customEndpointEffortRefused":
    "“{provider}” yakuniy nuqtasi ushbu modelning fikrlash darajasini rad etdi. Server sozlamalari → Provayderlar boʻlimida “{provider}” ni tahrirlang. Mulohaza darajalari ostida faqat ushbu model qabul qiladigan darajalarni qoldiring yoki Mulohazasiz bandini tanlang. Soʻng qayta urinib koʻring.",
  "error.provider.customEndpointThinkingLimit":
    "Bu model fikrlashi uchun {tokens} tokendan katta chiqish limitini talab qiladi. Server sozlamalari → Provayderlar boʻlimida “{provider}” ni tahrirlang va ushbu model uchun Kontekst oynasi hamda kattaroq Maksimal chiqish qiymatini belgilang. Yoki pastroq daraja yo boshqa model tanlang.",
  "error.provider.customEndpointEffortNeeded":
    "Bu modelga quyidagi fikrlash darajalaridan biri kerak: {levels}. Server sozlamalari → Provayderlar boʻlimida “{provider}” ni tahrirlang. Mulohaza darajalari ostida faqat shu darajalarni tanlang. Soʻng qayta urinib koʻring.",
  "error.provider.customEndpointNotFound":
    "OpenBot “{provider}” yakuniy nuqtasi manzili boʻlgan {host} ni topa olmadi. Server sozlamalari → Provayderlar boʻlimida uning Asosiy URL manzilini tekshiring. Agar manzil toʻgʻri boʻlsa, OpenBot ishlayotgan kompyuterning tarmoq aloqasini tekshiring. Soʻng qayta urinib koʻring.\n{detail}",
  "error.provider.customEndpointRefused":
    "{host} dagi “{provider}” yakuniy nuqtasi ulanishni qabul qilmadi yoki yopdi. Uning serveri ishlayotgani va xavfsizlik devori yoki proksi uni bloklamayotganiga ishonch hosil qiling. Soʻng qayta urinib koʻring.\n{detail}",
  "error.provider.customEndpointCertificate":
    "{host} dagi “{provider}” yakuniy nuqtasining xavfsizlik sertifikati OpenBot ishlayotgan kompyuterda ishonchli emas. Server sozlamalari → Provayderlar boʻlimida ishonchli sertifikatli manzildan foydalaning yoki sertifikatni oʻsha kompyuterga qoʻshing. Soʻng qayta urinib koʻring.\n{detail}",
  "error.provider.customEndpointRequestNotFound":
    "{host} dagi “{provider}” yakuniy nuqtasi ushbu modelni yoki soʻrov manzilini topa olmadi. Server sozlamalari → Provayderlar boʻlimida “{provider}” ning Asosiy URL va model ID sini tekshiring. Yoki boshqa model tanlang. Soʻng qayta urinib koʻring.\n{detail}",
  "error.provider.customEndpointUnreachable":
    "OpenBot {host} dagi “{provider}” yakuniy nuqtasiga ulana olmadi. Server sozlamalari → Provayderlar boʻlimida uning Asosiy URL manzilini va OpenBot ishlayotgan kompyuterning tarmoq aloqasini tekshiring. Soʻng qayta urinib koʻring.\n{detail}",
  "error.provider.opencodeKeyExpired":
    "OpenCode API kalitingiz muddati tugadi. OpenCode Console da yangi kalit yarating, uni OpenCode sozlamalariga joylashtiring, soʻng qayta urinib koʻring.",
  "error.provider.opencodeKeyRefused":
    "OpenCode Go saqlangan API kalitingizni rad etdi. Kalit muddati tugagan boʻlishi mumkin. OpenCode Console da yangi kalit yarating, uni OpenCode sozlamalariga joylashtiring, soʻng qayta urinib koʻring.",
  "error.provider.opencodeOwnGoKeyRefused":
    "OpenCode siz OpenBotda saqlagan kalitdan foydalanmadi. U OpenCode oʻzi saqlaydigan boshqa OpenCode Go kalitidan foydalandi va OpenCode Go u kalitni rad etdi. Oʻsha kalitni oʻchirish uchun agent ishlayotgan kompyuter terminalida `opencode auth logout opencode-go` buyrugʻini bajaring va kalitni tanlang. Soʻng qayta urinib koʻring.",
  "error.provider.opencodeGoRequestRefused":
    "OpenCode Go soʻrovni rad etdi. Yangi API kaliti buni tuzatmaydi. OpenCode Go tarifingiz faol boʻlmasligi yoki OpenCode Go tarmogʻingizni bloklayotgan boʻlishi mumkin: baʼzi xizmatlar VPN, proksi yoki ayrim mamlakatlarni bloklaydi. OpenCode Console da tarifingiz faol ekanini tekshiring yoki VPNni oʻchiring, soʻng qayta urinib koʻring. Boshqa model ham tanlashingiz mumkin.",
  "error.provider.opencodeGoRefusalReason":
    "OpenCode Go soʻrovni rad etdi. OpenCode Console da tarifingiz va API kalitingizni tekshiring yoki boshqa model tanlang.\n{detail}",
  "error.provider.opencodeAccountRenewalFailed":
    "OpenCode hozir OpenCode hisobingiz kirishini yangilay olmadi. Bir ozdan keyin xabaringizni qayta yuboring. Agar xato davom etsa, agent ishlayotgan kompyuterning internet aloqasini tekshiring.",
  "error.provider.opencodeServiceFailure":
    "Mahalliy xizmati xatoga uchragani uchun OpenCode ushbu qadamni yakunlay olmadi. Qayta urinib koʻring. Agar xato davom etsa, Sozlamalarda OpenCode ni qayta ulang.",
  "error.provider.opencodeStorageFailure":
    "OpenCode ushbu qadamni oʻz xotirasiga saqlay olmadi, shuning uchun qadam toʻxtadi. Xabaringizni qayta yuboring. Agar bu tez-tez takrorlansa, bir vaqtda kamroq OpenCode agentlari ishlashiga ruxsat bering va diskda boʻsh joy borligiga ishonch hosil qiling.",
  "error.provider.opencodeEventTooLarge":
    "Agent uning uchun juda katta faylni ochgani sababli OpenCode toʻxtadi. Bu barcha OpenCode agentlarining ishini bir vaqtda toʻxtatdi. Xabaringizni qayta yuboring. Agentlaringizga taxminan 7 MB dan katta fayllarni ochmaslikni ayting.",
  "error.provider.opencodeStillStarting": "OpenCode oʻz vaqtida yuklanib boʻlmadi. OpenBot qayta urinadi.",
  "error.provider.opencodeLocalServiceBlocked":
    "OpenCode oʻzi ishlayotgan kompyuterdagi mahalliy xizmatiga ulana olmayapti. Xavfsizlik devori, xavfsizlik ilovasi yoki proksi yo VPN ilovasi uni bloklayotgan boʻlishi mumkin. Oʻsha ilovada OpenCode ga ruxsat bering, soʻng qayta urinib koʻring.",
  "error.provider.opencodeRateLimited":
    "Model provayderi tezlik limiti sababli soʻrovni rad etdi. Bir necha daqiqa kuting yoki boshqa model tanlang, soʻng qayta urinib koʻring.\n{detail}",
  "error.provider.opencodeRateLimitedMinutes":
    "Model provayderi tezlik limiti sababli soʻrovni rad etdi. U taxminan {minutes} daqiqadan keyin soʻrovlarni qayta qabul qiladi. Kuting yoki boshqa model tanlang, soʻng qayta urinib koʻring.\n{detail}",
  "error.provider.opencodeRateLimitedHours":
    "Model provayderi tezlik limiti sababli soʻrovni rad etdi. U taxminan {hours} soatdan keyin soʻrovlarni qayta qabul qiladi. Kuting yoki boshqa model tanlang, soʻng qayta urinib koʻring.\n{detail}",
  "error.provider.opencodeBilling":
    "Model provayderi hisob toʻlovi sababli soʻrovni rad etdi. Kutish buni tuzatmaydi. Provayder hisobiga toʻlov usuli yoki mablagʻ qoʻshing yoxud boshqa model tanlang.\n{detail}",
  "error.provider.opencodeInvalidUpload":
    "OpenCode model provayderi yaroqsiz yuklash soʻrovi haqida xabar berdi. Boshqa model tanlang va davom eting. Qayta yaratishdan oldin saqlangan muntazam vazifalarni tekshiring.\n{detail}",
  "error.provider.opencodeUnreadableContent":
    "Bu model ushbu chatdagi fayl yoki rasmni oʻqiy olmaydi. OpenBot chat tarixi bilan yangi OpenCode seansini boshladi. Xabaringizni faylsiz qayta yuboring yoki fayllarni oʻqiy oladigan model tanlang. Agar bu modelni maxsus provayderga qoʻshgan boʻlsangiz, uning sozlamalarida Qabul qiladi bandidan Rasmlar belgisini olib tashlang.",
  "error.provider.opencodeOutOfMemory":
    "Model serverida ushbu chat uchun xotira tugadi. Yangi chat boshlang yoki modelni kichikroq kontekst uzunligi bilan yuklang va OpenBot provayder sozlamalariga xuddi shu oynani kiriting.",
  "error.provider.modelServerContextFull":
    "Model serverida boʻsh kontekst qolmadi, ehtimol boshqa chatlar undan bir vaqtda foydalangan. Ular tugashini kuting, soʻng qayta urinib koʻring. Agar bu takrorlansa va modelni oʻzingiz ishlatsangiz, uni kattaroq kontekst uzunligi bilan yuklang.",
  "error.provider.opencodeContextTooSmall":
    "Ushbu chat modelning kontekst oynasiga sigʻmaydi. Ollama yoki LM Studio da modelni kattaroq kontekst uzunligi bilan yuklang va OpenBot provayder sozlamalariga xuddi shu oynani kiriting. Yoki kattaroq model tanlang.",
  "error.provider.customEndpointContextTooSmall":
    "Ushbu chat modelning kontekst oynasiga sigʻmaydi. OpenBot provayder sozlamalariga modelning haqiqiy kontekst oynasini kiriting yoki kattaroq oynali model tanlang.",
  "error.provider.customEndpointContextOverflow":
    "Agent koʻrsatmalari, vositalari va ushbu chat “{provider}” ning kontekst oynasiga sigʻmaydi. Modelni u yerda kattaroq kontekst uzunligi bilan yuklang va OpenBotga xuddi shu oynani kiriting. Yoki kattaroq model tanlang.",
  "error.provider.contextOverflow":
    "Agent koʻrsatmalari, vositalari va ushbu chat modelning kontekst oynasiga sigʻmaydi. Kattaroq model tanlang. Agar modelni oʻzingiz ishlatsangiz, uni kattaroq kontekst uzunligi bilan yuklashingiz va OpenBot provayder sozlamalariga xuddi shu oynani kiritishingiz ham mumkin.",
  "error.provider.opencodeTokensPerMinuteTooSmall":
    "Model provayderi tarifi daqiqasiga faqat {limit} token qabul qiladi. Ushbu xabarga {requested} token kerak, chunki unda agent koʻrsatmalari va vositalari ham bor. Kutish yoki qisqaroq xabar yordam bermaydi. Boshqa model yoki provayder hisobida kattaroq tarif tanlang.",
  "error.provider.opencodeFreeLimit":
    "Bepul OpenCode modellari foydalanish limitiga yetdi. Barcha bepul modellar ushbu limitni boʻlishadi. Davom etish uchun OpenCode sozlamalariga OpenCode Go kalitini joylashtiring yoki boshqa provayderdan model tanlang.",
  "error.provider.opencodeFreeLimitWithGo":
    "Bepul OpenCode modellari foydalanish limitiga yetdi. Barcha bepul modellar ushbu limitni boʻlishadi. Ish maydoningizda OpenCode Go bor. Davom etish uchun OpenCode Go modelini yoki boshqa provayder modelini tanlang.",
  "error.provider.opencodeFreeLimitResetMinutes": {
    one: "Bepul OpenCode modellari foydalanish limitiga yetdi. Barcha bepul modellar ushbu limitni boʻlishadi va u hisobga bogʻlanmagan. U taxminan {count} daqiqadan keyin tiklanadi. Hozir davom etish uchun OpenCode sozlamalariga OpenCode Go kalitini joylashtiring yoki boshqa provayderdan model tanlang.",
    other:
      "Bepul OpenCode modellari foydalanish limitiga yetdi. Barcha bepul modellar ushbu limitni boʻlishadi va u hisobga bogʻlanmagan. U taxminan {count} daqiqadan keyin tiklanadi. Hozir davom etish uchun OpenCode sozlamalariga OpenCode Go kalitini joylashtiring yoki boshqa provayderdan model tanlang.",
  },
  "error.provider.opencodeFreeLimitResetHours": {
    one: "Bepul OpenCode modellari foydalanish limitiga yetdi. Barcha bepul modellar ushbu limitni boʻlishadi va u hisobga bogʻlanmagan. U taxminan {count} soatdan keyin tiklanadi. Hozir davom etish uchun OpenCode sozlamalariga OpenCode Go kalitini joylashtiring yoki boshqa provayderdan model tanlang.",
    other:
      "Bepul OpenCode modellari foydalanish limitiga yetdi. Barcha bepul modellar ushbu limitni boʻlishadi va u hisobga bogʻlanmagan. U taxminan {count} soatdan keyin tiklanadi. Hozir davom etish uchun OpenCode sozlamalariga OpenCode Go kalitini joylashtiring yoki boshqa provayderdan model tanlang.",
  },
  "error.provider.opencodeProviderFailed":
    "Model provayderi oʻz tomonida xatoga uchradi. Sabab ulanishingiz emas. Keyinroq qayta urinib koʻring yoki boshqa model tanlang.\n{detail}",
  "error.provider.opencodeModelUnavailable":
    "Bu model siz uchun mavjud emas. Ushbu agent uchun boshqa model tanlang.\n{detail}",
  "error.provider.opencodeRequestNotFound":
    "Model provayderi ushbu modelni yoki soʻrov manzilini topa olmadi. Boshqa model tanlang, soʻng xabaringizni qayta yuboring.\n{detail}",
  "error.provider.opencodeIncompleteReply":
    "Modelning javobi uzilib qoldi yoki yaroqsiz boʻldi. Xabaringizni qayta yuboring yoki boshqa model tanlang.\n{detail}",
  "error.provider.opencodeOutputLimit":
    "Modelning javobi uch marta chiqish limitidan uzun boʻldi, shuning uchun qadam toʻxtadi. Pastroq daraja yoki boshqa model tanlang, soʻng xabaringizni qayta yuboring.",
  "error.provider.opencodeThinkingLimit":
    "Bu model fikrlashi uchun {tokens} tokendan katta chiqish limitini talab qiladi. Pastroq daraja yoki boshqa model tanlang yoxud OpenCode sozlamalaringizda ushbu model uchun kattaroq chiqish limitini belgilang. Soʻng qayta urinib koʻring.",
  "error.provider.opencodeOutputLimitEndpoint":
    "Modelning javobi uch marta chiqish limitidan uzun boʻldi, shuning uchun qadam toʻxtadi. Sozlamalarda Maxsus provayderni oching, ushbu yakuniy nuqtada Tahrirlashni bosing va bu model uchun kattaroq Maksimal chiqish qiymatini belgilang. Yoki pastroq daraja yo boshqa model tanlang.",
  "error.provider.opencodeOutputLimitEndpointNoLowerEffort":
    "Modelning javobi uch marta chiqish limitidan uzun boʻldi, shuning uchun qadam toʻxtadi. Sozlamalarda Maxsus provayderni oching, ushbu yakuniy nuqtada Tahrirlashni bosing va bu model uchun kattaroq Maksimal chiqish qiymatini belgilang. Yoki boshqa model tanlang.",
  "error.provider.opencodeOutputLimitNoLowerEffort":
    "Modelning javobi uch marta chiqish limitidan uzun boʻldi, shuning uchun qadam toʻxtadi. Boshqa model tanlang, soʻng xabaringizni qayta yuboring.",
  "error.provider.opencodeContextFull":
    "Ushbu chat modelning kontekst oynasini toʻldirdi, shuning uchun modelda javob berish uchun joy qolmadi. Kontekstni ixchamlang yoki yangi chat boshlang, soʻng xabaringizni qayta yuboring.",
  "error.provider.opencodeReasoningOverlap":
    "OpenCode ushbu darajada bu modelning fikrlashini oʻqiy olmadi. Pastroq daraja yoki boshqa model tanlang, soʻng xabaringizni qayta yuboring.",
  "error.provider.opencodeModelNeedsOtherApi":
    "Bu model ushbu provayder orqali ishlamaydi. Boshqa model tanlang, soʻng xabaringizni qayta yuboring.\n{detail}",
  "error.provider.opencodeModelNotServed":
    "Model provayderi hozir ushbu modelni hisobingizga taqdim etmayapti. Boshqa model tanlang, soʻng xabaringizni qayta yuboring.",
  "error.provider.opencodeToolFormatRefused":
    "Bu model ilovalaringizdan biridagi vositaning kiritish formatini oʻqiy olmaydi, shuning uchun agent javob bermadi. Boshqa model tanlang yoki Marketplace, Ilovalar boʻlimida ilovalarni bittadan oʻchirib xabaringizni qayta yuboring. Vosita oʻzingizning OpenCode sozlamalaringizdagi MCP serveridan ham kelgan boʻlishi mumkin.",
  "error.provider.opencodeSafetyBlocked":
    "Model provayderi xavfsizlik qoidalari sababli ushbu xabarni blokladi. Soʻrovingizni boshqa soʻzlar bilan qayta yuboring. Agar keyingi xabarlaringizni ham bloklasa, yangi chat boshlang yoki boshqa model tanlang.",
  "error.provider.opencodeNetwork":
    "OpenCode model provayderiga ulana olmadi. OpenBot ishlayotgan kompyuterning tarmoq aloqasini tekshiring, soʻng qayta urinib koʻring.\n{detail}",
  "error.provider.opencodeConnectionClosed":
    "Model provayderi javob berishidan oldin ulanishni yopdi. Bu juda uzun chatlarda koʻproq uchraydi. Bir necha daqiqa kuting, soʻng xabaringizni qayta yuboring. Agar yana xatoga uchrasa, yangi chat boshlang yoki agent sozlamalarida zaxira model qoʻshing.\n{detail}",
  "error.provider.codexStateBusy":
    "ChatGPT oldingi ishga tushirishdan keyin hali mahalliy tarixini tayyorlamoqda. Bir necha daqiqa kuting, soʻng qayta urinib koʻring.",
  "error.provider.codexWorkspaceMissing":
    "{provider} siz tanlagan ish maydonini qabul qilmadi. Qayta kiring va shaxsiy hisobingizni yoki boshqa ish maydonini tanlang.",
  "error.provider.codexThreadInUse":
    "Ushbu chatni boshqa Codex ilovasi, masalan Codex kompyuter ilovasi, Codex CLI yoki IDE kengaytmasi ochib turibdi. Codex chatiga bir vaqtda faqat bitta ilova yoza oladi. Oʻsha ilovada chatni yoping, soʻng xabaringizni qayta yuboring.",
  "error.provider.codexHistoryBusy":
    "Codex chat tarixini saqlash bilan band edi, shuning uchun bu xabar boshlanmadi. Bir oz kuting, soʻng xabaringizni qayta yuboring. Agar bu tez-tez takrorlansa, bir vaqtda kamroq Codex agentlari ishlashiga ruxsat bering.",
  "error.provider.codexManagedPolicyRefused":
    "Tashkilotingizning Codex siyosati ushbu agent foydalanayotgan ruxsatga yoʻl qoʻymaydi. Maʼmuringizdan siyosatni oʻzgartirishini soʻrang yoki bu agent uchun boshqa provayder tanlang.",
  "error.provider.realtimeLimitZero":
    "OpenBotda real vaqt CPU limiti 0 boʻlgani uchun Linux provayderni toʻxtatdi. Bu limit tizimingizdan keladi. rtkit (`rtkit-daemon`) ni oʻrnating va ishga tushiring, `systemctl --user restart xdg-desktop-portal` buyrugʻini bajaring, soʻng OpenBotni qayta ishga tushiring. rtkit yoʻq boʻlsa, faqat xdg-desktop-portal ni qayta ishga tushirish yordam bermaydi.",
  "error.provider.cpuUnsupported":
    "Ushbu kompyuter protsessori bu provayderni ishga tushira olmaydi. Boshqa provayderdan foydalaning.",
  "error.provider.programNotAllowed":
    "Ushbu kompyuter OpenBotga oʻz maʼlumotlar jildidan dasturlarni ishga tushirishga ruxsat bermaydi. Ushbu kompyuterni boshqaradigan kishidan bunga ruxsat berishini soʻrang.",
  "error.provider.programRefused":
    "Ushbu kompyuterning operatsion tizimi bu provayderni ishga tushira olmaydi. Boshqa provayderdan foydalaning.",
  "error.provider.programRefusedUpdate":
    "Ushbu kompyuterning operatsion tizimi yangi {provider} versiyasini ishga tushira olmaydi. OpenBot joriy versiyadan foydalanishda davom etadi.",
  "error.provider.largeMemoryPages":
    "Bu provayder ushbu Linux yadrosida ishlay olmaydi, chunki yadro Raspberry Pi 5 yoki Asahi Linux dagi kabi 4 KiB dan katta xotira sahifalaridan foydalanadi. 4 KiB sahifali yadrodan yoki boshqa provayderdan foydalaning.",
  "error.provider.ipv6Missing":
    "Ushbu provayderga IPv6 kerak, ammo bu kompyuterda IPv6 oʻchirilgan. IPv6 ni yoqing, soʻng qayta urinib koʻring. WSL da .wslconfig faylidan ipv6.disable=1 ni olib tashlang va wsl --shutdown buyrugʻini bajaring.",
  "error.provider.windowsBlocked":
    "Smart App Control kabi Windows xavfsizlik sozlamalari ushbu provayder ishga tushishini toʻxtatdi. Boshqa provayderdan foydalaning.",
  "error.provider.windowsBlockedStart":
    "OpenBot ishlayotgan kompyuterdagi Windows yoki xavfsizlik dasturi, masalan Smart App Control yoki antivirus, {provider} ishga tushishini toʻxtatgan boʻlishi mumkin. Qayta urinib koʻring. Agar yana xatoga uchrasa, boshqa provayderdan foydalaning.",
  "error.provider.processLimitStart":
    "OpenBot ishlayotgan kompyuter yoki server hozir koʻproq jarayon boshlay olmagani uchun {provider} ishga tushmadi. Boshqa agentlar tugashini kuting, soʻng qayta urinib koʻring. Agar davom etsa, OpenBotni qayta ishga tushiring yoki oʻsha kompyuter yo serverning jarayon limitini oshiring.",
  "error.provider.windowsBlockedUpdate":
    "Ushbu kompyuterdagi Windows yoki Smart App Control yoxud antivirus kabi xavfsizlik dasturi yangi {provider} versiyasining faylini blokladi. OpenBot joriy versiyadan foydalanishda davom etadi.",
  "error.provider.opencodeDatabaseNewer":
    "Yangiroq OpenCode versiyasi maʼlumotlar bazasini oʻzgartirgani uchun OpenCode uni ocha olmadi. OpenCode ni 2 yoki undan keyingi versiyaga yangilang, soʻng qayta urinib koʻring.",
  "error.provider.grokDefaultModelNotAllowed":
    "Grok konfiguratsiyasidagi allowed_models sozlamasi standart modelni oʻz ichiga olmagani uchun Grok ishga tushmadi. Standart modelni allowed_models ga qoʻshing yoki allowed_models ni olib tashlang, soʻng qayta urinib koʻring.",
  "error.provider.hermesContextTooSmall":
    "Standart modelining kontekst oynasi Hermesga kerak boʻlgan 64,000 tokendan kichik boʻlgani uchun Hermes ishga tushmadi. Ollama, LM Studio yoki boshqa mahalliy serverda modelni kattaroq kontekst uzunligi bilan yuklang. Yoki Hermesda boshqa standart model tanlang. Soʻng qayta urinib koʻring.",
  "error.provider.opencodeNoAnswer":
    "OpenCode modeli qadamni javobsiz yakunladi. Qayta urinib koʻring yoki boshqa model tanlang.",
  "error.provider.opencodeSubagentNoAnswer":
    "Subagent javobsiz yakunladi. Agentdan uni qayta ishga tushirishni soʻrang.",
  "error.provider.opencodeReasoningWithoutAnswer":
    "OpenCode modeli fikrlashdan keyin qadamni javobsiz yakunladi. Qayta urinib koʻring yoki boshqa model tanlang.",
  "error.provider.opencodeToolCallsAsText":
    "OpenCode modeli oʻz amallarini matn sifatida yozdi va ularni bajarmadi. Qayta urinib koʻring yoki boshqa model tanlang.",
  "error.provider.acpNoAnswer":
    "{provider} qadamni javobsiz yakunladi. Xabarni qayta yuboring yoki yangi chat boshlang.",
  "error.provider.teammateResultsNoAnswer":
    "{provider} jamoadoshlaridan natijalarni oldi, soʻng qadamni javobsiz yakunladi. Agentdan davom etishni soʻrang.",
  "error.provider.noAnswerAfterSteps":
    "{provider} bir nechta qadam bajardi, soʻng javobsiz yakunladi. Xuddi shu soʻrovni qayta yuborishdan oldin agentdan nima qilganini soʻrang.",
  "error.provider.stepsWithoutAnswer":
    "{provider} bir nechta qadam bajardi, ammo javob bermadi. Qayta urinishdan oldin agentdan nima qilganini soʻrang.",
  "error.provider.routineNoReport":
    "{provider} bir nechta qadam bajardi, ammo hisobot yubormadi. Muntazam vazifani qayta ishga tushirishdan oldin agent nima qilganini koʻrish uchun ishga tushirishni oching.",
  "error.provider.workflowStepNoAnswer":
    "{provider} bir oz ish bajardi, ammo bu bosqich uchun javob yozmadi. Bosqichni qayta ishga tushirishdan oldin agent nima qilganini koʻrish uchun uning chatini oching.",
  "error.provider.acpRefusedNoReason": "{provider} javobsiz toʻxtadi. Xabarni qayta yuboring.",
  "error.provider.channelNoAnswer":
    "{provider} qadamni javobsiz yakunladi. Kanalda vazifani qayta ishga tushirish uchun Davom etishni bosing yoki boshqa aʼzoga topshirish uchun Qayta tayinlashni tanlang.",
  "error.provider.channelStepsWithoutAnswer":
    "{provider} bir nechta qadam bajardi, ammo javob bermadi. Davom etish bu qadamlarni takrorlashi mumkin.",
  "error.provider.acpProcessStopped": "{provider} javob berishidan oldin toʻxtadi. Xabarni qayta yuboring.",
  "error.provider.acpProcessStoppedWithOutput":
    "{provider} javob berishidan oldin toʻxtadi. Xabarni qayta yuboring. U shunday yozdi: {detail}",
  "error.provider.lowMemoryStopped":
    "Ushbu serverda xotira kamaygani sababli {provider} toʻxtadi. Bir vaqtda kamroq agent ishlashiga ruxsat bering, soʻng xabarni qayta yuboring.",
  "error.provider.lowMemoryStoppedHosted":
    "Ushbu serverda xotira kamaygani sababli {provider} toʻxtadi. Bir vaqtda kamroq agent ishlashiga ruxsat bering, soʻng xabarni qayta yuboring. Kattaroq tarif serverga koʻproq xotira beradi.",
  "error.provider.lowMemoryStoppedComputer":
    "Ushbu kompyuterda xotira kamaygani sababli {provider} toʻxtadi. Bir vaqtda kamroq agent ishlashiga ruxsat bering, soʻng xabarni qayta yuboring.",
  "error.provider.chatgptPageFailed": "OpenBot ChatGPT ulanish sahifasini ocha olmadi.",
  "error.provider.noneReady": "Hech qanday agent provayderi tayyor emas.",
  "error.provider.claudeTurnActive": "Kontekstini yangilashdan oldin faol Claude qadami tugashini kuting.",
  "error.provider.codexLoginRequired":
    "Codex ChatGPT obunasi orqali kirishni talab qiladi. `codex login` buyrugʻini bajaring.",
  "error.provider.cliUpdateFailed": "OpenBot {provider} CLI ni yangilay olmadi. {reason}",
  "error.provider.tryAgain": "Qayta urinib koʻring.",
  "error.provider.noAgentProcess": "Ushbu agent uchun {provider} jarayoni ishlamayapti.",
  "error.provider.stoppedBeforeAgentProcess": "Agent jarayoni boshlanishidan oldin {provider} toʻxtadi.",
  "error.provider.archiveUnreadable":
    "Ishga tushirish muhiti arxivini oʻqib boʻlmadi yoki uning formati qoʻllab-quvvatlanmaydi.",
  "error.provider.antigravityMissing": "Gemini yuklab olinmagan. Davom etish uchun uni OpenBotda yuklab oling.",
  "error.provider.antigravityNotStarted": "Gemini serveri topildi, ammo uning versiyasini oʻqib boʻlmadi.",
  "error.provider.antigravityOverrideInvalid":
    "OPENBOT_ANTIGRAVITY_PATH dagi Gemini serveri yoʻq yoki ishga tushiriladigan fayl emas. Yoʻlni tuzating yoki oʻzgaruvchini olib tashlang, soʻng OpenBotni qayta ishga tushiring.",
  "error.provider.antigravityVersionUnreadable": "Gemini serveri versiyasini oʻqib boʻlmadi.",
  "error.provider.antigravitySignIn": "Geminidan foydalanish uchun Google orqali kiring.",
  "error.provider.antigravityModelAtCapacity":
    "Googleda hozir ushbu Gemini modeli uchun boʻsh quvvat yoʻq. Sabab tarifingiz kvotasi emas. Bir necha daqiqadan soʻng qayta urinib koʻring yoki boshqa model tanlang.\n{detail}",
  "error.provider.antigravityRateLimited":
    "Tezlik limiti yoki tarif kvotasiga yetilgani uchun Gemini soʻrovni rad etdi. Bir necha daqiqa kuting yoki boshqa model tanlang, soʻng qayta urinib koʻring.\n{detail}",
  "error.provider.antigravityQuotaReached":
    "Google Gemini foydalanish limitiga yetilganini bildirdi. Limit bitta model uchun boʻlishi mumkin, shuning uchun tarifingiz foydalanish sahifasi koʻproq qolganini koʻrsatishi mumkin. Boshqa Gemini modelini tanlang yoki tiklanishini kuting.\n{detail}",
  "error.provider.antigravityQuotaLocked":
    "Google limit tiklanguniga qadar tarifingizdagi bir guruh modellarni toʻxtatdi. Boshqa Gemini modelida ham shu limit boʻlishi mumkin. Tiklanishini kuting yoki boshqa provayderdan model tanlang.\n{detail}",
  "error.provider.antigravityModelUnavailable":
    "Gemini hozir ushbu modeldan foydalana olmaydi. Boshqa model tanlang, soʻng qayta urinib koʻring.\n{detail}",
  "error.provider.antigravityServiceFailure":
    "Googlening Gemini xizmati soʻrovni bajara olmadi. Bir necha daqiqadan soʻng qayta urinib koʻring.\n{detail}",
  "error.provider.antigravitySignInRefused":
    "Google ushbu soʻrov uchun Gemini kirishini qabul qilmadi. Xabaringizni qayta yuboring. Agar xato davom etsa, Sozlamalarda Geminini qayta ulang.\n{detail}",
  "error.provider.antigravityToolFormatRefused":
    "Gemini ilovalaringizdan biridagi vositaning kiritish formatini oʻqiy olmaydi, shuning uchun agent javob bermadi. Marketplace, Ilovalar boʻlimida ilovalarni bittadan oʻchirib xabaringizni qayta yuboring yoki boshqa provayderdan model tanlang.",
  "error.provider.antigravityRequestRejected":
    "Gemini ushbu soʻrovni rad etdi. Boshqa model tanlang, soʻng xabaringizni qayta yuboring. Agar yana xatoga uchrasa, yangi chat boshlang.\n{detail}",
  "error.provider.antigravityNetwork": "Gemini ulanishini yoʻqotdi. Xabaringizni qayta yuboring. ({cause})",
  "error.provider.antigravitySessionRejected":
    "Gemini ushbu soʻrovni rad etdi va sababini koʻrsatmadi. OpenBot chat tarixi bilan yangi Gemini seansini boshladi. Qayta urinib koʻring. Agar xato davom etsa, boshqa model tanlang.",
  "error.provider.antigravityHistoryUnreadable":
    "Gemini ushbu chatning saqlangan tarixini oʻqiy olmadi. OpenBot chat tarixi bilan yangi Gemini seansini boshladi. Xabaringizni qayta yuboring.",
  "error.provider.antigravityStoppedInNewSession":
    "Gemini yangi Gemini seansida ham javob berishidan oldin toʻxtadi. Bunga ushbu agent ishlayotgan kompyuterda Gemini ishga tushiradigan dastur sabab boʻlishi mumkin. Boshqa model yoki provayder tanlang, soʻng xabaringizni qayta yuboring.",
  "error.provider.acpTurnStuck":
    "{provider} oldingi qadamini yakunlamagani uchun bu xabarni qabul qilmadi. OpenBot chat tarixi bilan yangi {provider} seansini boshladi. Xabaringizni qayta yuboring.",
  "error.provider.antigravityLicenseRefused":
    "Google hisobingizda ushbu modeldan foydalanish litsenziyasi yoʻqligini bildirdi. Boshqa model tanlang, soʻng xabaringizni qayta yuboring.\n{detail}",
  "error.provider.antigravityLocationUnsupported":
    "Google ushbu agent ishlayotgan kompyuterning tarmoq joylashuvidan Gemini ishlashiga ruxsat bermaydi. Geminidan boshqa kompyuterda foydalaning yoki bu agent uchun boshqa provayder tanlang.\n{detail}",
  "error.provider.antigravityTurnStopped":
    "Gemini xato tufayli toʻxtadi. Xabaringizni qayta yuboring. Agar yana toʻxtasa, boshqa model yoki provayder tanlang.",
  "error.provider.antigravityConnectionLost":
    "Gemini oʻz agenti bilan ulanishni yoʻqotdi va toʻxtadi. Davom etish uchun xabar yuboring.",
  "error.provider.grokConnectionFailed":
    "Grok oʻz xizmatiga ulana olmayapti. Internet aloqangizni tekshiring, soʻng xabarni qayta yuboring.",
  "error.provider.grokRefused":
    "Grok modeli ushbu soʻrovni rad etdi. Soʻrovni oʻzgartiring yoki bu agent uchun boshqa model tanlang, soʻng qayta urinib koʻring.\n{detail}",
  "error.provider.grokRequestRefused":
    "Model provayderi ushbu chatni rad etdi. OpenBot chat tarixi bilan yangi Grok seansini boshladi. Agar bu xato yana koʻrinsa, xabaringizni yangi yon tarmoqda yuboring yoki boshqa model tanlang.\n{detail}",
  "error.provider.kiroNeedsV3Engine":
    "{provider} eski dvigatelida ushbu agent vositalaridan foydalana olmaydi. Ushbu maxsus ACP agentini tahrirlang, Argumentlar oxiriga “--agent-engine=v3” qoʻshing va xabarni qayta yuboring. Buning uchun Kiro CLI 2.36 yoki yangiroq versiya kerak.",
  "error.provider.antigravityRemoteWindowsSignIn":
    "Windows xostida Gemini Google sahifasini xostning oʻzida ochadi. Geminini xost kompyuterida ulang.",
  "error.provider.cursorArchivePath": "Cursor arxivida kutilmagan fayl bor.",
  "error.provider.cursorChecksum": "Cursor ishga tushirish muhiti nazorat summasi mos kelmadi.",
  "error.provider.cursorReleaseShape": "Cursor relizi kutilmagan tuzilishga ega.",
  "error.provider.cursorMissing": "Cursor yuklab olinmagan. Davom etish uchun uni OpenBotda yuklab oling.",
  "error.provider.cursorNotStarted": "Cursor agenti topildi, ammo uning versiyasini oʻqib boʻlmadi.",
  "error.provider.cursorVersionUnreadable": "Cursor agenti versiyasini oʻqib boʻlmadi.",
  "error.provider.cursorSignIn": "Cursordan foydalanish uchun Cursor bilan kiring yoki CURSOR_API_KEY ni belgilang.",
  "error.provider.cursorSignInUnusable":
    "Cursor kirish maʼlumotlaringiz bilan serveriga ulana olmadi. Internet aloqangizni tekshiring, soʻng Cursorga qayta kiring.",
  "error.provider.copilotAccountRefused":
    "GitHub ushbu hisobga Copilot CLI dan foydalanishga ruxsat bermaydi. Qayta kirish yordam bermaydi. GitHub tashkilotingiz maʼmuridan Copilot CLI siyosatini yoqishini soʻrang yoki Copilot tarifingizni tekshiring.",
  "error.provider.cursorCommandNoResult":
    "Cursor ushbu buyruq uchun natija qaytarmadi. U bajarilmagan boʻlishi mumkin.",
  "error.provider.cursorNoModels":
    "Cursor oʻz modellar roʻyxatini yubormadi. Cursorga qayta kirish uchun Ulashni tanlang. Agar bu xabar qolsa, Cursor tarifingiz modellarni oʻz ichiga olishini tekshiring.",
  "error.provider.geminiNoModels":
    "Gemini oʻz modellar roʻyxatini yubormadi. Google bilan qayta kirish uchun Ulashni tanlang. Agar bu xabar qolsa, Google hisobingiz Geminidan foydalana olishini tekshiring.",
  "error.provider.geminiModelsVerifyAccount":
    "Gemini undan foydalanishi uchun Google ushbu Google hisobini tasdiqlashi kerak. Ushbu hisob bilan Google Antigravity ilovasiga kiring va tasdiqlash bosqichlarini yakunlang. Soʻng Ulashni tanlang.",
  "error.provider.geminiModelsAccountRefused":
    "Google ushbu Google hisobiga Geminidan foydalanishga ruxsat bermaydi. Ushbu hisob bilan qayta kirish yordam bermaydi. Ulashni tanlang va boshqa Google hisobi bilan kiring.",
  "error.provider.clineArchivePath": "Cline arxivida kutilmagan yoʻl bor.",
  "error.provider.clinePackageMismatch": "Cline paketi ishga tushirish muhiti katalogiga mos kelmaydi.",
  "error.provider.clineChecksum": "Cline ishga tushirish muhiti nazorat summasi mos kelmadi.",
  "error.provider.clineLicenseChecksum": "Cline litsenziyasi nazorat summasi mos kelmadi.",
  "error.provider.clineMissing": "Cline yuklab olinmagan. Davom etish uchun uni OpenBotda yuklab oling.",
  "error.provider.clineOutdated": "Cline CLI {version} juda eski. OpenBot 3.0.68 yoki yangiroq versiyani talab qiladi.",
  "error.provider.clineNotStarted": "Cline ishga tushmadi. Terminalda `cline --version` buyrugʻini ishga tushiring.",
  "error.provider.clineVersionUnreadable": "Cline CLI versiyasini oʻqib boʻlmadi.",
  "error.provider.clineSignIn": "Clinedan foydalanish uchun Cline bilan kiring yoki CLINE_API_KEY ni belgilang.",
  "error.provider.kimiArchivePath": "Kimi arxivida kutilmagan yoʻl bor.",
  "error.provider.kimiChecksum": "Kimi ishga tushirish muhiti nazorat summasi mos kelmadi.",
  "error.provider.kimiLicenseChecksum": "Kimi litsenziyasi nazorat summasi mos kelmadi.",
  "error.provider.kimiMissing": "Kimi yuklab olinmagan. Davom etish uchun uni OpenBotda yuklab oling.",
  "error.provider.kimiOutdated": "Kimi CLI {version} juda eski. OpenBot 1.52.0 yoki yangiroq versiyani talab qiladi.",
  "error.provider.kimiNotStarted": "Kimi ishga tushmadi. Terminalda `kimi --version` buyrugʻini ishga tushiring.",
  "error.provider.kimiNeedsGit":
    "Kimi Git for Windows kerak boʻlgani uchun ishga tushmadi. OpenBot ishlayotgan kompyuterga gitforwindows.org saytidan Git for Windows ni oʻrnating, soʻng qayta urinib koʻring.",
  "error.provider.kimiVersionUnreadable": "Kimi CLI versiyasini oʻqib boʻlmadi.",
  "error.provider.kimiSignIn": "Kimidan foydalanish uchun Kimi Code bilan kiring.",
  "error.provider.kimiAccessDenied":
    "Kimi kirishni rad etdi (HTTP 403). Tarifingizga Kimi Code va tanlangan model kirishini tekshiring.",
  "error.provider.kimiRejectedRequest":
    "Kimi soʻrovni rad etdi (HTTP {status}). Qayta urinishdan oldin model, fayllar va ulangan ilovalarni tekshiring.",
  "error.provider.devinSignIn": "Devindan foydalanish uchun Devin bilan kiring.",
  "error.provider.copilotSignIn":
    "GitHub Copilotdan foydalanish uchun GitHub bilan kiring yoki COPILOT_GITHUB_TOKEN ni belgilang.",
  "error.provider.mistralSignIn":
    "Mistraldan foydalanish uchun Mistral bilan kiring yoki MISTRAL_API_KEY ni belgilang.",
  "error.provider.hermesMissing": "Hermes Agent oʻrnatilmagan. Uni oʻrnating, soʻng qayta urinib koʻring.",
  "error.provider.hermesNotStarted":
    "Hermes Agent ishga tushmadi. Terminalda `hermes --version` buyrugʻini ishga tushiring.",
  "error.provider.hermesOutdated":
    "Hermes Agent {version} Windowsda OpenBotga ulana olmaydi. Uni 0.23.6 yoki yangiroq versiyaga yangilash uchun terminalda `hermes update` buyrugʻini bajaring, soʻng OpenBotni qayta ishga tushiring.",
  "error.provider.hermesVersionUnreadable": "Hermes Agent versiyasini oʻqib boʻlmadi.",
  "error.provider.hermesSignIn":
    "Hermesdan foydalanish uchun Nous Portal bilan kiring yoki terminalda `hermes setup` buyrugʻini bajaring.",
  "error.provider.hermesImageRejected":
    "Model ushbu chatdagi rasmdan foydalana olmadi. Kichikroq rasm yuboring yoki boshqa fayldan foydalaning.",
  "error.provider.hermesRequestInvalid":
    "Model Hermes soʻrovi formatini rad etdi. Yangi chat boshlang yoki boshqa model tanlang.",
  "error.provider.hermesTurnFailed":
    "Hermes ushbu qadamni yakunlay olmadi. Agar yuqoridagi javobida sabab koʻrsatilgan boʻlsa, aytilganini bajaring. Aks holda xabaringizni qayta yuboring yoki bu agent uchun boshqa model tanlang.",
  "error.provider.hermesProviderFailed":
    "Model provayderi xato qaytargani uchun Hermes ushbu qadamni yakunlay olmadi. Quyidagi provayder xabarida aytilganini bajaring yoki bu agent uchun boshqa model tanlang, soʻng xabaringizni qayta yuboring.\n{detail}",
  "error.provider.hermesRefused":
    "Hermes ushbu xabarni boshlanishidan oldin rad etdi. Uni qayta yuboring. Agar Hermes har bir xabarni rad etsa, ushbu agent ishlayotgan kompyuterda OpenBotni qayta ishga tushiring.",
  "error.provider.hermesConnectionLost":
    "Ushbu xabar davomida Hermes ulanishini yoʻqotdi, shuning uchun ish tugagan-tugamaganini bilmaydi. Xabarni qayta yuborishdan oldin agent nima qilganini tekshiring.",
  "error.provider.hermesModelSwitchFailed":
    "Hermes oʻsha modelga oʻta olmadi. Xabaringizdagi model va provayder nomlarini tekshiring yoki model tanlagichdan ushbu agent uchun model tanlang.",
  "error.provider.hermesBackgroundTaskOff":
    "Windowsda fon vazifasi oʻchirilgani uchun Hermes ishga tushmayapti. Task Scheduler ni oching, Hermes vazifasini oʻng tugma bilan bosing va Enable ni tanlang. Soʻng OpenBotni qayta ishga tushiring.",
  "error.provider.hermesBackgroundServiceUnavailable":
    "Hermes fon xizmatini ishga tushira olmagani uchun Hermes agentlari hozir ishlay olmaydi. Boshqa agentlaringiz ishlashda davom etadi. Hermes ishlayotgan kompyuterda uning oʻrnatilishini tekshiring, soʻng OpenBotni qayta ishga tushiring.",
  "error.provider.copilotThinkingRejected":
    "GitHub Copilot ushbu modeldan foydalana olmadi: model fikrlash sozlamasini qabul qilmadi. Ushbu agent uchun boshqa model tanlang, soʻng xabaringizni qayta yuboring.",
  "error.provider.copilotAnswerIncomplete":
    "Model javobi tugamasidan oldin toʻxtadi. Xabaringizni qayta yuboring yoki ushbu agent uchun boshqa model tanlang.",
  "error.provider.usageLimitReached": "Hisob foydalanish limitiga yetdi.",
  "error.provider.claudeContextFull":
    "Ushbu chat Claude uchun juda uzun boʻlib qoldi. OpenBot chat tarixi bilan yangi Claude Code seansini boshladi. Qayta urinib koʻring.",
  "error.provider.claudeCompactionStopped":
    "Claude ushbu chatni ixchamlashda davom etdi, ammo u baribir juda toʻlib qoldi. Keyingi xabaringiz bu yerda yangi Claude seansini boshlaydi. Agent tafsilotlarni unutishi mumkin, shuning uchun muhim narsalarni takrorlang. Agar bu yana yuz bersa va model imkon bersa, Server sozlamalari → Provayderlar boʻlimida kattaroq “Chatlarni ixchamlashtirish chegarasi” oʻlchamini tanlang.",
  "error.provider.codexContextFull":
    "Ushbu chat {provider} uchun juda uzun boʻlib qoldi. OpenBot soʻnggi chat tarixi bilan yangi {provider} seansini boshladi. Xabaringizni qayta yuboring. Agar bu xabar yana chiqsa, agent sozlamalarini oching va yangi chat boshlang.",
  "error.provider.codexContextRestarted":
    "Ushbu chat {provider} uchun juda uzun boʻlib qoldi. OpenBot soʻnggi chat tarixi bilan yangi {provider} seansini boshladi va xabaringizni qayta yubordi.",
  "error.provider.codexCompactionRefused":
    "{provider} ushbu chatni ixchamlashni rad etdi. OpenBot soʻnggi chat tarixi bilan yangi {provider} seansini boshladi. Agent eski tafsilotlarni unutishi mumkin. Xabaringizni qayta yuboring. Agar bu xabar yana chiqsa, yangi chat boshlang.",
  "error.provider.codexCompactionRestarted":
    "{provider} ushbu chatni ixchamlashni rad etdi. OpenBot soʻnggi chat tarixi bilan yangi {provider} seansini boshladi va xabaringizni qayta yubordi. Agent eski tafsilotlarni unutishi mumkin.",
  "error.provider.claudeApiKeyNoCredit":
    "Anthropic API kalitining kredit balansi juda past. Claude tarifi API kaliti bilan yuborilgan soʻrovlarni qoplamaydi. Anthropic Console da kredit qoʻshing yoki Sozlamalarda Claudega kiring va agentning model menyusida Claude hisobini tanlang.",
  "error.provider.claudeAccountNoCredit":
    "Claude hisobingizning kredit balansi juda past. Tezkor rejim kabi baʼzi soʻrovlar Claude tarifingizda limit qolgan boʻlsa ham foydalanish kreditlaridan sarflaydi. Claude hisobingizga foydalanish kreditlari qoʻshing yoki agentning model menyusida boshqa model tanlang.",
  "error.provider.claudeSpendLimitReached":
    "Claude tashkilotingiz Claude hisobingiz uchun sarf limitini belgilagan va siz unga yetdingiz. Claude tashkilotingiz maʼmuridan uni oshirishini soʻrang. Hozir davom etish uchun agentning model menyusida boshqa provayder yoki Claude hisobidan model tanlashingiz mumkin.",
  "error.provider.claudeEnvTokenRefused":
    "Claude CLAUDE_CODE_OAUTH_TOKEN dagi kirish tokenini rad etdi. Qayta kirish uni almashtirmaydi. OpenBot ishlayotgan kompyuterning muhit oʻzgaruvchilarida yoki Claude Code sozlamalarida ushbu oʻzgaruvchini olib tashlang yoki almashtiring, soʻng OpenBotni qayta ishga tushiring.",
  "error.provider.claudeEnvTokenRefusedSetting":
    "Claude sozlamalarining Muhit boʻlimidagi CLAUDE_CODE_OAUTH_TOKEN kirish tokenini Claude rad etdi. Qayta kirish uni almashtirmaydi. Oʻsha yerda oʻzgaruvchini olib tashlang yoki almashtiring, soʻng xabaringizni qayta yuboring.",
  "error.provider.codexWorkspaceNoCredit":
    "ChatGPT ish maydoningizda kreditlar tugadi. Bular OpenBot kreditlari emas, ChatGPT kreditlaridir. ChatGPT hisobingizda ish maydoniga kredit qoʻshing yoki agentning model menyusida boshqa model tanlang.",
  "error.provider.codexWorkspaceMemberNoCredit":
    "ChatGPT ish maydoningizda kreditlar tugadi. Bular OpenBot kreditlari emas, ChatGPT kreditlaridir. ChatGPT ish maydoni egasidan kredit qoʻshishini soʻrang yoki agentning model menyusida boshqa model tanlang.",
  "error.provider.claudeExternalApiKeyRefused":
    "Claude Code Claude tarifingiz oʻrniga yaroqsiz Anthropic API kalitidan foydalanmoqda. Kalitni Claude Code sozlamalaridan yoki muhit oʻzgaruvchilaridan olib tashlang, soʻng OpenBotni qayta ishga tushiring.",
  "error.provider.claudeCustomEndpointBilling":
    "Claude Code soʻrovlarni Anthropicga emas, {host} ga yubormoqda: bu API manzili Claude Code sozlamalari yoki muhit oʻzgaruvchilarida belgilangan. {host} Claude tarifingiz emas, hisob balansi sababli soʻrovni rad etdi. {host} hisobingizga mablagʻ qoʻshing yoki agentning model menyusida boshqa model tanlang.\n{detail}",
  "error.provider.claudeCustomEndpointAccountBilling":
    "Ushbu agentning Claude hisobi {host} dan foydalanadi va u balans sababli soʻrovni rad etdi. U yerga mablagʻ qoʻshing yoki model menyusida boshqa Claude hisobini tanlang. Hisoblarni Provayderlar > Claude boʻlimida qoʻshing.\n{detail}",
  "error.provider.claudeServiceBlocked":
    "Claude xizmati ushbu soʻrovni blokladi. Bu odatda hisobingizdagi emas, Claude tomonidagi qisqa muammo boʻladi. Xabarni bir necha daqiqadan soʻng qayta yuboring.",
  "error.provider.foreignReasoning":
    "{provider} ushbu chatdagi oldingi fikrlashni qabul qilmadi, chunki uni boshqa hisob yoki API kaliti olgan edi. OpenBot chat tarixi bilan yangi {provider} seansini boshladi. Qayta urinib koʻring.",
  "error.provider.pinnedReasoning":
    "{provider} ushbu chatni {provider} sozlamalaringiz ruxsat bergan model provayderiga yubora olmadi, chunki chatdagi oldingi fikrlashni faqat uni yaratgan provayder oʻqiy oladi. Chat tarixi bilan yangi {provider} seansini boshlash uchun xabaringizni qayta yuboring.",
  "error.provider.blankHistoryText":
    "Saqlangan tarixida boʻsh xabar borligi sababli model ushbu chatni qabul qilmadi. OpenBot chat tarixi bilan yangi {provider} seansini boshladi. Qayta urinib koʻring.",
  "error.provider.duplicateToolResult":
    "Saqlangan tarixida bitta vosita chaqiruvi uchun ikkita natija borligi sababli model ushbu chatni qabul qilmadi. OpenBot chat tarixi bilan yangi {provider} seansini boshladi. Qayta urinib koʻring.",
  "error.provider.incompleteToolCall":
    "Saqlangan tarixidagi vosita chaqiruvi toʻliq boʻlmagani sababli model ushbu chatni qabul qilmadi. OpenBot chat tarixi bilan yangi {provider} seansini boshladi. Qayta urinib koʻring.",
  "error.provider.codexHistoryItemMissing":
    "Saqlangan tarixidagi band yetishmayotgani sababli Codex ushbu chatni davom ettira olmadi. OpenBot chat tarixi bilan yangi Codex seansini boshladi. Qayta urinib koʻring.",
  "error.provider.codexHistoryStepIncomplete":
    "Saqlangan tarixidagi qadam tugallanmagani sababli Codex ushbu chatni davom ettira olmadi. Keyingi xabaringiz chat tarixi bilan yangi Codex seansiga yuboriladi. Qayta urinib koʻring.",
  "error.provider.codexRequestRefused":
    "{provider} ushbu chat soʻrovini rad etdi va sababini koʻrsatmadi. Bu koʻp rasmli uzun chatda yuz berishi mumkin. OpenBot chat tarixi bilan yangi {provider} seansini boshladi. Qayta urinib koʻring.",
  "error.provider.codexSafetyBlockedAdvice":
    "{provider} xavfsizlik qoidalari sababli ushbu xabarni blokladi: {reason} Soʻrovingizni boshqa soʻzlar bilan qayta yuboring. Agar {provider} xabarlaringizni bloklashda davom etsa, yangi chat boshlang.",
  "error.provider.codexSafetyBlockedThreadAdvice":
    "{provider} xavfsizlik qoidalari sababli ushbu xabarni blokladi: {reason} Soʻrovingizni boshqa soʻzlar bilan qayta yuboring. Agar {provider} xabarlaringizni bloklashda davom etsa, asosiy chatdan yoki yangi yon tarmoqdan foydalaning.",
  "error.provider.codexSafetyBlockedChannelAdvice":
    "{provider} xavfsizlik qoidalari sababli ushbu xabarni blokladi: {reason} Soʻrovingizni boshqa soʻzlar bilan qayta yuboring. Agar {provider} xabarlaringizni bloklashda davom etsa, kanal sozlamalarida yangi suhbat boshlang.",
  "error.provider.codexSafetyBlockedLinkedChatAdvice":
    "{provider} xavfsizlik qoidalari sababli ushbu xabarni blokladi: {reason} Soʻrovingizni boshqa soʻzlar bilan qayta yuboring. Agar {provider} xabarlaringizni bloklashda davom etsa, agent uchun boshqa provayder tanlang.",
  "error.provider.codexSafetyBlocked":
    "{provider} xavfsizlik qoidalari sababli ushbu xabarni blokladi: {reason} Agent endi bu xabarni koʻrmaydi, shuning uchun u keyingi xabarlaringizni toʻxtatmaydi. Soʻrovingizni boshqa soʻzlar bilan qayta yuboring.",
  "error.provider.codexSafetyBlockedKept":
    "{provider} xavfsizlik qoidalari sababli ushbu xabarni blokladi: {reason} Agar {provider} keyingi xabarlaringizni ham bloklasa, yangi chat boshlang.",
  "error.provider.codexChatStopped":
    "{provider} ehtiyot chorasi sifatida ushbu chatni toʻxtatdi: {reason} Boshqa soʻzlar yoki boshqa model yordam bermasligi mumkin. Xuddi shu agent bilan davom etish uchun yangi chat boshlang.",
  "error.provider.codexConversationStopped":
    "{provider} ehtiyot chorasi sifatida ushbu suhbatni toʻxtatdi: {reason} Boshqa soʻzlar yoki boshqa model yordam bermasligi mumkin. Davom etish uchun yangi yon tarmoqdan foydalaning yoki kanal sozlamalarida yangi suhbat boshlang.",
  "error.provider.codexLinkedChatStopped":
    "{provider} ehtiyot chorasi sifatida ushbu bogʻlangan chatni toʻxtatdi: {reason} Boshqa soʻzlar yoki boshqa model yordam bermasligi mumkin. Bu yerda davom etish uchun agentga boshqa provayder tanlang.",
  "error.provider.claudeSafetyBlocked":
    "{provider} xavfsizlik qoidalari sababli ushbu xabarni blokladi. Agent endi bu xabarni koʻrmaydi, shuning uchun u keyingi xabarlaringizni toʻxtatmaydi. Soʻrovingizni boshqa soʻzlar bilan qayta yuboring.",
  "error.provider.claudeSafetyBlockedKept":
    "{provider} xavfsizlik qoidalari sababli ushbu xabarni blokladi. Agar {provider} keyingi xabarlaringizni ham bloklasa, yangi chat boshlang.",
  "error.provider.claudeSafetyBlockedDroppedAdvice":
    "{provider} xavfsizlik qoidalari sababli ushbu xabarni blokladi. Agent endi bu xabarni koʻrmaydi. Soʻrovingizni boshqa soʻzlar bilan qayta yuboring. Agar {provider} keyingi xabarlaringizni ham bloklasa, yangi chat boshlang.",
  "error.provider.claudeSafetyBlockedKeptAdvice":
    "{provider} xavfsizlik qoidalari sababli ushbu xabarni blokladi. Soʻrovingizni boshqa soʻzlar bilan qayta yuboring. Agar {provider} keyingi xabarlaringizni ham bloklasa, yangi chat boshlang.",
  "error.provider.claudeSafetyBlockedThreadAdvice":
    "{provider} xavfsizlik qoidalari sababli ushbu xabarni blokladi. Soʻrovingizni boshqa soʻzlar bilan qayta yuboring. Agar {provider} keyingi xabarlaringizni ham bloklasa, yangi yon tarmoqdan foydalaning yoki kanal sozlamalarida yangi suhbat boshlang.",
  "error.provider.claudeSafetyBlockedLinkedChatAdvice":
    "{provider} xavfsizlik qoidalari sababli ushbu xabarni blokladi. Soʻrovingizni boshqa soʻzlar bilan qayta yuboring. Agar {provider} keyingi xabarlaringizni ham bloklasa, agent uchun boshqa provayder tanlang.",
  "error.provider.codexAudioRefused":
    "Bu model audioni tinglay olmaydi, shuning uchun ushbu chatdagi ovozni qabul qilmadi. OpenBot chat tarixi bilan yangi Codex seansini boshladi. Davom etish uchun soʻrovingizni qayta yuboring va agentdan ovozsiz ishlashini soʻrang. Ovozni tekshirish uchun agentning model menyusida audioni tinglay oladigan model tanlang.",
  "error.provider.codexAudioUnreadable":
    "Model ushbu chatdagi ovozni oʻqiy olmadi. OpenBot chat tarixi bilan yangi Codex seansini boshladi. Qayta urinib koʻring. Agar ovoz fayli yuborgan boʻlsangiz, boshqasini yuboring.",
  "error.provider.codexAccountSettingsUnreadable":
    "Codex ChatGPT hisobingiz sozlamalarini yuklay olmadi, shuning uchun agent toʻxtadi. Qayta urinib koʻring. Agar yana toʻxtasa, Server sozlamalari → Provayderlar boʻlimida ChatGPT uchun Qayta ulashni tanlang.",
  "error.provider.imageTooSmall":
    "Rasm juda kichik boʻlgani uchun model ushbu chatdagi rasmni qabul qilmadi. OpenBot chat tarixi bilan yangi {provider} seansini boshladi. Qayta urinib koʻring.",
  "error.provider.imageTooLarge":
    "Rasm juda katta boʻlgani uchun model ushbu chatdagi rasmni qabul qilmadi. OpenBot chat tarixi bilan yangi {provider} seansini boshladi. Qayta urinib koʻring.",
  "error.provider.imageCountLimit":
    "Chatda rasmlar juda koʻp boʻlgani uchun model ushbu chatni qabul qilmadi. OpenBot chat tarixi bilan yangi {provider} seansini boshladi. Qayta urinib koʻring.",
  "error.provider.imageCountLimitRepeated":
    "Model ushbu chatni yana qabul qilmadi: unda rasmlar juda koʻp. Bitta vazifa ushbu model qabul qiladiganidan koʻproq rasm ochmoqda, shuning uchun yangi seans yordam bermaydi. Yangi chatni tanlang va agentdan har bir qadamda kamroq rasm ochishini soʻrang yoki koʻproq rasm qabul qiladigan model tanlang.",
  "error.provider.imageUnreadable":
    "Model ushbu chatdagi rasmni oʻqiy olmadi. OpenBot chat tarixi bilan yangi {provider} seansini boshladi. Qayta urinib koʻring. Agar rasm yuborgan boʻlsangiz, boshqasini yuboring.",
  "error.provider.mediaUnreadable":
    "Model ushbu chatdagi faylni oʻqiy olmadi. OpenBot chat tarixi bilan yangi {provider} seansini boshladi. Qayta urinib koʻring. Agar rasm yoki fayl yuborgan boʻlsangiz, boshqasini yuboring. Agar xato davom etsa, boshqa model tanlang.",
  "error.provider.requestTooLarge":
    "Ushbu chat modelga yuborish uchun juda katta boʻlib qoldi. Bunga koʻpincha chatdagi rasmlar sabab boʻladi. OpenBot chat tarixi bilan yangi {provider} seansini boshladi. Qayta urinib koʻring.",
  "error.provider.opencodeSessionRejected":
    "OpenCode soʻrovni rad etdi va sababini koʻrsatmadi. Bu uzun chatda yoki modelni oʻzgartirgandan keyin yuz berishi mumkin. OpenBot chat tarixi bilan yangi OpenCode seansini boshladi. Qayta urinib koʻring. Agar xato davom etsa, boshqa model yoki pastroq daraja tanlang.",
  "error.provider.opencodeRequestRefused":
    "Model provayderi ushbu chatni rad etdi. OpenBot chat tarixi bilan yangi OpenCode seansini boshladi. Agar bu xato yana koʻrinsa, xabaringizni yangi yon tarmoqda yuboring yoki boshqa model tanlang.\n{detail}",
  "error.provider.opencodeInputRefused":
    "Model ushbu chat mazmunini rad etdi va sababini koʻrsatmadi. Bunga chatdagi PDF yoki rasm kabi fayl sabab boʻlishi mumkin. OpenBot chat tarixi bilan yangi OpenCode seansini boshladi. Xabaringizni faylsiz qayta yuboring yoki boshqa model tanlang.",
  "error.provider.opencodeImageRequestCancelled":
    "Model provayderi rasmingiz bilan yuborilgan soʻrovni toʻxtatdi va sababini koʻrsatmadi. OpenBot ushbu chatni rasmsiz davom ettiradi. Xabaringizni rasmsiz qayta yuboring yoki rasmlarni oʻqiy oladigan model tanlang.",
  "error.provider.opencodeCompactionFailed":
    "Model kontekst oynasida joy ochish uchun ushbu uzun chatni qisqartira olmadi. OpenBot chat tarixi bilan yangi OpenCode seansini boshladi. Qayta urinib koʻring. Agar xato davom etsa, kuchliroq model tanlang.",
  "error.provider.museMcpStartupFault":
    "Muse Code MCP serverini ishga tushira olmadi va ushbu seansda MCP ni blokladi. OpenBot chat tarixi bilan yangi Muse Code seansini boshladi. Qayta urinib koʻring. Agar xato davom etsa, ushbu agent uchun Kompyuter boshqaruvini yoki xatoga uchragan MCP serverini oʻchiring.",
  "error.provider.claudeSessionMissing":
    "Claude Code ushbu chatning saqlangan seansini topa olmadi. OpenBot chat tarixi bilan yangi Claude Code seansini boshladi. Qayta urinib koʻring.",
  "error.provider.claudeMcpHistoryRefused":
    "Model ushbu chatdagi oldingi vosita chaqiruvini oʻqiy olmadi. OpenBot chat tarixi bilan yangi Claude Code seansini boshladi. Qayta urinib koʻring. Agar xato davom etsa, boshqa model tanlang.",
  "error.provider.opencodeSessionMissing":
    "OpenCode ushbu chatning saqlangan seansini topa olmadi. OpenBot chat tarixi bilan yangi OpenCode seansini boshladi. Qayta urinib koʻring.",
  "error.provider.sessionTurnLimit":
    "Model xizmati bitta seansda faqat maʼlum sondagi qadamlarga ruxsat beradi va ushbu chat unga yetdi. OpenBot chat tarixi bilan yangi {provider} seansini boshladi. Qayta urinib koʻring.",
  "error.provider.grokSignIn":
    "Grokdan foydalanish uchun `grok login` buyrugʻini bajaring yoki XAI_API_KEY ni belgilang.",
  "error.provider.acpSignInNoStart":
    "Provayder ishga tushmadi, shuning uchun kirish boshlanmadi. Qayta urinib koʻring yoki OpenBotni qayta ishga tushiring.",
  "error.provider.acpSignInTimedOut": "Kirish vaqti tugadi.",
  "error.provider.acpSignInStopped": "Kirish yakunlanishidan oldin toʻxtadi.",
  "error.provider.geminiNoBrowserUseCode":
    "Ushbu kompyuterda Google orqali kirish uchun brauzer yoʻq. Kod bilan kirishni tanlang, havolani istalgan qurilmada oching, soʻng kodni joylashtiring.",
  "error.provider.geminiOtherDeviceUseCode":
    "Gemini oʻz kirish sahifasini faqat oʻzi ishlayotgan kompyuterda koʻrsata oladi. Kod bilan kirishni tanlang, havolani istalgan qurilmada oching, soʻng kodni joylashtiring.",
  "error.provider.geminiOtherDeviceAccount":
    "Gemini oʻz kirish sahifasini faqat oʻzi ishlayotgan kompyuterda koʻrsata oladi. Kod bilan hisob qoʻshishni tanlang, havolani istalgan qurilmada oching, soʻng kodni joylashtiring.",
  "error.provider.geminiBrowserUnavailable":
    "Gemini kirish sahifasini ocha olmadi. Brauzer va xdg-utils ni oʻrnating, soʻng ushbu xostdagi ish stoli seansidan ulang. Ish stolisiz server ushbu kirishni yakunlay olmaydi.",
  "error.provider.geminiBrowserOpenFailed":
    "Gemini brauzeringizda kirish sahifasini ocha olmadi. Standart brauzeringizni tekshiring, soʻng qayta ulang.",
  "error.provider.acpSignInFailed": "Kirish yakunlanmadi.",
  "error.provider.acpSignInFailedReason": "Kirish yakunlanmadi: {reason}",
  "error.provider.acpSignInNetwork":
    "Kirish provayder serveriga ulana olmadi. OpenBot ishlayotgan kompyuterning tarmoq aloqasi va DNS sozlamalarini tekshiring, soʻng qayta urinib koʻring.",
  "error.provider.cursorBrowserOpenFailed":
    "Cursor brauzeringizda kirish sahifasini ocha olmadi. Sahifani OpenBotdan ochish uchun Kod bilan kirishni tanlang yoki Cursor API kaliti bilan ulang.",
  "error.provider.cursorSignInUnfinished":
    "Cursor orqali kirish yakunlanmadi. Qayta urinib koʻring. Agar yana xatoga uchrasa, ushbu kompyuterda VPN yoki antivirus Cursorni bloklamayotganiga ishonch hosil qiling.",
  "error.provider.acpSignOutFailed": "Chiqish yakunlanmadi.",
  "error.provider.acpSignOutFailedReason": "Chiqish yakunlanmadi: {reason}",
  "error.provider.acpSignInMethodMissing":
    "Bu provayder ushbu kompyuterda bunday kirish usulini taqdim etmaydi. Provayderni yangilang, soʻng qayta urinib koʻring.",
  "error.provider.httpsSignInLinkOnly": "Brauzerda faqat HTTPS kirish havolalari ochilishi mumkin.",
  "error.provider.geminiKeyRefused":
    "Gemini saqlangan API kalitini rad etdi. Sozlamalarda kalitni almashtiring yoki oʻchiring, soʻng qayta ulang.",
  "error.provider.geminiKeyRateLimited":
    "Saqlangan Gemini API kalitingiz tezlik limiti yoki kvotasiga yetgani uchun Gemini soʻrovni rad etdi. Google tarifingiz oʻrniga ushbu kalit ishlatilmoqda. Bir necha daqiqa kuting yoki boshqa model tanlang, soʻng qayta urinib koʻring. Google tarifingizdan foydalanish uchun Sozlamalarda kalitni oʻchiring.\n{detail}",
  "error.provider.geminiKeyCreditsDepleted":
    "Saqlangan Gemini API kalitingizda kreditlar qolmadi. Google tarifingiz oʻrniga ushbu kalit ishlatilmoqda. AI Studio da kalitga kredit qoʻshing yoki Google tarifingizdan foydalanish uchun Sozlamalarda kalitni oʻchiring.\n{detail}",
  "error.provider.geminiKeyQuotaZero":
    "Saqlangan Gemini API kalitingizda ushbu model uchun kvota yoʻq. Google tarifingiz oʻrniga ushbu kalit ishlatilmoqda. Boshqa model tanlang yoki Google tarifingizdan foydalanish uchun Sozlamalarda kalitni oʻchiring.\n{detail}",
  "error.provider.geminiAccountSettingsUnreadable":
    "Gemini ushbu hisobning sozlamalar faylini ocha olmagani uchun kira olmayapti. Ushbu hisobni oʻchiring va qayta qoʻshing.",
  "error.provider.geminiSettingsUnreadable":
    "Gemini ushbu kompyuterdagi sozlamalar faylini ocha olmagani uchun kira olmayapti. Geminidan foydalanayotgan boshqa ilovalardan chiqing, soʻng OpenBotdan chiqib uni qayta oching.",
  "error.provider.geminiAccountDisabled":
    "Google ushbu Google hisobini Gemini uchun oʻchirib qoʻydi. Bloklash xabaringizga emas, hisobga qoʻyilgan. Boshqa provayderdan model tanlang yoki Googledan hisobni qayta yoqishni soʻrang: {link}",
  "error.provider.geminiVerificationRequired":
    "Gemini javob berishi uchun Google hisobingizni tasdiqlashi kerak. Brauzerda Google hisobingizni tasdiqlang, soʻng xabaringizni qayta yuboring.",
  "error.provider.geminiSignInVerifyAccount":
    "Gemini undan foydalanishi uchun Google ushbu Google hisobini tasdiqlashi kerak. Brauzeringizdagi birinchi Antigravity varagʻida Tasdiqlash tugmasini bosing va Google bosqichlarini yakunlang. Soʻng qayta urinib koʻring.",
  "error.provider.geminiSignInAccountRefused":
    "Google ushbu Google hisobiga Geminidan foydalanishga ruxsat bermaydi. Sababi brauzeringizdagi birinchi Antigravity varagʻida koʻrsatilgan. Oʻsha sahifada muammoni tuzating yoki boshqa Google hisobidan foydalaning. Soʻng qayta urinib koʻring.",
  "error.provider.geminiSignInCheckUnreachable":
    "Gemini kirishni tekshirish uchun Googlega ulana olmadi. OpenBot ishlayotgan kompyuterning tarmoq aloqasini hamda foydalanayotgan boʻlsa VPN yoki proksisini tekshiring. Soʻng qayta urinib koʻring.",
  "error.provider.geminiSignInGoogleUnreachable":
    "Google kirishni qabul qildi, ammo shundan keyin Gemini Googlega ulana olmadi. OpenBot ishlayotgan kompyuterning tarmoq aloqasini va foydalanayotgan boʻlsa proksisini tekshiring. Soʻng qayta urinib koʻring.",
  "error.provider.geminiSignInSetupFailed":
    "Google kirishni qabul qildi, ammo ushbu hisob uchun Geminini sozlay olmadi. Keyinroq qayta urinib koʻring.",
  "error.provider.keyProviderRefused":
    "{provider} saqlangan API kalitini rad etdi. Sozlamalarda kalitni almashtiring yoki oʻchiring, soʻng qayta urinib koʻring.",
  "error.provider.keyProviderNoBalance":
    "Saqlangan API kalitining {provider} hisobida balans yoʻq. Hisobga kredit qoʻshing, soʻng qayta urinib koʻring.",
  "error.provider.keyProviderLowCredit":
    "Saqlangan API kalitining {provider} hisobida ushbu modeldan javob olish uchun yetarli kredit yoʻq. Hisobga kredit qoʻshing yoki boshqa model tanlang, soʻng qayta urinib koʻring.",
  "error.provider.modelServiceFailure":
    "{provider} xizmati band yoki unda xato bor. Bir necha daqiqadan soʻng qayta urinib koʻring yoki boshqa model tanlang.",
  "error.provider.modelServiceRefused":
    "Model xizmati soʻrovni rad etdi. Boshqa model tanlang yoki xizmatda ushbu modelga kirish ruxsatingizni tekshiring.",
  "error.provider.modelServiceRefusedReason":
    "Model xizmati soʻrovni rad etdi: {reason}. Boshqa model tanlang yoki xizmatda ushbu modelga kirish ruxsatingizni tekshiring.",
  "error.provider.openrouterGuardrailBlocked":
    "OpenRouter ning prompt injection himoyasi ushbu soʻrovni blokladi. Kalitingiz ishlayapti. openrouter.ai saytida Prompt injection detection sozlamasini Flag yoki Off qiling. Bu chat yoki tarmoq bloklangan matnni saqlab qoladi. Agar ushbu sozlamani oʻzgartira olmasangiz, yangisida davom eting.",
  "error.provider.openrouterGuardrailBlockedPatterns":
    "OpenRouter ning prompt injection himoyasi ushbu soʻrovni blokladi. Kalitingiz ishlayapti. openrouter.ai saytida Prompt injection detection sozlamasini Flag yoki Off qiling. Bu chat yoki tarmoq bloklangan matnni saqlab qoladi. Agar ushbu sozlamani oʻzgartira olmasangiz, yangisida davom eting.\nAndozalar: {patterns}",
  "error.provider.messageTooLarge": "{provider} {limit} MB dan katta xabar yuborgani uchun OpenBot uni toʻxtatdi.",
  "error.provider.customAgentIdInvalid":
    "Agent ID si kichik harflar, raqamlar yoki `-` dan iborat boʻlishi va ichki provayder ID si bilan bir xil boʻlmasligi kerak.",
  "error.provider.customAgentEnvInvalid":
    "Oʻzgaruvchi nomi harflar, raqamlar yoki `_` dan iborat boʻlishi va raqam bilan boshlanmasligi kerak. Har bir nomdan bir marta, koʻpi bilan 16 ta nomdan foydalaning.",
  "error.provider.customAgentUsagePromptInvalid":
    "Foydalanish buyrugʻi koʻpi bilan 256 belgili bir qator boʻlishi kerak.",
  "error.provider.customAgentCommandInvalid":
    "Buyruq toʻliq yoʻl, ~/ bilan boshlanadigan yoʻl yoki boʻsh joylarsiz buyruq nomi boʻlishi kerak.",
  "error.provider.customAgentArgsInvalid":
    "Argumentda yangi qator belgisi boʻlishi mumkin emas. Koʻpi bilan 32 ta argumentdan foydalaning.",
  "error.provider.customAgentWindowsScript":
    ".cmd yoki .bat buyrugʻining argumentlarida faqat harflar, raqamlar va - _ . , : = @ + / \\ belgilari boʻlishi mumkin.",
  "error.provider.customAgentNotFound": "OpenBot {command} ni topa olmadi. Buyruqning toʻliq yoʻlini kiriting.",
  "error.provider.customAgentProgramMissing":
    "OpenBot {agent} dasturini topa olmadi. Server sozlamalari → Provayderlar boʻlimida uni ACP reyestridan qayta oʻrnating yoki Maxsus agentlarda buyrugʻini oʻzgartiring.",
  "error.provider.customAgentCheckTimedOut": "Agent 20 soniya ichida javob bermadi.",
  "error.provider.customAgentCheckStopped": "Agent javob berishidan oldin toʻxtadi.",
  "error.provider.customAgentProtocolVersion":
    "Agent ACP ning {version} versiyasidan foydalanadi. OpenBot 1-versiyadan foydalanadi.",
  "error.provider.customAgentCheckFailed": "Agent ACP agenti sifatida javob bermadi.",
  "error.provider.customAgentRequestRefused":
    "{agent} OpenBotdan kelgan seans soʻrovini qabul qilmadi. {agent} ni yangilang yoki Maxsus agentlarda uning buyrugʻini oʻzgartiring.",
  "error.provider.customAgentRemoveBusy":
    "Ushbu maxsus agentni oʻchirishdan oldin faol qadam va navbat tugashini kuting.",
  "error.provider.customAgentNone": "Hech qanday maxsus agent saqlanmagan.",
  "error.provider.customAgentsUnavailable":
    "Ushbu server maxsus agentlarini oʻzgartira olmaydi. Undagi OpenBotni yangilang.",
  "error.provider.customAgentMissing": "Bu maxsus agent hozir saqlanmagan. Boshqa model tanlang.",
  "error.provider.customAgentSignIn": "Agentning oʻz buyrugʻi bilan kiring, soʻng qayta urinib koʻring.",
  "error.provider.customAgentsReadOnly":
    "Saqlangan maxsus agentlar OpenBotning yangiroq versiyasi tomonidan yozilgan yoki faylni oʻqib boʻlmaydi. Ularni oʻzgartirish uchun OpenBotni yangilang.",
  "error.provider.customAgentNoSecureStorage":
    "Ushbu kompyuterda xavfsiz xotira yoʻq, shuning uchun muhit qiymatlarini saqlab boʻlmaydi. Ularni olib tashlang va qayta urinib koʻring.",
  "error.provider.customAgentNotSaved": "Bu maxsus agent saqlanmagan. Roʻyxatni yangilang va qayta urinib koʻring.",
  "error.provider.customAgentWorkspaceOnly":
    "{reason}. Faqat ish maydoni rejimi buni bloklaydi. Toʻliq kirishni sinab koʻring.",
  "error.provider.qoderSessionFolder":
    "Faqat ish maydoni rejimi Qoderga seansini saqlashga ruxsat bermadi. Agent sozlamalari > Jildlar > Jild qoʻshish… boʻlimida faqat “~/{home}/projects/{folder}” ni tanlang yoki kiriting. Toʻliq kirishni faqat Qoderga ishonsangiz sinab koʻring.",
  "error.provider.qoderSessionBlocked":
    "Faqat ish maydoni rejimi Qoderga seansini saqlashga ruxsat bermadi. Agent sozlamalari > Jildlar > Jild qoʻshish… boʻlimida “~/{home}/projects” ichidan faqat ushbu loyiha jildini tanlang yoki kiriting. Toʻliq kirishni faqat Qoderga ishonsangiz sinab koʻring.",
  "error.provider.customAgentModelsNotListed": "{agent} oʻz modellarini roʻyxatlamadi. {reason}",
  "error.provider.customAgentTooMany": "Koʻpi bilan {count} ta maxsus agent saqlashingiz mumkin.",
  "error.provider.customAgentEnvValueMissing": "{name} uchun qiymat kiriting.",
  "error.provider.off": "{provider} OpenBotda oʻchirilgan. Avval uni provayder sozlamalarida yoqing.",
  "error.provider.inUse":
    "Biror agent {provider} dan foydalanmoqda. Ushbu provayderni oʻchirishdan oldin uning modelini oʻzgartiring.",
  "error.provider.useBusy": "Provayder tekshiruvi yoki kirishi tugashini kuting, soʻng qayta urinib koʻring.",
  "error.provider.useSettingsReadOnly":
    "Saqlangan provayder sozlamalarini oʻqib boʻlmadi. Ularni oʻzgartirishdan oldin OpenBotni yangilang.",
  "error.provider.useChangeFailed": "OpenBot provayder sozlamasini oʻzgartira olmadi.",
  "error.provider.accountsUnsupported": "{provider} faqat bitta hisobni saqlay oladi.",
  "error.provider.accountPoolUnsupported":
    "{provider} agentlarni hisoblar oʻrtasida taqsimlay olmaydi. Har bir agentning hisobini alohida tanlang.",
  "error.provider.accountNeedsConnection": "Boshqa hisob qoʻshishdan oldin {provider} ni ulang.",
  "error.provider.usageResetUnsupported": "{provider} foydalanish limitlarini tiklay olmaydi.",
  "error.provider.signOutUnsupported": "OpenBot {provider} kirishini uza olmaydi.",
  "error.provider.usageResetNotConnected": "Foydalanishini tiklashdan oldin ushbu {provider} hisobiga qayta kiring.",
  "error.provider.accountLimit": "{provider} koʻpi bilan {limit} ta hisobni saqlay oladi.",
  "error.provider.accountNotFound": "Ushbu {provider} hisobi bu kompyuterda yoʻq. Yangilang va qayta urinib koʻring.",
  "error.provider.accountAlreadyAdded": "Ushbu {provider} hisobi allaqachon ulangan.",
  "error.provider.accountAlreadyAddedFromBrowser":
    "Google allaqachon ulangan {provider} hisobi bilan kirdi. Google veb-brauzeringizda kirilgan hisobdan foydalanadi. Boshqa hisob qoʻshish uchun Kod bilan hisob qoʻshishni tanlang, soʻng Google sahifasida kerakli hisobni tanlang.",
  "error.provider.accountNeedsSignIn":
    "Ushbu {provider} hisobi roʻyxatda allaqachon bor ({account}), ammo unga qayta kirish kerak. Server sozlamalari → Provayderlar boʻlimida uning uchun Qayta kirishni tanlang.",
  "error.provider.accountNeedsSignInFromBrowser":
    "Google roʻyxatda allaqachon bor ({account}), ammo qayta kirishni talab qiladigan {provider} hisobi bilan kirdi. Uning uchun Qayta kirishni tanlang. Boshqa hisob qoʻshish uchun Kod bilan hisob qoʻshishni tanlang, soʻng Google sahifasida kerakli hisobni tanlang.",
  "error.provider.claudeAccountAlreadyAdded":
    "Ushbu Claude hisobi allaqachon ulangan. Boshqa Claude hisobini qoʻshish uchun brauzeringizda Claude veb-saytidan chiqing, soʻng hisobni qayta qoʻshing.",
  "error.provider.codexWorkspaceAlreadyAdded":
    "“{workspace}” {provider} ish maydoni allaqachon ulangan. Boshqa ish maydonini qoʻshish uchun Hisob qoʻshish tugmasini qayta bosing va kirish sahifasida boshqa ish maydonini tanlang. Agar sahifa ish maydonini soʻramasa, avval brauzeringizda chatgpt.com dan chiqing.",
  "error.provider.codexAccountAlreadyAdded":
    "Ushbu {provider} hisobi allaqachon ulangan. Boshqa ish maydonini qoʻshish uchun Hisob qoʻshish tugmasini qayta bosing va kirish sahifasida boshqa ish maydonini tanlang. Agar sahifa ish maydonini soʻramasa, avval brauzeringizda chatgpt.com dan chiqing.",
  "error.provider.accountDefault": "Birinchi {provider} hisobini oʻchirib boʻlmaydi.",
  "error.provider.accountUsesKey":
    "Ushbu {provider} hisobi saqlangan API kalitidan foydalanadi va kirish seansiga ega emas. Kalitni Server sozlamalari → Provayderlar boʻlimida oʻzgartiring.",
  "error.provider.accountNeedsKey":
    "Birinchisidan keyingi {provider} hisobi API kalitidan foydalanadi. Ushbu qurilmada OpenBotni yangilang, soʻng qayta urinib koʻring.",
  "error.provider.accountKeyRefused":
    "{provider} ushbu API kalitini qabul qilmadi. Kalitni tekshiring, soʻng qayta urinib koʻring.",
  "error.provider.accountKeyUnreachable":
    "OpenBot API kalitini tekshirish uchun {provider} ga ulana olmadi. Internet aloqasini tekshiring, soʻng qayta urinib koʻring.",
  "error.provider.accountKeySignedOut":
    "{provider} endi ushbu hisobning API kalitini qabul qilmaydi. Hisobga yangi kalit bering.",
  "error.provider.accountInUse": "Ushbu hisobdagi agent ishlamoqda. Agent toʻxtagach qayta urinib koʻring.",
  "error.provider.accountsReadOnly":
    "Saqlangan provayder hisoblarini oʻqib boʻlmadi. Ularni oʻzgartirishdan oldin OpenBotni yangilang.",
  "error.provider.accountSignedOut": "Ushbu {provider} hisobidan chiqilgan. Qayta kiring.",
  "error.provider.poolSignedOut": "{provider} ning 1-hisobidan chiqilgan. {reason}",
  "error.provider.poolSignedOutNamed": "“{account}” {provider} hisobidan chiqilgan. {reason}",
  "error.provider.poolLeftOut":
    "Boshqa barcha hisoblar toʻplamdan chiqarib qoʻyilgan. Server sozlamalari > Provayderlar boʻlimida qayta kiring yoki hisobni toʻplamga qaytaring.",
  "error.provider.poolLimited":
    "Boshqa barcha hisoblar foydalanish limitiga yetgan. Server sozlamalari > Provayderlar boʻlimida qayta kiring yoki limit tiklanishini kutib xabarni qayta yuboring.",
  "error.provider.poolLimitedUntil":
    "Boshqa barcha hisoblar foydalanish limitiga yetgan. Server sozlamalari > Provayderlar boʻlimida qayta kiring yoki {time} dan keyin xabarni qayta yuboring.",
  "error.provider.poolLeftOutOrLimited":
    "Boshqa hisoblar toʻplamdan chiqarilgan yoki foydalanish limitiga yetgan. Server sozlamalari > Provayderlar boʻlimida qayta kiring yoki hisobni toʻplamga qaytaring.",
  "error.provider.poolNoneReady":
    "Toʻplamda boshqa tayyor hisob yoʻq. Server sozlamalari > Provayderlar boʻlimida qayta kiring yoki hisoblarni tekshiring.",
  "error.provider.workflowChatClaudeKey":
    "Claude kirish muddatingiz tugadi. Qayta kiring yoki API kalitingizdan foydalaning: Server sozlamalari > Provayderlar boʻlimida chiqib ketgan Claude hisobi uchun Uzishni tanlang. Shunda oʻsha hisobdagi barcha agentlar kalitdan foydalanadi.",
  "error.provider.sessionSettingUnavailable": "Ushbu sozlama joriy provayder seansida mavjud emas.",
  "error.provider.sessionSettingInvalid": "Ushbu qiymat bu sozlama uchun mavjud emas.",
  "error.provider.sessionSettingsBusy": "Seans sozlamasini oʻzgartirishdan oldin joriy qadam tugashini kuting.",
  "error.provider.sessionSettingsTimedOut": "Agent seansi oʻz vaqtida javob bermadi. Qayta urinib koʻring.",
  "error.provider.piOutdated":
    "Pi {version} juda eski. Mahalliy RPC va MCP qoʻllab-quvvatlashi uchun Pi 1.1.0 yoki yangiroq versiyani oʻrnating.",
  "error.provider.nativeMissing": "{provider} CLI oʻrnatilmagan. Uni Sozlamalarda yuklab oling.",
  "error.provider.nativeNotStarted":
    "OpenBot siz oʻrnatgan {provider} ni topdi, ammo u ishga tushmadi. {provider} ni yangilang yoki qayta oʻrnating, soʻng qayta urinib koʻring.",
  "error.provider.nativeManagedNotStarted":
    "Ushbu server ishlayotgan kompyuterda {provider} ishga tushmadi. Oʻsha kompyuterda OpenBotni qayta ishga tushiring. Agar baribir ishga tushmasa, Yordam > Muammo haqida xabar berish bandini tanlang.",
  "error.provider.nativeVersionUnreadable": "{provider} CLI versiyasini oʻqib boʻlmadi.",
  "error.provider.piSessionBusy": "Joriy Pi qadami tugashini kuting.",
  "error.provider.acpSessionBusy":
    "{provider} hali toʻxtatilgan qadamni yakunlamoqda. Bir ozdan keyin qayta urinib koʻring.",
  "error.provider.acpSettingsConflict":
    "OpenBot sozlamalarni qoʻllayotgan paytda {provider} ushbu chatni oʻzgartirdi. Qayta urinib koʻring.",
  "error.provider.acpSessionStale":
    "{provider} ushbu chatning eng soʻnggi versiyasini yuklay olmadi. Xabaringizni qayta yuboring.",
  "error.provider.acpModelNotOffered":
    "{provider} hozir {model} ni taklif qilmayapti. Ushbu agent uchun boshqa model tanlang, soʻng qayta urinib koʻring.",
  "error.provider.acpModelNotFound":
    "{provider} {model} modelini topa olmadi. Ushbu agent uchun boshqa model tanlang, soʻng xabaringizni qayta yuboring.\n{detail}",
  "error.provider.acpModelNotFoundUnnamed":
    "{provider} ushbu agentning modelini topa olmadi. Ushbu agent uchun boshqa model tanlang, soʻng xabaringizni qayta yuboring.\n{detail}",
  "error.provider.piStopped": "Pi ishlamayapti. Pi ni ulang va qayta urinib koʻring.",
  "error.provider.piStartTimeout":
    "{provider} ishga tushishi juda uzoq davom etdi. Qayta urinish uchun {provider} ni qayta ishga tushiring.",
  "error.provider.piSessionMissing": "Pi seans fayli ushbu kompyuterda mavjud emas.",
  "error.provider.piResumeCancelled": "Pi seansni davom ettirishni bekor qildi. Qayta urinib koʻring.",
  "error.provider.piSessionIdentity": "Pi boshqa seansni qaytardi. Saqlangan seans almashtirilmadi.",
  "error.provider.piExtensionFailed":
    "Kengaytmani yuklay olmagani uchun Pi toʻxtadi. Ushbu kengaytmani oʻchiring yoki yangilang, soʻng qayta urinib koʻring. {detail}",
  "error.provider.piWorkspaceOnlyBlocked":
    "Faqat ish maydoni rejimi u foydalanayotgan faylni bloklagani uchun Pi toʻxtadi. Toʻliq kirishni sinab koʻring.",
  "error.provider.piThreadStopped":
    "Pi ushbu qadamni tugatmasidan oldin kutilmaganda toʻxtadi. Davom etish uchun xabar yuboring.",
  "error.provider.piSummaryRefused":
    "Model ushbu chatni qisqartira olmadi, shuning uchun chat oʻzgarmadi. Agent sozlamalarida boshqa model tanlang yoki yangi chat boshlang.",
  "error.provider.piModelInvalid": "Provayderini oʻz ichiga olgan Pi modelini tanlang.",
  "error.provider.piNetwork":
    "OpenBot model provayderiga ulana olmadi. OpenBot ishlayotgan kompyuterning tarmoq aloqasini tekshiring, soʻng qayta urinib koʻring.\n{detail}",
  "error.provider.piToolInvalid": "Vosita yaroqsiz natija qaytardi.",
  "error.provider.piSignIn": "Xost kompyuterida Pi ichida /login dan foydalaning. Kirish tugagach Pi ni yoping.",
  "error.provider.piSetup":
    "Pi da hali model yoʻq. Provayderlarni oching (serverda Server sozlamalari > Provayderlar), “Maxsus provayder” ni oching, “Qoʻshish” ni bosing va “Ishlash muhiti” ni Pi qilib belgilang. Serverda buni ega yoki maʼmur kompyuter yo veb-ilovada bajaradi. Shuningdek, xost kompyuterida Pi ichida /login dan foydalanishingiz mumkin. Kirish tugagach Pi ni yoping.",
  "error.provider.museBusy": "Muse Code seansi band.",
  "error.provider.museStopped": "Muse Code mijozi ishlamayapti.",
  "error.provider.museUnexpectedProvider": "Muse Code kutilmagan model provayderini qaytardi.",
  "error.provider.museNoActiveTurn": "Muse Code da yoʻnaltirish uchun faol qadam yoʻq.",
  "error.provider.museInvalidProtocol": "Muse Code yaroqsiz protokol javobini qaytardi.",
  "error.provider.museNativeWindows": "Muse Code Windowsda mahalliy bajariladigan faylni talab qiladi.",
  "error.provider.museStartTimeout": "Muse Code ni ishga tushirish vaqti tugadi.",
  "error.provider.museStartStopped": "Muse Code ishga tushish vaqtida toʻxtadi.",
  "error.provider.museProtocolVersion": "Qoʻllab-quvvatlanmaydigan Muse Code protokol versiyasi.",
  "error.provider.museHistoryRequired": "Muse Code seans tarixini saqlab qolishi kerak.",
  "error.provider.museRequestUnsupported": "Qoʻllab-quvvatlanmaydigan Muse Code server soʻrovi.",
  "error.provider.museConnectionFailed":
    "Muse Code ulanishi muvaffaqiyatsiz tugadi. Saqlangan tarixini tiklash uchun suhbatni davom ettiring.",
  "error.provider.museChatStopped": "Muse Code ushbu javob vaqtida toʻxtadi. Xabaringizni qayta yuboring.",
  "error.provider.museSessionInUse":
    "Muse Code oldingi ishga tushirishdan ushbu chatni hali ham ochiq saqlayapti, shuning uchun uni hozir davom ettira olmaydi. Bir daqiqa kuting va xabaringizni qayta yuboring. Agar bu yordam bermasa, ushbu agent ishlayotgan kompyuterda OpenBotni qayta ishga tushiring.",
  "error.provider.museUnknownSession": "Nomaʼlum Muse Code seansi.",
  "error.provider.museInvalidToolResult": "Yaroqsiz OpenBot vosita natijasi.",
  "error.provider.museMcpRequired": "Muse Code seans MCP serverlarini qoʻllab-quvvatlashi kerak.",
  "error.provider.museSessionMismatch": "Muse Code boshqa seansni qaytardi.",
  "error.provider.museCompactRejected": "Muse Code ixchamlashni qabul qilmadi.",
  "error.provider.museTurnMismatch": "Muse Code boshqa qadamni qaytardi.",
  "error.provider.museHistoryMismatch": "Muse Code tarixi boshqa seanslar bilan kesishdi.",
  "error.provider.museRecoveryFailed": "Muse Code yetishmayotgan hodisalarni tiklay olmadi.",
  "error.provider.museHistoryStalled": "Muse Code tarix kursori oldinga siljimadi.",
  "error.provider.museApprovalUnavailable": "Muse Code ushbu tasdiqlash javobini taklif qilmadi.",
  "error.provider.museHistoryOwner": "Muse Code tarixi boshqa seansga tegishli.",
  "error.provider.museHistoryMissing": "Muse Code seans tarixini qaytarmadi.",
  "error.provider.museEmptyInput": "Muse Code ga matn yoki rasm kerak.",
  "error.provider.museMethodUnsupported": "Muse Code {method} ni qoʻllab-quvvatlamaydi.",
  "error.provider.museTurnFailed": "Muse Code qadami muvaffaqiyatsiz tugadi.",
  "error.provider.museModelUnavailable":
    "Muse Code ushbu modeldan foydalana olmaydi. Muse Code ushbu agent ishlayotgan mamlakatda mavjud boʻlmasligi yoki ushbu hisobda modelga ruxsat yoʻq boʻlishi mumkin. Boshqa model tanlang, soʻng qayta urinib koʻring.\n{detail}",
  "error.provider.museSavedKeyFailed":
    "Muse Code ushbu soʻrovni bajara olmadi. Muse Code kirishingiz oʻrniga saqlangan Meta API kalitingizdan foydalanadi. Kirishingizdan foydalanish uchun kalitni almashtiring yoki Sozlamalarda oʻchiring.\n{detail}",
  "error.provider.museProfileUnsupported":
    "Muse Code tashqi vositalarga kirishsiz profil yarata olmaydi. Profil yaratish uchun boshqa provayderdan foydalaning, soʻng agent uchun Muse Code ni tanlang.",
  "error.provider.museAuthUnverified":
    "Muse autentifikatsiyasi tasdiqlanmagan. Xost kompyuterida ulang yoki Meta API kalitini belgilang.",
  "error.provider.museSignIn": "Davom etish uchun xost kompyuterida Muse ga kiring.",
  "error.provider.inceptionSignIn": "Davom etish uchun Inception API kalitini qoʻshing.",
  "error.provider.deepseekSignIn": "Davom etish uchun DeepSeek API kalitini qoʻshing.",
  "error.provider.openrouterKeyLimit":
    "Ushbu soʻrov saqlangan OpenRouter API kalitining sarf limitidan oshib ketdi. OpenRouter dagi Keys sahifasida limitni tekshiring.",
  "error.provider.openrouterInFlightBudget":
    "Faol soʻrovlaringiz vaqtinchalik OpenRouter sarf limitiga yetdi. Bir oz kuting, soʻng qayta urinib koʻring.",
  "error.provider.openrouterCreditLimit":
    "OpenRouter ushbu soʻrovni rad etdi. OpenRouter da Keys ostida API kaliti limitini va Credits ostida balansni tekshiring. Arzonroq modelni ham sinab koʻrishingiz mumkin.",
  "error.provider.openrouterSignIn": "Davom etish uchun OpenRouter API kalitini qoʻshing.",
  "error.provider.terminalLoginFailed":
    "Kirish terminali ochilmadi. Ushbu xostda provayder CLI ni ochib u yerda kiring, soʻng provayderlarni yangilang.",
  "error.provider.nativeArchiveInvalid": "Provayder yuklab olish faylida yaroqli oʻrnatma mavjud emas.",
  "error.provider.nativeChecksum": "Provayder oʻrnatmasi yaxlitlik tekshiruvidan oʻtmadi.",
  "error.provider.registryUnavailable": "ACP reyestri mavjud emas. Qayta urinib koʻring.",
  "error.provider.registryInvalid": "ACP reyestri yaroqsiz maʼlumot qaytardi.",
  "error.provider.registryMissing": "Bu agent ACP reyestrida yoʻq.",
  "error.provider.registryBusy": "Ushbu agent uchun oʻrnatish allaqachon davom etmoqda.",
  "error.provider.registryCancelled": "Agentni oʻrnatish bekor qilindi.",
  "error.provider.registryPrerequisite": "Ushbu agentni oʻrnatishdan oldin xostga {tool} ni oʻrnating.",
  "error.provider.registryBindingChanged": "Oʻrnatish vaqtida maxsus agent oʻzgardi. Qayta urinib koʻring.",
  "error.provider.registryInstallFailed": "Agentni oʻrnatish muvaffaqiyatsiz tugadi. Oldingi oʻrnatma oʻzgarmadi.",
  "error.provider.hermesInstallFailed":
    "Hermes Agent oʻrnatilmadi. Qayta urinib koʻring yoki oʻrnatish qoʻllanmasidan foydalaning.",
  "error.provider.hermesNeedsGitCurl":
    "Hermes Agentga git va curl kerak. Ularni oʻrnating, soʻng qayta urinib koʻring.",
  "error.provider.registryRemoveBusy": "Uni oʻchirishdan oldin agent oʻrnatilishi va faol ACP ishi tugashini kuting.",
} as const satisfies PartialTranslation<typeof source>;
