import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/error/agent";

export const messages = {
  "error.agent.followUpsChange":
    "Proaktivlikni oʻzgartirib boʻlmadi. Kirish huquqingizni tekshiring va qayta urinib koʻring.",
  "error.agent.followUpsStale": "Proaktivlik boshqa qurilmada oʻzgartirildi. Uni qayta yuklang.",
  "error.agent.followUpsRead": "Proaktivlikni yuklab boʻlmadi.",
  "error.agent.historyUnavailable":
    "Ushbu soʻrov uchun tarix mavjud emas. Soʻnggi tarixni qayta oʻqing yoki kanal ishi uchun channel_history vositasidan foydalaning.",
  "error.agent.historyArgumentsInvalid":
    "Tarix argumentlari notoʻgʻri: {detail} Argumentlarni toʻgʻrilang va qayta urinib koʻring. Sxemani openbot.tool_describe beradi.",
  "error.agent.toolRequestInvalid":
    "Vosita qidiruv argumentlari notoʻgʻri. Belgilangan sxema va asl toʻliq vosita nomidan foydalaning.",
  "error.agent.mcpTaskToolsOff":
    "Vosita ishga tushmadi. Boshqa server yoki ilova yuborgan vazifada OpenBot vositalari oʻchirilgan. Yuboruvchining ruxsati imkon berganda faqat topshirish ishlaydi. Ushbu vazifada boshqa OpenBot vositalarini sinamang. Javobingizni matn koʻrinishida bering.",
  "error.agent.toolCallArgumentsNotObject":
    "Vosita ishga tushmadi. tool_call ichida arguments matn emas, JSON obyekti boʻlishi kerak. Chaqiruvni arguments obyekt sifatida qayta yuboring.",
  "error.agent.toolCallDiscoveryTool":
    "Vosita ishga tushmadi. tool_call openbot.tool_search yoki openbot.tool_describe vositalarini ishga tushira olmaydi. Ularni shu argumentlar bilan toʻgʻridan-toʻgʻri chaqiring.",
  "error.agent.toolCallEnvelopeKeys":
    "Vosita ishga tushmadi. tool_call faqat name va arguments maydonlarini qabul qiladi. Vosita argumentlarini obyekt sifatida arguments ichiga joylang va chaqiruvni qayta yuboring.",
  "error.agent.toolCallMissingName":
    "Vosita ishga tushmadi. tool_call ichida name yoʻq. tool_search bergan toʻliq nomni, masalan openbot.history_read, name maydoniga kiriting va chaqiruvni qayta yuboring.",
  "error.agent.toolCallUnknownTool":
    "Vosita ishga tushmadi. tool_call bunday nomli vositani topmadi. tool_search bergan aniq toʻliq nomdan foydalaning, masalan openbot_browser.snapshot.",
  "error.agent.toolCallUnknownToolSuggest":
    "Vosita ishga tushmadi. tool_call bunday nomli vositani topmadi. Toʻliq nomi {name} boʻlishi mumkin. Agar shunday boʻlsa, chaqiruvni shu nom bilan qayta yuboring.",
  "error.agent.toolCallNullValue":
    "Vosita ishga tushmadi. {name} uchun {paths} joyida obyekt yoki roʻyxat kerak, lekin ushbu roʻyxat elementlarining har biri null sifatida keldi. Chaqiruvni qayta yuboring va har bir elementni uning JSON matnini saqlovchi satr sifatida bering.",
  "error.agent.toolDescribeUnknownNames":
    "tool_describe {names} nomli OpenBot vositasini topmadi. U MCP vositalarini emas, faqat openbot.tool_search roʻyxatidagi OpenBot va brauzer vositalarini tavsiflaydi.",
  "error.agent.toolDescribeDiscoveryNames":
    "{names} vositasini toʻgʻridan-toʻgʻri chaqiring. tool_describe qidiruv vositalarini tavsiflamaydi.",
  "error.agent.routineScheduleArgumentsInvalid":
    "Muntazam vazifa jadvali notoʻgʻri: {detail} Jadvalni toʻgʻrilang va qayta urinib koʻring. Sxemani openbot.tool_describe beradi.",
  "error.agent.approvalWhileDeleting": "Agent oʻchirilayotgan paytda tasdiqlash berib boʻlmaydi.",
  "error.agent.accessLocalOnly": "Agent ruxsatini faqat agent ishlayotgan kompyuterda oʻzgartirish mumkin.",
  "error.agent.duplicateCleanupFailed":
    "Agentdan nusxa olish bajarilmadi va toʻliq boʻlmagan nusxani oʻchirib boʻlmadi.",
  "error.agent.commitEffectsFailed": "Tranzaksiya tasdiqlandi, lekin uning saqlangan natijalari bajarilmadi.",
  "error.agent.settingsLocalOnly": "Agent sozlamalarini faqat agent ishlayotgan kompyuterda oʻzgartirish mumkin.",
  "error.agent.skillsLocalOnly": "Koʻnikmalarni faqat agent ishlayotgan kompyuterda oʻzgartirish mumkin.",
  "error.agent.addLocalOnly": "Agentlarni faqat ular ishlaydigan kompyuterda qoʻshish mumkin.",
  "error.agent.joinedServerUpdate": "Ulangan serverdagi agentni bu yerdan yangilab boʻlmaydi.",
  "error.agent.searchQueryRequired": "Qidiruv soʻrovi kiritilishi shart.",
  "error.agent.searchTimedOut": "Qidiruv juda uzoq davom etdi. Aniqroq soʻzlardan foydalaning va qayta urinib koʻring.",
  "error.agent.searchBusy": "Hozir juda koʻp qidiruvlar bajarilmoqda. Birozdan soʻng qayta urinib koʻring.",
  "error.agent.messageTooLong": "Xabar juda uzun.",
  "error.agent.messageOrAttachmentRequired": "Xabar yoki biriktirma talab qilinadi.",
  "error.agent.promptAnswersTooLong": "Soʻrov javoblari juda uzun.",
  "error.agent.gone": "Ushbu agent endi mavjud emas.",
  "error.agent.instructionsTooLarge":
    "Koʻrsatmalar fayli bu yerda ochish uchun juda katta. Uni matn muharririda qisqartiring.",
  "error.agent.instructionsOutside":
    "Koʻrsatmalar fayli agent ish maydonidan tashqaridagi joyga ishora qiladi, shuning uchun OpenBot uni ochmaydi.",
  "error.agent.instructionsReadFailed": "Koʻrsatmalar faylini oʻqib boʻlmadi.",
  "error.agent.instructionsSaveFailed": "Koʻrsatmalar faylini saqlab boʻlmadi.",
  "error.agent.profileGenerationBusy": "Profil yaratish band. Birozdan soʻng qayta urinib koʻring.",
  "error.agent.instructionsHiddenSecrets":
    "Koʻrsatmalarda skriptlar koʻra olmaydigan maxfiy maʼlumotlar bor. Ularni OpenBotʼdagi agent sozlamalarida oʻzgartiring.",
  "error.agent.routineHiddenText":
    "Ushbu muntazam vazifada skriptlar koʻra olmaydigan qismlar (masalan, elektron pochta manzillari yoki kalitlar) bor va yangilash ularni oʻchirib yuboradi. Matnni haqiqiy qiymatlar bilan yuboring yoki muntazam vazifani OpenBotʼda oʻzgartiring.",
  "error.agent.instructionsChanged":
    "Agent koʻrsatmalar faylini oʻzgartirdi. Oxirgi oʻzgarishingiz saqlanmadi. Uni qayta bajaring.",
  "error.agent.initialMessageRequired": "Boshlangʻich xabar talab qilinadi.",
  "error.agent.initialMessageTooLong": "Boshlangʻich xabar juda uzun.",
  "error.agent.setupCleanupFailed": "Agentni sozlash bajarilmadi va toʻliq boʻlmagan agentni oʻchirib boʻlmadi.",
  "error.agent.modelUnavailable": "Tanlangan agent modeli mavjud emas.",
  "error.agent.modelProviderNotConnected": "Tanlangan “{model}” agent modeli mavjud emas: {provider} ulanmagan.",
  "error.agent.modelProviderFailed":
    "Tanlangan “{model}” agent modeli mavjud emas. {provider} xatoga uchradi: {detail}",
  "error.agent.modelProviderFailedCheck":
    "Tanlangan “{model}” agent modeli mavjud emas. Server sozlamalari > Provayderlar boʻlimida {provider}ʼni tekshiring va qayta urinib koʻring. Oxirgi xato: {detail}",
  "error.agent.modelProviderSignInRequired":
    "Tanlangan “{model}” agent modeli mavjud emas: {provider} kirishni talab qiladi. {provider} hisobiga kiring va qayta urinib koʻring.",
  "error.agent.modelProviderNotInstalled": "Tanlangan “{model}” agent modeli mavjud emas: {provider} oʻrnatilmagan.",
  "error.agent.modelProviderOutdated":
    "Tanlangan “{model}” agent modeli mavjud emas: {provider} yangilanishni talab qiladi.",
  "error.agent.modelListEmpty":
    "Tanlangan “{model}” agent modeli mavjud emas: {provider} hech qanday model qaytarmadi. Oxirgi xato: {detail}",
  "error.agent.modelListEmptyNoError":
    "Tanlangan “{model}” agent modeli mavjud emas: {provider} hech qanday model qaytarmadi.",
  "error.agent.modelNotInProviderList": "Tanlangan “{model}” agent modeli mavjud emas: {provider} roʻyxatida u yoʻq.",
  "error.agent.modelVariantNotListed":
    "Tanlangan “{model}” agent modeli mavjud emas: {provider} roʻyxatida u yoʻq. Ushbu model uchun {provider} roʻyxatida keltirilgan quyidagi qiymatlardan birini ishlating: {models}.",
  "error.agent.modelProviderMismatch": "Tanlangan model ushbu provayderga tegishli emas.",
  "error.agent.modelNotListed": "“{model}” modeli mavjud emas. Mavjud modellar: {models}.",
  "error.agent.modelOnOtherAccounts":
    "{reason} Uni ishga tushira oladigan ulangan hisoblar: {accounts}. Birini ishlatish uchun start_task’ni o‘sha hisobning provider va providerAccountId qiymatlari bilan qayta chaqiring.",
  "error.agent.modelEndpointLoading": "“{model}” modeli hali mavjud emas. {reason} Soʻng qayta urinib koʻring.",
  "error.agent.endpointLoading": "{runner} joriy vazifasi toʻxtagach ushbu nuqtaning oxirgi oʻzgarishini oʻqiydi.",
  "error.agent.endpointWaitsForAgents":
    "{runner} hali ham {agents} chatlarida fondagi ishga (fondagi buyruq yoki yordamchi agentga) ega. {runner} ushbu ish toʻxtagach, u tinchigandan soʻng 30 daqiqagacha vaqt ichida nuqtaning oxirgi oʻzgarishini oʻqiydi. {settings} boʻlimida {runner}ʼni qayta ishga tushirish uni hozir oʻqiydi va ushbu ishni toʻxtatadi.",
  "error.agent.endpointWaitsForWork":
    "{runner} hali ham oʻz chatlarida fondagi ishga (fondagi buyruq yoki yordamchi agentga) ega. {runner} ushbu ish toʻxtagach, u tinchigandan soʻng 30 daqiqagacha vaqt ichida nuqtaning oxirgi oʻzgarishini oʻqiydi. {settings} boʻlimida {runner}ʼni qayta ishga tushirish uni hozir oʻqiydi va ushbu ishni toʻxtatadi.",
  "error.agent.providerNotListed":
    "Hozir hech qaysi {provider} modeli mavjud emas. Mavjud modellarni koʻrish uchun list_modelsʼni chaqiring.",
  "error.agent.providerNotReady":
    "{provider} hozir ishlay olmaydi: {reason} Foydalanuvchi uni {settings} boʻlimida tuzatadi.",
  "error.agent.providerOff": "{provider} oʻchirilgan. Foydalanuvchi uni {settings} boʻlimida yoqadi.",
  "error.agent.creatorModelNotListed":
    "Sizning “{model}” modelingiz hozir modellar roʻyxatida yoʻq, shuning uchun yangi agent unda ishga tusha olmaydi. Bir necha soniyadan soʻng qayta urinib koʻring yoki provider va model maydonlariga list_models koʻrsatgan modelni qoʻying.",
  "error.agent.reasoningEffortUnsupported":
    "“{model}” modeli “{effort}” mulohaza darajasini qoʻllab-quvvatlamaydi. Qoʻllab-quvvatlanadigan darajalar: {efforts}.",
  "error.agent.reasoningEffortNotConfigurable":
    "“{model}” modelida mulohaza darajasi sozlamasi yoʻq, shuning uchun uni oʻzgartirib boʻlmaydi.",
  "error.agent.reasoningEffortsPending":
    "OpenBot hali “{model}” modelining mulohaza darajalarini oʻqimadi. Modelni hozir darajasiz oʻrnating va bir necha daqiqadan soʻng darajani qayta belgilang.",
  "error.agent.providerNotConnected": "{provider} ulanmagan. Uni Server sozlamalari → Provayderlar boʻlimida ulang.",
  "error.agent.noStartingModelInSettings":
    "{provider} provayderida mavjud model yoʻq va kirilgan boshqa provayderlarda ham yoʻq. Biror provayderga kiring yoki Server sozlamalari → Provayderlar boʻlimida standart provayderni oʻzgartiring.",
  "error.agent.noStartingModel":
    "{provider} provayderida mavjud model yoʻq va kirilgan boshqa provayderlarda ham yoʻq. Biror provayderga kiring yoki Provayderlar va ruxsatlar boʻlimida standart provayderni oʻzgartiring.",
  "error.agent.waitBeforeProviderChange": "Provayderni oʻzgartirishdan oldin faol bosqich va navbat tugashini kuting.",
  "error.agent.waitForTasksBeforeProviderChange":
    "Ushbu agentning vazifalari ishlamoqda. Provayderni oʻzgartirishdan oldin ularning tugashini kuting yoki ularni toʻxtating.",
  "error.agent.waitBeforeClearContext": "Yangi chat boshlashdan oldin faol bosqich va navbat tugashini kuting.",
  "error.agent.stopBeforeClearContext":
    "Agent ishlamoqda yoki uning navbatida xabarlar kutmoqda. Agentni toʻxtating va kutayotgan xabarlarni oʻchiring yoki uning tugashini kuting. Soʻng yangi chat boshlang.",
  "error.agent.compactWhileWorking":
    "Agent ishlamoqda. Kontekstni ixchamlash uchun uning tugashini kuting yoki uni toʻxtating.",
  "error.agent.stopBeforeCompactContext":
    "Agent ishlamoqda yoki kontekstini ixchamlamoqda yoki uning navbatida xabarlar kutmoqda. Agentni toʻxtating va kutayotgan xabarlarni oʻchiring yoki uning tugashini kuting. Soʻng kontekstni ixchamlang.",
  "error.agent.waitBeforeCompactContext": "Kontekstni ixchamlashdan oldin faol bosqich va navbat tugashini kuting.",
  "error.agent.waitBeforeDeleteHistory": "Tarixni oʻchirishdan oldin faol bosqich va navbat tugashini kuting.",
  "error.agent.compactContextUnavailable": "Ushbu agent hozir kontekstini ixchamlay olmaydi.",
  "error.agent.endpointReloadWaits":
    "{provider} joriy vazifalari tugagach qayta ishga tushadi. Shundan keyin qayta urining.",
  "error.agent.compactProviderUnavailable":
    "Bu agentning provayderi hozir ishlamayapti. Provayderlarni yangilang, soʻng kontekstni qayta ixchamlang.",
  "error.agent.unknown": "Nomaʼlum agent: {id}",
  "error.agent.onlyUserWidensSettings":
    "Agentga Toʻliq kirish berish yoki Kompyuter boshqaruvini yoqishni faqat foydalanuvchi bajara oladi. Foydalanuvchidan buni agent sozlamalarida oʻzgartirishni soʻrang.",
  "error.agent.queuedMessageCreateFailed": "Navbatdagi xabarni yaratib boʻlmadi.",
  "error.agent.messageUnavailable": "Xabar endi mavjud emas.",
  "error.agent.hostLimit": "Bitta xostda koʻpi bilan {limit} agent boʻlishi mumkin.",
  "error.agent.changedWhileDuplicating": "Nusxa olinayotganda agent oʻzgardi. Qayta urinib koʻring.",
  "error.agent.duplicatedAgentGone": "Nusxa olingan agent endi mavjud emas.",
  "error.agent.stateCorrupt":
    "Agent holati shikastlangan yoki OpenBotʼning yangiroq versiyasidan olingan; ustiga yozish rad etildi.",
  "error.agent.oldRoleField":
    "Saqlangan agent profillari eski role maydonidan foydalanmoqda; OpenBotʼni ishga tushirishdan oldin maʼlumotlarni yangilang.",
  "error.agent.duplicateIds": "Agent holatida takrorlangan agent IDʼlari bor; ustiga yozish rad etildi.",
  "error.agent.copyNameFailed": "OpenBot agent nusxasi uchun noyob nom yarata olmadi.",
  "error.agent.endpointRemoved": "Ushbu agent foydalangan nuqta oʻchirilgan. Uning uchun boshqa model tanlang.",
  "error.agent.turnStalled":
    "{provider} javob berishni toʻxtatdi, shuning uchun OpenBot ushbu bosqichni yakunladi. Xabarni qayta yuboring yoki boshqa model tanlang.",
  "error.agent.endpointUnreachable":
    "Ushbu agent ishlayotgan kompyuter {provider}ʼga ulana olmadi, shuning uchun OpenBot ushbu bosqichni yakunladi. {provider} ishlayotganini va ushbu kompyuter unga ulana olishini tekshiring yoki boshqa model tanlang.",
  "error.agent.stepStalled":
    "“{detail}” bosqichi uzoq vaqt davomida siljish koʻrsatmadi, shuning uchun OpenBot ushbu bosqichni yakunladi. Xabarni qayta yuboring.",
  "error.agent.promptCancelled": "{provider} ushbu xabarni boshlanishidan oldin bekor qildi. Xabarni qayta yuboring.",
  "error.agent.toolLoopStopped":
    "{provider} muvaffaqiyatsiz bosqichni koʻp marta takrorladi, shuning uchun OpenBot ushbu bosqichni toʻxtatdi. Xabarni qayta yuboring yoki boshqa model tanlang.",
  "error.agent.repeatedStepStopped":
    "{provider} bir xil bosqichni koʻp marta takrorladi, shuning uchun OpenBot ushbu bosqichni toʻxtatdi. Xabarni qayta yuboring yoki boshqa model tanlang.",
  "error.agent.repetitionStopped":
    "{provider} bir xil matnni qayta-qayta yozdi, shuning uchun OpenBot ushbu bosqichni toʻxtatdi. Xabarni qayta yuboring yoki boshqa model tanlang.",
  "error.agent.answerCutOff":
    "Agent javobini tugatmasdan toʻxtadi, shuning uchun javob toʻliq emas. Xabarni qayta yuboring.",
  "error.agent.routineProviderStopped":
    "{provider} kutilmaganda toʻxtagani sababli ushbu muntazam vazifa toʻxtadi. Uning ishi toʻliq boʻlmasligi mumkin. Agentdan uni yakunlashni soʻrang yoki muntazam vazifani qayta ishga tushiring.",
  "error.agent.routineRestarted":
    "OpenBot qayta ishga tushgani sababli ushbu muntazam vazifa toʻxtadi. Uning ishi toʻliq boʻlmasligi mumkin. Agentdan uni yakunlashni soʻrang yoki muntazam vazifani qayta ishga tushiring.",
  "error.agent.compactionConnectionLost":
    "Agent kontekstini ixchamlayotganda ulanish uzildi, shuning uchun vazifa toʻxtadi. Internet ulanishingizni tekshiring va davom etish uchun xabar yuboring.",
  "error.agent.compactionConnectionLostAddress":
    "Agent kontekstini ixchamlayotganda ulanish uzildi, shuning uchun vazifa toʻxtadi. Internet ulanishingizni tekshiring. Shuningdek, {provider} sozlamalaridagi Oʻzgaruvchilar ostida {variable} model xizmatingizning koʻpincha /v1 bilan tugaydigan API manzili ekanligiga ishonch hosil qiling. Soʻng xabar yuboring.",
  "error.agent.offlineRunsAgain":
    "Ushbu kompyuterda internet ulanishi yoʻqligi sababli {provider} javob bera olmadi. Ulanish qaytgach xabar yana ishga tushadi.",
  "error.agent.compactionLoopStopped":
    "{provider} kontekstni qayta-qayta ixchamladi va har safar u davom etish uchun juda toʻla boʻlib qoldi, shuning uchun OpenBot ushbu bosqichni toʻxtatdi. Kattaroq kontekst oynasiga ega modelni tanlang. Agar siz yoki agent {provider} qachon ixchamlashini oʻzgartirgan boʻlsangiz, ushbu oʻzgarishni bekor qiling.",
  "error.agent.compactionLoopFreshSession":
    "{provider} kontekstni qayta-qayta ixchamladi va har safar u davom etish uchun juda toʻla boʻlib qoldi, shuning uchun OpenBot ushbu bosqichni toʻxtatdi. Keyingi xabaringiz ushbu chatda yangi {provider} seansini boshlaydi. Agent oldingi ishining ayrim tafsilotlarini unutishi mumkin, shuning uchun muhim narsalarni takrorlang.",
  "error.agent.compactionRepeatStopped":
    "Fayl yoki vosita natijasi modelning kontekst oynasiga sigʻmagani sababli {provider} bir bosqichda ushbu chatni qayta-qayta qisqartirishga majbur boʻldi. OpenBot ushbu bosqichni toʻxtatdi. Agentdan faylning kichikroq qismini oʻqishni soʻrang yoki kattaroq kontekst oynasiga ega modelni tanlang.",
  "error.agent.selectedGone": "Tanlangan agent endi mavjud emas.",
  "error.agent.profileEndpointsChanged": "Bu yaratilayotgan paytda maxsus nuqtalar oʻzgardi. Qayta urinib koʻring.",
  "error.agent.profileInvalid": "Provayder notoʻgʻri profil qaytardi. Soʻrovingizni tahrirlab koʻring.",
  "error.agent.profileSectionUnavailable":
    "Yaratilgan boʻlim mavjud emas. Qayta urinib koʻring yoki boʻlimni qoʻlda tanlang.",
  "error.agent.profileTimedOut": "Profil yaratish vaqti tugadi. Qayta urinib koʻring.",
  "error.agent.profileDisconnected": "Profil yaratilayotganda provayder uzilib qoldi.",
  "error.agent.profileToolUse": "Provayder vositadan foydalanishga urindi. Soʻrovingizni tahrirlab koʻring.",
  "error.agent.profileFailed": "Provayder profil yarata olmadi. Qayta urinib koʻring.",
  "error.agent.profileTooLarge": "Yaratilgan profil juda katta. Qisqaroq soʻrov kiriting.",
  "error.agent.profileNotStarted": "Provayder profil yaratishni boshlay olmadi.",
  "error.agent.deletionBusy": "Agentni oʻchirish allaqachon jarayonda.",
  "error.agent.stopBeforeDelete": "Agentni oʻchirishdan oldin uni toʻxtating va navbatdagi xabarlarini bekor qiling.",
  "error.agent.setupGuideProtected":
    "OpenBot agentini yashirishingiz yoki koʻchirishingiz mumkin. Uni oʻchirib boʻlmaydi.",
  "error.agent.deleteIncomplete":
    "Agent maʼlumotlarini toʻliq oʻchirib boʻlmadi. Agentni oʻchirishga qayta urinib koʻring.",
  "error.agent.deleteDataDamaged":
    "Ushbu agent ishlayotgan kompyuterdagi OpenBot maʼlumotlari shikastlangan, shuning uchun agentni oʻchirib boʻlmadi. Qayta urinish yordam bermaydi. Ushbu agentning ayrim fayllari allaqachon oʻchib ketgan boʻlishi mumkin. Oʻsha kompyuterdagi OpenBot maʼlumotlar jildining nusxasini saqlab qoʻying.",
  "error.agent.deleteRepairLater":
    "Ushbu agent ishlayotgan kompyuterdagi OpenBot maʼlumotlari shikastlangan va OpenBot ularni hozir tuzata olmadi. Agent oʻchirilmadi, lekin uning ayrim fayllari allaqachon oʻchib ketgan boʻlishi mumkin. Kompyuterda boʻsh disk joyi borligini va band emasligini tekshiring, soʻng agentni keyinroq qayta oʻchiring.",
  "error.agent.deleteFolderInUse":
    "Boshqa agentning ishi hali ham ushbu agent jildidan foydalanmoqda. Oʻsha ish tugagach yoki OpenBotʼni qayta ishga tushirgandan soʻng ushbu agentni qayta oʻchiring.",
  "error.agent.deleteFolderLocked":
    "Boshqa dastur, masalan agent ishga tushirgan dastur, hali ham ushbu agent jildidan foydalanmoqda. Oʻsha dasturni yoping yoki agent ishlayotgan kompyuterni qayta ishga tushiring, soʻng agentni qayta oʻchiring.",
  "error.agent.deleteFolderNoPermission":
    "OpenBot ushbu agent jildidagi ayrim fayllarni oʻchirish huquqiga ega emas. Agent ishlayotgan kompyuter administratoridan ularni oʻchirishni soʻrang, soʻng agentni qayta oʻchiring.",
  "error.agent.deleteFolderPartlyRefused":
    "OpenBot ushbu agent jildidagi ayrim fayllarni oʻchirish huquqiga ega emas. Agent oʻchirilmadi, lekin uning ayrim fayllari allaqachon oʻchib ketgan boʻlishi mumkin. Agent ishlayotgan kompyuter administratoridan qolganlarini oʻchirishni soʻrang, soʻng agentni qayta oʻchiring.",
  "error.agent.deletedFolderHeld":
    "Boshqa dastur hali ham oʻchirilgan agent jildidan foydalanmoqda. Oʻsha dasturni yoping va OpenBot jildni oʻzi oʻchiradi.",
  "error.agent.deletedFolderRefused":
    "Windows oʻchirilgan agentning ayrim fayllarini oʻchirishni rad etdi. Agent ishga tushirgan dasturlarni yoping yoki kompyuterni qayta ishga tushiring, shunda OpenBot fayllarni oʻzi oʻchiradi. Agar fayllar OpenBotʼning Agents jildida qolsa, administratordan ularni oʻchirishni soʻrang.",
  "error.agent.deleteWhenFolderFree":
    "OpenBotʼdagi boshqa ish hali ham ushbu agent jildidan foydalanmoqda. Oʻsha ish tugagach OpenBot ushbu agentni oʻchiradi. Agar ungacha OpenBot yopilsa yoki qayta ishga tushsa, ushbu agentni qayta oʻchiring.",
  "error.agent.duplicationBusy": "Ushbu agentdan nusxa olish allaqachon jarayonda.",
  "error.agent.waitBeforeDuplicate": "Nusxa olishdan oldin agent tugashini va navbati tozalanishini kuting.",
  "error.agent.saveOtherAgent": "Ushbu saqlash boshqa agentga tegishli.",
  "error.agent.savedGone": "Saqlangan agent endi mavjud emas.",
  "error.agent.storedProfileUnreadable":
    "Saqlangan agent profilida oʻqib boʻlmaydigan “{field}” qiymati bor; OpenBotʼni ishga tushirishdan oldin maʼlumotlarni yangilang.",
  "error.agent.storedProfileUnreadableId":
    "Saqlangan {id} agent profilida oʻqib boʻlmaydigan “{field}” qiymati bor; OpenBotʼni ishga tushirishdan oldin maʼlumotlarni yangilang.",
  "error.agent.queueEditRejected": "Navbat tahriri rad etildi: {reason}",
  "error.agent.computerUseLocalOnly": "Kompyuter boshqaruvini faqat agent ishlayotgan kompyuterda oʻzgartirish mumkin.",
  "error.agent.automationLocalOnly": "Mahalliy skriptlarga faqat agent ishlayotgan kompyuterda ruxsat berish mumkin.",
  "error.agent.newChatLocalOnly": "Agentga yangi chatlar boshlashga faqat u ishlayotgan kompyuter ruxsat bera oladi.",
  "error.agent.quickAcknowledgementLocalOnly": "Ushbu sozlamani faqat agent ishlayotgan kompyuter oʻzgartira oladi.",
  "error.agent.sideQuestionBusy": "Juda koʻp yon savollar ishlamoqda. Birozdan soʻng qayta urinib koʻring.",
  "error.agent.sideQuestionFailed": "Agent yon savolga javob bera olmadi. Qayta urinib koʻring.",
  "error.agent.webSearchSignIn": "Veb-qidiruv uchun ChatGPT hisobi bilan Codexʼga kirish kerak.",
  "error.agent.webSearchBusy": "Juda koʻp qidiruvlar va yon savollar ishlamoqda. Birozdan soʻng qayta urinib koʻring.",
  "error.agent.webSearchFailed": "Veb-qidiruv yakunlanmadi. Qayta urinib koʻring.",
  "error.agent.webSearchAccount":
    "Ushbu {provider} hisobi veb-qidiruvdan foydalana olmaydi. Uning tarifini tekshiring yoki {provider}ʼga boshqa hisob bilan kiring.",
  "error.agent.webSearchRefused":
    "{provider} veb-qidiruvni rad etdi. U ushbu tarmoqni bloklayotgan boʻlishi mumkin: baʼzi xizmatlar VPN, proksi yoki ayrim mamlakatlarni bloklaydi. Hisobda qidiruvga ruxsat yoʻqligi ham mumkin. VPNʼni oʻchiring yoki boshqa tarmoqdan foydalaning, soʻng qayta qidiring. Agar yana xato bersa, {provider} hisobini tekshiring.",
  "error.agent.webSearchProviderBusy": "{provider} band. Bir necha daqiqa kuting, soʻng qayta qidiring.",
  "error.agent.webSearchOffline":
    "OpenBot veb-qidiruv uchun {provider}ʼga ulana olmadi. Internet ulanishini tekshiring, soʻng qayta qidiring.",
  "error.agent.webSearchUnavailable": "{provider} veb-qidiruvni bajara olmadi.",
  "error.agent.busyMessageModeLocalOnly":
    "Agent ishlayotgan paytda xabarlar qanday ishlanishini faqat agent ishlayotgan kompyuterda belgilash mumkin.",
  "error.agent.backupModelsLocalOnly": "Zaxira modellarni faqat agent ishlayotgan kompyuterda belgilash mumkin.",
  "error.agent.backupModelsAtLimit":
    "Hozir hech qaysi zaxira model ishni davom ettira olmaydi: har biri foydalanish chegarasiga yetgan yoki yaqinda xato bergan. Bitta hisobdagi modellar bitta chegarani baham koʻrishi mumkin. Hozir davom etish uchun boshqa provayder yoki boshqa hisobdan zaxira model qoʻshing, yoxud tiklanishini kuting.",
  "error.agent.backupModelsWorkspaceOnly":
    "Hozir hech qaysi zaxira model ishni davom ettira olmaydi: Windows va Linux tizimlarida ushbu agentning zaxira modellari “Faqat ish maydoni” rejimi bilan ishlamaydi. Hozir davom etish uchun agent sozlamalarida Ruxsatlarni “Toʻliq kirish” ga oʻzgartiring, Claude yoki ChatGPT zaxira modelini qoʻshing, yoxud tiklanishini kuting.",
  "error.agent.backupModelsProviderPaused":
    "Hozir hech qaysi zaxira model ishni davom ettira olmaydi: zaxira model provayderi ketma-ket bir necha marta ishga tushmadi. OpenBot uni qayta ishga tushirishga urinadi. U ishga tushgach xabaringizni qayta yuboring. Agar ishga tushmasa, provayderlarni yangilang yoki tiklanishini kuting.",
  "error.agent.backupNoteAtLimit":
    "{detail}\n\nHech qaysi zaxira model ishni olmadi: har biri chegarasiga yetgan yoki yaqinda xato bergan. Agent sozlamalarida boshqa provayderdan model qoʻshing.",
  "error.agent.backupNoteWorkspaceOnly":
    "{detail}\n\nHech qaysi zaxira model ishni olmadi: zaxira model bu yerda “Faqat ish maydoni” rejimi bilan ishlamaydi. Agent sozlamalarida Claude yoki ChatGPT modelini qoʻshing.",
  "error.agent.backupNoteProviderPaused":
    "{detail}\n\nHech qaysi zaxira model ishni olmadi: zaxira model provayderi ketma-ket bir necha marta ishga tushmadi. OpenBot uni qayta ishga tushirishga urinadi.",
  "error.agent.backupNoteStarting":
    "{detail}\n\nHech qaysi zaxira model ishni olmadi: zaxira model provayderi hali ishga tushayotgan edi. Birozdan soʻng qayta urinib koʻring.",
  "error.agent.backupNoteSignIn":
    "{detail}\n\nHech qaysi zaxira model ishni olmadi: zaxira model provayderiga kirishingiz kerak. Kiring va qayta urinib koʻring.",
  "error.agent.backupNoteShort": "{detail}\n\nHech qaysi zaxira model tayyor emas edi.",
  "error.agent.backupNoteUnavailable":
    "{detail}\n\nHech qaysi zaxira model ishni olmadi: hozir birortasi mavjud emas. Agent sozlamalarida Zaxira modellarni tekshiring.",
  "error.agent.taskLimitLocalOnly": "Vazifa chegarasini faqat agent ishlayotgan kompyuterda belgilash mumkin.",
  "error.agent.avatarFrameLocalOnly":
    "Avatar ramkasi shaklini faqat agent ishlayotgan kompyuterda oʻzgartirish mumkin.",
  "error.agent.localScriptsOff": "Ushbu agent mahalliy skriptlarga ruxsat bermaydi.",
  "error.agent.localScriptsViewOnly":
    "Ushbu agent mahalliy skriptlarga faqat uning nomi, avatari va holatini koʻrishga ruxsat beradi.",
  "error.agent.localScriptsRateLimited":
    "Mahalliy skriptlar oxirgi bir soatda ushbu agentga {limit} xabar yoki muntazam vazifa soʻrovini yubordi. Keyinroq qayta urinib koʻring.",
  "error.agent.automationOff":
    "Ushbu agent mahalliy skriptlarga oʻz muntazam vazifalarini ishga tushirishga ruxsat bermaydi.",
  "error.agent.automationPayloadTooLong": "Maʼlumot hajmi {limit} belgidan uzun.",
  "error.agent.automationRateLimited":
    "Mahalliy skriptlar oxirgi bir soatda ushbu agentning muntazam vazifalarini {limit} marta ishga tushirdi. Keyinroq qayta urinib koʻring.",
  "error.agent.workspaceOnlyNeedsMac":
    "“Faqat ish maydoni” ushbu provayder uchun faqat macOSʼda mavjud. Agent sozlamalarida “Avval soʻrash” yoki “Toʻliq kirish” ni tanlang.",
  "error.agent.workspaceOnlyMacOnly":
    "“Faqat ish maydoni” ushbu provayder uchun faqat macOSʼda mavjud. Agent sozlamalarida “Toʻliq kirish” ni tanlang.",
  "error.agent.lowMemory":
    "Ushbu serverda xotira kam. Xabaringiz navbatda kutadi va xotira boʻshagach boshlanadi. Kattaroq tarif serverga koʻproq xotira beradi.",
  "error.agent.lowMemoryServer":
    "Ushbu serverda xotira kam. Xabaringiz navbatda kutadi va xotira boʻshagach boshlanadi.",
  "error.agent.lowMemoryComputer":
    "Ushbu kompyuterda xotira kam. Xabaringiz navbatda kutadi va xotira boʻshagach boshlanadi. Xotirani boʻshatish uchun foydalanmayotgan ilovalarni yoping.",
  "error.agent.workspaceOnlyToolMissing":
    "“Faqat ish maydoni” rejimi uchun {tool} kerak, lekin OpenBot uni topmadi. Uni oʻrnating yoki agent sozlamalarida “Toʻliq kirish” ni tanlang.",
  "error.agent.codexSandboxUnavailable":
    "“Faqat ish maydoni” rejimi Codex qumdonini talab qiladi, ammo Codex uni ushbu kompyuterda ishga tushira olmaydi, shuning uchun agent buyruqlari bajarilmaydi. Agent sozlamalarida “Avval soʻrash” yoki “Toʻliq kirish” ni tanlang.",
  "error.agent.codexSandboxFolderRefused":
    "“Faqat ish maydoni” rejimi “{folder}” jildidan foydalana olmaydi: Windows Codexʼga uni himoyalashga ruxsat bermadi. OpenBot uni chetda qoldirdi, shuning uchun xabaringizni qayta yuboring. Agentga u yerda fayllarni oʻzgartirishga ruxsat berish uchun agent sozlamalarida “Avval soʻrash” yoki “Toʻliq kirish” ni tanlang.",
  "error.agent.codexSandboxFoldersFailed":
    "“Faqat ish maydoni” rejimi ushbu agent jildlarini tayyorlay olmadi, shuning uchun uning buyruqlari bajarilmaydi. Agent sozlamalarida ushbu kompyuter diskida boʻlmagan jildlarni oʻchiring yoki “Avval soʻrash” yoxud “Toʻliq kirish” ni tanlang.",
  "error.agent.codexSandboxLinkRefused":
    "“Faqat ish maydoni” rejimi ushbu agent jildlaridan biridan foydalana olmaydi, chunki uning yoʻli “Faqat ish maydoni” agenti oʻzgartira oladigan havola orqali oʻtadi. Oʻsha havolani olib tashlang yoki agent sozlamalarida “Avval soʻrash” yoxud “Toʻliq kirish” ni tanlang.",
  "error.agent.claudeSandboxUnavailable":
    "“Faqat ish maydoni” rejimi Claude qumdonini talab qiladi, ammo Claude uni ushbu kompyuterda ishga tushira olmaydi: {reason}. Agent sozlamalarida “Toʻliq kirish” yoki boshqa provayderni tanlang.",
  "error.agent.claudeNoSandbox":
    "Claude ushbu kompyuterda qumdondan foydalana olmaydi, shuning uchun “Faqat ish maydoni” u uchun ishlamaydi. Agent sozlamalarida “Toʻliq kirish” yoki boshqa provayderni tanlang.",
  "error.agent.claudeSandboxBlocked":
    "“Faqat ish maydoni” rejimi Claude qumdonini talab qiladi, ammo Claude uni ushbu kompyuterda ishga tushira olmaydi, shuning uchun agent buyruqlari bajarilmaydi. Agent sozlamalarida “Toʻliq kirish” yoki boshqa provayderni tanlang.",
  "error.agent.claudeSandboxConnectionBlocked":
    "Buyruq boshqa kompyuterga ulana olmadi. “Faqat ish maydoni” rejimida Claude qumdoni buyruqlarga boshqa kompyuterlarga, masalan ssh yoki maʼlumotlar bazasiga toʻgʻridan-toʻgʻri ulanishga ruxsat bermaydi. Ushbu ulanishlarga ruxsat berish uchun agent sozlamalarida “Toʻliq kirish” yoki boshqa provayderni tanlang.",
  "error.agent.claudeModelRestricted":
    "Tashkilotingiz {requested} modeliga ruxsat bermaydi, shuning uchun Claude {effective} modelidan foydalanadi.",
  "error.agent.claudeSkillsBlocked":
    "Tashkilotingizning Claude sozlamalari ushbu agentga ushbu kompyuterda oʻz koʻnikmalaridan foydalanishga ruxsat bermaydi. Agent chatlashishda va boshqa vositalaridan foydalanishda davom etishi mumkin.",
  "error.agent.screenCaptureOff":
    "Ushbu agent uchun ekranni suratga olish oʻchirilgan. Foydalanuvchi agent sozlamalarida Kompyuter boshqaruvini yoqishi mumkin.",
  "error.agent.screenCaptureUnavailable": "Ushbu kompyuterda ekranni suratga olish mavjud emas.",
  "error.agent.screenCaptureShared":
    "Slack, Discord yoki Telegram suhbatida ekranni suratga olish ishlamaydi, chunki boshqa odamlar ham uning fayllarini oladi.",
  "error.agent.screenCaptureDeclined":
    "Foydalanuvchi ushbu ekran suratini olishga ruxsat bermadi. Hech narsa olinmadi.",
  "error.agent.creditMediaDeclined": "Foydalanuvchi ushbu yaratishga ruxsat bermadi. Hech qanday kredit sarflanmadi.",
  "error.agent.creditMediaNotSaved": "Fayl yaratildi, lekin OpenBot uni chatda saqlay olmadi.",
  "error.agent.cardDiskFull":
    "OpenBot ishlayotgan kompyuter diski toʻla boʻlgani sababli karta koʻrsatilmadi. Hech narsa bajarilmadi. Foydalanuvchiga diskda joy boʻshatishni ayting, soʻng qayta soʻrang.",
  "error.agent.cardNotSaved":
    "OpenBot uni saqlay olmagani sababli karta koʻrsatilmadi. Hech narsa bajarilmadi. Qayta urinib koʻring.",
  "error.agent.mcpServerDeclined":
    "Foydalanuvchi ushbu MCP serveri oʻzgarishiga ruxsat bermadi. Hech narsa oʻzgarmadi.",
  "error.agent.mcpToolDeclined": "Foydalanuvchi ushbu MCP vositasi chaqiruviga ruxsat bermadi. Vosita ishga tushmadi.",
  "error.agent.mcpServerNotForAgent":
    "{name} ilovasi ushbu agent uchun yoqilmagan. Foydalanuvchi undan foydalana oladigan agentlarni Marketplace, Ilovalar, {name}, Agentlar boʻlimida tanlashi mumkin.",
  "error.agent.mcpServerNotSaved": "MCP serveri javob bermadi, shuning uchun u saqlanmadi. {error}",
  "error.agent.mcpServerKeysMove":
    "{name} MCP serverida joriy server uchun kalitlar saqlangan. Foydalanuvchidan uning manzili, buyrugʻi, argumentlari yoki transportini Marketplace, Ilovalar, {name} boʻlimida oʻzgartirishni soʻrang.",
  "error.agent.mcpServerHeadersNeedHttp":
    "{name} MCP serveri mahalliy buyruqni ishga tushiradi, shuning uchun sarlavhalarni qabul qilmaydi. Foydalanuvchidan uning kalitlarini Marketplace, Ilovalar, {name} boʻlimida kiritishni soʻrang.",
  "error.agent.mcpServerHeadersNeedPerson":
    "{name} MCP serverining kalitlarini faqat ushbu OpenBot foydalanuvchisi siz bilan chatda bera oladi. Foydalanuvchidan ularni Marketplace, Ilovalar, {name} boʻlimida kiritishni soʻrang.",
  "error.agent.mcpServerBuiltIn":
    "{name} OpenBot tarkibiga kiradi, shuning uchun MCP vositalari uni sinay olmaydi, yoqib-oʻchira olmaydi yoki oʻchira olmaydi. Foydalanuvchi uni OpenBot ishlayotgan kompyuterda boshqaradi: GitHub ulanishini Marketplace, Ilovalar, GitHub boʻlimida, Kompyuter boshqaruvini esa Sozlamalar, Kompyuter boshqaruvi boʻlimida.",
  "error.agent.mcpServerUnknown": "{name} nomli MCP serveri yoʻq. Nomlarni olish uchun list_mcp_serversʼni chaqiring.",
  "error.agent.screenCaptureWindowMissing":
    "Ushbu oyna hozir ochiq emas. Joriy oyna IDʼlarini olish uchun list_capture_sourcesʼni chaqiring.",
  "error.agent.screenCaptureDisplayMissing":
    "Ushbu ekran hozir ulanmagan. Joriy ekran IDʼlarini olish uchun list_capture_sourcesʼni chaqiring.",
  "error.agent.screenCaptureRegionOutside":
    "Soha bitta ekran ichida emas. list_capture_sourcesʼdan olingan bitta ekran chegaralari ichidagi koordinatalardan foydalaning.",
  "error.agent.screenCapturePermissionMissing":
    "OpenBotʼda Ekranni yozib olish ruxsati yoʻq. Foydalanuvchidan Tizim sozlamalari > Maxfiylik va xavfsizlik > Ekran va tizim audiosini yozib olish boʻlimini ochishni, OpenBotʼni yoqishni, soʻng OpenBotʼdan chiqib uni qayta ochishni soʻrang.",
  "error.agent.screenPermissionForUser":
    "Tizim sozlamalarida OpenBot uchun Ekranni yozib olishga ruxsat bering. Soʻng OpenBotʼdan chiqing va qayta oching.",
  "error.agent.screenCaptureListPermission":
    "OpenBotʼda hali Ekranni yozib olish ruxsati yoʻq, shuning uchun u oynalar roʻyxatini koʻrsata olmaydi. Ekranni suratga olish uchun capture_screenʼni screen maqsadi bilan chaqiring. Avval foydalanuvchi suratga olishni tasdiqlaydi, soʻng macOS foydalanuvchidan ruxsat soʻrashi mumkin.",
  "error.agent.screenCaptureEmptyWindows":
    "Windows boʻsh rasm qaytardi. Foydalanuvchidan kompyuter qulfini ochishni va himoyalangan kontentni yopishni soʻrang. Tashkilot siyosati ham ekranni suratga olishni toʻxtatishi mumkin.",
  "error.agent.screenCaptureFailed": "Ekranni suratga olish bajarilmadi. Qayta urinib koʻring.",
  "error.agent.screenCaptureDenied":
    "Ish stolingiz OpenBotʼga skrinshot olishga ruxsat bermadi. Ish stolingizning maxfiylik sozlamalarida OpenBot uchun skrinshotlarga ruxsat bering, soʻng qayta urinib koʻring.",
  "error.agent.screenCaptureMonitorUnknown":
    "OpenBot tizim qaysi monitorni suratga olganini aniqlay olmadi. Buning oʻrniga chatga skrinshot biriktiring.",
  "error.agent.terminalNoAgent": "Ushbu agentning jildi ushbu kompyuterda emas.",
  "error.agent.terminalFailed": "Terminal ishga tushmadi.",
  "error.agent.retryUnavailable": "Ushbu bosqichni hozir qayta urinib boʻlmaydi.",
  "error.agent.retryAfterWork":
    "Agent ushbu bosqichda allaqachon biroz ish bajardi. Uni toʻxtating, soʻng xabarni qayta yuboring.",
  "error.agent.retryWorksAgain": "Agent yana ishlamoqda. Xabar qayta yuborilmadi.",
  "error.agent.retryModelUnavailable": "Ushbu model hozir ushbu agent uchun mavjud emas.",
  "error.agent.memorySourceAccount": "Avval ushbu agent uchun xotira ilovasiga kiring.",
  "error.agent.subagentTimedOut": "Yordamchi agent vaqti tugadi.",
  "error.agent.subagentStartFailed": "Yordamchi agent tarmogʻini boshlab boʻlmadi.",
  "error.agent.subagentDisconnected": "Yordamchi agent provayderi uzilib qoldi.",
  "error.agent.subagentFailed": "Yordamchi agent bajarilmadi.",
  "error.agent.subagentReadOnlyUnavailable":
    "{provider} bu kompyuterda vositalar bilan faqat oʻqish vazifasini bajara olmaydi. Yordamchi agent uchun ChatGPT yoki Claude modelidan foydalaning, uni vositalarsiz ishga tushiring yoki vazifani agentning oʻziga qoldiring.",
  "error.agent.subagentReadOnlyToolsRequired":
    "{provider} bu kompyuterda vositalar bilan faqat oʻqish vazifasini bajara olmaydi. Yordamchi agent uchun ChatGPT yoki Claude modelidan foydalaning yoki vazifani agentning oʻziga qoldiring.",
  "error.agent.subagentNoAnswer":
    "Yordamchi agent javobsiz yakunladi. Ishning bir qismi allaqachon bajarilgan boʻlishi mumkin.",
} as const satisfies PartialTranslation<typeof source>;
