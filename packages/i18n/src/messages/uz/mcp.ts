import type { PartialTranslation } from "../../message";
import type { messages as source } from "../en/mcp";

export const messages = {
  "mcp.connect.unreachable": "Ushbu serverga ulanib boʻlmadi.",
  "mcp.connect.title": "{name} ni ulash",
  "mcp.connect.notConnected": "Ulanmagan",
  "mcp.connect.close": "{name} ulanishini yopish",
  "mcp.connect.getKey": "Kalit olish",
  "mcp.connect.useKey": "Buning oʻrniga API kalitidan foydalanish",
  "mcp.connect.useSignIn": "Buning oʻrniga kirish",
  "mcp.connect.keyDescription":
    "{name} uchun kirish maʼlumotini joylashtiring. OpenBot u orqali ulanadi va uni {host} da saqlaydi.",
  "mcp.connect.thisComputer": "ushbu kompyuter",
  "mcp.connect.noCredentialDescription":
    "{name} kirish maʼlumotini soʻramaydi. OpenBot qaysi vositalarni taklif qilishini koʻrish uchun bir marta ulanadi.",
  "mcp.connect.connect": "Ulash",
  "mcp.connect.required": "Majburiy.",
  "mcp.connect.keptOn": "{host} da saqlanadi.",
  "mcp.connect.httpsLinkRequired": "{hostname} manzilidan https havolasini kiriting.",
  "mcp.local.description":
    "{name} ushbu serverni bu kompyuterdagi kompyuter ilovasida ishga tushiradi. Uni oʻsha yerda yoqing, soʻng ulang.",
  "mcp.local.stepsTitle": "{name} ichida serverni yoqing",
  "mcp.local.address": "Manzil",
  "mcp.local.docs": "Sozlash qoʻllanmasi",
  "mcp.signIn.description":
    "{name} hisobingizga kiring. OpenBot ushbu hisob kira oladigan vositalarni oladi, parolni emas.",
  "mcp.signIn.preparing": "Kirish tayyorlanmoqda…",
  "mcp.signIn.waiting": "Brauzer kutilmoqda…",
  "mcp.signIn.continue": "{name} ga oʻtish",
  "mcp.signIn.connectAgain": "Qayta ulash",
  "mcp.signIn.pageDescription": "Ushbu sahifa {host} dagi brauzerda ochiq. Shu yerda kiring.",
  "mcp.signIn.copyHint": "Agar sahifa yuklanmasa, havolani nusxalang va boshqa brauzerda oching.",
  "mcp.signIn.copyLink": "Havolani nusxalash",
  "mcp.signIn.otherDevice": "Boshqa qurilmada kirdingizmi?",
  "mcp.signIn.pasteHint":
    "Agar boshqa qurilmada kirgan boʻlsangiz, uning brauzeri oxirida koʻrsatgan manzilni nusxalang va bu yerga joylashtiring.",
  "mcp.test.connected": { one: "Ulandi · {count} ta vosita", other: "Ulandi · {count} ta vosita" },
  "mcp.test.noTools":
    "Ulandi, ammo server hech qanday vositani koʻrsatmayapti. Xizmatning oʻz sozlamalarida qaysi vositalar yoqilganini tekshiring, soʻng qayta sinab koʻring.",
  "mcp.status.testing": "Tekshirilmoqda…",
  "mcp.status.failed": "Xatolik",
  "mcp.status.enabled": "Yoqilgan",
  "mcp.status.disabled": "Oʻchirilgan",
  "mcp.status.signedIn": "Kirilgan",
  "mcp.status.signingIn": "Kirilmoqda…",
  "mcp.status.signInNeeded": "Kirish kerak",
  "mcp.status.signInAppNeeded": "Kirish ilovasi kerak",
  "mcp.status.refused": "Rad etildi",
  "mcp.status.checkUrl": "URLʼni tekshiring",
  "mcp.status.noAnswer": "Javob yoʻq",
  "mcp.status.didNotStart": "Ishga tushmadi",
  "mcp.status.unreachable": "Ulanib boʻlmadi",
  "mcp.server.providerLimitNote":
    "Ayrim provayderlar ushbu serverni olmaydi, chunki ular uni ishchi jildda ishga tushira olmaydi.",
  "mcp.server.runtimeDownloading":
    "STDIO serverini ishga tushirish uchun ish muhiti yuklab olinmoqda. U tugamaguncha server ishga tushmasligi mumkin.",
  "mcp.server.runtimeDownloadingProgress":
    "STDIO serverini ishga tushirish uchun ish muhiti yuklab olinmoqda ({percent}%). U tugamaguncha server ishga tushmasligi mumkin.",
  "mcp.server.runtimeDownloadFailed":
    "STDIO serverini ishga tushirish uchun ish muhiti yuklab olinmadi. Agar ushbu kompyuterda Node boʻlsa, server baribir ishga tushadi.",
  "mcp.panel.saveFailed": "Bu oʻzgarishni saqlab boʻlmadi.",
  "mcp.panel.noAnswer": "Ushbu server javob bermadi.",
  "mcp.panel.connectTitle": "Maxsus MCPʼga ulanish",
  "mcp.panel.editTitle": "MCP serverini tahrirlash",
  "mcp.panel.enable": "{name} ni yoqish",
  "mcp.panel.detailsTitle": "Tafsilotlar",
  "mcp.panel.detailsDescription": "Ushbu serverga nom bering va OpenBot unga qanday ulanishini tanlang.",
  "mcp.panel.transport": "Transport",
  "mcp.panel.name": "Nomi",
  "mcp.panel.namePlaceholder": "MCP server nomi",
  "mcp.panel.launchTitle": "Ishga tushirish",
  "mcp.panel.command": "Ishga tushirish buyrugʻi",
  "mcp.panel.commandDescription":
    "Faqat dastur nomi. Ishga tushirish bu maydonni buyruq satri sifatida oʻqimaydi, shuning uchun serve-sqlite kabi soʻzlar quyidagi Argumentlar qismiga yoziladi.",
  "mcp.panel.arguments": "Argumentlar",
  "mcp.panel.argumentsDescription":
    "Har bir argumentni alohida qatorga yozing, masalan bir qatorga -y va keyingisiga paket nomini. Boʻsh joyli jild yoʻlini bitta qatorda saqlang.",
  "mcp.panel.addArgument": "Argument qoʻshish",
  "mcp.panel.argument": "{position}-argument",
  "mcp.panel.removeArgument": "{position}-argumentni oʻchirish",
  "mcp.panel.environmentVariables": "Muhit oʻzgaruvchilari",
  "mcp.panel.addEnvironmentVariable": "Muhit oʻzgaruvchisi qoʻshish",
  "mcp.panel.environmentVariableKey": "{position}-muhit oʻzgaruvchisi kaliti",
  "mcp.panel.environmentVariableValue": "{position}-muhit oʻzgaruvchisi qiymati",
  "mcp.panel.removeEnvironmentVariable": "{position}-muhit oʻzgaruvchisini oʻchirish",
  "mcp.panel.passthrough": "Muhit oʻzgaruvchilarini uzatish",
  "mcp.panel.addVariable": "Oʻzgaruvchi qoʻshish",
  "mcp.panel.passthroughVariable": "{position}-uzatiladigan oʻzgaruvchi",
  "mcp.panel.removePassthroughVariable": "{position}-uzatiladigan oʻzgaruvchini oʻchirish",
  "mcp.panel.workingDirectory": "Ishchi jild",
  "mcp.panel.workingDirectoryDescription":
    "Agentlar va ulanish testi serverni shu yerda ishga tushiradi. Ushbu serverni har bir provayderga berish uchun uni boʻsh qoldiring: ayrim provayderlar jild belgilay olmaydi va jildi koʻrsatilgan serverni oʻtkazib yuboradi.",
  "mcp.panel.endpointTitle": "Oxirgi nuqta",
  "mcp.panel.endpointDescription": "Har bir provayder HTTP MCP serveridan foydalana oladi.",
  "mcp.panel.serverUrl": "Server URL",
  "mcp.panel.headers": "Sarlavhalar",
  "mcp.panel.addHeader": "Sarlavha qoʻshish",
  "mcp.panel.headerKey": "{position}-sarlavha kaliti",
  "mcp.panel.headerValue": "{position}-sarlavha qiymati",
  "mcp.panel.removeHeader": "{position}-sarlavhani oʻchirish",
  "mcp.panel.key": "Kalit",
  "mcp.panel.value": "Qiymat",
  "mcp.panel.testTitle": "Sinov",
  "mcp.panel.testDescription":
    "Ushbu sozlamalar bilan bir marta ulanadi va u taklif qiladigan vositalarni koʻrsatadi. Server sozlamalarini saqlamaydi.",
  "mcp.panel.testConnection": "Ulanishni tekshirish",
  "mcp.panel.notTested": "Hali tekshirilmagan.",
  "mcp.panel.signIn": "Kirish",
  "mcp.panel.signOut": "Chiqish",
  "mcp.panel.alreadySignedIn":
    "OpenBot allaqachon {name} ga kirgan. Qayta kirish uchun Chiqish, soʻng Kirish tugmasini tanlang.",
  "mcp.panel.cancelSignIn": "Kirishni bekor qilish",
  "mcp.panel.useAddress": "Ushbu manzildan foydalanish",
  "mcp.panel.signInTo": "{name} ga kirish",
  "mcp.panel.noSignInNeeded": "{name} kirishni talab qilmaydi. U shundayligicha ishlaydi.",
  "mcp.panel.signInAppNeeded":
    "Kirish serveri OpenBotʼni ilova sifatida roʻyxatdan oʻtkaza olmaydi. Kirish uchun Kirish ilovasi boʻlimida kirish ilovasini qoʻshing.",
  "mcp.panel.signInAppNeededTools": {
    one: "Server javob bermoqda va {count} ta vositaga ega. Uning kirish serveri OpenBotʼni ilova sifatida roʻyxatdan oʻtkaza olmaydi. Kirish uchun Kirish ilovasi boʻlimida kirish ilovasini qoʻshing.",
    other:
      "Server javob bermoqda va {count} ta vositaga ega. Uning kirish serveri OpenBotʼni ilova sifatida roʻyxatdan oʻtkaza olmaydi. Kirish uchun Kirish ilovasi boʻlimida kirish ilovasini qoʻshing.",
  },
  "mcp.panel.signInWaiting": {
    one: "Brauzeringizda kirishni yakunlang. OpenBot {count} daqiqadan soʻng kutishni toʻxtatadi.",
    other: "Brauzeringizda kirishni yakunlang. OpenBot {count} daqiqadan soʻng kutishni toʻxtatadi.",
  },
  "mcp.panel.addSignInApp": "Kirish ilovasini qoʻshish",
  "mcp.panel.appTitle": "Kirish ilovasi",
  "mcp.panel.appDescription":
    "Server provayderida oʻzingiz roʻyxatdan oʻtkazgan OAuth ilovasidan foydalaning. Server OpenBotʼni mustaqil roʻyxatdan oʻtkaza olmasa, OpenBot undan foydalanadi. OpenBot roʻyxatdan oʻtishi uchun uni boʻsh qoldiring.",
  "mcp.panel.appSaveFirst": "Avval ushbu serverni saqlang. Shundan soʻng kirish ilovasini qoʻshishingiz mumkin.",
  "mcp.panel.appUrlChanged":
    "Avval yangi server URL manzilini saqlang. Kirish ilovasi saqlangan URL manziliga tegishli.",
  "mcp.panel.appLoadFailed": "Kirish ilovasini oʻqib boʻlmadi.",
  "mcp.panel.callbackUrl": "Qaytish URL",
  "mcp.panel.callbackUrlDescription":
    "Aynan shu URL manzilini ilovaning ruxsat etilgan yoʻnaltirish URLʼlariga qoʻshing.",
  "mcp.panel.callbackUrlOnHost":
    "{host} oʻz brauzeri orqali kiradi, shuning uchun bu URL {host} da joylashgan. Aynan shu URL manzilini ilovaning ruxsat etilgan yoʻnaltirish URLʼlariga qoʻshing.",
  "mcp.panel.callbackUrlUnavailable": "Qaytish URL manzili mavjud emas.",
  "mcp.panel.copyCallbackUrl": "Qaytish URL manzilini nusxalash",
  "mcp.panel.clientId": "Mijoz ID",
  "mcp.panel.clientSecret": "Mijoz siri",
  "mcp.panel.clientSecretDescription": "Ixtiyoriy. Faqat sirga ega ilovalar uchun.",
  "mcp.panel.clientSecretSaved": "Sir saqlandi. Almashtirish uchun yangi sir kiriting.",
  "mcp.panel.clientSecretRemoved": "Ilovani saqlaganingizda sir oʻchiriladi.",
  "mcp.panel.removeClientSecret": "Sirni oʻchirish",
  "mcp.panel.scopes": "Ruxsat doiralari",
  "mcp.panel.scopesDescription": "Ixtiyoriy. Doiralarni boʻsh joy bilan ajrating.",
  "mcp.panel.saveApp": "Ilovani saqlash",
  "mcp.panel.removeApp": "Ilovani oʻchirish",
  "mcp.panel.appSaved": "Ilova saqlandi. Foydalanish uchun kiring.",
  "mcp.panel.appRemoved": "Ilova oʻchirildi.",
  "mcp.signIn.relayDescription":
    "Brauzeringizda {page} sahifasida kiring. Yakunlaganingizda OpenBot kirishni {host} ga yuboradi.",
  "mcp.signIn.relayOpenDescription":
    "Brauzeringizda {page} sahifasida kiring. Yakunlaganingizda brauzer koʻrsatgan manzilni bu yerga joylashtiring. Soʻng OpenBot kirishni {host} ga yuboradi.",
  "mcp.signIn.relayDeviceDescription":
    "Brauzeringizda {page} sahifasida kiring va oʻsha yerda yakunlang. {host} kirishni oʻzi aniqlaydi.",
  "mcp.signIn.relayOpen": "Kirish sahifasini ochish",
  "mcp.signIn.relayCopy": "Havolani nusxalash",
  "mcp.signIn.relayPasteHint":
    "Agar brauzer OpenBotʼga qaytmasa, u koʻrsatayotgan manzilni nusxalang va bu yerga joylashtiring.",
  "mcp.signIn.relayPasteRequired":
    "OpenBot brauzerdan kirishni oʻzi ololmaydi. Yakunlaganingizda brauzer koʻrsatgan manzilni nusxalang va bu yerga joylashtiring.",
  "mcp.signIn.relayStepAllow": "Kiring va ruxsat bering.",
  "mcp.signIn.relayStepNotLoaded": "Oxirgi sahifa yuklanmaydi. Bu normal holat.",
  "mcp.signIn.relayStepCopy": "Manzil satrini bosing va toʻliq manzilni nusxalang.",
  "mcp.signIn.relayStepPaste": "OpenBotʼga qayting va manzilni quyiga joylashtiring.",
  "mcp.signIn.relayAddress": "Brauzer manzili",
  "mcp.signIn.relaySend": "Yuborish",
  "mcp.panel.callbackUrlRelayed":
    "Kirish sahifasi brauzeringizda ochiladi va kompyuteringizdagi OpenBot kirishni {host} ga yuboradi. Aynan shu URL manzilini ilovaning ruxsat etilgan yoʻnaltirish URLʼlariga qoʻshing.",
  "mcp.installLink.title": "Havoladan MCP server qoʻshish",
  "mcp.installLink.refusedTitle": "OpenBot ushbu MCP havolasidan foydalana olmaydi",
  "mcp.installLink.description":
    "OpenBotʼdan tashqaridagi ilova ushbu havolani yubordi. OpenBot shaklni toʻldiradi. Siz qiymatlarni tekshirib Saqlash tugmasini bosmaguningizcha hech narsa saqlanmaydi.",
  "mcp.installLink.noServer":
    "OpenBot serverlaringizga MCP serverlarini qoʻsha olmaysiz. Ruxsat uchun server maʼmuriga murojaat qiling.",
  "mcp.installLink.server": "Qaysi serverga qoʻshilsin",
  "mcp.installLink.noticeTitle": "Ushbu qiymatlar havoladan kelgan",
  "mcp.installLink.notice":
    "OpenBotʼdan tashqaridagi ilova ushbu nom va manzilni yubordi. Saqlashdan oldin ularni tekshiring. Faqat oʻzingiz ishonadigan serverlarni qoʻshing.",
  "mcp.installLink.refused.config": "Havola shikastlangan yoki toʻliq emas.",
  "mcp.installLink.refused.name": "Havoladagi nom yoʻq, juda uzun yoki OpenBot undan allaqachon foydalanmoqda.",
  "mcp.installLink.refused.stdio":
    "Havola OpenBotʼdan buyruq ishga tushirishni soʻramoqda. OpenBot havoladan faqat HTTP MCP serverlarini qoʻshadi.",
  "mcp.installLink.refused.transport":
    "Server SSEʼdan foydalanadi. OpenBot faqat Streamable HTTP MCP serverlariga ulanadi.",
  "mcp.installLink.refused.credentials":
    "Havolada sarlavhalar yoki muhit oʻzgaruvchilari mavjud. OpenBot havoladan kalitlarni olmaydi. Server kirish orqali ishlashi kerak.",
  "mcp.installLink.refused.url": "Havoladagi server manzili toʻgʻri http yoki https manzili emas.",
} as const satisfies PartialTranslation<typeof source>;
