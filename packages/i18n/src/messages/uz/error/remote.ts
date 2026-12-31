import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/error/remote";

export const messages = {
  "error.remote.desktopSetupClientUpdate": "Masofaviy ish stoli sozlamasidan foydalanish uchun mijozni yangilang.",
  "error.remote.desktopSetupUnavailable": "Masofaviy ish stoli sozlamasi mavjud emas.",
  "error.remote.desktopTestUnavailable": "Masofaviy ish stoli sinovi mavjud emas.",
  "error.remote.controlUnavailable": "Masofaviy boshqaruv mavjud emas.",
  "error.remote.controlSessionNotFound": "Masofaviy boshqaruv seansi topilmadi.",
  "error.remote.controlNotAllowed": "Bu kompyuter egasi sizning rolingizga uni boshqarishga ruxsat bermagan.",
  "error.remote.controlDeclined": "Ushbu kompyuter oldidagi shaxs masofaviy boshqaruvga ruxsat bermadi.",
  "error.remote.controlAskUnavailable":
    "Bu serverda soʻrash uchun oyna yoʻq, shuning uchun u masofaviy boshqaruvdan oldin soʻray olmaydi.",
  "error.remote.controlAskLocalOnly": "Bu savolni faqat ushbu kompyuter oldidagi shaxs oʻchira oladi.",
  "error.remote.testRuntimeUpdate":
    "Ushbu sinovni oʻtkazish uchun macOS masofaviy ish stoli bajarish muhitini yangilang.",
  "error.remote.testOtherSessions": "Sinovni boshlashdan oldin boshqa masofaviy ish stoli seanslarini yakunlang.",
  "error.remote.testPermissions": "Sinovni boshlashdan oldin xostdagi ruxsatlarni va GUI seansini tekshiring.",
  "error.remote.controlSessionEnded": "Masofaviy boshqaruv seansi yakunlandi.",
  "error.remote.testPanelFailed": "Xost sinov panelini ocha olmadi.",
  "error.remote.sessionCapacity": "Xostda allaqachon toʻrtta faol seans mavjud.",
  "error.remote.linuxNeedsX11":
    "Linux tizimidagi masofaviy ish stoli uchun X11 seansi kerak. Wayland qoʻllab-quvvatlanmaydi.",
  "error.remote.macosUpdateRequired":
    "Masofaviy ish stoli uchun xostda macOS {version} yoki undan keyingi versiya talab qilinadi. Xostda macOS tizimini yangilang, soʻngra qayta urinib koʻring.",
  "error.remote.runtimeMissing":
    "Sunshine va Moonlight Web bajarish muhiti yoʻq yoki ushbu xostda qoʻllab-quvvatlanmaydi. Mac, Windows x64 yoki Linux x64 xostida toʻliq OpenBot relizini oʻrnating, soʻngra OpenBot ilovasini qayta ishga tushiring.",
  "error.remote.testActive": "Masofaviy ish stoli sinovi faol. U tugagach qayta urinib koʻring.",
  "error.remote.screenRecordingDenied":
    "Xost OpenBot ilovasiga ekranini yozib olishga ruxsat bermagan. Xostda ekran yozib olish ruxsatini bering, soʻngra qayta urinib koʻring.",
  "error.remote.windowsSessionDisconnected":
    "Xostdagi Windows seansi uzilgan, shuning uchun ulashish uchun ekran yoʻq. Xost ekranida Windows tizimiga kiring, soʻngra qayta urinib koʻring.",
  "error.remote.windowsCaptureDenied":
    "Xostdagi Windows tizimi OpenBot ilovasiga ekranini yozib olishga ruxsat bermayapti. Xost ekranida Windows qulfini oching va har qanday administrator soʻrovini yoping, soʻngra qayta urinib koʻring. Agar muammo davom etsa, xostni qayta ishga tushiring.",
  "error.remote.macScreenLocked":
    "Mac qulflangan, shuning uchun ekranini ulasha olmaydi. Mac qulfini uning ekranidan oching, soʻngra qayta urinib koʻring.",
  "error.remote.streamTooSlowLowerQuality":
    "Xostga ulanish tasvir uchun juda sekin. Qayta urinib koʻring: keyingi ulanishda pastroq sifat ishlatiladi.",
  "error.remote.streamTooSlow":
    "Xostga ulanish tasvir uchun juda sekin. Tezroq tarmoqdan foydalaning, soʻngra qayta urinib koʻring.",
  "error.remote.noPictureSwitchEncoder":
    "Xost tasvir yubormadi. Qayta urinib koʻring: keyingi ulanishda koʻproq kompyuterlarda ishlaydigan video sozlamasi ishlatiladi.",
  "error.remote.teamSessionExpired": "Jamoa seansi muddati tugadi.",
  "error.remote.finishTestBeforeSwitch": "Displeylarni almashtirishdan oldin masofaviy ish stoli sinovini yakunlang.",
  "error.remote.displayNotFound": "Masofaviy displey topilmadi.",
  "error.remote.displaySwitchInProgress": "Displeyni almashtirish jarayoni ketmoqda.",
  "error.remote.localTestListenerUnavailable": "Mahalliy sinov tinglovchisi mavjud emas.",
  "error.remote.localTestNotFound": "Mahalliy sinov seansi topilmadi.",
  "error.remote.runtimeUnavailable": "Masofaviy ish stoli bajarish muhiti mavjud emas.",
  "error.remote.sunshineStartFailed":
    "Xostda Sunshine ishga tushmadi. Xostdagi masofaviy ish stoli jurnallarini tekshiring, soʻngra qayta urinib koʻring.",
  "error.remote.moonlightStartFailed":
    "Xostda Moonlight Web ishga tushmadi. Xostdagi masofaviy ish stoli jurnallarini tekshiring, soʻngra qayta urinib koʻring.",
  "error.remote.pairingFailed":
    "Moonlight xostdagi Sunshine bilan juftlana olmadi. Qayta urinib koʻring. Muammo davom etsa, xostda OpenBot ilovasini qayta ishga tushiring.",
  "error.remote.runtimeStartFailed":
    "Xostda masofaviy ish stoli bajarish muhiti ishga tushmadi. Xostdagi masofaviy ish stoli jurnallarini tekshiring, soʻngra qayta urinib koʻring.",
  "error.remote.hostUnreachable": "Xostga ulanib boʻlmaydi.",
  "error.remote.signInToHostAgain": "Ushbu xostga qayta kiring.",
  "error.remote.invalidData": "Xost notoʻgʻri maʼlumot qaytardi.",
  "error.remote.unsafeData": "Xost ushbu ilova xavfsiz ishlata olmaydigan maʼlumot qaytardi.",
  "error.remote.requestFailedStatus": "Masofaviy server soʻrovi amalga oshmadi ({status}).",
  "error.remote.appUpdateRequired": "Xostga ulanishdan oldin ushbu OpenBot ilovasini yangilang.",
  "error.remote.identityNotVerified": "Server identifikatorini tasdiqlab boʻlmadi.",
  "error.remote.webRtcUnavailable": "WebRTC transporti mavjud emas.",
  "error.remote.invalidCompatibility": "Xost notoʻgʻri moslik maʼlumotini qaytardi.",
  "error.remote.serverListUnreadable": "Masofaviy serverlar roʻyxati ushbu versiya oʻqiy olmaydigan formatda.",
  "error.remote.serverNotFound": "Masofaviy server topilmadi.",
  "error.remote.binaryEvent": "Xost ikkilik hodisa yubordi.",
  "error.remote.eventTooLarge": "Xost hodisasi juda katta.",
  "error.remote.invalidKnownEvent": "Xost notoʻgʻri maʼlum hodisa qaytardi.",
  "error.remote.invalidJson": "Xost notoʻgʻri JSON qaytardi.",
  "error.remote.eventsUnavailable": "Masofaviy hodisalar mavjud emas.",
  "error.remote.signInAgain": "Qayta kiring.",
  "error.remote.emailDeliveryUnavailable": "Elektron pochta yetkazib berish mavjud emas.",
  "error.remote.inviteHostMismatch": "Taklif xosti oʻz tokeniga mos kelmaydi.",
  "error.remote.inviteIdentityMismatch": "Taklif xost identifikatori oʻz tokeniga mos kelmaydi.",
  "error.remote.inviteAcceptedOtherHost": "Hisob xizmati boshqa xostni qabul qildi.",
  "error.remote.inviteIdentityChanged": "Taklif qabul qilinayotganda xost identifikatori oʻzgardi.",
  "error.remote.localServerRemove": "Mahalliy serverni oʻchirib boʻlmaydi.",
  "error.remote.localServerTrashFailed":
    "OpenBot ushbu server fayllarini savatga koʻchira olmayapti. Ushbu fayllardan foydalanayotgan dasturlarni yoping yoki kompyuterni qayta ishga tushiring, soʻngra qayta urinib koʻring.",
  "error.remote.desktopSetupHostUpdate":
    "Masofaviy ish stoli sozlamasini tekshirish uchun xostdagi OpenBot ilovasini yangilang.",
  "error.remote.desktopTestHostUpdate":
    "Masofaviy ish stoli sozlamasini sinash uchun xostdagi OpenBot ilovasini yangilang.",
  "error.remote.viewerProxyUnavailable": "Mahalliy masofaviy koʻrish proksisi mavjud emas.",
  "error.remote.viewerTransportInvalid": "Masofaviy koʻrish transporti notoʻgʻri.",
  "error.remote.viewerProxyNoPort": "Mahalliy masofaviy koʻrish proksisi port olmadi.",
  "error.remote.inviteNeedsConnection": "Takliflar yaratishdan oldin xost bir marta ulanishi kerak.",
  "error.remote.permanentInviteUnsupported": "Bu server ulanishi doimiy taklif havolalarini qoʻllab-quvvatlamaydi.",
  "error.remote.bridgeStartFailed": "Team WebRTC koʻprigi ishga tushmadi.",
  "error.remote.bridgeStopped": "Team WebRTC koʻprigi toʻxtadi.",
  "error.remote.bridgeDidNotStart": "Team WebRTC koʻprigi ishga tushmadi.",
  "error.remote.bridgeNotReady": "Team WebRTC koʻprigi tayyor emas.",
  "error.remote.bridgeCommandTimeout": "Team WebRTC {command} buyrugʻi vaqti tugadi.",
  "error.remote.bridgeCommandFailed": "Team WebRTC buyrugʻi amalga oshmadi.",
  "error.remote.webRtcFailed": "WebRTC amalga oshmadi.",
  "error.remote.ownerCannotLeave": "Ega ushbu xostni tark eta olmaydi.",
  "error.remote.ownerOnlyRemove": "Faqat ega ushbu serverni oʻchira oladi.",
  "error.remote.requestTimeout": "Masofaviy soʻrov vaqti tugadi.",
  "error.remote.requestFailed": "Masofaviy soʻrov amalga oshmadi.",
  "error.remote.hostKeyMissing":
    "Xavfsizlik kaliti yoʻqligi yoki oʻzgargani sababli OpenBot ushbu serverni tasdiqlay olmayapti. Server egasidan serverni tekshirishni soʻrang.",
  "error.remote.connectionNotStarted":
    "OpenBot ushbu serverga ulanishni boshlay olmadi. Agar bu davom etsa, OpenBot ilovasidan chiqing va uni qayta oching.",
  "error.remote.connectionServiceUnreachable":
    "Bu kompyuter OpenBot ulanish xizmatiga bogʻlana olmayapti. Uning internet ulanishini tekshiring. OpenBot avtomatik ravishda qayta ulanadi.",
  "error.remote.deviceConnectionServiceUnreachable":
    "Bu qurilma OpenBot ulanish xizmatiga bogʻlana olmayapti. Uning internet ulanishi va VPN sozlamasini tekshiring. OpenBot avtomatik ravishda qayta ulanadi.",
  "error.remote.serverAnswerTimeout": "Server vaqtida javob bermadi. OpenBot avtomatik ravishda qayta ulanadi.",
  "error.remote.signInConnectionClosed":
    "Kirish paytida serverga ulanish yopildi. Agar bu davom etsa, serverda va ushbu qurilmada sana hamda vaqt toʻgʻriligiga ishonch hosil qiling.",
  "error.remote.connectionCancelled": "Masofaviy ulanish bekor qilindi.",
  "error.remote.hostDisconnected":
    "Serverga ulanish uzildi. Amal yakunlanganini tekshiring, soʻngra qayta urinib koʻring.",
  "error.remote.eventGap": "Xost hodisalari ketma-ketligida uzilish bor.",
  "error.remote.malformedKnownEvent": "Xost buzilgan maʼlum hodisa qaytardi.",
  "error.remote.fileTransportIsStopped": "WebRTC fayl transporti toʻxtatilgan.",
  "error.remote.fileTooLarge": "Fayl 100 MB dan katta.",
  "error.remote.fileSetTooLarge": "Faol fayllar toʻplami 250 MB dan katta.",
  "error.remote.fileSetBusy":
    "Bir vaqtning oʻzida juda koʻp katta fayllar koʻchirilmoqda. Ular tugaguncha kuting, soʻngra qayta urinib koʻring.",
  "error.remote.fileTransferTimeout": "WebRTC fayl uzatish vaqti tugadi.",
  "error.remote.fileTransferFailed": "WebRTC fayl uzatish amalga oshmadi.",
  "error.remote.fileResumeFailed": "WebRTC fayl uzatish muddati tugashidan oldin davom ettirib boʻlmadi.",
  "error.remote.fileTransportStopped": "WebRTC fayl transporti toʻxtadi.",
  "error.remote.downloadStopped": "Yuklab olish toʻxtatildi.",
  "error.remote.fileResumeExpired": "WebRTC fayl uzatishni davom ettirish muddati tugadi.",
  "error.remote.hostRequestFailed": "Xost soʻrovni bajara olmadi.",
  "error.remote.responseTooLarge": "Xostdan kelgan javob ushbu qurilmaga yuborish uchun juda katta.",
  "error.remote.sessionNotReady": "Masofaviy seans tayyor emas.",
  "error.remote.peerDisconnected": "WebRTC uzelining ulanishi uzildi.",
  "error.remote.tooManyStreams": "Juda koʻp xost oqimlari ochiq.",
  "error.remote.streamSocketFailed": "Xost oqimi soketi ishdan chiqdi.",
  "error.remote.signalRecoveryFailed": "Masofaviy Signal tiklanishi amalga oshmadi.",
  "error.remote.hostConnectionServiceTimeout":
    "Bu kompyuter OpenBot ulanish xizmatiga vaqtida ulana olmadi. Uning internet ulanishi, VPN yoki proksisini tekshiring, soʻngra qayta urinib koʻring.",
  "error.remote.signalTimeout": "Masofaviy Signal ulanish vaqti tugadi.",
  "error.remote.serverConnectionReplaced": "Server ulanishi almashtirildi.",
  "error.remote.selectedServerOffline": "Tanlangan server oflayn.",
  "error.remote.hostConnectionOffline": "Xost ulanishi oflayn.",
  "error.remote.appInBackground": "Ilova fonda ishlamoqda.",
  "error.remote.desktopRestoreNeeded": "Ish stoli ulanishini tiklash kerak.",
  "error.remote.desktopOffline": "Ish stoli oflayn holatga oʻtdi.",
  "error.remote.operationFailed": "Masofaviy amal bajarilmadi.",
  "error.remote.connectionReplaced": "Ulanish almashtirildi.",
  "error.remote.desktopDidNotConnect": "Ish stoli ulanmadi.",
  "error.remote.connectionDropped": "Serverda bu ulanish endi mavjud emas. Qayta ulanilmoqda.",
  "error.remote.dataBeforeAuth": "Xost autentifikatsiyadan oldin maʼlumot yubordi.",
  "error.remote.eventStreamGap": "Xost hodisalari oqimida uzilish bor.",
  "error.remote.malformedEvent": "Xost buzilgan hodisa qaytardi.",
  "error.remote.desktopIdentityNotVerified": "Ish stoli identifikatorini tasdiqlab boʻlmadi.",
  "error.remote.attachmentConnectionChanged": "Biriktirma ulanishi oʻzgardi.",
  "error.remote.desktopRequestTimeout": "Ish stoli soʻrovi vaqti tugadi.",
  "error.remote.requestNotSent": "Soʻrovni yuborib boʻlmadi.",
  "error.remote.channelNotOpen": "WebRTC kanali ochiq emas.",
  "error.remote.channelBackpressure": "WebRTC kanali ortiqcha yuklama ostida qoldi.",
  "error.remote.signalOffline": "Signal oflayn.",
  "error.remote.webRtcConnectionFailed": "WebRTC ulanishi amalga oshmadi.",
  "error.remote.serverDisconnected": "Server ulanishi uzildi.",
  "error.remote.preferencesUnreadable": "Saqlangan chat afzalliklarini oʻqib boʻlmadi.",
  "error.remote.accountAuthRequired": "Hisob autentifikatsiyasi talab qilinadi.",
  "error.remote.pairedIdentityChanged":
    "Juftlangan ish stoli identifikatori yoʻqolgan yoki oʻzgargan. Oʻsha ish stolidan yangi kodni skanerlang.",
  "error.remote.permanentInviteNoEmail": "Doimiy takliflarni elektron pochta orqali yuborib boʻlmaydi.",
  "error.remote.selfHostedInviteNoEmail":
    "Mustaqil joylashtirilgan hisob xizmatidan taklifni elektron pochta orqali yuborib boʻlmaydi. Havolani nusxalang.",
  "error.remote.inviteOtherService": "Bu taklif boshqa OpenBot xizmatiga tegishli.",
  "error.remote.inviteFingerprintMismatch": "Taklif xost identifikatori uning barmoq iziga mos kelmaydi.",
  "error.remote.inviteHostKeyMissing": "Taklif xost kaliti mavjud emas.",
  "error.remote.inviteKeyConflict": "Taklif ishonchli xost kaliti bilan ziddiyatda.",
  "error.remote.serviceRequestFailed": "OpenBot xizmati soʻrovi amalga oshmadi.",
  "error.remote.downloadTimeout": "Biriktirmani yuklab olish vaqti tugadi. Qayta urinib koʻring.",
  "error.remote.attachmentConnectionClosed": "Biriktirma ulanishi yopildi.",
  "error.remote.tooManyDownloads": "Biriktirma yuklab olishlari juda koʻp.",
  "error.remote.downloadIncompleteRetry": "Biriktirmani yuklab olish tugallanmagan. Qayta urinib koʻring.",
  "error.remote.downloadIncomplete": "Biriktirmani yuklab olish tugallanmagan.",
  "error.remote.downloadDamaged": "Yuklab olingan biriktirma shikastlangan. Qayta urinib koʻring.",
  "error.remote.browserViewChanged": "Brauzer koʻrinishi oʻzgardi.",
  "error.remote.browserViewNotConnected": "Brauzer koʻrinishi ulanmagan.",
  "error.remote.uploadCancelled": "Biriktirmani yuklash bekor qilindi.",
  "error.remote.attachmentRejected": "Xost biriktirmani rad etdi.",
  "error.remote.attachmentTooLarge": "Biriktirmalar 10 MB yoki undan kichik boʻlishi kerak.",
  "error.remote.attachmentBusy": "Joriy biriktirma tugashini kuting.",
  "error.remote.attachmentChanged": "Fayl oʻzgargan yoki mavjud emas. Uni qayta tanlang.",
  "error.remote.uploadTimeout": "Biriktirmani yuklash vaqti tugadi.",
  "error.remote.uploadStopped": "Yuklash toʻxtadi. Ulanishingizni tekshiring va qayta urinib koʻring.",
  "error.remote.hostSessionActive": "Xostda allaqachon faol masofaviy seans bor.",
  "error.remote.tooManyConnections": "Faol masofaviy ulanishlar juda koʻp.",
  "error.remote.serverRequestFailed": "Server soʻrovi amalga oshmadi.",
  "error.remote.sessionNotActive": "Masofaviy seans faol emas.",
  "error.remote.accountSessionEnded": "Hisob seansi yakunlandi.",
  "error.remote.hostOffline": "Xost oflayn.",
  "error.remote.ownerSignedOutHere":
    "Ushbu server shu kompyuterda joylashgan. U faqat uning egasi hisobi bu yerda OpenBot ilovasiga kirganida ishlaydi. Uni ochish uchun ega hisobi bilan kiring.",
  "error.remote.sessionEnded": "Masofaviy seans yakunlandi.",
  "error.remote.ticketInvalidOrExpired": "Masofaviy chipta notoʻgʻri yoki muddati tugagan.",
  "error.remote.signalInvalidMessage": "Signal notoʻgʻri xabar qaytardi.",
  "error.remote.sessionInvalid": "Masofaviy seans notoʻgʻri.",
  "error.remote.ticketInvalid": "Ulanish chiptasi notoʻgʻri.",
  "error.remote.mobileUpdateRequired": "Ulanishdan oldin OpenBot Mobile yoki ish stoli ilovasini yangilang.",
  "error.remote.connectionStepFailed": "Ushbu ulanish bosqichini yakunlab boʻlmadi.",
  "error.remote.signalNotConnected": "Signal ulanmagan.",
  "error.remote.signalFrameUnreadable": "Signal ushbu uzel oʻqiy olmaydigan kadr yubordi.",
  "error.remote.webRtcCommandFailed": "WebRTC buyrugʻi amalga oshmadi.",
  "error.remote.dataChannelFailed": "{kind} kanali ishlamay qoldi.",
  "error.remote.hostBusy": "Xost boshqa ulanish bilan band. Birozdan soʻng qayta urinib koʻring.",
  "error.remote.signalPermissionDenied":
    "Hisobingizda ushbu xostga kirish ruxsati yoʻq. Ruxsat olish uchun egasidan soʻrang.",
  "error.remote.signalRateLimited": "Ulanish urinishlari juda koʻp. OpenBot {seconds} soniyadan keyin qayta urinadi.",
  "error.remote.signalProtocolError":
    "Signal va ushbu ilova ulanish protokoli boʻyicha mos kelmayapti. OpenBot ilovasini yangilang, soʻngra qayta urinib koʻring.",
  "error.remote.signalRefused": "Signal ulanishni rad etdi.",
  "error.remote.signalClosed": "Xost javob berishidan oldin Signal bilan ulanish yopildi.",
  "error.remote.relayUnavailable":
    "Signal ushbu ulanish uchun retranslyatsiya serverlarini yubormadi. Keyinroq qayta urinib koʻring.",
  "error.remote.iceFailed":
    "Xostga toʻgʻridan-toʻgʻri ulanib boʻlmadi. Uni xavfsizlik devori, VPN yoki proksi bloklayotgan boʻlishi mumkin.",
  "error.remote.hostPrivateNetwork":
    "Xost faqat shaxsiy tarmoq manzillarini (Tailscale yoki bir xil Wi-Fi) taklif qildi va bu qurilma ularga ulana olmaydi. Ushbu qurilmani oʻsha tarmoqqa ulang. Agar xost Shaxsiy tarmoqdan foydalansa, xostda Mobile Connect > Qurilmalar qanday ulanadi sozlamasini OpenBot orqali holatiga oʻzgartiring.",
  "error.remote.iceDisconnected": "Xostga toʻgʻridan-toʻgʻri ulanish uzildi.",
  "error.remote.webrtcBlocked":
    "Ushbu qurilma OpenBot uchun zarur ulanishni bloklamoqda. Agar Lockdown Mode yoqilgan boʻlsa, uni Sozlamalar > Maxfiylik va xavfsizlik > Lockdown Mode boʻlimida OpenBot uchun oʻchiring.",
  "error.remote.directoryUnreachable": "OpenBot xizmatiga bogʻlanib boʻlmadi. Ulanishingizni tekshiring.",
  "error.remote.directoryTimeout": "OpenBot xizmati vaqtida javob bermadi. Qayta urinib koʻring.",
  "error.remote.inviteAlreadyUsed": "Bu taklif allaqachon ishlatilgan. Yangi taklif soʻrang.",
  "error.remote.inviteNotFound": "Bu taklif mavjud emas yoki muddati tugagan. Yangi taklif soʻrang.",
  "error.remote.memberLimitReached": "Bu xost aʼzolar chegarasiga yetdi. Egasidan joy boʻshatishni soʻrang.",
  "error.remote.organizationLicenseNeeded":
    "Bu server tashkilotga tegishli. Ushbu shaxsni taklif qilish uchun tashkilot administratoridan soʻrang.",
  "error.remote.organizationLicensesFull":
    "Tashkilotning barcha litsenziyalari band. Egasidan litsenziya qoʻshishni soʻrang.",
  "error.remote.organizationMembersOnly":
    "Bu server tashkilotga tegishli. Qoʻshilish uchun litsenziya olish maqsadida uning egasi yoki administratoriga murojaat qiling.",
  "error.remote.hostNotRegistered": "Bu xost endi OpenBot xizmatida roʻyxatdan oʻtmagan.",
  "error.remote.membershipEnded": "Siz endi ushbu xost aʼzosi emassiz. Egasidan yangi taklif soʻrang.",
  "error.remote.membershipChanged":
    "Kimdir bir vaqtning oʻzida ushbu aʼzoni oʻzgartirdi. Aʼzolarni qayta yuklang va qayta urinib koʻring.",
  "error.remote.accountSessionInactive": "Kirishingiz endi faol emas. Qayta kiring.",
  "error.remote.hostOtherAccount": "Bu xost boshqa hisobga tegishli.",
  "error.remote.remoteNotConfigured": "Ushbu OpenBot xizmatida masofaviy ulanishlar sozlanmagan.",
  "error.remote.hostRefused": "Xost soʻrovni rad etdi ({status}).",
  "error.remote.formUnavailable": "Bu shakl endi mavjud emas.",
  "error.remote.hostedServerRemoval": "Joylashtirilgan serverni oʻchirish uchun Toʻlov boʻlimidan foydalaning.",
  "error.remote.hostInUseElsewhere":
    "Hozir ushbu serverdan OpenBot ilovasining boshqa nusxasi foydalanmoqda. Boshqa kompyuterda OpenBot ilovasidan chiqing yoki 10 daqiqadan soʻng qayta urinib koʻring.",
  "error.remote.hostRemoved": "Ega ushbu serverni hisobdan oʻchirdi.",
  "error.remote.ownerTransferSelf":
    "Siz allaqachon ushbu server egasisiz. Yangi eganing elektron pochta manzilini kiriting.",
  "error.remote.ownerTransferHosted": "OpenBot joylashtirgan serverning egasini oʻzgartirib boʻlmaydi.",
  "error.remote.ownerTransferInvalid":
    "Ushbu egalikni oʻtkazish endi mavjud emas. Egasidan uni qayta yuborishni soʻrang.",
  "error.remote.channelsUnsupported": "Kanallardan foydalanish uchun ushbu ish stoli serverini yangilang.",
  "error.remote.historyRefreshFailed": "Xabar yuborildi, ammo chat tarixini yangilab boʻlmadi.",
  "error.remote.taskHistoryRefreshFailed": "Vazifa oʻzgartirildi, ammo chat tarixini yangilab boʻlmadi.",
  "error.remote.serverNotLoaded": "OpenBot serverni yuklay olmadi. Qayta urinib koʻring.",
  "error.remote.localServerNotStarted":
    "Ushbu kompyuterdagi server ishga tushmadi. Qayta urinib koʻring. Agar ishga tushmasa, ushbu kompyuterda OpenBot ilovasini qayta ishga tushiring.",
  "error.remote.localServerDatabaseDamaged":
    "Ushbu server maʼlumotlari shikastlangan, shuning uchun server ishga tusha olmaydi. OpenBot maʼlumotlarni oʻzgartirmadi va oʻchirmadi. Boshqa serverlaringiz hamon ishlamoqda. Yordam olish uchun Yordam > Muammo haqida xabar berish bandini tanlang.",
  "error.remote.restoreConflict":
    "Baʼzi server fayllari yoʻqolgan yoki oʻzgargan. OpenBot serverni xavfsiz tiklay olmaydi.",
  "error.remote.localServerShared":
    "Bu mahalliy ish maydonidan boshqa hisob foydalanmoqda. OpenBot uni ushbu hisobdan oʻchira olmaydi.",
  "error.remote.localServerCleanupPending":
    "OpenBot barcha server fayllarini koʻchira olmadi. U keyingi ishga tushishida qayta urinib koʻradi.",
  "error.remote.localServerBusy":
    "Ushbu kompyuterdagi agentlar, ish jarayonlari va fayl uzatishlar tugashini kuting. Soʻngra qayta urinib koʻring.",
  "error.remote.localServerNotFound": "Bu server ushbu kompyuterda emas.",
  "error.remote.localServerAccountRemovalFailed":
    "Server oʻz kompyuteridan oʻchirilgan, ammo hisobda hali ham koʻrinmoqda. Uni hisobdan oʻchirish uchun yana bir marta oʻchiring.",
  "error.remote.localServerLimit":
    "Bu kompyuterda koʻpi bilan {limit} ta serveringiz boʻlishi mumkin. Yangisini yaratish uchun birini oʻchiring.",
  "error.remote.localServersReadOnly":
    "OpenBot ilovasining ushbu versiyasi bu kompyuterdagi serverlar roʻyxatini oʻqiy olmaydi. OpenBot ilovasini yangilang.",
} as const satisfies PartialTranslation<typeof source>;
